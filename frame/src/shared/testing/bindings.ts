import type { commands } from "../ipc/bindings";
import { preferenceDefaults } from "../lib/preference-defaults";

type Commands = typeof commands;

/** Explicit overrides only: an unexpected native call must fail the test. */
export function mockBindings(overrides: Partial<Commands> = {}): { commands: Commands } {
  // A fixture with a single-key store also provides a snapshot of that store.
  // Explicit snapshot overrides exercise batching, failure and cancellation.
  const read = overrides.settingGet;
  if (read && !overrides.settingsSnapshot) {
    overrides = {
      ...overrides,
      settingsSnapshot: async () => {
        const values: Record<string, string> = {};
        await Promise.all(
          Object.keys(preferenceDefaults).map(async (key) => {
            const value = await read(key);
            if (value !== null) values[key] = value;
          }),
        );
        return values;
      },
    };
  }
  return {
    commands: new Proxy(overrides as Commands, {
      get(target, key, receiver) {
        if (typeof key === "symbol" || key === "then") return undefined;
        if (!Object.hasOwn(target, key)) throw new Error(`Unmocked native command: ${key}`);
        return Reflect.get(target, key, receiver);
      },
    }),
  };
}
