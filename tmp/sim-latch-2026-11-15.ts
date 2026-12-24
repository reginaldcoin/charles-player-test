// SIMULATION — settle latch verification (2026-11-15).
//
// Part 1: faithful transcription of App.tsx's supervisor-interval
// paused-element auto-resume branch WITH the settle latch, plus the
// element play/pause listeners' ref effects (the only parts of the
// listeners the branch's lifecycle depends on). UI-only effects of
// the settle (setIsPlaying / the award line / its timeout) are
// counted, not rendered; per App.tsx they have no ref effect — which
// is precisely why the latch has to live in the episode itself.
//
// Part 2: the real client/src/tape.ts TapeRenderer on a fake canvas,
// re-running the wake-damage test in the final tree.
//
// Run: bun run tmp/sim-latch-2026-11-15.ts

let failures = 0;
function check(name: string, cond: boolean, detail: string) {
  if (cond) {
    console.log(`  PASS ${name} — ${detail}`);
  } else {
    failures++;
    console.log(`  FAIL ${name} — ${detail}`);
  }
}

// ------------------------------------------------------------------
// Manual clock (Date.now magnitude, so an episode's lastTryAt: 0
// makes the first attempt immediate, exactly as in production).
let now = 1_700_000_000_000;
Date.now = () => now;

// ------------------------------------------------------------------
// Part 1 — the branch.

interface Episode {
  attempts: number;
  lastTryAt: number;
  track: number;
  settled: boolean;
}

class FakeAudio {
  paused = true;
  ended = false;
  currentTime = 0;
  duration = 200;
  playCalls = 0;
  succeedOnCall = Infinity;
  private listeners: Record<string, Array<() => void>> = {};
  addEventListener(name: string, fn: () => void) {
    (this.listeners[name] ??= []).push(fn);
  }
  private fire(name: string) {
    for (const fn of this.listeners[name] ?? []) fn();
  }
  play(): Promise<void> {
    this.playCalls++;
    if (this.playCalls >= this.succeedOnCall) {
      this.paused = false;
      this.fire("play");
      this.fire("playing");
      return Promise.resolve();
    }
    // The silent steal: the promise rejects, no event ever lands.
    return Promise.reject(new Error("NotAllowedError"));
  }
  /** A real user (or OS-delivered) pause: the event lands. */
  userPause() {
    this.paused = true;
    this.fire("pause");
  }
  /** A real play: the event lands. */
  userPlay() {
    this.paused = false;
    this.fire("play");
    this.fire("playing");
  }
  /** The steal itself: paused with NO pause event. */
  steal() {
    this.paused = true;
  }
}

interface World {
  audio: FakeAudio;
  isPlayingRef: { current: boolean };
  stolenRef: { current: Episode | null };
  currentRef: { current: number };
  stallHintRef: { current: boolean };
  visibility: "hidden" | "visible";
  stamps: number[]; // darkpause stages, in order
  settles: number;
  ticks: number;
}

function makeWorld(): World {
  const audio = new FakeAudio();
  const w: World = {
    audio,
    isPlayingRef: { current: false },
    stolenRef: { current: null },
    currentRef: { current: 0 },
    stallHintRef: { current: false },
    visibility: "hidden",
    stamps: [],
    settles: 0,
    ticks: 0,
  };
  // Element listeners, transcribed from App.tsx (ref effects only).
  audio.addEventListener("play", () => {
    w.isPlayingRef.current = true;
    w.stolenRef.current = null; // the latch-era line
  });
  audio.addEventListener("pause", () => {
    w.isPlayingRef.current = false;
    w.stolenRef.current = null;
  });
  return w;
}

/** One supervisor-interval tick. When the element is playing, the
    interval takes its playing path (sampler/ladder/prefetch — not
    transcribed); the paused branch below is the else, verbatim. */
function tick(w: World) {
  w.ticks++;
  const audio = w.audio;
  if (!audio.paused && !audio.ended) return; // playing path
  // ---- transcription begins ----
  if (
    audio.paused &&
    !audio.ended &&
    w.isPlayingRef.current &&
    w.currentRef.current >= 0
  ) {
    if (
      w.stolenRef.current &&
      w.stolenRef.current.track !== w.currentRef.current
    ) {
      w.stolenRef.current = null;
    }
    if (!w.stolenRef.current?.settled) {
      const freshEpisode = w.stolenRef.current === null;
      const ep = w.stolenRef.current ?? {
        attempts: 0,
        lastTryAt: 0,
        track: w.currentRef.current,
        settled: false,
      };
      w.stolenRef.current = ep;
      const dark = w.visibility === "hidden";
      if (freshEpisode && dark) {
        w.stamps.push(0); // recEvent("darkpause", stage 0)
      }
      const spacing = w.stallHintRef.current ? 3000 : 6000;
      if (ep.attempts < 3 && Date.now() - ep.lastTryAt >= spacing) {
        ep.attempts += 1;
        ep.lastTryAt = Date.now();
        if (dark) {
          w.stamps.push(ep.attempts); // recEvent("darkpause", stage n)
        }
        void audio.play().catch(() => undefined);
      } else if (
        ep.attempts >= 3 &&
        Date.now() - ep.lastTryAt >= spacing
      ) {
        ep.settled = true;
        w.settles++; // setIsPlaying(false) + award (UI-only)
      }
    }
  }
  // ---- transcription ends ----
}

function run(w: World, beats: number, beatMs: number) {
  for (let i = 0; i < beats; i++) {
    now += beatMs;
    tick(w);
  }
}

const eq = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

console.log("Part 1 — auto-resume branch with settle latch");

// (a) User pause while hidden → zero attempts across a long run.
{
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.userPause(); // pause event: isPlayingRef false, episode null
  run(w, 480, 60_000); // 8h of throttled beats
  run(w, 115_200, 250); // 8h of foreground beats
  check(
    "(a) user pause while hidden",
    w.audio.playCalls === 0 && w.stamps.length === 0 && w.settles === 0,
    `play()=${w.audio.playCalls} stamps=${w.stamps.length} settles=${w.settles} over 8h+8h`,
  );
}

// (b) Steal-pause while hidden → exactly one episode: stamps 0,1,2,3,
// 3 play() calls, 1 settle.
{
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.steal();
  run(w, 400, 250); // 100s: attempt ~0s/6s/12s, settle ~18s, then latched
  check(
    "(b) steal-pause while hidden",
    eq(w.stamps, [0, 1, 2, 3]) && w.audio.playCalls === 3 && w.settles === 1,
    `stamps=[${w.stamps}] play()=${w.audio.playCalls} settles=${w.settles}`,
  );
}

// (c) Element playing → branch fully inert.
{
  const w = makeWorld();
  w.audio.userPlay();
  run(w, 240, 250); // 60s foreground
  run(w, 480, 60_000); // 8h throttled
  check(
    "(c) element playing",
    w.audio.playCalls === 0 && w.stamps.length === 0 && w.settles === 0,
    `play()=${w.audio.playCalls} stamps=${w.stamps.length} settles=${w.settles}`,
  );
}

// (d2) Long horizon: steal-pause hidden, 8-hour night, both beat rates
// → exactly ONE episode total, ≤3 play() calls, 1 settle, latch holds.
for (const [label, beats, beatMs] of [
  ["throttled 60s beats", 480, 60_000],
  ["foreground 250ms beats", 115_200, 250],
] as const) {
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.steal();
  run(w, beats, beatMs);
  check(
    `(d2) 8h night, ${label}`,
    eq(w.stamps, [0, 1, 2, 3]) && w.audio.playCalls === 3 && w.settles === 1,
    `stamps=[${w.stamps}] play()=${w.audio.playCalls} settles=${w.settles} ticks=${w.ticks}`,
  );
}

// (e1) Steal-pause where play() takes on attempt 2 → recovered, inert.
{
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.steal();
  w.audio.succeedOnCall = 2;
  run(w, 200, 250);
  const frozen = {
    stamps: w.stamps.slice(),
    calls: w.audio.playCalls,
    settles: w.settles,
  };
  run(w, 2_000, 250); // keep ticking after recovery
  check(
    "(e1) play() takes on attempt 2",
    eq(frozen.stamps, [0, 1, 2]) &&
      frozen.calls === 2 &&
      frozen.settles === 0 &&
      !w.audio.paused &&
      eq(w.stamps, frozen.stamps) &&
      w.audio.playCalls === 2 &&
      w.settles === 0,
    `stamps=[${w.stamps}] play()=${w.audio.playCalls} settles=${w.settles} paused=${w.audio.paused}`,
  );
}

// (e2) Latch clears on a play event: settle → long latched silence →
// user presses play → a LATER genuine steal gets a fresh episode.
{
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.steal();
  run(w, 400, 250); // episode 1 settles
  const mid = {
    stamps: w.stamps.slice(),
    calls: w.audio.playCalls,
    settles: w.settles,
  };
  run(w, 4_000, 250); // ~17 min latched: nothing may move
  const latchedHeld =
    eq(w.stamps, mid.stamps) &&
    w.audio.playCalls === mid.calls &&
    w.settles === mid.settles;
  w.audio.userPlay(); // play event clears the latch
  w.audio.steal(); // a new, genuine steal
  run(w, 400, 250); // fresh episode runs its full course
  check(
    "(e2) latch holds, play event clears, new steal fresh",
    latchedHeld &&
      eq(w.stamps, [0, 1, 2, 3, 0, 1, 2, 3]) &&
      w.audio.playCalls === 6 &&
      w.settles === 2,
    `latchedHeld=${latchedHeld} stamps=[${w.stamps}] play()=${w.audio.playCalls} settles=${w.settles}`,
  );
}

// (e3) Latch clears on track change: settle on track 0 → track 1 with
// the element still silently paused → fresh episode for track 1.
{
  const w = makeWorld();
  w.audio.userPlay();
  w.audio.steal();
  run(w, 400, 250); // settles on track 0
  w.currentRef.current = 1; // track change; no play/pause event lands
  run(w, 400, 250);
  check(
    "(e3) track change clears the latch",
    eq(w.stamps, [0, 1, 2, 3, 0, 1, 2, 3]) &&
      w.audio.playCalls === 6 &&
      w.settles === 2 &&
      w.stolenRef.current?.track === 1 &&
      w.stolenRef.current?.settled === true,
    `stamps=[${w.stamps}] play()=${w.audio.playCalls} settles=${w.settles} epTrack=${w.stolenRef.current?.track}`,
  );
}

// ------------------------------------------------------------------
// Part 2 — the real tape.ts on a fake canvas.

console.log("Part 2 — tape wake-damage test (real TapeRenderer)");

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

class FakeCtx {
  fillStyle = "#000000";
  constructor(private canvas: FakeCanvas) {}
  fillRect(x: number, y: number, w: number, h: number) {
    const c = this.canvas;
    const x0 = Math.max(0, Math.round(x));
    const x1 = Math.min(c.width, Math.round(x + w));
    const y0 = Math.max(0, Math.round(y));
    const y1 = Math.min(c.height, Math.round(y + h));
    for (let px = x0; px < x1; px++)
      for (let py = y0; py < y1; py++)
        c.grid[py * c.width + px] = this.fillStyle;
  }
  drawImage(src: FakeCanvas, ...a: number[]) {
    const c = this.canvas;
    if (a.length === 2) {
      const dx = Math.round(a[0] as number);
      const dy = Math.round(a[1] as number);
      const sg = src.grid;
      const sw = src.width;
      const sh = src.height;
      const ng = new Array<string>(c.width * c.height).fill("");
      for (let py = 0; py < c.height; py++)
        for (let px = 0; px < c.width; px++) {
          const sx = px - dx;
          const sy = py - dy;
          if (sx >= 0 && sx < sw && sy >= 0 && sy < sh)
            ng[py * c.width + px] = sg[sy * sw + sx] as string;
        }
      c.grid = ng;
    } else if (a.length === 8) {
      const [sx0, sy0, sw, sh, dx0, dy0, dw, dh] = a as [
        number, number, number, number, number, number, number, number,
      ];
      if (sw <= 0 || sh <= 0) return;
      const sg = src.grid;
      const ng = c.grid.slice();
      for (let py = 0; py < dh; py++)
        for (let px = 0; px < dw; px++) {
          const sx = Math.floor(sx0 + (px / dw) * sw);
          const sy = Math.floor(sy0 + (py / dh) * sh);
          const tx = Math.round(dx0) + px;
          const ty = Math.round(dy0) + py;
          if (
            tx >= 0 && tx < c.width && ty >= 0 && ty < c.height &&
            sx >= 0 && sx < src.width && sy >= 0 && sy < src.height
          )
            ng[ty * c.width + tx] = sg[sy * src.width + sx] as string;
        }
      c.grid = ng;
    }
  }
}

class FakeCanvas {
  private _w = 0;
  private _h = 0;
  grid: string[] = [];
  cssW = 200;
  cssH = 112;
  private ctx = new FakeCtx(this);
  get width() {
    return this._w;
  }
  set width(v: number) {
    this._w = v;
    this.grid = new Array<string>(v * this._h).fill("");
  }
  get height() {
    return this._h;
  }
  set height(v: number) {
    this._h = v;
    this.grid = new Array<string>(this._w * v).fill("");
  }
  getContext() {
    return this.ctx;
  }
  getBoundingClientRect() {
    return { width: this.cssW, height: this.cssH };
  }
}

(globalThis as any).window = {
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false }),
};
(globalThis as any).document = {
  hidden: false,
  visibilityState: "visible",
  createElement: () => new FakeCanvas(),
};
(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => undefined;

{
  const { TapeRenderer } = await import("../client/src/tape.ts");
  const canvas = new FakeCanvas();
  const tape = new TapeRenderer();
  let colIdx = 0;
  const provider = () => {
    const arr = new Uint8Array(56);
    for (let b = 0; b < 56; b++) arr[b] = (colIdx * 37 + b * 11) % 256;
    return arr;
  };
  tape.attach(canvas as any, provider);
  const tickTape = () => (tape as any).tick();
  tape.setPlaying(false);
  for (let i = 0; i < 10; i++) tickTape(); // 10 field columns
  tape.markChange();
  tickTape(); // 1 rule column
  tape.setPlaying(true);
  for (let i = 0; i < 120; i++) {
    colIdx++;
    tickTape(); // 120 signal columns
  }
  const snapshot = canvas.grid.slice();

  // The screenshot's damage: grey block top-left, white void below.
  for (let py = 0; py < canvas.height; py++)
    for (let px = 0; px < 80; px++)
      canvas.grid[py * canvas.width + px] = py < 50 ? "#808080" : "#ffffff";

  // Transient wake geometry, then the exact wake path from App.tsx.
  canvas.cssW = 120;
  tape.resize();
  canvas.cssW = 200;
  tape.resize();
  tape.repaint();

  let diffs = 0;
  for (let i = 0; i < snapshot.length; i++)
    if (snapshot[i] !== canvas.grid[i]) diffs++;
  check(
    "tape wake repaint restores the tapestry",
    diffs === 0 && canvas.width === 200 && canvas.height === 112,
    `cells=${snapshot.length} diffs=${diffs} size=${canvas.width}x${canvas.height}`,
  );

  const ring = JSON.parse(store.get("chp.flight.v1") ?? "[]") as Array<{
    e?: string;
    note?: string;
  }>;
  const stamps = ring.filter((e) => e.e === "taperesize");
  check(
    "taperesize stamps recorded",
    stamps.length === 3 &&
      stamps.some((e) => e.note?.includes("w=120")) &&
      stamps.filter((e) => e.note?.includes("w=200")).length === 2,
    `stamps=${stamps.length} notes=[${stamps.map((e) => e.note).join(" | ")}]`,
  );
}

console.log(
  failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
