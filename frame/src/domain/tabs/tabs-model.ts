import type { ItemsState, TabView } from "$shared/ipc/bindings";

export const ZERO_PROJECTION_REVISION = "00000000000000000000000000000000";

export type PresentationTab = {
  tab: TabView;
  active: string | null;
};

export function initialItemsState(): ItemsState {
  return {
    projection_revision: ZERO_PROJECTION_REVISION,
    profile: null,
    spaces: [],
    active_space_id: null,
    nodes: [],
    tabs: [],
    active: null,
    split_group: null,
  };
}

/**
 * Framework-free projection admission for privileged browser chrome.
 *
 * Rust emits fixed-width lowercase hexadecimal revisions from one monotonic
 * process-local sequence. Lexicographic ordering is therefore exact. Keep
 * this admission layer independent of Svelte so rendering migrations cannot
 * weaken stale-projection rejection.
 */
export class TabProjectionModel {
  #state: ItemsState;
  #appliedGlobalRevision: string;
  readonly #appliedTabRevisions = new Map<string, string>();
  readonly #positions = new Map<string, number>();
  #patchIndex: number | null = null;

  constructor(initial: ItemsState = initialItemsState()) {
    this.#state = initial;
    this.#appliedGlobalRevision = initial.projection_revision;
    for (const [index, tab] of initial.tabs.entries()) {
      this.#positions.set(tab.id, index);
      this.#appliedTabRevisions.set(tab.id, tab.projection_revision);
    }
  }

  get value(): ItemsState {
    return this.#state;
  }

  /** Position in the accepted order. A delta never adds or moves a tab. */
  indexOf(id: string): number {
    return this.#positions.get(id) ?? -1;
  }

  /** Last accepted update: null for a snapshot, -1 for a tab outside this window. */
  get patchIndex(): number | null {
    return this.#patchIndex;
  }

  applySnapshot(candidate: ItemsState): boolean {
    if (candidate.projection_revision <= this.#appliedGlobalRevision) return false;

    this.#appliedGlobalRevision = candidate.projection_revision;
    // Keep an unchanged row's object and reuse the order index on a tab
    // switch. Only an insertion, removal or move needs a new index.
    const current = this.#state.tabs;
    let orderChanged = current.length !== candidate.tabs.length;
    let rows: TabView[] | null = orderChanged ? [] : null;
    for (const [index, tab] of candidate.tabs.entries()) {
      const previous = this.#appliedTabRevisions.get(tab.id);
      if (previous === undefined || tab.projection_revision > previous) {
        this.#appliedTabRevisions.set(tab.id, tab.projection_revision);
      }
      const position = this.indexOf(tab.id);
      if (position !== index) orderChanged = true;
      const held = current[position];
      const row = held?.projection_revision === tab.projection_revision ? held : tab;
      if (!rows && (orderChanged || held !== row)) rows = current.slice(0, index);
      rows?.push(row);
    }
    if (orderChanged) {
      this.#positions.clear();
      candidate.tabs.forEach((tab, index) => this.#positions.set(tab.id, index));
    }
    this.#patchIndex = null;
    this.#state = { ...candidate, tabs: rows ?? current };
    return true;
  }

  applyTab(tab: TabView): boolean {
    if (!this.#admitTabRevision(tab)) return false;

    const index = this.indexOf(tab.id);
    this.#patchIndex = index;
    if (index !== -1) {
      const tabs = this.#state.tabs.slice();
      tabs[index] = tab;
      this.#state = { ...this.#state, tabs };
    }
    return true;
  }

  applyPresentation({ tab, active }: PresentationTab): boolean {
    // A presentation carries the active tab as it was when it was sent. One
    // that arrives after a newer snapshot (a page restored on the way out of
    // Settings, then a new tab opened) still brings its tab up to date, but
    // the snapshot's choice of tab stands.
    const current = tab.projection_revision > this.#appliedGlobalRevision;
    if (!this.#admitTabRevision(tab)) return false;

    const index = this.indexOf(tab.id);
    this.#patchIndex = index;
    const tabs = index === -1 ? this.#state.tabs : this.#state.tabs.slice();
    if (index !== -1) tabs[index] = tab;
    this.#state = { ...this.#state, tabs, active: current ? active : this.#state.active };
    return true;
  }

  #admitTabRevision(tab: TabView): boolean {
    const previous = this.#appliedTabRevisions.get(tab.id) ?? ZERO_PROJECTION_REVISION;
    if (tab.projection_revision <= previous) return false;

    this.#appliedTabRevisions.set(tab.id, tab.projection_revision);
    if (tab.projection_revision > this.#appliedGlobalRevision) {
      this.#appliedGlobalRevision = tab.projection_revision;
    }
    return true;
  }
}
