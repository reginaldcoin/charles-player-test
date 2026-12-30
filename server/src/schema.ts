// Drizzle schema for the Charles Hamilton Player — THE LISTENERS board.
//
// Identity (tripcode-style, per the 2026-11-07 wiring spec + research
// corrections): a listener row stores a display name, a RANDOM public
// !code assigned at claim time (never derived from the password), and a
// slow-KDF verification hash of the password (Argon2id where the runtime
// offers it, scrypt otherwise — the algo is stored beside the hash).
// Session tokens are random; only their SHA-256 hash is stored.

import {
integer,
primaryKey,
real,
sqliteTable,
text,
} from "drizzle-orm/sqlite-core";

export const listeners = sqliteTable("listeners", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  // Lowercased, trimmed lookup key — names are unique case-insensitively.
  nameKey: text("name_key").notNull().unique(),
  // Public !code shown beside the name. Random at claim time.
  code: text("code").notNull(),
  // Bug-hunter flair: 1 when the operators have granted the pixel bug.
  bugHunter: integer("bug_hunter").notNull().default(0),
  // Builder flair: 1 when the operators have granted the pixel hammer
  // (earned by suggesting a site update that actually shipped).
  builder: integer("builder").notNull().default(0),
  // Guest flag: 1 for a guest account — a real listener row the player
  // itself opened for a visitor who never claimed a name. The name is
  // "Guest N" (N in minting order, from Guest 1) and the password hash
  // belongs to a random secret nobody knows, so no credential can ever
  // sign a guest in; claiming a name converts the row in place.
  isGuest: integer("is_guest").notNull().default(0),
  pwHash: text("pw_hash").notNull(),
  pwAlgo: text("pw_algo").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// The guest numbering counter: a single row (id 1) holding the next
// Guest N to mint. It exists because a converted guest's number must
// never be handed out again, and once the row takes a real name the
// number is nowhere else recorded.
export const guestCounter = sqliteTable("guest_counter", {
  id: integer("id").primaryKey(),
  nextN: integer("next_n").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  listenerId: integer("listener_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const plays = sqliteTable("plays", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  listenerId: integer("listener_id").notNull(),
  // Client-side listening-session id (for the 60-minute session bonus).
  sessionId: text("session_id").notNull(),
  trackTitle: text("track_title").notNull(),
  project: text("project").notNull(),
  durationSec: real("duration_sec").notNull(),
  // What the audio clock actually accumulated.
  listenedSec: real("listened_sec").notNull(),
  // listenedSec after the plausibility clamp (wall-clock overlap rule).
  creditedSec: real("credited_sec").notNull(),
  // Portion of creditedSec that fell inside the 8h/day score cap.
  eligibleSec: real("eligible_sec").notNull(),
  finished: integer("finished").notNull(), // 0 | 1 (>=90% or natural end)
  naturalEnd: integer("natural_end").notNull(), // 0 | 1
  // Fractional: minute points accrue at eligibleSec/60, so a 90s play
  // earns exactly 1.50 minute points. Stored as REAL (hundredths-clean).
  points: real("points").notNull(),
  // Listener-local calendar day (client clock) for cap + streak math.
  dayKey: text("day_key").notNull(),
  // ISO week key (server clock) for first-listen-this-week.
  weekKey: text("week_key").notNull(),
  // Server receipt time = the moment the play ended.
  playedAt: integer("played_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Per-listener, per-day aggregates: cap accounting + streak source.
export const listenerDays = sqliteTable(
  "listener_days",
  {
    listenerId: integer("listener_id").notNull(),
    dayKey: text("day_key").notNull(),
    creditedSec: real("credited_sec").notNull().default(0),
    eligibleSec: real("eligible_sec").notNull().default(0),
    finishes: integer("finishes").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.listenerId, t.dayKey] })],
);

// Running score state per listener (bonus bookkeeping that can't be
// re-derived cheaply from plays alone).
export const listenerState = sqliteTable("listener_state", {
  listenerId: integer("listener_id").primaryKey(),
  score: real("score").notNull().default(0),
  eligibleSecTotal: real("eligible_sec_total").notNull().default(0),
  minutePoints: real("minute_points").notNull().default(0),
  lastPlayEndMs: integer("last_play_end_ms").notNull().default(0),
  // Reporting-window allowance (seconds) for the plausibility clamp:
  // how much not-yet-elapsed listening this listener may still claim.
  // Refills 1:1 with real time up to the server-side maximum.
  windowCreditSec: real("window_credit_sec").notNull().default(300),
  sessionId: text("session_id").notNull().default(""),
  sessionSec: real("session_sec").notNull().default(0),
  sessionBonus: integer("session_bonus").notNull().default(0), // 0 | 1
  finishStreak: integer("finish_streak").notNull().default(0),
  // Bitmask of awarded catalog-depth thresholds (25/50/75/100%).
  depthMask: integer("depth_mask").notNull().default(0),
  longestStreak: integer("longest_streak").notNull().default(0),
});

// Anonymous crash reports (2026-11-11): the player's flight recorder
// files a session's death by itself on the next boot. Machine facts
// only — a coarse UA family and the event ring as JSON. There is NO
// listener column on this table, by design: nothing here ties a
// report to a person. Rows auto-expire 30 days after receipt.
export const crashReports = sqliteTable("crash_reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  receivedAt: integer("received_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  uaFamily: text("ua_family").notNull(),
  diedAt: integer("died_at").notNull(),
  payload: text("payload").notNull(),
});

// Site updates: one-line headlines the operators post from the back
// room into the board's HISTORY feed (ships, changes, notices). The
// operator's words are the headline, verbatim; the row's time is the
// headline's time. Crossings in the same feed are NOT stored — they
// are re-derived from the plays ledger on every read, exactly like
// reigns, so a re-judged record rewrites them too.
export const siteUpdates = sqliteTable("site_updates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  // Dedupe key for machine-ingested updates (GitHub deploys posting
  // their own headline): the source commit's SHA. NULL for updates an
  // operator posts by hand from the back room — SQLite unique indexes
  // treat NULLs as distinct, so hand-posted rows never collide.
  sourceRef: text("source_ref"),
});

// Hearts: a listener's favorited tracks, keyed exactly the way plays are
// logged (trackTitle + project). Purely personal — a heart never touches
// score, state, or plays.
export const favorites = sqliteTable(
  "favorites",
  {
    listenerId: integer("listener_id").notNull(),
    trackTitle: text("track_title").notNull(),
    project: text("project").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.listenerId, t.trackTitle, t.project] })],
);

// Playlists: a listener's own named lists. Hearts stay their own
// thing (favorites) and read as the first playlist in the UI.
export const playlists = sqliteTable("playlists", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  listenerId: integer("listener_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
export const playlistItems = sqliteTable("playlist_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  playlistId: integer("playlist_id").notNull(),
  trackTitle: text("track_title").notNull(),
  project: text("project").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
