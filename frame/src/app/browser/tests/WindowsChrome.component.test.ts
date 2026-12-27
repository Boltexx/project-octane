import "$styles/global.css";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import { emitNativeEvent } from "$shared/testing/native-events";
import { revision, tabFixture } from "$shared/testing/fixtures";
import { surface } from "$domain/surface";
import { tabs } from "$domain/tabs";
import * as tools from "$session/tools.svelte";
import Shell from "../Shell.svelte";

vi.mock("$shared/platform", () => ({ IS_MAC: false, IS_WINDOWS: true }));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    pagePermissionCardHost: async () => {},
    tabsBootstrap: async () => {},
    sidebarSetHidden: async () => {},
    sidebarPeek: async () => {},
    sidebarSetWidth: async () => {},
    bookmarkCall: async () => ({ kind: "listing", folder: null, path: [], items: [] }),
    downloadCall: async (_profile, call) => {
      const cleanup = { running: false, error: null };
      return call.kind === "updates"
        ? { kind: "updates", cleanup, entries: [], removed: [] }
        : { kind: "page", cleanup, entries: [], next: null, supported: true };
    },
  });
});

afterEach(() => {
  tools.close();
  surface.dispose();
  tabs.dispose();
  document.documentElement.removeAttribute("data-material");
});

test("acrylic retains its color wash through the transparent material reset", () => {
  const root = document.documentElement;
  root.setAttribute("data-material", "acrylic");
  const acrylic = getComputedStyle(document.body).backgroundColor;
  expect(acrylic).not.toBe("rgba(0, 0, 0, 0)");
  expect(acrylic).toMatch(/(?:0\.28|28%)/);
  root.setAttribute("data-material", "mica");
  expect(getComputedStyle(document.body).backgroundColor).toMatch(/(?:0\.2\b|20%)/);
  root.setAttribute("data-material", "vibrancy");
  expect(getComputedStyle(document.body).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  root.setAttribute("data-material", "none");
  expect(getComputedStyle(document.body).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
});

test("the Windows tool rail keeps search accessible without a mode switch or page title band", async () => {
  await surface.init();
  await tabs.init();
  tools.open("downloads");
  const screen = await render(Shell);
  const search = screen.getByRole("button", { name: "Search or enter an address", exact: true });
  for (const name of ["Browse", "Work"]) {
    expect(screen.getByRole("button", { name, exact: true }).query()).toBeNull();
  }
  await expect.element(search).toBeVisible();
  const rail = screen.container.querySelector("aside")!.getBoundingClientRect();
  const searchRect = search.element().getBoundingClientRect();
  expect(searchRect.top).toBeGreaterThanOrEqual(rail.top);
  expect(searchRect.left).toBeGreaterThanOrEqual(rail.left);
  expect(searchRect.right).toBeLessThanOrEqual(rail.right);
  expect(screen.container.querySelector(".title-band")).toBeNull();
  const stage = screen.container.querySelector(".stage-column")!;
  expect(stage.getBoundingClientRect().top).toBe(8);
});

test("crowded horizontal tabs leave the Windows caption clear without moving the page on hover", async () => {
  await surface.init();
  await tabs.init();
  const entries = Array.from({ length: 28 }, (_, i) =>
    tabFixture({ id: `tab-${i}`, title: `Long page title ${i} `.repeat(8) }),
  );
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(10),
    profile: { id: "profile", name: "Personal", kind: "default" },
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: entries,
    active: entries.at(-1)!.id,
    split_group: null,
  });
  const screen = await render(Shell, { topbar: true });
  const chrome = screen.container.querySelector<HTMLElement>(".horizon-chrome")!;
  const row = chrome.querySelector<HTMLElement>(".chrome-tabs-row")!;
  const list = row.querySelector<HTMLElement>(".chrome-tab-list")!;
  const active = list.querySelector('[data-selected="true"]')!;
  const add = row.querySelector(".chrome-new-tab")!;
  const bookmarks = chrome.querySelector("[data-zephium-bookmarks-bar]")!;
  const stage = screen.container.querySelector(".stage-column")!;
  const geometry = () => ({
    chrome: chrome.getBoundingClientRect().height,
    tabs: row.getBoundingClientRect().height,
    stage: stage.getBoundingClientRect().top,
  });
  // Three native 44 DIP buttons and 3 DIP padding on each side.
  const captionWidth = 3 * 44 + 2 * 3;
  for (const width of [2558, 640]) {
    await page.viewport(width, 216);
    expect(list.scrollWidth).toBeGreaterThan(list.clientWidth);
    await expect
      .poll(() => active.getBoundingClientRect().right)
      .toBeLessThanOrEqual(list.getBoundingClientRect().right);
    const before = geometry();
    expect(before).toEqual({ chrome: 112, tabs: 32, stage: 120 });
    expect(bookmarks.getBoundingClientRect().bottom).toBeLessThanOrEqual(before.stage);
    await page.elementLocator(row).hover({ position: { x: row.clientWidth - 24, y: 8 } });
    expect(geometry()).toEqual(before);
    const button = add.getBoundingClientRect();
    expect(button.width).toBeGreaterThan(0);
    expect(list.getBoundingClientRect().right).toBeLessThanOrEqual(button.left);
    expect(button.right).toBeLessThanOrEqual(row.getBoundingClientRect().right - captionWidth);
    expect(document.elementFromPoint(width - 32, 16)).toBe(row);
  }
});
