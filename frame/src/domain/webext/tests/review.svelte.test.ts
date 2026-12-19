import { beforeEach, expect, test, vi } from "vitest";
import type {
  WebExtensionAccessRequestView,
  WebExtensionReview,
  WebExtensionView,
} from "$shared/ipc/bindings";

const native = vi.hoisted(() => ({
  prepare: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  list: vi.fn(),
  profile: vi.fn(),
  uninstall: vi.fn(),
  pin: vi.fn(),
  listen: vi.fn(),
  answer: vi.fn(),
}));

vi.mock("$domain/tabs", () => ({ tabs: { profile: native.profile } }));
vi.mock("$shared/ipc/native-events", () => ({
  events: { webExtensionAccessRequested: { listen: native.listen } },
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    webExtensionPrepare: native.prepare,
    webExtensionConfirm: native.confirm,
    webExtensionCancel: native.cancel,
    webExtensionList: native.list,
    webExtensionSetPinned: native.pin,
    webExtensionUninstall: native.uninstall,
    webExtensionAnswerAccess: native.answer,
  });
});

function review(reviewId: string): WebExtensionReview {
  return {
    profile_id: "profile-a",
    review_id: reviewId,
    id: "same-extension",
    name: "Fixture",
    version: "1.0",
    description: "",
    warnings: [],
    limitations: [],
    icon: null,
    update: false,
    from_file: false,
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  native.profile.mockReturnValue({ id: "profile-a" });
  native.confirm.mockResolvedValue({ status: "ok", data: null });
  native.cancel.mockResolvedValue(undefined);
  native.list.mockResolvedValue({ status: "ok", data: [] });
});

test("confirmation identifies the exact displayed review", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValue({ status: "ok", data: review("review-a") });
  await webext.prepare("tab");
  await webext.confirm("review-a");
  expect(native.confirm).toHaveBeenCalledExactlyOnceWith("same-extension", "review-a");
});

test("a rejected download clears the busy state so another install can start", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockRejectedValueOnce(new Error("transport interrupted"));
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-after-retry") });
  await webext.prepare("catalog:surfshark");
  expect(webext.isPreparing()).toBe(false);
  expect(webext.error()).toBe("The extension couldn't be prepared. Try again.");
  await webext.prepare("catalog:surfshark");
  expect(native.prepare).toHaveBeenCalledTimes(2);
  expect(webext.review()?.review_id).toBe("review-after-retry");
});

test("a stale displayed review cannot confirm or cancel a newer review of the same extension", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValue({ status: "ok", data: review("review-b") });
  await webext.prepare("tab");
  await webext.confirm("review-a");
  webext.cancel("review-a");
  expect(native.confirm).not.toHaveBeenCalled();
  expect(native.cancel).not.toHaveBeenCalled();
  expect(webext.review()?.review_id).toBe("review-b");
});

test("an earlier confirmation cannot discard a newer review when it settles", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-a") });
  await webext.prepare("tab");
  let complete!: (value: { status: "ok"; data: null }) => void;
  native.confirm.mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
  const confirming = webext.confirm("review-a");
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-b") });
  await webext.prepare("tab");
  complete({ status: "ok", data: null });
  await confirming;
  expect(webext.review()?.review_id).toBe("review-b");
});

test("cancellation identifies the exact current review", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-a") });
  await webext.prepare("tab");
  webext.cancel("review-a");
  expect(native.cancel).toHaveBeenCalledExactlyOnceWith("review-a");
  expect(webext.review()).toBeNull();
});

test("a newly prepared review clears errors from the replaced review", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-a") });
  await webext.prepare("tab");
  let prepared!: (value: unknown) => void;
  native.prepare.mockReturnValueOnce(new Promise((resolve) => (prepared = resolve)));
  const preparing = webext.prepare("another-tab");
  native.confirm.mockResolvedValueOnce({ status: "error", error: "The old review changed." });
  await webext.confirm("review-a");
  expect(webext.error()).toBe("The old review changed.");
  prepared({ status: "ok", data: review("review-b") });
  await preparing;
  expect(webext.review()?.review_id).toBe("review-b");
  expect(webext.error()).toBeNull();
});

function row(owner: string): WebExtensionView {
  return {
    profile_id: owner,
    install_id: "install-" + owner,
    id: "same-extension",
    name: "Fixture",
    version: "1.0",
    description: "",
    enabled: true,
    icon: null,
    state: "running",
    error: null,
    warnings: [],
    limitations: [],
    access: "all",
    sites: [],
    site_scoped: false,
    has_options: false,
    held_update: null,
    sideloaded: false,
    pinned: false,
  };
}

test("a profile switch invalidates old rows without re-targeting another copy", async () => {
  const webext = await import("../webext.svelte");
  const first = row("profile-a");
  const second = row("profile-b");
  native.list.mockResolvedValue({ status: "ok", data: [first, second] });
  native.uninstall.mockResolvedValue({ status: "ok", data: null });
  await webext.refresh();
  expect(webext.list()).toEqual([first]);
  native.profile.mockReturnValue(null);
  expect(webext.list()).toEqual([]);
  native.profile.mockReturnValue({ id: "profile-b" });
  await webext.refresh();
  await webext.uninstall(first);
  expect(native.uninstall).not.toHaveBeenCalled();
  await webext.uninstall(second);
  expect(native.uninstall).toHaveBeenCalledExactlyOnceWith({
    profile_id: second.profile_id,
    install_id: second.install_id,
    id: second.id,
  });
});

test("pinning shows native state and keeps late failures in the original profile", async () => {
  const webext = await import("../webext.svelte");
  const first = row("profile-a");
  const second = row("profile-b");
  native.list.mockResolvedValue({ status: "ok", data: [first, second] });
  await webext.refresh();
  let finish!: (value: unknown) => void;
  native.pin.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const pending = webext.setPinned(first, true);
  expect(webext.pinnedCount()).toBe(0);
  native.profile.mockReturnValue({ id: "profile-b" });
  await webext.refresh();
  finish({ status: "error", error: "Pin failed in A" });
  await pending;
  expect(webext.list()).toEqual([second]);
  expect(webext.error()).toBeNull();
});

test("late reviews cannot be displayed or confirmed in a different profile", async () => {
  const webext = await import("../webext.svelte");
  native.prepare.mockResolvedValueOnce({ status: "ok", data: review("review-a") });
  const pending = webext.prepare("catalog:surfshark");
  native.profile.mockReturnValue({ id: "profile-b" });
  await pending;
  expect(webext.review()).toBeNull();
  expect(native.cancel).toHaveBeenCalledExactlyOnceWith("review-a");
  await webext.confirm("review-a");
  expect(native.confirm).not.toHaveBeenCalled();
});

test("permission prompts stay in the requesting profile even if request numbers match", async () => {
  const webext = await import("../webext.svelte");
  const first: WebExtensionAccessRequestView = {
    profile_id: "profile-a",
    extension_id: "same-extension",
    request: "9",
    warnings: [],
    permissions: [],
    patterns: [],
  };
  const second = { ...first, profile_id: "profile-b" };
  native.answer.mockResolvedValue({ status: "ok", data: null });
  native.listen.mockResolvedValue(() => {});
  await webext.listenForAccess();
  const receive = native.listen.mock.calls[0]![0] as (event: {
    payload: WebExtensionAccessRequestView;
  }) => void;
  receive({ payload: first });
  receive({ payload: second });
  expect(webext.accessRequest()).toEqual(first);
  native.profile.mockReturnValue({ id: "profile-b" });
  expect(webext.accessRequest()).toEqual(second);
  await webext.answerAccess(true, first);
  expect(native.answer).not.toHaveBeenCalled();
  await webext.answerAccess(false, second);
  expect(native.answer).toHaveBeenCalledExactlyOnceWith(second, false);
  expect(webext.accessRequest()).toBeNull();
  native.profile.mockReturnValue({ id: "profile-a" });
  expect(webext.accessRequest()).toEqual(first);
});
