/** A bookmark the browser asked to show: Bookmark This Page names the one it
 *  added (or found), and the panel opens on it. Consumed once. */
let pending = $state<string | null>(null);

export const requested = () => pending;

export function request(id: string) {
  pending = id;
}

export function take(): string | null {
  const id = pending;
  pending = null;
  return id;
}

// The toolbar can remain mounted while the manager edits the same folder.
// Notify it only after native confirms a write, never with optimistic rows.
let changed = $state.raw<{ profile: string } | null>(null);
export const lastChange = () => changed;
export function saved(profile: string) {
  changed = { profile };
}
