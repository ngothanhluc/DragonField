/**
 * Edge cases of the frame-time ring: negative samples, empty windows, wrap-around order.
 */
import { describe, expect, it } from "vitest";
import {
  FrameStats,
  SPIKE_FRAME_MS,
} from "../../assets/scripts/core/perf/frame-stats";

describe("FrameStats edges", () => {
  it("clamps negative samples to 0 instead of skewing the mean", () => {
    const stats = new FrameStats(4);
    stats.record(20, -3);
    stats.record(-8, 2);
    const summary = stats.summary();
    expect(summary.samples).toBe(2);
    expect(summary.frameMs).toBe(10);
    expect(summary.maxMs).toBe(20);
    expect(summary.updateMaxMs).toBe(2);
  });

  it("keeps the newest frames after the ring wraps", () => {
    const stats = new FrameStats(3);
    for (const ms of [100, 1, 2, 3]) stats.record(ms);
    const summary = stats.summary();
    expect(summary.samples).toBe(3);
    expect(summary.maxMs).toBe(3);
    expect(summary.frameMs).toBe(2);
    expect(summary.spikes).toBe(0);
  });

  it("treats exactly the 30 Hz deadline as not a spike", () => {
    const stats = new FrameStats(2);
    stats.record(SPIKE_FRAME_MS);
    expect(stats.summary().spikes).toBe(0);
    stats.record(SPIKE_FRAME_MS + 1);
    expect(stats.summary().spikes).toBe(1);
  });

  it("reports fps 0 when every frame took 0 ms", () => {
    const stats = new FrameStats();
    stats.record(0, 3);
    const summary = stats.summary();
    expect(summary.frameMs).toBe(0);
    expect(summary.fps).toBe(0);
    expect(summary.updateMs).toBe(3);
  });
});
