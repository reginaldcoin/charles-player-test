import { useEffect, useRef, useState } from "react";
import bowskullUrl from "./assets/bowskull.png";
import { rootAssetUrl } from "./assetUrl";

/** PixelSkull: the house mark as a field of sampled pixels, one system
 *  for every screen the bowskull appears on. Sampled from the shipped
 *  bowskull art itself, pink bow and all. Standing still it is just the
 *  skull. Ambient, it quietly sheds a pixel now and then and takes it
 *  back. Dissolving, every pixel lifts, scatters upward and fades:
 *  the start screen's way out. Assembling, the same flight runs in
 *  reverse: the pixels fly in and settle, the skull coming back.
 *  Cycling, the logo's slow loop: rest whole, dissolve away, a beat
 *  of empty, assemble back, rest again. */

type Cell = { x: number; y: number; col: string };

type Particle = {
  cell: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  col: string;
  delay: number;
  life: number;
};

const cellCache = new Map<number, Promise<Cell[]>>();

/** Sample the bowskull into colored cells on a grid, once per grid size. */
function sampleCells(grid: number): Promise<Cell[]> {
  const hit = cellCache.get(grid);
  if (hit) return hit;
  const pending = new Promise<Cell[]>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const off = document.createElement("canvas");
      off.width = grid;
      off.height = grid;
      const ctx = off.getContext("2d");
      if (!ctx) return resolve([]);
      ctx.drawImage(img, 0, 0, grid, grid);
      const data = ctx.getImageData(0, 0, grid, grid).data;
      const cells: Cell[] = [];
      for (let y = 0; y < grid; y++) {
        for (let x = 0; x < grid; x++) {
          const i = (y * grid + x) * 4;
          if ((data[i + 3] ?? 0) > 40) {
            cells.push({
              x,
              y,
              col: `rgb(${data[i] ?? 0},${data[i + 1] ?? 0},${data[i + 2] ?? 0})`,
            });
          }
        }
      }
      resolve(cells);
    };
    img.onerror = () => resolve([]);
    img.src = rootAssetUrl(bowskullUrl);
  });
  cellCache.set(grid, pending);
  return pending;
}

type Anim = {
  ambientParts: Particle[];
  away: Set<number>;
  lastSpawn: number;
  dissolveParts: Particle[] | null;
  dissolveStart: number;
  fired: boolean;
  assembleParts: Particle[] | null;
  assembleStart: number;
  assembled: boolean;
  cyclePhase: "rest" | "out" | "empty" | "in";
  cycleStart: number;
};

const freshAnim = (): Anim => ({
  ambientParts: [],
  away: new Set(),
  lastSpawn: 0,
  dissolveParts: null,
  dissolveStart: 0,
  fired: false,
  assembleParts: null,
  assembleStart: 0,
  assembled: false,
  cyclePhase: "rest",
  cycleStart: 0,
});

export function PixelSkull({
  className,
  grid = 100,
  ambient = false,
  dissolve = false,
  assemble = false,
  cycle = false,
  onDissolved,
}: {
  className?: string;
  /** Sampling grid: the art's native 100, or one cell per pixel at
   *  small sizes (the 44px house mark runs on a 44 grid). */
  grid?: number;
  /** Shed a few pixels at a time, drifting up and fading, each one
   *  restored as its particle dies. */
  ambient?: boolean;
  /** Play the full dissolve: every pixel lifts and scatters. */
  dissolve?: boolean;
  /** Play the assemble once, when this first turns true: the pixels
   *  fly in staggered and settle into the skull, the dissolve in
   *  reverse. Ambient (if on) takes over once it has settled. */
  assemble?: boolean;
  /** The logo's slow disappear-and-reappear cycle, once any entrance
   *  assemble has settled: rest whole for a long stretch, dissolve
   *  away over about a second, a short empty beat, assemble back,
   *  rest again. */
  cycle?: boolean;
  /** Called once when the dissolve has fully played out. */
  onDissolved?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<Anim>(freshAnim());
  const doneRef = useRef(onDissolved);
  doneRef.current = onDissolved;
  const [cells, setCells] = useState<Cell[] | null>(null);

  useEffect(() => {
    let live = true;
    void sampleCells(grid).then((sampled) => {
      if (live) setCells(sampled);
    });
    return () => {
      live = false;
    };
  }, [grid]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cells) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const anim = animRef.current;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const drawCell = (c: Cell) => {
      ctx.fillStyle = c.col;
      ctx.fillRect(c.x, c.y, 1, 1);
    };

    // Reduced motion: the assemble never plays, the skull is whole.
    if (assemble && reduced) anim.assembled = true;

    // Reduced motion stills the cycle too: whole and static.
    const cycleRuns = cycle && !reduced;

    // Standing still, with nothing in flight, no assemble owed and
    // no cycle turning: one plain drawing.
    const assembleOwed =
      assemble && !anim.assembled && !anim.assembleParts && cells.length > 0;
    if (
      !ambient &&
      !dissolve &&
      !assembleOwed &&
      !cycleRuns &&
      anim.ambientParts.length === 0
    ) {
      ctx.clearRect(0, 0, grid, grid);
      for (const c of cells) drawCell(c);
      return;
    }

    // The dissolve cannot play (no art, or reduced motion): be done.
    if (dissolve && (cells.length === 0 || reduced)) {
      if (!anim.fired) {
        anim.fired = true;
        doneRef.current?.();
      }
      return;
    }

    let raf = 0;
    let stopped = false;

    // The two flights, shared by the one-shot dissolve and assemble
    // and by the cycle's out and in.
    const flightOut = (): Particle[] =>
      cells.map((c, i) => ({
        cell: i,
        x: c.x,
        y: c.y,
        vx: (Math.random() - 0.5) * 0.14,
        vy: -(0.25 + Math.random() * 0.5),
        col: c.col,
        delay: Math.random() * 350 + ((grid - 1 - c.y) / grid) * 250,
        life: 500,
      }));

    const flightIn = (): Particle[] =>
      cells.map((c, i) => {
        const ang = Math.random() * Math.PI * 2;
        const dist = 2 + Math.random() * 5;
        return {
          cell: i,
          x: c.x + Math.cos(ang) * dist,
          y: c.y + Math.sin(ang) * dist - 3,
          vx: 0,
          vy: 0,
          col: c.col,
          delay: Math.random() * 400 + (c.y / grid) * 100,
          life: 500,
        };
      });

    const frame = (now: number) => {
      if (stopped) return;

      // The dissolve begins: every cell becomes a particle, the lower
      // rows let go last, all of it over in about a second.
      if (dissolve && !anim.dissolveParts) {
        anim.dissolveStart = now;
        anim.dissolveParts = flightOut();
        anim.ambientParts = [];
        anim.away.clear();
      }

      // The assemble begins, once, when it is asked for: every cell
      // starts scattered a few pixels out, mostly above its home,
      // and flies back in staggered. About a second, start to settled.
      if (
        assemble &&
        !anim.assembled &&
        !anim.assembleParts &&
        !anim.dissolveParts
      ) {
        anim.assembleStart = now;
        anim.assembleParts = flightIn();
        anim.ambientParts = [];
        anim.away.clear();
      }

      // The cycle driver: once the entrance assemble has settled,
      // rest whole for a long stretch, then fly out; a beat of empty;
      // then fly back in and rest again. The flights' own draw
      // branches hand the phases over as they finish.
      if (cycleRuns && !anim.dissolveParts && !anim.assembleParts) {
        const entranceDone = !assemble || anim.assembled;
        if (entranceDone) {
          if (!anim.cycleStart) {
            anim.cycleStart = now;
            anim.cyclePhase = "rest";
          }
          const t = now - anim.cycleStart;
          if (anim.cyclePhase === "rest" && t >= 24000) {
            anim.dissolveStart = now;
            anim.dissolveParts = flightOut();
            anim.cyclePhase = "out";
            anim.cycleStart = now;
          } else if (anim.cyclePhase === "empty" && t >= 650) {
            anim.assembleStart = now;
            anim.assembleParts = flightIn();
            anim.cyclePhase = "in";
            anim.cycleStart = now;
          }
        }
      }

      // Ambient: a few pixels at a time let go, never many at once.
      // It waits while the skull is still coming back.
      if (
        ambient &&
        !anim.dissolveParts &&
        !anim.assembleParts &&
        now - anim.lastSpawn > 160 &&
        anim.ambientParts.length < 5
      ) {
        anim.lastSpawn = now;
        for (let s = 0; s < 2; s++) {
          const idx = Math.floor(Math.random() * cells.length);
          const c = cells[idx];
          if (!c || anim.away.has(idx)) continue;
          anim.away.add(idx);
          anim.ambientParts.push({
            cell: idx,
            x: c.x,
            y: c.y,
            vx: (Math.random() - 0.5) * 0.05,
            vy: -(0.06 + Math.random() * 0.12),
            col: c.col,
            delay: 0,
            life: 900,
          });
        }
      }

      ctx.clearRect(0, 0, grid, grid);

      if (anim.dissolveParts) {
        const t = now - anim.dissolveStart;
        let alive = false;
        for (const p of anim.dissolveParts) {
          const c = cells[p.cell];
          if (!c) continue;
          if (t < p.delay) {
            alive = true;
            drawCell(c);
            continue;
          }
          const e = t - p.delay;
          if (e >= p.life) continue;
          alive = true;
          p.x += p.vx;
          p.y += p.vy;
          p.vy -= 0.004;
          ctx.globalAlpha = Math.max(1 - e / p.life, 0);
          ctx.fillStyle = p.col;
          ctx.fillRect(p.x, p.y, 1, 1);
          ctx.globalAlpha = 1;
        }
        if (!alive) {
          if (anim.cyclePhase === "out") {
            // The cycle's way out is spent: the empty beat follows,
            // and the loop keeps turning instead of ending here.
            anim.dissolveParts = null;
            anim.cyclePhase = "empty";
            anim.cycleStart = now;
          } else {
            if (!anim.fired) {
              anim.fired = true;
              doneRef.current?.();
            }
            return;
          }
        }
      } else if (anim.assembleParts) {
        // Each pixel eases from where it scattered to its home and
        // fades in as it lands. A pixel whose turn has not come is
        // not back yet: it is simply absent.
        const t = now - anim.assembleStart;
        let settled = true;
        for (const p of anim.assembleParts) {
          const c = cells[p.cell];
          if (!c) continue;
          const e = t - p.delay;
          if (e < 0) {
            settled = false;
            continue;
          }
          const pr = Math.min(e / p.life, 1);
          if (pr < 1) settled = false;
          const ease = 1 - Math.pow(1 - pr, 3);
          ctx.globalAlpha = ease;
          ctx.fillStyle = p.col;
          ctx.fillRect(p.x + (c.x - p.x) * ease, p.y + (c.y - p.y) * ease, 1, 1);
          ctx.globalAlpha = 1;
        }
        if (settled) {
          anim.assembleParts = null;
          anim.assembled = true;
          if (anim.cyclePhase === "in") {
            // The cycle's way back is done: rest whole again.
            anim.cyclePhase = "rest";
            anim.cycleStart = now;
          }
        }
      } else if (cycleRuns && anim.cyclePhase === "empty") {
        // The empty beat: the canvas stays cleared, the logo is gone
        // for a moment. Nothing to draw.
      } else {
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          if (c && !anim.away.has(i)) drawCell(c);
        }
        anim.ambientParts = anim.ambientParts.filter((p) => {
          p.life -= 16;
          if (p.life <= 0) {
            anim.away.delete(p.cell);
            return false;
          }
          p.x += p.vx;
          p.y += p.vy;
          ctx.globalAlpha = Math.min((p.life / 900) * 0.9, 1);
          ctx.fillStyle = p.col;
          ctx.fillRect(p.x, p.y, 1, 1);
          ctx.globalAlpha = 1;
          return true;
        });
      }

      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [cells, grid, ambient, dissolve, assemble, cycle]);

  return (
    <canvas
      ref={canvasRef}
      width={grid}
      height={grid}
      aria-hidden
      className={className}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
