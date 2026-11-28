# Frame-time baseline (November 2026)

First numbers from the `?debug=1` frame-time harness (spec #111). Later performance tickets
(pooling, batching, allocation fixes) compare against these tables; the harness itself is
`__yokai.fps()`, `__yokai.stress()` and `__yokai.engineStats(true)`.

## Method

- **Build**: `web-desktop` (`debug=false`) built from this branch, served locally, opened as
  `?debug=1`. The canvas fills the window (1920×993 CSS px,
  DPR 1); Chrome's headless window reports a 1920×993 viewport.
- **Browser**: Chrome headless (`--headless=new --mute-audio`), renderer `ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)`.
  Game music and SFX were set to 0 for the proof.
- **Settings**: Effects Full (default save), character Ninja, Ascension 0, Endless loop 0.
- **Scenario**: `__yokai.startChapter(3|4, seed 1)`, then `__yokai.stress()` in the chapter's first
  normal room (64×36). `stress()` keeps the tuning alive cap (`waves.aliveCap`, 30) of enemies with
  their real chapter health, so auto-fire kills and respawns them through the normal reward path
  (XP orbs, coins, splitter → splitlings); it keeps ≥ 40 enemy bullets, grants the four class
  skills and turns godMode on. A level-up during stress auto-takes the first roll instead of
  opening the pick modal, so the loop never freezes for the measurement.
- **Window**: `fps()` summarizes the newest 300 frames (`FrameStats`). Frame time is the real rAF
  delta before the 50 ms step cap; update time is `performance.now()` around `combat.update()` +
  the depth/cover pass of that frame only (HUD, XP orbs and pickups are outside it; non-combat
  phases record update 0). Samples are taken after an 8 s warm-up: 20 s at 1× CPU, then 25 s after
  `Emulation.setCPUThrottlingRate {rate: 5}`.
- **Trace**: DevTools CPU profile, 200 µs sampling, 10 s captured under the 5× throttle, self time
  aggregated per function (the Performance panel's Bottom-Up view).
- **Proof run**: before the tables were collected, the same build went title → village hub →
  chapter 1 → all 9 rooms → boss → win with **0 console errors / 0 exceptions**. The run is
  scripted through `__yokai` (doors, special rooms, skill picks), the same calls a headless
  acceptance test makes. `__yokai.engineStats(true)` / `(false)` also toggled the engine
  profiler overlay during the same session without an error.

## Results

| Chapter | Throttle | fps  | mean frame ms | p50 ms | p95 ms | max ms | spikes | mean update ms | p95 update ms | draw calls | alive | bullets |
| ------- | -------- | ---- | ------------- | ------ | ------ | ------ | ------ | -------------- | ------------- | ---------- | ----- | ------- |
| 3       | 1×       | 59.8 | 16.7          | 16.5   | 19.5   | 28.1   | 0      | 0.50           | 0.90          | 577        | 30-31 | 68      |
| 3       | 5×       | 46.0 | 21.7          | 21.6   | 27.2   | 38.4   | 2      | 3.24           | 5.50          | 592        | 30-30 | 64      |
| 4       | 1×       | 60.0 | 16.7          | 16.5   | 19.5   | 20.5   | 0      | 0.44           | 0.70          | 450        | 30-30 | 71      |
| 4       | 5×       | 45.9 | 21.8          | 21.9   | 26.2   | 35.3   | 2      | 3.13           | 4.70          | 491        | 30-30 | 91      |

"alive" is the live enemy count (dead views stay in the debug snapshot until the room ends);
"bullets" is the enemy-bullet count at the last sample.

### Top CPU costs under 5× throttle (chapter 3)

| Self time | Share | Function                                           |
| --------- | ----- | -------------------------------------------------- |
| 2601 ms   | 21.5% | `(program) @ native`                               |
| 731 ms    | 6%    | `g8 @ _virtual_cc-C6aOtQS_.js`                     |
| 643 ms    | 5.3%  | `e.walk @ _virtual_cc-C6aOtQS_.js`                 |
| 614 ms    | 5.1%  | `e.toArray @ _virtual_cc-C6aOtQS_.js`              |
| 534 ms    | 4.4%  | `e.fillPasses @ _virtual_cc-C6aOtQS_.js`           |
| 457 ms    | 3.8%  | `bindVertexArray @ native`                         |
| 401 ms    | 3.3%  | `bufferSubData @ native`                           |
| 355 ms    | 2.9%  | `e.getProgramVariant @ _virtual_cc-C6aOtQS_.js`    |
| 249 ms    | 2.1%  | `e.commitModel @ _virtual_cc-C6aOtQS_.js`          |
| 233 ms    | 1.9%  | `e._recordUI @ _virtual_cc-C6aOtQS_.js`            |
| 224 ms    | 1.9%  | `e.updateWorldTransform @ _virtual_cc-C6aOtQS_.js` |
| 181 ms    | 1.5%  | `e.autoMergeBatches @ _virtual_cc-C6aOtQS_.js`     |
| 180 ms    | 1.5%  | `hJ @ _virtual_cc-C6aOtQS_.js`                     |
| 179 ms    | 1.5%  | `bindBufferBase @ native`                          |
| 137 ms    | 1.1%  | `e.update @ _virtual_cc-C6aOtQS_.js`               |

The profile is dominated by the engine's render path in the Cocos bundle (`_virtual_cc-*.js`):
batch/vertex-buffer plumbing (`toArray`, `walk`, `fillPasses`, `commitModel`) and native GL calls,
plus `(program)` (JIT/engine code) and `(idle)` while waiting on vsync. No single game function is
near the top: the wave's cost is spread across many small enemy/bullet steps, which is why
`updateMs` (the combat + depth/cover pass) is the number later pooling/batching tickets should
move.

### What the stress wave did

- **Chapter 3** — 1×: alive 30-31, 54 distinct live enemy ids, 24 of them new during the 20 s window; XP 467 → 810, class-skill shots 15 → 49, XP orbs present: yes. 5×: alive 30-30, 47 distinct live ids, 17 new during 25 s; XP 923 → 1185, class-skill shots 66 → 109, XP orbs present: yes; longest rAF gap 45 ms, fps 46.0.
- **Chapter 4** — 1×: alive 30-30, 62 distinct live enemy ids, 32 of them new during the 20 s window; XP 286 → 852, class-skill shots 15 → 50, XP orbs present: yes. 5×: alive 30-30, 50 distinct live ids, 20 new during 25 s; XP 931 → 1259, class-skill shots 66 → 110, XP orbs present: yes; longest rAF gap 70 ms, fps 45.9.

Both chapters kept a full wave for the whole window (enemies died and were replaced — new ids
appear, XP and class-skill counters rise) and XP orbs were present and collected. A sample one or
two enemies above 30 is the room's own wave scheduler filling alongside the debug top-up. The
longest rAF gap
stayed at a few frames' worth of time, so the loop never stalled. Coins come from the same
`awardKill` path as a real kill (gold/health pickups spawn and fly to the HUD) but the run save's
`goldEarned` is only snapshotted at room boundaries, so they do not show in these samples.

## Caveats

- Frames are vsync-capped at 60 fps, so the 1× rows show the deadline, not headroom. Use
  `updateMs`, `updateP95Ms`, `spikes` and `drawCalls` to compare before/after work.
- Headless Chrome has no display link; frame pacing can differ from a real window. The 5× rows are
  the useful comparison: the measured combat update grows
  ~6.5× (chapter 3) while the frame budget absorbs most of
  it until the wave is heavy.
- Draw calls include the whole rendered scene (world, HUD, FX); the count moves with culling and
  the camera, so compare same-room, same-wave samples.
- The numbers are a baseline for relative comparison on this machine; they are not an
  "on every GPU" promise.

## How to reproduce

```bash
cd game
bun run check
/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator \
  --project . --build "platform=web-desktop;debug=false"   # exit 36 = success
# serve game/build/web-desktop and open http://127.0.0.1:<port>/?debug=1
```

Then in the console:

```js
await __yokai.startChapter(3, 1); // wait for status === 'playing'
__yokai.setEffects("full");
__yokai.stress(); // starts the wave + clears the frame window
await new Promise((r) => setTimeout(r, 20000));
console.log(__yokai.fps()); // samples, fps, frameMs, p50/p95/maxMs, spikes, updateMs, updateP95Ms, updateMaxMs, drawCalls
console.log(__yokai.enemies().filter((e) => e.health > 0).length); // alive
console.log(__yokai.bulletCount());
__yokai.engineStats(true); // live engine overlay: draw calls, tris, fps
```

Chapter 4 is the same with `startChapter(4, 1)`. CPU throttling is a DevTools setting
(Performance panel) or `Emulation.setCPUThrottlingRate` over CDP.
