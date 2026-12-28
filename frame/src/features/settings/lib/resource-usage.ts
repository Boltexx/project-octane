import type { BrowserProcessUsage, BrowserTabUsage, BrowserTabAction } from "$shared/ipc/bindings";
import * as m from "$shared/i18n/messages";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const cpu = (value: number | null) => (value === null ? "—" : number.format(value) + "%");
export const memory = (value: number | null) =>
  value === null ? "—" : number.format(value) + " MiB";

export function totals(rows: BrowserProcessUsage[]) {
  let cpu: number | null = rows.length ? 0 : null;
  let memory: number | null = rows.length ? 0 : null;
  for (const row of rows) {
    cpu = cpu === null || row.cpu_percent === null ? null : Math.min(100, cpu + row.cpu_percent);
    memory = memory === null || row.memory_mib === null ? null : memory + row.memory_mib;
  }
  return { cpu, memory };
}

export function processLabel(row: BrowserProcessUsage): string {
  if (row.host) return "Octane Browser";
  switch (row.role) {
    case "browser":
      return m.monitor_browser();
    case "renderer":
      return m.monitor_renderer();
    case "shared":
      return m.monitor_shared();
    case "gpu":
      return m.monitor_gpu();
    case "utility":
      return m.monitor_utility();
    case "sandbox_helper":
      return m.monitor_sandbox();
    case "ppapi":
      return "PPAPI";
    case "ppapi_broker":
      return "PPAPI broker";
    case "extension":
      return m.monitor_extension();
    default:
      return "WebView2";
  }
}

// Only native can establish this relationship. Shared processes contribute
// to the browser totals but never to the memory or CPU of an individual tab.
export function rendererTab(row: BrowserProcessUsage) {
  return !row.host && row.role === "renderer" && !row.extension_id ? row.tab_id : null;
}

export function tabMetrics(processes: BrowserProcessUsage[]) {
  const groups = new Map<string, BrowserProcessUsage[]>();
  for (const process of processes) {
    const id = rendererTab(process);
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(process);
    else groups.set(id, [process]);
  }
  const metrics = new Map<string, string>();
  for (const [id, rows] of groups) {
    const sum = totals(rows);
    const parts = [];
    if (sum.cpu !== null) parts.push("CPU " + cpu(sum.cpu));
    if (sum.memory !== null) parts.push(memory(sum.memory));
    if (parts.length) metrics.set(id, parts.join(" · "));
  }
  return metrics;
}

// Most polls change only process counters. Keep the keyed list and its
// search results stable when every projected field is unchanged.
export function stableTabs(previous: BrowserTabUsage[] | undefined, next: BrowserTabUsage[]) {
  if (!previous || previous.length !== next.length) return next;
  for (const [i, tab] of next.entries()) {
    const old = previous[i]!;
    if (
      old.id !== tab.id ||
      old.title !== tab.title ||
      old.state !== tab.state ||
      old.revision !== tab.revision ||
      old.active !== tab.active ||
      old.unresponsive !== tab.unresponsive ||
      old.protected !== tab.protected ||
      old.can_close !== tab.can_close ||
      old.can_unload !== tab.can_unload ||
      old.can_sleep !== tab.can_sleep
    )
      return next;
  }
  return previous;
}

export function allowed(tab: BrowserTabUsage, action: BrowserTabAction): boolean {
  if (!tab.revision || tab.active || tab.protected || tab.state === "unloaded") return false;
  if (action === "close") return tab.can_close && tab.unresponsive;
  if (action === "sleep") return tab.can_sleep && tab.state === "resident";
  return tab.can_unload && (tab.state === "resident" || tab.state === "sleeping");
}
