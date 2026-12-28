<script lang="ts">
  import { commands, type BrowserResources, type BrowserProcessUsage } from "$shared/ipc/bindings";
  import { webext } from "$domain/webext";
  import { observe } from "$shared/lib/observe";
  import * as m from "$shared/i18n/messages";
  import SettingsGroup from "$shared/ui/SettingsGroup";
  import Button from "$shared/ui/Button";
  import {
    cpu,
    memory,
    processLabel,
    rendererTab,
    stableTabs,
    totals,
  } from "../lib/resource-usage";
  import ResourceTabs from "./ResourceTabs.svelte";
  import { MemoryGrowth } from "../lib/memory-growth";

  let { profile }: { profile: string } = $props();
  let snapshot = $state.raw<BrowserResources | null>(null);
  let failed = $state(false);
  let paused = $state(false);
  let visible = $state(!document.hidden);
  let retry = $state(0);
  let expanded = $state(false);
  let freshUntil = $state(0);
  let increase = $state<number | null>(null);
  let refreshNow = () => {};
  let order = $state<"cpu_percent" | "memory_mib" | "pid">("memory_mib");

  // Reset on a profile change even when updates are paused. No process
  // polling or outstanding timers are kept outside the visible section.
  const current = $derived(snapshot?.profile === profile ? snapshot : null);
  const usage = $derived(totals(current?.processes ?? []));
  const rows = $derived(
    expanded
      ? [...(current?.processes ?? [])].sort((a, b) =>
          order === "pid" ? a.pid - b.pid : (b[order] ?? -1) - (a[order] ?? -1) || a.pid - b.pid,
        )
      : [],
  );
  const tabs = $derived(current?.tabs);
  const titles = $derived(new Map(tabs?.map((tab) => [tab.id, tab.title])));
  function detail(row: BrowserProcessUsage) {
    if (!row.host && row.role === "extension" && row.extension_id) {
      const id = row.extension_id;
      const known = webext.named(id);
      if (known?.profile_id === profile && known.name) return known.name;
      return id.length > 12 ? id.slice(0, 6) + "…" + id.slice(-4) : id;
    }
    const id = rendererTab(row);
    return id ? titles.get(id) : null;
  }

  $effect(() => {
    const owner = profile;
    void retry;
    freshUntil = 0;
    increase = null;
    if (!visible || paused) return;
    const growth = new MemoryGrowth();
    const lifetime = new AbortController();
    const signal = lifetime.signal;
    let reading = false;
    let refreshAfter = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      if (signal.aborted) return;
      if (reading) {
        refreshAfter = true;
        return;
      }
      reading = true;
      const request = await observe(commands.browserResources(owner), 5000, signal);
      if (signal.aborted || owner !== profile) return;
      reading = false;
      // Native serializes sampling. A refresh requested mid-read waits for
      // that sample, then discards it and reads the post-action state.
      if (refreshAfter) {
        refreshAfter = false;
        void read();
        return;
      }
      const result = request.state === "received" ? request.value : null;
      if (!result || result.profile !== owner) {
        snapshot = null;
        failed = true;
        return;
      }
      const previous = snapshot?.profile === owner ? snapshot.tabs : undefined;
      snapshot = { ...result, tabs: stableTabs(previous, result.tabs) };
      const observed = performance.now();
      increase = growth.record(result, observed);
      freshUntil = observed + 5000;
      timer = setTimeout(() => void read(), 2000);
    }
    refreshNow = () => {
      freshUntil = 0;
      clearTimeout(timer);
      void read();
    };
    failed = false;
    void read();
    return () => {
      lifetime.abort();
      clearTimeout(timer);
    };
  });
</script>

<svelte:document onvisibilitychange={() => (visible = !document.hidden)} />

<SettingsGroup title={m.monitor_title()} description={m.monitor_scope()}>
  <div class="monitor" data-setting="performance.monitor">
    {#if failed}
      <div class="controls">
        <span role="alert">{m.monitor_unavailable()}</span>
        <Button onclick={() => retry++}>{m.monitor_retry()}</Button>
      </div>
    {:else if current}
      <dl class="totals">
        <div>
          <dt>{m.monitor_memory()}</dt>
          <dd>{memory(usage.memory)}</dd>
        </div>
        <div>
          <dt>CPU</dt>
          <dd>{cpu(usage.cpu)}</dd>
        </div>
        <div>
          <dt>{m.monitor_processes()}</dt>
          <dd>{current.processes.length}</dd>
        </div>
      </dl>
      <dl class="counts">
        <div>
          <dt>{m.monitor_startup()}</dt>
          <dd>{current.startup_ms === null ? "—" : current.startup_ms + " ms"}</dd>
        </div>
        <div>
          <dt>{m.monitor_pressure()}</dt>
          <dd data-pressure={current.memory_pressure}>
            {current.memory_pressure === "normal"
              ? m.monitor_normal()
              : current.memory_pressure === "warning"
                ? m.monitor_warning()
                : current.memory_pressure === "critical"
                  ? m.monitor_critical()
                  : m.monitor_unknown()}
          </dd>
        </div>
      </dl>
      <dl class="counts">
        <div>
          <dt>{m.monitor_loaded()}</dt>
          <dd>{current.resident}</dd>
        </div>
        <div>
          <dt>{m.monitor_sleeping()}</dt>
          <dd>{current.sleeping}</dd>
        </div>
        <div>
          <dt>{m.monitor_unloaded()}</dt>
          <dd>{current.unloaded}</dd>
        </div>
        <div>
          <dt>{m.monitor_protected()}</dt>
          <dd>{current.protected}</dd>
        </div>
      </dl>
      {#if current.partial}<p role="status">{m.monitor_partial()}</p>{/if}
      {#if increase !== null}<p>{m.monitor_growth({ amount: increase })}</p>{/if}
      {#key profile}
        <ResourceTabs
          {profile}
          tabs={current.tabs}
          processes={current.processes}
          freshUntil={visible && !paused ? freshUntil : 0}
          refresh={() => refreshNow()}
        />
      {/key}
      <details bind:open={expanded}>
        <summary>{m.monitor_rows()}</summary>
        {#if expanded}
          <div class="table-wrap scrolls">
            <table aria-label={m.monitor_processes()}>
              <thead>
                <tr
                  ><th scope="col">{m.monitor_process()}</th>
                  {#each ["pid", "cpu_percent", "memory_mib"] as field (field)}
                    <th
                      scope="col"
                      aria-sort={order === field
                        ? order === "pid"
                          ? "ascending"
                          : "descending"
                        : undefined}
                    >
                      <button type="button" onclick={() => (order = field as typeof order)}>
                        {field === "pid"
                          ? "PID"
                          : field === "cpu_percent"
                            ? "CPU"
                            : m.monitor_memory()}
                        {#if order === field}<span aria-hidden="true"
                            >{order === "pid" ? "↑" : "↓"}</span
                          >{/if}
                      </button>
                    </th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each rows as row (row.pid)}
                  {@const secondary = detail(row)}
                  <tr
                    ><td
                      >{processLabel(row)}{#if secondary}<bdi title={row.extension_id ?? secondary}
                          >{secondary}</bdi
                        >{/if}</td
                    ><td>{row.pid}</td><td>{cpu(row.cpu_percent)}</td><td
                      >{memory(row.memory_mib)}</td
                    ></tr
                  >
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </details>
      <div class="controls">
        <span>{paused ? m.monitor_paused() : m.monitor_live()}</span>
        <Button size="compact" onclick={() => (paused = !paused)}
          >{paused ? m.monitor_resume() : m.monitor_pause()}</Button
        >
      </div>
    {:else if paused}
      <Button onclick={() => (paused = false)}>{m.monitor_resume()}</Button>
    {:else}<p role="status">{m.surface_loading()}</p>{/if}
  </div>
</SettingsGroup>

<style>
  .monitor {
    padding: 16px;
    color: var(--color-text);
    font-size: var(--text-label);
    font-variant-numeric: tabular-nums;
  }

  .totals,
  .counts,
  .controls {
    display: flex;
    flex-wrap: wrap;
    margin: 0;
    gap: 12px 24px;
  }

  .totals > div {
    flex: 1 1 auto;
  }

  th span {
    margin-inline-start: 4px;
  }

  dt,
  .controls span,
  p {
    color: var(--color-muted);
  }

  dd {
    margin: 0;
    font-weight: 600;
  }

  .totals dd {
    font-size: 19px;
    line-height: 1.5;
  }

  .counts {
    margin-block: 16px;
  }

  .counts > div {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  [data-pressure="warning"] {
    color: var(--color-warning);
  }

  [data-pressure="critical"] {
    color: var(--color-danger);
  }

  td bdi {
    display: block;
    max-inline-size: clamp(100px, 28vw, 260px);
    overflow: hidden;
    color: var(--color-muted);
    text-overflow: ellipsis;
  }

  .controls {
    align-items: center;
    justify-content: space-between;
  }

  details {
    border-block: 1px solid var(--color-border);
    margin-block-end: 12px;
  }

  summary {
    padding-block: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .table-wrap {
    overflow: auto;
    max-block-size: 248px;
  }

  table {
    width: 100%;
    text-align: end;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 6px 8px;
    white-space: nowrap;
    text-align: end;
  }

  th {
    position: sticky;
    inset-block-start: 0;
    background: var(--color-surface);
    font-weight: 500;
  }

  th:first-child,
  td:first-child {
    text-align: start;
    padding-inline-start: 0;
  }

  th button {
    background: transparent;
    color: inherit;
    font: inherit;
    border: 0;
    cursor: pointer;
    padding: 5px 0;
  }

  summary:focus-visible,
  th button:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: -2px;
  }
</style>
