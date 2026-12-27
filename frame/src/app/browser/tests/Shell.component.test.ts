import "$styles/global.css";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import { emitNativeEvent } from "$shared/testing/native-events";
import { tabFixture, revision, spaceFixture } from "$shared/testing/fixtures";
import { tabs } from "$domain/tabs";
import { surface } from "$domain/surface";
import Shell from "../Shell.svelte";

const native = vi.hoisted(() => ({
  runCommand: vi.fn(async () => ({ accepted: true, operation_id: null })),
  activate: vi.fn(async () => ({ accepted: true, operation_id: "activate" })),
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    pagePermissionCardHost: async () => {},
    tabsBootstrap: async () => {},
    sidebarSetHidden: async () => {},
    tabsActivate: native.activate,
    runCommand: native.runCommand,
    noteCall: async (profile) => ({ profile, response: { kind: "page", items: [], next: null } }),
  });
});
afterEach(() => {
  surface.dispose();
  tabs.dispose();
  vi.clearAllMocks();
});

function tabNode(tab: ReturnType<typeof tabFixture>) {
  return {
    id: `node-${tab.id}`,
    parent_id: null,
    section: "today" as const,
    kind: { type: "tab" as const, tab_id: tab.id },
  };
}

test("Settings stands beside the tab rail and returns to the same web tab", async () => {
  await surface.init();
  await tabs.init();
  const tab = tabFixture();
  const items = {
    projection_revision: revision(10),
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [tabNode(tab)],
    tabs: [tab],
    active: tab.id,
    split_group: null,
  };
  emitNativeEvent("itemsChanged", items);
  const screen = await render(Shell);
  emitNativeEvent("uiCommand", "browser.settings");
  expect(screen.container.querySelector('[data-zephium-surface="settings"]')).not.toBeNull();
  await expect
    .poll(() => screen.container.querySelector(".settings-sidebar-navigation"), { timeout: 10000 })
    .not.toBeNull();
  // The tab stays one click away in the rail beside the settings panel.
  expect(screen.container.querySelector(`[data-zephium-tab-id="${tab.id}"]`)).not.toBeNull();
  await screen.getByRole("button", { name: "Back to browsing", exact: true }).click();
  expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("browser.return");
  expect(surface.currentPage()).toBe("settings");
  emitNativeEvent("browserReturn", { ...items, projection_revision: revision(11) });
  expect(screen.container.querySelector('[data-zephium-surface="browse"]')).not.toBeNull();
  const rows = screen.container.querySelectorAll(`[data-zephium-tab-id="${tab.id}"]`);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.querySelector("[data-zephium-tab-label]")?.textContent).toBe(tab.title);
  expect(screen.container.querySelector<HTMLInputElement>("[data-zephium-address]")?.value).toBe(
    "example.com",
  );
});

test("Notes keeps the tab rail, and selecting a web tab returns to it without Work controls", async () => {
  await page.viewport(900, 640);
  await surface.init();
  await tabs.init();
  const tab = tabFixture();
  const second = tabFixture({ id: "tab-2", title: "Guide", url: "https://guide.example/" });
  const items = {
    projection_revision: revision(20),
    profile: { id: "profile", name: "Personal", kind: "default" as const },
    spaces: [spaceFixture("space", "Home")],
    active_space_id: "space",
    nodes: [tabNode(tab), tabNode(second)],
    tabs: [tab, second],
    active: tab.id,
    split_group: null,
  };
  emitNativeEvent("itemsChanged", items);
  const screen = await render(Shell);
  const column = screen.container.querySelector("aside")!;
  expect(screen.container.querySelector(".shelf")).not.toBeNull();

  emitNativeEvent("uiCommand", "browser.notes");
  await expect.poll(() => column.style.width).toBe("56px");
  await expect
    .poll(() => screen.container.querySelector('[data-page="notes"] .notes-page'), {
      timeout: 10000,
    })
    .not.toBeNull();
  expect(screen.container.querySelector("aside")).toBe(column);
  const rail = page.elementLocator(column);
  for (const name of ["Account", "Work", "Browse"]) {
    expect(rail.getByRole("button", { name, exact: true }).query()).toBeNull();
  }
  await rail.getByRole("button", { name: second.title, exact: true }).click();
  expect(native.activate).toHaveBeenCalledExactlyOnceWith(second.id);
  expect(surface.currentPage()).toBe("notes");
  expect(tabs.activeId()).toBe(tab.id);

  emitNativeEvent("browserReturn", { ...items, projection_revision: revision(21) });
  emitNativeEvent("itemsChanged", {
    ...items,
    active: second.id,
    projection_revision: revision(22),
  });
  await expect.poll(() => screen.container.querySelector(".shelf")).not.toBeNull();
  expect(screen.container.querySelector("aside")).toBe(column);
  expect(screen.container.querySelector(".notes-page, .account-trigger")).toBeNull();
  expect(surface.currentPage()).toBeNull();
  expect(tabs.activeId()).toBe(second.id);
  expect(screen.container.querySelector<HTMLInputElement>("[data-zephium-address]")?.value).toBe(
    "guide.example",
  );
});

test("leaving Notes or Settings restores the sidebar without a Work switch", async () => {
  await surface.init();
  await tabs.init();
  const tab = tabFixture();
  const items = {
    projection_revision: revision(30),
    profile: { id: "profile", name: "Personal", kind: "default" as const },
    spaces: [spaceFixture("space", "Home")],
    active_space_id: "space",
    nodes: [tabNode(tab)],
    tabs: [tab],
    active: tab.id,
    split_group: null,
  };
  emitNativeEvent("itemsChanged", items);
  const screen = await render(Shell);
  const column = screen.container.querySelector("aside")!;
  const expanded = column.style.width;
  const shown = () => ({
    width: column.style.width,
    resize: !!screen.container.querySelector('[aria-label="Resize sidebar"]'),
    toggle: !!screen.container.querySelector('[aria-label="Toggle sidebar"]'),
    modes: !!screen.container.querySelector('[aria-label="Switch between Browse and Work"]'),
  });
  const browse = { width: expanded, resize: true, toggle: true, modes: false };
  expect(shown()).toEqual(browse);

  for (let round = 0; round < 2; round++) {
    emitNativeEvent("uiCommand", "browser.notes");
    await expect.poll(() => column.style.width).toBe("56px");
    emitNativeEvent("uiCommand", "browser.return");
    await expect.poll(shown).toEqual(browse);
  }

  emitNativeEvent("uiCommand", "browser.settings");
  await expect
    .poll(() => screen.container.querySelector(".settings-sidebar-navigation"), { timeout: 10000 })
    .not.toBeNull();
  emitNativeEvent("browserReturn", { ...items, projection_revision: revision(31) });
  await expect.poll(shown).toEqual(browse);
  expect(screen.container.querySelector(".settings-sidebar-navigation")).toBeNull();
});
