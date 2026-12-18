import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import type { BookmarkCall, BookmarkResponse, BookmarkView } from "$shared/ipc/bindings";
import * as reveal from "../lib/reveal.svelte";
import BookmarksBar from "../components/BookmarksBar.svelte";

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
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({ bookmarkCall: native.call, browserOpenUrl: native.open });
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
