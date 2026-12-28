import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({
  get: vi.fn(),
  snapshot: vi.fn(),
  set: vi.fn(),
  settle: vi.fn(),
  stop: vi.fn(),
  listener: null as null | ((event: { payload: string }) => void),
  listen: vi.fn(),
}));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    settingGet: native.get,
    settingSet: native.set,
    settingsSnapshot: native.snapshot,
  });
});
vi.mock("$domain/operations", () => ({ settle: native.settle }));
vi.mock("$shared/ipc/native-events", () => ({ events: { uiCommand: { listen: native.listen } } }));
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.resetAllMocks();
  native.listener = null;
  native.listen.mockImplementation((listener: typeof native.listener) => {
    native.listener = listener;
    return Promise.resolve(native.stop);
  });
  native.get.mockResolvedValue(null);
  native.snapshot.mockResolvedValue({});
  native.set.mockResolvedValue({ accepted: true, operation_id: "0000000000000001" });
  native.settle.mockResolvedValue({ outcome: "deferred", disposition: null });
});
afterEach(() => vi.useRealTimers());
describe("preference observation lifecycle", () => {
  it("keeps all profile routes when resetting browser preferences", async () => {
    const routes = '{"01J00000000000000000000001":"system"}';
    native.snapshot.mockResolvedValue({ "network.profile-proxies": routes });
    const preferences = await import("../preferences.svelte");
    await preferences.init();
    expect(await preferences.resetAll()).toBe(true);
    expect(preferences.value("network.profile-proxies")).toBe(routes);
    expect(native.set).not.toHaveBeenCalled();
    preferences.dispose();
  });
  it.each([null, "continue", "pages", "new-tab"])(
    "defaults startup to a new tab while preserving the stored choice %s",
    async (choice) => {
      native.snapshot.mockResolvedValue(choice === null ? {} : { "tabs.startup": choice });
      const preferences = await import("../preferences.svelte");
      await preferences.init();
      expect(preferences.value("tabs.startup")).toBe(choice ?? "new-tab");
      expect(native.snapshot).toHaveBeenCalledOnce();
      expect(native.get).not.toHaveBeenCalled();
      expect(native.set).not.toHaveBeenCalled();
      preferences.dispose();
    },
  );
  it("initializes once and keeps a live update ahead of an older startup read", async () => {
    const preferences = await import("../preferences.svelte");
    let finish!: (value: Record<string, string>) => void;
    native.snapshot.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = preferences.init();
    expect(preferences.init()).toBe(first);
    await Promise.resolve();
    native.listener?.({ payload: "preference.ui.accent=sage" });
    finish({
      "ui.accent": "sky",
      "ui.theme": "paper",
      "work.enabled": "true",
      "ai.enabled": "true",
    });
    await first;
    expect(native.listen).toHaveBeenCalledOnce();
    expect(native.snapshot).toHaveBeenCalledOnce();
    expect(native.get).not.toHaveBeenCalled();
    expect(preferences.value("ui.accent")).toBe("sage");
    expect(preferences.value("ui.theme")).toBe("paper");
    expect(preferences.value("work.enabled")).toBe("false");
    expect(preferences.value("ai.enabled")).toBe("false");
    preferences.dispose();
    expect(native.stop).toHaveBeenCalledOnce();
  });
  it("uses safe defaults on snapshot failure without retrying every key", async () => {
    native.snapshot.mockRejectedValue(new Error("Unavailable"));
    const preferences = await import("../preferences.svelte");
    await preferences.init();
    expect(preferences.value("tabs.startup")).toBe("new-tab");
    expect(native.get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    native.listener?.({ payload: "preference.ui.accent=rose" });
    expect(preferences.value("ui.accent")).toBe("rose");
    preferences.dispose();
  });
  it.each(["timeout", "dispose"])(
    "a late startup read cannot overwrite current settings after %s",
    async (end) => {
      const preferences = await import("../preferences.svelte");
      let finish!: (value: Record<string, string>) => void;
      native.snapshot.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const first = preferences.init();
      await Promise.resolve();
      expect(vi.getTimerCount()).toBe(1);
      if (end === "dispose") preferences.dispose();
      else await vi.advanceTimersByTimeAsync(2000);
      await first;
      expect(vi.getTimerCount()).toBe(0);
      expect(native.get).not.toHaveBeenCalled();
      if (end === "dispose") await preferences.init();
      native.listener?.({ payload: "preference.ui.accent=rose" });
      finish({ "ui.accent": "sky" });
      await Promise.resolve();
      expect(preferences.value("ui.accent")).toBe("rose");
      preferences.dispose();
    },
  );
  it("cannot leave a hung readback pending forever", async () => {
    const preferences = await import("../preferences.svelte");
    await preferences.init();
    native.get.mockImplementation(() => new Promise(() => {}));
    const pending = preferences.set("ui.accent", "sky");
    await vi.advanceTimersByTimeAsync(1500);
    await pending;
    expect(preferences.saving()).toBe(false);
    expect(preferences.saveFailed()).toBe(true);
    expect(preferences.value("ui.accent")).toBe("graphite");
    preferences.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels readback observation on disposal without overwriting the next generation", async () => {
    const preferences = await import("../preferences.svelte");
    await preferences.init();
    let finish!: (value: string) => void;
    native.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = preferences.set("ui.accent", "sky");
    await Promise.resolve();
    preferences.dispose();
    await pending;
    native.get.mockResolvedValue(null);
    await preferences.init();
    finish("sky");
    await Promise.resolve();
    expect(preferences.value("ui.accent")).toBe("graphite");
    expect(preferences.saveFailed()).toBe(false);
    preferences.dispose();
  });
  it("uses confirmed readback when the event was missed, without replacing a newer event", async () => {
    const preferences = await import("../preferences.svelte");
    await preferences.init();
    native.get.mockResolvedValue("sky");
    await preferences.set("ui.accent", "sky");
    expect(preferences.value("ui.accent")).toBe("sky");
    native.get.mockImplementation(async () => {
      native.listener?.({ payload: "preference.ui.accent=rose" });
      return "sage";
    });
    await preferences.set("ui.accent", "sage");
    expect(preferences.value("ui.accent")).toBe("rose");
    preferences.dispose();
  });
});
