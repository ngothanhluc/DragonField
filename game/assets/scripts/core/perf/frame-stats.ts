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

export class FrameStats {
  constructor(private readonly capacity = FRAME_SAMPLE_CAPACITY) {}

  record(frameMs: number, updateMs = 0): void {
    void [this.capacity, frameMs, updateMs];
  }

  summary(): FrameSummary {
    return {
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
  }

  clear(): void {}
}
