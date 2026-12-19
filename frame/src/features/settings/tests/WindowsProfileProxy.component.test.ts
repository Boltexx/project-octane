import { beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { ProfileView } from "$shared/ipc/bindings";
import ProxyRows from "../components/ProxyRows.svelte";

const first: ProfileView = { id: "01J00000000000000000000001", name: "Home", kind: "default" };
const second: ProfileView = { id: "01J00000000000000000000002", name: "Travel", kind: "named" };
const state = vi.hoisted(() => ({
  profile: null as ProfileView | null,
  routes: "{}",
  set: vi.fn(),
}));
vi.mock("$shared/platform", () => ({ IS_MAC: false, IS_WINDOWS: true }));
vi.mock("$domain/tabs", () => ({ tabs: { profile: () => state.profile } }));
vi.mock("$domain/preferences", () => ({
  preferences: {
    value: (key: string) =>
      key === "network.profile-proxies" ? state.routes : key === "network.proxy" ? "system" : "",
    saving: () => false,
    saveFailed: () => false,
    set: state.set,
  },
}));

beforeEach(() => {
  state.profile = first;
  state.routes = JSON.stringify({ [second.id]: "http example.org:3128" });
  state.set.mockClear();
});

test("a profile can save a manual route only together with a valid address", async () => {
  const screen = await render(ProxyRows);
  expect(screen.container.textContent).toContain("Surfshark");
  expect(screen.container.textContent).toContain("Restart Octane Browser");
  await expect
    .element(screen.getByRole("heading", { name: "Default browser proxy" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Proxy for Home" }).click();
  await screen.getByRole("option", { name: "SOCKS5 proxy" }).click();
  const input = screen.getByRole("textbox", { name: "Proxy address" });
  const save = screen.getByRole("button", { name: "Save" });
  for (const address of ["", "user:pass@proxy.test:3128", "host.test:0", "127.0.0.1:65536"]) {
    await input.fill(address);
    await save.click();
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
  }
  expect(state.set).not.toHaveBeenCalled();
  await input.fill(" [::1]:1080 ");
  await save.click();
  expect(state.set).toHaveBeenCalledExactlyOnceWith(
    "network.profile-proxies",
    JSON.stringify({ [first.id]: "socks5 [::1]:1080", [second.id]: "http example.org:3128" }),
  );
});

test.each([
  ["Use system proxy", { [first.id]: "system", [second.id]: "socks5 proxy.test:80" }],
  ["Use browser default", { [second.id]: "socks5 proxy.test:80" }],
] as const)("choosing %s preserves the other profile", async (label, expected) => {
  state.routes = JSON.stringify({
    [first.id]: "http host.test:8000",
    [second.id]: "socks5 proxy.test:80",
  });
  const screen = await render(ProxyRows);
  await expect.element(screen.getByRole("textbox")).toHaveValue("host.test:8000");
  await screen.getByRole("button", { name: "Proxy for Home" }).click();
  await screen.getByRole("option", { name: label }).click();
  expect(state.set).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Save" }).click();
  expect(state.set).toHaveBeenCalledExactlyOnceWith(
    "network.profile-proxies",
    JSON.stringify(expected),
  );
});

test("submitting after the focused profile changes cannot write a stale draft", async () => {
  const screen = await render(ProxyRows);
  await screen.getByRole("button", { name: "Proxy for Home" }).click();
  await screen.getByRole("option", { name: "Use system proxy" }).click();
  state.profile = second;
  await screen.getByRole("button", { name: "Save" }).click();
  expect(state.set).not.toHaveBeenCalled();
});

test("private browsing never offers or saves profile routes", async () => {
  state.profile = { ...first, kind: "incognito" };
  const screen = await render(ProxyRows);
  expect(screen.container.querySelector('[data-setting="network.profile-proxies"]')).toBeNull();
  expect(state.set).not.toHaveBeenCalled();
});

test("invalid saved data cannot be replaced with a fresh empty map", async () => {
  state.routes = "{";
  const screen = await render(ProxyRows);
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(screen.getByRole("button", { name: "Proxy for Home" }).elements()).toHaveLength(0);
  expect(state.set).not.toHaveBeenCalled();
});
