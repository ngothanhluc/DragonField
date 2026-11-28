/**
 * Frame-time statistics for the `?debug=1` harness: a ring of the last N frames, each with its
 * real frame time (before the step cap) and the measured update time of that frame.
 */
export const FRAME_SAMPLE_CAPACITY = 300;
/** A frame longer than this missed at least one 30 Hz deadline: a hitch the player can see. */
export const SPIKE_FRAME_MS = 1000 / 30;

export interface FrameSummary {
  readonly samples: number;
  readonly fps: number;
  /** Mean frame time, ms. */
  readonly frameMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  /** Frames over `SPIKE_FRAME_MS`. */
  readonly spikes: number;
  /** Mean update time, ms. */
  readonly updateMs: number;
  readonly updateP95Ms: number;
  readonly updateMaxMs: number;
}

const EMPTY_SUMMARY: FrameSummary = {
  samples: 0,
  fps: 0,
  frameMs: 0,
  p50Ms: 0,
  p95Ms: 0,
  maxMs: 0,
  spikes: 0,
  updateMs: 0,
  updateP95Ms: 0,
  updateMaxMs: 0,
};

/** Nearest-rank percentile: the value at position `ceil(p·n) − 1` of the ascending samples. */
function nearestRank(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil(p * sorted.length);
  const index = Math.min(Math.max(rank, 1), sorted.length) - 1;
  return sorted[index] ?? 0;
}

/**
 * Fixed-size ring of the newest frames. `record()` runs every frame and never allocates; only
 * `summary()` (a debug call) copies and sorts the samples.
 */
export class FrameStats {
  private readonly frameTimes: Float64Array;
  private readonly updateTimes: Float64Array;
  private count = 0;
  private cursor = 0;

  constructor(private readonly capacity: number = FRAME_SAMPLE_CAPACITY) {
    const size = Math.max(1, Math.floor(capacity));
    this.frameTimes = new Float64Array(size);
    this.updateTimes = new Float64Array(size);
  }

  record(frameMs: number, updateMs = 0): void {
    this.frameTimes[this.cursor] = Math.max(0, frameMs);
    this.updateTimes[this.cursor] = Math.max(0, updateMs);
    this.cursor = (this.cursor + 1) % this.frameTimes.length;
    if (this.count < this.frameTimes.length) this.count += 1;
  }

  summary(): FrameSummary {
    const samples = this.count;
    if (samples === 0) return { ...EMPTY_SUMMARY };

    const frames: number[] = [];
    const updates: number[] = [];
    let frameTotal = 0;
    let updateTotal = 0;
    let spikes = 0;
    for (let i = 0; i < samples; i += 1) {
      const frameMs = this.frameTimes[i] ?? 0;
      const updateMs = this.updateTimes[i] ?? 0;
      frames.push(frameMs);
      updates.push(updateMs);
      frameTotal += frameMs;
      updateTotal += updateMs;
      if (frameMs > SPIKE_FRAME_MS) spikes += 1;
    }

    frames.sort((a, b) => a - b);
    updates.sort((a, b) => a - b);
    const frameMs = frameTotal / samples;
    return {
      samples,
      fps: frameMs > 0 ? 1000 / frameMs : 0,
      frameMs,
      p50Ms: nearestRank(frames, 0.5),
      p95Ms: nearestRank(frames, 0.95),
      maxMs: frames[samples - 1] ?? 0,
      spikes,
      updateMs: updateTotal / samples,
      updateP95Ms: nearestRank(updates, 0.95),
      updateMaxMs: updates[samples - 1] ?? 0,
    };
  }

  clear(): void {
    this.count = 0;
    this.cursor = 0;
  }
}
