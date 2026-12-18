<script lang="ts">
  import { PuzzleIcon } from "@hugeicons/core-free-icons";
  import Button from "$shared/ui/Button";
  import Icon from "$shared/ui/Icon";
  import * as m from "$shared/i18n/messages";
  import type { CatalogEntry } from "../lib/catalog";

  let {
    entry,
    installed,
    onget,
    direct = false,
    pending = false,
  }: {
    entry: CatalogEntry;
    installed: boolean;
    onget: () => void;
    direct?: boolean;
    pending?: boolean;
  } = $props();
</script>

<li class="card">
  <span class="badge" aria-hidden="true">
    {#if entry.icon}<img src={entry.icon} alt="" />{:else}<Icon icon={PuzzleIcon} size={24} />{/if}
  </span>
  <span class="text">
    <span class="name">{entry.name}</span>
    <span class="blurb">{entry.blurb()}</span>
  </span>
  {#if installed}
    <span class="installed">{m.webext_already_installed()}</span>
  {:else}
    <Button
      size="compact"
      variant="secondary"
      {pending}
      aria-label={direct
        ? `${m.webext_store_install()} · ${entry.name}`
        : m.webext_get_named({ name: entry.name })}
      onclick={onget}>{direct ? m.webext_store_install() : m.webext_get()}</Button
    >
  {/if}
</li>

<style>
  .card {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 10px 10px 10px 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-panel);
    background: var(--color-raised);
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
  }

  .badge img {
    width: 32px;
    height: 32px;
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .name,
  .blurb {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .name {
    font-size: var(--text-body);
    color: var(--color-text);
  }

  .blurb {
    font-size: var(--text-label);
    color: var(--color-muted);
  }

  .installed {
    flex: none;
    font-size: var(--text-label);
    color: var(--color-faint);
  }
</style>
