import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import { flushSync } from "svelte";
import "$styles/global.css";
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
  delete document.documentElement.dataset.reduceMotion;
  tabs.dispose();
  vi.clearAllMocks();
});

let version = 20;
function project(count: number, active: number, prefix = "Document") {
  const stamp = revision(++version);
  emitNativeEvent("itemsChanged", {
    projection_revision: stamp,
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: Array.from({ length: count }, (_, index) =>
      tabFixture({ id: String(index), title: `${prefix} ${index}`, projection_revision: stamp }),
    ),
    active: String(active),
    split_group: null,
  });
  flushSync();
}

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

test("keyboard navigation opens the focused tab's native menu without switching the page", async () => {
  await tabs.init();
  project(12, 0);
  const screen = await render(TabStrip, { onSelect: tabs.activate });
  const buttons = screen.container.querySelectorAll<HTMLButtonElement>(".tab-open");
  buttons[0]!.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(buttons[1]);
  await userEvent.keyboard("{End}");
  expect(document.activeElement).toBe(buttons[11]);
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  const rect = buttons[11]!.getBoundingClientRect();
  expect(native.tabMenu).toHaveBeenCalledExactlyOnceWith(
    "11",
    rect.left + rect.width / 2,
    rect.bottom,
    expect.objectContaining({ page: true }),
  );
  await userEvent.keyboard("{Home}{ArrowRight}{ArrowLeft}");
  expect(document.activeElement).toBe(buttons[0]);
  const menu = new KeyboardEvent("keydown", {
    key: "ContextMenu",
    bubbles: true,
    cancelable: true,
  });
  buttons[0]!.dispatchEvent(menu);
  expect(menu.defaultPrevented).toBe(true);
  expect(native.tabMenu.mock.calls).toHaveLength(2);
  expect(native.activate).not.toHaveBeenCalled();
  await userEvent.keyboard("{ArrowRight}{Enter}");
  expect(native.activate).toHaveBeenCalledExactlyOnceWith("1");
});

test("only selection and resizing reveal a distant tab while ordinary wheels scroll the strip", async () => {
  await page.viewport(1000, 200);
  await tabs.init();
  project(15, 14);
  const screen = await render(TabStrip, { onSelect: tabs.activate });
  const list = screen.container.querySelector<HTMLElement>(".chrome-tab-list")!;
  const current = () =>
    list.querySelector<HTMLElement>('[data-selected="true"]')!.getBoundingClientRect();
  await expect.poll(() => list.scrollLeft).toBeGreaterThan(0);
  await page.viewport(680, 200);
  await expect.poll(() => current().right).toBeLessThanOrEqual(list.getBoundingClientRect().right);
  const wheel = (ctrlKey: boolean) => {
    const event = new WheelEvent("wheel", {
      deltaY: -120,
      ctrlKey,
      cancelable: true,
      bubbles: true,
    });
    list.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const atEnd = list.scrollLeft;
  expect(wheel(true)).toBe(false);
  expect(list.scrollLeft).toBe(atEnd);
  expect(wheel(false)).toBe(true);
  expect(list.scrollLeft).toBeLessThan(atEnd);
  const scrolled = list.scrollLeft;
  project(15, 14, "New title");
  expect(list.scrollLeft).toBe(scrolled);
  project(15, 0);
  expect(current().left).toBeGreaterThanOrEqual(list.getBoundingClientRect().left);
  expect(list.querySelectorAll("[data-zephium-tab-id]")).toHaveLength(15);
});

test.each([10, 30, 100])(
  "background updates keep the %i-tab order and present synchronously",
  async (count) => {
    await tabs.init();
    project(count, 0);
    const screen = await render(TabStrip, { onSelect: tabs.activate });
    const last = String(count - 1);
    const order = tabs.tabRows();
    const first = order[0]!.tab;
    const row = screen.container.querySelector(`[data-zephium-tab-id="${last}"]`)!;
    const label = row.querySelector("[data-zephium-tab-label]")!;
    for (let i = 0; i < 200; i++) {
      emitNativeEvent(
        "tabChanged",
        tabFixture({
          id: last,
          title: `Background ${i}`,
          projection_revision: revision(++version),
        }),
      );
      flushSync();
    }
    expect(tabs.tabRows()).toBe(order);
    expect(order[0]!.tab).toBe(first);
    expect(label.textContent).toBe("Background 199");
    expect(tabs.activeTab()).toBe(first);
    const presented = tabFixture({
      id: last,
      title: "Committed",
      url: "https://committed.example/",
      projection_revision: revision(++version),
    });
    emitNativeEvent("presentationTab", { tab: presented, active: last });
    // Native reads these attributes in the same dispatch, before a tick.
    expect(row.isConnected).toBe(true);
    expect(row.getAttribute("data-selected")).toBe("true");
    expect(row.getAttribute("data-zephium-tab-url")).toBe(presented.url);
    expect(row.getAttribute("data-zephium-projection-revision")).toBe(
      presented.projection_revision,
    );
    expect(label.textContent).toBe(presented.title);
    expect(tabs.tabRows()).toBe(order);
    expect(tabs.activeTab()).toBe(presented);
    emitNativeEvent("tabChanged", { ...presented, title: "Duplicate" });
    flushSync();
    expect(label.textContent).toBe(presented.title);
  },
);

test.each([false, true])(
  "tab edits keep one native projection with reduced motion %s",
  async (reduce) => {
    document.documentElement.dataset.reduceMotion = String(reduce);
    const skipMotion = reduce || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    await page.viewport(1000, 200);
    await tabs.init();
    project(2, 0);
    const screen = await render(TabStrip, { onSelect: tabs.activate });
    const list = screen.container.querySelector<HTMLElement>(".chrome-tab-list")!;
    expect(list.querySelector("[data-zephium-tab-id]")!.getAnimations()).toHaveLength(0);
    project(3, 2);
    await Promise.resolve();
    const row = list.querySelector<HTMLElement>('[data-zephium-tab-id="2"]')!;
    expect(
      row.getAnimations().some((a) => a instanceof Animation && !(a instanceof CSSTransition)),
    ).toBe(!skipMotion);
    project(2, 0);
    expect(list.querySelectorAll("[data-zephium-tab-id]")).toHaveLength(2);
    expect(list.querySelectorAll("[data-zephium-tab-label]")).toHaveLength(2);
    expect(list.querySelector('[data-zephium-tab-id="2"]')).toBeNull();
    if (skipMotion) expect(list.querySelector("[inert]")).toBeNull();
  },
);
