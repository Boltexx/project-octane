import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import type { BookmarkCall, BookmarkResponse } from "$shared/ipc/bindings";
import "$styles/global.css";
import { emitNativeEvent } from "$shared/testing/native-events";
import { revision, tabFixture } from "$shared/testing/fixtures";
import { surface } from "$domain/surface";
import { tabs } from "$domain/tabs";
import TopChromeStage from "./TopChromeStage.svelte";

const native = vi.hoisted(() => ({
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

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    tabsBootstrap: async () => undefined,
    tabsBack: native.back,
    tabsForward: native.forward,
    tabsReload: native.reload,
    tabsActivate: native.activate,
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
  surface.dispose();
  tabs.dispose();
  vi.clearAllMocks();
});

let snapshot = 2;

async function openChrome(kind: "default" | "incognito" = "default") {
  await surface.init();
  await tabs.init();
  const tab = tabFixture({
    id: "tab-1",
    title: "Zephium docs",
    url: "https://docs.example/guide",
    can_go_back: true,
    can_go_forward: true,
  });
  const other = tabFixture({ id: "tab-2", title: "Other page", url: "https://other.example/" });
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(++snapshot),
    profile: { id: "profile-1", name: kind === "incognito" ? "Private" : "Default", kind },
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: [tab, other],
    active: tab.id,
    split_group: null,
  });
  await page.viewport(1100, 220);
  return render(TopChromeStage);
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

test("private profiles expose neither bookmark reads nor bookmark controls", async () => {
  const screen = await openChrome("incognito");

  expect(screen.container.querySelector("[data-zephium-bookmarks-bar]")).toBeNull();
  expect(screen.container.querySelector('[aria-label="Bookmark This Page"]')).toBeNull();
  expect(native.bookmarkCall).not.toHaveBeenCalled();
});
