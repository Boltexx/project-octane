import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { emitNativeEvent } from "$shared/testing/native-events";
import { revision, tabFixture } from "$shared/testing/fixtures";
import { tabs } from "$domain/tabs";
import TabStrip from "../components/TabStrip.svelte";

const native = vi.hoisted(() => ({
  open: vi.fn(async () => ({ operation_id: "open", accepted: true })),
  activate: vi.fn(async (_id: string) => ({ operation_id: "activate", accepted: true })),
  close: vi.fn(async (_id: string) => ({ operation_id: "close", accepted: true })),
  tabMenu: vi.fn(async () => true),
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    tabsBootstrap: async () => undefined,
    tabsOpen: native.open,
    tabsActivate: native.activate,
    tabsClose: native.close,
    tabMenuPopup: native.tabMenu,
  });
});

afterEach(() => {
  tabs.dispose();
  vi.clearAllMocks();
});

test("horizontal tabs preserve native projections and route select, close, new, and menu actions", async () => {
  await tabs.init();
  const docs = tabFixture({ id: "docs", title: "Docs", url: "https://docs.example/" });
  const news = tabFixture({ id: "news", title: "News", url: "https://news.example/" });
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(1),
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [docs, news].map((tab) => ({
      id: `node-${tab.id}`,
      parent_id: null,
      section: "today" as const,
      kind: { type: "tab" as const, tab_id: tab.id },
    })),
    tabs: [docs, news],
    active: docs.id,
    split_group: null,
  });

  const screen = await render(TabStrip, { onSelect: (id) => tabs.activate(id) });
  const docsRow = screen.container.querySelector<HTMLElement>(
    `[data-zephium-tab-id="${docs.id}"]`,
  )!;
  expect(docsRow.getAttribute("data-zephium-tab-url")).toBe(docs.url);
  expect(docsRow.getAttribute("data-zephium-projection-revision")).toBe(docs.projection_revision);
  expect(docsRow.querySelector("[data-zephium-tab-label]")?.textContent).toBe(docs.title);
  expect(docsRow.getAttribute("data-selected")).toBe("true");

  await userEvent.click(screen.getByRole("button", { name: "News", exact: true }));
  expect(native.activate).toHaveBeenCalledExactlyOnceWith(news.id);

  await userEvent.click(screen.getByRole("button", { name: /close.*docs/i }));
  expect(native.close).toHaveBeenCalledExactlyOnceWith(docs.id);

  await userEvent.click(screen.getByRole("button", { name: "Docs", exact: true }), {
    button: "right",
  });
  expect(native.tabMenu).toHaveBeenCalledExactlyOnceWith(
    docs.id,
    expect.any(Number),
    expect.any(Number),
    expect.objectContaining({ page: true, others: true }),
  );

  await userEvent.click(screen.getByRole("button", { name: "New tab", exact: true }));
  expect(native.open).toHaveBeenCalledExactlyOnceWith();
});

test("the only empty tab cannot be closed from its strip", async () => {
  await tabs.init();
  const blank = tabFixture({ id: "blank", title: "Blank", url: null });
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(2),
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: [blank],
    active: blank.id,
    split_group: null,
  });

  const screen = await render(TabStrip, { onSelect: vi.fn() });
  expect(screen.container.querySelector(".tab-close")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "New tab", exact: true }));
  expect(native.open).toHaveBeenCalledExactlyOnceWith();
});

test("the new-tab button stays beside the last tab instead of at the far edge", async () => {
  await tabs.init();
  const first = tabFixture({ id: "first", title: "First", url: "https://first.example/" });
  const last = tabFixture({ id: "last", title: "Last", url: "https://last.example/" });
  emitNativeEvent("itemsChanged", {
    projection_revision: revision(3),
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [first, last].map((tab) => ({
      id: `node-${tab.id}`,
      parent_id: null,
      section: "today" as const,
      kind: { type: "tab" as const, tab_id: tab.id },
    })),
    tabs: [first, last],
    active: last.id,
    split_group: null,
  });

  const screen = await render(TabStrip, { onSelect: vi.fn() });
  const strip = screen.container.querySelector<HTMLElement>("[data-zephium-tab-strip]")!;
  const list = strip.querySelector<HTMLElement>(".chrome-tab-list")!;
  const addButton = screen.getByRole("button", { name: "New tab", exact: true }).element();

  expect(list.nextElementSibling).toBe(addButton);
  expect(getComputedStyle(strip).flexGrow).toBe("0");
  expect(getComputedStyle(list).flexGrow).toBe("0");
  const gap = addButton.getBoundingClientRect().left - list.getBoundingClientRect().right;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(8);
});
