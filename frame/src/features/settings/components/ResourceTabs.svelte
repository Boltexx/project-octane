<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    commands,
    type BrowserProcessUsage,
    type BrowserTabUsage,
    type BrowserTabAction as TabAction,
  } from "$shared/ipc/bindings";
  import { observe } from "$shared/lib/observe";
  import * as m from "$shared/i18n/messages";
  import Button from "$shared/ui/Button";
  import Field from "$shared/ui/Field";
  import { allowed, tabMetrics } from "../lib/resource-usage";

  let {
    profile,
    tabs,
    processes,
    freshUntil,
    refresh,
  }: {
    profile: string;
    tabs: BrowserTabUsage[];
    processes: BrowserProcessUsage[];
    freshUntil: number;
    refresh: () => void;
  } = $props();

  const uid = $props.id();
  let dialog: HTMLDialogElement;
  let filter = $state("");
  let asking = $state.raw<{ tab: BrowserTabUsage; action: TabAction } | null>(null);
  let pending = $state(false);
  let feedback = $state("");
  const lifetime = new AbortController();
  onDestroy(() => lifetime.abort());

  const actions = ["sleep", "unload", "close"] as const;
  const labels = {
    sleep: [m.monitor_sleep, m.monitor_sleep_confirm, m.monitor_sleep_detail],
    unload: [m.monitor_unload, m.monitor_unload_confirm, m.monitor_unload_detail],
    close: [m.close_tab, m.monitor_close_confirm, m.monitor_close_detail],
  } as const;
  const title = (tab: BrowserTabUsage) => tab.title.trim() || m.untitled_tab();
  const metrics = $derived(tabMetrics(processes));
  const query = $derived(filter.trim().toLocaleLowerCase());
  const shown = $derived.by(() => {
    const matches = query
      ? tabs.filter((tab) => title(tab).toLocaleLowerCase().includes(query))
      : tabs;
    return matches.some((tab) => tab.unresponsive)
      ? [...matches].sort((a, b) => Number(b.unresponsive) - Number(a.unresponsive))
      : matches;
  });
  const disabled = $derived(pending || !freshUntil);

  // Polling continues while the question is open. An old answer never
  // follows the tab to a new page or crosses a change in eligibility.
  function valid(tab: BrowserTabUsage, action: TabAction) {
    const current = tabs.find((item) => item.id === tab.id);
    return (
      current &&
      current.revision === tab.revision &&
      current.title === tab.title &&
      current.state === tab.state &&
      allowed(current, action)
    );
  }

  $effect(() => {
    if (!asking) return;
    if (!freshUntil || !valid(asking.tab, asking.action)) {
      dialog.close();
      asking = null;
      feedback = m.monitor_changed();
    } else if (!dialog.open) dialog.showModal();
  });

  function fresh() {
    if (pending || lifetime.signal.aborted || document.hidden || !freshUntil) return false;
    if (performance.now() < freshUntil) return true;
    feedback = m.monitor_changed();
    refresh();
    return false;
  }

  function ask(tab: BrowserTabUsage, action: TabAction) {
    if (!fresh() || !valid(tab, action)) return;
    feedback = "";
    asking = { tab, action };
  }

  async function confirm() {
    if (!asking) return;
    const { tab, action } = asking;
    asking = null;
    dialog.close();
    if (!fresh() || !valid(tab, action)) {
      feedback = m.monitor_changed();
      return;
    }
    pending = true;
    const owner = profile;
    const response = await observe(
      commands.browserTabAction(owner, tab.id, tab.revision, action),
      5000,
      lifetime.signal,
    );
    if (lifetime.signal.aborted || owner !== profile) return;
    pending = false;
    feedback =
      response.state === "timeout"
        ? m.monitor_timeout()
        : response.state === "received" && response.value === true
          ? m.monitor_requested()
          : m.monitor_rejected();
    refresh();
  }
</script>

<section class="tabs" aria-labelledby={uid}>
  <header>
    <h3 id={uid}>{m.monitor_tabs()} <span>{tabs.length}</span></h3>
    {#if tabs.length > 6 || filter}
      <Field
        type="search"
        labelHidden
        label={m.monitor_find()}
        placeholder={m.monitor_find()}
        autocomplete="off"
        maxlength={160}
        bind:value={filter}
      />
    {/if}
  </header>
  {#if feedback}<p role="status">{feedback}</p>{/if}
  {#if shown.length}
    <ul class="scrolls" aria-labelledby={uid} aria-busy={pending}>
      {#each shown as tab (tab.id)}
        {@const usage = metrics.get(tab.id)}
        <li>
          <div class="info">
            <bdi title={title(tab)}>{title(tab)}</bdi>
            <div class="status">
              {#if tab.unresponsive}<strong>{m.monitor_unresponsive()}</strong>{/if}
              {#if tab.active}<span>{m.monitor_active()}</span>{/if}
              <span
                >{tab.state === "resident"
                  ? m.monitor_loaded()
                  : tab.state === "sleeping"
                    ? m.monitor_sleeping()
                    : tab.state === "unloaded"
                      ? m.monitor_unloaded()
                      : m.monitor_unknown()}</span
              >
              {#if tab.protected}<span>{m.monitor_safe()}</span>{/if}
              {#if usage}<span>{usage}</span>{/if}
            </div>
          </div>
          <div class="actions">
            {#each actions as action (action)}
              {#if allowed(tab, action)}
                <Button
                  variant={action === "close" ? "danger" : "secondary"}
                  aria-label={labels[action][0]() + " " + title(tab)}
                  {disabled}
                  onclick={() => ask(tab, action)}>{labels[action][0]()}</Button
                >
              {/if}
            {/each}
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <p>{tabs.length ? m.monitor_no_results() : m.monitor_empty()}</p>
  {/if}
</section>

<dialog
  bind:this={dialog}
  class="settings-modal"
  aria-labelledby={`${uid}-question`}
  aria-describedby={`${uid}-tab ${uid}-detail`}
  oncancel={() => (asking = null)}
  onclose={() => (asking = null)}
>
  {#if asking}
    {@const copy = labels[asking.action]}
    <h2 id={`${uid}-question`}>{copy[1]()}</h2>
    <bdi id={`${uid}-tab`}>{title(asking.tab)}</bdi>
    <p id={`${uid}-detail`}>{copy[2]()}</p>
    <footer>
      <Button onclick={() => dialog.close()}>{m.action_cancel()}</Button>
      <Button
        variant={asking.action === "sleep" ? "primary" : "danger"}
        onclick={() => void confirm()}>{copy[0]()}</Button
      >
    </footer>
  {/if}
</dialog>

<style>
  .tabs {
    container-type: inline-size;
    border-block-start: 1px solid var(--color-border);
    padding-block: 12px 8px;
  }

  header,
  li,
  .actions,
  .status,
  footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  header,
  li {
    justify-content: space-between;
  }

  header {
    margin-block-end: 8px;
  }

  header :global(.ui-field) {
    flex: 0 1 190px;
  }

  h3 {
    margin: 0;
    font-weight: 600;
    font-size: 13px;
  }

  h3 span {
    margin-inline-start: 4px;
  }

  h3 span,
  p,
  .status {
    color: var(--color-muted);
  }

  ul {
    max-block-size: clamp(180px, 42vh, 336px);
    overflow: auto;
    margin: 0;
    padding: 0 4px;
    list-style: none;
  }

  li {
    padding-block: 10px;
    content-visibility: auto;
    contain-intrinsic-block-size: auto 52px;
  }

  li + li {
    border-block-start: 1px solid var(--color-border);
  }

  .info {
    min-inline-size: 0;
    flex: 1 1 150px;
  }

  .info bdi {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .status {
    margin-block-start: 4px;
    gap: 2px 10px;
    font-size: var(--text-caption);
  }

  strong {
    color: var(--color-danger);
  }

  .actions:empty {
    display: none;
  }

  @container (width < 340px) {
    .info,
    header :global(.ui-field) {
      flex-basis: 100%;
    }
  }

  dialog {
    inline-size: min(390px, calc(100vw - 48px));
    max-block-size: calc(100vh - 48px);
    box-sizing: border-box;
    overflow: auto;
    margin: auto;
    padding: 24px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-card);
    background: var(--color-raised);
    color: var(--color-text);
    box-shadow: var(--shadow-overlay);
  }

  h2 {
    margin: 0 0 12px;
    font-size: 17px;
    font-weight: 600;
  }

  .settings-modal bdi {
    display: block;
    max-block-size: 4.5em;
    overflow: auto;
    overflow-wrap: anywhere;
    line-height: 1.5;
  }

  p {
    margin-block: 8px;
    line-height: 1.5;
  }

  footer {
    justify-content: end;
    margin-block-start: 20px;
  }
</style>
