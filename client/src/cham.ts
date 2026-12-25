// cHam — Charles Hamilton's Harlem nickname, Christmas drop
// Dec 25, 2026, 9am EST. The launch playlist is every complete-song
// project in the cHam Drive folder, in this order. Instrumental and
// "items" folders are deliberately excluded (Dilla arc parked).
// The button arms itself: it only plays once these projects are in
// the catalog, so shipping the catalog ingest is the launch.
import { CATALOG } from "./catalog";

export const CHAM_PROJECTS = [
  "cHam is iLL vol. 1",
  "cHam is iLL vol. 2",
  "cHam is iLL vol. 3",
  "A Royal Crashout: The Mixtape",
  "Angel",
  "Awkward: The Muse I See",
  "Awkward: Sinful Sillyness",
  "Psy Cool",
  "Speaking of Witch.._",
  "The Reign of Dr. Robotnik",
  "The Voodoo Vibe Lounge 3: #CDiddy Edition",
  "cHam.fm",
] as const;

/** Drop moment: Dec 25, 2026, 9am EST (14:00 UTC). The button stays
 * dead until then even if the catalog ships early. */
export const CHAM_DROP_MS = Date.UTC(2026, 11, 25, 14, 0, 0);

/** Catalog indices for the cHam playlist, project order preserved.
 * Empty before the drop moment: time gate, not just catalog presence. */
export function chamIndices(): number[] {
  if (Date.now() < CHAM_DROP_MS) return [];
  const out: number[] = [];
  for (const project of CHAM_PROJECTS) {
    CATALOG.forEach((t, i) => {
      if (t.project === project) out.push(i);
    });
  }
  return out;
}

const CHAM_SET = new Set<string>(CHAM_PROJECTS);
/** True once the drop moment passes. */
export function chamLive(): boolean { return Date.now() >= CHAM_DROP_MS; }
/** cHam tracks stay out of shuffle, search, and folders until 9am. */
export function isChamProject(project: string): boolean { return CHAM_SET.has(project); }
