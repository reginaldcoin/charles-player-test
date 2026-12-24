/** Bundled asset URLs come back relative ("./assets/..."), which the
 *  browser resolves against the current route. On a share route like
 *  /s/<slug> that points at /s/assets/... and 404s, so anchor every
 *  bundled asset to the site root before handing it to an <img>. */
export function rootAssetUrl(url: string): string {
  return new URL(url, `${window.location.origin}/`).href;
}
