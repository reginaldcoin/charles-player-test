// Project-page share metadata for the standalone host.
//
// A project's address (/p/<slug>) is an SPA route: the client renders
// the page itself. But a shared link is first read by software that
// never runs the client — chat apps, social crawlers — and all of
// those see only the served HTML. So for /p/ paths this handler
// answers with the app's own index.html carrying the project's
// identity in its title and Open Graph tags. The slug→project lookup
// comes from the shared client/src/projectSlug module, the same map
// the client renders from, so the metadata and the page can never
// name different projects.
//
// An unknown slug still gets the app shell (the client renders its
// own "not here" project view) but with a 404 status and the generic
// title: a dead address should not dress itself as a project.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { projectArtUrl } from "../client/src/projectArt";
import {
  isProjectPath,
  projectFromSlug,
  projectSlugFromPath,
} from "../client/src/projectSlug";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createProjectPageHandler(clientDist: string) {
  let shell: string | null = null;
  const loadShell = (): string | null => {
    if (shell !== null) return shell;
    const indexPath = join(clientDist, "index.html");
    if (!existsSync(indexPath)) return null;
    shell = readFileSync(indexPath, "utf8");
    return shell;
  };

  return (url: URL): Response | null => {
    if (!isProjectPath(url.pathname)) return null;
    const html = loadShell();
    if (html === null) return null;
    // The shell names its assets relatively (./assets/...) because it is
    // built to be served from the root. Under /p/<slug> a browser
    // resolves those against /p/ and 404s, leaving a dead page, so the
    // served copy points at the root-absolute asset paths instead.
    const shellHtml = html.replace(
      /(src|href)="\.\/assets\//g,
      '$1="/assets/',
    );
    const slug = projectSlugFromPath(url.pathname);
    const entry = slug ? projectFromSlug(slug) : undefined;
    const headers = { "content-type": "text/html; charset=utf-8" };
    if (!entry) {
      return new Response(shellHtml, { status: 404, headers });
    }
    const count = entry.indices.length;
    const title = `${entry.project} — Charles Hamilton`;
    const description = `${entry.project} by Charles Hamilton. ${count} ${count === 1 ? "track" : "tracks"} on the Charles Hamilton Player.`;
    const art = projectArtUrl(entry.project);
    const meta = [
      `<meta name="description" content="${escapeHtml(description)}" />`,
      `<meta property="og:type" content="music.album" />`,
      `<meta property="og:site_name" content="Charles Hamilton Player" />`,
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:url" content="${escapeHtml(url.href)}" />`,
      ...(art
        ? [`<meta property="og:image" content="${escapeHtml(art)}" />`]
        : []),
      `<meta name="twitter:card" content="${art ? "summary_large_image" : "summary"}" />`,
      `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
      ...(art
        ? [`<meta name="twitter:image" content="${escapeHtml(art)}" />`]
        : []),
    ].join("\n    ");
    const page = shellHtml
      .replace(
        /<title>[^<]*<\/title>/,
        `<title>${escapeHtml(title)}</title>`,
      )
      .replace("</head>", `    ${meta}\n  </head>`);
    return new Response(page, { status: 200, headers });
  };
}
