# Performance check: Safari rebuild path

This is a manual procedure for measuring what BAE costs a Safari tab on the
rebuild path (YouTube in Safari with an effect on). Run it on the 5.0 baseline
and on each 5.1 candidate, and record the results in the tables at the end.
It is the release gate for BAE 5.1: the pass criteria below are the goals each
figure checks.

## Prerequisites

- **Tools:** Xcode and `jq`. Without Xcode's `safari-web-extension-converter`,
  `build.sh` silently skips the Safari app and builds only Chrome and Firefox.
- **Safari:** the Develop menu turned on (Safari > Settings > Advanced).

## Before the Safari runs: memory check in Node

`test/store-bench.js` runs the rebuild path's real store code from `page.js`
against a stand-in player and a real 60-minute AAC stream (it makes one with
ffmpeg the first time). It measures memory and correctness only, not Safari,
so it is a quick check before these runs, not a replacement for them.

```bash
node --expose-gc test/store-bench.js page.js
```

To compare with 5.0:

```bash
git show v5.0:page.js > /tmp/page-5.0.js && node --expose-gc test/store-bench.js /tmp/page-5.0.js
```

## Baseline build (5.0)

Build `v5.0` in a separate worktree, so this file stays in the working branch,
where the results are recorded:

```bash
git worktree add ../bae-v5.0 v5.0
```

Then install it from `../bae-v5.0` as described below.

## Installing a build

1. Check out the commit and run `./build.sh`.
2. Copy `dist/derived/Build/Products/Release/BAE.app` to `/Applications`,
   replacing the previous copy, and open it once.
3. In Safari, turn on Develop > Allow Unsigned Extensions, enable BAE in
   Settings > Extensions, and allow it on youtube.com.
4. Record the commit hash (`git rev-parse --short HEAD`). Candidates share a version
   number, so the hash is what tells them apart.

## Setup

- **Videos:** a fixed YouTube playlist of the 60-minute video followed by 3
  more videos, so every run plays the same ones:
  1. `<60-minute video URL>`
  2. `<second video URL>`
  3. `<third video URL>`
  4. `<fourth video URL>`

  Fill these in before the first run and do not change them afterwards.
- **Effects:** Harmonics on for every run except the control run.
- **Path:** on measured runs, check that the popup's Path row reads Rebuild.

## What to read, and how

- **Sampling:** keep the popup open on the path statistics. Read "Frames held"
  and "Player holds" every minute, and right after every seek and autoplay. (On
  the 5.0 build the row is "Frames read" and there is no "Player holds" row.)
- **Heap:** the JavaScript category of Web Inspector's Memory timeline (on the
  YouTube tab, Develop > the tab > Timelines > Memory), read at 1, 10, 30 and 60
  minutes and after each autoplay.
- **Leak check:** after each autoplay, take a heap snapshot (Timelines > Heap
  Allocations > Snapshot) and count `Uint8Array` objects. Record the control
  run's count at the same points; the goal compares the two.
- **ManagedMediaSource or MediaSource:** in Web Inspector, set a breakpoint in
  the always-present `addSourceBuffer` wrap in `page.js` (around line 211),
  play a video, and read `this.constructor.name`. Record the value once per
  Safari version.

## Runs

1. **Memory with seeks** (one session): play the playlist from the start.
   During the 60-minute video, seek back 10 s, 1 min and 3 min, and forward 5
   min. Right after each seek, record "Frames held", "Player holds", and
   whether the path statistics show "Stopped" (a lost seek). Record "Re-aligned"
   at the end, and every gap or click heard.
2. **Control** (recorded once, on 5.0, and reused): the same playlist with the
   Audio path on Tap and no effects. Record the heap and the `Uint8Array` count
   at the same points as run 1. 5.1 does not change the Tap path.
3. **Main-thread time:** Timelines > JavaScript & Events, 60 seconds at 1x, then
   60 seconds at 1.5x with pitch correction. Record the self time of functions
   in `page.js`, and separately of `likeness` and `push`.
4. **CUJ 2:** 10 minutes at 1.5x with pitch correction, seeking back 30 s three
   times. Record "Stopped", "Re-aligned" and gaps heard.
5. **Timer check:** open a YouTube live stream with its chat. In Web Inspector,
   select the live chat iframe's execution context, record 10 seconds on the
   JavaScript & Events timeline, and look for Timer Installed or Timer Fired
   records with a 1000 ms interval whose source is `page.js`. Pass if there are
   none.

## Pass criteria (5.1)

These come from the design's Goals and Verification Plan.

- **Frames held vs Player holds:** at every reading, "Frames held" exceeds
  "Player holds" by no more than (2 × `SLACK_S` + 0.05) s × the number of ranges
  shown: 60.05 s per range with `SLACK_S = 30`, BAE keeps a 30-second margin either
  side of what the player holds.
- **Heap:** the rebuild run minus the control run, at 60 minutes, is within
  10 MB of the same figure at 10 minutes.
- **Leak check:** after each autoplay, the `Uint8Array` count minus the
  control's is no more than 50 × the "Player holds" seconds.
- **Seeks:** no "Stopped" in run 1 or run 4.
- **Drift and dropouts:** "Re-aligned" no higher than the 5.0 run, and no more
  gaps or clicks heard than in the 5.0 run.
- **Timer check:** passes (Step 4).

## Results

One table per build, one row per reading.

### Build: `<commit hash>` — `<date>` — Safari `<version>` — `<MediaSource type>`

| Reading | Heap (MB) | Frames held (s) | Player holds (s, ranges) | `Uint8Array` | Stopped | Notes |
|---|---|---|---|---|---|---|
| 1 min | | | | | | |
| 10 min | | | | | | |
| 30 min | | | | | | |
| 60 min | | | | | | |
| Seek back 10 s | | | | | | |
| Seek back 1 min | | | | | | |
| Seek back 3 min | | | | | | |
| Seek forward 5 min | | | | | | |
| After autoplay 1 | | | | | | |
| After autoplay 2 | | | | | | |
| After autoplay 3 | | | | | | |

| Figure | Value |
|---|---|
| Re-aligned (run 1) | |
| Gaps or clicks heard (run 1) | |
| `page.js` self time, 60 s at 1x | |
| `page.js` self time, 60 s at 1.5x | |
| `likeness` self time, 60 s at 1.5x | |
| `push` self time, 60 s at 1.5x | |
| CUJ 2: Stopped / Re-aligned / gaps | |
| Timer check | |

### Control (Tap, no effects, 5.0) — `<date>` — Safari `<version>`

| Reading | Heap (MB) | `Uint8Array` |
|---|---|---|
| 1 min | | |
| 10 min | | |
| 30 min | | |
| 60 min | | |
| After autoplay 1 | | |
| After autoplay 2 | | |
| After autoplay 3 | | |

## Pitch correction

The `likeness` and `push` self times from the 5.0 run and from the Step 2
candidate's run, side by side. No code change follows from these in 5.1.

| Build | `likeness` (60 s at 1.5x) | `push` (60 s at 1.5x) |
|---|---|---|
| 5.0 | | |
| Step 2 candidate | | |
