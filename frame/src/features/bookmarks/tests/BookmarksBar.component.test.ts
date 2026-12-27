import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import "$styles/global.css";
import type { BookmarkCall, BookmarkResponse, BookmarkView } from "$shared/ipc/bindings";
import * as reveal from "../lib/reveal.svelte";
import BookmarksBar from "../components/BookmarksBar.svelte";
import { uiCommands } from "$domain/ui-commands";
import { emitNativeEvent } from "$shared/testing/native-events";
import { takeRequest } from "../lib/interactions.svelte";

const item = (id: string, title: string, url: string | null, children = 0): BookmarkView => ({
  id,
  title,
  url,
  icon: null,
  children,
  parent: null,
});

const root = [
  item("reading", "Reading", null, 1),
  item("rust", "Rust docs", "https://rust-lang.org/"),
];
const reading = [item("essay", "Long read", "https://essay.example/a")];

const native = vi.hoisted(() => ({
  call: vi.fn(),
  open: vi.fn(async () => ({ operation_id: null, accepted: true })),
  popup: vi.fn(async () => true),
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    bookmarkCall: native.call,
    browserOpenUrl: native.open,
    bookmarkMenuPopup: native.popup,
  });
});

function answer(call: BookmarkCall): BookmarkResponse {
  if (call.kind === "reveal") return { kind: "listing", folder: null, path: [], items: root };
  if (call.kind === "list" && call.folder === "reading") {
    return {
      kind: "listing",
      folder: "reading",
      path: [{ id: "reading", title: "Reading" }],
      items: reading,
    };
  }
  if (call.kind === "list") return { kind: "listing", folder: null, path: [], items: root };
  return { kind: "error", error: "missing" };
}

afterEach(() => {
  uiCommands.dispose();
  reveal.take();
  vi.clearAllMocks();
});

test("the toolbar reads the focused profile, browses folders, and opens saved links", async () => {
  native.call.mockImplementation(async (_profile: string, call: BookmarkCall) => answer(call));
  const screen = await render(BookmarksBar, { profile: "profile-main" });

  await expect.element(screen.getByRole("button", { name: "Rust docs" })).toBeVisible();
  expect(native.call).toHaveBeenCalledWith("profile-main", { kind: "list", folder: null });

  await userEvent.click(screen.getByRole("button", { name: "Reading" }));
  await expect.element(screen.getByRole("button", { name: "Long read" })).toBeVisible();
  expect(native.call).toHaveBeenLastCalledWith("profile-main", {
    kind: "list",
    folder: "reading",
  });

  await userEvent.click(screen.getByRole("button", { name: "Long read" }));
  expect(native.open).toHaveBeenCalledExactlyOnceWith("https://essay.example/a", false);

  await userEvent.click(screen.getByRole("button", { name: "Bookmarks", exact: true }));
  await expect.element(screen.getByRole("button", { name: "Rust docs" })).toBeVisible();
});

test("a missing profile does not read bookmark data", async () => {
  await render(BookmarksBar, { profile: null });
  expect(native.call).not.toHaveBeenCalled();
});

test("a native add result reveals the bookmark in the active profile's toolbar", async () => {
  native.call.mockImplementation(async (_profile: string, call: BookmarkCall) => answer(call));
  reveal.request("rust");
  const screen = await render(BookmarksBar, { profile: "profile-main" });

  await expect
    .element(screen.getByRole("button", { name: "Rust docs" }))
    .toHaveAttribute("data-highlighted", "true");
  expect(native.call).toHaveBeenCalledWith("profile-main", { kind: "reveal", id: "rust" });
});

test("overflow arrows and keyboard navigation reach the last bookmark without scrolling chrome", async () => {
  await page.viewport(680, 480);
  const items = Array.from({ length: 24 }, (_, i) =>
    item(
      String(i),
      "Saved article " + i + " - technical documentation",
      "https://example.org/" + i,
    ),
  );
  native.call.mockResolvedValue({ kind: "listing", folder: null, path: [], items });
  const onmanage = vi.fn();
  const screen = await render(BookmarksBar, { profile: "p", onmanage });
  const next = screen.getByRole("button", { name: "Next bookmarks" });
  const prev = screen.getByRole("button", { name: "Previous bookmarks" });
  await expect.element(next).toBeEnabled();
  await expect.element(prev).toBeDisabled();
  await next.click();
  await expect.element(prev).toBeEnabled();
  const viewport = screen.container.querySelector<HTMLElement>(".bookmark-items")!;
  expect(viewport.scrollLeft).toBeGreaterThan(0);
  await prev.click();
  await expect.element(prev).toBeDisabled();
  const first = screen.getByRole("button", { name: /^Saved article 0 /u });
  const last = screen.getByRole("button", { name: /^Saved article 23 /u });
  (first.element() as HTMLElement).focus();
  await userEvent.keyboard("{End}");
  await expect.element(last).toHaveFocus();
  expect(last.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    viewport.getBoundingClientRect().right + 1,
  );
  await userEvent.keyboard("{Home}{ArrowRight}");
  await expect.element(screen.getByRole("button", { name: /^Saved article 1 /u })).toHaveFocus();
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(680);
  await screen.getByRole("button", { name: "Manage bookmarks" }).click();
  expect(onmanage).toHaveBeenCalledOnce();
});

test("changing profiles clears the toolbar immediately and invalidates a native menu", async () => {
  await uiCommands.init();
  let resolve!: (value: BookmarkResponse) => void;
  native.call.mockImplementation((profile: string, call: BookmarkCall) =>
    profile === "b"
      ? new Promise<BookmarkResponse>((finish) => (resolve = finish))
      : Promise.resolve(answer(call)),
  );
  const onmanage = vi.fn();
  const screen = await render(BookmarksBar, { profile: "a", onmanage });
  const button = screen.getByRole("button", { name: "Rust docs" });
  await expect.element(button).toBeVisible();
  button
    .element()
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 123, clientY: 21 }));
  expect(native.popup).toHaveBeenCalledExactlyOnceWith(123, 21, false);
  await screen.rerender({ profile: "b", onmanage });
  await expect.element(button).not.toBeInTheDocument();
  emitNativeEvent("uiCommand", "bookmark.menu.rename");
  resolve({ kind: "listing", folder: null, items: reading, path: [] });
  await expect.element(screen.getByRole("button", { name: "Long read" })).toBeVisible();
  expect(onmanage).not.toHaveBeenCalled();
});

test("the native menu hands a single profile-scoped edit to the manager", async () => {
  await uiCommands.init();
  native.call.mockImplementation(async (_profile: string, call: BookmarkCall) => answer(call));
  const onmanage = vi.fn();
  const screen = await render(BookmarksBar, { profile: "a", onmanage });
  const button = screen.getByRole("button", { name: "Rust docs" });
  await expect.element(button).toBeVisible();
  (button.element() as HTMLElement).focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() => expect(native.popup).toHaveBeenCalledOnce());
  emitNativeEvent("uiCommand", "bookmark.menu.move");
  await vi.waitFor(() => expect(onmanage).toHaveBeenCalledOnce());
  expect(takeRequest("b")).toBeNull();
  expect(takeRequest("a")).toEqual({ profile: "a", id: "rust", action: "move" });
  expect(takeRequest("a")).toBeNull();
});

test("confirmed writes refresh only the toolbar showing their profile", async () => {
  native.call.mockImplementation(async (_profile: string, call: BookmarkCall) => answer(call));
  const screen = await render(BookmarksBar, { profile: "a" });
  await expect.element(screen.getByRole("button", { name: "Rust docs" })).toBeVisible();
  reveal.saved("b");
  await new Promise(requestAnimationFrame);
  expect(native.call).toHaveBeenCalledTimes(1);
  native.call.mockResolvedValue({ kind: "listing", folder: null, items: reading, path: [] });
  reveal.saved("a");
  await expect.element(screen.getByRole("button", { name: "Long read" })).toBeVisible();
  expect(native.call).toHaveBeenCalledTimes(2);
});
