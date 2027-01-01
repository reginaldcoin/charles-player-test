const CHANNEL_ID = "UCVbKtDGSlrq6ro0WfmX2aZA";
const HEADERS = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "accept-language": "en-US,en;q=0.9",
  cookie: "SOCS=CAI; CONSENT=YES+cb",
};
async function check() {
  const now = Date.now();
  try {
    const res = await fetch("https://www.youtube.com/@TheTalentedMrHamilton/live", { headers: HEADERS, redirect: "follow" });
    const html = await res.text();
    if (/"isLiveNow":true/.test(html) || /"isLive":true/.test(html)) {
      const canonical = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
      const og = html.match(/<meta property="og:title" content="([^"]*)"/);
      if (canonical && !/"isUpcoming":true/.test(html)) {
        return { live: true, videoId: canonical[1], title: og ? og[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&") : null, checkedAt: now };
      }
    }
  } catch (e) {}
  try {
    const feed = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`, { headers: HEADERS })).text();
    const entry = feed.match(/<entry>[\s\S]*?<yt:videoId>([\w-]{11})<\/yt:videoId>[\s\S]*?<title>([^<]*)<\/title>/);
    if (entry) {
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: "2.20240101.00.00" } }, videoId: entry[1] }),
      });
      const data = await res.json();
      const d = data.videoDetails;
      if (d && d.isLive === true && d.isUpcoming !== true) {
        return { live: true, videoId: entry[1], title: d.title || entry[2], checkedAt: now };
      }
    }
  } catch (e) {}
  return { live: false, videoId: null, title: null, checkedAt: now };
}
export default {
  async fetch(request) {
    let status = await check();
    for (let i = 0; i < 2 && !status.live; i++) status = await check();
    return Response.json(status, { headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
  },
};
