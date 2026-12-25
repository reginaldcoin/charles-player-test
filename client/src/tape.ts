// THE TAPE — a spectrogram waterfall. Each new column is one slice of
// the spectrum (log-spaced frequency bands, low frequencies at the
// bottom); history scrolls left into a tapestry. A hot-pink rule marks
// every track change. The visuals never drive scoring; the audio clock
// does.
//
// The spectrum no longer comes from a live analyser: routing the sound
// through a Web Audio graph let iOS suspend the music itself in the
// background. The server now precomputes each track's spectrogram once
// (server/fingerprint.ts, in the analyser's own scale) and this
// renderer samples that fingerprint at the audio element's current
// position. The tape reads the music; the music never routes through
// anything to be heard.
//
// Motion safety: columns land ~11 times a second but each changes only a
// 2px slice — no full-screen luminance pulses, nothing flashes. With
// prefers-reduced-motion the tape renders one designed static poster and
// never animates.
//
// NES re-skin (2026-11-08): the tapestry lives in the charleshamilton.app
// palette — black ground, signal climbing through deep magenta to the
// site's hot pink #ff69b4 and cresting white. The track-change rule is
// the same hot pink. No bone or cream tones anywhere.

import { recEvent } from "./recorder";

interface Palette {
  bg: string;
  stops: [number, [number, number, number]][];
}

const PALETTE: Palette = {
  bg: "#000000",
  stops: [
    [0, [0, 0, 0]],
    [0.25, [74, 10, 44]],
    [0.55, [186, 30, 110]],
    [0.8, [255, 105, 180]],
    [1, [255, 255, 255]],
  ],
};

const RULE_COLOR = "#ff69b4";

// The field not yet covered by play runs white (owner's law, 2026-11-09):
// until the music paints over a column, the column is white.
const FIELD_COLOR = "#ffffff";

const BANDS = 56;
const COL_W = 3;
// Playing paints signal at this cadence; paused keeps drifting at half
// speed, white columns entering from the right (owner's law: the tape
// stays alive when you pause, that is the tension). It never freezes
// while visible; only a hidden tab or reduced motion stills it.
const TICK_MS = 120;
const PAUSED_TICK_MS = 240;

function colorFor(palette: Palette, v: number): string {
  const stops = palette.stops;
  let prev = stops[0] as [number, [number, number, number]];
  for (const stop of stops) {
    if (v <= stop[0]) {
      const span = stop[0] - prev[0] || 1;
      const t = (v - prev[0]) / span;
      const c = prev[1].map((p, i) =>
        Math.round(p + ((stop[1][i] ?? p) - p) * t),
      );
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
    prev = stop;
  }
  const last = stops[stops.length - 1]?.[1] ?? [255, 255, 255];
  return `rgb(${last[0]},${last[1]},${last[2]})`;
}

/**
 * One column of the tape: BANDS band values in 0..255 (pre-gamma), or
 * null when the current track has no fingerprint yet. Supplied by the
 * player, sampled from the precomputed data at the playback position.
 */
export type TapeColumnProvider = (
  secondsAgo: number,
) => ArrayLike<number> | null;

/**
 * One retained column, kept exactly as the painter computed it
 * (2026-11-15): either a solid full-height fill (track-change rule,
 * unplayed field, no-fingerprint ground), or the per-band color
 * strings of a signal column. The tape retains the last screenful so
 * a wake can redraw the tapestry from data instead of trusting a
 * bitmap the OS may have damaged in the night.
 */
type RetainedColumn = { fill: string } | { bands: string[] };

export class TapeRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private g: CanvasRenderingContext2D | null = null;
  private raf = 0;
  private lastTick = 0;
  private getColumn: TapeColumnProvider = () => null;
  private changePending = false;
  private playing = false;
  private reducedMotion = false;
  private history: RetainedColumn[] = [];
  // True while the screenful is the seeded tapestry, not yet real
  // signal: the first fingerprint to land backfills the full width
  // from the track's own past seconds, so the tape never sits
  // half-blank waiting to fill (2026-12-24 screenshot: pink left,
  // white/gray blank right).
  private seeded = true;
  private observer: ResizeObserver | null = null;
  // Double-width scroll (2026-12-24): the canvas element is 200% of
  // its panel and the bitmap holds two screenfuls. New columns paint
  // into the second screenful while a CSS transform slides the whole
  // element left one column per tick — the compositor moves it, the
  // canvas never copies itself (that self-copy was the freeze and
  // pink-corruption path). When the second screenful fills, the
  // retained history repaints into the first screenful from data and
  // the transform resets: one data repaint per screenful (~15s of
  // play), seamless because the frame shown does not change.
  private writeCol = 0;

  attach(canvas: HTMLCanvasElement, getColumn: TapeColumnProvider) {
    this.canvas = canvas;
    this.getColumn = getColumn;
    this.g = canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.resize();
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(canvas);
    }
    if (this.reducedMotion) {
      this.drawPoster();
    } else {
      this.repaint();
      this.startLoop();
    }
  }

  /** One column of the seeded tapestry: the reduced-motion poster's
      deterministic pattern, as retained bands. The tape opens full
      width and alive-looking; real signal (or paused white drift)
      scrolls over it. Never a half-blank field. */
  private seedColumn(i: number, cols: number): RetainedColumn {
    const t = cols <= 1 ? 0 : i / (cols - 1);
    const colors: string[] = new Array<string>(BANDS);
    for (let b = 0; b < BANDS; b++) {
      const fb = b / BANDS;
      const v =
        0.55 *
          Math.exp(-Math.pow((fb - 0.18 - 0.1 * Math.sin(t * 9.0)) * 3.4, 2)) *
          (0.6 + 0.4 * Math.sin(t * 22.0 + fb * 5.0)) +
        0.3 *
          Math.exp(-Math.pow((fb - 0.55) * 5.0, 2)) *
          (0.5 + 0.5 * Math.sin(t * 47.0)) +
        0.12 * Math.exp(-Math.pow((fb - 0.85) * 6.0, 2));
      colors[b] = colorFor(PALETTE, Math.max(0, Math.min(1, v)));
    }
    return { bands: colors };
  }

  private signalColumn(column: ArrayLike<number>): RetainedColumn {
    const colors: string[] = new Array<string>(BANDS);
    for (let b = 0; b < BANDS; b++) {
      const raw = (column[b] ?? 0) / 255;
      colors[b] = colorFor(PALETTE, Math.pow(raw, 0.72));
    }
    return { bands: colors };
  }

  /** First real fingerprint: replace the seed with the track's own
      last screenful of seconds, full width at once. */
  private backfill() {
    const cols = this.viewCols();
    const history: RetainedColumn[] = [];
    for (let i = 0; i < cols; i++) {
      const ago = ((cols - 1 - i) * TICK_MS) / 1000;
      const column = this.getColumn(ago);
      if (!column) return; // no data yet; keep the seed, retry next tick
      history.push(this.signalColumn(column));
    }
    this.history = history;
    this.seeded = false;
    this.repaint();
  }

  /** Columns in one visible screenful (the bitmap is two). */
  private viewCols(): number {
    const canvas = this.canvas;
    if (!canvas) return 1;
    return Math.max(1, Math.floor(canvas.width / 2 / COL_W));
  }

  private startLoop() {
    if (this.reducedMotion || this.raf || !this.canvas) return;
    this.lastTick = 0;
    this.raf = requestAnimationFrame(this.loop);
  }

  markChange() {
    this.changePending = true;
  }

  /** Playing-state gate: while not playing, new columns run white
      instead of sampling the fingerprint — but they keep coming, at
      half speed. The waterfall drifting under a pause is the tension;
      a still tape reads dead. Starts false — the field is white until
      the first play covers it. */
  setPlaying(playing: boolean) {
    this.playing = playing;
    this.startLoop();
  }

  resize() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return; // hidden; RO refires
    // DPR 1 (2026-12-24 freeze fix): the tape is pixel art by design;
    // rendering it at 1.5x only multiplied GPU work on phones.
    const w = Math.max(2, Math.round(rect.width));
    const h = Math.max(2, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      // Never copy the old bitmap into the new one: that self-copy is
      // the corruption path seen on wake. Rebuild from retained data.
      if (this.reducedMotion) this.drawPoster();
      else this.repaint();
    }
    recEvent("taperesize", {
      note: `w=${canvas.width} h=${canvas.height} dpr=1`,
    });
  }

  private drawColumn(col: RetainedColumn, x: number) {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const h = canvas.height;
    if ("fill" in col) {
      g.fillStyle = col.fill;
      g.fillRect(x, 0, COL_W, h);
      return;
    }
    const bandH = h / BANDS;
    let runStart = 0;
    for (let b = 1; b <= BANDS; b++) {
      if (b === BANDS || col.bands[b] !== col.bands[runStart]) {
        g.fillStyle = col.bands[runStart] ?? PALETTE.bg;
        const y = h - b * bandH;
        g.fillRect(x, y, COL_W, (b - runStart) * bandH + 1);
        runStart = b;
      }
    }
  }

  /** Redraw the tapestry from the retained columns (2026-11-15, the
      wake repair). Chrome can damage a canvas bitmap while the device
      sleeps; the incremental renderer alone heals that only by
      scrolling it off, a minute or more of foreground ticking. The
      player calls resize() then repaint() on wake: geometry first,
      then the picture rebuilt from data. Columns older than the
      retained screenful are gone — that side of the tape is field,
      exactly what a fresh tape shows before play covers it. */
  repaint() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    if (this.reducedMotion) {
      this.drawPoster();
      return;
    }
    const cols = this.viewCols();
    // Pad with seeded tapestry on the left until a full screenful is
    // retained, so the tape is always full width and the newest
    // column lands at the right edge.
    while (this.history.length < cols) {
      this.history.unshift(
        this.seedColumn(this.history.length, cols),
      );
    }
    this.history = this.history.slice(-cols);
    g.fillStyle = FIELD_COLOR;
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < cols; i++) {
      this.drawColumn(this.history[i] as RetainedColumn, i * COL_W);
    }
    this.writeCol = cols;
    canvas.style.transform = "translate3d(0px, 0, 0)";
    this.startLoop();
  }

  /** Keep a painted column for repaint(): the newest COL_W slice,
      capped at one screenful (the oldest scroll off, as they do on
      the bitmap itself). */
  private retain(col: RetainedColumn) {
    const canvas = this.canvas;
    if (!canvas) return;
    this.history.push(col);
    const cap = this.viewCols();
    while (this.history.length > cap) this.history.shift();
  }

  destroy() {
    this.observer?.disconnect();
    this.observer = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.canvas) this.canvas.style.transform = "";
    this.canvas = null;
    this.g = null;
  }

  /** Designed static poster for prefers-reduced-motion: a still tapestry
      in the NES palette on black. */
  private drawPoster() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const palette = PALETTE;
    const w = Math.floor(canvas.width / 2);
    const h = canvas.height;
    canvas.style.transform = "translate3d(0px, 0, 0)";
    const bandH = h / BANDS;
    // Deterministic layered pattern — no randomness, no motion.
    for (let x = 0; x < w; x += COL_W) {
      const t = x / w;
      for (let b = 0; b < BANDS; b++) {
        const fb = b / BANDS;
        const v =
          0.55 *
            Math.exp(-Math.pow((fb - 0.18 - 0.1 * Math.sin(t * 9.0)) * 3.4, 2)) *
            (0.6 + 0.4 * Math.sin(t * 22.0 + fb * 5.0)) +
          0.3 *
            Math.exp(-Math.pow((fb - 0.55) * 5.0, 2)) *
            (0.5 + 0.5 * Math.sin(t * 47.0)) +
          0.12 * Math.exp(-Math.pow((fb - 0.85) * 6.0, 2));
        g.fillStyle = colorFor(palette, Math.max(0, Math.min(1, v)));
        g.fillRect(x, h - (b + 1) * bandH, COL_W, bandH + 1);
      }
    }
    // One pink rule, as a track change would leave.
    g.fillStyle = RULE_COLOR;
    g.fillRect(Math.floor(w * 0.62), 0, COL_W, h);
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    const cadence = this.playing ? TICK_MS : PAUSED_TICK_MS;
    if (now - this.lastTick < cadence) return;
    this.lastTick = now;
    this.tick();
  };

  private tick() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const cols = this.viewCols();
    if (this.seeded) this.backfill();
    if (this.writeCol >= cols * 2) {
      // Second screenful full: rebuild the first from retained data
      // and reset the slide. The visible frame is unchanged.
      this.repaint();
    }
    const x = this.writeCol * COL_W;

    let col: RetainedColumn;
    if (this.changePending) {
      this.changePending = false;
      col = { fill: RULE_COLOR };
    } else if (!this.playing) {
      // Paused: field, not signal — white columns keep entering and
      // the tapestry keeps drifting left under them. Alive, waiting.
      col = { fill: FIELD_COLOR };
    } else {
      const column = this.getColumn(0);
      col = column ? this.signalColumn(column) : { fill: PALETTE.bg };
    }
    this.drawColumn(col, x);
    this.retain(col);
    this.writeCol += 1;
    // Slide so the newest column sits at the right edge. Transform
    // only — no bitmap copy, nothing for the GPU to stall on.
    const slide = (this.writeCol - cols) * COL_W;
    canvas.style.transform = `translate3d(${-slide}px, 0, 0)`;
  }
}
