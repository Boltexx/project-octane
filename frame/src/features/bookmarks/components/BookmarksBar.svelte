<script lang="ts">
  import { untrack } from "svelte";
  import * as m from "$shared/i18n/messages";
  import { ArrowLeft01Icon, Bookmark02Icon, Folder01Icon } from "@hugeicons/core-free-icons";
  import type {
    BookmarkCall,
    BookmarkCrumb,
    BookmarkError,
    BookmarkView,
  } from "$shared/ipc/bindings";
  import { commands } from "$shared/ipc/bindings";
  import { uiCommands } from "$domain/ui-commands";
  import Icon from "$shared/ui/Icon";
  import * as reveal from "../lib/reveal.svelte";

  let { profile }: { profile: string | null } = $props();
  let bar: HTMLElement | undefined = $state();
  let items = $state.raw<BookmarkView[]>([]);
  let path = $state.raw<BookmarkCrumb[]>([]);
  let folder = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<BookmarkError | null>(null);
  let highlighted = $state<string | null>(null);
  let generation = 0;
  let empty = $derived(!loading && error === null && items.length === 0);

  async function read(owner: string, call: BookmarkCall) {
    const request = ++generation;
    loading = true;
    try {
      const response = await commands.bookmarkCall(owner, call);
      if (request !== generation || owner !== profile) return;
      loading = false;
      if (response.kind === "listing") {
        error = null;
        folder = response.folder;
        path = response.path;
        items = response.items;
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
    if (owner === null) {
      generation += 1;
      items = [];
      path = [];
      folder = null;
      loading = false;
      error = null;
      highlighted = null;
      return;
    }
    void read(owner, { kind: "list", folder: null });
    return () => generation++;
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
      if (profile !== null) void read(profile, { kind: "list", folder: item.id });
      return;
    }
    const newTab = event.metaKey || event.ctrlKey || event.button === 1;
    void commands.browserOpenUrl(item.url, newTab);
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
      aria-label={m.tool_bookmarks()}
      title={m.tool_bookmarks()}
      onclick={() => profile && void read(profile, { kind: "list", folder: null })}
    >
      <Icon icon={Bookmark02Icon} size={15} />
    </button>

    {#each path as crumb (crumb.id)}
      <span class="bookmark-divider" aria-hidden="true">/</span>
      <button
        type="button"
        class="bookmark-crumb"
        aria-current={crumb.id === folder ? "location" : undefined}
        onclick={() => profile && void read(profile, { kind: "list", folder: crumb.id })}
      >
        {crumb.title}
      </button>
    {/each}

    {#if folder !== null}
      <button
        type="button"
        class="bookmark-back"
        aria-label={m.bookmarks_back()}
        title={m.bookmarks_back()}
        onclick={() =>
          profile && void read(profile, { kind: "list", folder: path.at(-2)?.id ?? null })}
      >
        <Icon icon={ArrowLeft01Icon} size={15} />
      </button>
    {/if}

    <div class="bookmark-items">
      {#each items as item (item.id)}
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
        >
          <Icon icon={item.url === null ? Folder01Icon : Bookmark02Icon} size={14} />
          <span>{item.title || item.url}</span>
        </button>
      {/each}
    </div>

    {#if error === "unavailable" || error === "capacity"}
      <span class="bookmark-empty">{m.bookmarks_unavailable()}</span>
    {:else if empty}
      <span class="bookmark-empty">{m.bookmarks_empty()}</span>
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

  .bookmark-home,
  .bookmark-back {
    width: 26px;
    padding: 0;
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

  .bookmark-empty {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :is(.bookmark-home, .bookmark-back, .bookmark-crumb, .bookmark-item):hover {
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
