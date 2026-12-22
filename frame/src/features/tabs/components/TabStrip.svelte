<script lang="ts">
  import * as m from "$shared/i18n/messages";
  import { Add01Icon } from "@hugeicons/core-free-icons";
  import { tabs } from "$domain/tabs";
  import type { TabView } from "$shared/ipc/bindings";
  import Icon from "$shared/ui/Icon";
  import TabRow from "./TabRow.svelte";

  let { onSelect }: { onSelect: (id: string) => void } = $props();
  let entries = $derived(tabs.tabs());
  let activeId = $derived(tabs.activeId());
  let closable = $derived(
    new Set(entries.filter((tab) => !tabs.loneNewTab(tab.id)).map((tab) => tab.id)),
  );

  function contextMenu(event: MouseEvent, tab: TabView) {
    event.preventDefault();
    tabs.openTabMenu(tab.id, event.clientX, event.clientY);
  }

  function noopPointer(_event: PointerEvent, _tab?: TabView) {}
  function noopMove(_event: PointerEvent) {}
</script>

<nav class="chrome-tab-strip" aria-label={m.open_tabs()} data-zephium-tab-strip>
  <ul class="chrome-tab-list" role="list">
    {#each entries as tab, index (tab.id)}
      <TabRow
        cascade={index}
        topbar
        {tab}
        active={tab.id === activeId}
        closable={closable.has(tab.id)}
        splitCandidate={false}
        class="chrome-tab"
        {onSelect}
        onClose={tabs.close}
        onContextMenu={contextMenu}
        onPointerDown={noopPointer}
        onPointerMove={noopMove}
        onPointerUp={noopMove}
        onPointerCancel={noopMove}
      />
    {/each}
  </ul>
  <button
    type="button"
    class="chrome-new-tab"
    aria-label={m.new_tab()}
    title={m.new_tab()}
    onclick={tabs.open}
  >
    <Icon icon={Add01Icon} size={17} />
  </button>
</nav>

<style>
  .chrome-tab-strip {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 2px;
    min-width: 0;
    height: 32px;
  }

  .chrome-tab-list {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 2px;
    min-width: 0;
    height: 32px;
    margin: 0;

    /* Reserve the active tab's flared feet inside the scrolling clip. */
    padding: 0 8px;
    overflow-x: auto;
    overscroll-behavior-inline: contain;
    scrollbar-width: none;
    list-style: none;
  }

  .chrome-tab-list::-webkit-scrollbar {
    display: none;
  }

  .chrome-new-tab {
    display: grid;
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-capsule);
    background: transparent;
    color: var(--color-label-secondary);
    place-items: center;
    cursor: default;
    transition:
      background-color var(--motion-fast) var(--ease-out),
      color var(--motion-fast) var(--ease-out);
  }

  .chrome-new-tab:hover {
    background: var(--color-fill-hover);
    color: var(--color-text);
  }

  .chrome-new-tab:active {
    background: var(--row-pressed);
  }

  .chrome-new-tab:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
  }

  @media (forced-colors: active) {
    .chrome-new-tab:hover {
      outline: 1px solid Highlight;
    }
  }
</style>
