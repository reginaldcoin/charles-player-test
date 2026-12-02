import { useEffect, useRef, useState } from "react";
import bowskullUrl from "./assets/bowskull.png";

/** PixelSkull: the house mark as a field of sampled pixels, one system
 *  for every screen the bowskull appears on. Sampled from the shipped
 *  bowskull art itself, pink bow and all. Standing still it is just the
 *  skull. Ambient, it quietly sheds a pixel now and then and takes it
 *  back. Dissolving, every pixel lifts, scatters upward and fades:
 *  the start screen's way out. */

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
    img.src = bowskullUrl;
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
};

const freshAnim = (): Anim => ({
  ambientParts: [],
  away: new Set(),
  lastSpawn: 0,
  dissolveParts: null,
  dissolveStart: 0,
  fired: false,
});

export function PixelSkull({
  className,
  grid = 100,
  ambient = false,
  dissolve = false,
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

    // Standing still, with nothing in flight: one plain drawing.
    if (!ambient && !dissolve && anim.ambientParts.length === 0) {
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

    const frame = (now: number) => {
      if (stopped) return;

      // The dissolve begins: every cell becomes a particle, the lower
      // rows let go last, all of it over in about a second.
      if (dissolve && !anim.dissolveParts) {
        anim.dissolveStart = now;
        anim.dissolveParts = cells.map((c, i) => ({
          cell: i,
          x: c.x,
          y: c.y,
          vx: (Math.random() - 0.5) * 0.14,
          vy: -(0.25 + Math.random() * 0.5),
          col: c.col,
          delay: Math.random() * 350 + ((grid - 1 - c.y) / grid) * 250,
          life: 500,
        }));
        anim.ambientParts = [];
        anim.away.clear();
      }

      // Ambient: a few pixels at a time let go, never many at once.
      if (
        ambient &&
        !anim.dissolveParts &&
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
          if (!anim.fired) {
            anim.fired = true;
            doneRef.current?.();
          }
          return;
        }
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
  }, [cells, grid, ambient, dissolve]);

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
