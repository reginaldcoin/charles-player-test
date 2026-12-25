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
const TICK_MS = 160;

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
export type TapeColumnProvider = () => ArrayLike<number> | null;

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
  private writeCol = 0;

  attach(canvas: HTMLCanvasElement, getColumn: TapeColumnProvider) {
    this.canvas = canvas;
    this.getColumn = getColumn;
    this.g = canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.resize();
    if (this.reducedMotion) {
      this.drawPoster();
    } else {
      this.clearAll();
    }
  }

  markChange() {
    this.changePending = true;
  }

  /** Playing-state gate: while not playing, new columns run white
      instead of sampling the fingerprint. Starts false — the field is
      white until the first play covers it. */
  setPlaying(playing: boolean) {
    this.playing = playing;
    if (playing && !this.reducedMotion && !this.raf) {
      this.lastTick = 0;
      this.raf = requestAnimationFrame(this.loop);
    } else if (!playing && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  resize() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const rect = canvas.getBoundingClientRect();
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
      else if (this.history.length) this.repaint();
      else this.clearAll();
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
    g.fillStyle = FIELD_COLOR;
    g.fillRect(0, 0, canvas.width, canvas.height);
    const cols = Math.max(1, Math.floor(canvas.width / COL_W));
    const hist = this.history.slice(-cols);
    for (let i = 0; i < hist.length; i++) {
      const pos = (((this.writeCol - hist.length + i) % cols) + cols) % cols;
      this.drawColumn(hist[i] as RetainedColumn, pos * COL_W);
    }
  }

  /** Keep a painted column for repaint(): the newest COL_W slice,
      capped at one screenful (the oldest scroll off, as they do on
      the bitmap itself). */
  private retain(col: RetainedColumn) {
    const canvas = this.canvas;
    if (!canvas) return;
    this.history.push(col);
    const cap = Math.max(1, Math.floor(canvas.width / COL_W));
    while (this.history.length > cap) this.history.shift();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas = null;
    this.g = null;
  }

  private clearAll() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    // A fresh tape is all field: white until play covers it.
    g.fillStyle = FIELD_COLOR;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }

  /** Designed static poster for prefers-reduced-motion: a still tapestry
      in the NES palette on black. */
  private drawPoster() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g) return;
    const palette = PALETTE;
    const w = canvas.width;
    const h = canvas.height;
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
    this.raf = 0;
    if (!this.playing || document.hidden) return;
    this.raf = requestAnimationFrame(this.loop);
    if (now - this.lastTick < TICK_MS) return;
    this.lastTick = now;
    this.tick();
  };

  private tick() {
    const canvas = this.canvas;
    const g = this.g;
    if (!canvas || !g || !this.playing) return;
    const cols = Math.max(1, Math.floor(canvas.width / COL_W));
    this.writeCol = ((this.writeCol % cols) + cols) % cols;
    const x = this.writeCol * COL_W;

    // Ring buffer (2026-12-24 freeze fix): each tick paints ONE new
    // column at the write head and wraps. No full-canvas self-copy
    // scroll (drawImage of the canvas onto itself every 90ms at
    // DPR 1.5 was the GPU stall/corruption path on phones), no
    // repaint of the whole tapestry, nothing for wake to wreck
    // beyond one column. The pink head rule marks where new music
    // lands; the oldest column sits just ahead of it.
    let col: RetainedColumn;
    if (this.changePending) {
      this.changePending = false;
      col = { fill: RULE_COLOR };
    } else {
      const column = this.getColumn();
      if (!column) {
        col = { fill: PALETTE.bg };
      } else {
        const colors: string[] = new Array<string>(BANDS);
        for (let b = 0; b < BANDS; b++) {
          const raw = (column[b] ?? 0) / 255;
          colors[b] = colorFor(PALETTE, Math.pow(raw, 0.72));
        }
        col = { bands: colors };
      }
    }
    this.drawColumn(col, x);
    this.retain(col);
    this.writeCol = (this.writeCol + 1) % cols;
    g.fillStyle = RULE_COLOR;
    g.fillRect(this.writeCol * COL_W, 0, 1, canvas.height);
  }
}
