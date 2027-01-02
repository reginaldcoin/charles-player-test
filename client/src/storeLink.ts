// ===========================================================================
// MEGASTORE LINK — the one place le'Roy's hard-copy store gets wired in.
//
// When the megastore URL exists, set MEGASTORE_URL_TEMPLATE below and
// every project page grows its buy button at once; nothing else
// changes. Use "{slug}" where the project's slug belongs, e.g.
// "https://store.example.com/products/{slug}" — a template with no
// "{slug}" links every project to that one address. Empty (the
// default, until the store exists) hides the button entirely: a
// project page never links to a store that is not there.
// ===========================================================================

export const MEGASTORE_URL_TEMPLATE = "";

/** The hard-copy store address for one project slug, or null while
 *  the megastore is not wired in yet. */
export function storeUrlForProject(slug: string): string | null {
  const template = MEGASTORE_URL_TEMPLATE.trim();
  if (!template) return null;
  return template.includes("{slug}")
    ? template.replaceAll("{slug}", slug)
    : template;
}
