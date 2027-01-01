// Charles Hamilton YouTube live watcher.
//
// One shared check for every listener: the player polls GET /live-status
// once a minute, and this handler only asks YouTube when the cached answer
// is older than CHECK_EVERY_MS. No listeners, no requests: there is no
// timer here, a status request is what triggers a check. Kill switch:
// ZONE_LIVE_POPUP=off in the environment.
//
// The source is the channel's own /live address, which answers with the
// watch page of the current (or scheduled) stream, or the plain channel
// page when neither exists. Live means the main player's videoDetails say
// isLive and not isUpcoming; a scheduled stream must never trigger the
// popup. Any failure answers offline (or the last live answer while it is
// still fresh), never a guessed live.

// Several spellings of the same /live address: the production host's
// requests to the first one came back without player data during the
// 2026-12-31 NYE stream (endpoint read offline while Charles was live),
// so a check walks the list until one answers with a live stream.
const LIVE_URLS = [
  "https://www.youtube.com/@TheTalentedMrHamilton/live",
  "https://www.youtube.com/channel/UCVbKtDGSlrq6ro0WfmX2aZA/live",
  "https://m.youtube.com/c/thetalentedmrhamilton/live",
  "https://www.youtube.com/c/thetalentedmrhamilton/live",
];
const CHECK_EVERY_MS = 3 * 60 * 1000;
const STALE_LIVE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

export interface LiveStatus {
  live: boolean;
  videoId: string | null;
  title: string | null;
  checkedAt: number;
}

const OFFLINE = (checkedAt: number): LiveStatus => ({
  live: false,
  videoId: null,
  title: null,
  checkedAt,
});

/** Extract the balanced {...} JSON object starting at `start` (a '{'). */
function extractObject(html: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Parse a channel /live page into a live status. Pure, so the fixtures in
 * the test script exercise exactly what production runs.
 */
export function parseLivePage(html: string, checkedAt: number): LiveStatus {
  // Primary: the main player's videoDetails. This is the stream the /live
  // address resolved to, not a recommended video further down the page.
  const marker = '"videoDetails":{';
  const at = html.indexOf(marker);
  if (at >= 0) {
    const raw = extractObject(html, at + marker.length - 1);
    if (raw) {
      try {
        const d = JSON.parse(raw) as {
          videoId?: unknown;
          title?: unknown;
          isLive?: unknown;
          isUpcoming?: unknown;
        };
        const videoId =
          typeof d.videoId === "string" && /^[\w-]{11}$/.test(d.videoId)
            ? d.videoId
            : null;
        if (d.isLive === true && d.isUpcoming !== true && videoId) {
          // Belt and braces: when the page carries broadcast details, a
          // scheduled stream reads isLiveNow:false there.
          if (/"isLiveNow":false/.test(html)) return OFFLINE(checkedAt);
          return {
            live: true,
            videoId,
            title: typeof d.title === "string" ? d.title : null,
            checkedAt,
          };
        }
        // videoDetails present but not live (upcoming, ended, or a plain
        // video): that is a definite answer, not a parse failure.
        return OFFLINE(checkedAt);
      } catch {
        // fall through to the fallback
      }
    }
  }

  // Fallback for bot-checked pages, where the player response is withheld
  // but the page still describes the broadcast: isLiveNow:true plus the
  // canonical watch id. Upcoming and ended both read isLiveNow:false, and
  // a plain channel page carries neither, so this cannot false-fire on a
  // scheduled stream.
  if (/"isLiveNow":true/.test(html)) {
    const canonical = html.match(
      /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/,
    );
    if (canonical) {
      const og = html.match(/<meta property="og:title" content="([^"]*)"/);
      return {
        live: true,
        videoId: canonical[1] ?? null,
        title: og?.[1] ? decodeEntities(og[1]) : null,
        checkedAt,
      };
    }
  }

  return OFFLINE(checkedAt);
}

let cached: LiveStatus | null = null;
let lastSuccessAt = 0;
let inFlight: Promise<LiveStatus> | null = null;

async function fetchLivePage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.9",
      cookie: "SOCS=CAI; CONSENT=YES+cb",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`youtube ${res.status}`);
  return res.text();
}

const CHANNEL_ID = "UCVbKtDGSlrq6ro0WfmX2aZA";

/**
 * Second route when the /live pages come back bot-checked: the channel
 * RSS feed names the newest video (a live stream heads it while it runs),
 * and the player API says whether that video is live right now. A plain
 * upload reads isLive absent, a scheduled stream isUpcoming, so neither
 * can false-fire.
 */
async function checkViaFeed(now: number): Promise<LiveStatus | null> {
  const feed = await fetchLivePage(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`,
  );
  const entry = feed.match(
    /<entry>[\s\S]*?<yt:videoId>([\w-]{11})<\/yt:videoId>[\s\S]*?<title>([^<]*)<\/title>/,
  );
  if (!entry) return null;
  const [, videoId, rawTitle] = entry;
  const res = await fetch(
    "https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        context: {
          client: { clientName: "WEB", clientVersion: "2.20240101.00.00" },
        },
        videoId,
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    videoDetails?: { isLive?: unknown; isUpcoming?: unknown; title?: unknown };
  };
  const d = data.videoDetails;
  if (d?.isLive === true && d.isUpcoming !== true) {
    return {
      live: true,
      videoId: videoId ?? null,
      title:
        typeof d.title === "string"
          ? d.title
          : rawTitle
            ? decodeEntities(rawTitle)
            : null,
      checkedAt: now,
    };
  }
  return OFFLINE(now);
}

async function checkYouTube(): Promise<LiveStatus> {
  const now = Date.now();
  try {
    let status = OFFLINE(now);
    let answered = false;
    // First route: a Cloudflare Worker on Doucet's account runs the same
    // check from Cloudflare's network. The production host's own requests
    // to YouTube came back bot-checked during the 2026-12-31 NYE stream
    // while the Worker read live correctly, so it leads and the direct
    // routes below are the fallback.
    try {
      const res = await fetch("https://zonezone.zone/zone00-live", {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const w = (await res.json()) as Partial<LiveStatus>;
        answered = true;
        status =
          w.live === true &&
          typeof w.videoId === "string" &&
          /^[\w-]{11}$/.test(w.videoId)
            ? {
                live: true,
                videoId: w.videoId,
                title: typeof w.title === "string" ? w.title : null,
                checkedAt: now,
              }
            : OFFLINE(now);
        if (status.live) {
          cached = status;
          lastSuccessAt = now;
          return status;
        }
      }
    } catch {
      // fall through to the direct routes
    }
    for (const url of LIVE_URLS) {
      try {
        const html = await fetchLivePage(url);
        answered = true;
        status = parseLivePage(html, now);
        if (status.live) break;
      } catch {
        // try the next spelling
      }
    }
    if (!status.live) {
      try {
        const viaFeed = await checkViaFeed(now);
        if (viaFeed) {
          answered = true;
          status = viaFeed;
        }
      } catch {
        // keep the page answer
      }
    }
    if (!answered) throw new Error("youtube unreachable");
    cached = status;
    lastSuccessAt = now;
    return status;
  } catch {
    // A failed check never invents a live. Keep serving the last live
    // answer while it is fresh so one bad fetch does not blink the popup
    // shut mid-stream; after that, offline.
    if (cached?.live && now - lastSuccessAt < STALE_LIVE_MS) return cached;
    const status = OFFLINE(now);
    cached = status;
    return status;
  }
}

export async function handleLiveStatus(): Promise<Response> {
  if (process.env.ZONE_LIVE_POPUP === "off") {
    return Response.json(OFFLINE(Date.now()), {
      headers: { "cache-control": "no-store" },
    });
  }
  const now = Date.now();
  if (!cached || now - cached.checkedAt >= CHECK_EVERY_MS) {
    inFlight ??= checkYouTube().finally(() => {
      inFlight = null;
    });
    await inFlight;
  }
  return Response.json(cached ?? OFFLINE(now), {
    headers: { "cache-control": "no-store" },
  });
}
