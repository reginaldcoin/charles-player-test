// SIMULATION — sleep fix v2 + handoff cascade verification (2026-11-16).
//
// Part 1: faithful transcription of the pause listener's hidden-pause
// discrimination predicate (App.tsx, 2026-11-16): which pauses clear
// the playing flag (sacred) and which leave it standing (steal).
//
// Part 2: faithful transcription of handleTrackError's new decision
// flow: same-track retry episode (attempts, backoff, pending guard,
// lock-screen cancellation) and the spaced error advance. Timers are
// recorded, not run; the test drives the clock by hand.
//
// Run: bun run tmp/sim-playback-v2-2026-11-16.ts

let failures = 0;
function check(name: string, cond: boolean, detail: string) {
  if (cond) {
    console.log(`  PASS ${name} — ${detail}`);
  } else {
    failures++;
    console.log(`  FAIL ${name} — ${detail}`);
  }
}

// ------------------------------------------------------------------
// Part 1 — the discrimination predicate, transcribed.

function isHiddenSteal(
  visibility: string,
  isPlaying: boolean,
  now: number,
  msPauseStamp: number,
): boolean {
  return (
    visibility === "hidden" && isPlaying && now - msPauseStamp > 1500
  );
}

const T = 1_700_000_000_000;
check(
  "hidden bare pause is a steal",
  isHiddenSteal("hidden", true, T, 0) === true,
  "screen off, no Media Session stamp: the flag stands, episode may raise",
);
check(
  "hidden lock-screen pause is sacred",
  isHiddenSteal("hidden", true, T, T - 200) === false,
  "our own msaction stamp 200ms old: deliberate intent, flag clears",
);
check(
  "stamp ages out",
  isHiddenSteal("hidden", true, T, T - 1501) === true,
  "a stamp older than the 1.5s window no longer covers a later pause",
);
check(
  "visible bare pause is sacred",
  isHiddenSteal("visible", true, T, 0) === false,
  "the discrimination never reaches visible pauses",
);
check(
  "hidden pause while already paused is nothing",
  isHiddenSteal("hidden", false, T, 0) === false,
  "no playing claim, no episode",
);

// ------------------------------------------------------------------
// Part 2 — the error path state machine, transcribed.

interface Ep {
  track: number;
  attempts: number;
  at: number;
  pending: boolean;
}

class Deck {
  current = 7;
  ep: Ep | null = null;
  msPauseStamp = 0;
  lastErrAdvanceAt = 0;
  failStreak = 0;
  advances: number[] = [];
  retries: { track: number; at: number; backoff: number }[] = [];
  timers: { fireAt: number; fn: () => void }[] = [];
  now = T;

  schedule(delay: number, fn: () => void) {
    this.timers.push({ fireAt: this.now + delay, fn });
  }
  runDue() {
    const due = this.timers.filter((t) => t.fireAt <= this.now);
    this.timers = this.timers.filter((t) => t.fireAt > this.now);
    due.sort((a, b) => a.fireAt - b.fireAt).forEach((t) => t.fn());
  }

  // Transcription of handleTrackError (2026-11-16), with CATALOG
  // length and the burst-cap park abstracted: the park path is
  // unchanged production code and out of this sim's scope; the
  // advance records instead of loading.
  handleTrackError() {
    this.failStreak += 1;
    const idx = this.current;
    const ep =
      this.ep?.track === idx
        ? this.ep
        : { track: idx, attempts: 0, at: 0, pending: false };
    this.ep = ep;
    if (ep.pending) return;
    if (ep.attempts < 3) {
      ep.attempts += 1;
      ep.at = this.now;
      ep.pending = true;
      const BACKOFFS = [1200, 2500, 4500];
      const backoff =
        BACKOFFS[Math.min(ep.attempts - 1, BACKOFFS.length - 1)] ?? 1200;
      this.schedule(backoff, () => {
        ep.pending = false;
        if (this.current !== idx || this.ep !== ep) return;
        if (this.msPauseStamp >= ep.at) return;
        this.retries.push({ track: idx, at: this.now, backoff });
      });
      return;
    }
    const wait = Math.max(1200, this.lastErrAdvanceAt + 8000 - this.now);
    this.schedule(wait, () => {
      this.lastErrAdvanceAt = this.now;
      this.ep = null;
      this.advances.push(this.now);
    });
  }
}

// A dead network for ~9s: errors at 0, then each retry's reattach
// errors again as it fires. Expect: 3 same-track retries, no advance
// until the retry window is spent.
{
  const d = new Deck();
  d.handleTrackError(); // t=0: retry 1 scheduled (1.2s)
  d.now += 1200;
  d.runDue(); // retry 1 reattaches
  d.handleTrackError(); // it errored: retry 2 scheduled (2.5s)
  d.now += 2500;
  d.runDue(); // retry 2 reattaches
  d.handleTrackError(); // retry 3 scheduled (4.5s)
  d.now += 4500;
  d.runDue(); // retry 3 reattaches
  check(
    "handoff: three same-track retries before any advance",
    d.retries.length === 3 && d.advances.length === 0,
    `retries=${d.retries.length}, advances=${d.advances.length}`,
  );
  d.handleTrackError(); // retries spent: advance is scheduled
  d.now += 1200;
  d.runDue();
  check(
    "handoff: advance only after the retry window is spent",
    d.advances.length === 1,
    `advances=${d.advances.length} at +${d.advances[0] - T}ms`,
  );

  // The next track is also dead on arrival: even after its own full
  // retry window, its advance lands spaced from the first.
  d.current = 8;
  d.handleTrackError();
  d.now += 1200;
  d.runDue();
  d.handleTrackError();
  d.now += 2500;
  d.runDue();
  d.handleTrackError();
  d.now += 4500;
  d.runDue();
  d.handleTrackError(); // retries spent again
  d.now += 1200;
  d.runDue();
  check(
    "spacing: consecutive error advances never land close together",
    d.advances.length === 2 &&
      d.advances[1] - d.advances[0] >= 8000,
    `gap=${d.advances[1] - d.advances[0]}ms`,
  );
}

// The spacing floor binding directly: an episode already spent
// (its retries burned before a suspension) meets an error advance
// only 3s old. The old fixed 1200ms delay must NOT be enough.
{
  const d = new Deck();
  d.lastErrAdvanceAt = T - 3000;
  d.ep = { track: 7, attempts: 3, at: T - 60000, pending: false };
  d.handleTrackError(); // straight to the advance path
  d.now += 1200;
  d.runDue();
  check(
    "spacing floor: a fresh error cannot advance inside 8s of the last",
    d.advances.length === 0,
    `advances=${d.advances.length} at the old 1200ms delay`,
  );
  d.now += 3800; // 5000ms total: lastErrAdvanceAt + 8000 reached
  d.runDue();
  check(
    "spacing floor: the advance lands when the 8s mark passes",
    d.advances.length === 1 && d.advances[0] - (T - 3000) >= 8000,
    `gap=${d.advances[0] - (T - 3000)}ms`,
  );
}

// A pending retry swallows duplicate errors instead of stacking
// timers.
{
  const d = new Deck();
  d.handleTrackError();
  d.handleTrackError();
  d.handleTrackError();
  check(
    "pending guard: duplicate errors schedule one retry",
    d.timers.length === 1 && d.ep?.attempts === 1,
    `timers=${d.timers.length}, attempts=${d.ep?.attempts}`,
  );
}

// A lock-screen pause during the backoff cancels the retry.
{
  const d = new Deck();
  d.handleTrackError();
  d.msPauseStamp = d.now + 500; // he pauses from the lock screen
  d.now += 1200;
  d.runDue();
  check(
    "lock-screen pause cancels a pending retry",
    d.retries.length === 0,
    `retries=${d.retries.length}`,
  );
}

// A track change buries the episode: the pending retry stands down.
{
  const d = new Deck();
  d.handleTrackError();
  d.current = 9; // he skipped; loadTrack also nulls the episode
  d.ep = null;
  d.now += 1200;
  d.runDue();
  check(
    "track change stands a pending retry down",
    d.retries.length === 0,
    `retries=${d.retries.length}`,
  );
}

console.log(
  failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
