import {
  commands,
  type WebExtensionAccessRequestView,
  type WebExtensionInstallation,
  type WebExtensionReview,
  type WebExtensionStoreButtonState,
  type WebExtensionView,
} from "$shared/ipc/bindings";
import { events } from "$shared/ipc/native-events";
import { tabs } from "$domain/tabs";

let available = $state<boolean | null>(null);
let installed = $state<WebExtensionView[]>([]);
let pendingReview = $state<WebExtensionReview | null>(null);
let preparing = $state(false);
let confirming = $state(false);
// The extension just added, until it has started.
let settling = $state<{ profile: string; id: string } | null>(null);
let failure = $state<{ profile: string; message: string } | null>(null);
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshSequence = 0;
// Extensions ask for access one request at a time; later ones wait.
let accessQueue = $state<WebExtensionAccessRequestView[]>([]);
let answering = $state(false);
// An installed extension whose in-page Remove button was clicked; the browser's
// own remove control asks to confirm.
let removalAsked = $state<string | null>(null);
let removalTimer: ReturnType<typeof setTimeout> | undefined;

function report(profile: string, message: string | null) {
  if (tabs.profile()?.id === profile) failure = message === null ? null : { profile, message };
}

export const isAvailable = () => available === true;
export const list = () => {
  const profile = tabs.profile()?.id;
  return installed.filter((extension) => extension.profile_id === profile);
};
export const review = () =>
  pendingReview?.profile_id === tabs.profile()?.id ? pendingReview : null;
export const isPreparing = () => preparing;
export const isConfirming = () => confirming;
export const isInstalling = () =>
  preparing || confirming || (settling !== null && settling.profile === tabs.profile()?.id);
export const error = () =>
  failure && failure.profile === tabs.profile()?.id ? failure.message : null;
export const accessRequest = () => {
  const profile = tabs.profile()?.id;
  return accessQueue.find((request) => request.profile_id === profile) ?? null;
};
export const isAnswering = () => answering;
export const named = (id: string) => list().find((extension) => extension.id === id) ?? null;
export const byInstall = (install: string) =>
  list().find((extension) => extension.install_id === install) ?? null;
/** Buttons the address field has room for beside the tray. */
export const MAX_PINNED = 3;
export const pinnedCount = () =>
  list().filter((extension) => extension.pinned && extension.enabled).length;
export const isRemovalAsked = (id: string) => removalAsked === named(id)?.install_id;
export const settleRemovalAsk = () => (removalAsked = null);

/** What the store's in-page button shows on the listing `extensionId` in
 * `tabId`; native shows it only on that listing in front. */
export function showStoreButton(
  tabId: string,
  extensionId: string,
  label: (state: WebExtensionStoreButtonState) => string,
): void {
  const state: WebExtensionStoreButtonState =
    named(extensionId) !== null ? "remove" : isInstalling() ? "adding" : "add";
  void commands.webExtensionStoreButton(tabId, extensionId, state, label(state));
}

/** A click on the in-page button starts the same review as the address
 * field's, or asks to confirm removal in the browser's own controls. */
export function listenForStoreClicks(): Promise<() => void> {
  return events.webExtensionStoreClicked.listen(({ payload }) => {
    if (tabs.activeId() !== payload.tab_id) return;
    const current = named(payload.extension_id);
    if (current === null) {
      void prepare(payload.tab_id);
      return;
    }
    removalAsked = current.install_id;
    clearTimeout(removalTimer);
    removalTimer = setTimeout(() => (removalAsked = null), 3000);
  });
}

export function listenForAccess(): Promise<() => void> {
  return events.webExtensionAccessRequested.listen((event) => {
    accessQueue = [...accessQueue, event.payload];
    if (named(event.payload.extension_id) === null) void refresh();
  });
}

export async function answerAccess(
  allowed: boolean,
  displayed: WebExtensionAccessRequestView,
): Promise<void> {
  const current = accessRequest();
  if (
    !current ||
    answering ||
    current.request !== displayed.request ||
    current.profile_id !== displayed.profile_id
  )
    return;
  answering = true;
  try {
    const result = await commands.webExtensionAnswerAccess(current, allowed);
    accessQueue = accessQueue.filter((request) => request !== current);
    if (result.status !== "ok") report(current.profile_id, result.error);
  } catch {
    report(current.profile_id, "The extension's request couldn't be answered. Try again.");
  } finally {
    answering = false;
  }
}

export async function refresh(): Promise<void> {
  const requestedProfile = tabs.profile()?.id;
  const sequence = ++refreshSequence;
  const result = await commands.webExtensionList().catch(() => null);
  if (sequence !== refreshSequence || requestedProfile !== tabs.profile()?.id) return;
  if (result?.status === "ok") {
    available = true;
    installed = result.data.filter((extension) => extension.profile_id === requestedProfile);
    if (
      settling !== null &&
      (settling.profile !== requestedProfile || named(settling.id)?.state !== "starting")
    )
      settling = null;
    // Extensions start in the background after a change; follow them until
    // every one has settled.
    clearTimeout(refreshTimer);
    if (installed.some((extension) => extension.state === "starting")) {
      refreshTimer = setTimeout(() => void refresh(), 600);
    }
  } else {
    settling = null;
    installed = [];
    if (available === null) available = false;
    else if (requestedProfile)
      report(requestedProfile, result?.error ?? "Couldn't refresh extensions. Try again.");
  }
}

type Reviewed =
  { status: "ok"; data: WebExtensionReview | null } | { status: "error"; error: string };

// Every way of installing ends in the same review; one runs at a time.
async function reviewing(request: () => Promise<Reviewed>): Promise<void> {
  const profile = tabs.profile()?.id;
  if (preparing || !profile) return;
  preparing = true;
  failure = null;
  try {
    const result = await request();
    if (result.status === "ok") {
      if (result.data && (result.data.profile_id !== profile || profile !== tabs.profile()?.id)) {
        pendingReview = null;
        void commands.webExtensionCancel(result.data.review_id);
        return;
      }
      pendingReview = result.data;
      report(profile, null);
    } else report(profile, result.error);
  } catch {
    report(profile, "The extension couldn't be prepared. Try again.");
  } finally {
    preparing = false;
  }
}

export const prepare = (tabId: string) => reviewing(() => commands.webExtensionPrepare(tabId));
export const chooseFile = (folder: boolean) =>
  reviewing(() => commands.webExtensionChooseFile(folder));
const prepareFile = (path: string) => reviewing(() => commands.webExtensionPrepareFile(path));
export async function reviewUpdate(extension: WebExtensionView): Promise<void> {
  const target = installation(extension);
  if (target) await reviewing(() => commands.webExtensionReviewUpdate(target));
}

export function listenForDrops(accept: () => boolean = () => true): Promise<() => void> {
  return events.webExtensionDropped.listen((event) => {
    if (accept()) void prepareFile(event.payload);
  });
}

export async function confirm(reviewId: string): Promise<void> {
  const current = review();
  if (current === null || current.review_id !== reviewId || confirming) return;
  confirming = true;
  try {
    const result = await commands.webExtensionConfirm(current.id, current.review_id);
    if (result.status === "ok") {
      if (pendingReview?.review_id === current.review_id) {
        pendingReview = null;
        report(current.profile_id, null);
      }
      settling = { profile: current.profile_id, id: current.id };
      await refresh();
    } else if (pendingReview?.review_id === current.review_id) {
      report(current.profile_id, result.error);
    }
  } catch {
    if (pendingReview?.review_id === current.review_id)
      report(
        current.profile_id,
        "Couldn't confirm the extension installation. Check Extensions before retrying.",
      );
  } finally {
    confirming = false;
  }
}

export function cancel(reviewId: string): void {
  if (review()?.review_id !== reviewId || confirming) return;
  pendingReview = null;
  failure = null;
  void commands.webExtensionCancel(reviewId);
}

function installation(extension: WebExtensionView): WebExtensionInstallation | null {
  const { profile_id, install_id, id } = extension;
  if (profile_id !== tabs.profile()?.id || named(id)?.install_id !== install_id) return null;
  return { profile_id, install_id, id };
}

async function change(
  extension: WebExtensionView,
  command: (target: WebExtensionInstallation) => ReturnType<typeof commands.webExtensionSetEnabled>,
): Promise<void> {
  const target = installation(extension);
  if (!target) return;
  try {
    const result = await command(target);
    report(target.profile_id, result.status === "ok" ? null : result.error);
  } catch {
    report(target.profile_id, "Couldn't confirm the change. Check Extensions before retrying.");
  }
  if (target.profile_id === tabs.profile()?.id) await refresh();
}

export const setEnabled = (extension: WebExtensionView, enabled: boolean) =>
  change(extension, (target) => commands.webExtensionSetEnabled(target, enabled));

export async function setPinned(extension: WebExtensionView, pinned: boolean): Promise<void> {
  if (pinned && pinnedCount() >= MAX_PINNED) return;
  await change(extension, (target) => commands.webExtensionSetPinned(target, pinned));
}

export const setAccess = (extension: WebExtensionView, mode: string, sites: string[] = []) =>
  change(extension, (target) => commands.webExtensionSetAccess(target, mode, sites));

export const openOptions = (extension: WebExtensionView) =>
  change(extension, (target) => commands.webExtensionOpenOptions(target));

export const retry = (extension: WebExtensionView) =>
  change(extension, (target) => commands.webExtensionRetry(target.profile_id, target.install_id));

export const uninstall = (extension: WebExtensionView) =>
  change(extension, (target) => commands.webExtensionUninstall(target));
