<script lang="ts">
  import { tick, untrack } from "svelte";
  import { ArrowLeft01Icon, ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
  import type { BookmarkView } from "$shared/ipc/bindings";
  import Button from "$shared/ui/Button";
  import IconButton from "$shared/ui/IconButton";
  import Icon from "$shared/ui/Icon";
  import * as m from "$shared/i18n/messages";
  import { BookmarksSession } from "../lib/bookmarks-session.svelte";

  let {
    session,
    item,
    onclose,
  }: {
    session: BookmarksSession;
    item: BookmarkView;
    onclose: () => void;
  } = $props();

  // Browse one folder at a time. The manager keeps its own location and
  // search results while we choose a destination.
  const chooser = untrack(() => new BookmarksSession(session.profile));
  const folders = $derived(chooser.items.filter((row) => row.url === null && row.id !== item.id));
  let pending = $state(false);
  let failed = $state(false);
  let chooserRoot: HTMLElement;

  $effect(() => {
    void chooser.open(item.parent);
    chooserRoot.focus();
    return () => chooser.stop();
  });

  async function enter(id: string | null) {
    failed = false;
    await chooser.open(id);
    await tick();
    chooserRoot?.focus();
  }

  async function move() {
    if (pending || chooser.loading || chooser.error || chooser.folder === item.parent) return;
    pending = true;
    failed = (await session.file(item.id, chooser.folder, item.parent)) === false;
    pending = false;
    if (!failed && chooserRoot?.isConnected) onclose();
  }
</script>

<!-- Escape closes the picker from any of its controls. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
  class="chooser"
  aria-label={m.bookmarks_move()}
  tabindex="-1"
  bind:this={chooserRoot}
  onkeydown={(event) => {
    if (event.key === "Escape" && !pending) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }}
>
  <h2>{m.bookmarks_move()}</h2>
  <p title={item.title}>{item.title || item.url}</p>
  <div class="location">
    {#if chooser.folder !== null}
      <IconButton
        icon={ArrowLeft01Icon}
        label={m.bookmarks_back()}
        disabled={pending || chooser.loading}
        onclick={() => void enter(chooser.path.at(-2)?.id ?? null)}
      />
    {/if}
    <span aria-live="polite"
      >{[m.tool_bookmarks(), ...chooser.path.map((crumb) => crumb.title)].join(" / ")}</span
    >
  </div>
  <div class="folders" aria-busy={chooser.loading}>
    {#if chooser.error}
      <p role="alert">{m.bookmarks_unavailable()}</p>
      <Button onclick={() => void enter(chooser.folder)}>{m.surface_retry()}</Button>
    {:else}
      {#each folders as folder (folder.id)}
        <button
          type="button"
          disabled={pending || chooser.loading}
          onclick={() => void enter(folder.id)}
        >
          <Icon icon={Folder01Icon} size={16} />
          <span>{folder.title}</span>
          <Icon icon={ArrowRight01Icon} size={14} />
        </button>
      {/each}
    {/if}
  </div>
  {#if failed}<p role="alert">{m.bookmarks_move_failed()}</p>{/if}
  <div class="actions">
    <Button variant="ghost" disabled={pending} onclick={onclose}>{m.action_cancel()}</Button>
    <Button
      variant="primary"
      {pending}
      disabled={chooser.loading || !!chooser.error || chooser.folder === item.parent}
      onclick={() => void move()}>{m.bookmarks_move_here()}</Button
    >
  </div>
</section>

<style>
  .chooser {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-block-size: 0;
    max-block-size: 100%;
    padding: 14px;
    background: var(--color-surface);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-card);
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    font-size: var(--text-page-title);
    font-weight: 600;
  }

  p,
  span {
    min-inline-size: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  p {
    color: var(--color-muted);
    font-size: var(--text-label);
  }

  p[role="alert"] {
    color: var(--color-danger);
  }

  .location,
  .actions,
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-block-size: 32px;
  }

  .location {
    font-weight: 550;
  }

  .folders {
    min-block-size: 0;
    overflow-y: auto;
    border-block-start: 1px solid var(--color-border);
  }

  button {
    inline-size: 100%;
    padding: 8px;
    background: transparent;
    color: var(--color-text);
    border: 0;
    border-radius: var(--radius-row);
    text-align: start;
    font: inherit;
  }

  button span {
    flex: 1;
  }

  button:hover {
    background: var(--row-hover);
  }

  button:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
  }

  .actions {
    justify-content: flex-end;
  }
</style>
