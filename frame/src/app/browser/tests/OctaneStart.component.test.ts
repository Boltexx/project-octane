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
import type { SearchContext } from "$shared/ipc/bindings";
import Shell from "../Shell.svelte";

const native = vi.hoisted(() => ({
  command: vi.fn(async () => ({ accepted: true, operation_id: null })),
  profiles: vi.fn(async () => true),
  search: vi.fn(async (_query: string, _context: SearchContext) => true),
}));
vi.mock("../WorkWorkspace.svelte", async () => await import("./StageStub.svelte"));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    tabsBootstrap: async () => {},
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
    bookmarkCall: async () => ({ kind: "listing", folder: null, path: [], items: [] }),
    blockerStats: async () => ({ status: "ok", data: { today: 170, last7Days: 220, days: [] } }),
    timeCall: async () => ({ kind: "focus_days", days: [] }),
  });
});

afterEach(() => {
  surface.dispose();
  tabs.dispose();
  preferences.dispose();
  vi.clearAllMocks();
  delete document.documentElement.dataset.theme;
});

let rev = 50;
async function open(kind: "default" | "incognito") {
  await page.viewport(1240, 800);
  await preferences.init();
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
  query(".links button:first-child").click();
  expect(native.command).toHaveBeenCalledWith("browser.history");
  query(".links button:nth-child(2)").click();
  expect(native.command).toHaveBeenCalledWith("browser.downloads");
  query(".links button:nth-child(3)").click();
  expect(native.command).toHaveBeenCalledWith("browser.extensions");
});

test("a private start page does not offer normal profile shortcuts or statistics", async () => {
  const screen = await open("incognito");
  expect(screen.container.querySelector(".newtab .links, .newtab .figures")).toBeNull();
  expect(screen.container.querySelector(".newtab .note")).not.toBeNull();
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
