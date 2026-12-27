<script lang="ts">
  import { tick, untrack } from "svelte";
  import * as m from "$shared/i18n/messages";
  import {
    ArrowLeft01Icon,
    ArrowRight01Icon,
    Bookmark02Icon,
    Folder01Icon,
    Globe02Icon,
  } from "@hugeicons/core-free-icons";
  import type {
    BookmarkCall,
    BookmarkCrumb,
    BookmarkError,
    BookmarkView,
  } from "$shared/ipc/bindings";
  import { commands } from "$shared/ipc/bindings";
  import { uiCommands } from "$domain/ui-commands";
  import { favicons } from "$domain/favicons";
  import FavIcon from "$shared/ui/FavIcon";
  import Icon from "$shared/ui/Icon";
  import { bookmarkMenu, manage, openLink } from "../lib/interactions.svelte";
  import * as reveal from "../lib/reveal.svelte";

  let { profile, onmanage }: { profile: string | null; onmanage?: () => void } = $props();
  let bar: HTMLElement | undefined = $state();
  let items = $state.raw<BookmarkView[]>([]);
  let path = $state.raw<BookmarkCrumb[]>([]);
  let folder = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<BookmarkError | null>(null);
  let highlighted = $state<string | null>(null);
  let generation = 0;
  let empty = $derived(!loading && error === null && items.length === 0);
  let viewport = $state<HTMLDivElement>();
  let strip = $state<HTMLDivElement>();
  let trackWidth = $state(0);
  let stripWidth = $state(0);
  let overflowing = $derived(stripWidth > trackWidth + 1);
  let atStart = $state(true);
  let atEnd = $state(true);

  function measure() {
    if (!viewport) return;
    const offset = Math.abs(viewport.scrollLeft);
    atStart = offset <= 1;
    atEnd = offset >= viewport.scrollWidth - viewport.clientWidth - 1;
  }

  function scroll(direction: number) {
    if (!viewport) return;
    const step = Math.max(100, viewport.clientWidth - 40);
    const rtl = getComputedStyle(viewport).direction === "rtl";
    viewport.scrollBy({ left: (rtl ? -direction : direction) * step });
  }

  $effect(() => {
    const view = viewport;
    if (!view) return;
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    if (strip) observer.observe(strip);
    return () => observer.disconnect();
  });

  const menu = bookmarkMenu(
    () => profile,
    () => items,
    (id) => enter(id),
    (item, action) => {
      if (!profile || !onmanage) return;
      manage(profile, item.id, action);
      onmanage();
    },
  );

  function enter(id: string | null) {
    highlighted = null;
    if (profile) void read(profile, { kind: "list", folder: id });
  }

  function key(event: KeyboardEvent, item: BookmarkView, index: number) {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      menu(event, item);
      return;
    }
    if (!strip) return;
    const step = getComputedStyle(strip).direction === "rtl" ? -1 : 1;
    const next =
      event.key === "ArrowRight"
        ? index + step
        : event.key === "ArrowLeft"
          ? index - step
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    strip.querySelectorAll<HTMLButtonElement>(".bookmark-item")[next]?.focus();
  }

  async function read(owner: string, call: BookmarkCall) {
    const request = ++generation;
    loading = true;
    try {
      const response = await commands.bookmarkCall(owner, call);
      if (request !== generation || owner !== profile) return;
      loading = false;
      if (response.kind === "listing") {
        const moved = folder !== response.folder;
        error = null;
        folder = response.folder;
        path = response.path;
        items = response.items;
        await tick();
        if (request !== generation || owner !== profile) return;
        if (moved) viewport?.scrollTo({ left: 0 });
        if (highlighted)
          strip?.querySelector('[data-highlighted="true"]')?.scrollIntoView({
            block: "nearest",
            inline: "nearest",
          });
      } else if (response.kind === "results") {
        error = null;
        items = response.items;
      } else if (response.kind === "error") {
        if (response.error === "missing" && call.kind === "list" && call.folder !== null) {
          void read(owner, { kind: "list", folder: null });
          return;
        }
        error = response.error;
      } else {
        error = "unavailable";
      }
    } catch {
      if (request === generation && owner === profile) {
        loading = false;
        error = "unavailable";
      }
    }
  }

  $effect(() => {
    const owner = profile;
    // Drop the previous profile's titles and URLs before waiting for native.
    items = [];
    path = [];
    folder = null;
    error = null;
    highlighted = null;
    if (owner === null) {
      generation += 1;
      loading = false;
      return;
    }
    void read(owner, { kind: "list", folder: null });
    return () => generation++;
  });

  let observed = untrack(reveal.lastChange);
  $effect(() => {
    const change = reveal.lastChange();
    if (observed === change) return;
    observed = change;
    const owner = profile;
    if (owner && change?.profile === owner)
      untrack(() => void read(owner, { kind: "list", folder }));
  });

  $effect(() => {
    const owner = profile;
    const wanted = reveal.requested();
    if (owner === null || wanted === null) return;
    untrack(() => {
      const id = reveal.take();
      if (id !== null) {
        highlighted = id;
        void read(owner, { kind: "reveal", id });
      }
    });
  });

  let handledCommand = untrack(() => uiCommands.uiCommand().seq);
  $effect(() => {
    const command = uiCommands.uiCommand();
    if (command.seq === handledCommand) return;
    handledCommand = command.seq;
    if (command.id === "tool.bookmarks") untrack(() => bar?.focus());
  });

  function activate(item: BookmarkView, event: MouseEvent) {
    if (item.url === null) {
      enter(item.id);
      return;
    }
    const newTab = event.metaKey || event.ctrlKey || event.button === 1;
    void openLink(item.url, newTab);
  }

  function activateAux(item: BookmarkView, event: MouseEvent) {
    if (event.button === 1) activate(item, event);
  }
</script>

{#if profile !== null}
  <nav
    bind:this={bar}
    class="chrome-bookmarks"
    aria-label={m.tool_bookmarks()}
    tabindex="-1"
    data-zephium-bookmarks-bar
  >
    <button
      type="button"
      class="bookmark-home"
      aria-label={onmanage ? m.bookmarks_manage() : m.tool_bookmarks()}
      title={onmanage ? m.bookmarks_manage() : m.tool_bookmarks()}
      onclick={() => (onmanage ? onmanage() : enter(null))}
    >
      <Icon icon={Bookmark02Icon} size={15} />
      {#if onmanage}<span>{m.tool_bookmarks()}</span>{/if}
    </button>

    {#if folder !== null}
      <span class="bookmark-divider" aria-hidden="true">/</span>
      {#if onmanage && path.length > 1}
        <button
          type="button"
          class="bookmark-crumb"
          aria-label={m.tool_bookmarks()}
          title={m.tool_bookmarks()}
          onclick={() => enter(null)}
        >
          <Icon icon={Folder01Icon} size={14} />
        </button>
      {/if}
      <button
        type="button"
        class="bookmark-back"
        aria-label={m.bookmarks_back()}
        title={m.bookmarks_back()}
        onclick={() => enter(path.at(-2)?.id ?? null)}
      >
        <Icon icon={ArrowLeft01Icon} size={15} />
      </button>
      <span
        class="location"
        aria-current="location"
        title={path.map((crumb) => crumb.title).join(" / ")}>{path.at(-1)?.title}</span
      >
    {/if}

    {#if error}
      <button
        type="button"
        class="bookmark-crumb"
        title={m.bookmarks_unavailable()}
        onclick={() => enter(folder)}>{m.surface_retry()}</button
      >
    {:else if empty}
      <span class="bookmark-empty"
        >{folder === null ? m.bookmarks_empty() : m.bookmarks_folder_empty()}</span
      >
    {:else}
      <div class="track" bind:clientWidth={trackWidth}>
        {#if overflowing}
          <button
            type="button"
            class="bookmark-back"
            disabled={atStart}
            aria-label={m.bookmarks_scroll_left()}
            onclick={() => scroll(-1)}><Icon icon={ArrowLeft01Icon} size={15} /></button
          >
        {/if}
        <div class="bookmark-items" bind:this={viewport} onscroll={measure}>
          <div class="strip" bind:this={strip} bind:clientWidth={stripWidth}>
            {#each items as item, index (item.id)}
              {@const site = item.url ? favicons.mark(item.icon, item.url) : null}
              <button
                type="button"
                class="bookmark-item"
                title={item.url ?? item.title}
                aria-label={item.title || item.url || m.tool_bookmarks()}
                aria-current={highlighted === item.id ? "true" : undefined}
                data-zephium-bookmark-id={item.id}
                data-highlighted={highlighted === item.id || undefined}
                onclick={(event) => activate(item, event)}
                onauxclick={(event) => activateAux(item, event)}
                onkeydown={(event) => key(event, item, index)}
                oncontextmenu={(event) => menu(event, item)}
              >
                {#if item.url === null}
                  <Icon icon={Folder01Icon} size={15} />
                {:else}
                  <FavIcon
                    image={site?.image ?? null}
                    tone={site?.tone}
                    lit
                    size={15}
                    fallback={Globe02Icon}
                  />
                {/if}
                <span>{item.title || item.url}</span>
              </button>
            {/each}
          </div>
        </div>
        {#if overflowing}
          <button
            type="button"
            class="bookmark-back"
            disabled={atEnd}
            aria-label={m.bookmarks_scroll_right()}
            onclick={() => scroll(1)}><Icon icon={ArrowRight01Icon} size={15} /></button
          >
        {/if}
      </div>
    {/if}
  </nav>
{/if}

<style>
  .chrome-bookmarks {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 3px;
    min-width: 0;
    height: 28px;
    overflow: hidden;
    border-radius: var(--radius-inset);
    color: var(--color-label-secondary);
    font-size: var(--text-label);
  }

  .bookmark-home,
  .bookmark-back,
  .bookmark-crumb,
  .bookmark-item {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-width: 0;
    height: 26px;
    padding: 0 7px;
    overflow: hidden;
    border: 0;
    border-radius: var(--radius-inset);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: default;
  }

  .bookmark-home {
    color: var(--color-text);
    font-weight: 550;
  }

  .bookmark-back {
    width: 26px;
    padding: 0;
  }

  .bookmark-back:disabled {
    opacity: 0.4;
  }

  .track {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
  }

  .strip {
    display: flex;
    align-items: center;
    gap: 3px;
    flex: none;
  }

  .bookmark-items {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 3px;
    min-width: 0;
    height: 28px;
    overflow-x: auto;
    overscroll-behavior-inline: contain;
    scrollbar-width: none;
  }

  .bookmark-items::-webkit-scrollbar {
    display: none;
  }

  .bookmark-item {
    max-width: 180px;
    justify-content: flex-start;
  }

  .bookmark-divider {
    flex: none;
    color: var(--color-faint);
  }

  .location {
    max-inline-size: min(22%, 162px);
    font-weight: 550;
    margin-inline-end: 6px;
  }

  .bookmark-empty,
  .location,
  .bookmark-item > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :is(.bookmark-home, .bookmark-back, .bookmark-crumb, .bookmark-item):enabled:hover {
    background: var(--row-hover);
    color: var(--color-text);
  }

  .bookmark-item[data-highlighted="true"] {
    background: var(--row-active);
    color: var(--color-text);
  }

  :is(.bookmark-home, .bookmark-back, .bookmark-crumb, .bookmark-item):focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
  }

  @media (forced-colors: active) {
    :is(.bookmark-home, .bookmark-back, .bookmark-crumb, .bookmark-item):hover {
      outline: 1px solid Highlight;
    }
  }
</style>
