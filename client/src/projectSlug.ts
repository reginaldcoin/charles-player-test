// ===========================================================================
// PROJECT ADDRESSES — every catalog project owns one stable, shareable
// URL: /p/<project-slug>. The map is derived from the catalog alone, in
// catalog order (first appearance of each project), so the client and
// the standalone server (which renders per-project share metadata)
// build the identical map from the identical source — the same law
// songSlug.ts keeps for /s/<slug>. Collisions — two projects whose
// names slugify to the same string — take a deterministic -2, -3, …
// suffix in catalog order. A project's address never depends on
// anything outside the catalog, so a shared link keeps naming the
// same project for as long as the catalog entry stands.
// ===========================================================================

import { CATALOG, PROJECT_ALIASES } from "./catalog";

function slugifyPart(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface ProjectEntry {
  /** The catalog project name, verbatim. */
  project: string;
  /** Its stable address slug: /p/<slug>. */
  slug: string;
  /** Its catalog track indices, in catalog order. */
  indices: number[];
}

const ENTRIES: ProjectEntry[] = [];
const BY_SLUG = new Map<string, ProjectEntry>();
const BY_PROJECT = new Map<string, ProjectEntry>();

{
  const used = new Set<string>();
  CATALOG.forEach((t, i) => {
    let entry = BY_PROJECT.get(t.project);
    if (!entry) {
      const base = slugifyPart(t.project) || "project";
      let slug = base;
      let n = 1;
      while (used.has(slug)) {
        n += 1;
        slug = `${base}-${n}`;
      }
      used.add(slug);
      entry = { project: t.project, slug, indices: [] };
      ENTRIES.push(entry);
      BY_SLUG.set(slug, entry);
      BY_PROJECT.set(t.project, entry);
    }
    entry.indices.push(i);
  });
}

/** Every catalog project, in catalog order. */
export function allProjects(): readonly ProjectEntry[] {
  return ENTRIES;
}

/** The entry a catalog project name owns, or undefined. */
export function projectEntry(project: string): ProjectEntry | undefined {
  return BY_PROJECT.get(project);
}

/** The shareable path for one catalog project, e.g. /p/a-shot-in-the-dark. */
export function projectPath(project: string): string {
  const entry = BY_PROJECT.get(project);
  return entry ? `/p/${entry.slug}` : "/p/";
}

/** The project a slug names, or undefined when no project owns it.
 *  A slug minted under a reconciled duplicate folder still lands on
 *  the kept copy, the same alias law song links keep. */
export function projectFromSlug(slug: string): ProjectEntry | undefined {
  const direct = BY_SLUG.get(slug);
  if (direct) return direct;
  for (const [dupe, keeper] of Object.entries(PROJECT_ALIASES)) {
    if (slugifyPart(dupe) === slug) return BY_PROJECT.get(keeper);
  }
  return undefined;
}

const PROJECT_PATH_RE = /^\/p\/([^/]+)\/?$/;

/** True when a pathname is a project address (whether or not the slug resolves). */
export function isProjectPath(pathname: string): boolean {
  return PROJECT_PATH_RE.test(pathname);
}

/** The project a pathname names, or undefined. */
export function projectFromPath(pathname: string): ProjectEntry | undefined {
  const slug = PROJECT_PATH_RE.exec(pathname)?.[1];
  return slug ? projectFromSlug(slug) : undefined;
}

/** The raw slug in a project pathname, or null when the path is not one. */
export function projectSlugFromPath(pathname: string): string | null {
  return PROJECT_PATH_RE.exec(pathname)?.[1] ?? null;
}
