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

/** Catalog indices for the cHam playlist, project order preserved. */
export function chamIndices(): number[] {
  const out: number[] = [];
  for (const project of CHAM_PROJECTS) {
    CATALOG.forEach((t, i) => {
      if (t.project === project) out.push(i);
    });
  }
  return out;
}
