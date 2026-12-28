<script lang="ts">
  import { commands, type BrowserResources } from "$shared/ipc/bindings";
  import * as m from "$shared/i18n/messages";
  import SettingsGroup from "$shared/ui/SettingsGroup";
  import Button from "$shared/ui/Button";

  let { profile }: { profile: string } = $props();
  let snapshot = $state.raw<BrowserResources | null>(null);
  let failed = $state(false);
  let paused = $state(false);
  let visible = $state(!document.hidden);
  let retry = $state(0);
  let order = $state<"cpu_percent" | "memory_mib" | "pid">("memory_mib");
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const cpu = (value: number | null) => (value === null ? "—" : number.format(value) + "%");
  const memory = (value: number | null) => (value === null ? "—" : number.format(value) + " MiB");

  // Reset on a profile change even when updates are paused. No process
  // polling or outstanding timers are kept outside the visible section.
  const current = $derived(snapshot?.profile === profile ? snapshot : null);
  const rows = $derived(
    [...(current?.processes ?? [])].sort((a, b) =>
      order === "pid" ? a.pid - b.pid : (b[order] ?? -1) - (a[order] ?? -1) || a.pid - b.pid,
    ),
  );
  const memoryTotal = $derived(
    rows.some((row) => row.memory_mib === null)
      ? null
      : rows.reduce((sum, row) => sum + (row.memory_mib ?? 0), 0),
  );
  const cpuTotal = $derived(
    rows.some((row) => row.cpu_percent === null)
      ? null
      : Math.min(
          100,
          rows.reduce((sum, row) => sum + (row.cpu_percent ?? 0), 0),
        ),
  );

  $effect(() => {
    const owner = profile;
    void retry;
    if (!visible || paused) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      let result: BrowserResources | null = null;
      try {
        result = await commands.browserResources(owner);
      } catch {
        // The native renderer may be restarting. Offer a manual retry.
      }
      if (!live || owner !== profile) return;
      failed = !result || result.profile !== owner;
      snapshot = failed ? null : result;
      if (!failed) timer = setTimeout(() => void read(), 2000);
    }
    failed = false;
    void read();
    return () => {
      live = false;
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
          <dd>{memory(memoryTotal)}</dd>
        </div>
        <div>
          <dt>CPU</dt>
          <dd>{cpu(cpuTotal)}</dd>
        </div>
        <div>
          <dt>{m.monitor_processes()}</dt>
          <dd>{rows.length}</dd>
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
      <details>
        <summary>{m.monitor_rows()}</summary>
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
                <tr
                  ><td>{row.host ? "Octane Browser" : "WebView2"}</td><td>{row.pid}</td><td
                    >{cpu(row.cpu_percent)}</td
                  ><td>{memory(row.memory_mib)}</td></tr
                >
              {/each}
            </tbody>
          </table>
        </div>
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
    gap: 6px;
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
