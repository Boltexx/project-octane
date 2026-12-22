<script lang="ts">
  import * as m from "$shared/i18n/messages";
  import { surface as browser } from "$domain/surface";
  import * as settings from "../lib/settings-state.svelte";
  import { groups, shownSections } from "../lib/settings-model";
  import Icon from "$shared/ui/Icon";
  import IconButton from "$shared/ui/IconButton";
  import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
  import { untrack } from "svelte";
  import { captureFrom, playTo, type Origin } from "$shared/lib/plate-glide";

  // The current page's plate travels to the next one, as a tab's does.
  let nav = $state<HTMLElement>();
  const sections = $derived(shownSections());
  let current = $derived(settings.query() ? null : settings.section());
  let shown: string | null | undefined;
  let origin: Origin | null = null;
  const plate = () => nav?.querySelector<HTMLElement>('[data-plate][aria-current="page"]') ?? null;
  $effect.pre(() => {
    const next = current;
    untrack(() => {
      if (shown !== undefined && next !== shown) origin = captureFrom(plate());
    });
  });
  $effect(() => {
    const next = current;
    untrack(() => {
      if (shown !== undefined && next !== shown) playTo(origin, plate());
      origin = null;
      shown = next;
    });
  });
</script>

<nav
  bind:this={nav}
  class="settings-sidebar-navigation"
  data-glide-host
  aria-label={m.settings_title()}
>
  <!-- A panel beside the rail, headed like every tool's: closing it returns
       to the page the rail still shows. -->
  <header class="settings-panel-header">
    <h2>{m.settings_title()}</h2>
    <IconButton
      icon={Cancel01Icon}
      label={m.settings_back()}
      onclick={() => void browser.close()}
    />
  </header>
  <div class="settings-sidebar-search">
    <Icon icon={Search01Icon} size={16} /><input
      type="search"
      aria-label={m.settings_search()}
      placeholder={m.settings_search()}
      value={settings.query()}
      oninput={(e) => settings.setQuery(e.currentTarget.value)}
    />
  </div>
  <div class="settings-navigation-list" data-glide-scroller>
    {#each groups as group (group.id)}
      {@const items = sections.filter((item) => item.group === group.id)}
      {#if items.length}
        <div class="settings-nav-group">
          <h2>{group.label()}</h2>
          {#each items as item (item.id)}
            <button
              type="button"
              class="settings-nav-item"
              data-plate
              aria-current={current === item.id ? "page" : undefined}
              onclick={() => settings.select(item.id)}
            >
              <Icon icon={item.icon} size={17} strokeWidth={current === item.id ? 2 : 1.7} />
              <span>{item.title()}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/each}
  </div>
</nav>

<style>
  .settings-sidebar-navigation {
    min-inline-size: 0;
    padding-inline: 10px;
  }

  .settings-panel-header {
    margin-block: 8px;
    padding-inline-start: 10px;
  }

  .settings-panel-header h2 {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.025em;
  }

  .settings-sidebar-search {
    min-block-size: max(34px, var(--search-height));
    gap: 8px;
    padding-inline: 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-capsule);
    background: var(--color-surface);
    color: var(--color-muted);
  }

  .settings-sidebar-search:hover {
    border-color: var(--color-border-strong);
  }

  .settings-sidebar-search:focus-within {
    background: var(--color-surface);
    color: var(--color-accent);
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
    box-shadow: none;
  }

  .settings-nav-group + .settings-nav-group {
    padding-block-start: 14px;
    border-block-start: 1px solid var(--color-border);
  }

  .settings-sidebar-navigation .settings-nav-group h2 {
    margin-block-end: 6px;
    font-size: var(--text-label);
    font-weight: 550;
  }

  .settings-sidebar-navigation .settings-nav-item {
    min-block-size: 36px;
    gap: 11px;
    padding-inline: 12px;
    font-size: var(--text-body);
    overflow-wrap: anywhere;
    outline-offset: -2px;
  }

  .settings-nav-item[aria-current="page"] {
    background: var(--color-accent-soft);
    box-shadow: none;
    font-weight: 550;
  }

  .settings-nav-item[aria-current="page"] :global(svg) {
    color: var(--color-accent);
  }
</style>
