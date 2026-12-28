import { describe, expect, it } from "vitest";
import type { BrowserResources } from "$shared/ipc/bindings";
import { MemoryGrowth } from "../lib/memory-growth";

function sample(memory: number | null): BrowserResources {
  return {
    profile: "home",
    startup_ms: 20,
    memory_pressure: "normal",
    partial: false,
    resident: 0,
    sleeping: 0,
    protected: 0,
    unloaded: 0,
    tabs: [],
    processes: [
      {
        host: true,
        role: null,
        pid: 1,
        tab_id: null,
        extension_id: null,
        memory_mib: memory,
        cpu_percent: null,
      },
    ],
  };
}

function observe(memory: (tick: number) => number, interrupt?: (row: BrowserResources) => void) {
  const trend = new MemoryGrowth();
  let growth = null;
  for (let tick = 0; tick <= 150; tick++) {
    const row = sample(memory(tick));
    if (tick === 80) interrupt?.(row);
    growth = trend.record(row, tick * 2000);
    if (tick < 150) expect(growth).toBeNull();
  }
  return growth;
}

describe("visible memory observations", () => {
  it("reports sustained growth only after five uninterrupted minutes", () => {
    expect(observe((tick) => 400 + tick * 2)).toBe(300);
  });
  it("requires both thresholds and more than a single jump", () => {
    expect(observe((tick) => 100 + tick * (128 / 150))).toBeNull();
    expect(observe((tick) => 1200 + tick * 2)).toBeNull();
    expect(observe((tick) => (tick < 50 ? 400 : 800))).toBeNull();
    expect(observe((tick) => (tick < 150 ? 400 + tick / 20 : 1000))).toBeNull();
  });
  it("drops incomplete or incomparable measurements", () => {
    const rising = (tick: number) => 200 + tick;
    expect(observe(rising, (row) => (row.partial = true))).toBeNull();
    expect(observe(rising, (row) => (row.processes[0]!.memory_mib = null))).toBeNull();
    expect(observe(rising, (row) => (row.profile = "other"))).toBeNull();
    expect(
      observe(rising, (row) => row.processes.push({ ...row.processes[0]!, pid: 2 })),
    ).toBeNull();
    expect(
      observe(rising, (row) =>
        row.tabs.push({
          id: "b",
          title: "Work",
          revision: "11",
          state: "resident",
          active: true,
          protected: true,
          unresponsive: false,
          can_sleep: false,
          can_unload: false,
          can_close: false,
        }),
      ),
    ).toBeNull();
  });
  it("moves the window forward and starts over after a gap", () => {
    const trend = new MemoryGrowth();
    for (let i = 0; i < 300; i++) trend.record(sample(300 + i * 2), i * 2000);
    expect(trend.record(sample(900), 600_000)).toBe(300);
    expect(trend.record(sample(950), 612_000)).toBeNull();
  });
});
