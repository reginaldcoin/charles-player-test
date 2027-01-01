// THE LISTENERS — server actions for the Charles Hamilton Player.
//
// Integration surface (per listeners-board-wiring-spec-2026-11-07.md):
//   claimName / logPlay / getBoard / getMyRoad / getTrackBoard / deletePlay
//   plus toggleFavorite (hearts; personal only, never scored)
// plus signOut for session hygiene.
//
// Identity: tripcode-style. A name is claimed WITH a password; the server
// stores only a slow-KDF verification hash (Argon2id via Bun.password
// where the runtime offers it, scrypt otherwise — never a fast hash).
// The public !code beside a name is a RANDOM string assigned at claim
// time. First-seen binding: a claimed name rejects any mismatched
// credential. NO PASSWORD RESET EXISTS, by design. Session tokens are
// random; only their SHA-256 hash is stored; signing in rotates them.
//
// Score (owner's pick, 2026-11-08 — the research formula):
//   1 pt per score-eligible minute + 10 per finish (>=90% or natural end)
//   + 25 first-listen-of-a-track-this-week + 50 at 60 min in one session
//   + 150 per 3 finishes in a row + 300 per catalog-depth threshold
//   (25/50/75/100%). No multiplier. Score-eligible time is capped at
//   8 hours per listener per day; past the cap plays still log and count
//   toward track completion stats but earn no score.
//
// Anti-cheat is plausibility, not identity: listened > duration is
// rejected, and claiming is bounded per reporting window — a play may
// run ahead of the wall clock since the listener's previous play ended
// by at most a bounded allowance (300s, refilling 1:1 with real time);
// overlap past that is clamped, and a claim with nothing creditable is
// rejected. Every accepted play credits its listened minutes to the
// listener's totals and earns minute points on its eligible seconds,
// repeat listens included.

import { createHash, timingSafeEqual } from "node:crypto";
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { Privileged } from "@space/privileged";
import { and, asc, desc, eq, gt, gte, inArray, lt, sql } from "drizzle-orm";
import * as schema from "./schema";
import { computeReigns } from "./reigns";
import {
  computeCrossings,
  crossingHeadline,
  crossingGroupHeadline,
} from "./crossings";

type Db = ReturnType<Ctx["db"]>;

const DAY_CAP_SEC = 8 * 60 * 60; // 28,800 score-eligible seconds per day
// Reporting-window allowance for the plausibility clamp: a listener may
// claim up to this many seconds of listening beyond the wall-clock time
// elapsed since their previous play ended. It refills 1:1 with real
// time, so honest plays reported a little early (or batched by the
// client) credit in full, while a sustained burst of instant full-track
// claims exhausts it and gets clamped.
const WINDOW_CREDIT_MAX_SEC = 300;
const SESSION_BONUS_SEC = 60 * 60;
const STREAK_DAY_MIN_SEC = 10 * 60; // a streak day needs >=10 credited minutes
const MAX_FREEZES = 2;
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
// The back room is the operators' room. Codes are public identity —
// they print beside every name on the board — so the key is not the
// code itself but whose session asks: only these two listeners' own
// sessions open the track board; every other caller gets a closed door.
const OPERATOR_CODES = ["ld.LS3qH5c", "4ACX6Obxg/"];

// #cHam points board: opened Dec 25, 2026 9am EST. The one-week close
// (Jan 1, 2027 9am EST) was lifted by Doucet on Jan 1: the board stays
// up until the next major release, so the end below is a far placeholder
// to move when that release lands. Ranked by points gained on plays of the 125
// tracks across these 12 projects (the stored per-play points, bonuses
// included). Distinct finished tracks / completion percent ride along
// as secondary context, and first to 100% is still crowned. Derived
// from the plays ledger on every read, like reigns — nothing extra stored.
const CHAM_PROJECTS = [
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
];
const CHAM_TOTAL = 125;
const CHAM_START_MS = Date.UTC(2026, 11, 25, 14, 0, 0); // 9am EST
const CHAM_END_MS = Date.UTC(2027, 11, 31, 14, 0, 0); // placeholder: until next major release

// Site headlines dedupe on their words: several ships in a row can
// carry the same Headline trailer, and the History feed should say
// it once. Normalizing whitespace and case means a re-ship that only
// re-spaces the line still counts as the same headline.
function normalizeHeadline(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

async function findSiteUpdateByHeadline(
  db: Db,
  text: string,
): Promise<{ id: number } | null> {
  const wanted = normalizeHeadline(text);
  const rows = await db
    .select({ id: schema.siteUpdates.id, text: schema.siteUpdates.text })
    .from(schema.siteUpdates)
    .orderBy(desc(schema.siteUpdates.id));
  return rows.find((r) => normalizeHeadline(r.text) === wanted) ?? null;
}

// ---------------------------------------------------------------------------
// Password hashing — slow KDF only, executed host-side via the privileged
// contract (Argon2id; see server/src/privileged.ts). Action code never
// touches a password hash function itself.
// ---------------------------------------------------------------------------

async function hashPassword(
  ctx: Ctx,
  password: string,
): Promise<{ hash: string; algo: string }> {
  return ctx.executePrivileged(Privileged.hashPassword, { password });
}

async function verifyPassword(
  ctx: Ctx,
  password: string,
  stored: string,
  algo: string,
): Promise<boolean> {
  const res = await ctx.executePrivileged(Privileged.verifyPassword, {
    password,
    stored,
    algo,
  });
  return res.ok;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const CODE_ALPHABET =
  "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function randomBytesBase64Url(count: number): string {
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomCode(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isoWeekKey(d: Date): string {
  const date = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  const dayNum = (date.getUTCDay() + 6) % 7; // Mon=0
  date.setUTCDate(date.getUTCDate() - dayNum + 3); // Thursday of this week
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - fDayNum + 3);
  const week =
    1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 864e5));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Round to hundredths — fractional points are kept clean of FP dust. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function dayMs(key: string): number {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function keyFromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Forgiving streaks: a day qualifies at >=10 credited minutes. Walking a
 * run, a missed day consumes one of at most 2 automatic freezes and the
 * run continues; the run never hard-resets history — longest is forever.
 */
function computeStreaks(
  qualified: Set<string>,
  todayKey: string,
): { current: number; longest: number; freezesUsed: number } {
  if (qualified.size === 0) return { current: 0, longest: 0, freezesUsed: 0 };
  const sorted = [...qualified].sort();
  const earliest = sorted[0] ?? todayKey;

  // Longest run, chronological.
  let longest = 0;
  {
    let run = 0;
    let freezes = 0;
    let prev = "";
    for (const key of sorted) {
      if (prev === "") {
        run = 1;
      } else {
        const gapDays = Math.round((dayMs(key) - dayMs(prev)) / 864e5) - 1;
        if (gapDays === 0) {
          run += 1;
        } else if (gapDays <= MAX_FREEZES - freezes) {
          run += gapDays + 1;
          freezes += gapDays;
        } else {
          run = 1;
          freezes = 0;
        }
      }
      prev = key;
      if (run > longest) longest = run;
    }
  }

  // Current run, walking back from today (or yesterday if today hasn't
  // qualified yet — the day isn't over, the streak is still alive).
  let current = 0;
  let freezesUsed = 0;
  {
    let cursor = qualified.has(todayKey)
      ? todayKey
      : keyFromMs(dayMs(todayKey) - 864e5);
    let freezes = 0;
    while (dayMs(cursor) >= dayMs(earliest)) {
      if (qualified.has(cursor)) {
        current += 1;
      } else if (freezes < MAX_FREEZES && current > 0) {
        freezes += 1;
        current += 1; // freeze day holds the streak
      } else {
        break;
      }
      cursor = keyFromMs(dayMs(cursor) - 864e5);
    }
    freezesUsed = freezes;
  }
  return { current, longest, freezesUsed };
}

function wilsonLower(finishes: number, starts: number): number {
  if (starts <= 0) return 0;
  const z = 1.96;
  const p = finishes / starts;
  const n = starts;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return Math.max(0, (centre - margin) / denom);
}

function lengthBand(durationSec: number): string {
  if (durationSec < 180) return "UNDER 3:00";
  if (durationSec <= 300) return "3:00–5:00";
  return "OVER 5:00";
}

// ---------------------------------------------------------------------------
// Session + state plumbing
// ---------------------------------------------------------------------------

async function resolveListener(db: Db, token: string) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const rows = await db
    .select({
      listenerId: schema.sessions.listenerId,
      expiresAt: schema.sessions.expiresAt,
    })
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .limit(1);
  const session = rows[0];
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  const found = await db
    .select()
    .from(schema.listeners)
    .where(eq(schema.listeners.id, session.listenerId))
    .limit(1);
  return found[0] ?? null;
}

async function issueSession(db: Db, listenerId: number): Promise<string> {
  // Rotate: every previous token for this listener dies.
  await db
    .delete(schema.sessions)
    .where(eq(schema.sessions.listenerId, listenerId));
  const token = randomBytesBase64Url(32);
  await db.insert(schema.sessions).values({
    listenerId,
    tokenHash: await sha256Hex(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token;
}

type ListenerState = typeof schema.listenerState.$inferSelect;

async function ensureState(db: Db, listenerId: number): Promise<ListenerState> {
  const rows = await db
    .select()
    .from(schema.listenerState)
    .where(eq(schema.listenerState.listenerId, listenerId))
    .limit(1);
  if (rows[0]) return rows[0];
  await db.insert(schema.listenerState).values({ listenerId });
  const created = await db
    .select()
    .from(schema.listenerState)
    .where(eq(schema.listenerState.listenerId, listenerId))
    .limit(1);
  const row = created[0];
  if (!row) throw new Error("listener_state insert failed");
  return row;
}

async function listenerAggregates(db: Db, listenerId: number) {
  const rows = await db
    .select({
      creditedSec: sql<number>`coalesce(sum(${schema.plays.creditedSec}), 0)`,
      finishes: sql<number>`coalesce(sum(case when ${schema.plays.finished} = 1 then 1 else 0 end), 0)`,
      depth: sql<number>`count(distinct case when ${schema.plays.finished} = 1 then ${schema.plays.trackTitle} || char(31) || ${schema.plays.project} end)`,
      plays: sql<number>`count(*)`,
    })
    .from(schema.plays)
    .where(eq(schema.plays.listenerId, listenerId));
  const row = rows[0];
  return {
    creditedSec: row?.creditedSec ?? 0,
    finishes: row?.finishes ?? 0,
    depth: row?.depth ?? 0,
    plays: row?.plays ?? 0,
  };
}

/** Every listener's reign record, replayed from the plays table exactly
    as getBoard replays it. Champ flair derives from this map — a listener
    is a champ when reigns ≥ 1 — so it is never stored and never granted. */
async function reignsById(db: Db) {
  const all = await db.select().from(schema.listeners);
  const reignPlays = await db
    .select({
      listenerId: schema.plays.listenerId,
      points: schema.plays.points,
      finished: schema.plays.finished,
      playedAt: schema.plays.playedAt,
      id: schema.plays.id,
    })
    .from(schema.plays)
    .orderBy(asc(schema.plays.playedAt), asc(schema.plays.id));
  return computeReigns(
    reignPlays.map((p) => ({
      listenerId: p.listenerId,
      points: p.points,
      finished: p.finished,
      playedAtMs: p.playedAt.getTime(),
    })),
    new Map(all.map((l) => [l.id, l.createdAt.getTime()])),
    Date.now(),
  );
}

/** Listeners who have logged one continuous session of 60+ minutes —
    the same event the session bonus keys on. The bonus firing itself is
    only kept for the live session, so the historical record is derived
    from plays: group by the client session id and sum eligible seconds
    (the exact accumulation the bonus uses) against the same threshold. */
async function hourglassIdSet(db: Db) {
  const rows = await db
    .select({ listenerId: schema.plays.listenerId })
    .from(schema.plays)
    .groupBy(schema.plays.listenerId, schema.plays.sessionId)
    .having(sql`sum(${schema.plays.eligibleSec}) >= ${SESSION_BONUS_SEC}`);
  return new Set(rows.map((r) => r.listenerId));
}

// ---------------------------------------------------------------------------
// Shared response shapes
// ---------------------------------------------------------------------------

const listenerPublic = z.object({
  id: z.number(),
  name: z.string(),
  code: z.string(),
  bugHunter: z.boolean(),
  builder: z.boolean(),
  champ: z.boolean(),
  hourglass: z.boolean(),
  guest: z.boolean(),
});

type ListenerRow = typeof schema.listeners.$inferSelect;

/** The public shape of a listener row, derived flairs resolved. */
async function toPublic(db: Db, l: ListenerRow) {
  return {
    id: l.id,
    name: l.name,
    code: l.code,
    bugHunter: l.bugHunter === 1,
    builder: l.builder === 1,
    champ: ((await reignsById(db)).get(l.id)?.reigns ?? 0) >= 1,
    hourglass: (await hourglassIdSet(db)).has(l.id),
    guest: l.isGuest === 1,
  };
}

const claimResponse = z.object({
  ok: z.boolean(),
  created: z.boolean(),
  error: z.string().nullable(),
  listener: listenerPublic.nullable(),
  token: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// recomputeListenerTotals — the nerf engine (owner's order, 2026-11-09).
// Replays one listener's stored plays in arrival order under the PATCHED
// rules and rewrites every derived number: per-play points/finished flags,
// listener_state, and the per-day eligible totals. Rules replayed:
//   - a finish counts only when CREDITED seconds reach 90% of the track
//   - the +25 first-listen (per title+project, per week) needs credited
//     >= min(30s, half the track)
//   - depth thresholds key on distinct finished title+project pairs
//   - minute points, the 8h/day cap, the +50 session bonus and the +150
//     every-third-finish streak follow the same arithmetic as logPlay
// What it does NOT touch: listeners (name/password/!code) and the stored
// claimed/credited seconds themselves — the listening record stays what
// it was; only what it PAYS changes.
async function recomputeListenerTotals(
  db: Db,
  listenerId: number,
  catalogSize: number,
) {
  const plays = await db
    .select()
    .from(schema.plays)
    .where(eq(schema.plays.listenerId, listenerId))
    .orderBy(asc(schema.plays.id));

  const dayEligible = new Map<string, number>();
  const seenWeekTrack = new Set<string>();
  const finishedPairs = new Set<string>();
  let eligibleTotal = 0;
  let minutePoints = 0;
  let score = 0;
  let sessionId = "";
  let sessionSec = 0;
  let sessionBonus = 0;
  let finishStreak = 0;
  let longestStreak = 0;
  let depthMask = 0;
  let lastPlayEndMs = 0;

  for (const p of plays) {
    const usedToday = dayEligible.get(p.dayKey) ?? 0;
    const eligible = Math.min(
      p.creditedSec,
      Math.max(0, DAY_CAP_SEC - usedToday),
    );
    dayEligible.set(p.dayKey, usedToday + eligible);
    const live = eligible > 0;
    const finished = p.creditedSec >= 0.9 * p.durationSec ? 1 : 0;

    const newTotal = eligibleTotal + eligible;
    const newMinutePoints = round2(newTotal / 60);
    const minuteDelta = round2(newMinutePoints - minutePoints);
    eligibleTotal = newTotal;
    minutePoints = newMinutePoints;

    let pts = minuteDelta;
    if (live && finished === 1) pts += 10;

    const pairKey = p.trackTitle + "\u001f" + p.project;
    if (p.sessionId !== sessionId) {
      sessionId = p.sessionId;
      sessionSec = 0;
      sessionBonus = 0;
    }
    sessionSec += eligible;
    if (live && sessionBonus === 0 && sessionSec >= SESSION_BONUS_SEC) {
      pts += 50;
      sessionBonus = 1;
    }

    if (finished === 1) {
      finishStreak += 1;
      longestStreak = Math.max(longestStreak, finishStreak);
      if (live && finishStreak % 3 === 0) pts += 150;
    } else {
      finishStreak = 0;
    }

    if (live && finished === 1 && !finishedPairs.has(pairKey)) {
      const distinct = finishedPairs.size + 1;
      [0.25, 0.5, 0.75, 1].forEach((t, i) => {
        const bit = 1 << i;
        if (distinct >= Math.ceil(t * catalogSize) && (depthMask & bit) === 0) {
          pts += 300;
          depthMask |= bit;
        }
      });
    }
    if (finished === 1) finishedPairs.add(pairKey);

    const weekTrackKey = p.weekKey + "\u001f" + pairKey;
    if (
      live &&
      !seenWeekTrack.has(weekTrackKey) &&
      p.creditedSec >= Math.min(30, 0.5 * p.durationSec)
    ) {
      pts += 25;
    }
    seenWeekTrack.add(weekTrackKey);

    pts = round2(pts);
    score = round2(score + pts);
    lastPlayEndMs = Math.max(lastPlayEndMs, p.playedAt.getTime());
    if (pts !== p.points || finished !== p.finished) {
      await db
        .update(schema.plays)
        .set({ points: pts, finished })
        .where(eq(schema.plays.id, p.id));
    }
  }

  await db
    .update(schema.listenerState)
    .set({
      score,
      eligibleSecTotal: eligibleTotal,
      minutePoints,
      sessionId,
      sessionSec,
      sessionBonus,
      finishStreak,
      longestStreak,
      depthMask,
      lastPlayEndMs,
    })
    .where(eq(schema.listenerState.listenerId, listenerId));

  for (const [dayKey, eligibleSec] of dayEligible) {
    await db
      .update(schema.listenerDays)
      .set({ eligibleSec })
      .where(
        and(
          eq(schema.listenerDays.listenerId, listenerId),
          eq(schema.listenerDays.dayKey, dayKey),
        ),
      );
  }
  return { score, plays: plays.length };
}

// ---------------------------------------------------------------------------
// Guests — real listeners the player opens for visitors who never claim
// a name (owner's design, 2026-12-04). A guest is a listener row named
// "Guest N" (N in minting order, from Guest 1) whose password hash
// belongs to a random secret nobody knows: plays log and score exactly
// like a claimed name's, the board counts guests with points like
// anyone else, and claiming either converts the guest row in place
// (new name) or folds it into an existing name (sign-in). Guest names
// are the player's own and can never be claimed by hand.
// ---------------------------------------------------------------------------

const GUEST_NAME_KEY_RE = /^guest( \d+)?$/;

function isReservedName(nameKey: string): boolean {
  return GUEST_NAME_KEY_RE.test(nameKey);
}

/** The next guest number, claimed from the counter as it is read.
    The counter is the memory — a converted guest's number is never
    handed out again — and Guest N names currently worn raise the
    floor, so a database that predates the counter still mints past
    every number in use. */
async function nextGuestNumber(db: Db): Promise<number> {
  const all = await db
    .select({ nameKey: schema.listeners.nameKey })
    .from(schema.listeners);
  let floor = 1;
  for (const l of all) {
    const m = /^guest (\d+)$/.exec(l.nameKey);
    if (m) floor = Math.max(floor, Number(m[1]) + 1);
  }
  const rows = await db
    .select()
    .from(schema.guestCounter)
    .where(eq(schema.guestCounter.id, 1))
    .limit(1);
  const n = Math.max(floor, rows[0]?.nextN ?? 1);
  if (rows[0]) {
    await db
      .update(schema.guestCounter)
      .set({ nextN: n + 1 })
      .where(eq(schema.guestCounter.id, 1));
  } else {
    await db.insert(schema.guestCounter).values({ id: 1, nextN: n + 1 });
  }
  return n;
}

// Only a stale client that merges without reporting its catalog size
// ever lands here; the client ships the true size with every claim.
const FALLBACK_CATALOG_SIZE = 2768;

/**
 * Folds a guest account into a claimed one (claimName's sign-in merge):
 * the guest's plays, day rows and hearts move to the target, the guest
 * row is removed, and the target's totals are replayed under the
 * current rules, so the merged record pays exactly what the same
 * listening would have earned in a single account.
 */
async function foldGuestInto(
  db: Db,
  guestId: number,
  targetId: number,
  catalogSize: number,
) {
  // Hearts: keep the union — insert what the target lacks (the primary
  // key forbids duplicates), then drop the guest's rows.
  const guestHearts = await db
    .select()
    .from(schema.favorites)
    .where(eq(schema.favorites.listenerId, guestId));
  for (const h of guestHearts) {
    await db
      .insert(schema.favorites)
      .values({
        listenerId: targetId,
        trackTitle: h.trackTitle,
        project: h.project,
        createdAt: h.createdAt,
      })
      .onConflictDoNothing();
  }
  await db
    .delete(schema.favorites)
    .where(eq(schema.favorites.listenerId, guestId));

  await db.update(schema.playlists).set({ listenerId: targetId }).where(eq(schema.playlists.listenerId, guestId));

  // Day rows: merge into the target's row for the same day when one
  // exists, otherwise hand the row over. (The replay below rewrites
  // the eligible totals from the plays themselves either way.)
  const guestDays = await db
    .select()
    .from(schema.listenerDays)
    .where(eq(schema.listenerDays.listenerId, guestId));
  for (const d of guestDays) {
    const targetDays = await db
      .select()
      .from(schema.listenerDays)
      .where(
        and(
          eq(schema.listenerDays.listenerId, targetId),
          eq(schema.listenerDays.dayKey, d.dayKey),
        ),
      )
      .limit(1);
    const td = targetDays[0];
    if (td) {
      await db
        .update(schema.listenerDays)
        .set({
          creditedSec: td.creditedSec + d.creditedSec,
          eligibleSec: td.eligibleSec + d.eligibleSec,
          finishes: td.finishes + d.finishes,
        })
        .where(
          and(
            eq(schema.listenerDays.listenerId, targetId),
            eq(schema.listenerDays.dayKey, d.dayKey),
          ),
        );
      await db
        .delete(schema.listenerDays)
        .where(
          and(
            eq(schema.listenerDays.listenerId, guestId),
            eq(schema.listenerDays.dayKey, d.dayKey),
          ),
        );
    } else {
      await db
        .update(schema.listenerDays)
        .set({ listenerId: targetId })
        .where(
          and(
            eq(schema.listenerDays.listenerId, guestId),
            eq(schema.listenerDays.dayKey, d.dayKey),
          ),
        );
    }
  }

  // The plays themselves change hands; everything derived follows.
  await db
    .update(schema.plays)
    .set({ listenerId: targetId })
    .where(eq(schema.plays.listenerId, guestId));
  await db
    .delete(schema.sessions)
    .where(eq(schema.sessions.listenerId, guestId));
  await db
    .delete(schema.listenerState)
    .where(eq(schema.listenerState.listenerId, guestId));
  await db
    .delete(schema.listeners)
    .where(eq(schema.listeners.id, guestId));

  await ensureState(db, targetId);
  await recomputeListenerTotals(db, targetId, catalogSize);
}

export const Actions = {
  claimName: defineAction({
    description:
      "Claims a listener name with a password, or signs back in if the name is already claimed and the password matches. No password reset exists. A caller listening as a guest (guestToken) takes the guest's record with the name: claiming a NEW name converts the guest row in place, and signing into an existing name folds the guest's plays, days and hearts into it.",
    request: z.object({
      name: z.string().min(1).max(40),
      password: z.string().min(1).max(200),
      guestToken: z.string().min(1).max(200).optional(),
      catalogSize: z.number().int().min(1).max(100000).optional(),
    }),
    response: claimResponse,
    privileged: [Privileged.hashPassword, Privileged.verifyPassword],
    async handler(ctx, args): Promise<z.infer<typeof claimResponse>> {
      const db = ctx.db<typeof schema>();
      const name = args.name.trim().replace(/\s+/g, " ");
      if (name.length < 1 || name.length > 24) {
        return {
          ok: false,
          created: false,
          error: "Names run 1 to 24 characters.",
          listener: null,
          token: null,
        };
      }
      const nameKey = name.toLowerCase();
      if (isReservedName(nameKey)) {
        return {
          ok: false,
          created: false,
          error:
            "Guest names are the player's own — Guest 1, Guest 2 and the rest are minted as visitors listen, and nobody can claim one by hand. Pick any other name; if you're listening as a guest, your points come with you.",
          listener: null,
          token: null,
        };
      }
      // The caller's guest, when one rides along: the record this
      // claim either converts (new name) or folds away (sign-in).
      const guest = args.guestToken
        ? await resolveListener(db, args.guestToken)
        : null;
      const guestRow = guest && guest.isGuest === 1 ? guest : null;
      const existing = await db
        .select()
        .from(schema.listeners)
        .where(eq(schema.listeners.nameKey, nameKey))
        .limit(1);
      const found = existing[0];

      if (found) {
        // First-seen binding: the name belongs to the first credential.
        const okPw = await verifyPassword(
          ctx,
          args.password,
          found.pwHash,
          found.pwAlgo,
        );
        if (!okPw) {
          return {
            ok: false,
            created: false,
            error: `That name is already claimed, and that password doesn't open it. A name stays bound to the first password it was claimed with — there is no reset. If it's yours, use the password you claimed it with; if it isn't, pick another name.`,
            listener: null,
            token: null,
          };
        }
        // Sign-in merge: a guest riding along folds into this account
        // before the session issues, so the name wakes up holding
        // everything the guest earned.
        if (guestRow && guestRow.id !== found.id) {
          await foldGuestInto(
            db,
            guestRow.id,
            found.id,
            args.catalogSize ?? FALLBACK_CATALOG_SIZE,
          );
        }
        const token = await issueSession(db, found.id);
        return {
          ok: true,
          created: false,
          error: null,
          listener: await toPublic(db, found),
          token,
        };
      }

      if (args.password.length < 10) {
        return {
          ok: false,
          created: false,
          error:
            "Use a password of at least 10 characters — a short phrase works. There is no reset and nobody holds it for you, so make it one you'll keep.",
          listener: null,
          token: null,
        };
      }
      if (guestRow) {
        // Conversion: the guest row itself takes the name. Same row,
        // same !code, same plays and hearts — only the name, the
        // password and the guest flag change, so everything the guest
        // earned carries over untouched.
        const { hash, algo } = await hashPassword(ctx, args.password);
        await db
          .update(schema.listeners)
          .set({ name, nameKey, pwHash: hash, pwAlgo: algo, isGuest: 0 })
          .where(eq(schema.listeners.id, guestRow.id));
        await ensureState(db, guestRow.id);
        const token = await issueSession(db, guestRow.id);
        ctx.invalidateQueries();
        return {
          ok: true,
          created: true,
          error: null,
          listener: await toPublic(db, { ...guestRow, name, isGuest: 0 }),
          token,
        };
      }
      const { hash, algo } = await hashPassword(ctx, args.password);
      const code = randomCode();
      const inserted = await db
        .insert(schema.listeners)
        .values({ name, nameKey, code, pwHash: hash, pwAlgo: algo })
        .returning({ id: schema.listeners.id });
      const row = inserted[0];
      if (!row) throw new Error("claimName: insert returned no rows");
      await ensureState(db, row.id);
      const token = await issueSession(db, row.id);
      ctx.invalidateQueries();
      return {
        ok: true,
        created: true,
        error: null,
        listener: { id: row.id, name, code, bugHunter: false, builder: false, champ: false, hourglass: false, guest: false },
        token,
      };
    },
  }),

  startGuest: defineAction({
    description:
      "Opens a guest account for a visitor who hasn't claimed a name, or re-attaches to the caller's own guest. A guest is a real listener — Guest N in minting order, plays that log and score like anyone's — whose password hash belongs to a random secret nobody knows. Presenting a guest's token re-attaches to that guest even after its session lapses: the token is the guest's only credential. A claimed listener's token never re-attaches here; claimed names sign in with their password.",
    request: z.object({ token: z.string().min(1).max(200).optional() }),
    response: claimResponse,
    privileged: [Privileged.hashPassword],
    async handler(ctx, args): Promise<z.infer<typeof claimResponse>> {
      const db = ctx.db<typeof schema>();
      if (args.token) {
        // Re-attach: the session row names its listener even when the
        // session itself has lapsed. Guests only — a claimed row found
        // this way falls through to a fresh mint, never a sign-in.
        const tokenHash = await sha256Hex(args.token);
        const sessions = await db
          .select({ listenerId: schema.sessions.listenerId })
          .from(schema.sessions)
          .where(eq(schema.sessions.tokenHash, tokenHash))
          .limit(1);
        const session = sessions[0];
        if (session) {
          const rows = await db
            .select()
            .from(schema.listeners)
            .where(eq(schema.listeners.id, session.listenerId))
            .limit(1);
          const found = rows[0];
          if (found && found.isGuest === 1) {
            const live = await resolveListener(db, args.token);
            const token = live
              ? args.token
              : await issueSession(db, found.id);
            return {
              ok: true,
              created: false,
              error: null,
              listener: await toPublic(db, found),
              token,
            };
          }
        }
      }
      // Mint the next guest in the line.
      const name = `Guest ${await nextGuestNumber(db)}`;
      const { hash, algo } = await hashPassword(
        ctx,
        randomBytesBase64Url(32),
      );
      const code = randomCode();
      const inserted = await db
        .insert(schema.listeners)
        .values({
          name,
          nameKey: name.toLowerCase(),
          code,
          pwHash: hash,
          pwAlgo: algo,
          isGuest: 1,
        })
        .returning({ id: schema.listeners.id });
      const row = inserted[0];
      if (!row) throw new Error("startGuest: insert returned no rows");
      await ensureState(db, row.id);
      const token = await issueSession(db, row.id);
      ctx.invalidateQueries();
      return {
        ok: true,
        created: true,
        error: null,
        listener: {
          id: row.id,
          name,
          code,
          bugHunter: false,
          builder: false,
          champ: false,
          hourglass: false,
          guest: true,
        },
        token,
      };
    },
  }),

  signOut: defineAction({
    description: "Ends the session for the given token.",
    request: z.object({ token: z.string().min(1) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.sessions)
        .where(eq(schema.sessions.tokenHash, await sha256Hex(args.token)));
      return { ok: true as const };
    },
  }),

  logPlay: defineAction({
    description:
      "Logs one finished-or-abandoned play for the signed-in listener and returns the points it earned under the research score formula with the 8h/day eligibility cap and plausibility clamps. A stale token may recover by presenting the listener's name + password: if that listener already has a live session somewhere, the play is credited WITHOUT rotating it (no sign-in ping-pong); only when no live session exists does recovery issue a fresh one, returned in the response token.",
    request: z.object({
      token: z.string().min(1),
      name: z.string().min(1).max(40).optional(),
      password: z.string().min(1).max(200).optional(),
      sessionId: z.string().min(1).max(64),
      trackTitle: z.string().min(1).max(200),
      project: z.string().max(200),
      durationSec: z.number().positive().max(36000),
      listenedSec: z.number().min(0).max(36000),
      naturalEnd: z.boolean(),
      dayKey: z.string().max(10),
      catalogSize: z.number().int().min(1).max(100000),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      finished: z.boolean(),
      points: z.number(),
      capped: z.boolean(),
      score: z.number(),
      // Session outcome of a credential recovery: token carries the fresh
      // session ONLY when recovery issued one (no live session existed);
      // freshSignIn mirrors that. Both stay null/false on every other
      // path — a play credited under an existing live session rotates
      // nothing and returns token: null.
      token: z.string().nullable(),
      freshSignIn: z.boolean(),
    }),
    privileged: [Privileged.verifyPassword],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const fail = (error: string, score = 0) => ({
        ok: false,
        error,
        finished: false,
        points: 0,
        capped: false,
        score,
        token: null,
        freshSignIn: false,
      });
      let recoveredToken: string | null = null;
      let listener = await resolveListener(db, args.token);
      if (!listener && args.name && args.password) {
        // Identity recovery (ping-pong fix): the presented token is dead
        // but the caller proves the name with its password. If a live
        // session exists anywhere, credit the play under it and touch
        // NOTHING — rotating here is what let a stale device steal the
        // session back on every play, kicking the fresh device forever.
        const nameKey = args.name.trim().replace(/\s+/g, " ").toLowerCase();
        const candidates = await db
          .select()
          .from(schema.listeners)
          .where(eq(schema.listeners.nameKey, nameKey))
          .limit(1);
        const found = candidates[0];
        if (
          found &&
          (await verifyPassword(ctx, args.password, found.pwHash, found.pwAlgo))
        ) {
          const sessions = await db
            .select({ expiresAt: schema.sessions.expiresAt })
            .from(schema.sessions)
            .where(eq(schema.sessions.listenerId, found.id));
          const hasLiveSession = sessions.some(
            (s) => s.expiresAt.getTime() > Date.now(),
          );
          listener = found;
          if (!hasLiveSession) {
            // Nobody is signed in: recovery signs this caller back in.
            recoveredToken = await issueSession(db, found.id);
          }
        }
      }
      if (!listener) {
        return fail("Not signed in. Claim your name (or sign back in) first.");
      }
      const state = await ensureState(db, listener.id);
      const now = Date.now();

      // --- Plausibility -------------------------------------------------
      if (args.listenedSec > args.durationSec + 1) {
        return fail(
          "That play claims more listening than the track holds. Nothing was logged.",
          state.score,
        );
      }
      let credited = args.listenedSec;
      let windowCreditSec = state.windowCreditSec;
      if (state.lastPlayEndMs > 0) {
        // Per reporting window, a listener's claimed listening may run
        // ahead of the wall clock by at most the window allowance. The
        // elapsed real time since the previous play ended always
        // credits; any overlap beyond it draws down the allowance
        // (which refills 1:1 with real time). Only overlap past BOTH is
        // clamped — so two honest full plays logged minutes apart both
        // credit in full, while a burst of instant back-to-back
        // full-track claims exhausts the allowance within a few plays
        // and the rest credit ~nothing and are rejected.
        const elapsedSec = Math.max(0, (now - state.lastPlayEndMs) / 1000);
        windowCreditSec = Math.min(
          WINDOW_CREDIT_MAX_SEC,
          windowCreditSec + elapsedSec,
        );
        const overlapSec = Math.max(0, args.listenedSec - elapsedSec);
        const forgivenSec = Math.min(overlapSec, windowCreditSec);
        credited = args.listenedSec - (overlapSec - forgivenSec);
        windowCreditSec -= forgivenSec;
        if (credited <= 0) {
          return fail(
            "That play claims far more listening than the time that has actually passed since the play before it — faster than anyone can listen. Nothing was logged.",
            state.score,
          );
        }
      }
      credited = Math.min(credited, args.listenedSec);

      // A finish is judged on CREDITED seconds, never the raw claim
      // (nerf patch, owner's order 2026-11-09): the old code read
      // args.listenedSec, so a play whose claim the window clamp had
      // already cut to near zero still banked the finish, the streak,
      // the first-listen bonus and depth. Credited is what survived
      // the wall clock; only that can finish a track.
      let finished = credited >= 0.9 * args.durationSec ? 1 : 0;
      if (finished === 0 && args.naturalEnd) {
        // Split-play finish (2026-12-25, cHam board report): a play
        // flushed in pieces — hide/pagehide report, then the resumed
        // tail to the natural end — never reaches 90% in one piece,
        // so no finish landed though the whole track was heard. On a
        // natural end, judge the pieces together: unfinished credited
        // seconds for this track in the last 24h (the resume window),
        // stopping at any earlier finished play of it.
        const priorPieces = await db
          .select({
            creditedSec: schema.plays.creditedSec,
            finished: schema.plays.finished,
          })
          .from(schema.plays)
          .where(
            and(
              eq(schema.plays.listenerId, listener.id),
              eq(schema.plays.trackTitle, args.trackTitle),
              eq(schema.plays.project, args.project),
              gte(schema.plays.playedAt, new Date(now - 24 * 60 * 60 * 1000)),
            ),
          )
          .orderBy(desc(schema.plays.playedAt), desc(schema.plays.id))
          .limit(20);
        let piecesSec = credited;
        for (const p of priorPieces) {
          if (p.finished === 1) break;
          piecesSec += Math.min(p.creditedSec, args.durationSec);
        }
        if (piecesSec >= 0.9 * args.durationSec) finished = 1;
      }
      const dayKey = DAY_KEY_RE.test(args.dayKey)
        ? args.dayKey
        : keyFromMs(now);
      const weekKey = isoWeekKey(new Date(now));

      // --- Day row + 8h eligibility cap ---------------------------------
      const dayRows = await db
        .select()
        .from(schema.listenerDays)
        .where(
          and(
            eq(schema.listenerDays.listenerId, listener.id),
            eq(schema.listenerDays.dayKey, dayKey),
          ),
        )
        .limit(1);
      const dayBefore = dayRows[0];
      const dayEligibleBefore = dayBefore?.eligibleSec ?? 0;
      const eligible = Math.min(
        credited,
        Math.max(0, DAY_CAP_SEC - dayEligibleBefore),
      );
      const capped = eligible < credited;
      const scoresLive = eligible > 0; // past the cap: stats only, no score

      // --- Points ---------------------------------------------------------
      // FRACTIONAL accrual: minute points are eligibleSec/60 exactly —
      // a 90s play earns 1.50, two 30s plays earn 0.50 + 0.50 = 1.00.
      // No flooring anywhere; totals are rounded to hundredths only to
      // keep binary floating dust out of the stored values.
      const newEligibleTotal = state.eligibleSecTotal + eligible;
      const newMinutePoints = round2(newEligibleTotal / 60);
      const minuteDelta = round2(newMinutePoints - state.minutePoints);

      let finishPts = 0;
      let firstListenPts = 0;
      let sessionPts = 0;
      let streakPts = 0;
      let depthPts = 0;

      if (scoresLive && finished === 1) finishPts = 10;

      if (scoresLive) {
        const prior = await db
          .select({ id: schema.plays.id })
          .from(schema.plays)
          .where(
            and(
              eq(schema.plays.listenerId, listener.id),
              eq(schema.plays.trackTitle, args.trackTitle),
              eq(schema.plays.weekKey, weekKey),
            ),
          )
          .limit(1);
        // The +25 pays for actually hearing a new track, not for a
        // credited sliver of one: require 30 credited seconds or half
        // the track, whichever is less (short tracks stay earnable).
        if (
          prior.length === 0 &&
          credited >= Math.min(30, 0.5 * args.durationSec)
        )
          firstListenPts = 25;
      }

      // Session bookkeeping (eligible seconds in the current session).
      let sessionSec = state.sessionSec;
      let sessionBonus = state.sessionBonus;
      if (args.sessionId !== state.sessionId) {
        sessionSec = 0;
        sessionBonus = 0;
      }
      sessionSec += eligible;
      if (scoresLive && sessionBonus === 0 && sessionSec >= SESSION_BONUS_SEC) {
        sessionPts = 50;
        sessionBonus = 1;
      }

      // Finish streak: 3 in a row, +150, repeating every third.
      let finishStreak = state.finishStreak;
      if (finished === 1) {
        finishStreak += 1;
        if (scoresLive && finishStreak % 3 === 0) streakPts = 150;
      } else {
        finishStreak = 0;
      }

      // Catalog-depth thresholds at 25/50/75/100% of the catalog finished.
      let depthMask = state.depthMask;
      if (scoresLive && finished === 1) {
        const agg = await listenerAggregates(db, listener.id);
        const alreadyFinished = await db
          .select({ id: schema.plays.id })
          .from(schema.plays)
          .where(
            and(
              eq(schema.plays.listenerId, listener.id),
              eq(schema.plays.trackTitle, args.trackTitle),
              eq(schema.plays.project, args.project),
              eq(schema.plays.finished, 1),
            ),
          )
          .limit(1);
        const distinct = agg.depth + (alreadyFinished.length === 0 ? 1 : 0);
        const thresholds = [0.25, 0.5, 0.75, 1];
        thresholds.forEach((t, i) => {
          const bit = 1 << i;
          if (
            distinct >= Math.ceil(t * args.catalogSize) &&
            (depthMask & bit) === 0
          ) {
            depthPts += 300;
            depthMask |= bit;
          }
        });
      }

      const points = round2(
        minuteDelta +
          finishPts +
          firstListenPts +
          sessionPts +
          streakPts +
          depthPts,
      );
      const newScore = round2(state.score + points);

      // --- Persist --------------------------------------------------------
      await db.insert(schema.plays).values({
        listenerId: listener.id,
        sessionId: args.sessionId,
        trackTitle: args.trackTitle,
        project: args.project,
        durationSec: args.durationSec,
        listenedSec: args.listenedSec,
        creditedSec: credited,
        eligibleSec: eligible,
        finished,
        naturalEnd: args.naturalEnd ? 1 : 0,
        points,
        dayKey,
        weekKey,
        playedAt: new Date(now),
      });

      if (dayBefore) {
        await db
          .update(schema.listenerDays)
          .set({
            creditedSec: dayBefore.creditedSec + credited,
            eligibleSec: dayBefore.eligibleSec + eligible,
            finishes: dayBefore.finishes + finished,
          })
          .where(
            and(
              eq(schema.listenerDays.listenerId, listener.id),
              eq(schema.listenerDays.dayKey, dayKey),
            ),
          );
      } else {
        await db.insert(schema.listenerDays).values({
          listenerId: listener.id,
          dayKey,
          creditedSec: credited,
          eligibleSec: eligible,
          finishes: finished,
        });
      }

      // Longest streak only ever grows.
      const allDays = await db
        .select()
        .from(schema.listenerDays)
        .where(eq(schema.listenerDays.listenerId, listener.id));
      const qualified = new Set(
        allDays
          .filter((d) => d.creditedSec >= STREAK_DAY_MIN_SEC)
          .map((d) => d.dayKey),
      );
      const streaks = computeStreaks(qualified, dayKey);
      const longestStreak = Math.max(state.longestStreak, streaks.longest);

      await db
        .update(schema.listenerState)
        .set({
          score: newScore,
          eligibleSecTotal: newEligibleTotal,
          minutePoints: newMinutePoints,
          lastPlayEndMs: now,
          windowCreditSec,
          sessionId: args.sessionId,
          sessionSec,
          sessionBonus,
          finishStreak,
          depthMask,
          longestStreak,
        })
        .where(eq(schema.listenerState.listenerId, listener.id));

      ctx.invalidateQueries();
      return {
        ok: true,
        error: null,
        finished: finished === 1,
        points,
        capped,
        score: newScore,
        token: recoveredToken,
        freshSignIn: recoveredToken !== null,
      };
    },
  }),

  getBoard: defineAction({
    description:
      "Returns THE LISTENERS standings: every listener with points ranked by score (points get you on the board; zero-point claims stay off it), plus board totals. Empty until the first play lands. Minutes are private: a row carries them only when the caller's token names that listener; every other row's minutes are null.",
    request: z.object({ token: z.string().optional() }),
    response: z.object({
      listeners: z.array(
        z.object({
          rank: z.number(),
          id: z.number(),
          name: z.string(),
          code: z.string(),
          bugHunter: z.boolean(),
          builder: z.boolean(),
          champ: z.boolean(),
          hourglass: z.boolean(),
          streakDays: z.number(),
          score: z.number(),
          minutes: z.number().nullable(),
          depth: z.number(),
          dayBars: z.array(z.number()),
          lastActiveMs: z.number(),
          champMs: z.number(),
          reigns: z.number(),
          reignSinceMs: z.number(),
        }),
      ),
      totals: z.object({
        listeners: z.number(),
        plays: z.number(),
        minutes: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Minutes are private: resolve the caller when a token rides
      // along; a bad or expired token reads as anonymous, never an error.
      let callerId: number | null = null;
      if (args.token) {
        try {
          callerId = (await resolveListener(db, args.token))?.id ?? null;
        } catch {
          callerId = null;
        }
      }
      const all = await db.select().from(schema.listeners);
      const states = await db.select().from(schema.listenerState);
      const stateById = new Map(states.map((s) => [s.listenerId, s]));
      const aggs = await db
        .select({
          listenerId: schema.plays.listenerId,
          creditedSec: sql<number>`coalesce(sum(${schema.plays.creditedSec}), 0)`,
          finishes: sql<number>`coalesce(sum(case when ${schema.plays.finished} = 1 then 1 else 0 end), 0)`,
          depth: sql<number>`count(distinct case when ${schema.plays.finished} = 1 then ${schema.plays.trackTitle} || char(31) || ${schema.plays.project} end)`,
          plays: sql<number>`count(*)`,
        })
        .from(schema.plays)
        .groupBy(schema.plays.listenerId);
      const aggById = new Map(aggs.map((a) => [a.listenerId, a]));

      // Trailing-24h points per hour, one grouped query for every
      // listener: bucket 0 is the oldest hour, 23 the current one.
      const windowStart = Date.now() - 24 * 3600_000;
      const hourRows = await db
        .select({
          listenerId: schema.plays.listenerId,
          bucket: sql<number>`cast((${schema.plays.playedAt} - ${windowStart}) / 3600000 as integer)`,
          points: sql<number>`coalesce(sum(${schema.plays.points}), 0)`,
        })
        .from(schema.plays)
        .where(gte(schema.plays.playedAt, new Date(windowStart)))
        .groupBy(
          schema.plays.listenerId,
          sql`cast((${schema.plays.playedAt} - ${windowStart}) / 3600000 as integer)`,
        );
      const barsById = new Map<number, number[]>();
      for (const h of hourRows) {
        let bars = barsById.get(h.listenerId);
        if (!bars) {
          bars = new Array<number>(24).fill(0);
          barsById.set(h.listenerId, bars);
        }
        const b = Math.min(23, Math.max(0, h.bucket));
        bars[b] = round2(h.points);
      }

      const rows = all
        .map((l) => {
          const agg = aggById.get(l.id);
          return {
            id: l.id,
            name: l.name,
            code: l.code,
            bugHunter: l.bugHunter === 1,
            builder: l.builder === 1,
            score: round2(stateById.get(l.id)?.score ?? 0),
            minutes: Math.floor((agg?.creditedSec ?? 0) / 60),
            finishes: agg?.finishes ?? 0,
            depth: agg?.depth ?? 0,
            dayBars: barsById.get(l.id) ?? new Array<number>(24).fill(0),
            lastActiveMs: stateById.get(l.id)?.lastPlayEndMs ?? 0,
            createdAtMs: l.createdAt.getTime(),
          };
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.finishes - a.finishes ||
            a.createdAtMs - b.createdAtMs,
        )
        // Points get you on the board: zero-point claims never render.
        .filter((r) => r.score > 0);

      let totalPlays = 0;
      let totalMinutes = 0;
      for (const a of aggs) {
        totalPlays += a.plays;
        totalMinutes += Math.floor(a.creditedSec / 60);
      }

      // REIGNS: replay the judged record to rebuild every reign at № 1.
      const reignPlays = await db
        .select({
          listenerId: schema.plays.listenerId,
          points: schema.plays.points,
          finished: schema.plays.finished,
          playedAt: schema.plays.playedAt,
          id: schema.plays.id,
        })
        .from(schema.plays)
        .orderBy(asc(schema.plays.playedAt), asc(schema.plays.id));
      const reigns = computeReigns(
        reignPlays.map((p) => ({
          listenerId: p.listenerId,
          points: p.points,
          finished: p.finished,
          playedAtMs: p.playedAt.getTime(),
        })),
        new Map(all.map((l) => [l.id, l.createdAt.getTime()])),
        Date.now(),
      );

      const hourglassIds = await hourglassIdSet(db);

      // Daily streaks on server calendar days: consecutive days with at
      // least one credited play, counting back from today. A streak with
      // no play yet today stands through yesterday; it only breaks when
      // a full day passes with nothing credited.
      const creditedDays = await db
        .select({
          listenerId: schema.plays.listenerId,
          playedAt: schema.plays.playedAt,
        })
        .from(schema.plays)
        .where(gt(schema.plays.creditedSec, 0));
      const daysById = new Map<number, Set<number>>();
      for (const p of creditedDays) {
        let days = daysById.get(p.listenerId);
        if (!days) {
          days = new Set<number>();
          daysById.set(p.listenerId, days);
        }
        days.add(Math.floor(p.playedAt.getTime() / 86_400_000));
      }
      const todayIdx = Math.floor(Date.now() / 86_400_000);
      const streakById = new Map<number, number>();
      for (const [id, days] of daysById) {
        let cursor = days.has(todayIdx)
          ? todayIdx
          : days.has(todayIdx - 1)
            ? todayIdx - 1
            : -1;
        let n = 0;
        while (cursor >= 0 && days.has(cursor)) {
          n++;
          cursor--;
        }
        streakById.set(id, n);
      }

      return {
        listeners: rows.map((r, i) => ({
          rank: i + 1,
          id: r.id,
          name: r.name,
          code: r.code,
          bugHunter: r.bugHunter,
          builder: r.builder,
          champ: (reigns.get(r.id)?.reigns ?? 0) >= 1,
          hourglass: hourglassIds.has(r.id),
          streakDays: streakById.get(r.id) ?? 0,
          score: r.score,
          minutes: callerId === r.id ? r.minutes : null,
          depth: r.depth,
          dayBars: r.dayBars,
          lastActiveMs: r.lastActiveMs,
          champMs: reigns.get(r.id)?.champMs ?? 0,
          reigns: reigns.get(r.id)?.reigns ?? 0,
          reignSinceMs: reigns.get(r.id)?.reignSinceMs ?? 0,
        })),
        totals: {
          listeners: rows.length,
          plays: totalPlays,
          minutes: totalMinutes,
        },
      };
    },
  }),

  getChamBoard: defineAction({
    description:
      "Returns the #cHam points board (opened Dec 25 9am EST, stays up until the next major release): listeners ranked by points gained listening to #cHam tracks, with distinct finished tracks out of 125 and completion percent as secondary context. The first listener to 100% is crowned with their completion timestamp. Empty and not live before the drop moment, so nothing leaks early.",
    request: z.object({}),
    response: z.object({
      live: z.boolean(),
      ended: z.boolean(),
      total: z.number(),
      startsMs: z.number(),
      endsMs: z.number(),
      firstComplete: z
        .object({ name: z.string(), code: z.string(), atMs: z.number() })
        .nullable(),
      listeners: z.array(
        z.object({
          rank: z.number(),
          id: z.number(),
          name: z.string(),
          code: z.string(),
          points: z.number(),
          finishes: z.number(),
          finished: z.number(),
          percent: z.number(),
          reachedMs: z.number(),
          completeAtMs: z.number(),
        }),
      ),
    }),
    async handler(ctx) {
      const now = Date.now();
      const base = {
        live: now >= CHAM_START_MS,
        ended: now >= CHAM_END_MS,
        total: CHAM_TOTAL,
        startsMs: CHAM_START_MS,
        endsMs: CHAM_END_MS,
        firstComplete: null,
        listeners: [] as never[],
      };
      if (now < CHAM_START_MS) return base;
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          listenerId: schema.plays.listenerId,
          trackTitle: schema.plays.trackTitle,
          project: schema.plays.project,
          points: schema.plays.points,
          finished: schema.plays.finished,
          creditedSec: schema.plays.creditedSec,
          durationSec: schema.plays.durationSec,
          naturalEnd: schema.plays.naturalEnd,
          playedAt: schema.plays.playedAt,
          id: schema.plays.id,
        })
        .from(schema.plays)
        .where(
          and(
            inArray(schema.plays.project, CHAM_PROJECTS),
            gte(schema.plays.playedAt, new Date(CHAM_START_MS)),
            lt(schema.plays.playedAt, new Date(CHAM_END_MS)),
          ),
        )
        .orderBy(asc(schema.plays.playedAt), asc(schema.plays.id));
      type ChamState = {
        seen: Set<string>;
        // Split pieces per track, for the cumulative finish repair.
        pieces: Map<string, { credited: number; duration: number }>;
        points: number;
        finishes: number;
        reachedMs: number;
        completeAtMs: number;
      };
      const byId = new Map<number, ChamState>();
      for (const r of rows) {
        let s = byId.get(r.listenerId);
        if (!s) {
          s = {
            seen: new Set(),
            pieces: new Map(),
            points: 0,
            finishes: 0,
            reachedMs: 0,
            completeAtMs: 0,
          };
          byId.set(r.listenerId, s);
        }
        if (r.points > 0) {
          s.points = round2(s.points + r.points);
          s.reachedMs = r.playedAt.getTime();
        }
        const key = r.project + "\u001f" + r.trackTitle;
        const piece = s.pieces.get(key) ?? { credited: 0, duration: 0 };
        piece.credited += Math.min(r.creditedSec, r.durationSec);
        piece.duration = Math.max(piece.duration, r.durationSec);
        s.pieces.set(key, piece);
        // A finish is the flag, or split pieces that together heard
        // >= 90% and reached the natural end (hide/pagehide flush +
        // resumed tail \u2014 the 2026-12-25 zero-finishes report).
        // Rows logged before the logPlay repair carry no flag, so
        // the board repairs them on read.
        const trackFinished =
          r.finished === 1 ||
          (r.naturalEnd === 1 &&
            piece.duration > 0 &&
            piece.credited >= 0.9 * piece.duration);
        if (trackFinished && !s.seen.has(key)) {
          s.finishes += 1;
          s.seen.add(key);
          if (s.seen.size >= CHAM_TOTAL && s.completeAtMs === 0) {
            s.completeAtMs = r.playedAt.getTime();
          }
        }
      }
      if (byId.size === 0) return base;
      const people = await db
        .select({
          id: schema.listeners.id,
          name: schema.listeners.name,
          code: schema.listeners.code,
        })
        .from(schema.listeners)
        .where(inArray(schema.listeners.id, [...byId.keys()]));
      const personById = new Map(people.map((p) => [p.id, p]));
      const ranked = [...byId.entries()]
        .map(([id, s]) => ({
          id,
          name: personById.get(id)?.name ?? "Unknown",
          code: personById.get(id)?.code ?? "",
          points: s.points,
          finishes: s.finishes,
          finished: Math.min(s.seen.size, CHAM_TOTAL),
          reachedMs: s.reachedMs,
          completeAtMs: s.completeAtMs,
        }))
        .filter((r) => r.points > 0)
        .sort(
          (a, b) =>
            b.points - a.points ||
            b.finished - a.finished ||
            a.reachedMs - b.reachedMs ||
            a.id - b.id,
        );
      const first = ranked
        .filter((r) => r.completeAtMs > 0)
        .sort((a, b) => a.completeAtMs - b.completeAtMs)[0];
      return {
        ...base,
        firstComplete: first
          ? { name: first.name, code: first.code, atMs: first.completeAtMs }
          : null,
        listeners: ranked.map((r, i) => ({
          rank: i + 1,
          id: r.id,
          name: r.name,
          code: r.code,
          points: r.points,
          finishes: r.finishes,
          finished: r.finished,
          percent: Math.floor((r.finished / CHAM_TOTAL) * 100),
          reachedMs: r.reachedMs,
          completeAtMs: r.completeAtMs,
        })),
      };
    },
  }),

  getLoveBoard: defineAction({
    description:
      "Returns MOST LOVED: songs ranked by hearts received. Public and anonymous — only track identities and counts, never who hearted what.",
    request: z.object({}),
    response: z.object({
      tracks: z.array(
        z.object({
          rank: z.number(),
          title: z.string(),
          project: z.string(),
          hearts: z.number(),
          durationSec: z.number(),
        }),
      ),
      totalHearts: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      // The favorites primary key is (listener_id, track_title, project),
      // so every row is already one listener's one heart for that track;
      // COUNT(*) therefore counts distinct listeners by construction.
      const rows = await db
        .select({
          title: schema.favorites.trackTitle,
          project: schema.favorites.project,
          hearts: sql<number>`count(*)`,
        })
        .from(schema.favorites)
        .groupBy(schema.favorites.trackTitle, schema.favorites.project)
        .orderBy(
          desc(sql`count(*)`),
          asc(schema.favorites.trackTitle),
          asc(schema.favorites.project),
        )
        .limit(25);

      const durations = await db
        .select({
          title: schema.plays.trackTitle,
          project: schema.plays.project,
          durationSec: sql<number>`max(${schema.plays.durationSec})`,
        })
        .from(schema.plays)
        .groupBy(schema.plays.trackTitle, schema.plays.project);
      const durationByTrack = new Map(
        durations.map((d) => [`${d.title}\u001f${d.project}`, Math.round(d.durationSec)]),
      );
      const totals = await db
        .select({ totalHearts: sql<number>`count(*)` })
        .from(schema.favorites);

      return {
        tracks: rows.map((r, i) => ({
          rank: i + 1,
          title: r.title,
          project: r.project,
          hearts: r.hearts,
          durationSec: durationByTrack.get(`${r.title}\u001f${r.project}`) ?? 0,
        })),
        totalHearts: totals[0]?.totalHearts ?? 0,
      };
    },
  }),

  getSongStats: defineAction({
    description:
      "Returns one song's public numbers for its song page: hearts received and plays logged. Public and anonymous — counts only, never who hearted or played it, and nothing else about the track. The pair (trackTitle, project) is the same key plays and hearts are stored under.",
    request: z.object({
      trackTitle: z.string().min(1).max(500),
      project: z.string().min(1).max(500),
    }),
    response: z.object({
      hearts: z.number(),
      plays: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const heartRows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.favorites)
        .where(
          and(
            eq(schema.favorites.trackTitle, args.trackTitle),
            eq(schema.favorites.project, args.project),
          ),
        );
      const playRows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.plays)
        .where(
          and(
            eq(schema.plays.trackTitle, args.trackTitle),
            eq(schema.plays.project, args.project),
          ),
        );
      return {
        hearts: heartRows[0]?.n ?? 0,
        plays: playRows[0]?.n ?? 0,
      };
    },
  }),

  getMyRoad: defineAction({
    description:
      "Returns one signed-in listener's road: rank, gap to the listener above, milestone progress, streaks, today's cap usage, and recent plays.",
    request: z.object({
      token: z.string().min(1),
      catalogSize: z.number().int().min(1).max(100000),
      todayKey: z.string().max(10),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      listener: listenerPublic.nullable(),
      rank: z.number().nullable(),
      score: z.number(),
      minutes: z.number(),
      finishes: z.number(),
      depth: z.number(),
      gapAbove: z
        .object({ name: z.string(), points: z.number() })
        .nullable(),
      streak: z.object({
        current: z.number(),
        longest: z.number(),
        freezesUsed: z.number(),
      }),
      todayEligibleSec: z.number(),
      dayCapSec: z.number(),
      milestones: z.array(
        z.object({
          label: z.string(),
          current: z.number(),
          target: z.number(),
          unit: z.string(),
        }),
      ),
      recentPlays: z.array(
        z.object({
          id: z.number(),
          trackTitle: z.string(),
          project: z.string(),
          listenedSec: z.number(),
          durationSec: z.number(),
          finished: z.boolean(),
          points: z.number(),
          playedAt: z.string(),
          hearted: z.boolean(),
        }),
      ),
      favorites: z.array(
        z.object({
          trackTitle: z.string(),
          project: z.string(),
          heartedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const empty = {
        ok: false,
        error: "Not signed in. Claim your name (or sign back in) to see your road.",
        listener: null,
        rank: null,
        score: 0,
        minutes: 0,
        finishes: 0,
        depth: 0,
        gapAbove: null,
        streak: { current: 0, longest: 0, freezesUsed: 0 },
        todayEligibleSec: 0,
        dayCapSec: DAY_CAP_SEC,
        milestones: [],
        recentPlays: [],
        favorites: [],
      };
      const listener = await resolveListener(db, args.token);
      if (!listener) return empty;
      const state = await ensureState(db, listener.id);
      const agg = await listenerAggregates(db, listener.id);
      const todayKey = DAY_KEY_RE.test(args.todayKey)
        ? args.todayKey
        : keyFromMs(Date.now());

      // Rank + gap, ordered exactly as getBoard orders the standings
      // (score desc, finishes desc, earliest claim first).
      const states = await db.select().from(schema.listenerState);
      const names = await db.select().from(schema.listeners);
      const nameById = new Map(names.map((n) => [n.id, n]));
      const finRows = await db
        .select({
          listenerId: schema.plays.listenerId,
          finishes: sql<number>`coalesce(sum(case when ${schema.plays.finished} = 1 then 1 else 0 end), 0)`,
        })
        .from(schema.plays)
        .groupBy(schema.plays.listenerId);
      const finById = new Map(finRows.map((r) => [r.listenerId, r.finishes]));
      const ordered = states
        .map((s) => ({
          id: s.listenerId,
          score: s.score,
          finishes: finById.get(s.listenerId) ?? 0,
          createdAtMs: nameById.get(s.listenerId)?.createdAt.getTime() ?? 0,
        }))
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.finishes - a.finishes ||
            a.createdAtMs - b.createdAtMs,
        );
      const idx = ordered.findIndex((o) => o.id === listener.id);
      const rank = idx >= 0 ? idx + 1 : names.length;
      const above = idx > 0 ? ordered[idx - 1] : undefined;
      const gapAbove =
        above && nameById.get(above.id)
          ? {
              name: nameById.get(above.id)?.name ?? "",
              points: round2(above.score - state.score),
            }
          : null;

      // Streaks from day aggregates.
      const allDays = await db
        .select()
        .from(schema.listenerDays)
        .where(eq(schema.listenerDays.listenerId, listener.id));
      const qualified = new Set(
        allDays
          .filter((d) => d.creditedSec >= STREAK_DAY_MIN_SEC)
          .map((d) => d.dayKey),
      );
      const streaks = computeStreaks(qualified, todayKey);
      const todayRow = allDays.find((d) => d.dayKey === todayKey);

      // Milestones.
      const depthThresholds = [0.25, 0.5, 0.75, 1];
      const nextDepth =
        depthThresholds
          .map((t) => Math.ceil(t * args.catalogSize))
          .find((t) => agg.depth < t) ?? args.catalogSize;
      const finishTargets = [10, 25, 50, 100, 250, 500, 1000, 2500];
      const nextFinishes =
        finishTargets.find((t) => agg.finishes < t) ??
        agg.finishes + 100;
      const milestones = [
        {
          label: "NEXT MILESTONE — CATALOG DEPTH (DISTINCT TRACKS FINISHED)",
          current: agg.depth,
          target: nextDepth,
          unit: "tracks",
        },
        {
          label: "SESSION HOUR — LONGEST RUN IN ONE SITTING",
          current: Math.min(Math.floor(state.sessionSec), SESSION_BONUS_SEC),
          target: SESSION_BONUS_SEC,
          unit: "sec",
        },
        {
          label: "DAY STREAK — DAYS AT 10+ MINUTES",
          current: streaks.current,
          target: Math.max(7, streaks.longest),
          unit: "days",
        },
        {
          label: "FINISHES — TRACKS RIDDEN TO THE END",
          current: agg.finishes,
          target: nextFinishes,
          unit: "finishes",
        },
      ];

      // Hearts first, so the history below can mark them.
      const favRows = await db
        .select()
        .from(schema.favorites)
        .where(eq(schema.favorites.listenerId, listener.id))
        .orderBy(desc(schema.favorites.createdAt))
        .limit(200);
      const heartedKeys = new Set(
        favRows.map((f) => `${f.trackTitle}\u0001${f.project}`),
      );

      // History, deduped: fetch deep, then keep the most recent play of
      // each track (title + project), most-recent-first, capped at 25.
      const recentRows = await db
        .select()
        .from(schema.plays)
        .where(eq(schema.plays.listenerId, listener.id))
        .orderBy(desc(schema.plays.id))
        .limit(100);
      const seenTracks = new Set<string>();
      const recents = [];
      for (const p of recentRows) {
        const key = `${p.trackTitle}\u0001${p.project}`;
        if (seenTracks.has(key)) continue;
        seenTracks.add(key);
        recents.push(p);
        if (recents.length >= 25) break;
      }

      return {
        ok: true,
        error: null,
        listener: await toPublic(db, listener),
        rank,
        score: round2(state.score),
        minutes: Math.floor(agg.creditedSec / 60),
        finishes: agg.finishes,
        depth: agg.depth,
        gapAbove,
        streak: {
          current: streaks.current,
          longest: Math.max(streaks.longest, state.longestStreak),
          freezesUsed: streaks.freezesUsed,
        },
        todayEligibleSec: Math.floor(todayRow?.eligibleSec ?? 0),
        dayCapSec: DAY_CAP_SEC,
        milestones,
        recentPlays: recents.map((p) => ({
          id: p.id,
          trackTitle: p.trackTitle,
          project: p.project,
          listenedSec: Math.round(p.listenedSec),
          durationSec: Math.round(p.durationSec),
          finished: p.finished === 1,
          points: round2(p.points),
          playedAt: p.playedAt.toISOString(),
          hearted: heartedKeys.has(`${p.trackTitle}\u0001${p.project}`),
        })),
        favorites: favRows.map((f) => ({
          trackTitle: f.trackTitle,
          project: f.project,
          heartedAt: f.createdAt.toISOString(),
        })),
      };
    },
  }),

  getTrackBoard: defineAction({
    description:
      "Returns the back-room track board: tracks ranked by Wilson-adjusted completion rate (minimum 10 starts to rank), with duration beside every percentage and per-length-band crowns. Operators only: the caller's session must belong to a back-room operator, else the door stays closed and the board comes back empty.",
    request: z.object({ token: z.string().min(1) }),
    response: z.object({
      allowed: z.boolean(),
      tracks: z.array(
        z.object({
          rank: z.number().nullable(),
          title: z.string(),
          project: z.string(),
          durationSec: z.number(),
          starts: z.number(),
          finishes: z.number(),
          skips: z.number(),
          pct: z.number(),
          adjusted: z.number(),
          band: z.string(),
          crowned: z.boolean(),
        }),
      ),
      totals: z.object({ tracks: z.number(), starts: z.number() }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener || !OPERATOR_CODES.includes(listener.code)) {
        return {
          allowed: false,
          tracks: [],
          totals: { tracks: 0, starts: 0 },
        };
      }
      const rows = await db
        .select({
          title: schema.plays.trackTitle,
          project: schema.plays.project,
          durationSec: sql<number>`max(${schema.plays.durationSec})`,
          starts: sql<number>`coalesce(sum(case when ${schema.plays.listenedSec} > 5 then 1 else 0 end), 0)`,
          finishes: sql<number>`coalesce(sum(case when ${schema.plays.finished} = 1 then 1 else 0 end), 0)`,
          skips: sql<number>`coalesce(sum(case when ${schema.plays.listenedSec} < 30 and ${schema.plays.finished} = 0 and ${schema.plays.naturalEnd} = 0 then 1 else 0 end), 0)`,
          lastPlayedMs: sql<number>`max(${schema.plays.playedAt})`,
        })
        .from(schema.plays)
        .groupBy(schema.plays.trackTitle);

      const MIN_STARTS = 10;
      const enriched = rows.map((r) => ({
        title: r.title,
        project: r.project,
        durationSec: Math.round(r.durationSec),
        starts: r.starts,
        finishes: r.finishes,
        skips: r.skips,
        pct: r.starts > 0 ? Math.round((r.finishes / r.starts) * 100) : 0,
        adjusted: wilsonLower(r.finishes, r.starts),
        band: lengthBand(r.durationSec),
        lastPlayedMs: r.lastPlayedMs,
        ranked: r.starts >= MIN_STARTS,
      }));

      // Band crowns: best adjusted rate per band among ranked tracks;
      // ties go to the most recently logged track (wiring-spec note).
      const crownByBand = new Map<string, (typeof enriched)[number]>();
      for (const t of enriched) {
        if (!t.ranked) continue;
        const cur = crownByBand.get(t.band);
        if (
          !cur ||
          t.adjusted > cur.adjusted ||
          (t.adjusted === cur.adjusted && t.lastPlayedMs > cur.lastPlayedMs)
        ) {
          crownByBand.set(t.band, t);
        }
      }
      const crownedTitles = new Set(
        [...crownByBand.values()].map((t) => t.title),
      );

      const ranked = enriched
        .filter((t) => t.ranked)
        .sort(
          (a, b) =>
            b.adjusted - a.adjusted ||
            b.finishes - a.finishes ||
            b.lastPlayedMs - a.lastPlayedMs,
        );
      const unranked = enriched
        .filter((t) => !t.ranked)
        .sort((a, b) => b.starts - a.starts || b.lastPlayedMs - a.lastPlayedMs);

      const out = [
        ...ranked.map((t, i) => ({ ...t, rank: i + 1 })),
        ...unranked.map((t) => ({ ...t, rank: null })),
      ];

      return {
        allowed: true,
        tracks: out.map((t) => ({
          rank: t.rank,
          title: t.title,
          project: t.project,
          durationSec: t.durationSec,
          starts: t.starts,
          finishes: t.finishes,
          skips: t.skips,
          pct: t.pct,
          adjusted: Math.round(t.adjusted * 1000) / 1000,
          band: t.band,
          crowned: crownedTitles.has(t.title),
        })),
        totals: {
          tracks: rows.length,
          starts: rows.reduce((s, r) => s + r.starts, 0),
        },
      };
    },
  }),

  deletePlay: defineAction({
    description:
      "Removes one of the signed-in listener's own plays (mis-log repair) and backs its points and day aggregates out of their totals.",
    request: z.object({
      token: z.string().min(1),
      playId: z.number().int().positive(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) {
        return { ok: false, error: "Not signed in." };
      }
      const rows = await db
        .select()
        .from(schema.plays)
        .where(eq(schema.plays.id, args.playId))
        .limit(1);
      const play = rows[0];
      if (!play || play.listenerId !== listener.id) {
        return { ok: false, error: "That play isn't yours to remove." };
      }
      const state = await ensureState(db, listener.id);

      await db.delete(schema.plays).where(eq(schema.plays.id, play.id));

      // Back the play out of the day aggregate.
      const dayRows = await db
        .select()
        .from(schema.listenerDays)
        .where(
          and(
            eq(schema.listenerDays.listenerId, listener.id),
            eq(schema.listenerDays.dayKey, play.dayKey),
          ),
        )
        .limit(1);
      const day = dayRows[0];
      if (day) {
        await db
          .update(schema.listenerDays)
          .set({
            creditedSec: Math.max(0, day.creditedSec - play.creditedSec),
            eligibleSec: Math.max(0, day.eligibleSec - play.eligibleSec),
            finishes: Math.max(0, day.finishes - play.finished),
          })
          .where(
            and(
              eq(schema.listenerDays.listenerId, listener.id),
              eq(schema.listenerDays.dayKey, play.dayKey),
            ),
          );
      }

      // Back the play out of score state. Minute points are re-derived
      // from the reduced eligible total so future deltas stay exact;
      // milestone bonuses already banked are not clawed back.
      const newEligibleTotal = Math.max(
        0,
        state.eligibleSecTotal - play.eligibleSec,
      );
      const newMinutePoints = round2(newEligibleTotal / 60);
      const minutePart = Math.max(0, round2(state.minutePoints - newMinutePoints));
      const bonusPart = Math.max(0, round2(play.points - minutePart));
      await db
        .update(schema.listenerState)
        .set({
          score: Math.max(0, round2(state.score - minutePart - bonusPart)),
          eligibleSecTotal: newEligibleTotal,
          minutePoints: newMinutePoints,
        })
        .where(eq(schema.listenerState.listenerId, listener.id));

      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  toggleFavorite: defineAction({
    description:
      "Hearts or unhearts a track for the signed-in listener. Purely personal: favorites never touch score, state, or plays.",
    request: z.object({
      token: z.string().min(1).max(512),
      trackTitle: z.string().min(1).max(500),
      project: z.string().min(1).max(500),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      hearted: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) {
        return { ok: false, error: "Not signed in.", hearted: false };
      }
      const where = and(
        eq(schema.favorites.listenerId, listener.id),
        eq(schema.favorites.trackTitle, args.trackTitle),
        eq(schema.favorites.project, args.project),
      );
      const existing = await db
        .select()
        .from(schema.favorites)
        .where(where)
        .limit(1);
      if (existing[0]) {
        await db.delete(schema.favorites).where(where);
        ctx.invalidateQueries();
        return { ok: true, error: null, hearted: false };
      }
      await db.insert(schema.favorites).values({
        listenerId: listener.id,
        trackTitle: args.trackTitle,
        project: args.project,
      });
      ctx.invalidateQueries();
      return { ok: true, error: null, hearted: true };
    },
  }),

  getHeartsToday: defineAction({
    description:
      "Public counter: how many hearts were given on the given day, site-wide. 'Today' follows the same day-key convention as getMyRoad (DAY_KEY_RE-validated key, dayMs UTC boundaries). Returns only the count — never who hearted what.",
    request: z.object({
      todayKey: z.string().max(10),
    }),
    response: z.object({
      ok: z.literal(true),
      count: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const todayKey = DAY_KEY_RE.test(args.todayKey)
        ? args.todayKey
        : keyFromMs(Date.now());
      const start = dayMs(todayKey);
      const rows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.favorites)
        .where(
          and(
            gte(schema.favorites.createdAt, new Date(start)),
            lt(schema.favorites.createdAt, new Date(start + 864e5)),
          ),
        );
      return { ok: true as const, count: rows[0]?.n ?? 0 };
    },
  }),

  getPlaylists: defineAction({
    description: "The signed-in listener's playlists with their tracks, oldest list first, tracks in add order.",
    request: z.object({ token: z.string().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable(), playlists: z.array(z.object({ id: z.number(), name: z.string(), tracks: z.array(z.object({ trackTitle: z.string(), project: z.string() })) })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in.", playlists: [] };
      const lists = await db.select().from(schema.playlists).where(eq(schema.playlists.listenerId, listener.id)).orderBy(asc(schema.playlists.id));
      const out = [];
      for (const l of lists) {
        const items = await db.select().from(schema.playlistItems).where(eq(schema.playlistItems.playlistId, l.id)).orderBy(asc(schema.playlistItems.id));
        out.push({ id: l.id, name: l.name, tracks: items.map(i => ({ trackTitle: i.trackTitle, project: i.project })) });
      }
      return { ok: true, error: null, playlists: out };
    },
  }),

  createPlaylist: defineAction({
    description: "Creates a named playlist for the signed-in listener, optionally seeded with one track.",
    request: z.object({ token: z.string().min(1), name: z.string().trim().min(1).max(80), trackTitle: z.string().max(500).optional(), project: z.string().max(500).optional() }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable(), id: z.number().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in.", id: null };
      const rows = await db.insert(schema.playlists).values({ listenerId: listener.id, name: args.name }).returning({ id: schema.playlists.id });
      const id = rows[0]?.id ?? null;
      if (id && args.trackTitle && args.project) await db.insert(schema.playlistItems).values({ playlistId: id, trackTitle: args.trackTitle, project: args.project });
      ctx.invalidateQueries();
      return { ok: true, error: null, id };
    },
  }),

  renamePlaylist: defineAction({
    description: "Renames one of the signed-in listener's playlists.",
    request: z.object({ token: z.string().min(1), id: z.number().int(), name: z.string().trim().min(1).max(80) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in." };
      await db.update(schema.playlists).set({ name: args.name }).where(and(eq(schema.playlists.id, args.id), eq(schema.playlists.listenerId, listener.id)));
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  deletePlaylist: defineAction({
    description: "Deletes one of the signed-in listener's playlists and its tracks.",
    request: z.object({ token: z.string().min(1), id: z.number().int() }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in." };
      const own = await db.select().from(schema.playlists).where(and(eq(schema.playlists.id, args.id), eq(schema.playlists.listenerId, listener.id))).limit(1);
      if (!own[0]) return { ok: false, error: "No such playlist." };
      await db.delete(schema.playlistItems).where(eq(schema.playlistItems.playlistId, args.id));
      await db.delete(schema.playlists).where(eq(schema.playlists.id, args.id));
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  addToPlaylist: defineAction({
    description: "Adds a track to one of the signed-in listener's playlists. Adding a track already on the list is a no-op.",
    request: z.object({ token: z.string().min(1), id: z.number().int(), trackTitle: z.string().min(1).max(500), project: z.string().min(1).max(500) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable(), added: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in.", added: false };
      const own = await db.select().from(schema.playlists).where(and(eq(schema.playlists.id, args.id), eq(schema.playlists.listenerId, listener.id))).limit(1);
      if (!own[0]) return { ok: false, error: "No such playlist.", added: false };
      const dup = await db.select().from(schema.playlistItems).where(and(eq(schema.playlistItems.playlistId, args.id), eq(schema.playlistItems.trackTitle, args.trackTitle), eq(schema.playlistItems.project, args.project))).limit(1);
      if (dup[0]) return { ok: true, error: null, added: false };
      await db.insert(schema.playlistItems).values({ playlistId: args.id, trackTitle: args.trackTitle, project: args.project });
      ctx.invalidateQueries();
      return { ok: true, error: null, added: true };
    },
  }),

  removeFromPlaylist: defineAction({
    description: "Removes a track from one of the signed-in listener's playlists.",
    request: z.object({ token: z.string().min(1), id: z.number().int(), trackTitle: z.string().min(1).max(500), project: z.string().min(1).max(500) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener) return { ok: false, error: "Not signed in." };
      const own = await db.select().from(schema.playlists).where(and(eq(schema.playlists.id, args.id), eq(schema.playlists.listenerId, listener.id))).limit(1);
      if (!own[0]) return { ok: false, error: "No such playlist." };
      await db.delete(schema.playlistItems).where(and(eq(schema.playlistItems.playlistId, args.id), eq(schema.playlistItems.trackTitle, args.trackTitle), eq(schema.playlistItems.project, args.project)));
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),


  recomputeListener: defineAction({
    description:
      "Owner maintenance (nerf engine): replays the named listener's stored plays under the current scoring rules and rewrites their score. Gated by the listener's public !code, which rotates that listener's sessions.",
    request: z.object({
      token: z.string().min(1),
      code: z.string().min(1).max(64),
      catalogSize: z.number().int().min(1).max(100000),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      listener: z.string().nullable(),
      oldScore: z.number().nullable(),
      newScore: z.number().nullable(),
      plays: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await resolveListener(db, args.token);
      if (!me) {
        return { ok: false, error: "Not signed in.", listener: null, oldScore: null, newScore: null, plays: null };
      }
      const targets = await db
        .select()
        .from(schema.listeners)
        .where(eq(schema.listeners.code, args.code))
        .limit(1);
      const target = targets[0];
      if (!target) {
        return { ok: false, error: "No listener carries that !code.", listener: null, oldScore: null, newScore: null, plays: null };
      }
      const before = await ensureState(db, target.id);
      const oldScore = before.score;
      const result = await recomputeListenerTotals(db, target.id, args.catalogSize);
      const sessions = await db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(eq(schema.sessions.listenerId, target.id));
      if (sessions.length > 0) {
        await db.delete(schema.sessions).where(
          inArray(schema.sessions.id, sessions.map((s) => s.id)),
        );
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        error: null,
        listener: target.name,
        oldScore,
        newScore: result.score,
        plays: result.plays,
      };
    },
  }),

  setBugHunter: defineAction({
    description:
      "Operators only: grants or removes a listener's bug-hunter flair (the little pixel bug beside their name). Granted, never claimed; no session is rotated.",
    request: z.object({
      token: z.string().min(1),
      code: z.string().min(1).max(64),
      on: z.boolean(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      listener: z.string().nullable(),
      bugHunter: z.boolean().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await resolveListener(db, args.token);
      if (!me) {
        return { ok: false, error: "Not signed in.", listener: null, bugHunter: null };
      }
      if (!OPERATOR_CODES.includes(me.code)) {
        return { ok: false, error: "Only the operators can grant the bug.", listener: null, bugHunter: null };
      }
      const targets = await db
        .select()
        .from(schema.listeners)
        .where(eq(schema.listeners.code, args.code))
        .limit(1);
      const target = targets[0];
      if (!target) {
        return { ok: false, error: "No listener carries that !code.", listener: null, bugHunter: null };
      }
      await db
        .update(schema.listeners)
        .set({ bugHunter: args.on ? 1 : 0 })
        .where(eq(schema.listeners.id, target.id));
      ctx.invalidateQueries();
      return { ok: true, error: null, listener: target.name, bugHunter: args.on };
    },
  }),

  setBuilder: defineAction({
    description:
      "Operators only: grants or removes a listener's Builder flair (the little pixel hammer beside their name), for listeners whose suggested site update actually shipped. Granted, never claimed; no session is rotated.",
    request: z.object({
            token: z.string().min(1),
      code: z.string().min(1).max(64),
      on: z.boolean(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      listener: z.string().nullable(),
      builder: z.boolean().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await resolveListener(db, args.token);
      if (!me) {
        return { ok: false, error: "Not signed in.", listener: null, builder: null };
      }
      if (!OPERATOR_CODES.includes(me.code)) {
        return { ok: false, error: "Only the operators can grant the hammer.", listener: null, builder: null };
      }
      const targets = await db
        .select()
        .from(schema.listeners)
        .where(eq(schema.listeners.code, args.code))
        .limit(1);
      const target = targets[0];
      if (!target) {
        return { ok: false, error: "No listener carries that !code.", listener: null, builder: null };
      }
      await db
        .update(schema.listeners)
        .set({ builder: args.on ? 1 : 0 })
        .where(eq(schema.listeners.id, target.id));
      ctx.invalidateQueries();
      return { ok: true, error: null, listener: target.name, builder: args.on };
    },
  }),

  reportCrash: defineAction({
    description:
      "Files an anonymous crash report from the player's flight recorder. No token, no identity: the payload is machine facts only (coarse UA family + the event ring). Rows older than 30 days are purged on every write.",
    request: z.object({
      uaFamily: z.string().min(1).max(120),
      diedAt: z.number().int().nonnegative(),
      events: z.array(z.record(z.string(), z.unknown())).max(200),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .delete(schema.crashReports)
        .where(lt(schema.crashReports.receivedAt, cutoff));
      await db.insert(schema.crashReports).values({
        uaFamily: args.uaFamily,
        diedAt: args.diedAt,
        payload: JSON.stringify(args.events),
      });
      return { ok: true };
    },
  }),

  getCrashReports: defineAction({
    description:
      "Returns recent anonymous crash reports for the operators only (same door as the track board). Reports carry no listener identity and are never used to identify anyone.",
    request: z.object({ token: z.string().min(1) }),
    response: z.object({
      allowed: z.boolean(),
      total: z.number(),
      reports: z.array(
        z.object({
          id: z.number(),
          receivedAt: z.string(),
          uaFamily: z.string(),
          diedAt: z.number(),
          eventCount: z.number(),
          lastEvent: z.string(),
          lastTrack: z.string(),
          lastCt: z.number(),
          lastDur: z.number(),
          events: z.array(z.record(z.string(), z.unknown())),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const listener = await resolveListener(db, args.token);
      if (!listener || !OPERATOR_CODES.includes(listener.code)) {
        return { allowed: false, total: 0, reports: [] };
      }
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .delete(schema.crashReports)
        .where(lt(schema.crashReports.receivedAt, cutoff));
      const all = await db
        .select({ id: schema.crashReports.id })
        .from(schema.crashReports);
      const rows = await db
        .select()
        .from(schema.crashReports)
        .orderBy(desc(schema.crashReports.id))
        .limit(20);
      return {
        allowed: true,
        total: all.length,
        reports: rows.map((r) => {
          let events: Record<string, unknown>[] = [];
          try {
            const parsed = JSON.parse(r.payload) as unknown;
            if (Array.isArray(parsed)) {
              events = parsed as Record<string, unknown>[];
            }
          } catch {
            events = [];
          }
          const last = events[events.length - 1] ?? {};
          return {
            id: r.id,
            receivedAt: r.receivedAt.toISOString(),
            uaFamily: r.uaFamily,
            diedAt: r.diedAt,
            eventCount: events.length,
            lastEvent: typeof last.e === "string" ? last.e : "",
            lastTrack: typeof last.track === "string" ? last.track : "",
            lastCt: typeof last.ct === "number" ? last.ct : 0,
            lastDur: typeof last.dur === "number" ? last.dur : 0,
            events,
          };
        }),
      };
    },
  }),

  getHistory: defineAction({
    description:
      "Returns the board's HISTORY feed: the current reign pinned on top, then one merged stream of headlines, newest first — crossings (every pass on the board, re-derived from the plays ledger by replay) and site updates (posted by the operators), capped at the latest 50. The same response also carries the latest site updates as their own list (updates), so the SITE UPDATES tab reads them in their own right and crossings can never crowd them out of the capped stream. Public, like the board itself.",
    request: z.object({}),
    response: z.object({
      reign: z
        .object({
          name: z.string(),
          code: z.string(),
          sinceMs: z.number(),
        })
        .nullable(),
      items: z.array(
        z.object({
          kind: z.enum(["crossing", "update"]),
          id: z.number().nullable(),
          atMs: z.number(),
          text: z.string(),
          crown: z.boolean(),
          topTen: z.boolean(),
          crosserName: z.string().nullable(),
          crossedNames: z.array(z.string()),
          newRank: z.number().nullable(),
          oldRank: z.number().nullable(),
        }),
      ),
      updates: z.array(
        z.object({
          kind: z.enum(["crossing", "update"]),
          id: z.number().nullable(),
          atMs: z.number(),
          text: z.string(),
          crown: z.boolean(),
          topTen: z.boolean(),
          crosserName: z.string().nullable(),
          crossedNames: z.array(z.string()),
          newRank: z.number().nullable(),
          oldRank: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.listeners);
      const byId = new Map(all.map((l) => [l.id, l]));

      // The pinned reign: whoever holds № 1 now, and since when — read
      // off the same replay getBoard consumes, never stored.
      const reigns = await reignsById(db);
      let reign: { name: string; code: string; sinceMs: number } | null =
        null;
      for (const l of all) {
        const since = reigns.get(l.id)?.reignSinceMs ?? 0;
        if (since > 0) {
          reign = { name: l.name, code: l.code, sinceMs: since };
          break;
        }
      }

      // Crossings: full replay (rank state must be right at every
      // step), keeping only the newest stretch — the merged cap shows
      // the latest 50 items, so crossings older than the newest few
      // hundred can never surface once updates interleave.
      const crossPlays = await db
        .select({
          listenerId: schema.plays.listenerId,
          points: schema.plays.points,
          finished: schema.plays.finished,
          playedAt: schema.plays.playedAt,
          id: schema.plays.id,
        })
        .from(schema.plays)
        .orderBy(asc(schema.plays.playedAt), asc(schema.plays.id));
      const crossings = computeCrossings(
        crossPlays.map((p) => ({
          listenerId: p.listenerId,
          points: p.points,
          finished: p.finished,
          playedAtMs: p.playedAt.getTime(),
        })),
        new Map(all.map((l) => [l.id, l.createdAt.getTime()])),
      ).slice(-200);

      const updates = await db
        .select()
        .from(schema.siteUpdates)
        .orderBy(desc(schema.siteUpdates.id))
        .limit(100);

      type Item = {
        kind: "crossing" | "update";
        id: number | null;
        atMs: number;
        text: string;
        crown: boolean;
        topTen: boolean;
        crosserName: string | null;
        crossedNames: string[];
        newRank: number | null;
        oldRank: number | null;
        seq: number;
      };
      const items: Item[] = [];
      // One play that jumps several listeners is one jump: group the
      // pairs a single play minted (same crosser, same landing time,
      // same climb, consecutive in the replay) into one headline
      // naming everyone passed, instead of one line per listener all
      // stamped with the same rank.
      for (let i = 0; i < crossings.length; i++) {
        const first = crossings[i]!;
        const crosser = byId.get(first.crosserId);
        if (!crosser) continue;
        const group = [first];
        while (
          i + 1 < crossings.length &&
          crossings[i + 1]!.crosserId === first.crosserId &&
          crossings[i + 1]!.atMs === first.atMs &&
          crossings[i + 1]!.newRank === first.newRank &&
          crossings[i + 1]!.oldRank === first.oldRank
        ) {
          group.push(crossings[++i]!);
        }
        const crossedNames: string[] = [];
        for (const ev of group) {
          const crossed = byId.get(ev.crossedId);
          if (crossed) crossedNames.push(crossed.name);
        }
        if (crossedNames.length === 0) continue;
        items.push({
          kind: "crossing",
          id: null,
          atMs: first.atMs,
          text:
            crossedNames.length === 1
              ? crossingHeadline(first, crosser.name, crossedNames[0]!)
              : crossingGroupHeadline(first, crosser.name, crossedNames),
          crown: first.newRank === 1,
          topTen: first.newRank <= 10,
          crosserName: crosser.name,
          crossedNames,
          newRank: first.newRank,
          oldRank: first.oldRank,
          seq: group[group.length - 1]!.seq,
        });
      }
      // The updates in their own right, newest first (the query above
      // already reads them id-desc). They join the merged stream below
      // AND go back as their own list: the merged cap is 50 items and
      // crossings mint far faster than updates land, so an update
      // falls out of the stream within hours while its row lives on.
      const seenHeadlines = new Set<string>();
      const updateItems: Item[] = [...updates]
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
        )
        .filter((u) => {
          const key = normalizeHeadline(u.text);
          if (seenHeadlines.has(key)) return false;
          seenHeadlines.add(key);
          return true;
        })
        .map((u) => ({
        kind: "update",
        id: u.id,
        atMs: u.createdAt.getTime(),
        text: u.text,
        crown: false,
        topTen: false,
        crosserName: null,
        crossedNames: [],
        newRank: null,
        oldRank: null,
        seq: u.id,
      }));
      items.push(...updateItems);
      // Newest first; a dead tie goes to the operator's word, then to
      // the later sequence — deterministic on every read.
      items.sort(
        (a, b) =>
          b.atMs - a.atMs ||
          (a.kind === b.kind ? 0 : a.kind === "update" ? -1 : 1) ||
          b.seq - a.seq,
      );
      return {
        reign,
        items: items.slice(0, 50).map(({ seq: _seq, ...rest }) => rest),
        updates: updateItems
          .slice(0, 50)
          .map(({ seq: _seq, ...rest }) => rest),
      };
    },
  }),

  postSiteUpdate: defineAction({
    description:
      "Operators only: posts a one-line site update into the board's HISTORY feed. The operator's words are the headline, verbatim.",
    request: z.object({
      token: z.string().min(1),
      text: z.string().min(1).max(280),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      id: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await resolveListener(db, args.token);
      if (!me) {
        return { ok: false, error: "Not signed in.", id: null };
      }
      if (!OPERATOR_CODES.includes(me.code)) {
        return {
          ok: false,
          error: "Only the operators can post to the history.",
          id: null,
        };
      }
      const text = args.text.trim();
      if (!text) {
        return { ok: false, error: "Say something first.", id: null };
      }
      const duplicate = await findSiteUpdateByHeadline(db, text);
      if (duplicate) {
        return { ok: true, error: null, id: duplicate.id };
      }
      const inserted = await db
        .insert(schema.siteUpdates)
        .values({ text })
        .returning({ id: schema.siteUpdates.id });
      ctx.invalidateQueries();
      return { ok: true, error: null, id: inserted[0]?.id ?? null };
    },
  }),

  deleteSiteUpdate: defineAction({
    description:
      "Operators only: takes a site update back out of the HISTORY feed.",
    request: z.object({
      token: z.string().min(1),
      id: z.number().int().positive(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await resolveListener(db, args.token);
      if (!me) {
        return { ok: false, error: "Not signed in." };
      }
      if (!OPERATOR_CODES.includes(me.code)) {
        return {
          ok: false,
          error: "Only the operators can post to the history.",
        };
      }
      const deleted = await db
        .delete(schema.siteUpdates)
        .where(eq(schema.siteUpdates.id, args.id))
        .returning({ id: schema.siteUpdates.id });
      if (deleted.length === 0) {
        return { ok: false, error: "No update carries that number." };
      }
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  ingestSiteUpdate: defineAction({
    description:
      "Machine-only: the deploy pipeline posts a ship's own headline into the HISTORY feed. Authorized by the SITE_UPDATE_INGEST_KEY env secret, never by a listener session. It can only INSERT one site_updates row, deduplicated on sourceRef (the source commit's SHA) — a repeat ingest of the same commit is a no-op. It cannot delete or touch anything else.",
    request: z.object({
      key: z.string().min(1),
      text: z.string().min(1).max(280),
      atMs: z.number().int().positive(),
      sourceRef: z.string().min(1).max(128),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      id: z.number().nullable(),
      deduped: z.boolean(),
    }),
    async handler(ctx, args) {
      // Constant-time key check: compare SHA-256 digests so neither
      // the key's length nor a matching prefix leaks through timing.
      const expected = process.env.SITE_UPDATE_INGEST_KEY ?? "";
      const digest = (s: string) =>
        createHash("sha256").update(s, "utf8").digest();
      if (
        !expected ||
        !timingSafeEqual(digest(args.key), digest(expected))
      ) {
        return {
          ok: false,
          error: "That key doesn't open this door.",
          id: null,
          deduped: false,
        };
      }
      const text = args.text.trim();
      if (!text) {
        return {
          ok: false,
          error: "Say something first.",
          id: null,
          deduped: false,
        };
      }
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.siteUpdates.id })
        .from(schema.siteUpdates)
        .where(eq(schema.siteUpdates.sourceRef, args.sourceRef))
        .limit(1);
      if (existing.length > 0) {
        return {
          ok: true,
          error: null,
          id: existing[0]?.id ?? null,
          deduped: true,
        };
      }
      // Same words, new commit: still a duplicate headline. Several
      // ships in a row carrying one Headline trailer say it once.
      const duplicate = await findSiteUpdateByHeadline(db, text);
      if (duplicate) {
        return { ok: true, error: null, id: duplicate.id, deduped: true };
      }
      try {
        const inserted = await db
          .insert(schema.siteUpdates)
          .values({
            text,
            createdAt: new Date(args.atMs),
            sourceRef: args.sourceRef,
          })
          .returning({ id: schema.siteUpdates.id });
        ctx.invalidateQueries();
        return {
          ok: true,
          error: null,
          id: inserted[0]?.id ?? null,
          deduped: false,
        };
      } catch {
        // The unique index on source_ref fired: a twin ingest landed
        // first. That is the dedupe working, not a failure.
        const row = await db
          .select({ id: schema.siteUpdates.id })
          .from(schema.siteUpdates)
          .where(eq(schema.siteUpdates.sourceRef, args.sourceRef))
          .limit(1);
        if (row.length > 0) {
          return {
            ok: true,
            error: null,
            id: row[0]?.id ?? null,
            deduped: true,
          };
        }
        return {
          ok: false,
          error: "The update didn't land. Try again.",
          id: null,
          deduped: false,
        };
      }
    },
  }),
} satisfies ActionsModule;
