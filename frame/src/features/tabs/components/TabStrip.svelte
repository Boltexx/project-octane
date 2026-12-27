<script lang="ts">
  import { untrack } from "svelte";
  import { on } from "svelte/events";
  import * as m from "$shared/i18n/messages";
  import { Add01Icon } from "@hugeicons/core-free-icons";
  import { preferences } from "$domain/preferences";
  import { tabs } from "$domain/tabs";
  import type { TabView } from "$shared/ipc/bindings";
  import { ListMotion } from "$shared/lib/list-motion";
  import Icon from "$shared/ui/Icon";
  import TabRow from "./TabRow.svelte";

  let { onSelect, splitting = false }: { onSelect: (id: string) => void; splitting?: boolean } =
    $props();
  let entries = $derived(tabs.tabs());
  let activeId = $derived(tabs.activeId());
  let closable = $derived(
    new Set(entries.filter((tab) => !tabs.loneNewTab(tab.id)).map((tab) => tab.id)),
  );
  let list: HTMLUListElement;
  let width = $state(0);
  const shape = $derived(entries.map((tab) => tab.id).join(" "));
  const motion = new ListMotion({ enter: () => "grow" });

  // Only edits to a previously visible strip get motion. Never put a fading
  // row into an overflowing strip, where it could extend the scroll range.
  $effect.pre(() => {
    void shape;
    untrack(() => {
      if (list?.childElementCount && list.scrollWidth <= list.clientWidth) motion.capture(list);
    });
  });
  $effect(() => {
    void shape;
    untrack(() => motion.play(list.scrollWidth <= list.clientWidth ? list : undefined));
  });

  // Reconcile geometry after a selection or resize. Title/loading updates
  // must not pull the strip back while someone scrolls to another tab.
  $effect(() => {
    void shape;
    if (!activeId || !width || list.scrollWidth <= width) return;
    const current = list.querySelector<HTMLElement>('[data-zephium-tab-id][data-selected="true"]');
    current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  });

  // A conventional wheel can reach off-screen tabs too. Leave pinch/zoom,
  // horizontal gestures and modified wheel events to the browser.
  $effect(() =>
    on(
      list,
      "wheel",
      (event) => {
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          event.deltaX ||
          !event.deltaY ||
          list.scrollWidth <= list.clientWidth
        )
          return;
        event.preventDefault();
        const direction = list.matches(":dir(rtl)") ? -1 : 1;
        const unit =
          event.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? 32
            : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
              ? list.clientWidth
              : 1;
        list.scrollLeft += direction * unit * event.deltaY;
      },
      { passive: false },
    ),
  );

  function contextMenu(event: MouseEvent, tab: TabView) {
    event.preventDefault();
    tabs.openTabMenu(tab.id, event.clientX, event.clientY);
  }

  function navigate(event: KeyboardEvent, tab: TabView) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const button = event.currentTarget as HTMLButtonElement;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      if (event.repeat) return;
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      const rect = button.getBoundingClientRect();
      tabs.openTabMenu(tab.id, rect.left + rect.width / 2, rect.bottom);
      return;
    }
    if (event.shiftKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [
      ...list.querySelectorAll<HTMLButtonElement>("[data-zephium-tab-id] .tab-open"),
    ];
    const forward = (event.key === "ArrowRight") !== list.matches(":dir(rtl)");
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : buttons.indexOf(button) + (forward ? 1 : -1);
    buttons[next]?.focus();
  }

  function noopPointer(_event: PointerEvent, _tab?: TabView) {}
  function noopMove(_event: PointerEvent) {}
</script>

<nav
  class="chrome-tab-strip"
  aria-label={m.open_tabs()}
  data-zephium-tab-strip
  data-close-buttons={preferences.value("tabs.close-button")}
>
  <ul class="chrome-tab-list" role="list" bind:this={list} bind:clientWidth={width}>
    {#each entries as tab, index (tab.id)}
      <TabRow
        cascade={index}
        topbar
        {tab}
        active={tab.id === activeId}
        closable={closable.has(tab.id)}
        splitCandidate={splitting && tab.id !== activeId}
        class="chrome-tab"
        {onSelect}
        onClose={tabs.close}
        onContextMenu={contextMenu}
        onKeyDown={navigate}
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
    scroll-padding-inline: 8px;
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
      transform var(--motion-fast) var(--ease-out),
      background-color var(--motion-fast) var(--ease-out),
      color var(--motion-fast) var(--ease-out);
  }

  .chrome-new-tab:hover {
    background: var(--color-fill-hover);
    color: var(--color-text);
  }

  .chrome-new-tab:active {
    background: var(--row-pressed);
    transform: scale(0.94);
  }

  @media (prefers-reduced-motion: reduce) {
    .chrome-new-tab:active {
      transform: none;
    }
  }

  .chrome-new-tab:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
  }

  :global(:root[data-reduce-motion="true"]) .chrome-new-tab:active {
    transform: none;
  }

  @media (forced-colors: active) {
    .chrome-new-tab:hover {
      outline: 1px solid Highlight;
    }
  }
</style>
