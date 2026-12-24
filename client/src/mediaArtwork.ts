// The logo as Media Session artwork: the shipped bowskull art, pink bow
// and all, on a clean white square at the sizes the lock screen and
// notification shade ask for. Without this the phone falls back to
// whatever page imagery it can scrape, and the player wears a stranger's
// face. The sized PNGs are generated from assets/bowskull.png and
// committed alongside it.
import logo96 from "./assets/bowskull-96.png";
import logo128 from "./assets/bowskull-128.png";
import logo192 from "./assets/bowskull-192.png";
import logo256 from "./assets/bowskull-256.png";
import logo384 from "./assets/bowskull-384.png";
import logo512 from "./assets/bowskull-512.png";
import { rootAssetUrl } from "./assetUrl";

export const LOGO_ARTWORK: MediaImage[] = [
  { src: rootAssetUrl(logo96), sizes: "96x96", type: "image/png" },
  { src: rootAssetUrl(logo128), sizes: "128x128", type: "image/png" },
  { src: rootAssetUrl(logo192), sizes: "192x192", type: "image/png" },
  { src: rootAssetUrl(logo256), sizes: "256x256", type: "image/png" },
  { src: rootAssetUrl(logo384), sizes: "384x384", type: "image/png" },
  { src: rootAssetUrl(logo512), sizes: "512x512", type: "image/png" },
];

import { projectArtUrl } from "./projectArt";

/** The lock screen face for a track: its project's cover art from the
 *  archive where the archive has one, the logo where it doesn't. */
export function artworkFor(project: string): MediaImage[] {
  const url = projectArtUrl(project);
  if (!url) return LOGO_ARTWORK;
  return [{ src: url, sizes: "800x800", type: "image/jpeg" }];
}
