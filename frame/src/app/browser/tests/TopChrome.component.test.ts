import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import type {
  BookmarkCall,
  BookmarkResponse,
  BlockerStatusView,
  DownloadView,
  WebExtensionView,
} from "$shared/ipc/bindings";
import "$styles/global.css";
import { emitNativeEvent } from "$shared/testing/native-events";
import { revision, tabFixture } from "$shared/testing/fixtures";
import { surface } from "$domain/surface";
import { extensions } from "$domain/extensions";
import { uiCommands } from "$domain/ui-commands";
import { findInPage } from "$features/address";
import { tabs } from "$domain/tabs";
import { webext } from "$domain/webext";
import TopChromeStage from "./TopChromeStage.svelte";

const native = vi.hoisted(() => ({
  protection: null as BlockerStatusView | null,
  setProtected: vi.fn(async (_enabled: boolean) => true),
  refresh: vi.fn(async () => {}),
  downloads: [] as DownloadView[],
  pinned: [] as WebExtensionView[],
  edit: vi.fn(async () => true),
  back: vi.fn(async (_id: string) => ({ operation_id: "back", accepted: true })),
  forward: vi.fn(async (_id: string) => ({ operation_id: "forward", accepted: true })),
  reload: vi.fn(async (_id: string) => ({ operation_id: "reload", accepted: true })),
  activate: vi.fn(async (_id: string) => ({ operation_id: "activate", accepted: true })),
  bookmarkCall: vi.fn(async (_profile: string, _call: BookmarkCall): Promise<BookmarkResponse> => ({
    kind: "listing",
    folder: null,
    path: [],
    items: [],
  })),
  runCommand: vi.fn(async () => ({ operation_id: "bookmark", accepted: true })),
  chromeMenu: vi.fn(async () => true),
  profileMenu: vi.fn(async () => true),
  historyMenu: vi.fn(async () => true),
}));

vi.mock("$domain/blocker", async (original) => {
  const domain = await original<typeof import("$domain/blocker")>();
  return {
    ...domain,
    blocker: {
      ...domain.blocker,
      status: () => native.protection ?? domain.blocker.status(),
      refresh: native.refresh,
    },
    blockerSites: { ...domain.blockerSites, setProtected: native.setProtected },
  };
});

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    tabsBootstrap: async () => undefined,
    tabsBack: native.back,
    tabsForward: native.forward,
    tabsReload: native.reload,
    tabsActivate: native.activate,
    webExtensionList: async () => ({ status: "ok", data: native.pinned }),
    launcherEdit: native.edit,
    pageFind: async () => true,
    downloadCall: async (_profile, call) => {
      const cleanup = { running: false, error: null };
      return call.kind === "updates"
        ? { kind: "updates", cleanup, entries: native.downloads, removed: [] }
        : { kind: "page", cleanup, entries: native.downloads, next: null, supported: true };
    },
    bookmarkCall: native.bookmarkCall,
    runCommand: native.runCommand,
    chromeMenuPopup: native.chromeMenu,
    profileMenuPopup: native.profileMenu,
    historyMenuPopup: native.historyMenu,
    sidebarSetHidden: async () => undefined,
    sidebarPeek: async () => undefined,
    sidebarSetWidth: async () => undefined,
  });
});

afterEach(() => {
  native.protection = null;
  native.downloads = [];
  native.pinned = [];
  uiCommands.dispose();
  findInPage.dispose();
  extensions.dispose();
  surface.dispose();
  tabs.dispose();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

let snapshot = 2;

function siteProtection(paused = false, profile = "profile-1", privateSession = false) {
  return {
    protection: "active",
    applied_enabled: true,
    desired_enabled: true,
    preference: "authoritative",
    site: {
      context: { tab: "tab-1", profile, site: "docs.example", revision: "1" },
      ready: true,
      busy: false,
      private_session: privateSession,
      paused,
      hides: [],
    },
  } as unknown as BlockerStatusView;
}

test.each([true, false])(
  "the shield shows protection before changing it, paused %s",
  async (paused) => {
    native.protection = siteProtection(paused);
    const screen = await openChrome();
    await page.viewport(640, 220);
    const shield = screen.getByRole("button", { name: /Ad & tracker protection/u });
    const chrome = screen.container.querySelector<HTMLElement>(".horizon-chrome")!;
    await shield.click();
    expect(native.refresh).toHaveBeenCalledOnce();
    expect(native.setProtected).not.toHaveBeenCalled();
    const panel = screen.getByRole("group", { name: "Site protection" });
    await expect
      .element(panel)
      .toHaveTextContent(paused ? "Paused on this site" : "Protection active");
    await expect.element(panel).toHaveFocus();
    expect(chrome.getBoundingClientRect().height).toBe(112);
    expect(chrome.scrollWidth).toBe(chrome.clientWidth);
    expect(panel.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(112);
    await panel
      .getByRole("button", { name: paused ? "Resume & reload" : "Pause & reload" })
      .click();
    expect(native.setProtected).toHaveBeenCalledExactlyOnceWith(paused);
    await userEvent.keyboard("{Escape}");
    await expect.element(panel).not.toBeInTheDocument();
    await expect.element(shield).toHaveFocus();
    expect(chrome.querySelector("[data-zephium-bookmarks-bar]")).not.toBeNull();
  },
);

test("the shield refuses a stale profile after a switch", async () => {
  native.protection = siteProtection(false, "other");
  const screen = await openChrome();
  await expect
    .element(screen.getByRole("button", { name: /Ad & tracker protection/u }))
    .toBeDisabled();
});

test("private protection shows its temporary scope and a failed change", async () => {
  native.protection = siteProtection(false, "profile-1", true);
  native.setProtected.mockResolvedValueOnce(false);
  const screen = await openChrome("incognito");
  await screen.getByRole("button", { name: /Ad & tracker protection/u }).click();
  const panel = screen.getByRole("group", { name: "Site protection" });
  await expect.element(panel).toHaveTextContent("Private");
  await panel.getByRole("button", { name: "Pause & reload" }).click();
  await expect.element(panel).toHaveTextContent("Couldn't change blocking.");
  await panel.getByRole("button", { name: "Close site protection" }).click();
  await expect.element(panel).not.toBeInTheDocument();
});

async function openChrome(
  kind: "default" | "incognito" = "default",
  url: string | null = "https://docs.example/guide",
  props: { splitting?: boolean; onSelect?: (id: string) => void; oncancelSplit?: () => void } = {},
  name = kind === "incognito" ? "Private" : "Default",
) {
  await surface.init();
  await tabs.init();
  const tab = tabFixture({
    id: "tab-1",
    projection_revision: revision(++snapshot),
    title: url === null ? "" : "Octane docs",
    url,
    can_go_back: true,
    can_go_forward: true,
  });
  const other = tabFixture({ id: "tab-2", title: "Other page", url: "https://other.example/" });
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(++snapshot),
    profile: { id: "profile-1", name, kind },
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: [tab, other],
    active: tab.id,
    split_group: null,
  });
  await webext.refresh();
  await page.viewport(1100, 220);
  return render(TopChromeStage, props);
}

test("top chrome exposes the active profile alongside the address field", async () => {
  const screen = await openChrome();

  await expect.element(screen.getByRole("textbox", { name: "Address and search" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Your profiles · Default" }))
    .toBeVisible();
  await expect.element(screen.getByRole("navigation", { name: "Open tabs" })).toBeVisible();
  expect(screen.container.querySelector("[data-zephium-tab-strip]")).not.toBeNull();
  expect(screen.container.querySelector(".horizon-chrome")?.getBoundingClientRect().height).toBe(
    112,
  );
});

test("the empty space after the tabs is an explicit native window drag target", async () => {
  const screen = await openChrome();
  const row = screen.container.querySelector<HTMLElement>(".chrome-tabs-row")!;
  const strip = row.querySelector("[data-zephium-tab-strip]")!;

  expect(row.hasAttribute("data-tauri-drag-region")).toBe(true);
  expect(strip.parentElement).toBe(row);
  expect(getComputedStyle(strip).flexGrow).toBe("0");
  const rightPadding = Number.parseFloat(getComputedStyle(row).paddingInlineEnd);
  const emptySpace =
    row.getBoundingClientRect().right - rightPadding - strip.getBoundingClientRect().right;
  expect(emptySpace).toBeGreaterThan(24);
});

test("the selected tab meets the toolbar in both themes and the compact profile remains accessible", async () => {
  const screen = await openChrome();
  const chrome = screen.container.querySelector<HTMLElement>(".horizon-chrome")!;
  const active = chrome.querySelector<HTMLElement>('[data-selected="true"]')!;
  const row = chrome.querySelector<HTMLElement>(".chrome-tabs-row")!;
  const profile = chrome.querySelector<HTMLElement>(".profile-switcher")!;
  const address = chrome.querySelector<HTMLInputElement>("[data-zephium-address]")!;
  const theme = document.documentElement.dataset.theme;
  try {
    for (const mode of ["dark", "light"]) {
      document.documentElement.dataset.theme = mode;
      expect(active.getBoundingClientRect().bottom).toBe(row.getBoundingClientRect().bottom);
      expect(getComputedStyle(active).backgroundColor).toBe(
        getComputedStyle(chrome).backgroundColor,
      );
      expect(address.value).toBe("docs.example");
    }

    await page.viewport(640, 220);
    expect(profile.getBoundingClientRect().width).toBe(30);
    expect(profile.getAttribute("aria-label")).toContain("Default");
    expect(address.getBoundingClientRect().width).toBeGreaterThan(180);
    expect(chrome.scrollWidth).toBe(chrome.clientWidth);
    address.focus();
    expect(address.value).toBe("https://docs.example/guide");
  } finally {
    if (theme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }
});

test("the horizontal address exposes a warning on an insecure host", async () => {
  const screen = await openChrome("default", "http://docs.example/guide");
  const warning = screen.getByRole("img", { name: "Connection is not encrypted" });
  await expect.element(warning).toBeVisible();
  await expect.element(warning).toHaveAttribute("title", "Connection is not encrypted");
});

test("the blank tab has a visible label without altering the native title", async () => {
  const screen = await openChrome("default", null);
  const active = screen.container.querySelector('[data-selected="true"]')!;
  const title = active.querySelector("[data-zephium-tab-label]")!;
  expect(title.textContent).toBe("");
  expect(getComputedStyle(title, "::before").content).toBe('"New tab"');
  expect(active.querySelector("[aria-current]")?.getAttribute("aria-label")).toBe("New tab");
});

test("the Web Store action appears once beside the extension controls", async () => {
  const screen = await openChrome(
    "default",
    "https://chromewebstore.google.com/detail/example/abcdefghijklmnopabcdefghijklmnop",
  );
  const actions = screen.container.querySelectorAll("[data-extension-store-install]");
  expect(actions).toHaveLength(1);
  expect(actions[0]!.closest("[data-extension-controls]")).not.toBeNull();
  expect(screen.container.querySelector(".horizon-chrome")?.getBoundingClientRect().height).toBe(
    112,
  );
});

test.each(["Downloads", "Show downloads"])(
  "%s opens the downloads page in horizontal mode",
  async (name) => {
    native.downloads = [
      {
        id: "00000000000000000000000009",
        revision: "00000001",
        created_at: "1",
        filename: "example.txt",
        source: "https://example.com",
        source_is_context: false,
        state: "receiving",
        received: "10",
        total: "100",
        error: null,
      },
    ];
    const screen = await openChrome();
    await userEvent.click(screen.getByRole("button", { name, exact: true }));
    expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("browser.downloads");
  },
);

test("navigation, browser menu, and profile menu use their existing native APIs", async () => {
  const screen = await openChrome();

  await userEvent.click(screen.getByRole("button", { name: "Back", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Forward", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Reload", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: /Browser menu/i }));
  await userEvent.click(screen.getByRole("button", { name: "Your profiles · Default" }));

  expect(native.historyMenu).not.toHaveBeenCalled();
  expect(native.back).toHaveBeenCalledExactlyOnceWith("tab-1");
  expect(native.forward).toHaveBeenCalledExactlyOnceWith("tab-1");
  expect(native.reload).toHaveBeenCalledExactlyOnceWith("tab-1");
  expect(native.chromeMenu).toHaveBeenCalledExactlyOnceWith(
    expect.any(Number),
    expect.any(Number),
    true,
    true,
  );
  expect(native.profileMenu).toHaveBeenCalledExactlyOnceWith(
    expect.any(Number),
    expect.any(Number),
  );
});

test("tab selection and adding the current page use existing native commands", async () => {
  const screen = await openChrome();

  await userEvent.click(screen.getByRole("button", { name: "Other page", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Bookmark This Page", exact: true }));

  expect(native.activate).toHaveBeenCalledExactlyOnceWith("tab-2");
  expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("bookmark.add");
});

test.each(["bookmarks", "extensions", "history", "downloads", "settings"])(
  "the browser back button leaves %s without navigating its hidden site",
  async (destination) => {
    const screen = await openChrome();
    emitNativeEvent("uiCommand", `browser.${destination}`);
    const back = screen.getByRole("button", { name: "Back", exact: true });
    const reload = screen.getByRole("button", { name: "Reload", exact: true });
    await expect.element(reload).toBeDisabled();
    await expect
      .element(screen.getByRole("button", { name: "Forward", exact: true }))
      .toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Bookmark This Page" })).toBeDisabled();
    await back.click();
    expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("browser.return");
    expect(native.back).not.toHaveBeenCalled();
    emitNativeEvent("uiCommand", "browser.return");
    await expect.element(reload).toBeEnabled();
    await back.click();
    expect(native.back).toHaveBeenCalledExactlyOnceWith("tab-1");
  },
);

test("private profiles expose neither bookmark reads nor bookmark controls", async () => {
  const screen = await openChrome("incognito");

  expect(screen.container.querySelector("[data-zephium-bookmarks-bar]")).toBeNull();
  expect(screen.container.querySelector('[aria-label="Bookmark This Page"]')).toBeNull();
  expect(native.bookmarkCall).not.toHaveBeenCalled();
});

test("split mode highlights only the other tab and keeps a cancel action inside the chrome", async () => {
  const onSelect = vi.fn();
  const oncancelSplit = vi.fn();
  const screen = await openChrome("default", undefined, {
    splitting: true,
    onSelect,
    oncancelSplit,
  });
  await page.viewport(680, 200);
  expect(screen.container.querySelector("[data-zephium-bookmarks-bar]")).toBeNull();
  const choices = screen.container.querySelectorAll('[data-split-candidate="true"]');
  expect(choices).toHaveLength(1);
  expect(choices[0]!.getAttribute("data-zephium-tab-id")).toBe("tab-2");
  await expect.element(screen.getByText("Choose a second tab for split view")).toBeVisible();
  const cancel = screen.getByRole("button", { name: "Cancel", exact: true });
  expect(cancel.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(112);
  await screen.getByRole("button", { name: "Other page", exact: true }).click();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("tab-2");
  expect(native.activate).not.toHaveBeenCalled();
  await cancel.click();
  expect(oncancelSplit).toHaveBeenCalledOnce();
});

test("the address shortcut selects the full URL locally and preserves the native page fallback", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await uiCommands.init();
  const screen = await openChrome();
  findInPage.show("tab-1");
  await expect.element(screen.getByRole("searchbox")).toHaveFocus();
  emitNativeEvent("uiCommand", "url.focus");
  const input = screen.container.querySelector<HTMLInputElement>("[data-zephium-address]")!;
  await expect.poll(() => document.activeElement).toBe(input);
  expect(findInPage.isOpen()).toBe(false);
  expect(native.edit).not.toHaveBeenCalled();
  expect(input.value).toBe("https://docs.example/guide");
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
  await userEvent.keyboard("{Escape}");
  expect(input.value).toBe("docs.example");
  focus.mockReturnValue(false);
  emitNativeEvent("uiCommand", "url.focus");
  await expect.poll(() => native.edit.mock.calls.length).toBe(1);
  expect(native.edit).toHaveBeenCalledWith("tab-1", "https://docs.example/guide");
});

test("all three pinned actions, the store, bookmarks and a long profile fit the minimum width", async () => {
  await extensions.init();
  native.pinned = ["Surfshark", "Bitwarden", "Reader"].map((name) => ({
    profile_id: "profile-1",
    install_id: `install-${name}`,
    name,
    id: name,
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
    pinned: true,
  }));
  const screen = await openChrome(
    "default",
    "https://chromewebstore.google.com/detail/example/abcdefghijklmnopabcdefghijklmnop",
    {},
    "Long Profile ".repeat(24),
  );
  emitNativeEvent("extensionActionsChanged", {
    projection_revision: revision(++snapshot),
    profile_id: "profile-1",
    tab_id: "tab-1",
    actions: native.pinned.map(({ name, install_id }) => ({
      runtime: { install_id, generation: revision(1) },
      revision: revision(1),
      label: name,
      badge: "CZ",
      icon_rgba_base64: null,
      enabled: true,
      presents_popup: true,
      unread_badge: false,
    })),
  });
  const chrome = screen.container.querySelector<HTMLElement>(".horizon-chrome")!;
  await expect.poll(() => chrome.querySelectorAll("[data-pinned-extension]").length).toBe(3);
  const manage = screen.getByRole("button", { name: "Manage bookmarks", exact: true });
  for (const width of [1100, 781, 680, 640]) {
    await page.viewport(width, 200);
    expect(chrome.getBoundingClientRect().height).toBe(112);
    expect(chrome.scrollWidth).toBeLessThanOrEqual(chrome.clientWidth);
    expect(
      chrome.querySelector("[data-zephium-address]")!.getBoundingClientRect().width,
    ).toBeGreaterThan(115);
    const buttons = chrome.querySelectorAll<HTMLElement>(".chrome-toolbar button");
    for (const button of buttons) {
      const rect = button.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(rect.bottom).toBeLessThanOrEqual(76);
    }
    await expect.element(manage).toBeVisible();
    expect(manage.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(112);
  }
  await manage.click();
  expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("browser.bookmarks");
  emitNativeEvent("uiCommand", "browser.extensions");
  expect(chrome.querySelectorAll("[data-pinned-extension]")).toHaveLength(0);
  expect(chrome.querySelector("[data-extension-store-install]")).toBeNull();
  emitNativeEvent("uiCommand", "browser.return");
  expect(chrome.querySelectorAll("[data-pinned-extension]")).toHaveLength(3);
});
