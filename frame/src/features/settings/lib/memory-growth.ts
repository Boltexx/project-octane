import type { BrowserResources } from "$shared/ipc/bindings";

const MINUTE = 60_000;
const WINDOW = 5 * MINUTE;
const CHECKPOINT = 10_000;

// Temporary observations for one uninterrupted visit to Task Manager.
// Keep at most 31 checkpoints, never the processes, tab titles or URLs.
export class MemoryGrowth {
  #points: { time: number; memory: number }[] = [];
  #last = 0;
  #profile = "";
  #processes = 0;
  #tabs = 0;

  record(sample: BrowserResources, time: number): number | null {
    if (
      this.#profile !== sample.profile ||
      this.#processes !== sample.processes.length ||
      this.#tabs !== sample.tabs.length ||
      time < this.#last ||
      time - this.#last > 6000
    ) {
      this.#points.length = 0;
    }
    this.#last = time;
    this.#profile = sample.profile;
    this.#processes = sample.processes.length;
    this.#tabs = sample.tabs.length;

    let memory = 0;
    for (const row of sample.processes) {
      if (row.memory_mib === null || !Number.isFinite(row.memory_mib) || row.memory_mib < 0) {
        this.#points.length = 0;
        return null;
      }
      memory += row.memory_mib;
    }
    if (sample.partial || !memory) {
      this.#points.length = 0;
      return null;
    }

    const points = this.#points;
    const latest = points.at(-1);
    if (!latest || time - latest.time >= CHECKPOINT) points.push({ time, memory });
    while (points.length > 1 && points[1]!.time <= time - WINDOW) points.shift();
    const first = points[0]!;
    if (time - first.time < WINDOW) return null;
    const change = memory - first.memory;
    if (change <= 128 || change <= first.memory * 0.25) return null;

    // Require a material rise in every minute, so a single allocation
    // followed by a plateau cannot trigger the message.
    let previous = first.memory;
    for (let minute = 1; minute < 5; minute++) {
      const point = points.find((entry) => entry.time >= first.time + minute * MINUTE);
      if (!point || point.memory - previous < change * 0.05) return null;
      previous = point.memory;
    }
    return memory - previous >= change * 0.05 ? Math.round(change) : null;
  }
}
