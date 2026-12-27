import "$styles/global.css";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { emitNativeEvent } from "$shared/testing/native-events";
import { revision, tabFixture, spaceFixture } from "$shared/testing/fixtures";
import { tabs } from "$domain/tabs";
import { surface } from "$domain/surface";
import { webext } from "$domain/webext";
import { preferences } from "$domain/preferences";
import { uiCommands } from "$domain/ui-commands";
import * as notices from "$session/notice.svelte";
import type { SearchContext } from "$shared/ipc/bindings";
import Shell from "../Shell.svelte";

const native = vi.hoisted(() => ({
  command: vi.fn(async () => ({ accepted: true, operation_id: null })),
  profiles: vi.fn(async () => true),
  split: vi.fn(async () => ({ accepted: true, operation_id: null })),
  bookmarks: vi.fn(async (_profile: string) => ({
    kind: "listing" as const,
    folder: null,
    path: [],
    items: [
      { id: "folder", title: "Projects", url: null, icon: null, children: 4, parent: null },
      {
        id: "docs",
        title: "Rust documentation",
        url: "https://doc.rust-lang.org/",
        icon: null,
        children: 0,
        parent: null,
      },
    ],
  })),
  search: vi.fn(async (_query: string, _context: SearchContext) => true),
}));
vi.mock("../WorkWorkspace.svelte", async () => await import("./StageStub.svelte"));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    tabsBootstrap: async () => {},
    tabsSplit: native.split,
    pagePermissionCardHost: async () => {},
    sidebarSetHidden: async () => {},
    sidebarSetWidth: async () => {},
    settingGet: async () => null,
    runCommand: native.command,
    profileMenuPopup: native.profiles,
    newtabSearchContext: async () => ({
      window_id: "window",
      profile_id: "00000000000000000000000901",
      space_id: "space",
      session_id: "newtab:blank:1",
      request_id: "",
    }),
    newtabSearch: native.search,
    newtabCancel: async () => true,
    downloadCall: async () => ({
      kind: "page",
      entries: Array.from({ length: 20 }, (_, i) => ({
        id: String(i + 1).padStart(26, "0"),
        revision: "00000001",
        created_at: String(1000 - i),
        filename: `document-${i}.pdf`,
        source: "https://example.org/",
        source_is_context: false,
        state: "completed" as const,
        received: "4096",
        total: "4096",
        error: null,
      })),
      next: null,
      supported: true,
      cleanup: { running: false, error: null },
    }),
    webExtensionList: async () => ({ status: "ok", data: [] }),
    bookmarkCall: native.bookmarks,
    blockerStats: async () => ({ status: "ok", data: { today: 170, last7Days: 220, days: [] } }),
    timeCall: async () => ({ kind: "focus_days", days: [] }),
  });
});

afterEach(() => {
  const notice = notices.notice();
  if (notice) notices.dismiss(notice.id);
  uiCommands.dispose();
  surface.dispose();
  tabs.dispose();
  preferences.dispose();
  vi.clearAllMocks();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.reduceMotion;
});

let rev = 50;
async function open(kind: "default" | "incognito") {
  await page.viewport(1240, 800);
  await preferences.init();
  await uiCommands.init();
  await surface.init();
  await tabs.init();
  const version = revision(++rev);
  const fresh = tabFixture({ id: "blank", url: null, title: "", projection_revision: version });
  emitNativeEvent("itemsChanged", {
    profile: { id: "00000000000000000000000901", name: "Personal", kind },
    spaces: [spaceFixture("space", "Home")],
    active_space_id: "space",
    nodes: [],
    split_group: null,
    projection_revision: version,
    tabs: [
      tabFixture({
        id: "other",
        url: "https://example.org/",
        title: "Example",
        projection_revision: version,
      }),
      fresh,
    ],
    active: fresh.id,
  });
  emitNativeEvent("uiCommand", "preference.ui.newtab-tasks=false");
  await webext.refresh();
  const screen = await render(Shell, { topbar: true });
  screen.container.style.cssText = "width:100vw;height:100vh;background:var(--color-canvas)";
  await expect.element(screen.getByRole("combobox")).toBeVisible();
  return screen;
}

test("note actions wait for a late native page event and stay in the requesting profile", async () => {
  await open("default");
  const { noteSession } = await import("$domain/notes");
  const profile = "00000000000000000000000901";
  const notes = noteSession(profile, "page")!;
  const start = vi.spyOn(notes, "start").mockResolvedValue(undefined);
  const create = vi.spyOn(notes, "create").mockResolvedValue(true);
  const select = vi.spyOn(notes, "requestOpen").mockResolvedValue(undefined);
  try {
    emitNativeEvent("noteOpenRequested", { profile: "other", id: "foreign" });
    expect(native.command).not.toHaveBeenCalledWith("browser.notes");
    emitNativeEvent("uiCommand", "note.new");
    await expect.poll(() => native.command.mock.calls.length).toBeGreaterThan(0);
    expect(native.command).toHaveBeenCalledWith("browser.notes");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(create).not.toHaveBeenCalled();
    emitNativeEvent("uiCommand", "browser.notes");
    await expect.poll(() => create.mock.calls.length).toBe(1);
    emitNativeEvent("uiCommand", "browser.return");
    emitNativeEvent("noteOpenRequested", { profile, id: "note-7" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(select).not.toHaveBeenCalled();
    emitNativeEvent("uiCommand", "browser.notes");
    await expect.poll(() => select.mock.calls.length).toBe(1);
    expect(select).toHaveBeenCalledWith("note-7");
    expect(create).toHaveBeenCalledTimes(1);
    emitNativeEvent("uiCommand", "browser.return");
  } finally {
    start.mockRestore();
    create.mockRestore();
    select.mockRestore();
  }
});

test("the horizontal start page fits a compact desktop and dispatches native destinations", async () => {
  const screen = await open("default");
  const query = (selector: string) => screen.container.querySelector<HTMLElement>(selector)!;
  for (const [width, height] of [
    [1240, 800],
    [680, 480],
  ] as const) {
    await page.viewport(width, height);
    for (const theme of ["light", "dark"]) {
      document.documentElement.dataset.theme = theme;
      await expect.poll(() => query(".newtab")?.dataset.ready).toBe("true");
      await expect
        .poll(() => query(".newtab")?.dataset.scene)
        .toBe(theme === "dark" ? "night" : "day");
      await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
      const field = query(".field").getBoundingClientRect();
      const links = query(".links").getBoundingClientRect();
      expect(field.top).toBeGreaterThan(query(".when").getBoundingClientRect().bottom);
      expect(links.top).toBeGreaterThan(field.bottom);
      expect(links.bottom).toBeLessThan(query(".figures").getBoundingClientRect().top);
      expect(field.left + field.width / 2).toBeCloseTo(width / 2, 0);
      expect(screen.container.scrollWidth).toBeLessThanOrEqual(width);
      await page
        .elementLocator(screen.container)
        .screenshot({ path: `../../../../../target/look/octane-start-${theme}-${width}.png` });
    }
  }
  query(".links button[aria-haspopup]").click();
  expect(native.profiles).toHaveBeenCalledOnce();
  for (const name of ["History", "Downloads", "Bookmarks", "Extensions"]) {
    const target = Array.from(query(".links").querySelectorAll("button")).find(
      (button) => button.textContent.trim() === name,
    )!;
    target.click();
    expect(native.command).toHaveBeenCalledWith(`browser.${name.toLowerCase()}`);
  }
});

test("a private start page does not offer normal profile shortcuts or statistics", async () => {
  const screen = await open("incognito");
  expect(screen.container.querySelector(".newtab .links, .newtab .figures")).toBeNull();
  expect(screen.container.querySelector(".newtab .note")).not.toBeNull();
  expect(screen.container.querySelector("[data-zephium-bookmarks-bar]")).toBeNull();
  emitNativeEvent("uiCommand", "browser.bookmarks");
  await expect.element(screen.getByText("Bookmarks are unavailable")).toBeVisible();
  expect(native.bookmarks).not.toHaveBeenCalled();
});

test("the bookmarks toolbar opens an actor-confirmed, bounded page with a way back", async () => {
  const screen = await open("default");
  await screen.getByRole("button", { name: "Manage bookmarks" }).click();
  expect(native.command).toHaveBeenCalledWith("browser.bookmarks");
  expect(screen.container.querySelector(".bookmark-content")).toBeNull();
  emitNativeEvent("uiCommand", "browser.bookmarks");
  const heading = screen.getByRole("heading", { name: "Bookmarks", exact: true });
  await expect.element(heading).toBeVisible();
  const manager = screen.container.querySelector<HTMLElement>(".bookmark-content")!;
  await expect.poll(() => manager.textContent).toContain("Rust documentation");
  expect(screen.container.querySelector("[data-zephium-new-tab]")).toBeNull();
  for (const width of [1240, 680]) {
    await page.viewport(width, width === 680 ? 480 : 800);
    for (const theme of ["light", "dark"]) {
      document.documentElement.dataset.theme = theme;
      await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
      expect(manager.scrollWidth).toBeLessThanOrEqual(manager.clientWidth);
      expect(manager.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
      await page.elementLocator(screen.container).screenshot({
        path: `../../../../../target/look/octane-bookmarks-${theme}-${width}.png`,
      });
    }
  }
  await screen.getByRole("button", { name: "Back to browsing" }).click();
  expect(native.command).toHaveBeenCalledWith("browser.return");
  emitNativeEvent("uiCommand", "browser.return");
  await expect.element(screen.getByRole("combobox")).toBeVisible();
  expect(screen.container.querySelectorAll("[data-zephium-new-tab]")).toHaveLength(1);
});

test("a split can be cancelled or completed without activating the other tab", async () => {
  const screen = await open("default");
  const prompt = () => screen.container.querySelector(".split-prompt");
  emitNativeEvent("uiCommand", "split.choose");
  await expect.poll(prompt).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.poll(prompt).toBeNull();
  expect(native.split).not.toHaveBeenCalled();
  emitNativeEvent("uiCommand", "split.choose");
  await expect.poll(prompt).not.toBeNull();
  screen.container
    .querySelector<HTMLButtonElement>('[data-zephium-tab-id="other"] .tab-open')!
    .click();
  expect(native.split).toHaveBeenCalledExactlyOnceWith("other");
  expect(tabs.activeId()).toBe("blank");
  await expect.poll(prompt).toBeNull();
});

test("reduced motion removes staggered delays and the toolbar can display feedback", async () => {
  document.documentElement.dataset.reduceMotion = "true";
  const screen = await open("default");
  const toolbar = screen.container.querySelector<HTMLElement>(".horizon-chrome")!;
  const before = toolbar.getBoundingClientRect().height;
  notices.show("Link copied");
  await expect.element(screen.getByText("Link copied")).toBeVisible();
  expect(toolbar.getBoundingClientRect().height).toBe(before);
  for (const selector of [".links", ".figure", ".notice"]) {
    const style = getComputedStyle(screen.container.querySelector<HTMLElement>(selector)!);
    expect(parseFloat(style.animationDelay)).toBe(0);
    expect(parseFloat(style.animationDuration)).toBeLessThan(0.001);
  }
});

test("suggestions stay on screen and Escape restores shortcuts at minimum size", async () => {
  const screen = await open("default");
  await page.viewport(680, 480);
  const field = screen.getByRole("combobox");
  await field.fill("octane");
  await vi.waitFor(() => expect(native.search).toHaveBeenCalled());
  emitNativeEvent("searchChanged", {
    context: native.search.mock.calls.at(-1)![1],
    query: "octane",
    completion: null,
    pending: false,
    results: Array.from({ length: 8 }, (_, i) => ({
      kind: "history",
      title: `Octane guide ${i}`,
      detail: "example.org",
      icon: null,
      action: { type: "OpenUrl" as const, url: `https://example.org/${i}` },
    })),
  });
  await expect.element(screen.getByRole("option", { name: /Octane guide 0/u })).toBeVisible();
  const list = screen.container.querySelector<HTMLElement>(".newtab .sheet")!;
  await expect.poll(() => list.dataset.measured).toBe("true");
  await Promise.all(list.getAnimations().map((animation) => animation.finished.catch(() => {})));
  expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(480);
  const links = screen.container.querySelector<HTMLElement>(".links")!;
  expect(getComputedStyle(links).visibility).toBe("hidden");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => getComputedStyle(links).visibility).toBe("visible");
});

test("long download lists scroll independently of the toolbar and can be filtered", async () => {
  const screen = await open("default");
  await page.viewport(680, 480);
  emitNativeEvent("uiCommand", "browser.downloads");
  const filter = screen.getByRole("searchbox", { name: /downloads/iu });
  await expect.element(filter).toBeVisible();
  const body = screen.container.querySelector<HTMLElement>(".library-content")!;
  const toolbar = screen.container.querySelector<HTMLElement>(".library-shell header")!;
  const y = toolbar.getBoundingClientRect().top;
  expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
  body.scrollTop = body.scrollHeight;
  expect(body.scrollTop).toBeGreaterThan(0);
  expect(toolbar.getBoundingClientRect().top).toBe(y);
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
  await filter.fill("document-17");
  await expect.poll(() => body.querySelectorAll("li").length).toBe(1);
  expect(body.textContent).toContain("document-17.pdf");
});
