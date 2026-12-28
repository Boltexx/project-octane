import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { blocker } from "$domain/blocker";
import ProtectionControls from "../components/ProtectionControls.svelte";

const native = vi.hoisted(() => ({
  kind: "default",
  stats: vi.fn(async (_profile: string) => ({
    status: "ok" as const,
    data: { today: 123, last7Days: 456, days: [] },
  })),
}));
vi.mock("$domain/tabs", () => ({
  tabs: { profile: () => ({ id: "p", kind: native.kind }) },
}));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({ blockerStats: native.stats });
});

vi.mock("$domain/blocker", () => ({
  blocker: {
    status: () => ({
      protection: "disabled",
      preference: "authoritative",
      desired_enabled: false,
      can_enable: true,
      can_refresh_sources: true,
      source_phase: "fresh",
      source_installed_provenance: "release_bundle",
      retryable: false,
    }),
    refresh: vi.fn().mockResolvedValue(undefined),
    setEnabled: vi.fn(),
    refreshSources: vi.fn(),
  },
}));

afterEach(() => {
  native.kind = "default";
  vi.clearAllMocks();
});

test("profile totals are distinct from rule counts and carry a time window", async () => {
  const screen = await render(ProtectionControls);
  await expect.element(screen.getByText("123")).toBeVisible();
  expect(native.stats).toHaveBeenCalledExactlyOnceWith("p");
  expect(screen.container.textContent).toContain("Today 123");
  expect(screen.container.textContent).toContain("Last 7 days 456");
  expect(screen.container.textContent).toContain("Using built-in lists.");
  expect(screen.container.textContent).not.toContain("blocking rules installed.");
});

test("private settings never query or display regular profile counts", async () => {
  native.kind = "incognito";
  const screen = await render(ProtectionControls);
  expect(native.stats).not.toHaveBeenCalled();
  expect(screen.container.textContent).not.toContain("Blocked requests");
});

test("the real toggle dispatches intent and never invents applied protection", async () => {
  let complete!: (result: blocker.BlockerMutationResult) => void;
  vi.mocked(blocker.setEnabled).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const screen = await render(ProtectionControls);
  const toggle = screen.getByRole("switch", { name: "Block ads and trackers" });
  await toggle.click();
  expect(blocker.setEnabled).toHaveBeenCalledExactlyOnceWith(true);
  await expect.element(toggle).toBeDisabled();
  expect(screen.container.textContent).toContain("Protection is off for this profile.");
  complete({ state: "unavailable" });
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Could not confirm this change");
  await expect.element(toggle).toBeEnabled();
  expect(screen.container.textContent).not.toContain("Protection is active.");
});

test("filter refresh uses the real updater and reports pending settlement", async () => {
  vi.mocked(blocker.refreshSources).mockResolvedValueOnce({
    state: "pending",
    operation_id: "refresh",
  });
  const screen = await render(ProtectionControls);
  await screen.getByRole("button", { name: "Check for updates" }).click();
  expect(blocker.refreshSources).toHaveBeenCalledExactlyOnceWith();
  await expect.element(screen.getByRole("status")).toHaveTextContent("still being applied");
});
