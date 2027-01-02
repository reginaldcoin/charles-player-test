import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import {
  createHeartToggleCore,
  type HeartArgs,
  type HeartToggleCore,
} from "./heartToggle";
import { ARTIST, CATALOG, canonicalProject, type CatalogTrack } from "./catalog";
import {
  decideAdvance,
  peekSetNext,
  shuffleRemaining,
  startPlaylist,
  startSet,
  SET_FULL_RANK,
  type QueueKind,
  type SetState,
} from "./setQueue";
import {
  isSongPath,
  songIndexFromPath,
  songPath,
} from "./songSlug";
import {
  isProjectPath,
  projectEntry as lookupProject,
  projectFromPath,
  projectPath,
  type ProjectEntry,
} from "./projectSlug";
import { storeUrlForProject } from "./storeLink";
import { judgeResume, RESUME_KEY, type ResumeSave } from "./resume";
import {
  recBoot,
  recEvent,
  recGoodbye,
  recHeartbeat,
  recTickGap,
  type FlightSnap,
} from "./recorder";
import { PixelSkull } from "./PixelSkull";
import { artworkFor } from "./mediaArtwork";
import { projectArtUrl } from "./projectArt";
import { APP_VERSION } from "./version";
import { chamIndices, chamLive, isChamProject } from "./cham";
import { useInstallPrompt } from "./pwa";
import { PlaylistsPanel, AddToPlaylistPicker, type PlaylistEntry } from "./Playlists";
import { LivePopup } from "./LivePopup";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}

/** Fractional points, hundredths — the live score's display precision. */
function fmtPts2(n: number): string {
  return (isFinite(n) ? n : 0).toFixed(2);
}

/** Fractional points, one decimal — standings rows. */
function fmtPts1(n: number): string {
  return (isFinite(n) ? n : 0).toFixed(1);
}

/** A reign's length in board words: the two largest units, nothing more. */
function fmtReign(ms: number): string {
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "under a minute";
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rem = mins % 60;
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (days > 0) return hours > 0 ? `${unit(days, "day")} ${unit(hours, "hour")}` : unit(days, "day");
  if (hours > 0) return rem > 0 ? `${unit(hours, "hour")} ${rem} min` : unit(hours, "hour");
  return `${mins} min`;
}

/** A headline's age in timeline words: "just now", "2h ago", "3d ago". */
function fmtAgo(atMs: number): string {
  const s = Math.max(0, Math.floor((Date.now() - atMs) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/** A listener's public !code, in classic tripcode green. */
function TripCode({ code }: { code: string }) {
  return <span className="trip">!{code}</span>;
}

/** Bug-hunter flair: a little pixel bug, granted by the operators. */
function BugGlyph() {
  const green = "#4ade80";
  const dark = "#14532d";
  return (
    <span title="Bug hunter" className="ml-1 inline-flex align-[-2px]">
      <svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden className="h-[13px] w-[13px]">
        <rect x="2" y="0" width="1" height="1" fill={green} />
        <rect x="7" y="0" width="1" height="1" fill={green} />
        <rect x="3" y="1" width="1" height="1" fill={green} />
        <rect x="6" y="1" width="1" height="1" fill={green} />
        <rect x="4" y="1" width="2" height="2" fill={green} />
        <rect x="1" y="4" width="2" height="1" fill={green} />
        <rect x="7" y="4" width="2" height="1" fill={green} />
        <rect x="1" y="6" width="2" height="1" fill={green} />
        <rect x="7" y="6" width="2" height="1" fill={green} />
        <rect x="1" y="8" width="2" height="1" fill={green} />
        <rect x="7" y="8" width="2" height="1" fill={green} />
        <rect x="3" y="3" width="4" height="6" fill={green} />
        <rect x="3" y="5" width="4" height="1" fill={dark} />
        <rect x="3" y="7" width="4" height="1" fill={dark} />
      </svg>
    </span>
  );
}

/** Builder flair: a little pixel claw hammer, granted by the operators
    to listeners whose suggested site update actually shipped. Silver
    head — bright striking face on the right, darker steel claw hooking
    down on the left — on a woody handle angled down like 🔨. */
function HammerGlyph() {
  const face = "#e5e7eb";
  const silver = "#c0c0c0";
  const steel = "#9ca3af";
  const wood = "#b08968";
  const darkWood = "#8a6844";
  return (
    <span title="Builder" className="ml-1 inline-flex align-[-2px]">
      <svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden className="h-[13px] w-[13px]">
        <rect x="1" y="0" width="2" height="1" fill={steel} />
        <rect x="0" y="1" width="2" height="1" fill={steel} />
        <rect x="0" y="2" width="1" height="2" fill={steel} />
        <rect x="0" y="4" width="2" height="1" fill={steel} />
        <rect x="4" y="3" width="2" height="1" fill={steel} />
        <rect x="3" y="0" width="5" height="1" fill={silver} />
        <rect x="2" y="1" width="6" height="1" fill={silver} />
        <rect x="2" y="2" width="6" height="1" fill={silver} />
        <rect x="7" y="3" width="1" height="1" fill={silver} />
        <rect x="8" y="1" width="1" height="3" fill={face} />
        <rect x="4" y="4" width="1" height="1" fill={wood} />
        <rect x="3" y="5" width="1" height="2" fill={wood} />
        <rect x="2" y="7" width="1" height="2" fill={wood} />
        <rect x="1" y="9" width="1" height="1" fill={wood} />
        <rect x="5" y="4" width="1" height="1" fill={darkWood} />
        <rect x="4" y="5" width="1" height="2" fill={darkWood} />
        <rect x="3" y="7" width="1" height="2" fill={darkWood} />
        <rect x="2" y="9" width="1" height="1" fill={darkWood} />
      </svg>
    </span>
  );
}

/** Champ flair: a little pixel crown in gold, worn by every listener
    who has held № 1 at any point. Derived from the reign record, never
    granted. */
function ChampGlyph() {
  const gold = "#ffd700";
  const dark = "#b8860b";
  return (
    <span title="Champ" className="ml-1 inline-flex align-[-2px]">
      <svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden className="h-[13px] w-[13px]">
        <rect x="1" y="2" width="1" height="4" fill={gold} />
        <rect x="4" y="2" width="2" height="4" fill={gold} />
        <rect x="8" y="2" width="1" height="4" fill={gold} />
        <rect x="1" y="6" width="8" height="2" fill={gold} />
        <rect x="4" y="6" width="2" height="1" fill={dark} />
      </svg>
    </span>
  );
}

/** Hourglass flair: a little pixel hourglass, worn by every listener who
    has logged one continuous session of 60+ minutes. Derived from the
    session record, never granted. */
function HourglassGlyph() {
  const glass = "#c084fc";
  const sand = "#b08968";
  return (
    <span title="Hourglass" className="ml-1 inline-flex align-[-2px]">
      <svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden className="h-[13px] w-[13px]">
        <rect x="2" y="1" width="6" height="1" fill={glass} />
        <rect x="2" y="8" width="6" height="1" fill={glass} />
        <rect x="2" y="2" width="1" height="2" fill={glass} />
        <rect x="7" y="2" width="1" height="2" fill={glass} />
        <rect x="3" y="4" width="1" height="1" fill={glass} />
        <rect x="6" y="4" width="1" height="1" fill={glass} />
        <rect x="3" y="5" width="1" height="1" fill={glass} />
        <rect x="6" y="5" width="1" height="1" fill={glass} />
        <rect x="2" y="6" width="1" height="2" fill={glass} />
        <rect x="7" y="6" width="1" height="2" fill={glass} />
        <rect x="3" y="2" width="4" height="1" fill={sand} />
        <rect x="4" y="3" width="2" height="1" fill={sand} />
        <rect x="4" y="4" width="1" height="2" fill={sand} />
        <rect x="4" y="6" width="2" height="1" fill={sand} />
        <rect x="3" y="7" width="4" height="1" fill={sand} />
      </svg>
    </span>
  );
}

/** Trailing 24 hours of points as 24 tiny pixel bars, oldest first.
    The chart is a data display, so it rides in the shared mini frame
    (.bar-frame) rather than sitting naked on the row or the poster. */
function DayBars({ bars }: { bars: number[] }) {
  const max = Math.max(0, ...bars);
  return (
    <span className="bar-frame">
    <svg
      viewBox="0 0 48 16"
      shapeRendering="crispEdges"
      aria-hidden
      className="h-[16px] w-[64px]"
    >
      {bars.map((v, i) =>
        v > 0 ? (
          <rect
            key={i}
            x={i * 2}
            y={16 - Math.max(2, Math.round((v / max) * 15))}
            width="1"
            height={Math.max(2, Math.round((v / max) * 15))}
            fill="#4ade80"
          />
        ) : (
          <rect
            key={i}
            x={i * 2}
            y="15"
            width="1"
            height="1"
            fill="var(--dim)"
            opacity="0.5"
          />
        ),
      )}
    </svg>
    </span>
  );
}

/** Presence: green heard from this hour, yellow quiet a while, red gone a day or more. */
function PresenceDot({ lastActiveMs }: { lastActiveMs: number }) {
  const age = lastActiveMs > 0 ? Date.now() - lastActiveMs : Infinity;
  const tier =
    age <= 3600_000
      ? { color: "#4ade80", label: "active this hour" }
      : age <= 24 * 3600_000
        ? { color: "var(--accent-yellow)", label: "quiet a while" }
        : { color: "#f87171", label: "gone a day or more" };
  return (
    <span
      title={tier.label}
      aria-label={tier.label}
      className="ml-2 inline-block h-[8px] w-[8px] shrink-0 self-center rounded-full"
      style={{ backgroundColor: tier.color }}
    />
  );
}

/**
 * The now-playing poster's title size, stepped down by title length.
 * Press Start 2P advances a full em per glyph, spaces included, so at
 * poster size a long title's longest unbroken token is wider than the
 * frame and the poster clips it mid-word. The size steps down as the
 * title grows, and the title itself wraps anywhere (see the h1), so
 * the whole title always fits its frame.
 */
function posterTitleSize(rawTitle: string | undefined): string {
  const len = (rawTitle ?? "").length;
  if (len <= 24) return "text-[30px] sm:text-[54px]";
  if (len <= 48) return "text-[24px] sm:text-[40px]";
  if (len <= 80) return "text-[16px] sm:text-[26px]";
  return "text-[15px] sm:text-[24px]";
}

/** Charles's birthday: November 10, viewer-local. */
function isCharlesBirthday(d: Date): boolean {
  return d.getMonth() === 10 && d.getDate() === 10;
}

/** The logo: the bowskull on the pixel system, living in the
 *  masthead. It comes back the way it left: when the player is
 *  entered, its pixels fly in and settle, and from then on it runs
 *  its slow cycle, dissolving away and reassembling every so often.
 *  Decorative. */
function Logo({ entered }: { entered: boolean }) {
  return (
    <PixelSkull
      grid={44}
      assemble={entered}
      cycle={false}
      className="h-[44px] w-[44px] shrink-0"
    />
  );
}

/** The now-playing project's cover art from the archive, where the
 *  archive has one; the bowskull holds the frame where it doesn't,
 *  and takes it back if the art fails to load. */
function ProjectArt({ project }: { project: string }) {
  const [broken, setBroken] = useState(false);
  const url = projectArtUrl(project);
  if (!url || broken) {
    return (
      <div className="flex h-20 w-20 shrink-0 items-center justify-center border-2 border-[var(--border)] sm:h-24 sm:w-24">
        <PixelSkull grid={44} className="h-12 w-12 sm:h-14 sm:w-14" />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      onError={() => setBroken(true)}
      className="h-20 w-20 shrink-0 border-2 border-[var(--border)] object-cover sm:h-24 sm:w-24"
    />
  );
}

/** The start screen: the first thing every fresh startup shows — a white
 *  field, the house mark, and one call to action, with ZONE 00 riding
 *  the top right. The whole screen is the button (the same full-area
 *  tap target the PLAY veil used): PRESS START is the user gesture
 *  that lets playback begin, so it doubles as the audio unlock gate.
 *  The press plays the bowskull's pixel dissolve first, then the
 *  screen hands over to the player. The build version, read from
 *  package.json, rides the bottom edge in the house pink. */
/** Countdown to the #cHam drop: Dec 25, 2026, 9am EST (14:00 UTC). */
const CHAM_DROP_MS = Date.UTC(2026, 11, 25, 14, 0, 0);
function useChamCountdown(): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, CHAM_DROP_MS - now);
  const d = Math.floor(left / 86400000);
  const h = Math.floor(left / 3600000) % 24;
  const m = Math.floor(left / 60000) % 60;
  const sec = Math.floor(left / 1000) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d}D ${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/** INSTALL APP on the start screen (2026-12-25): a listener asked for
 *  a real app on the phone. Tapping ALWAYS opens the install window
 *  (2026-12-26, Doucet: nobody should have to guess what happens
 *  next). Android/desktop Chrome get one big INSTALL NOW button
 *  inside the window that fires the native prompt, with manual
 *  menu steps as the fallback. iPhone has no prompt to fire and no
 *  one-tap install exists there, so the window shows the three
 *  taps as pictures: Share, Add to Home Screen, Add. Hidden
 *  entirely when already running as the installed app. Top-left
 *  corner, opposite the ZONE 00 mark, PRESS START stack untouched. */
function ShareIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 15V3M12 3L8 7M12 3l4 4" stroke="#007AFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" stroke="#007AFF" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function InstallStep({
  n,
  icon,
  title,
  sub,
}: {
  n: number;
  icon: ReactNode;
  title: ReactNode;
  sub: string;
}) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 14 }}>
      <span
        className="font-pixel"
        style={{
          flex: "0 0 auto",
          width: 30,
          height: 30,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#FF69B4",
          color: "#fff",
          border: "2px solid #000",
          fontSize: 12,
        }}
      >
        {n}
      </span>
      <span
        style={{
          flex: "0 0 auto",
          width: 48,
          height: 48,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#f2f2f7",
          border: "2px solid #000",
        }}
      >
        {icon}
      </span>
      <span style={{ fontFamily: "Arial, sans-serif", fontSize: 15, lineHeight: 1.4 }}>
        <strong>{title}</strong>
        <span style={{ display: "block", color: "#444", fontSize: 13 }}>{sub}</span>
      </span>
    </div>
  );
}

function InstallButton() {
  const { canPrompt, standalone, ios, promptInstall } = useInstallPrompt();
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (standalone) return null;
  const installNow = async () => {
    if (busy) return;
    if (!canPrompt) {
      setManual(true);
      return;
    }
    setBusy(true);
    const outcome = await promptInstall();
    setBusy(false);
    if (outcome === "accepted") {
      setDone(true);
    } else {
      // Dismissed or no prompt after all: the manual steps are the
      // way in, show them instead of leaving a dead button.
      setManual(true);
    }
  };
  return (
    <>
      <button
        type="button"
        aria-label="Install ZONE 00 as an app on this device"
        onClick={() => setOpen(true)}
        className="font-pixel absolute left-5 top-5"
        style={{
          padding: "8px 10px",
          background: "#000",
          color: "#fff",
          fontSize: 9,
          letterSpacing: 0.5,
          border: "2px solid #000",
          boxShadow: "0 3px 0 #FF69B4",
          cursor: "pointer",
        }}
      >
        ⬇ INSTALL APP
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install ZONE 00"
          onClick={() => setOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(0,0,0,0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(380px, 94vw)",
              maxHeight: "90dvh",
              overflowY: "auto",
              background: "#fff",
              border: "3px solid #000",
              boxShadow: "8px 8px 0 #FF69B4",
              textAlign: "left",
            }}
          >
            {/* OS window title bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "#FF69B4",
                borderBottom: "3px solid #000",
                padding: "10px 12px",
              }}
            >
              <span className="font-pixel" style={{ fontSize: 11, color: "#fff" }}>
                ⬇ INSTALL ZONE 00
              </span>
              <button
                type="button"
                aria-label="Close install window"
                onClick={() => setOpen(false)}
                className="font-pixel"
                style={{
                  width: 30,
                  height: 30,
                  background: "#fff",
                  color: "#000",
                  border: "2px solid #000",
                  fontSize: 11,
                  cursor: "pointer",
                  lineHeight: 1,
                }}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: "16px 18px 18px" }}>
              <p
                style={{
                  fontFamily: "Arial, sans-serif",
                  fontSize: 14,
                  lineHeight: 1.55,
                  margin: 0,
                }}
              >
                Put ZONE 00 on your home screen. Own icon, full screen,
                no browser bars, no app store.
              </p>
              {done ? (
                <>
                  <p
                    className="font-pixel"
                    style={{ fontSize: 12, lineHeight: 1.9, marginTop: 18 }}
                  >
                    ✓ INSTALLING
                  </p>
                  <p
                    style={{
                      fontFamily: "Arial, sans-serif",
                      fontSize: 14,
                      lineHeight: 1.55,
                      margin: "6px 0 0",
                    }}
                  >
                    Look for the ZONE 00 icon on your home screen.
                  </p>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="font-pixel"
                    style={{
                      marginTop: 16,
                      width: "100%",
                      padding: "14px 12px",
                      background: "#FF69B4",
                      color: "#fff",
                      fontSize: 12,
                      border: "3px solid #000",
                      boxShadow: "0 4px 0 #000",
                      cursor: "pointer",
                    }}
                  >
                    DONE
                  </button>
                </>
              ) : ios ? (
                <>
                  <p
                    style={{
                      fontFamily: "Arial, sans-serif",
                      fontSize: 14,
                      lineHeight: 1.55,
                      margin: "12px 0 0",
                    }}
                  >
                    iPhone does not allow one-tap install. Three taps
                    and it is yours:
                  </p>
                  <InstallStep
                    n={1}
                    icon={<ShareIcon />}
                    title="Tap Share"
                    sub="The square with the arrow pointing up, at the bottom of Safari."
                  />
                  <InstallStep
                    n={2}
                    icon={
                      <span style={{ fontFamily: "Arial, sans-serif", fontSize: 24, color: "#000" }}>
                        ＋
                      </span>
                    }
                    title="Add to Home Screen"
                    sub="Scroll down in the share sheet and tap this row."
                  />
                  <InstallStep
                    n={3}
                    icon={
                      <span
                        style={{
                          fontFamily: "Arial, sans-serif",
                          fontSize: 16,
                          fontWeight: 700,
                          color: "#007AFF",
                        }}
                      >
                        Add
                      </span>
                    }
                    title="Tap Add"
                    sub="Top corner of the screen. ZONE 00 lands on your home screen."
                  />
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={installNow}
                    disabled={busy}
                    className="font-pixel"
                    style={{
                      marginTop: 18,
                      width: "100%",
                      padding: "18px 12px",
                      background: "#22c55e",
                      color: "#fff",
                      fontSize: 14,
                      border: "3px solid #000",
                      boxShadow: "0 5px 0 #000",
                      cursor: busy ? "wait" : "pointer",
                    }}
                  >
                    {busy ? "OPENING…" : "⬇ INSTALL NOW"}
                  </button>
                  {!manual && (
                    <button
                      type="button"
                      onClick={() => setManual(true)}
                      style={{
                        marginTop: 12,
                        width: "100%",
                        background: "none",
                        border: "none",
                        fontFamily: "Arial, sans-serif",
                        fontSize: 13,
                        color: "#555",
                        textDecoration: "underline",
                        cursor: "pointer",
                        padding: 6,
                      }}
                    >
                      Button not working? Install from the browser menu
                    </button>
                  )}
                  {manual && (
                    <>
                      <p
                        style={{
                          fontFamily: "Arial, sans-serif",
                          fontSize: 14,
                          lineHeight: 1.55,
                          margin: "16px 0 0",
                        }}
                      >
                        {canPrompt
                          ? "No problem, the menu route always works:"
                          : "Chrome has not offered the one-tap install yet. The menu route always works:"}
                      </p>
                      <InstallStep
                        n={1}
                        icon={
                          <span style={{ fontFamily: "Arial, sans-serif", fontSize: 24, fontWeight: 700 }}>
                            ⋮
                          </span>
                        }
                        title="Tap the browser menu"
                        sub="The three dots in the top corner of Chrome."
                      />
                      <InstallStep
                        n={2}
                        icon={<span style={{ fontSize: 22 }}>⬇</span>}
                        title="Install app"
                        sub="Or Add to Home screen, whichever your browser shows."
                      />
                      <InstallStep
                        n={3}
                        icon={
                          <span
                            style={{
                              fontFamily: "Arial, sans-serif",
                              fontSize: 15,
                              fontWeight: 700,
                              color: "#007AFF",
                            }}
                          >
                            Install
                          </span>
                        }
                        title="Confirm Install"
                        sub="ZONE 00 lands on your home screen with its own icon."
                      />
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function StartScreen({
  onStart,
  chamReady,
}: {
  onStart: (mode: "shuffle" | "cham") => void;
  chamReady: boolean;
}) {
  const [leaving, setLeaving] = useState<"shuffle" | "cham" | null>(null);
  const countdown = useChamCountdown();
  return (
    <div className="fixed inset-0 z-50 flex w-full flex-col items-center justify-center bg-white text-black">
      <InstallButton />
      <span className="font-pixel absolute right-5 top-5 text-[13px] sm:text-[16px]">
        ZONE 00
      </span>
      <PixelSkull
        grid={100}
        dissolve={leaving !== null}
        onDissolved={() => leaving && onStart(leaving)}
        className="h-[180px] w-[180px] sm:h-[230px] sm:w-[230px]"
      />
      <span className="font-pixel mt-10 block text-center text-[13px] leading-[2.1] sm:text-[16px]">
        THE ENDLESS
        <br />
        CHARLES HAMILTON
        <br />
        MUSIC PLAYER
      </span>
      <button
        type="button"
        onClick={() => setLeaving("shuffle")}
        aria-label="Press start: enter the endless Charles Hamilton music player"
        className="nes-btn is-success block"
        style={{ marginTop: 56 }}
      >
        <span className="font-pixel block text-[18px] sm:text-[24px]">
          PRESS START
        </span>
      </button>
      <button
        type="button"
        onClick={() => setLeaving("cham")}
        disabled={!chamReady}
        aria-label={
          chamReady
            ? "Play cHam: the new Charles Hamilton drop, front to back"
            : "cHam drops Christmas Day 9am Eastern"
        }
        className="nes-btn is-pink font-pixel px-6 py-4 text-center text-[13px] leading-[1.8] disabled:opacity-60 sm:text-[16px]"
        style={{
          position: "absolute",
          bottom: "12vh",
          left: "50%",
          transform: "translateX(-50%)",
          maxWidth: "92vw",
          whiteSpace: "nowrap",
        }}
      >
        {chamReady ? "▶ PLAY #cHam" : `#cHam · DEC 25 · 9AM EST · ${countdown}`}
      </button>
      <a
        href="https://cash.app/$1WithTheTalented"
        target="_blank"
        rel="noreferrer"
        aria-label="Support the artist on Cash App"
        className="font-pixel"
        style={{
          position: "absolute",
          bottom: "6.5vh",
          left: "50%",
          transform: "translateX(-50%)",
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          padding: "7px 12px",
          background: "#00D632",
          color: "#fff",
          fontSize: 9,
          letterSpacing: 0.5,
          whiteSpace: "nowrap",
          textDecoration: "none",
          boxShadow: "0 3px 0 #009e24",
        }}
      >
        <span
          aria-hidden
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 16,
            height: 16,
            borderRadius: 4,
            background: "#fff",
            color: "#00D632",
            fontFamily: "Arial, sans-serif",
            fontSize: 13,
            fontWeight: 800,
            lineHeight: 1,
          }}
        >
          $
        </span>
        SUPPORT THE ARTIST
      </a>
      <span
        className="font-pixel absolute bottom-5 left-0 right-0 text-center text-[9px]"
        style={{ color: "#FF69B4" }}
      >
        {APP_VERSION}
      </span>
    </div>
  );
}

/** Deterministic burst spread for the heart celebration: 12 pixel
 *  sparkles on a fixed ring, no randomness in render. */
const HEART_SPARKS = [
  { dx: 52, dy: 0, size: 5, color: "#ff69b4" },
  { dx: 45, dy: 26, size: 4, color: "#ffffff" },
  { dx: 24, dy: 42, size: 6, color: "#fde047" },
  { dx: 0, dy: 50, size: 5, color: "#ff69b4" },
  { dx: -26, dy: 45, size: 4, color: "#ffffff" },
  { dx: -48, dy: 28, size: 6, color: "#fde047" },
  { dx: -54, dy: 0, size: 5, color: "#ff69b4" },
  { dx: -46, dy: -27, size: 4, color: "#ffffff" },
  { dx: -25, dy: -44, size: 6, color: "#fde047" },
  { dx: 0, dy: -52, size: 5, color: "#ff69b4" },
  { dx: 27, dy: -47, size: 4, color: "#ffffff" },
  { dx: 49, dy: -28, size: 6, color: "#fde047" },
];

/** The drawn heart on its own, for counts and shelves (static: no burst). */
function HeartIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      className="block shrink-0"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path
        d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
        fill="#ff69b4"
        stroke="#ffffff"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Wires the heart toggle core (heartToggle.ts) to the API. One core
 * per surface: the now-playing heart and the road hearts each own
 * their pending state. A save counts as failed on a transport error
 * OR an ok:false answer, and the send resolves only after the road
 * refetch lands, so when the core clears its optimistic override the
 * display hands over to the server's fresh truth with no stale flash.
 */
function useHeartToggle(
  getToken: () => string | undefined,
): HeartToggleCore {
  const queryClient = useQueryClient();
  const [, setTick] = useState(0);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const coreRef = useRef<HeartToggleCore | null>(null);
  if (coreRef.current === null) {
    coreRef.current = createHeartToggleCore(
      async (args: HeartArgs) => {
        const token = getTokenRef.current();
        if (!token) throw new Error("Not signed in.");
        const res = await api.toggleFavorite({ token, ...args });
        if (!res.ok) throw new Error(res.error ?? "The heart did not save.");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["road"] }),
          queryClient.invalidateQueries({ queryKey: ["hearts-today"] }),
          queryClient.invalidateQueries({ queryKey: ["love-board"] }),
          queryClient.invalidateQueries({ queryKey: ["song-stats"] }),
        ]);
      },
      () => setTick((t) => t + 1),
    );
  }
  return coreRef.current;
}

/**
 * The heart, drawn not typed: an SVG silhouette (Press Start 2P has no
 * heart glyph, so the old text heart fell back to a tiny system glyph
 * and its on/off state read as a dim color swap). OFF is a white
 * outline; ON is a solid accent fill with the white outline kept —
 * more present, never darker. The fill and the HEARTED label follow
 * the displayed state, which is optimistic: they flip the moment a
 * tap lands. The pop and the pixel sparkles still wait for the save:
 * they fire when the SAVED state turns on under a click we made, so
 * a failed toggle never celebrates.
 */
function HeartButton({
  hearted,
  savedHearted,
  pending,
  onToggle,
  label,
  size,
}: {
  hearted: boolean;
  savedHearted: boolean;
  pending: boolean;
  onToggle: () => void;
  label: string;
  size: "now" | "row" | "page";
}) {
  const glyph = size === "page" ? 96 : size === "now" ? 36 : 26;
  const [burstKey, setBurstKey] = useState(0);
  const awaitingRef = useRef(false);

  // Fire the burst when a click we made turns the SAVED heart ON. The
  // displayed state flips optimistically and cannot be trusted for
  // this; a failed save never flips the saved state, so it never
  // bursts. The awaiting flag expires on its own so an unrelated later
  // flip stays quiet.
  useEffect(() => {
    if (savedHearted && awaitingRef.current) {
      awaitingRef.current = false;
      setBurstKey((k) => k + 1);
    }
  }, [savedHearted]);

  const handleClick = () => {
    if (!hearted) {
      awaitingRef.current = true;
      window.setTimeout(() => {
        awaitingRef.current = false;
      }, 4000);
    }
    onToggle();
  };

  return (
    <span className="relative inline-flex shrink-0 flex-col items-center">
      <button
        type="button"
        aria-label={label}
        aria-pressed={hearted}
        aria-busy={pending}
        onClick={handleClick}
        disabled={pending}
        className={
          size === "page"
            ? "shrink-0 px-4 py-3 leading-none"
            : size === "now"
              ? "shrink-0 px-3 py-2 leading-none"
              : "shrink-0 px-2 py-2 leading-none"
        }
      >
        <span
          className="relative block"
          style={{ width: glyph, height: glyph }}
        >
          <svg
            key={burstKey}
            className={burstKey > 0 ? "heart-pop block" : "block"}
            width={glyph}
            height={glyph}
            viewBox="0 0 24 24"
            aria-hidden
          >
            <path
              d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
              fill={hearted ? "var(--accent)" : "none"}
              stroke="#ffffff"
              strokeWidth={1.8}
              strokeLinejoin="round"
            />
          </svg>
          {burstKey > 0 && (
            <span key={`s${burstKey}`} className="heart-sparks" aria-hidden>
              {HEART_SPARKS.slice(0, size === "row" ? 8 : 12).map((s, i) => (
                <span
                  key={i}
                  className="heart-spark"
                  style={
                    {
                      width: s.size,
                      height: s.size,
                      backgroundColor: s.color,
                      "--dx": `${s.dx}px`,
                      "--dy": `${s.dy}px`,
                    } as CSSProperties
                  }
                />
              ))}
            </span>
          )}
        </span>
      </button>
      {size !== "row" && hearted && (
        <span
          className="font-pixel text-[9px] tracking-[0.18em]"
          style={{ color: "var(--accent)" }}
        >
          HEARTED
        </span>
      )}
    </span>
  );
}

/** A pixel birthday cake: pink frosting, three candles. Decorative. */
function BirthdayCake() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 18 18"
      shapeRendering="crispEdges"
      className="h-[44px] w-[44px] shrink-0"
    >
      {/* flames + candles */}
      <rect x="4" y="0" width="1" height="2" fill="#ffd23f" />
      <rect x="8" y="0" width="1" height="2" fill="#ffd23f" />
      <rect x="12" y="0" width="1" height="2" fill="#ffd23f" />
      <rect x="4" y="2" width="1" height="4" fill="#ffffff" />
      <rect x="8" y="2" width="1" height="4" fill="#ffffff" />
      <rect x="12" y="2" width="1" height="4" fill="#ffffff" />
      {/* top tier: frosting, drips, body */}
      <rect x="4" y="6" width="10" height="1" fill="#ff69b4" />
      <rect x="4" y="7" width="10" height="3" fill="#ffffff" />
      <rect x="5" y="7" width="2" height="1" fill="#ff69b4" />
      <rect x="9" y="7" width="2" height="1" fill="#ff69b4" />
      <rect x="12" y="7" width="1" height="1" fill="#ff69b4" />
      {/* bottom tier */}
      <rect x="2" y="10" width="14" height="1" fill="#ff69b4" />
      <rect x="2" y="11" width="14" height="3" fill="#ffffff" />
      <rect x="3" y="11" width="2" height="1" fill="#ff69b4" />
      <rect x="8" y="11" width="2" height="1" fill="#ff69b4" />
      <rect x="13" y="11" width="2" height="1" fill="#ff69b4" />
      {/* plate */}
      <rect x="1" y="14" width="16" height="1" fill="#ba1e6e" />
    </svg>
  );
}

function localDayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function newSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `s-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

interface Identity {
  id: number;
  name: string;
  code: string;
  bugHunter?: boolean;
  builder?: boolean;
  champ?: boolean;
  hourglass?: boolean;
  // True for a guest account: a real listener the player opened for
  // this device (Guest N), points and all, waiting on a name.
  guest?: boolean;
  token: string;
}

const ID_KEY = "chp.identity.v1";

const LAST_VISIT_KEY = "zone00.lastVisit";

function loadIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem(ID_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Identity;
    if (!parsed.token || !parsed.name) return null;
    return parsed;
  } catch {
    return null;
  }
}

type View = "player" | "folders" | "standings" | "cham" | "road" | "playlists" | "backroom" | "song" | "project";

type BoardData = ApiResponse<typeof api, "getBoard">;
type ChamBoardData = ApiResponse<typeof api, "getChamBoard">;
type LoveBoardData = ApiResponse<typeof api, "getLoveBoard">;
type HistoryData = ApiResponse<typeof api, "getHistory">;
type RoadData = ApiResponse<typeof api, "getMyRoad">;
type TrackBoardData = ApiResponse<typeof api, "getTrackBoard">;

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const queryClient = useQueryClient();
  const chamCountdown = useChamCountdown();
  // A cold open on a song address (/s/<slug>) lands on that song's page,
  // not the player home: the boot view and the boot song both read the
  // path the page was served under. An unresolvable slug still opens
  // the song view, which renders its own "not here" state. A project
  // address (/p/<slug>) boots the same way, onto the project page.
  const [view, setView] = useState<View>(() =>
    isSongPath(window.location.pathname)
      ? "song"
      : isProjectPath(window.location.pathname)
        ? "project"
        : "player",
  );
  const [songIdx, setSongIdx] = useState<number>(() =>
    songIndexFromPath(window.location.pathname),
  );
  const [projectEntry, setProjectEntry] = useState<ProjectEntry | undefined>(
    () => projectFromPath(window.location.pathname),
  );
  const [identity, setIdentity] = useState<Identity | null>(loadIdentity);
  const [roomMode, setRoomMode] = useState(false);

  const identityRef = useRef(identity);
  identityRef.current = identity;

  // Adopt an identity everywhere at once: ref, state and storage.
  const adoptIdentity = useCallback((id: Identity) => {
    identityRef.current = id;
    setIdentity(id);
    try {
      localStorage.setItem(ID_KEY, JSON.stringify(id));
    } catch {
      // Private mode: identity lives for this session only.
    }
  }, []);

  // Guest bootstrap: a visitor with no identity gets a guest account
  // the first time one is needed (a play to log, a heart to save) —
  // from then on their plays count like anyone's. One flight at a
  // time; concurrent callers share the mint.
  const guestFlightRef = useRef<Promise<Identity | null> | null>(null);
  const ensureGuest = useCallback((): Promise<Identity | null> => {
    if (identityRef.current) return Promise.resolve(identityRef.current);
    if (!guestFlightRef.current) {
      const flight = (async (): Promise<Identity | null> => {
        try {
          const res = await api.startGuest({});
          if (res.ok && res.listener && res.token) {
            const id: Identity = {
              id: res.listener.id,
              name: res.listener.name,
              code: res.listener.code,
              bugHunter: res.listener.bugHunter,
              builder: res.listener.builder,
              champ: res.listener.champ,
              hourglass: res.listener.hourglass,
              guest: true,
              token: res.token,
            };
            adoptIdentity(id);
            return id;
          }
        } catch {
          // No guest tonight: the music still plays, it just doesn't log.
        }
        return null;
      })();
      guestFlightRef.current = flight;
      void flight.then(() => {
        if (guestFlightRef.current === flight) guestFlightRef.current = null;
      });
    }
    return guestFlightRef.current;
  }, [adoptIdentity]);

  // A guest's session can lapse (90 days, or a rotation elsewhere);
  // the guest token itself re-attaches — no password exists to ask for.
  const healGuest = useCallback(async () => {
    const id = identityRef.current;
    if (!id?.guest) return;
    try {
      const res = await api.startGuest({ token: id.token });
      if (res.ok && res.token) {
        adoptIdentity({ ...id, token: res.token });
        void queryClient.invalidateQueries({ queryKey: ["road"] });
      }
    } catch {
      // Still stale; the offer stays on screen.
    }
  }, [adoptIdentity, queryClient]);

  // --- Player state ---------------------------------------------------------
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // No Web Audio graph anywhere in this player: the element's sound
  // goes straight to the device. The tape is pure CSS (2026-12-24:
  // the canvas waterfall kept freezing phones; stability wins).
  const bagRef = useRef<number[]>([]);
  // Session play history, in play order: PREVIOUS pops the last entry.
  // navBackRef marks a loadTrack call that IS a step back, so stepping
  // back doesn't push the track being left (no ping-pong).
  const historyRef = useRef<number[]>([]);
  const navBackRef = useRef(false);
  const currentRef = useRef(-1);
  const listenedRef = useRef(0);
  const lastTimeRef = useRef(0);
  // Wall time of the last progress sample. Listened time is credited
  // from the audio clock, bounded by the wall time actually elapsed
  // since the previous sample — so background playback (where timers
  // are throttled to near-nothing but the song keeps playing) still
  // counts honestly, while a seek forward can never outrun the wall.
  const sampleAtRef = useRef(0);
  // Next-track preload: a detached element warming the upcoming file
  // into the browser cache while the current track plays, so the
  // song-to-song handoff in the dark starts from cache, not cold
  // network. A hint only — the advance itself still picks for real.
  const preloadRef = useRef<HTMLAudioElement | null>(null);
  const preloadIdxRef = useRef(-1);
  // Blob prefetch (2026-11-11, the playback program): the next track's
  // bytes, fetched whole and held as an object URL, so the handoff can
  // start the main element from memory with zero network at the seam.
  // The detached-element warm above stays as the fallback when a fetch
  // cannot complete. blobRef is the held prefetch; currentBlobRef is
  // the object URL the main element is currently playing from.
  const blobRef = useRef<{ idx: number; url: string } | null>(null);
  const blobFetchIdxRef = useRef(-1);
  const blobAbortRef = useRef<AbortController | null>(null);
  const currentBlobRef = useRef<string | null>(null);
  // Stall ladder (2026-11-11): replaces the src-resetting watchdog.
  // stallSinceRef marks when the playhead last froze; ladderStageRef
  // is the highest rung already tried for this freeze; the probe
  // result gates the hard reload; reloads are capped per track.
  const stallSinceRef = useRef(0);
  const ladderStageRef = useRef(0);
  const ladderProbeRef = useRef<{ ok: boolean } | null>(null);
  const ladderReloadsRef = useRef(0);
  const failStreakRef = useRef(0);
  // Haunted-playback guards (2026-11-10): a burst of quick consecutive
  // error advances means the element is wedged, not that every track is
  // bad; the hide-flush marker remembers a play banked on hide so the
  // foreground reconcile can settle instead of re-reporting or skipping;
  // isPlayingRef mirrors UI state for callbacks that can't re-subscribe.
  const errBurstRef = useRef<{ count: number; lastAt: number }>({
    count: 0,
    lastAt: 0,
  });
  // Media Session pause stamp (2026-11-16, sleep fix v2): our own
  // lock-screen pause handler stamps this before it pauses the
  // element, so the pause listener can tell a deliberate lock-screen
  // pause (sacred) from a bare system pause landing in the dark with
  // no stamp at all (a steal the episode machinery may answer).
  const msPauseStampRef = useRef(0);
  // Same-track error retry (2026-11-16, the handoff cascade): an
  // error mid-playback is usually the network changing chairs under
  // the stream — cellular to Wi-Fi in an elevator — not a bad file.
  // The error path now retries THIS track (reattach the stream at
  // the last heard position) a few times across several seconds
  // before it may advance, and lastErrAdvanceAtRef spaces the error
  // advances themselves, so a dead network can slow the deck but
  // never send it cascading through the catalog.
  const errRetryRef = useRef<{
    track: number;
    attempts: number;
    at: number;
    pending: boolean;
  } | null>(null);
  const lastErrAdvanceAtRef = useRef(0);
  const hideFlushRef = useRef<{ trackIdx: number; at: number } | null>(null);
  // Reopen save bookkeeping (2026-11-11): lastSaveRef dedupes the
  // continuous writes (a write happens when the saved second, the
  // banked second, or the playing flag moves — not on every tick);
  // restoreTriedRef keeps the mount restore a one-shot.
  const lastSaveRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const restoreTriedRef = useRef(false);
  const isPlayingRef = useRef(false);
  const reconcileBusyRef = useRef(false);
  // Wake-side fix (2026-11-13): the stall evaluation and the wake
  // return live in different effects than the ears that need them
  // (the element's stall hints, the Page Lifecycle resume), so both
  // are published through refs for any ear to invoke.
  const stallEvalRef = useRef<(() => void) | null>(null);
  const wakeEvalRef = useRef<(() => void) | null>(null);
  // Addendum 2 (owner, 2026-11-10): a stolen-audio episode. The flag is
  // raised when the UI claims playing but the element is paused while
  // VISIBLE (the interruption case — another app took the sound). While
  // it stands, the clock interval retries play() on stall-window
  // spacing, at most 3 attempts, then settles per mechanism A. Any
  // element 'pause' event clears it: real pauses are indistinguishable
  // at the event level, so pausing — by the user OR by the interruption
  // itself — ends the episode, and only an episode still standing when
  // the interval ticks gets auto-resumed. User pause intent also flows
  // through the same event, so a user pause is never overridden live.
  // Settled latch (2026-11-15): settling no longer nulls the episode;
  // it marks it settled, and a settled episode raises no new episode
  // until an element 'play' or 'pause' event or a track change clears
  // it. Without the latch, the tick after a settle raised a fresh
  // episode and the branch retried in cycles — all night, in the dark.
  const stolenRef = useRef<{
    attempts: number;
    lastTryAt: number;
    track: number;
    settled: boolean;
  } | null>(null);
  // Stall watchdog: last position the audio clock actually reached, the
  // wall time it got there, and how many recoveries this track has had.
  const lastProgressRef = useRef(0);
  const lastProgressAtRef = useRef(0);
  const stallAttemptsRef = useRef(0);
  const stallHintRef = useRef(false);
  const sessionIdRef = useRef<string>(newSessionId());
  const sessionListenedRef = useRef(0);
  const sessionFinishesRef = useRef(0);
  const sessionBankedRef = useRef(0);
  // Live-score projection bridges: while a play is being reported, its
  // projected minute points sit in settlingRef so the counter never
  // dips; if the server settles below the projection (clamp/cap), the
  // difference parks in easeRef and decays to zero instead of dropping.
  const settlingRef = useRef(0);
  const easeRef = useRef(0);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const idleTimerRef = useRef<number>(0);

  const [booted, setBooted] = useState(false);
  const [started, setStarted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [nowIdx, setNowIdx] = useState(-1);
  const [trackClock, setTrackClock] = useState({ elapsed: 0, duration: 0 });
  const [sessionClock, setSessionClock] = useState({
    elapsed: 0,
    finishes: 0,
    banked: 0,
    livePoints: 0,
  });
  const [lastAward, setLastAward] = useState<string | null>(null);
  const [hasPrev, setHasPrev] = useState(false);

  // Sets (play by project): the running set's state lives in a ref
  // the end-of-track machinery reads; activeSet is its UI mirror.
  // The loop is one switch whose scope follows the deck's context —
  // a song loop in the shuffle, a project loop inside a set.
  const setRef = useRef<SetState | null>(null);
  const [activeSet, setActiveSet] = useState<{
    project: string;
    pos: number;
    total: number;
    kind: QueueKind;
    tracks: number[];
  } | null>(null);
  const loopRef = useRef(false);
  const [loopOn, setLoopOn] = useState(false);

  // The playlist window: the last list opened (Your Hearts or Most
  // Loved), kept as a snapshot so the window still reads whole after
  // the queue hands the deck back to the shuffle. While the queue
  // runs, the window reads the queue itself (shuffle and un-heart
  // edits show live); a row press on a finished list re-arms it.
  const [playlistWin, setPlaylistWin] = useState<{
    name: string;
    source: "hearts" | "loved" | "cham" | "project" | "custom";
    tracks: number[];
  } | null>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<PlaylistEntry | null>(null);
  const [pendingCham, setPendingCham] = useState(false);
  const [playlistShuffled, setPlaylistShuffled] = useState(false);

  const syncSetUi = useCallback(() => {
    const s = setRef.current;
    setActiveSet(
      s
        ? {
            project: s.project,
            pos: s.pos,
            total: s.tracks.length,
            kind: s.kind ?? "set",
            tracks: [...s.tracks],
          }
        : null,
    );
  }, []);

  const endSet = useCallback(() => {
    if (!setRef.current) return;
    setRef.current = null;
    setActiveSet(null);
  }, []);

  const nowTrack = nowIdx >= 0 ? CATALOG[nowIdx] : undefined;

  // Hearts, read side: the road query doubles as the favorites source
  // (same cache key MyRoad uses), so the now-playing heart knows its
  // state without a second endpoint. Guests skip it entirely.
  const roadLite = useQuery({
    queryKey: ["road", identity?.id],
    queryFn: () =>
      api.getMyRoad({
        token: identity!.token,
        catalogSize: CATALOG.length,
        todayKey: localDayKey(new Date()),
      }),
    enabled: !!identity,
    refetchInterval: 30000,
  });
  // Session honesty: the stored identity renders from local storage and
  // is never re-verified on its own; this road query IS the verification.
  // When it answers ok:false while an identity is stored, the session is
  // stale — rotated away by a sign-in somewhere else. The header and the
  // road view say so and offer the sign-back-in path; the stored
  // identity itself is kept (name and code stay his, only the password
  // needs re-entering).
  const sessionStale =
    !!identity && roadLite.data !== undefined && !roadLite.data.ok;
  // Birthday hearts counter: public, birthday-only. The number renders
  // only when the query has data — a wrong number never shows.
  const birthdayToday = isCharlesBirthday(new Date());
  const heartsToday = useQuery({
    queryKey: ["hearts-today", localDayKey(new Date())],
    queryFn: () => api.getHeartsToday({ todayKey: localDayKey(new Date()) }),
    enabled: birthdayToday,
    refetchInterval: 30000,
  });
  const heartNow = useHeartToggle(() => identityRef.current?.token);
  // The playlist window's own heart core, for un-hearting a row in
  // place inside Your Hearts.
  const heartPlaylist = useHeartToggle(() => identityRef.current?.token);
  const nowHearted =
    !!nowTrack &&
    !!roadLite.data?.favorites.some(
      (f) => f.trackTitle === nowTrack.title && canonicalProject(f.project) === nowTrack.project,
    );

  // The song page's heart: its own toggle core (one per surface, like
  // the now-playing heart), its saved state read from the same road
  // favorites the now-playing heart reads.
  const songTrack = songIdx >= 0 ? CATALOG[songIdx] : undefined;
  const heartSong = useHeartToggle(() => identityRef.current?.token);
  const songHearted =
    !!songTrack &&
    !!roadLite.data?.favorites.some(
      (f) => f.trackTitle === songTrack.title && canonicalProject(f.project) === songTrack.project,
    );

  const openSong = useCallback((idx: number) => {
    setSongIdx(idx);
    setView("song");
  }, []);

  const openProjectPage = useCallback((project: string) => {
    setProjectEntry(lookupProject(project));
    setView("project");
  }, []);

  // The address bar follows the song and project views: each page is
  // a real, copyable address, and leaving the view restores the
  // plain root.
  useEffect(() => {
    const path = window.location.pathname;
    if (view === "song" && songIdx >= 0) {
      const target = songPath(songIdx);
      if (path !== target) window.history.pushState(null, "", target);
    } else if (view === "project" && projectEntry) {
      const target = projectPath(projectEntry.project);
      if (path !== target) window.history.pushState(null, "", target);
    } else if (
      view !== "song" &&
      view !== "project" &&
      (isSongPath(path) || isProjectPath(path))
    ) {
      window.history.pushState(null, "", "/");
    }
  }, [view, songIdx, projectEntry]);

  // Back/forward across song and project addresses re-opens what
  // the address names.
  useEffect(() => {
    const onPop = () => {
      const path = window.location.pathname;
      if (isSongPath(path)) {
        setSongIdx(songIndexFromPath(path));
        setView("song");
      } else if (isProjectPath(path)) {
        setProjectEntry(projectFromPath(path));
        setView("project");
      } else {
        setView((v) => (v === "song" || v === "project" ? "player" : v));
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // The tab names the song or project while its page is open (the
  // served share metadata already does for cold opens; this keeps
  // in-app arrivals honest too).
  useEffect(() => {
    document.title =
      view === "song" && songTrack
        ? `${songTrack.title} — Charles Hamilton · ${songTrack.project}`
        : view === "project" && projectEntry
          ? `${projectEntry.project} — Charles Hamilton`
          : "Charles Hamilton Player";
  }, [view, songTrack, projectEntry]);

  // --- Wake lock ---------------------------------------------------------------
  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as unknown as {
        wakeLock?: {
          request: (t: string) => Promise<{ release: () => Promise<void> }>;
        };
      };
      if (nav.wakeLock && !wakeLockRef.current && document.visibilityState === "visible") {
        const lock = await nav.wakeLock.request("screen");
        wakeLockRef.current = lock;
        (lock as unknown as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.("release", () => { if (wakeLockRef.current === lock) wakeLockRef.current = null; });
      }
    } catch {
      // Unsupported or policy-blocked: degrade silently.
    }
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && isPlaying) {
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [isPlaying, requestWakeLock]);

  // --- Room mode (idle 60s while playing) --------------------------------------
  const pokeActivity = useCallback(() => {
    setRoomMode(false);
    window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => setRoomMode(true), 60000);
  }, []);

  useEffect(() => {
    if (isPlaying) pokeActivity();
    else {
      setRoomMode(false);
      window.clearTimeout(idleTimerRef.current);
    }
    return () => window.clearTimeout(idleTimerRef.current);
  }, [isPlaying, pokeActivity]);

  // --- Audio engine --------------------------------------------------------------
  const reportPlay = useCallback(async (naturalEnd: boolean) => {
    const idx = currentRef.current;
    if (idx < 0) return;
    const tr = CATALOG[idx];
    if (!tr) return;
    const listened = listenedRef.current;
    listenedRef.current = 0;
    const audio = audioRef.current;
    // Duration truth order: the audio element's own loaded duration,
    // then the catalog's measured durSec, then (only when neither
    // exists yet) the listened time itself so the report never blocks.
    const dur =
      audio && isFinite(audio.duration) && audio.duration > 0
        ? Math.round(audio.duration)
        : (tr.durationSec ?? Math.max(1, Math.round(listened)));
    if (naturalEnd || listened >= 0.9 * dur) {
      sessionFinishesRef.current += 1;
    }
    let id = identityRef.current;
    if (!id) {
      // A guest's plays count too: the first play that ends opens the
      // guest account it will be logged under.
      if (listened < 1) return;
      id = await ensureGuest();
      if (!id) return;
    }
    if (listened < 1) return;
    // Bridge the projection across the report: the live counter has
    // been showing this play's fractional minute points (listened/60);
    // park them in settlingRef until the settled value replaces them.
    const projected = listened / 60;
    settlingRef.current += projected;
    const send = (token: string) =>
      api.logPlay({
        token,
        sessionId: sessionIdRef.current,
        trackTitle: tr.title,
        project: tr.project,
        durationSec: dur,
        listenedSec: Math.round(listened * 10) / 10,
        naturalEnd,
        dayKey: localDayKey(new Date()),
        catalogSize: CATALOG.length,
      });
    try {
      let res = await send(id.token);
      if (!res.ok && id.guest) {
        // A guest's session can lapse mid-visit; the guest token
        // re-attaches, and the play reports under the fresh session
        // instead of dying on the stale one.
        try {
          const re = await api.startGuest({ token: id.token });
          if (re.ok && re.token) {
            adoptIdentity({ ...id, token: re.token });
            res = await send(re.token);
          }
        } catch {
          // The original answer stands.
        }
      }
      settlingRef.current = Math.max(0, settlingRef.current - projected);
      if (res.ok) {
        if (res.token) {
          // A credential recovery issued this device a fresh session
          // (none was live): adopt it, so the next play keeps reporting
          // instead of dying on the stale token.
          adoptIdentity({ ...id, token: res.token });
        }
        sessionBankedRef.current += res.points;
        if (res.points < projected) {
          // Settled below the projection (clamp or cap): don't drop —
          // park the difference and let the counter ease down to it.
          easeRef.current += projected - res.points;
        }
        if (res.points > 0 || res.capped) {
          setLastAward(
            res.capped
              ? `+${fmtPts2(res.points)} — PAST THE 8H CAP, PLAYS COUNT, POINTS DON'T`
              : `+${fmtPts2(res.points)} BANKED`,
          );
          window.setTimeout(() => setLastAward(null), 5000);
        }
        void queryClient.invalidateQueries({ queryKey: ["board"] });
        void queryClient.invalidateQueries({ queryKey: ["cham-board"] });
        void queryClient.invalidateQueries({ queryKey: ["road"] });
        void queryClient.invalidateQueries({ queryKey: ["trackboard"] });
      } else {
        // Rejected (burst clamp): ease the projection away, no drop.
        easeRef.current += projected;
      }
    } catch {
      // A lost report is a quiet interlude, never an error dialog.
      settlingRef.current = Math.max(0, settlingRef.current - projected);
      easeRef.current += projected;
    }
  }, [queryClient, ensureGuest, adoptIdentity]);

  // Durable now-playing save (2026-11-11, the reopen fix): while a
  // track plays, continuously write down where it is — track, position,
  // the honest seconds heard but not yet captured by a report
  // (listenedRef IS that bank, by definition), and whether the
  // listener left it playing or paused it himself. If the OS kills
  // this page on a long dark run, the save is what the reopen finds.
  // Because the bank written here is listenedRef itself, a report
  // capture (which zeroes listenedRef synchronously, hide-flush
  // included) is reflected in the very next write: seconds already
  // claimed can never be claimed again by a restored play. Writes are
  // deduped to when the saved second / banked second / playing flag
  // actually moves, plus forced writes at the discrete moments that
  // matter (pause, hide, pagehide, track change).
  const persistResume = useCallback((force = false) => {
    const idx = currentRef.current;
    const audio = audioRef.current;
    if (idx < 0 || !audio) return;
    const tr = CATALOG[idx];
    if (!tr) return;
    const save: ResumeSave = {
      v: 1,
      title: tr.title,
      project: tr.project,
      src: tr.src,
      pos: Math.max(0, audio.currentTime || 0),
      dur:
        isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (tr.durationSec ?? 0),
      unreported: Math.max(0, listenedRef.current),
      wasPlaying: isPlayingRef.current,
      savedAt: Date.now(),
      // The queue rides along (2026-12-25): resuming only the track
      // dropped the playlist seat, so the next track end fell into
      // shuffle instead of walking the list he was in.
      ...(setRef.current
        ? {
            queue: {
              name: setRef.current.project,
              kind: setRef.current.kind ?? ("set" as const),
              tracks: setRef.current.tracks.flatMap((i) => {
                const t = CATALOG[i];
                return t ? [[t.title, t.project] as [string, string]] : [];
              }),
              pos: setRef.current.pos,
            },
          }
        : {}),
    };
    const key = `${idx}|${Math.floor(save.pos)}|${Math.round(save.unreported)}|${save.wasPlaying}|${save.queue?.name ?? ""}|${save.queue?.pos ?? -1}`;
    if (!force && key === lastSaveRef.current.key) return;
    lastSaveRef.current = { key, at: save.savedAt };
    try {
      localStorage.setItem(RESUME_KEY, JSON.stringify(save));
    } catch {
      // Private mode: the save lives for this page only, reopen
      // degrades to the old cold start. Never an error.
    }
  }, []);

  // Progress sampler: credit listened time from the audio element's
  // own clock, bounded by wall time elapsed since the last sample.
  // Called by the 250ms clock interval in the foreground AND by the
  // element's timeupdate events, which keep firing while a track
  // plays with the screen off — so a song played through sleep still
  // settles with the minutes it actually ran, not the minutes a
  // throttled timer happened to witness. Seeks are rejected by the
  // same bound (a jump forward outruns the wall). atEnded takes the
  // final sample as the track ends, before reportPlay captures.
  const sampleProgress = useCallback((atEnded = false) => {
    const audio = audioRef.current;
    if (!audio) return;
    // The save rides the sampler: every honest sample is also the
    // moment the durable record of this play is freshest.
    persistResume();
    if (!atEnded && (audio.paused || audio.ended)) return;
    const now = Date.now();
    const wall =
      sampleAtRef.current > 0 ? (now - sampleAtRef.current) / 1000 : 0;
    sampleAtRef.current = now;
    const ct = audio.currentTime;
    const d = ct - lastTimeRef.current;
    if (d > 0 && d <= wall + 1) {
      listenedRef.current += d;
      sessionListenedRef.current += d;
    }
    lastTimeRef.current = ct;
    if (ct > lastProgressRef.current + 0.05) {
      lastProgressRef.current = ct;
      lastProgressAtRef.current = now;
      stallHintRef.current = false;
      // A play that has genuinely run 30s+ is healthy: any earlier
      // error burst is history, not a pattern.
      if (listenedRef.current >= 30) {
        errBurstRef.current = { count: 0, lastAt: 0 };
      }
    }
  }, [persistResume]);

  const pickNext = useCallback((): number => {
    if (CATALOG.length === 1) return 0;
    if (bagRef.current.length === 0) {
      const all = CATALOG.map((_, i) => i).filter(
        (i) =>
          i !== currentRef.current &&
          (chamLive() || !isChamProject(CATALOG[i]?.project ?? "")),
      );
      // Fisher-Yates bag: no repeat until the whole catalog has played.
      for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = all[i] as number;
        all[i] = all[j] as number;
        all[j] = tmp;
      }
      bagRef.current = all;
    }
    return bagRef.current.pop() ?? 0;
  }, []);

  // Peek at the track the deck would serve next (refilling the bag
  // the same way) without consuming it. Exists only to aim the
  // preload; the real advance still decides for itself. Inside a
  // set, the aim follows the set's order — and at the set's end,
  // the armed loop's re-run or the bag's pick, whichever owns the
  // next seam.
  const peekNext = useCallback((): number => {
    const s = setRef.current;
    if (s) {
      const inSet = peekSetNext(s, loopRef.current);
      if (inSet !== null) return inSet;
    }
    if (CATALOG.length === 1) return 0;
    if (bagRef.current.length === 0) {
      const all = CATALOG.map((_, i) => i).filter(
        (i) =>
          i !== currentRef.current &&
          (chamLive() || !isChamProject(CATALOG[i]?.project ?? "")),
      );
      for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = all[i] as number;
        all[i] = all[j] as number;
        all[j] = tmp;
      }
      bagRef.current = all;
    }
    return bagRef.current[bagRef.current.length - 1] ?? 0;
  }, []);

  // Seconds of audio buffered ahead of the playhead — the single
  // most diagnostic number in the player: it gates the prefetch (a
  // hungry radio should finish the current song's cushion before it
  // starts pulling the next one) and it judges stalls (a freeze with
  // cushion in hand is not a network stall).
  const bufferedAhead = useCallback((): number => {
    const audio = audioRef.current;
    if (!audio) return 0;
    try {
      const ct = audio.currentTime;
      for (let i = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.start(i) <= ct && ct <= audio.buffered.end(i)) {
          return Math.max(0, audio.buffered.end(i) - ct);
        }
      }
    } catch {
      // No ranges yet: no cushion.
    }
    return 0;
  }, []);

  // The flight recorder's snapshot of this moment.
  const recSnap = useCallback((): FlightSnap => {
    const audio = audioRef.current;
    const idx = currentRef.current;
    const tr = idx >= 0 ? CATALOG[idx] : undefined;
    return {
      track: tr ? tr.title : "",
      ct: audio ? audio.currentTime || 0 : 0,
      dur:
        audio && isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (tr?.durationSec ?? 0),
      buf: bufferedAhead(),
      rs: audio ? audio.readyState : 0,
      ns: audio ? audio.networkState : 0,
      paused: audio ? audio.paused : true,
    };
  }, [bufferedAhead]);

  // Media Session position state: keeps Android's media notification
  // honest about where the song is on long sessions.
  const updatePositionState = useCallback(() => {
    try {
      const audio = audioRef.current;
      if (!audio || !("mediaSession" in navigator)) return;
      const dur = audio.duration;
      if (!isFinite(dur) || dur <= 0) return;
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(Math.max(0, audio.currentTime || 0), dur),
      });
    } catch {
      // Garnish only.
    }
  }, []);

  // Warm the next track. Two courtesies, in order of strength:
  //   1. Fetch the whole file and hold it as a blob object URL, so
  //      the handoff starts the main element from bytes already in
  //      hand — zero silence at the seam, which is the window where
  //      a sleeping phone's battery police reap background pages.
  //   2. If the fetch cannot complete, warm the browser cache on the
  //      detached element instead (the original mechanism).
  // Gated on the current track's cushion: prefetch does not start
  // until the playing song has >= 15s buffered ahead, so the next
  // song never starves the current one on a waking radio.
  const preloadNext = useCallback(() => {
    try {
      // BANDWIDTH YIELD (2026-11-12): a prefetch in flight aborts if
      // the PLAYING track's cushion later drains under 5s — the
      // current song's stream outranks the next song's download. The
      // fetch may restart on a later tick once the cushion recovers
      // (the >= 15s start gate below gives the pair hysteresis).
      if (
        blobAbortRef.current &&
        currentRef.current >= 0 &&
        bufferedAhead() < 5
      ) {
        blobAbortRef.current.abort();
        blobAbortRef.current = null;
      }
      const idx = peekNext();
      const tr = CATALOG[idx];
      if (!tr) return;
      if (blobRef.current?.idx === idx) return;
      if (idx === preloadIdxRef.current) return;
      const audio = audioRef.current;
      if (audio && currentRef.current >= 0 && bufferedAhead() < 15) {
        return; // Cushion first; the clock interval retries.
      }
      if (blobFetchIdxRef.current === idx) return;
      blobFetchIdxRef.current = idx;
      const controller = new AbortController();
      blobAbortRef.current = controller;
      void (async () => {
        try {
          const res = await fetch(tr.src, { signal: controller.signal });
          if (!res.ok) throw new Error("prefetch failed");
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          if (blobRef.current) URL.revokeObjectURL(blobRef.current.url);
          blobRef.current = { idx, url };
          preloadIdxRef.current = idx;
        } catch {
          // A deliberate yield (bandwidth abort above) is not a
          // failure: skip the cache-warm fallback, which would pull
          // the same bytes over the same hungry radio.
          if (controller.signal.aborted) return;
          // Fallback: warm the cache on the detached element.
          try {
            if (preloadIdxRef.current !== idx) {
              preloadIdxRef.current = idx;
              if (!preloadRef.current) {
                preloadRef.current = new Audio();
                preloadRef.current.preload = "auto";
              }
              preloadRef.current.src = tr.src;
              preloadRef.current.load();
            }
          } catch {
            // Preload is a courtesy to the handoff, never a failure path.
          }
        } finally {
          if (blobFetchIdxRef.current === idx) blobFetchIdxRef.current = -1;
          if (blobAbortRef.current === controller) blobAbortRef.current = null;
        }
      })();
    } catch {
      // Preload is a courtesy to the handoff, never a failure path.
    }
  }, [peekNext, bufferedAhead]);

  const updateMediaSession = useCallback((idx: number) => {
    const tr = CATALOG[idx];
    if (!tr) return;
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: tr.title,
          artist: ARTIST,
          album: tr.project,
          artwork: artworkFor(tr.project),
        });
      }
    } catch {
      // Media Session is garnish; never let it break playback.
    }
  }, []);

  const loadTrack = useCallback(
    (idx: number, autoplay: boolean) => {
      const tr = CATALOG[idx];
      const audio = audioRef.current;
      if (!tr || !audio) return;
      const outgoing = currentRef.current;
      if (outgoing >= 0 && outgoing !== idx && !navBackRef.current) {
        historyRef.current.push(outgoing);
      }
      navBackRef.current = false;
      setHasPrev(historyRef.current.length > 0);
      currentRef.current = idx;
      hideFlushRef.current = null;
      listenedRef.current = 0;
      lastTimeRef.current = 0;
      sampleAtRef.current = Date.now();
      lastProgressRef.current = 0;
      lastProgressAtRef.current = Date.now();
      stallAttemptsRef.current = 0;
      stallHintRef.current = false;
      stallSinceRef.current = 0;
      ladderStageRef.current = 0;
      ladderProbeRef.current = null;
      ladderReloadsRef.current = 0;
      // A track change buries any same-track error retry episode
      // still counting down for the outgoing song.
      errRetryRef.current = null;
      setNowIdx(idx);
      setTrackClock({ elapsed: 0, duration: tr.durationSec ?? 0 });
      updateMediaSession(idx);
      // The seam: if the prefetch holds this track's bytes, the main
      // element starts from memory and the boundary has no network
      // silence in it at all. Otherwise it loads the way it always
      // did, from the warmed cache or the network.
      const held = blobRef.current;
      if (currentBlobRef.current && currentBlobRef.current !== held?.url) {
        URL.revokeObjectURL(currentBlobRef.current);
        currentBlobRef.current = null;
      }
      if (held && held.idx === idx) {
        audio.src = held.url;
        currentBlobRef.current = held.url;
        blobRef.current = null;
      } else {
        audio.src = tr.src;
      }
      recEvent("track", {
        track: tr.title,
        ct: 0,
        dur: tr.durationSec ?? 0,
        buf: 0,
        rs: audio.readyState,
        ns: audio.networkState,
        paused: audio.paused,
      });
      if (autoplay) {
        audio.play().catch(() => handleTrackError());
      }
      // This track is rolling: warm the one after it.
      preloadIdxRef.current = -1;
      preloadNext();
      // A track change overwrites the reopen save on the spot: the
      // outgoing song (finished, skipped, or stepped away from) is
      // never what a reopen resurrects. audio.currentTime has just
      // been reset by the src change and listenedRef zeroed above,
      // so this writes the new track at its honest zero.
      persistResume(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [updateMediaSession, preloadNext, persistResume],
  );

  // THE HANDOFF: report first, but never WAIT on the report.
  // reportPlay captures the outgoing play synchronously (track,
  // listened, duration) and its POST settles in the background; the
  // next track loads and starts immediately. The old shape awaited
  // the network before even setting the next src — with the screen
  // off, a sleeping phone stalls that POST indefinitely, the song
  // ends, and nothing ever starts (Matteo's report, 2026-11-11).
  const advance = useCallback(
    (natural: boolean) => {
      void reportPlay(natural);
      failStreakRef.current = 0;
      errBurstRef.current = { count: 0, lastAt: 0 };
      // The set machine decides what a track end means here: walk
      // the set, re-run it under an armed project loop, repeat the
      // song under an armed song loop, or hand the deck back to the
      // shuffle. Whatever it answers loads through the same track
      // machinery as any other handoff.
      const action = decideAdvance(
        currentRef.current,
        setRef.current,
        natural,
        loopRef.current,
      );
      setRef.current = action.set;
      syncSetUi();
      loadTrack(action.kind === "shuffle" ? pickNext() : action.index, true);
    },
    [reportPlay, pickNext, loadTrack, syncSetUi],
  );

  const handleTrackError = useCallback(() => {
    failStreakRef.current += 1;
    if (failStreakRef.current > CATALOG.length) {
      // Everything failed in a row: stop advancing, stay calm.
      setIsPlaying(false);
      return;
    }
    // SAME-TRACK RETRY FIRST (2026-11-16, the handoff cascade): six
    // or seven songs skipped back to back in an elevator while the
    // phone changed networks — every fresh track inherited the same
    // dead stream and died the same death. An error now reattaches
    // THIS track at the last heard position, three attempts across
    // several seconds of backoff, before any advance is allowed.
    // Only sustained failure across the whole retry window earns a
    // skip; a genuinely broken file still gets one, just honestly.
    const idx = currentRef.current;
    const audio = audioRef.current;
    const tr = idx >= 0 ? CATALOG[idx] : undefined;
    if (audio && tr) {
      const ep =
        errRetryRef.current?.track === idx
          ? errRetryRef.current
          : { track: idx, attempts: 0, at: 0, pending: false };
      errRetryRef.current = ep;
      if (ep.pending) return; // a retry is already counting down
      if (ep.attempts < 3) {
        ep.attempts += 1;
        ep.at = Date.now();
        ep.pending = true;
        const BACKOFFS = [1200, 2500, 4500];
        const backoff =
          BACKOFFS[Math.min(ep.attempts - 1, BACKOFFS.length - 1)] ?? 1200;
        recEvent("errretry", { ...recSnap(), stage: ep.attempts });
        window.setTimeout(() => {
          ep.pending = false;
          // The deck moved on while the backoff ran — a skip, an
          // advance, a play event that buried the episode — or the
          // listener paused from the lock screen in the meantime:
          // stand down either way.
          if (currentRef.current !== idx || errRetryRef.current !== ep)
            return;
          if (msPauseStampRef.current >= ep.at) return;
          const pos = lastProgressRef.current;
          const resume = () => {
            try {
              audio.currentTime = pos;
            } catch {
              // Not seekable yet: play from wherever it lands.
            }
            audio.removeEventListener("loadedmetadata", resume);
          };
          audio.addEventListener("loadedmetadata", resume);
          audio.src =
            blobRef.current?.idx === idx ? blobRef.current.url : tr.src;
          void audio.play().catch(() => undefined);
        }, backoff);
        return;
      }
    }
    // Burst cap: three error advances inside 10s of each other is a
    // wedged element falling down its own staircase (the haunted skip
    // cascade), not three bad tracks. Stop on the current track and
    // stay calm; the outer failStreak ceiling above still bounds all.
    const now = Date.now();
    const burst = errBurstRef.current;
    const inBurst = burst.lastAt > 0 && now - burst.lastAt <= 10000;
    const count = inBurst ? burst.count + 1 : 1;
    errBurstRef.current = { count, lastAt: now };
    if (count >= 3) {
      errBurstRef.current = { count: 0, lastAt: 0 };
      setIsPlaying(false);
      setLastAward("THAT TRACK WON'T PLAY — PRESS PLAY TO TRY AGAIN");
      window.setTimeout(() => setLastAward(null), 5000);
      return;
    }
    // SPACED ADVANCE (2026-11-16): an error advance may never land
    // within 8s of the last one. With the same-track retries in
    // front, an advance is already rare; this spacing is the hard
    // floor under the cascade — errors alone can slow the deck to a
    // crawl, never set it running through songs.
    const wait = Math.max(1200, lastErrAdvanceAtRef.current + 8000 - now);
    window.setTimeout(() => {
      lastErrAdvanceAtRef.current = Date.now();
      errRetryRef.current = null;
      // Same rule as the natural handoff: settle in the background,
      // load the next track now — never gate playback on the POST.
      // Inside a set, an error walks the set's order like a skip
      // (never a loop); the set ends where its order runs out.
      void reportPlay(false);
      const action = decideAdvance(
        currentRef.current,
        setRef.current,
        false,
        loopRef.current,
      );
      setRef.current = action.set;
      syncSetUi();
      loadTrack(action.kind === "shuffle" ? pickNext() : action.index, true);
    }, wait);
  }, [reportPlay, pickNext, loadTrack, syncSetUi, recSnap]);

  // THE STALL EVALUATION (extracted 2026-11-13, the wake-side fix).
  // This is the ladder block the 250ms interval used to carry inline,
  // lifted unchanged into a callback so stall supervision has more
  // than one driver: the interval still calls it every tick, and the
  // audio element's own waiting/stalled hints call it the moment the
  // element complains, while the page is alive to hear them. Every
  // rule inside is the ladder's own, preserved exactly: the cushion
  // gate, the honest wall-clock freeze clock (the caller samples
  // progress first where it can; the readings here are live either
  // way), the stage timings, the probe-gated reload, the per-track
  // reload cap. It never runs on a paused element — a user pause is
  // sacred and no evaluation may speak over it.
  const evaluateStall = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || audio.paused || audio.ended) return;
    if (currentRef.current < 0) return;
    // CUSHION GATE (2026-11-12): with more than a second of audio in
    // hand there is no stall to recover from — the ladder stands down
    // entirely: no timing, no stages. A genuine network stall drains
    // the cushion first; only then may a freeze start timing.
    const nowMs = Date.now();
    // FREEZE is wall-clock time since the playhead was last observed
    // to move — lastProgressAtRef, stamped by the sampler. No
    // position-vs-snapshot race: throttled background timers once
    // desynced the two readings and the verdict cried frozen over a
    // healthy song.
    const frozenFor =
      lastProgressAtRef.current > 0 ? nowMs - lastProgressAtRef.current : 0;
    if (bufferedAhead() > 1 || frozenFor < 1000) {
      // Cushion in hand, or motion observed within the last second:
      // healthy. Stand down and reset.
      ladderStageRef.current = 0;
      ladderProbeRef.current = null;
      return;
    }
    const stage = ladderStageRef.current;
    const tr = CATALOG[currentRef.current];
    if (frozenFor >= 17000 && stage < 4) {
      ladderStageRef.current = 4;
      recEvent("watchdog", { ...recSnap(), stage: 4 });
      if (tr && ladderProbeRef.current?.ok && ladderReloadsRef.current < 2) {
        ladderReloadsRef.current += 1;
        const pos = lastProgressRef.current;
        const resume = () => {
          try {
            audio.currentTime = pos;
          } catch {
            // Not seekable yet: play from wherever it lands.
          }
          audio.removeEventListener("loadedmetadata", resume);
        };
        audio.addEventListener("loadedmetadata", resume);
        audio.src =
          blobRef.current?.idx === currentRef.current
            ? blobRef.current.url
            : tr.src;
        void audio.play().catch(() => undefined);
        // A reload buys a fresh ladder window for this freeze.
        lastProgressAtRef.current = nowMs;
        ladderStageRef.current = 0;
        ladderProbeRef.current = null;
      } else {
        // No proven network, or the reload cap is spent: the error
        // path takes the track from here.
        ladderStageRef.current = 0;
        ladderProbeRef.current = null;
        handleTrackError();
      }
    } else if (frozenFor >= 12000 && stage < 3) {
      ladderStageRef.current = 3;
      recEvent("watchdog", { ...recSnap(), stage: 3 });
      if (tr && navigator.onLine) {
        void fetch(tr.src, { method: "HEAD" })
          .then((res) => {
            ladderProbeRef.current = { ok: res.ok };
          })
          .catch(() => {
            ladderProbeRef.current = { ok: false };
          });
      } else {
        ladderProbeRef.current = { ok: false };
      }
    } else if (frozenFor >= 9000 && stage < 2) {
      ladderStageRef.current = 2;
      recEvent("watchdog", { ...recSnap(), stage: 2 });
      try {
        audio.currentTime = audio.currentTime + 0.05;
      } catch {
        // Not seekable: the nudge below still applies.
      }
      void audio.play().catch(() => undefined);
    } else if (frozenFor >= 5000 && stage < 1) {
      ladderStageRef.current = 1;
      recEvent("watchdog", { ...recSnap(), stage: 1 });
      void audio.play().catch(() => undefined);
    }
  }, [bufferedAhead, recSnap, handleTrackError]);

  // Publish the evaluation for the ears that live in other effects.
  useEffect(() => {
    stallEvalRef.current = evaluateStall;
  }, [evaluateStall]);

  const ensureAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    audio.addEventListener("ended", () => {
      // Final sample first: the tail of the track counts too, then
      // the handoff fires. Driven by the element's own event, never
      // by a timer — timers are exactly what a sleeping phone takes.
      recEvent("ended", recSnap());
      sampleProgress(true);
      void advance(true);
    });
    audio.addEventListener("timeupdate", () => {
      // The media clock keeps ticking while a song plays in the
      // dark; sample from it so background minutes are real minutes.
      sampleProgress();
    });
    audio.addEventListener("error", () => {
      recEvent("error", recSnap());
      if (currentRef.current >= 0) handleTrackError();
    });
    audio.addEventListener("play", () => {
      recEvent("play", recSnap());
      isPlayingRef.current = true;
      setIsPlaying(true);
      // A play event ends a stolen-audio episode too, settled latch
      // included (the pause listener below does the same): the sound
      // is back, so a later steal starts a fresh episode.
      stolenRef.current = null;
      try {
        if ("mediaSession" in navigator)
          navigator.mediaSession.playbackState = "playing";
      } catch {
        // Garnish only.
      }
    });
    audio.addEventListener("pause", () => {
      recEvent("pause", recSnap());
      // Hidden-pause discrimination (2026-11-16, sleep fix v2): fix
      // v1's blind spot. The auto-resume branch keys off
      // isPlayingRef, and this listener used to clear it on ANY
      // pause — so an EVENTED pause in the dark (the system pausing
      // the element as the phone slept) disarmed the only recovery
      // before it could run, and the music stayed dead till wake.
      // Now a pause is judged before it is obeyed: one that lands
      // while the page is HIDDEN, with no Media Session pause stamp
      // behind it, is a steal, not an intent — the playing flag
      // stands, the save keeps wasPlaying, and the tick's episode
      // machinery raises its bounded attempts as it does for an
      // event-less steal. Pauses while visible never reach this
      // branch, and a lock-screen pause carries our own stamp from
      // the Media Session handler below: both stay sacred, exactly
      // as before.
      const hiddenSteal =
        document.visibilityState === "hidden" &&
        isPlayingRef.current &&
        Date.now() - msPauseStampRef.current > 1500;
      if (hiddenSteal) {
        recEvent("hiddenpause", recSnap());
        try {
          if ("mediaSession" in navigator)
            navigator.mediaSession.playbackState = "paused";
        } catch {
          // Garnish only.
        }
        persistResume(true);
        return;
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      try {
        if ("mediaSession" in navigator)
          navigator.mediaSession.playbackState = "paused";
      } catch {
        // Garnish only.
      }
      // Any pause event ends a stolen-audio episode (see stolenRef).
      stolenRef.current = null;
      // The pause is a fact the reopen must honor: write the save
      // with the playing flag already down (isPlayingRef was cleared
      // above), so a restored page never autoplays over his intent.
      persistResume(true);
    });
    audio.addEventListener("playing", () => {
      // Real motion again: the watchdog stands down for this track.
      recEvent("playing", recSnap());
      // Motion also buries a same-track error retry episode: the
      // stream healed, the next error starts a fresh count.
      errRetryRef.current = null;
      stallAttemptsRef.current = 0;
      stallHintRef.current = false;
      stallSinceRef.current = 0;
      ladderStageRef.current = 0;
      ladderProbeRef.current = null;
      lastProgressAtRef.current = Date.now();
      updatePositionState();
    });
    const onStallHint = () => {
      stallHintRef.current = true;
      recEvent("stallhint", recSnap());
      // The element's own distress signal is a supervisor tick too
      // (2026-11-13): evaluate the stall right now instead of waiting
      // for the interval's next beat. The evaluation's own gates
      // decide whether anything is actually wrong.
      stallEvalRef.current?.();
    };
    audio.addEventListener("stalled", onStallHint);
    audio.addEventListener("waiting", onStallHint);
    audioRef.current = audio;
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.setActionHandler("play", () => {
          recEvent("msaction", { ...recSnap(), note: "play" });
          void audio.play().catch(() => undefined);
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          recEvent("msaction", { ...recSnap(), note: "pause" });
          // Stamp our own deliberate pause BEFORE the element hears
          // it, so the pause listener's hidden-pause discrimination
          // can tell this lock-screen intent from a bare system
          // pause landing in the dark (sleep fix v2, 2026-11-16).
          msPauseStampRef.current = Date.now();
          audio.pause();
        });
        navigator.mediaSession.setActionHandler("nexttrack", () => {
          recEvent("msaction", { ...recSnap(), note: "nexttrack" });
          void advance(false);
        });
        navigator.mediaSession.setActionHandler("previoustrack", () => {
          recEvent("msaction", { ...recSnap(), note: "previoustrack" });
          void goPrevious();
        });
      }
    } catch {
      // Handlers are best-effort.
    }
    return audio;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advance, handleTrackError, sampleProgress, persistResume]);

  const restartTrack = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || currentRef.current < 0) return;
    await reportPlay(false);
    listenedRef.current = 0;
    lastTimeRef.current = 0;
    sampleAtRef.current = Date.now();
    audio.currentTime = 0;
    persistResume(true);
    await audio.play().catch(() => undefined);
  }, [reportPlay, persistResume]);

  const startPlayback = useCallback(() => {
    const audio = ensureAudio();
    try {
      const nav = navigator as unknown as {
        audioSession?: { type: string };
      };
      if (nav.audioSession) nav.audioSession.type = "playback";
    } catch {
      // iOS garnish only.
    }
    setStarted(true);
    void requestWakeLock();
    if (currentRef.current < 0) {
      loadTrack(pickNext(), true);
    } else {
      // A restored track may have waited behind the start screen:
      // anchor the sampler at the press so the wait is never
      // credited as listening, then play from the saved position.
      lastTimeRef.current = audio.currentTime;
      sampleAtRef.current = Date.now();
      lastProgressRef.current = audio.currentTime;
      lastProgressAtRef.current = Date.now();
      void audio.play().catch(() => undefined);
    }
  }, [ensureAudio, loadTrack, pickNext, requestWakeLock]);

  // PRESS START on the start screen: dismiss it into the player. On the
  // player home the tap is also the playback gesture, so it runs the
  // engine start; on a song page it only dismisses, leaving that page's
  // own play flow untouched.
  const pressStart = useCallback(
    (mode: "shuffle" | "cham") => {
      setBooted(true);
      if (view !== "player") return;
      if (mode === "cham" && chamIndices().length > 0) {
        setPendingCham(true);
      } else {
        startPlayback();
      }
    },
    [view, startPlayback],
  );

  // Jump to a row of the running playlist: the list keeps its order,
  // the playhead moves. The outgoing play settles the way NEXT
  // settles it, and the queue's seat moves only once the settle is
  // captured, so a natural end mid-settle can never skip a row.
  const jumpToPlaylist = useCallback(
    async (rowPos: number) => {
      const s = setRef.current;
      if (!s || s.kind !== "playlist") return;
      const idx = s.tracks[rowPos];
      if (idx === undefined) return;
      if (idx === currentRef.current && audioRef.current) {
        setRef.current = { ...s, pos: rowPos };
        syncSetUi();
        await restartTrack();
        return;
      }
      ensureAudio();
      setStarted(true);
      void requestWakeLock();
      bagRef.current = bagRef.current.filter((i) => i !== idx);
      if (currentRef.current >= 0) {
        await reportPlay(false);
      }
      // The deck may have moved while the settle flew (a natural end
      // walked the list on). The listener's press still wins: seat
      // the queue on the row they picked, if this list still runs.
      if (setRef.current && setRef.current.kind === "playlist") {
        setRef.current = { ...setRef.current, pos: rowPos };
        syncSetUi();
      }
      failStreakRef.current = 0;
      loadTrack(idx, true);
    },
    [ensureAudio, loadTrack, reportPlay, requestWakeLock, restartTrack, syncSetUi],
  );

  // PREVIOUS: step back one track in this session's play order. The
  // in-flight play settles exactly the way NEXT settles it (reportPlay
  // first), and loadTrack is told not to push the track being left —
  // stepping back shrinks the stack instead of ping-ponging. Inside
  // a playlist, PREVIOUS walks the LIST back instead; at the top of
  // the list it restarts the current track, never falls into the
  // shuffle silently.
  const goPrevious = useCallback(async () => {
    const s = setRef.current;
    if (s && s.kind === "playlist") {
      if (s.pos > 0) {
        await jumpToPlaylist(s.pos - 1);
      } else {
        await restartTrack();
      }
      return;
    }
    const prev = historyRef.current.pop();
    setHasPrev(historyRef.current.length > 0);
    if (prev === undefined) return;
    // Stepping back leaves the set behind: the visit is over.
    endSet();
    await reportPlay(false);
    failStreakRef.current = 0;
    navBackRef.current = true;
    loadTrack(prev, true);
  }, [reportPlay, loadTrack, endSet, jumpToPlaylist, restartTrack]);

  // Play one catalog track directly (a Recent Plays row): same engine
  // start as the first PLAY tap, same settle-then-load path as NEXT,
  // and the track leaves the shuffle bag so it can't repeat early.
  const playCatalogIndex = useCallback(
    async (idx: number) => {
      if (idx < 0 || !CATALOG[idx]) return;
      setView("player");
      if (idx === currentRef.current && audioRef.current) {
        await restartTrack();
        return;
      }
      // A hand-picked song ends any running set: the visit is over
      // and the shuffle owns what follows. (playSet arms its set
      // after this call, so a set's own first track survives it.)
      endSet();
      ensureAudio();
      setStarted(true);
      void requestWakeLock();
      bagRef.current = bagRef.current.filter((i) => i !== idx);
      if (currentRef.current >= 0) {
        await reportPlay(false);
      }
      failStreakRef.current = 0;
      loadTrack(idx, true);
    },
    [
      ensureAudio,
      loadTrack,
      reportPlay,
      requestWakeLock,
      restartTrack,
      endSet,
    ],
  );

  // Play a whole project — the set. The queue is built by the gate
  // at this press: the listener's current board rank (the road
  // query's, refreshed on its own beat) decides whether the set
  // runs whole or gives its first song only. The first track starts
  // through the ordinary pick path; the set arms behind it, and the
  // end-of-track machine walks it from there. Starting a set while
  // one runs replaces it.
  const playSet = useCallback(
    (project: string) => {
      if (!chamLive() && isChamProject(project)) return;
      const indices: number[] = [];
      CATALOG.forEach((t, i) => {
        if (t.project === project) indices.push(i);
      });
      const rank = roadLite.data?.rank ?? null;
      const set = startSet(project, indices, rank);
      if (!set) return;
      const first = set.tracks[0];
      if (first === undefined) return;
      void playCatalogIndex(first);
      setRef.current = set;
      syncSetUi();
    },
    [playCatalogIndex, roadLite.data?.rank, syncSetUi],
  );

  // Open a playlist and play it: the Winamp window, in the player's
  // own pixel chrome. Entries resolve title + project to catalog
  // indices at load, the way onPlayTrack resolves them; a row the
  // catalog no longer carries drops out of the list rather than
  // sitting there as a dead press. No rank gate anywhere near this:
  // startPlaylist plays the whole list for whoever pressed it.
  const openPlaylist = useCallback(
    (
      name: string,
      source: "hearts" | "loved" | "cham" | "project" | "custom",
      indices: number[],
      startPos = 0,
    ) => {
      // Already listening to a track in this list (a resumed cHam
      // track pressing PLAY #cHam, 2026-12-25): arm the queue at
      // that seat and open the window — never report the in-flight
      // play and restart the list from the top.
      const curPos =
        currentRef.current >= 0 ? indices.indexOf(currentRef.current) : -1;
      const list = startPlaylist(
        name,
        indices,
        curPos >= 0 ? curPos : startPos,
      );
      if (!list) return;
      const first = list.tracks[list.pos];
      if (first === undefined) return;
      setPlaylistWin({ name, source, tracks: [...list.tracks] });
      setPlaylistOpen(true);
      setPlaylistShuffled(false);
      setView("player");
      if (curPos < 0) void playCatalogIndex(first);
      setRef.current = list;
      syncSetUi();
    },
    [playCatalogIndex, syncSetUi],
  );

  // Selecting #cHam from player home while a track is already loaded
  // only opens the playlist window. It must not restart the drop,
  // replace the running queue, or move the current playhead: playback
  // changes only when a row (or another transport control) is pressed.
  // With nothing loaded yet, the button keeps its PLAY meaning.
  const selectChamPlaylist = useCallback(() => {
    const indices = chamIndices();
    if (indices.length === 0) return;
    if (!started || currentRef.current < 0) {
      openPlaylist("#cHam", "cham", indices);
      return;
    }
    const s = setRef.current;
    const chamQueueLive =
      !!s && s.kind === "playlist" && s.project === "#cHam";
    setPlaylistWin({
      name: "#cHam",
      source: "cham",
      tracks: chamQueueLive ? [...s.tracks] : indices,
    });
    setPlaylistOpen(true);
    if (!chamQueueLive) setPlaylistShuffled(false);
    setView("player");
  }, [openPlaylist, started]);

  const openProject = useCallback(
    (project: string, indices: number[]) =>
      openPlaylist(project, "project", indices),
    [openPlaylist],
  );

  const openPlaylistEntries = useCallback(
    (
      name: string,
      source: "hearts" | "loved" | "cham" | "project" | "custom",
      entries: { title: string; project: string }[],
    ) => {
      const indices: number[] = [];
      for (const e of entries) {
        const idx = CATALOG.findIndex(
          (t) => t.title === e.title && t.project === canonicalProject(e.project),
        );
        if (idx >= 0) indices.push(idx);
      }
      openPlaylist(name, source, indices);
    },
    [openPlaylist],
  );

  // The cHam launch press: armed on the start screen, fired once
  // the playlist machine exists. Plays the whole drop front to back.
  useEffect(() => {
    if (!pendingCham) return;
    setPendingCham(false);
    const indices = chamIndices();
    // A restored cHam track is already cued at its saved seat and
    // position behind the start screen: openPlaylist arms the queue
    // there without restarting, and this press is the play gesture
    // that resumes it. A restored non-cHam track falls through to
    // openPlaylist's ordinary settle-and-play-from-the-top path.
    const resumingCham =
      currentRef.current >= 0 && indices.includes(currentRef.current);
    openPlaylist("#cHam", "cham", indices);
    if (resumingCham) startPlayback();
  }, [pendingCham, openPlaylist, startPlayback]);

  const playHeartsPlaylist = useCallback(
    (favorites: RoadData["favorites"]) => {
      openPlaylistEntries(
        "YOUR HEARTS",
        "hearts",
        favorites.map((f) => ({ title: f.trackTitle, project: f.project })),
      );
    },
    [openPlaylistEntries],
  );

  const ensureToken = useCallback(async () => {
    const id = identityRef.current ?? (await ensureGuest());
    return id?.token;
  }, [ensureGuest]);

  const playCustomPlaylist = useCallback(
    (name: string, entries: PlaylistEntry[]) => {
      openPlaylistEntries(name, "custom", entries);
    },
    [openPlaylistEntries],
  );

  const playLovedPlaylist = useCallback(
    (tracks: LoveBoardData["tracks"]) => {
      openPlaylistEntries(
        "MOST LOVED",
        "loved",
        tracks.map((t) => ({ title: t.title, project: t.project })),
      );
    },
    [openPlaylistEntries],
  );

  // A row press inside the window: jump within the running list, or
  // re-arm a finished list from that row.
  const pressPlaylistRow = useCallback(
    (rowPos: number) => {
      const s = setRef.current;
      if (
        s &&
        s.kind === "playlist" &&
        playlistWin &&
        s.project === playlistWin.name
      ) {
        void jumpToPlaylist(rowPos);
      } else if (playlistWin) {
        openPlaylist(
          playlistWin.name,
          playlistWin.source,
          playlistWin.tracks,
          rowPos,
        );
      }
    },
    [jumpToPlaylist, openPlaylist, playlistWin],
  );

  // Winamp shuffle: the rows ahead of the playhead change order in
  // place. Pressing it again reshuffles what is still ahead.
  const shufflePlaylist = useCallback(() => {
    const s = setRef.current;
    if (!s || s.kind !== "playlist") return;
    // A browsed playlist is not the running queue; SHUF in its window
    // must never reshuffle some other list behind the listener's back.
    if (!playlistWin || s.project !== playlistWin.name) return;
    const next = shuffleRemaining(s);
    setRef.current = next;
    setPlaylistShuffled(true);
    setPlaylistWin((w) =>
      w && w.name === next.project ? { ...w, tracks: [...next.tracks] } : w,
    );
    syncSetUi();
    preloadIdxRef.current = -1;
  }, [playlistWin, syncSetUi]);

  // Un-heart a row inside Your Hearts: the heart comes off and the
  // row leaves the list, the way a Winamp user deletes a row. If the
  // row is the one playing, the song plays out and the list walks on
  // from the row that followed it.
  const unheartPlaylistRow = useCallback(
    (rowPos: number) => {
      if (!playlistWin || playlistWin.source !== "hearts") return;
      const idx = playlistWin.tracks[rowPos];
      if (idx === undefined) return;
      const tr = CATALOG[idx];
      if (!tr) return;
      heartPlaylist.toggle({ trackTitle: tr.title, project: tr.project }, true);
      setPlaylistWin({
        ...playlistWin,
        tracks: playlistWin.tracks.filter((_, i) => i !== rowPos),
      });
      const s = setRef.current;
      if (s && s.kind === "playlist" && s.project === playlistWin.name) {
        const at = s.tracks[rowPos] === idx ? rowPos : s.tracks.indexOf(idx);
        if (at >= 0) {
          const tracks = s.tracks.filter((_, i) => i !== at);
          if (tracks.length === 0) {
            endSet();
          } else {
            const pos = at <= s.pos ? s.pos - 1 : s.pos;
            setRef.current = { ...s, tracks, pos };
            syncSetUi();
          }
        }
      }
    },
    [endSet, heartPlaylist, playlistWin, syncSetUi],
  );

  // The loop is one switch; its scope is the deck's context, read
  // at the seam by the set machine: song in the shuffle, set in a
  // set, the whole list in a playlist (the window's REPEAT). The
  // button shows which scope it holds right now.
  const toggleLoop = useCallback(() => {
    const next = !loopRef.current;
    loopRef.current = next;
    setLoopOn(next);
  }, []);

  // Recent Plays entries resolve against the catalog by title +
  // project (the exact pair they were logged from); title alone is
  // the fallback. No match means the row simply doesn't play.
  const playRecent = useCallback(
    (trackTitle: string, project: string) => {
      let idx = CATALOG.findIndex(
        (t) => t.title === trackTitle && t.project === canonicalProject(project),
      );
      if (idx < 0) idx = CATALOG.findIndex((t) => t.title === trackTitle);
      if (idx >= 0) void playCatalogIndex(idx);
    },
    [playCatalogIndex],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void requestWakeLock();
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
      void wakeLockRef.current?.release().catch(() => undefined);
    }
  }, [requestWakeLock]);

  // --- Charles live popup: pause the radio, resume it after ---------------
  // Opening the live window pauses Zone audio and remembers the track and
  // position. Closing, minimizing, or the stream ending resumes that same
  // track at that same position, but only when it was playing before and
  // the listener did not touch playback while the window was up: a manual
  // play, track change, or seek during the popup cancels the resume, and
  // a listener who had already paused stays paused.
  const liveResumeRef = useRef<{
    wasPlaying: boolean;
    track: number;
    pos: number;
  } | null>(null);
  const onLivePopupOpen = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      liveResumeRef.current = null;
      return;
    }
    const wasPlaying = isPlayingRef.current && !audio.paused;
    liveResumeRef.current = {
      wasPlaying,
      track: currentRef.current,
      pos: audio.currentTime,
    };
    if (wasPlaying) audio.pause();
  }, []);
  const onLivePopupDismiss = useCallback(() => {
    const snap = liveResumeRef.current;
    liveResumeRef.current = null;
    const audio = audioRef.current;
    if (!snap?.wasPlaying || !audio) return;
    if (currentRef.current !== snap.track) return;
    if (!audio.paused) return;
    if (Math.abs(audio.currentTime - snap.pos) > 2.5) return;
    audio.currentTime = snap.pos;
    void audio.play().catch(() => undefined);
  }, []);

  // --- Listening clock: accumulate from the audio clock, display 1/sec --------
  useEffect(() => {
    if (!started) return;
    let lastShownSec = -1;
    const t = window.setInterval(() => {
      const audio = audioRef.current;
      if (!audio) return;
      if (!audio.paused && !audio.ended) {
        // Credit and progress tracking live in the shared sampler;
        // timeupdate events feed it too, so a track playing in the
        // dark accumulates exactly like one on screen. The sampler
        // runs FIRST: it is what stamps lastProgressAtRef, the last
        // moment the playhead was observed to move, and every
        // position reading in this tick is taken after that
        // observation, never before it.
        sampleProgress();
        const ct = audio.currentTime;
        // The tick testifies about its own spacing (2026-11-13): if
        // the page was suspended since the last beat, this writes the
        // gap event before anything else reads the silence as data.
        recTickGap(recSnap());
        recHeartbeat(recSnap());
        updatePositionState();
        // Prefetch runs on the cushion rule now: offer it every tick
        // and let preloadNext itself refuse until the playing track
        // has >= 15s buffered ahead.
        preloadNext();
        // THE STALL LADDER lives in evaluateStall now (extracted
        // 2026-11-13, the wake-side fix) — the same evaluation the
        // element's stall hints invoke directly. Its header tells the
        // ladder's whole story: the cushion gate, the honest freeze
        // clock, the gentle rungs, the probe-gated reload. A user
        // pause never reaches here (paused branch below).
        evaluateStall();
        // Near the end: make sure the next file is warm. Normally
        // loadTrack already aimed the preload; this catches the bag
        // having changed under us (a manual jump filtered a track).
        if (
          isFinite(audio.duration) &&
          audio.duration > 0 &&
          audio.duration - ct < 60
        ) {
          preloadNext();
        }
      } else {
        lastTimeRef.current = audio.currentTime;
        sampleAtRef.current = Date.now();
        // Auto-resume (Addendum 2): the element sits paused. If the UI
        // state says playing and no pause event ever landed, this is
        // a silent steal/freeze, not a user pause — raise (or
        // continue) the episode and try to take the sound back from
        // the element's frozen position. Bounded: at most 3 attempts,
        // spaced by the stall window (6s, 3s on a stall hint); then
        // settle paused and stop trying. Since 2026-11-15 the branch
        // also runs while the page is HIDDEN: a steal-pause in the
        // dark previously had no recovery path at all until wake (the
        // ladder skips paused elements; the reconcile needs a
        // visibility event), and a page left paused is the page
        // Chrome freezes. Whatever throttled beats this interval gets
        // in the dark now spend the same bounded attempts. If the
        // page was fully suspended this interval never ran, and the
        // foreground reconcile covers the return instead.
        if (
          audio.paused &&
          !audio.ended &&
          isPlayingRef.current &&
          currentRef.current >= 0
        ) {
          // An episode belongs to the track that raised it; a track
          // change buries it, settled latch and all.
          if (
            stolenRef.current &&
            stolenRef.current.track !== currentRef.current
          ) {
            stolenRef.current = null;
          }
          // Settled latch (2026-11-15): a settled episode stays
          // settled — no fresh episode, no more attempts, no more
          // stamps — until an element 'play' or 'pause' event (the
          // listeners above null the episode) or the track change
          // just handled clears it. The tick itself never clears it.
          if (!stolenRef.current?.settled) {
            const freshEpisode = stolenRef.current === null;
            const ep = stolenRef.current ?? {
              attempts: 0,
              lastTryAt: 0,
              track: currentRef.current,
              settled: false,
            };
            stolenRef.current = ep;
            const dark = document.visibilityState === "hidden";
            if (freshEpisode && dark) {
              // First sight of a dark pause: stamp it, so the next
              // field night testifies instead of posing for a
              // screenshot. Recorder-only; the branch behaves the same.
              recEvent("darkpause", { ...recSnap(), stage: 0 });
            }
            const spacing = stallHintRef.current ? 3000 : 6000;
            if (
              ep.attempts < 3 &&
              Date.now() - ep.lastTryAt >= spacing
            ) {
              ep.attempts += 1;
              ep.lastTryAt = Date.now();
              if (dark) {
                recEvent("darkpause", { ...recSnap(), stage: ep.attempts });
              }
              void audio.play().catch(() => undefined);
            } else if (
              ep.attempts >= 3 &&
              Date.now() - ep.lastTryAt >= spacing
            ) {
              // Retries exhausted: settle per mechanism A, and latch
              // the episode so the settle is final for this steal.
              ep.settled = true;
              setIsPlaying(false);
              setLastAward("THAT TRACK WON'T PLAY — PRESS PLAY TO TRY AGAIN");
              window.setTimeout(() => setLastAward(null), 5000);
            }
          }
        }
      }
      // Ease any settled-below-projection difference down gently
      // (~1.5s) rather than letting the live counter drop in one step.
      if (easeRef.current > 0) {
        easeRef.current = Math.max(0, easeRef.current - easeRef.current * 0.18 - 0.002);
      }
      // LIVE SCORE projection: banked points + the in-flight play's
      // fractional minute points (listened/60) + any settling/easing
      // residue. Guests see the same ticking math off the session
      // clock — it just never banks to a name.
      const livePoints = identityRef.current
        ? sessionBankedRef.current +
          settlingRef.current +
          easeRef.current +
          listenedRef.current / 60
        : sessionListenedRef.current / 60;
      const shownSec = Math.floor(sessionListenedRef.current);
      if (shownSec !== lastShownSec) {
        lastShownSec = shownSec;
        setSessionClock({
          elapsed: sessionListenedRef.current,
          finishes: sessionFinishesRef.current,
          banked: sessionBankedRef.current,
          livePoints,
        });
        setTrackClock({
          elapsed: audio.currentTime || 0,
          duration:
            isFinite(audio.duration) && audio.duration > 0
              ? audio.duration
              : (nowTrack?.durationSec ?? 0),
        });
      }
    }, 250);
    return () => window.clearInterval(t);
  }, [started, nowTrack, sampleProgress, preloadNext, evaluateStall]);

  // Flush the in-progress play if the page goes away mid-track.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && listenedRef.current >= 5) {
        // Marker FIRST: the reconcile on return must know this track's
        // play was already banked here, so it settles instead of
        // re-reporting or error-skipping (mechanism C).
        hideFlushRef.current = {
          trackIdx: currentRef.current,
          at: Date.now(),
        };
        void reportPlay(false);
        // reportPlay captured the bank synchronously (listenedRef is
        // already zeroed): the save written now can never resurrect
        // seconds this flush just claimed.
        persistResume(true);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [reportPlay, persistResume]);

  // Pagehide (2026-11-11): the kill itself. visibilitychange covers
  // most departures, but a page torn down by the OS can reach pagehide
  // with its bank unflushed. Bank exactly like the hide-flush does —
  // capture first, then write the save with the claim already made —
  // so a death loses at most the sub-5s tail, and claims nothing twice.
  useEffect(() => {
    const onPageHide = () => {
      if (currentRef.current < 0) return;
      if (listenedRef.current >= 5) {
        hideFlushRef.current = {
          trackIdx: currentRef.current,
          at: Date.now(),
        };
        void reportPlay(false);
      }
      persistResume(true);
      // The flight recorder's goodbye: a ring ending in pagehide is
      // a clean close. A ring that just stops is a death, and the
      // next boot files it.
      recGoodbye(recSnap());
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [reportPlay, persistResume, recSnap]);

  // Foreground reconcile (mechanism A) + THE WAKE-SIDE CLIMB
  // (2026-11-13). On returning to the window, if the UI believes it
  // is playing but the element disagrees — another app stole the
  // phone's audio, or the element froze while suspended — settle
  // against reality. Never errors, never advances.
  //
  // The 2026-11-13 diagnosis named why the old reconcile was not
  // enough: every supervisor lives on the 250ms interval, and a
  // hidden, silenced page can lose that interval for minutes — the
  // ladder never got the chance to be wrong, it never ran. The wake
  // is therefore a tick in its own right, and the reconcile may now
  // climb the ladder's CHEAP RUNGS on return: the first play()
  // attempt it always made, then — if the playhead is still frozen
  // after a short window — another play() nudge (L1), then the L2
  // micro-seek. The hard rungs stay where they belong: L4's reload
  // fires only through the interval ladder with its proven-network
  // gate, never on wake alone. Baselines are re-anchored first, as
  // they always were, so every reading after a suspension is honest.
  // A user pause is sacred throughout: the UI wanting playback is
  // the entry gate, and every rung re-checks it before acting.
  useEffect(() => {
    const WAKE_CHECK_MS = 1500;
    let timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const reconcile = () => {
      if (reconcileBusyRef.current) return;
      const audio = audioRef.current;
      if (!audio || currentRef.current < 0 || !isPlayingRef.current) return;
      const trackIdx = currentRef.current;
      const stalled =
        Date.now() - lastProgressAtRef.current > 4000 &&
        audio.currentTime <= lastProgressRef.current + 0.05;
      if (!audio.paused && !stalled) return; // honestly playing
      reconcileBusyRef.current = true;
      // Re-anchor every progress baseline at the element's position
      // NOW. Across a suspension the wall clock jumped while the
      // audio clock may not have; if the stall watchdog keeps judging
      // from the pre-sleep baseline, its first act on return is a
      // spurious src reset — the hiccupy catch-up heard after long
      // unattended sessions. From here, everything measures fresh.
      lastTimeRef.current = audio.currentTime;
      sampleAtRef.current = Date.now();
      lastProgressRef.current = audio.currentTime;
      lastProgressAtRef.current = Date.now();
      stallSinceRef.current = 0;
      ladderStageRef.current = 0;
      ladderProbeRef.current = null;
      const marker = hideFlushRef.current;
      if (marker && marker.trackIdx === trackIdx) {
        // This play was already banked by the hide-flush: just settle
        // at the element's true position, no resume, no report.
        hideFlushRef.current = null;
        lastTimeRef.current = audio.currentTime;
        setIsPlaying(false);
        reconcileBusyRef.current = false;
        return;
      }
      const anchorCt = audio.currentTime;
      // Motion again means the return healed itself: stand down.
      // (The sampler keeps lastProgressAtRef honest, but the direct
      // position read here is the wake path's own witness.) A fat
      // cushion AND resumed progress is the cushion gate's stand-down
      // in its own terms; progress alone ends the climb regardless —
      // a moving playhead is not a stall.
      const resumed = () =>
        currentRef.current !== trackIdx ||
        !isPlayingRef.current ||
        (!audio.paused && audio.currentTime > anchorCt + 0.05);
      const settleCalm = () => {
        lastTimeRef.current = audio.currentTime;
        setIsPlaying(false);
        setLastAward("THAT TRACK WON'T PLAY — PRESS PLAY TO TRY AGAIN");
        window.setTimeout(() => setLastAward(null), 5000);
        reconcileBusyRef.current = false;
      };
      const climbL2 = () => {
        if (resumed()) {
          reconcileBusyRef.current = false;
          return;
        }
        // L2, the micro-seek: unstick the decoder, then play.
        ladderStageRef.current = Math.max(ladderStageRef.current, 2);
        recEvent("watchdog", { ...recSnap(), stage: 2, note: "wake" });
        try {
          audio.currentTime = audio.currentTime + 0.05;
        } catch {
          // Not seekable: the nudge below still applies.
        }
        void audio.play().catch(() => undefined);
        later(() => {
          if (resumed()) {
            reconcileBusyRef.current = false;
            return;
          }
          // The cheap rungs are spent. Settle calm on this track,
          // per mechanism A; if the element is still unpaused and
          // frozen, the interval ladder — awake now — owns whatever
          // harder judgment comes next, probe gate and all.
          settleCalm();
        }, WAKE_CHECK_MS);
      };
      const climbL1 = () => {
        if (resumed()) {
          reconcileBusyRef.current = false;
          return;
        }
        // L1, the gentle nudge, one rung up from the first attempt.
        ladderStageRef.current = Math.max(ladderStageRef.current, 1);
        recEvent("watchdog", { ...recSnap(), stage: 1, note: "wake" });
        void audio.play().catch(() => undefined);
        later(climbL2, WAKE_CHECK_MS);
      };
      // One recovery attempt at the element's own position — the
      // attempt this reconcile always made. Its promise resolving is
      // not proof of motion, so the climb checks the playhead itself
      // a short window later.
      void audio
        .play()
        .then(() => {
          later(climbL1, WAKE_CHECK_MS);
        })
        .catch(() => {
          // Focus/autoplay policy says no: settle calm on this track.
          settleCalm();
        });
    };
    wakeEvalRef.current = reconcile;
    const onWake = () => {
      // The wake testifies first: if the page was suspended, the gap
      // event lands now, not at the interval's next throttled beat.
      recTickGap(recSnap());
      reconcile();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") onWake();
    };
    const onResume = () => onWake();
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("resume", onResume);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("focus", onWake);
      timers.forEach((id) => window.clearTimeout(id));
      timers = [];
    };
  }, []);

  // Freeze last-gasp (2026-11-16, sleep fix v2): the Page Lifecycle
  // freeze event is the last code a page being put on ice is
  // guaranteed to run. If the durable save says the listener left it
  // playing — the same wasPlaying intent the reopen honors — spend
  // that final beat on one play() attempt: a page that enters the
  // frozen state already playing gives the browser no silent page
  // to keep frozen, while a page he paused himself is never touched
  // (the save's flag is down and the gate holds). Best-effort by
  // construction: a page frozen before the event, or killed
  // outright, runs nothing at all — the wake reconcile and the
  // reopen save remain the real recoveries, this is only the last
  // word the dying page gets to say.
  useEffect(() => {
    const onFreeze = () => {
      const audio = audioRef.current;
      if (!audio || currentRef.current < 0 || !audio.paused) return;
      let wasPlaying = isPlayingRef.current;
      try {
        const raw = localStorage.getItem(RESUME_KEY);
        if (raw) {
          const save = JSON.parse(raw) as { wasPlaying?: unknown };
          if (typeof save.wasPlaying === "boolean")
            wasPlaying = save.wasPlaying;
        }
      } catch {
        // No readable save: the live flag is the testimony we have.
      }
      if (!wasPlaying) return;
      recEvent("freezegasp", recSnap());
      void audio.play().catch(() => undefined);
    };
    document.addEventListener("freeze", onFreeze);
    return () => document.removeEventListener("freeze", onFreeze);
  }, [recSnap]);

  // --- Flight recorder: boot judgment + lifecycle ears (2026-11-11) -----------
  // On mount, judge the previous session: if its ring does not end in
  // a pagehide goodbye, it died in the dark, and this boot files the
  // anonymous death report by itself. Then keep this session's ears
  // open: visibility, freeze/resume, pageshow, network changes.
  useEffect(() => {
    const death = recBoot();
    if (death) {
      void api
        .reportCrash({
          uaFamily: death.uaFamily,
          diedAt: death.diedAt,
          events: death.events,
        })
        .catch(() => undefined);
    }
    const snap = () => recSnap();
    const onVis = () => recEvent("visibility", snap());
    const onFreeze = () => recEvent("freeze", snap());
    const onResume = () => {
      recEvent("resume", snap());
      // A resumed page is a woken page (2026-11-13): run the wake
      // evaluation now — gap testimony plus the reconcile's climb —
      // instead of waiting for a visibility change that may never
      // come (a frozen page can resume while already visible).
      wakeEvalRef.current?.();
    };
    const onShow = (ev: PageTransitionEvent) =>
      recEvent("pageshow", { ...snap(), note: ev.persisted ? "persisted" : "fresh" });
    const onOnline = () =>
      recEvent("online", {
        ...snap(),
        note: (navigator as { connection?: { effectiveType?: string } }).connection
          ?.effectiveType,
      });
    const onOffline = () => recEvent("offline", snap());
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("freeze", onFreeze);
    document.addEventListener("resume", onResume);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("freeze", onFreeze);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Resume on reopen (2026-11-11) ------------------------------------------
  // One shot, on mount: judge the durable save (./resume). A good save
  // means the previous page died mid-song — OS kill on a long dark
  // run, crash, torn-down tab. Instead of the cold shuffle a reopen
  // used to serve, his song is cued at his position, the sampler
  // baselines are anchored there (a restore is not a seek the wall
  // clock should pay for), and the unreported bank rides back into
  // listenedRef, where the play's one eventual report claims it —
  // exactly once, alongside whatever he hears after the return.
  // A refresh still boots to the start screen (2026-12-25, his
  // correction of the V4.0.2 bypass): the restored song rests cued
  // behind PRESS START / PLAY #cHam, silent, and either press
  // resumes it at the saved position with its queue armed. Nothing
  // autoplays and nothing skips the main page.
  useEffect(() => {
    if (restoreTriedRef.current) return;
    restoreTriedRef.current = true;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(RESUME_KEY);
    } catch {
      raw = null;
    }
    if (!raw) return;
    const verdict = judgeResume(raw, Date.now(), (s) => {
      let i = CATALOG.findIndex(
        (t) => t.title === s.title && t.project === canonicalProject(s.project),
      );
      if (i < 0) i = CATALOG.findIndex((t) => t.src === s.src);
      return i;
    });
    if (!verdict.ok) {
      // A save that may not come back (stale, finished, gone, corrupt)
      // is cleared so it is never judged twice.
      try {
        localStorage.removeItem(RESUME_KEY);
      } catch {
        // Nothing to clear in a storage-less session.
      }
      return;
    }
    const { idx, save } = verdict;
    const tr = CATALOG[idx];
    if (!tr) return;
    // Cue behind the start screen, never past it (2026-12-25):
    // booted stays false so a refresh lands on the main page, and
    // the queue arms here so PRESS START resumes this track in
    // place and PLAY #cHam resumes it at its playlist seat instead
    // of restarting the drop from track one.
    if (save.queue) {
      const tracks: number[] = [];
      for (const [title, project] of save.queue.tracks) {
        const i = CATALOG.findIndex(
          (t) => t.title === title && t.project === canonicalProject(project),
        );
        if (i >= 0) tracks.push(i);
      }
      const pos = tracks.indexOf(idx);
      if (tracks.length > 0 && pos >= 0) {
        setRef.current = {
          project: save.queue.name,
          tracks,
          pos,
          kind: save.queue.kind,
        };
        syncSetUi();
        if (save.queue.kind === "playlist") {
          setPlaylistWin({
            name: save.queue.name,
            source: save.queue.name === "#cHam" ? "cham" : "project",
            tracks: [...tracks],
          });
        }
      }
    } else if (isChamProject(tr.project)) {
      // Saves from before queues rode along: a cHam track re-arms
      // the cHam playlist at its seat.
      const tracks = chamIndices();
      const pos = tracks.indexOf(idx);
      if (pos >= 0) {
        setRef.current = { project: "#cHam", tracks, pos, kind: "playlist" };
        syncSetUi();
        setPlaylistWin({ name: "#cHam", source: "cham", tracks: [...tracks] });
      }
    }
    const audio = ensureAudio();
    currentRef.current = idx;
    listenedRef.current = save.unreported;
    sessionListenedRef.current = save.unreported;
    lastTimeRef.current = save.pos;
    sampleAtRef.current = Date.now();
    lastProgressRef.current = save.pos;
    lastProgressAtRef.current = Date.now();
    stallAttemptsRef.current = 0;
    stallHintRef.current = false;
    setNowIdx(idx);
    setTrackClock({
      elapsed: save.pos,
      duration: save.dur || tr.durationSec || 0,
    });
    updateMediaSession(idx);
    const seek = () => {
      try {
        audio.currentTime =
          isFinite(audio.duration) && audio.duration > 1
            ? Math.min(save.pos, audio.duration - 0.5)
            : save.pos;
      } catch {
        // Not seekable yet: the baselines already sit at the saved
        // position, so the sampler simply starts counting from
        // wherever the element can begin.
      }
      lastTimeRef.current = save.pos;
      audio.removeEventListener("loadedmetadata", seek);
    };
    audio.addEventListener("loadedmetadata", seek);
    audio.src = tr.src;
    // Not started, not playing: the start screen owns the first
    // gesture. pressStart's engine start flips started and plays
    // this cued track from save.pos.
    preloadIdxRef.current = -1;
    preloadNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Song page intents ---------------------------------------------------------
  // PLAY on a song page starts the song at once, down the same engine
  // path Recent Plays rows use. A visitor with no identity yet gets
  // their guest account opened first — guests play and heart like
  // anyone; claiming a name is for locking the record in, not a gate.
  const playSongPage = useCallback(() => {
    if (songIdx < 0) return;
    if (identityRef.current) {
      void playCatalogIndex(songIdx);
    } else {
      void ensureGuest().then((id) => {
        if (id) void playCatalogIndex(songIdx);
      });
    }
  }, [songIdx, playCatalogIndex, ensureGuest]);

  // PLAY on a project page runs the project front to back through
  // the same playlist machine a folder tap uses. A visitor with no
  // identity yet gets their guest account opened first, like the
  // song page's PLAY.
  const playProjectPage = useCallback(() => {
    if (!projectEntry) return;
    const run = () => openProject(projectEntry.project, projectEntry.indices);
    if (identityRef.current) {
      run();
    } else {
      void ensureGuest().then((id) => {
        if (id) run();
      });
    }
  }, [projectEntry, openProject, ensureGuest]);

  // The song page's heart: the toggle itself, under whatever identity
  // the device holds (a guest's hearts save to the guest and merge
  // when the name is claimed).
  const heartSongPage = useCallback(() => {
    if (!songTrack) return;
    const args = { trackTitle: songTrack.title, project: songTrack.project };
    if (identityRef.current) {
      heartSong.toggle(args, songHearted);
    } else {
      void ensureGuest().then((id) => {
        if (id) heartSong.toggle(args, songHearted);
      });
    }
  }, [songTrack, heartSong, songHearted, ensureGuest]);

  // --- Identity -----------------------------------------------------------------
  const handleClaimed = useCallback(
    (id: Identity) => {
      adoptIdentity(id);
      // Re-ask the road under the fresh token right away: the cached
      // road answer belongs to the old session (a stale ok:false would
      // otherwise linger up to the refetch interval and read as "still
      // signed out" seconds after a successful sign-in).
      void queryClient.invalidateQueries({ queryKey: ["road"] });
    },
    [queryClient, adoptIdentity],
  );

  const handleSignOut = useCallback(async () => {
    const id = identityRef.current;
    if (id) {
      try {
        await api.signOut({ token: id.token });
      } catch {
        // Local sign-out stands regardless.
      }
    }
    setIdentity(null);
    try {
      localStorage.removeItem(ID_KEY);
    } catch {
      // Nothing to remove.
    }
  }, []);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const progressPct =
    trackClock.duration > 0
      ? Math.min(100, (trackClock.elapsed / trackClock.duration) * 100)
      : 0;

  // The playlist window's rows: the running queue while this list
  // owns the deck, the snapshot once it has handed the deck back.
  const playlistQueueLive =
    !!playlistWin &&
    activeSet?.kind === "playlist" &&
    activeSet.project === playlistWin.name;
  const playlistRows = playlistWin
    ? playlistQueueLive && activeSet
      ? activeSet.tracks
      : playlistWin.tracks
    : [];
  const playlistPos = playlistQueueLive && activeSet ? activeSet.pos : -1;

  return (
    <div
      className={`min-h-screen bg-[var(--bg)] text-[var(--text)] ${roomMode && view === "player" ? "room-mode" : ""}`}
      onPointerDown={pokeActivity}
    >
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {!booted && (
        <StartScreen onStart={pressStart} chamReady={chamIndices().length > 0} />
      )}

      {/* Charles live on YouTube: the white start screen serves the
          LIVE NOW / WATCH NOW option; past PRESS START the expanded
          window opens on its own. */}
      <LivePopup booted={booted} onOpen={onLivePopupOpen} onDismiss={onLivePopupDismiss} />

      {/* Masthead — an NES container title bar: the site's own frame */}
      <header className="px-4 pt-4">
        <div className="nes-container with-title px-4 py-3">
          <p className="title font-pixel text-[11px]">ZONE 00</p>
          <div className="flex items-stretch justify-between gap-3">
            <div>
              <p className="font-pixel text-[20px] leading-relaxed sm:text-[24px]">
                CHARLES HAMILTON
              </p>
              <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                ZONE 00 · the endless player
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Logo entered={booted} />
              <div className="chrome flex shrink-0 items-center gap-2">
                {isPlaying ? (
                  <>
                    <span
                      aria-hidden
                      className="inline-block h-[12px] w-[12px] bg-[var(--accent)]"
                    />
                    <span className="font-pixel text-[11px]">ON AIR</span>
                  </>
                ) : (
                  <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    {started ? "Paused" : "Not started"}
                  </span>
                )}
              </div>
            </div>
          </div>
          {birthdayToday && (
            <div className="mt-3 flex items-center gap-3 border-t border-[var(--border)] pt-3">
              <div className="min-w-0">
                <p
                  className="font-pixel text-[18px] leading-relaxed"
                  style={{ color: "var(--accent)" }}
                >
                  Happy Birthday Charles!
                </p>
                {heartsToday.data?.ok && (
                  <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    <span aria-hidden style={{ color: "var(--accent)" }}>
                      ♥
                    </span>{" "}
                    {heartsToday.data.count} hearts sent to Charles today
                  </p>
                )}
              </div>
              <div className="ml-auto">
                <BirthdayCake />
              </div>
            </div>
          )}
        </div>
      </header>

      <main>
        {/* ============================ PLAYER ============================ */}
        <section
          aria-label="Player"
          className={view === "player" ? "" : "hidden"}
        >
          {/* cHam launch: the new drop as a playlist, beside the
              shuffle. Arms itself when the catalog carries cHam. */}
          <div className="px-4 pt-4">
            <button
              type="button"
              disabled={chamIndices().length === 0}
              onClick={selectChamPlaylist}
              aria-label={
                started
                  ? "Open the cHam playlist without interrupting playback"
                  : "Play cHam, the new Charles Hamilton drop"
              }
              className="nes-btn is-pink font-pixel w-full px-6 py-4 text-[14px] disabled:opacity-60 sm:text-[16px]"
            >
              {chamIndices().length > 0
                ? started
                  ? "▶ #cHam — OPEN PLAYLIST"
                  : "▶ PLAY cHam — THE NEW DROP, FRONT TO BACK"
                : `cHam · CHRISTMAS DAY · 9AM EST · ${chamCountdown}`}
            </button>
          </div>

          {/* THE TAPE */}
          <div className="relative mt-4 overflow-hidden border-y-4 border-[var(--border)]">
            <div
              aria-label="The Tape: a pink tapestry that drifts while the music plays, and keeps breathing while paused"
              className={`tape-css block h-[34vh] ${isPlaying ? "is-playing" : "is-paused"}`}
            >
              <div className="tape-css-drift" />
              <div className="tape-css-columns" />
              <div className="tape-css-veil" />
            </div>
            {/* Session/score overlay: bounded on BOTH sides and clipped
                to the panel, so at phone width the text wraps and the
                score numerals shrink inside the box instead of crowding
                or clipping at the panel's right edge. The z-10 keeps the
                framed panel ABOVE the not-started PLAY veil below: the
                veil's 85% black otherwise paints over the panel (it is
                the later sibling) and crushes its border and text to
                unreadable in the idle states — the guest-idle miss of
                2026-11-14. pointer-events-none is already set, so taps
                still land on the veil's button. */}
            <div className="chrome pointer-events-none absolute left-3 right-3 top-3 z-10 overflow-hidden border-2 border-[var(--border)] bg-[var(--bg)]/70 px-3 py-2 text-right">
              <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Session
              </p>
              <p className="font-pixel mt-1 text-[20px] leading-none">
                {fmtTime(sessionClock.elapsed)}
              </p>
              <p className="font-data mt-1 break-words text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                {sessionClock.finishes} finished · {fmtPts2(sessionClock.banked)} pts
                banked
              </p>
              <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                {identity ? "Your live score" : "Live points"}
              </p>
              <p
                aria-label={`Live score: ${fmtPts2(sessionClock.livePoints)} points this session, ticking up as you listen`}
                className="font-pixel mt-1 max-w-full truncate text-[20px] leading-none text-[var(--accent)] sm:text-[24px]"
              >
                {fmtPts2(sessionClock.livePoints)}
              </p>
            </div>
            {!started && (
              <button
                type="button"
                onClick={startPlayback}
                aria-label="Play: start ZONE 00"
                className="absolute inset-0 flex w-full items-center justify-center bg-[var(--bg)]/85"
              >
                <span className="nes-btn is-pink px-8 py-6 text-center">
                  <span className="font-pixel block text-[36px] leading-none sm:text-[54px]">
                    PLAY
                  </span>
                  <span className="font-data mt-3 block text-[11px] uppercase tracking-[0.12em]">
                    One tap. Then it never ends.
                  </span>
                </span>
              </button>
            )}
          </div>

          {/* Now playing — framed like the site's other sections, its
              label riding the top border as a tab like every other
              section's (the same words it always carried, project and
              all); inside the frame the title is still the one break:
              it runs poster-wide */}
          <div className="px-4 pt-4">
            <div className="nes-container with-title px-4 pb-4 pt-4">
            <p className="title font-pixel text-[11px] uppercase">
              {nowTrack ? `Now playing · ${nowTrack.project}` : "Now playing"}
            </p>
            <div className="mt-3 flex items-start gap-3">
              {nowTrack && (
                <ProjectArt key={nowTrack.project} project={nowTrack.project} />
              )}
              <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
              <h1
                className={`font-pixel min-w-0 [overflow-wrap:anywhere] leading-[1.15] ${posterTitleSize(nowTrack?.title)}`}
              >
                {nowTrack ? nowTrack.title.toUpperCase() : "—"}
              </h1>
              {identity && nowTrack && (
                <HeartButton
                  size="now"
                  hearted={heartNow.display(nowHearted, {
                    trackTitle: nowTrack.title,
                    project: nowTrack.project,
                  })}
                  savedHearted={nowHearted}
                  pending={heartNow.isPending({
                    trackTitle: nowTrack.title,
                    project: nowTrack.project,
                  })}
                  label={
                    heartNow.display(nowHearted, {
                      trackTitle: nowTrack.title,
                      project: nowTrack.project,
                    })
                      ? `Unheart ${nowTrack.title}`
                      : `Heart ${nowTrack.title}`
                  }
                  onToggle={() =>
                    heartNow.toggle(
                      {
                        trackTitle: nowTrack.title,
                        project: nowTrack.project,
                      },
                      nowHearted,
                    )
                  }
                />
              )}
              </div>
            </div>
            {/* Progress: a hard-edged block bar, no knob */}
            <div
              className="meter mt-4 h-[12px] w-full"
              role="progressbar"
              aria-label="Track progress"
              aria-valuemin={0}
              aria-valuemax={Math.round(trackClock.duration)}
              aria-valuenow={Math.round(trackClock.elapsed)}
            >
              <div
                className="h-full bg-[var(--text)]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="font-data mt-2 flex justify-between text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              <span>{fmtTime(trackClock.elapsed)}</span>
              <span>{fmtTime(trackClock.duration)}</span>
            </div>
            {nowTrack && (
              <p className="mt-3">
                <a
                  href={songPath(nowIdx)}
                  onClick={(e) => {
                    e.preventDefault();
                    openSong(nowIdx);
                  }}
                  className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
                >
                  This song&rsquo;s page →
                </a>
                <button
                  type="button"
                  onClick={() => setPickerTrack({ title: nowTrack.title, project: nowTrack.project })}
                  className="font-data ml-4 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
                >
                  + Add to playlist
                </button>
              </p>
            )}
            {started && (
              <div className="mt-4 flex items-baseline justify-between border-t border-[var(--border)] pt-3">
                <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {identity
                    ? "Your score — live this session"
                    : "Points ticking — claim a name to bank them"}
                </p>
                <p className="font-pixel text-[20px] leading-none">
                  {fmtPts2(sessionClock.livePoints)}
                  <span className="font-data ml-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    pts
                  </span>
                </p>
              </div>
            )}
            {lastAward && (
              <p className="font-pixel mt-3 inline-block bg-[var(--accent)] px-2 py-1 text-[11px] text-[var(--on-accent)]">
                {lastAward}
              </p>
            )}
            </div>
          </div>

          {/* Transport — the site's button family: yellow, purple, pink, green */}
          <div className="chrome grid grid-cols-4 gap-3 px-4 py-4">
            <button
              type="button"
              aria-label="Previous track"
              onClick={() => void goPrevious()}
              disabled={
                !started || (!hasPrev && activeSet?.kind !== "playlist")
              }
              className="nes-btn is-yellow min-h-[56px] px-2 py-2 text-left disabled:opacity-40"
            >
              <span className="font-pixel text-[16px]">|◀</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                Previous
              </span>
            </button>
            <button
              type="button"
              aria-label="Back: restart this track"
              onClick={() => void restartTrack()}
              disabled={!started}
              className="nes-btn is-purple min-h-[56px] px-2 py-2 text-left disabled:opacity-40"
            >
              <span className="font-pixel text-[16px]">|◀◀</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                Restart
              </span>
            </button>
            <button
              type="button"
              aria-label={isPlaying ? "Pause" : "Play"}
              onClick={started ? togglePlay : startPlayback}
              className="nes-btn is-pink min-h-[56px] px-2 py-2 text-left"
            >
              <span className="font-pixel text-[16px]">
                {isPlaying ? "❚❚" : "▶"}
              </span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                {isPlaying ? "Pause" : "Play"}
              </span>
            </button>
            <button
              type="button"
              aria-label="Next track"
              onClick={() => void advance(false)}
              disabled={!started}
              className="nes-btn is-green min-h-[56px] px-2 py-2 text-left disabled:opacity-40"
            >
              <span className="font-pixel text-[16px]">▶▶|</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                Next
              </span>
            </button>
          </div>

          {/* The loop — one switch, two scopes. In the shuffle it
              holds the song; inside a set it holds the whole set.
              The label names the scope it holds right now. */}
          <div className="chrome px-4 pb-4">
            <button
              type="button"
              aria-label={
                loopOn
                  ? activeSet?.kind === "playlist"
                    ? "Repeat the playlist: on"
                    : activeSet
                      ? "Loop the set: on"
                      : "Loop the song: on"
                  : "Loop: off"
              }
              aria-pressed={loopOn}
              onClick={toggleLoop}
              disabled={!started}
              className={`nes-btn min-h-[48px] w-full px-3 py-2 text-left disabled:opacity-40 ${
                loopOn ? "is-primary" : ""
              }`}
            >
              <span className="font-pixel text-[16px]">↻</span>
              <span className="font-data ml-2 text-[11px] uppercase tracking-[0.12em]">
                {loopOn
                  ? activeSet?.kind === "playlist"
                    ? "Loop · List"
                    : activeSet
                      ? "Loop · Set"
                      : "Loop · Song"
                  : "Loop · Off"}
              </span>
            </button>
            {activeSet && (
              <p className="font-data mt-3 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
                {activeSet.kind === "playlist" ? "In a playlist — " : "In a set — "}
                <span className="text-[var(--text)]">{activeSet.project}</span>{" "}
                · song {Math.max(activeSet.pos, 0) + 1} of {activeSet.total}
                {activeSet.total === 1
                  ? " · then back to the shuffle"
                  : " · the shuffle takes it back at the end"}
                {activeSet.kind === "playlist" && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => setPlaylistOpen(true)}
                      className="text-[var(--text)] underline underline-offset-4"
                    >
                      Open the list →
                    </button>
                  </>
                )}
              </p>
            )}
          </div>

          <div className="chrome px-4 py-4">
            {identity?.guest ? (
              <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Listening as{" "}
                <span className="text-[var(--text)]">
                  {identity.name} <TripCode code={identity.code} />
                </span>{" "}
                —{" "}
                {sessionStale ? (
                  <>
                    session's out.{" "}
                    <button
                      type="button"
                      onClick={() => void healGuest()}
                      className="text-[var(--text)] underline underline-offset-4"
                    >
                      Pick your guest back up →
                    </button>
                  </>
                ) : (roadLite.data?.score ?? 0) > 0 ? (
                  <>
                    your plays count, and your points are saved on this
                    device.{" "}
                    <button
                      type="button"
                      onClick={() => setView("road")}
                      className="text-[var(--text)] underline underline-offset-4"
                    >
                      Claim a name to lock them in →
                    </button>
                  </>
                ) : (
                  "every finish reports to the board."
                )}
              </p>
            ) : identity ? (
              <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Listening as{" "}
                <span className="text-[var(--text)]">
                  {identity.name} <TripCode code={identity.code} />
                  {identity.bugHunter && <BugGlyph />}
                  {identity.builder && <HammerGlyph />}
                  {identity.champ && <ChampGlyph />}
                  {identity.hourglass && <HourglassGlyph />}
                </span>{" "}
                —{" "}
                {sessionStale ? (
                  <>
                    session's out.{" "}
                    <button
                      type="button"
                      onClick={() => setView("road")}
                      className="text-[var(--text)] underline underline-offset-4"
                    >
                      Sign back in →
                    </button>
                  </>
                ) : (
                  "every finish reports to the board."
                )}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setView("road")}
                className="font-data text-left text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                Listening as a guest — plays count here. Claim a name to
                lock them in →
              </button>
            )}
            <p className="font-data mt-3 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
              Shuffled with no repeats until the whole catalog has played.
              Score comes from the audio clock — it keeps counting with the
              screen off.
            </p>
          </div>

          <LiveWire
            identity={identity}
            onOpenHistory={() => {
              setView("standings");
              for (const delay of [80, 400]) {
                window.setTimeout(() => {
                  document
                    .querySelector('section[aria-label="History"]')
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, delay);
              }
            }}
          />

          <CatalogSearch
            identity={identity}
            sessionStale={sessionStale}
            onClaim={() => setView("road")}
            onPlayTrack={playRecent}
            onPlaySet={playSet}
            myRank={roadLite.data?.rank ?? null}
          />
        </section>

        {view === "folders" && (
          <Folders onOpenProject={openProject} />
        )}

        {/* =========================== STANDINGS =========================== */}
        {view === "standings" && (
          <Standings
            identity={identity}
            onClaim={() => setView("road")}
            onPlayTrack={playRecent}
            onPlayLovedPlaylist={playLovedPlaylist}
          />
        )}

        {/* ========================= #cHam STANDINGS ========================= */}
        {view === "cham" && <ChamBoard identity={identity} />}

        {/* ============================= MY ROAD ============================= */}
        {view === "road" &&
          (identity && !sessionStale && !identity.guest ? (
            <MyRoad
              identity={identity}
              onSignOut={() => void handleSignOut()}
              onPlayTrack={playRecent}
              onPlayHeartsPlaylist={playHeartsPlaylist}
            />
          ) : (
            <ClaimPanel
              onClaimed={handleClaimed}
              welcomeBackName={identity && !identity.guest ? identity.name : undefined}
              guestIdentity={identity?.guest ? identity : null}
            />
          ))}

        {view === "playlists" && (
          <PlaylistsPanel
            token={identity?.token}
            hearts={roadLite.data?.favorites ?? []}
            onPlay={playCustomPlaylist}
            onPlayHearts={() => playHeartsPlaylist(roadLite.data?.favorites ?? [])}
            ensureIdentity={ensureToken}
          />
        )}

        {/* ============================ SONG PAGE ============================ */}
        {view === "song" && (
          <SongPage
            track={songTrack}
            guest={!identity || !!identity.guest}
            hearted={heartSong.display(songHearted, {
              trackTitle: songTrack?.title ?? "",
              project: songTrack?.project ?? "",
            })}
            savedHearted={songHearted}
            heartPending={
              !!songTrack &&
              heartSong.isPending({
                trackTitle: songTrack.title,
                project: songTrack.project,
              })
            }
            onHeart={heartSongPage}
            onPlay={playSongPage}
            onBack={() => setView("player")}
            onOpenProject={openProjectPage}
            onAddToPlaylist={songTrack ? () => setPickerTrack({ title: songTrack.title, project: songTrack.project }) : undefined}
          />
        )}

        {/* =========================== PROJECT PAGE =========================== */}
        {view === "project" && (
          <ProjectPage
            entry={projectEntry}
            guest={!identity || !!identity.guest}
            onPlay={playProjectPage}
            onOpenSong={openSong}
            onBack={() => setView("player")}
          />
        )}

        {/* ============================ ADMIN PANEL ============================ */}
        {view === "backroom" &&
          (identity ? (
            <BackRoom identity={identity} />
          ) : (
            <ClaimPanel onClaimed={handleClaimed} />
          ))}
      </main>

      {/* Front nav — a ruled strip pinned to the bottom; the live view
          wears the site's lead pink */}
      <nav
        aria-label="Views"
        className="chrome sticky bottom-0 grid grid-cols-6 border-t-4 border-[var(--border)] bg-[var(--bg)]"
      >
        {(
          [
            ["player", "ZONE 00"],
            ["folders", "FOLDERS"],
            ["standings", "STANDINGS"],
            ["cham", "#cHam"],
            ["road", "MY ROAD"],
            ["playlists", "PLAYLISTS"],
          ] as [View, string][]
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-label={`View: ${label}`}
            aria-current={view === v ? "page" : undefined}
            onClick={() => setView(v)}
            className={`min-h-[52px] px-2 ${
              view === v
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--text)]"
            } ${v !== "playlists" ? "border-r border-[var(--border)]" : ""}`}
          >
            <span className={`font-pixel text-[8px] sm:text-[10px] ${v === "cham" && view !== v ? "text-[var(--accent)]" : ""}`}>{label}</span>
          </button>
        ))}
      </nav>

      <footer className="flex items-center justify-between px-4 py-3">
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--accent)]">
          The Listeners · a board for people who stay
        </p>
        <button
          type="button"
          aria-label="Open the admin panel: the track board"
          onClick={() => setView("backroom")}
          className="font-data px-2 py-2 text-[11px] uppercase tracking-[0.12em] text-[var(--accent)] underline underline-offset-4"
        >
          Admin panel
        </button>
      </footer>
      <p className="font-data px-4 pb-4 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
        If the player crashes, it reports the crash anonymously so we can
        fix it. Your listening stays yours.
      </p>

      {pickerTrack && (
        <AddToPlaylistPicker
          token={identity?.token}
          track={pickerTrack}
          ensureIdentity={ensureToken}
          onClose={() => setPickerTrack(null)}
        />
      )}

      {playlistOpen && playlistWin && (
        <PlaylistWindow
          name={playlistWin.name}
          source={playlistWin.source}
          tracks={playlistRows}
          pos={playlistPos}
          nowIdx={nowIdx}
          isPlaying={isPlaying}
          loopOn={loopOn}
          shuffled={playlistShuffled}
          onClose={() => setPlaylistOpen(false)}
          onRow={pressPlaylistRow}
          onUnheart={unheartPlaylistRow}
          onShuffle={shufflePlaylist}
          onToggleLoop={toggleLoop}
          onPrev={() => void goPrevious()}
          onTogglePlay={started ? togglePlay : startPlayback}
          onNext={() => void advance(false)}
        />
      )}
    </div>
  );
}


// ---------------------------------------------------------------------------
// BOARD WINDOW — a full board behind one button: an in-player overlay
// panel, not a page. The face stays short; the window carries the whole
// record. Escape or CLOSE puts it away; the page behind it never scrolls
// while it is open.
// ---------------------------------------------------------------------------

function BoardWindow({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-40 overflow-y-auto bg-[var(--bg)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b-4 border-[var(--border)] bg-[var(--bg)] px-4 py-3">
        <p className="font-pixel text-[13px]">{title}</p>
        <button
          type="button"
          onClick={onClose}
          className="nes-btn is-pink font-pixel px-4 py-2 text-[12px]"
        >
          CLOSE
        </button>
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PLAYLIST WINDOW — the Winamp playlist editor, translated into the
// player's pixel Apple flavor: the same window chrome as every other
// board window, rows numbered with their times right-aligned, the
// playing row lit, total time in the status bar at the foot, shuffle
// and repeat living in the window the way Winamp kept them. It feeds
// from Your Hearts and from Most Loved; the queue behind it is the
// set machine wearing a named list, minus the rank gate.
// ---------------------------------------------------------------------------

function PlaylistWindow({
  name,
  source,
  tracks,
  pos,
  nowIdx,
  isPlaying,
  loopOn,
  shuffled,
  onClose,
  onRow,
  onUnheart,
  onShuffle,
  onToggleLoop,
  onPrev,
  onTogglePlay,
  onNext,
}: {
  name: string;
  source: "hearts" | "loved" | "cham" | "project" | "custom";
  tracks: number[];
  pos: number;
  nowIdx: number;
  isPlaying: boolean;
  loopOn: boolean;
  shuffled: boolean;
  onClose: () => void;
  onRow: (rowPos: number) => void;
  onUnheart: (rowPos: number) => void;
  onShuffle: () => void;
  onToggleLoop: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
}) {
  const totalSec = tracks.reduce(
    (sum, idx) => sum + (CATALOG[idx]?.durationSec ?? 0),
    0,
  );
  return (
    <BoardWindow title={`${name} · PLAYLIST`} onClose={onClose}>
      <div className="px-4 pt-4">
        <div className="nes-container with-title px-4 py-3">
          <h3 className="title column-title font-pixel text-[11px]">{name}</h3>
          <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            {source === "hearts"
              ? "Every song you hearted, in order. Tap a row to jump."
              : source === "project"
                ? "The whole folder, front to back. Tap a row to jump."
                : source === "cham"
                ? "#cHam — the new drop, front to back. Tap a row to jump."
                : source === "custom"
                ? "Your list, in order. Tap a row to jump."
                : "The top 25 by hearts, in rank order. Tap a row to jump."}
          </p>
        </div>
      </div>

      {tracks.length === 0 ? (
        <p className="px-4 py-8 text-base leading-relaxed">
          Nothing on this list yet.
        </p>
      ) : (
        <ol className="mt-2">
          {tracks.map((idx, rowPos) => {
            const tr = CATALOG[idx];
            if (!tr) return null;
            const current = rowPos === pos && idx === nowIdx;
            return (
              <li
                key={`${idx}-${rowPos}`}
                className={`flex items-center gap-3 border-b border-[var(--border)] px-4 py-3 ${
                  current ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""
                }`}
              >
                <span className="font-pixel w-[36px] shrink-0 text-[14px]">
                  {current ? "▶" : rowPos + 1}
                </span>
                <button
                  type="button"
                  onClick={() => onRow(rowPos)}
                  aria-label={`Play ${tr.title}`}
                  aria-current={current ? "true" : undefined}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block break-words text-[16px] font-medium leading-snug">
                    {tr.title}
                  </span>
                  <span
                    className={`font-data block text-[11px] uppercase tracking-[0.12em] ${
                      current ? "" : "text-[var(--dim)]"
                    }`}
                  >
                    {tr.project}
                  </span>
                </button>
                {source === "hearts" && (
                  <button
                    type="button"
                    onClick={() => onUnheart(rowPos)}
                    aria-label={`Unheart ${tr.title} and remove it from the list`}
                    className="shrink-0 px-2 py-2"
                  >
                    <HeartIcon size={18} />
                  </button>
                )}
                <span className="font-data w-[52px] shrink-0 text-right text-[12px] tracking-[0.12em]">
                  {tr.durationSec ? fmtTime(tr.durationSec) : "--:--"}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {/* The status bar: count and total time, Winamp's foot of the
          window, with the transport and the two toggles riding it. */}
      <div className="sticky bottom-0 border-t-4 border-[var(--border)] bg-[var(--bg)] px-4 py-3">
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          {tracks.length} {tracks.length === 1 ? "song" : "songs"} ·{" "}
          {fmtTime(totalSec)} total
          {pos >= 0 && tracks.length > 0
            ? ` · song ${pos + 1} of ${tracks.length}`
            : ""}
        </p>
        <div className="mt-3 grid grid-cols-6 gap-2">
          <button
            type="button"
            aria-label="Previous track in the list"
            onClick={onPrev}
            className="nes-btn is-yellow min-h-[48px] px-1 py-2"
          >
            <span className="font-pixel text-[14px]">|◀</span>
          </button>
          <button
            type="button"
            aria-label={isPlaying ? "Pause" : "Play"}
            onClick={onTogglePlay}
            className="nes-btn is-pink min-h-[48px] px-1 py-2"
          >
            <span className="font-pixel text-[14px]">
              {isPlaying ? "❚❚" : "▶"}
            </span>
          </button>
          <button
            type="button"
            aria-label="Next track in the list"
            onClick={onNext}
            className="nes-btn is-green min-h-[48px] px-1 py-2"
          >
            <span className="font-pixel text-[14px]">▶▶|</span>
          </button>
          <button
            type="button"
            aria-label="Shuffle the rest of the list"
            aria-pressed={shuffled}
            onClick={onShuffle}
            className={`nes-btn min-h-[48px] px-1 py-2 ${shuffled ? "is-primary" : ""}`}
          >
            <span className="font-pixel text-[11px]">SHUF</span>
          </button>
          <button
            type="button"
            aria-label={loopOn ? "Repeat the list: on" : "Repeat the list: off"}
            aria-pressed={loopOn}
            onClick={onToggleLoop}
            className={`nes-btn min-h-[48px] px-1 py-2 ${loopOn ? "is-primary" : ""}`}
          >
            <span className="font-pixel text-[11px]">↻ RPT</span>
          </button>
        </div>
      </div>
    </BoardWindow>
  );
}

// One standings row, the same on the face and in the all-listeners window:
// rank, name with its marks, champ time, the day's bars, score. Minutes
// ride along only on your own row — the server sends nobody else's.
function ListenerRow({
  listener: l,
  identity,
}: {
  listener: BoardData["listeners"][number];
  identity: Identity | null;
}) {
  const mine = identity?.id === l.id;
  return (
    <li className="flex items-baseline gap-4 border-b border-[var(--border)] px-4 py-3">
      <span className="font-pixel w-[44px] shrink-0 text-[20px]">
        {l.rank}
      </span>
      <span
        aria-hidden
        className={`h-[16px] w-[8px] shrink-0 self-center ${
          mine ? "bg-[var(--accent)]" : "bg-transparent"
        }`}
      />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[16px] font-medium leading-snug">
          {l.name}{" "}
          <span className="font-data text-[11px] text-[var(--dim)]">
            <TripCode code={l.code} />
          </span>
          {l.bugHunter && <BugGlyph />}
          {l.builder && <HammerGlyph />}
          {l.champ && <ChampGlyph />}
          {l.hourglass && <HourglassGlyph />}
          <PresenceDot lastActiveMs={l.lastActiveMs} />
        </span>
        <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          {[
            ...(l.minutes !== null ? [`${l.minutes} min`] : []),
            ...(l.champMs > 0 ? [`${fmtReign(l.champMs)} as champ`] : []),
            ...(l.streakDays >= 2 ? [`${l.streakDays} day streak`] : []),
          ].join(" · ")}
        </span>
        <span className="mt-1 block">
          <DayBars bars={l.dayBars} />
        </span>
      </span>
      <span className="font-pixel shrink-0 text-[20px]">
        {fmtPts1(l.score)}
      </span>
    </li>
  );
}

// One Most Loved row, the same on the face and in the 2+ window: rank,
// title, project, hearts. A row in the catalog plays; one that is not
// (a hearted title the catalog no longer carries) just reads.
function LovedRow({
  track: t,
  onPlayTrack,
}: {
  track: LoveBoardData["tracks"][number];
  onPlayTrack: (trackTitle: string, project: string) => void;
}) {
  const playable = CATALOG.some(
    (x) => x.title === t.title && x.project === canonicalProject(t.project),
  );
  const body = (
    <>
      <span className="font-pixel w-[44px] shrink-0 text-[20px]">
        {t.rank}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[16px] font-medium leading-snug">
          {t.title}
        </span>
        <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          {t.project}
          {t.durationSec > 0 && ` · ${fmtTime(t.durationSec)}`}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <HeartIcon size={18} />
        <span className="font-pixel text-[18px]">{t.hearts}</span>
      </span>
    </>
  );
  return (
    <li className="border-b border-[var(--border)] px-4 py-3">
      {playable ? (
        <button
          type="button"
          onClick={() => onPlayTrack(t.title, t.project)}
          className="flex w-full items-center gap-4 text-left"
          aria-label={`Play ${t.title}`}
        >
          {body}
        </button>
      ) : (
        <div className="flex items-center gap-4">{body}</div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// #cHam STANDINGS — one-week points board (Dec 25 9am to Jan 1 9am EST):
// ranked by points gained listening to #cHam; distinct finished tracks
// out of 125 secondary, first to 100% crowned with the timestamp.
// ---------------------------------------------------------------------------

function fmtChamWhen(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " EST";
}

function ChamBoard({ identity }: { identity: Identity | null }) {
  const cham = useQuery({
    queryKey: ["cham-board"],
    queryFn: () => api.getChamBoard({}),
    refetchInterval: 30000,
  });
  if (!cham.data) return null;
  const d: ChamBoardData = cham.data;
  return (
    <section aria-label="#cHam standings" className="pb-6">
    <div className="px-4 pt-4">
      <div
        className="nes-container with-title px-4 py-3"
        style={{ borderColor: "var(--accent)" }}
      >
        <h2
          className="title column-title font-pixel text-[11px]"
          style={{ color: "var(--accent)" }}
        >
          #cHam STANDINGS
        </h2>
        <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
          ranked by points gained listening to #cHam · lanes race to 100%
          of {d.total} tracks · board stays up until the next major
          release · first to 100% took the crown
        </p>
        {d.firstComplete && (
          <p className="font-pixel mt-3 text-[13px] leading-relaxed text-[var(--accent)]">
            FIRST TO 100%: {d.firstComplete.name}{" "}
            <span className="font-data text-[11px] text-[var(--dim)]">
              <TripCode code={d.firstComplete.code} /> ·{" "}
              {fmtChamWhen(d.firstComplete.atMs)}
            </span>
          </p>
        )}
        {!d.live ? (
          <p className="mt-3 text-base leading-relaxed">
            The race opens at 9am EST. Nobody is on the board yet.
          </p>
        ) : d.listeners.length === 0 ? (
          <p className="mt-3 text-base leading-relaxed">
            No #cHam points yet. First points take the top spot.
          </p>
        ) : (
          <>
            <div
              aria-hidden
              className="font-data mt-3 flex justify-between pr-4 text-[10px] uppercase tracking-[0.12em] text-[var(--dim)]"
            >
              <span>Start</span>
              <span>25%</span>
              <span>50%</span>
              <span>75%</span>
              <span className="text-[var(--accent)]">Finish 100%</span>
            </div>
            <ol className="mt-1">
            {d.listeners.map((l) => (
              <li
                key={l.id}
                className="border-b border-dashed border-[var(--dim)] py-2"
              >
                <div className="flex items-baseline gap-3">
                  <span className="font-pixel text-[14px] text-[var(--accent)]">
                    {l.rank}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-[15px] font-semibold">
                    {l.name}{" "}
                    <span className="font-data text-[11px] text-[var(--dim)]">
                      <TripCode code={l.code} />
                    </span>
                    {identity?.id === l.id && (
                      <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--accent)]">
                        {" "}
                        · you
                      </span>
                    )}
                    {l.completeAtMs > 0 && (
                      <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--accent)]">
                        {" "}
                        · 100% {fmtChamWhen(l.completeAtMs)}
                      </span>
                    )}
                  </span>
                  <span className="whitespace-nowrap text-right">
                    <span className="font-pixel text-[14px] text-[var(--accent)]">
                      {l.points.toLocaleString("en-US", {
                        minimumFractionDigits: l.points % 1 ? 2 : 0,
                        maximumFractionDigits: 2,
                      })}{" "}
                      PTS
                    </span>
                    <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                      {l.finished}/{d.total} finished · {l.percent}%
                    </span>
                  </span>
                </div>
                <div aria-hidden className="relative mt-2 h-[16px] w-full pr-4">
                  <div
                    className="relative h-full w-full overflow-visible"
                    style={{
                      background:
                        "repeating-linear-gradient(90deg, rgba(255,105,180,0.16) 0 24px, rgba(255,105,180,0.07) 24px 48px)",
                      borderTop: "1px dashed rgba(255,105,180,0.55)",
                      borderBottom: "1px dashed rgba(255,105,180,0.55)",
                    }}
                  >
                    <div
                      className="h-full"
                      style={{
                        width: `${l.percent}%`,
                        background: "var(--accent)",
                      }}
                    />
                    <span
                      className="font-pixel absolute top-1/2 text-[12px] leading-none text-white"
                      style={{
                        left: `calc(${l.percent}% - 5px)`,
                        transform: "translateY(-50%)",
                        textShadow: "1px 1px 0 #000",
                      }}
                    >
                      ▶
                    </span>
                    {[25, 50, 75].map((tick) => (
                      <span
                        key={tick}
                        className="absolute top-0 h-full w-px bg-white/50"
                        style={{ left: `${tick}%` }}
                      />
                    ))}
                  </div>
                  <div
                    className="absolute right-0 top-0 h-full w-4"
                    style={{
                      background:
                        "repeating-conic-gradient(#fff 0% 25%, #000 0% 50%) 0 0 / 8px 8px",
                      border: "1px solid var(--accent)",
                    }}
                  />
                </div>
              </li>
            ))}
            </ol>
          </>
        )}
        {d.ended && (
          <p className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            Race closed Jan 1, 9am EST. Final board.
          </p>
        )}
      </div>
    </div>
    </section>
  );
}

// STANDINGS — the brag board. #1 crowned at poster scale; the giant rank
// numeral is this view's one deliberate grid break.
// ---------------------------------------------------------------------------

function Standings({
  identity,
  onClaim,
  onPlayTrack,
  onPlayLovedPlaylist,
}: {
  identity: Identity | null;
  onClaim: () => void;
  onPlayTrack: (trackTitle: string, project: string) => void;
  onPlayLovedPlaylist: (tracks: LoveBoardData["tracks"]) => void;
}) {
  const board = useQuery({
    queryKey: ["board", identity?.id ?? null],
    queryFn: () => api.getBoard({ token: identity?.token }),
    refetchInterval: 30000,
  });
  const love = useQuery({
    queryKey: ["love-board"],
    queryFn: () => api.getLoveBoard({}),
    refetchInterval: 30000,
  });
  const [showAll, setShowAll] = useState(false);

  if (board.isPending) {
    return (
      <section aria-label="Standings" className="px-4 py-10">
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Reading the board…
        </p>
      </section>
    );
  }
  if (board.error || !board.data) {
    return (
      <section aria-label="Standings" className="px-4 py-10">
        <p className="text-base">The board won't read right now.</p>
        <button
          type="button"
          onClick={() => void board.refetch()}
          className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
        >
          Try again
        </button>
      </section>
    );
  }

  const data: BoardData = board.data;
  const top = data.listeners[0];
  const rest = data.listeners.slice(1);

  return (
    <section aria-label="Standings">
      <div className="px-4 pt-4">
        <div className="nes-container with-title px-4 py-3">
          <h2 className="title column-title font-pixel text-[11px]">
            STANDINGS
          </h2>
          <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            Ranked by listening score · 1 pt a minute, counted fractionally
            second by second · +25 a first listen in a week ·
            scored time capped at 8 hours a day
          </p>
        </div>
      </div>


      {data.listeners.length === 0 ? (
        <div className="px-4 py-8">
          <p className="font-pixel text-[20px] leading-relaxed">
            THE BOARD IS EMPTY.
          </p>
          <p className="mt-3 max-w-[60ch] text-base leading-relaxed">
            No names claimed, no plays logged. The first listener to claim a
            name and let a track finish stands at № 1 alone.
          </p>
          <div aria-hidden className="mt-6">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="flex items-baseline gap-4 border-b border-dashed border-[var(--dim)] py-3"
              >
                <span className="font-pixel text-[20px] text-[var(--dim)]">
                  {n}
                </span>
                <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  — not yet claimed
                </span>
              </div>
            ))}
          </div>
          {!identity && (
            <button
              type="button"
              onClick={onClaim}
              className="nes-btn is-pink font-pixel mt-8 px-5 py-4 text-[16px]"
            >
              CLAIM YOUR NAME
            </button>
          )}
        </div>
      ) : (
        <>
          {/* № 1 — poster scale, in the site's container frame */}
          {top && (
            <div className="px-4 pt-4">
              <div className="nes-container with-title relative px-5 pb-5 pt-4">
                <p className="title font-pixel text-[11px]">THE CROWN</p>
                {/* The giant rank numeral, inset from the frame on
                    every side: a negative top offset gets the glyph's
                    top clipped flat by this wrapper, and at quarter
                    strength the pink read as dark mauve against the
                    panel (both fixed 2026-11-14). Half strength keeps
                    it a watermark under the full-pink score below. */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                >
                  <span className="font-pixel absolute right-2 top-2 text-[121px] leading-none text-[var(--accent)] opacity-50">
                    1
                  </span>
                </span>
                <p className="mt-3 break-words text-[24px] font-semibold leading-relaxed">
                  {top.name}{" "}
                  <span className="font-data text-[16px] text-[var(--dim)]">
                    <TripCode code={top.code} />
                  </span>
                  {top.bugHunter && <BugGlyph />}
                  {top.builder && <HammerGlyph />}
                  {top.champ && <ChampGlyph />}
                  {top.hourglass && <HourglassGlyph />}
                  <PresenceDot lastActiveMs={top.lastActiveMs} />
                </p>
                <p className="font-pixel mt-3 text-[54px] leading-[1.2] text-[var(--accent)]">
                  {fmtPts1(top.score)}
                </p>
                <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {[
                    ...(top.minutes !== null
                      ? [`${top.minutes} minutes`]
                      : []),
                    `${top.depth} deep`,
                    ...(top.streakDays >= 2
                      ? [`${top.streakDays} day streak`]
                      : []),
                  ].join(" · ")}
                </p>
                {top.reignSinceMs > 0 && (
                  <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    Reigning{" "}
                    <span className="text-[var(--accent)]">
                      {fmtReign(Date.now() - top.reignSinceMs)}
                    </span>
                    {top.reigns > 1 && <> · reign № {top.reigns}</>}
                    {top.reigns > 1 && (
                      <> · {fmtReign(top.champMs)} as champ all time</>
                    )}
                  </p>
                )}
                <div className="mt-2">
                  <DayBars bars={top.dayBars} />
                </div>
              </div>
            </div>
          )}

          <ol className="mt-4">
            {rest.slice(0, 9).map((l) => (
              <ListenerRow key={l.id} listener={l} identity={identity} />
            ))}
          </ol>

          {data.listeners.length > 10 && (
            <div className="px-4 pt-4">
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="nes-btn font-pixel w-full px-5 py-4 text-[14px]"
              >
                ALL LISTENERS
              </button>
            </div>
          )}

          <p className="font-data px-4 py-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {data.totals.listeners} listeners · {data.totals.plays} plays ·{" "}
            {data.totals.minutes} minutes,
            all time
          </p>

          {showAll && (
            <BoardWindow
              title="ALL LISTENERS"
              onClose={() => setShowAll(false)}
            >
              <ol>
                {data.listeners.map((l) => (
                  <ListenerRow key={l.id} listener={l} identity={identity} />
                ))}
              </ol>
            </BoardWindow>
          )}
        </>
      )}

      {love.data && (
        <MostLoved
          data={love.data}
          onPlayTrack={onPlayTrack}
          onPlayPlaylist={onPlayLovedPlaylist}
        />
      )}

      <HistorySection />
    </section>
  );
}


// ---------------------------------------------------------------------------
// THE LIVE WIRE — the board's headlines where the listening happens: a
// one-line strip under the player rotating the newest history, and, on
// arrival, a short catch-up of what moved while you were gone. Both read
// the same getHistory stream the HISTORY archive renders; tapping the
// strip opens that archive (the host wires the jump).
// ---------------------------------------------------------------------------

type HistoryItem = HistoryData["items"][number];

function pickCatchUp(
  items: HistoryItem[],
  sinceMs: number,
  myName: string | null,
): HistoryItem[] {
  const fresh = items.filter(
    (i) => i.kind === "crossing" && i.atMs > sinceMs,
  );
  const picks: HistoryItem[] = [];
  const take = (item: HistoryItem) => {
    if (picks.length < 3 && !picks.includes(item)) picks.push(item);
  };
  // Moves that touched you: you climbed, or you were crossed.
  if (myName) {
    for (const item of fresh) {
      if (
        item.crosserName === myName ||
        item.crossedNames.includes(myName)
      ) {
        take(item);
      }
    }
  }
  // The crown changing hands.
  for (const item of fresh) {
    if (item.crown) take(item);
  }
  // The biggest climbs left.
  const gain = (i: { oldRank: number; newRank: number }) =>
    i.oldRank - i.newRank;
  const climbs = fresh
    .filter(
      (i): i is HistoryItem & { oldRank: number; newRank: number } =>
        i.oldRank !== null && i.newRank !== null,
    )
    .sort((a, b) => gain(b) - gain(a));
  for (const item of climbs) take(item);
  return picks;
}

function LiveWire({
  identity,
  onOpenHistory,
}: {
  identity: Identity | null;
  onOpenHistory: () => void;
}) {
  const history = useQuery({
    queryKey: ["history"],
    queryFn: () => api.getHistory({}),
    refetchInterval: 30000,
  });
  const items = history.data?.items ?? [];
  const wireItems = items.slice(0, 8);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (wireItems.length < 2) return;
    const t = window.setInterval(() => setTick((v) => v + 1), 4000);
    return () => window.clearInterval(t);
  }, [wireItems.length]);
  const current =
    wireItems.length > 0 ? wireItems[tick % wireItems.length]! : null;

  // While you were gone — judged once, off the first read of the
  // stream, against the previous visit's stamp; the stamp for the next
  // visit is written in the same pass. A first visit has no stamp and
  // gets no block.
  const [catchUp, setCatchUp] = useState<HistoryItem[] | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const judgedRef = useRef(false);
  useEffect(() => {
    if (judgedRef.current || !history.data) return;
    judgedRef.current = true;
    let prev = 0;
    try {
      prev = Number(localStorage.getItem(LAST_VISIT_KEY) ?? 0) || 0;
      localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    } catch {
      prev = 0;
    }
    if (prev > 0) {
      setCatchUp(
        pickCatchUp(history.data.items, prev, identity?.name ?? null),
      );
    }
  }, [history.data, identity]);

  if (!current && (!catchUp || catchUp.length === 0)) return null;

  return (
    <div className="chrome px-4 pt-4">
      {catchUp && catchUp.length > 0 && !dismissed && (
        <div className="mb-3 border-2 border-[var(--border)] px-3 py-2">
          <div className="flex items-center justify-between gap-3">
            <p className="font-pixel text-[11px] uppercase text-[var(--accent)]">
              While you were gone
            </p>
            <button
              type="button"
              aria-label="Dismiss: while you were gone"
              onClick={() => setDismissed(true)}
              className="font-data px-2 text-[14px] leading-none text-[var(--dim)]"
            >
              ✕
            </button>
          </div>
          <ul className="mt-1">
            {catchUp.map((item, i) => (
              <li
                key={`gone-${item.atMs}-${i}`}
                className="border-b border-dashed border-[var(--dim)] py-2 last:border-b-0"
              >
                <p
                  className={`text-[15px] leading-relaxed ${
                    item.crown
                      ? "font-semibold text-[var(--accent)]"
                      : ""
                  }`}
                >
                  {item.crown && <ChampGlyph />}{" "}
                  {item.text}
                </p>
                <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {fmtAgo(item.atMs)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {current && (
        <button
          type="button"
          onClick={onOpenHistory}
          aria-label="The wire: latest board headlines. Open the full history."
          className="flex min-h-[44px] w-full items-center gap-3 border-2 border-[var(--border)] px-3 py-2 text-left"
        >
          <span className="font-pixel shrink-0 text-[11px] uppercase text-[var(--accent)]">
            The wire
          </span>
          <span
            key={`${current.atMs}-${current.text}`}
            className={`min-w-0 flex-1 truncate text-[15px] ${
              current.crown
                ? "font-semibold text-[var(--accent)]"
                : ""
            }`}
          >
            {current.crown && <ChampGlyph />}{" "}
            {current.kind === "update" && (
              <span className="font-data mr-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Site
              </span>
            )}
            {current.text}
          </span>
          <span className="font-data shrink-0 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {fmtAgo(current.atMs)}
          </span>
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// HISTORY — the board's life and the site's life in one stream, at the
// foot of the standings. The current reign stays pinned over the feed;
// below it, headlines newest first: every crossing on the board and
// every site update the operators post. The ALL and POINT BATTLE tabs
// narrow the server's merged stream; SITE UPDATES reads the server's
// own updates list, which the capped stream cannot crowd out.
// ---------------------------------------------------------------------------

function HistorySection() {
  const history = useQuery({
    queryKey: ["history"],
    queryFn: () => api.getHistory({}),
    refetchInterval: 30000,
  });
  const [filter, setFilter] = useState<"all" | "battle" | "updates">("all");

  const data: HistoryData | undefined = history.data;
  // The updates tab reads the server's own updates list, not a filter
  // of the capped merged stream — crossings mint faster than updates
  // land, so a filtered read goes empty while updates still exist.
  const items =
    filter === "updates"
      ? (data?.updates ?? [])
      : (data?.items.filter(
          (item) => filter === "all" || item.kind === "crossing",
        ) ?? []);

  const tabs = [
    ["all", "ALL"],
    ["battle", "POINT BATTLE"],
    ["updates", "SITE UPDATES"],
  ] as const;

  return (
    <section aria-label="History" className="mt-6">
      <div className="px-4">
        <div className="nes-container with-title px-4 py-3">
          <h3 className="title column-title font-pixel text-[11px]">
            HISTORY
          </h3>
          <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            Every pass on the board, and every change to the house —
            newest first.
          </p>
        </div>
      </div>

      <div className="px-4 pt-4">
        <div className="nes-container px-5 py-4">
          {history.isPending ? (
            <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              Reading the history…
            </p>
          ) : history.error || !data ? (
            <>
              <p className="text-base">The history won't read right now.</p>
              <button
                type="button"
                onClick={() => void history.refetch()}
                className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                Try again
              </button>
            </>
          ) : (
            <>
              {data.reign && (
                <div className="border-b-4 border-[var(--border)] pb-4">
                  <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    Pinned · the reign
                  </p>
                  <p className="mt-2 break-words text-[20px] font-semibold leading-relaxed">
                    {data.reign.name} <ChampGlyph />{" "}
                    <span className="font-data text-[14px] text-[var(--dim)]">
                      <TripCode code={data.reign.code} />
                    </span>
                  </p>
                  <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    Holds № 1 · reigning{" "}
                    <span className="text-[var(--accent)]">
                      {fmtReign(Date.now() - data.reign.sinceMs)}
                    </span>
                  </p>
                </div>
              )}

              <div
                className="mt-4 grid grid-cols-3 gap-2"
                role="group"
                aria-label="History filter"
              >
                {tabs.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={`font-pixel min-h-[44px] px-2 text-[11px] ${
                      filter === key
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border)] text-[var(--text)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {items.length === 0 ? (
                <p className="py-6 text-base leading-relaxed">
                  {data.items.length === 0
                    ? "Nothing yet. The board writes its own history."
                    : filter === "battle"
                      ? "No crossings on the record yet."
                      : "No site updates posted yet."}
                </p>
              ) : (
                <div className="mt-2 max-h-[430px] overflow-y-auto">
                  <ol>
                    {items.map((item, i) => (
                      <li
                        key={`${item.kind}-${item.id ?? "x"}-${item.atMs}-${i}`}
                        className="border-b border-dashed border-[var(--dim)] py-3 last:border-b-0"
                      >
                        <p
                          className={`text-[15px] leading-relaxed ${
                            item.crown
                              ? "font-semibold text-[var(--accent)]"
                              : ""
                          }`}
                        >
                          {item.crown && <ChampGlyph />}{" "}
                          {item.kind === "update" && (
                            <span className="font-data mr-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                              Site
                            </span>
                          )}
                          {item.text}
                        </p>
                        <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                          {fmtAgo(item.atMs)}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function MostLoved({
  data,
  onPlayTrack,
  onPlayPlaylist,
}: {
  data: LoveBoardData;
  onPlayTrack: (trackTitle: string, project: string) => void;
  onPlayPlaylist: (tracks: LoveBoardData["tracks"]) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  // The face is the peak tier only: the songs at the payload's real
  // maximum heart count, read at runtime — never a fixed number. A peak
  // under two hearts is no peak at all: the face shows nothing rather
  // than everything, and one-heart songs live on neither surface.
  const maxHearts = data.tracks.reduce((m, t) => Math.max(m, t.hearts), 0);
  const peak =
    maxHearts >= 2 ? data.tracks.filter((t) => t.hearts === maxHearts) : [];
  const loved = data.tracks.filter((t) => t.hearts >= 2);
  const top = peak[0];
  const rest = peak.slice(1);
  const canPlay = (title: string, project: string) =>
    CATALOG.some((t) => t.title === title && t.project === canonicalProject(project));

  return (
    <section aria-label="Most Loved" className="mt-6">
      <div className="px-4">
        <div className="nes-container with-title px-4 py-3">
          <h3 className="title column-title font-pixel text-[11px]">
            MOST LOVED
          </h3>
          <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            Ranked by hearts.
          </p>
          {data.tracks.length > 0 && (
            <button
              type="button"
              onClick={() => onPlayPlaylist(data.tracks)}
              className="nes-btn is-green font-pixel mt-3 px-4 py-3 text-[12px]"
            >
              ▶ PLAY THE LIST
            </button>
          )}
        </div>
      </div>

      {data.tracks.length === 0 ? (
        <p className="px-4 py-8 text-base leading-relaxed">
          No hearts yet. Tap the heart on a song you love.
        </p>
      ) : (
        <>
          {top && (
            <div className="px-4 pt-4">
              <div className="nes-container with-title relative px-5 pb-5 pt-4">
                <p className="title font-pixel text-[11px]">№ 1</p>
                {canPlay(top.title, top.project) ? (
                  <button
                    type="button"
                    onClick={() => onPlayTrack(top.title, top.project)}
                    className="block w-full text-left"
                    aria-label={`Play ${top.title}`}
                  >
                    <span className="mt-3 block break-words text-[24px] font-semibold leading-relaxed">
                      {top.title}
                    </span>
                    <span className="font-data mt-1 block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                      {top.project}
                      {top.durationSec > 0 && ` · ${fmtTime(top.durationSec)}`}
                    </span>
                    <span className="mt-3 flex items-center gap-3">
                      <HeartIcon size={32} />
                      <span className="font-pixel text-[36px] leading-none text-[var(--accent)]">
                        {top.hearts}
                      </span>
                    </span>
                  </button>
                ) : (
                  <>
                    <p className="mt-3 break-words text-[24px] font-semibold leading-relaxed">
                      {top.title}
                    </p>
                    <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                      {top.project}
                      {top.durationSec > 0 && ` · ${fmtTime(top.durationSec)}`}
                    </p>
                    <p className="mt-3 flex items-center gap-3">
                      <HeartIcon size={32} />
                      <span className="font-pixel text-[36px] leading-none text-[var(--accent)]">
                        {top.hearts}
                      </span>
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          <ol className="mt-4">
            {rest.map((t) => (
              <LovedRow
                key={`${t.title}\u001f${t.project}`}
                track={t}
                onPlayTrack={onPlayTrack}
              />
            ))}
          </ol>

          {loved.length > peak.length && (
            <div className="px-4 pt-4">
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="nes-btn font-pixel w-full px-5 py-4 text-[14px]"
              >
                ALL WITH 2+ HEARTS
              </button>
            </div>
          )}

          {showAll && (
            <BoardWindow
              title="MOST LOVED · 2+ HEARTS"
              onClose={() => setShowAll(false)}
            >
              <div className="px-4 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowAll(false);
                    onPlayPlaylist(data.tracks);
                  }}
                  className="nes-btn is-green font-pixel w-full px-5 py-4 text-[14px]"
                >
                  ▶ PLAY THE LIST
                </button>
              </div>
              <ol>
                {loved.map((t) => (
                  <LovedRow
                    key={`${t.title}\u001f${t.project}`}
                    track={t}
                    onPlayTrack={(title, project) => {
                      setShowAll(false);
                      onPlayTrack(title, project);
                    }}
                  />
                ))}
              </ol>
            </BoardWindow>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// FOLDERS — browse every project by cover and name. Grid first (the art
// Drew recovered carries it), list when you want density. Search, A-Z
// jump chips, sort by name or size. Rows render in pages of 60 behind
// an IntersectionObserver sentinel and covers lazy-load, so 440 folders
// scroll light on a phone. A tap opens the folder as a playlist.
// ---------------------------------------------------------------------------

interface FolderEntry {
  project: string;
  indices: number[];
  count: number;
  totalSec: number;
  art: string | null;
  letter: string;
}

const FOLDER_PAGE = 36;

// Library filing: a leading article does not file the project.
// "The Dead Zone" sits under D, "A Shot in the Dark" under S,
// "An Ugly Representation of Bad" under U. Display titles unchanged.
function filingKey(project: string): string {
  const stripped = project.replace(/^[^A-Za-z0-9]*(?:the|a|an)\s+/i, "");
  return stripped || project;
}

function compareProjects(a: string, b: string): number {
  return (
    filingKey(a).localeCompare(filingKey(b), undefined, {
      sensitivity: "base",
      numeric: true,
    }) || a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })
  );
}

// Search folding: punctuation and accents never block a match.
// "dont" finds Don't, "pastel" finds Pa$tel, "#sega" finds #SEGA,
// curly apostrophes and fullwidth slashes fold to plain forms.
function normalizeSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘]/g, "")
    .replace(/[“”]/g, '"')
    .replace(/／/g, "/")
    .replace(/\$/g, "s")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function folderLetter(project: string): string {
  const c = filingKey(project)
    .replace(/^[^A-Za-z0-9]+/, "")
    .charAt(0)
    .toUpperCase();
  return /[A-Z]/.test(c) ? c : "#";
}

const FolderCover = memo(function FolderCover({ entry, className }: { entry: FolderEntry; className: string }) {
  const [broken, setBroken] = useState(false);
  if (!entry.art || broken) {
    return (
      <span className={`flex items-center justify-center border-2 border-[var(--border)] bg-[var(--bg)] ${className}`} aria-hidden>
        <span className="font-pixel text-[20px] text-[var(--accent)]">{entry.letter}</span>
      </span>
    );
  }
  return (
    <img
      src={entry.art}
      alt=""
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      width={800}
      height={800}
      onError={() => setBroken(true)}
      className={`border-2 border-[var(--border)] object-cover ${className}`}
    />
  );
});

const FolderGridCard = memo(function FolderGridCard({
  entry: f,
  onOpenProject,
}: {
  entry: FolderEntry;
  onOpenProject: (project: string, indices: number[]) => void;
}) {
  return (
    <li
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 280px" }}
    >
      <button
        type="button"
        onClick={() => onOpenProject(f.project, f.indices)}
        aria-label={`Play ${f.project}, ${f.count} songs`}
        className="block w-full text-left active:translate-y-[2px]"
      >
        <span className="relative block">
          <FolderCover entry={f} className="aspect-square w-full" />
          <span className="font-pixel absolute bottom-2 right-2 bg-black/75 px-2 py-1 text-[10px] text-white">
            ▶ {f.count}
          </span>
        </span>
        <span className="mt-2 block break-words text-[15px] font-medium leading-snug">
          {f.project}
        </span>
        <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          {f.count} {f.count === 1 ? "song" : "songs"}
          {f.totalSec > 0 ? ` · ${fmtTime(f.totalSec)}` : ""}
        </span>
      </button>
    </li>
  );
});

const FolderListRow = memo(function FolderListRow({
  entry: f,
  onOpenProject,
}: {
  entry: FolderEntry;
  onOpenProject: (project: string, indices: number[]) => void;
}) {
  return (
    <li
      className="border-b border-[var(--border)] py-2"
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 80px" }}
    >
      <button
        type="button"
        onClick={() => onOpenProject(f.project, f.indices)}
        aria-label={`Play ${f.project}, ${f.count} songs`}
        className="flex min-h-[64px] w-full items-center gap-3 text-left active:translate-y-[1px]"
      >
        <FolderCover entry={f} className="h-14 w-14 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[16px] font-medium leading-snug">
            {f.project}
          </span>
          <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {f.count} {f.count === 1 ? "song" : "songs"}
            {f.totalSec > 0 ? ` · ${fmtTime(f.totalSec)}` : ""}
          </span>
        </span>
        <span className="font-pixel shrink-0 text-[14px] text-[var(--accent)]">▶</span>
      </button>
    </li>
  );
});

const Folders = memo(function Folders({
  onOpenProject,
}: {
  onOpenProject: (project: string, indices: number[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [letter, setLetter] = useState<string>("ALL");
  const [mode, setMode] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState<"az" | "size">("az");
  const [shown, setShown] = useState(FOLDER_PAGE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const folders = useMemo<FolderEntry[]>(() => {
    const byProject = new Map<string, FolderEntry>();
    CATALOG.forEach((t, i) => {
      if (!chamLive() && isChamProject(t.project)) return;
      let e = byProject.get(t.project);
      if (!e) {
        e = {
          project: t.project,
          indices: [],
          count: 0,
          totalSec: 0,
          art: projectArtUrl(t.project),
          letter: folderLetter(t.project),
        };
        byProject.set(t.project, e);
      }
      e.indices.push(i);
      e.count += 1;
      e.totalSec += t.durationSec ?? 0;
    });
    // Display dedupe: the catalog carries a few true duplicate folders
    // (slug-named re-ingests, punctuation-only variants, and folders
    // literally marked duplicate) with identical track sets. Show one
    // folder per normalized name, keeping the proper-named copy.
    // Version variants (Mastered, HD, louder, ruffs) normalize to
    // different keys and stay. The known true dupes left the catalog
    // 2026-12-24; this stays as a display guard.
    const keyOf = (p: string) =>
      p
        .toLowerCase()
        .replace(/[\[(]\s*duplicate\s*[\])]/g, "")
        .replace(/[^a-z0-9]/g, "");
    const score = (e: FolderEntry) =>
      (/duplicate/i.test(e.project) ? 0 : 4) +
      (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(e.project) ? 0 : 2) +
      (e.art ? 1 : 0);
    const best = new Map<string, FolderEntry>();
    for (const e of byProject.values()) {
      const k = keyOf(e.project);
      const cur = best.get(k);
      if (!cur || score(e) > score(cur)) best.set(k, e);
    }
    return [...best.values()];
  }, []);

  const letters = useMemo(() => {
    const present = new Set(folders.map((f) => f.letter));
    return ["ALL", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""), "#"].filter(
      (l) => l === "ALL" || present.has(l),
    );
  }, [folders]);

  const visible = useMemo(() => {
    const q = normalizeSearch(query);
    const list = folders.filter(
      (f) =>
        (letter === "ALL" || f.letter === letter) &&
        (!q || normalizeSearch(f.project).includes(q)),
    );
    list.sort((a, b) =>
      sort === "size"
        ? b.count - a.count || compareProjects(a.project, b.project)
        : compareProjects(a.project, b.project),
    );
    return list;
  }, [folders, query, letter, sort]);

  useEffect(() => {
    setShown(FOLDER_PAGE);
  }, [query, letter, sort, mode]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown((n) => Math.min(n + FOLDER_PAGE, visible.length));
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible.length]);

  const page = visible.slice(0, shown);
  const withArt = folders.filter((f) => f.art).length;

  return (
    <section aria-label="Folders" className="px-4 pb-8 pt-4">
      <div className="nes-container with-title px-4 py-3">
        <h3 className="title column-title font-pixel text-[11px]">FOLDERS</h3>
        <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
          {folders.length} projects · {withArt} with covers · tap one, it
          plays front to back
        </p>
        <div className="mt-3 flex items-stretch gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Find a folder…"
            aria-label="Search folders by project name"
            className="nes-input is-dark min-w-0 flex-1 text-[16px]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="nes-btn is-purple shrink-0 px-3"
              aria-label="Clear folder search"
            >
              <span className="font-pixel text-[11px]">CLEAR</span>
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={mode === "grid"}
            onClick={() => setMode("grid")}
            className={`nes-btn min-h-[44px] px-3 ${mode === "grid" ? "is-pink" : ""}`}
          >
            <span className="font-pixel text-[11px]">▦ GRID</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === "list"}
            onClick={() => setMode("list")}
            className={`nes-btn min-h-[44px] px-3 ${mode === "list" ? "is-pink" : ""}`}
          >
            <span className="font-pixel text-[11px]">☰ LIST</span>
          </button>
          <button
            type="button"
            aria-pressed={sort === "size"}
            onClick={() => setSort(sort === "az" ? "size" : "az")}
            className={`nes-btn min-h-[44px] px-3 ${sort === "size" ? "is-success" : ""}`}
          >
            <span className="font-pixel text-[11px]">
              {sort === "az" ? "A–Z" : "BIGGEST"}
            </span>
          </button>
        </div>
      </div>

      <div
        aria-label="Jump by letter"
        className="sticky top-0 z-20 -mx-4 mt-3 flex gap-1 overflow-x-auto bg-[var(--bg)] px-4 py-2"
        style={{ scrollbarWidth: "none" }}
      >
        {letters.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={letter === l}
            aria-label={l === "ALL" ? "All folders" : `Folders starting with ${l}`}
            onClick={() => setLetter(l)}
            className={`font-pixel min-h-[44px] shrink-0 border-2 border-[var(--border)] px-3 text-[11px] ${
              letter === l
                ? "bg-[var(--accent)] text-white"
                : "bg-[var(--bg)] text-[var(--text)]"
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      <p className="font-data pt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
        {visible.length} {visible.length === 1 ? "folder" : "folders"}
        {letter !== "ALL" ? ` · ${letter}` : ""}
        {query.trim() ? ` · “${query.trim()}”` : ""}
      </p>

      {visible.length === 0 ? (
        <p className="py-10 text-base leading-relaxed">
          No folder matches. Clear the search or pick another letter.
        </p>
      ) : mode === "grid" ? (
        <ul className="mt-3 grid grid-cols-2 gap-3 min-[520px]:grid-cols-3 lg:grid-cols-4">
          {page.map((f) => (
            <FolderGridCard key={f.project} entry={f} onOpenProject={onOpenProject} />
          ))}
        </ul>
      ) : (
        <ul className="mt-2">
          {page.map((f) => (
            <FolderListRow key={f.project} entry={f} onOpenProject={onOpenProject} />
          ))}
        </ul>
      )}

      <div ref={sentinelRef} aria-hidden className="h-8" />
      {shown < visible.length && (
        <button
          type="button"
          onClick={() => setShown((n) => Math.min(n + FOLDER_PAGE, visible.length))}
          className="nes-btn is-primary mx-auto block min-h-[48px] px-5"
        >
          <span className="font-pixel text-[11px]">
            MORE FOLDERS · {visible.length - shown} LEFT
          </span>
        </button>
      )}
    </section>
  );
});

// ---------------------------------------------------------------------------
// SEARCH — find any song in the catalog by title or project and play it.
// A function of the player, not a view of its own: it lives at the foot of
// the player section and starts tracks through the same onPlayTrack path
// the Recent Plays and Most Loved rows use. Title matches rank above
// project-only matches; project hits file library-style by project.
//
// Search sits behind the identity wall, gated the way the app gates its
// other signed-in surfaces: the signed-in test is (identity &&
// !sessionStale) — a guest account passes it like any identity — and a
// visitor with no identity yet, or a stale session, meets the panel
// with the sign-in path in it instead of a working input.
// ---------------------------------------------------------------------------

const SEARCH_RESULT_CAP = 60;
const SEARCH_SET_CAP = 13;

// The Talented Mr. Hamilton is Charles's Bandcamp artist name, not a
// project title, so a search for it names these 13 Bandcamp releases
// (ingested 2026-12-25 after Drew flagged them missing).
const TALENTED_PROJECTS = new Set([
  "Right Back Atcha! EP",
  "Nice Going, Shaggy!",
  "Mom's Mac-n-Cheese",
  "Computer Voodoo",
  "Coffee Before Bed",
  "The Sonic Algorithm",
  "PreIntervention",
  "The Legend of Hamilton",
  "Assorted Flavors promo tape",
  "A Dragon's Tail",
  "Affirmative Action",
  "Cold Out My Eye",
  "Caught",
]);

function CatalogSearch({
  identity,
  sessionStale,
  onClaim,
  onPlayTrack,
  onPlaySet,
  myRank,
}: {
  identity: Identity | null;
  sessionStale: boolean;
  onClaim: () => void;
  onPlayTrack: (trackTitle: string, project: string) => void;
  onPlaySet: (project: string) => void;
  myRank: number | null;
}) {
  const signedIn = !!identity && !sessionStale;
  const [query, setQuery] = useState("");
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;

  const { results, total } = useMemo(() => {
    if (!searching) return { results: [] as CatalogTrack[], total: 0 };
    const titleHits: CatalogTrack[] = [];
    const projectHits: CatalogTrack[] = [];
    for (const t of CATALOG) {
      if (!chamLive() && isChamProject(t.project)) continue;
      const title = normalizeSearch(t.title);
      const project = normalizeSearch(t.project);
      if (terms.includes("talented") && TALENTED_PROJECTS.has(t.project)) {
        projectHits.push(t);
        continue;
      }
      if (!terms.every((term) => title.includes(term) || project.includes(term)))
        continue;
      if (terms.every((term) => title.includes(term))) titleHits.push(t);
      else projectHits.push(t);
    }
    // Project-only hits group by project in library filing order
    // (stable sort keeps catalog track order inside each project).
    projectHits.sort((a, b) => compareProjects(a.project, b.project));
    const all = [...titleHits, ...projectHits];
    return { results: all.slice(0, SEARCH_RESULT_CAP), total: all.length };
  }, [query]);

  const projectCount = useMemo(
    () => new Set(CATALOG.map((t) => t.project)).size,
    [],
  );

  // Sets: the projects the query names. A project matches when
  // every term lands in its name — the same discipline the tracks
  // use. Library filing order, counts from the catalog.
  const sets = useMemo(() => {
    if (!searching) return [] as { project: string; count: number }[];
    const counts = new Map<string, number>();
    for (const t of CATALOG) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
    const found: { project: string; count: number }[] = [];
    const seen = new Set<string>();
    for (const t of CATALOG) {
      if (seen.has(t.project)) continue;
      seen.add(t.project);
      const name = normalizeSearch(t.project);
      if (
        (terms.includes("talented") && TALENTED_PROJECTS.has(t.project)) ||
        terms.every((term) => name.includes(term))
      ) {
        found.push({ project: t.project, count: counts.get(t.project) ?? 0 });
      }
    }
    found.sort((a, b) => compareProjects(a.project, b.project));
    return found.slice(0, SEARCH_SET_CAP);
  }, [query]);

  const play = (t: CatalogTrack) => {
    onPlayTrack(t.title, t.project);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const playProject = (project: string) => {
    onPlaySet(project);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <section aria-label="Search the catalog" className="px-4 pb-6">
      <div className="nes-container with-title px-4 py-3">
        <h3 className="title column-title font-pixel text-[11px]">SEARCH</h3>
        {signedIn ? (
          <>
            <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
              {CATALOG.length.toLocaleString()} songs · {projectCount}{" "}
              projects. Type a title or a project name.
            </p>
            <div className="mt-3 flex items-stretch gap-2">
              <input
                id="catalog-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("");
                }}
                placeholder="Search the catalog…"
                aria-label="Search the catalog by song title or project name"
                className="nes-input is-dark min-w-0 flex-1 text-[16px]"
              />
              {searching && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="nes-btn is-purple shrink-0 px-3"
                  aria-label="Clear the search"
                >
                  <span className="font-pixel text-[11px]">CLEAR</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="font-data text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
              {CATALOG.length.toLocaleString()} songs · {projectCount}{" "}
              projects. Search is for named listeners.
            </p>
            <button
              type="button"
              onClick={onClaim}
              className="font-data mt-3 text-left text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
            >
              {identity
                ? "Session's out — sign back in to search →"
                : "Claim a name to search the catalog →"}
            </button>
          </>
        )}
      </div>

      {signedIn &&
        searching &&
        (total === 0 ? (
          <p className="px-4 py-8 text-base leading-relaxed">
            Nothing in the catalog matches &ldquo;{query.trim()}&rdquo;. Try a
            shorter piece of the title, or the project it lives on.
          </p>
        ) : (
          <>
            <p className="font-data px-4 pt-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              {total} {total === 1 ? "song" : "songs"}
              {total > SEARCH_RESULT_CAP &&
                ` — first ${SEARCH_RESULT_CAP} shown, keep typing to narrow it`}
            </p>
            {sets.length > 0 && (
              <>
                <p className="font-data px-4 pt-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  Sets — play a whole project
                </p>
            <ol className="mt-2">
                  {sets.map((s) => (
                    <li
                      key={s.project}
                      className="border-b border-[var(--border)] px-4 py-3"
                    >
                      <button
                        type="button"
                        onClick={() => playProject(s.project)}
                        className="flex w-full items-center gap-4 text-left"
                        aria-label={`Play the set ${s.project}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[16px] font-medium leading-snug">
                            {s.project}
                          </span>
                          <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                            {s.count} {s.count === 1 ? "song" : "songs"} · in
                            order, from the top
                          </span>
                        </span>
                        <span className="font-pixel shrink-0 text-[11px] text-[var(--accent)]">
                          ▶ SET
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
                {(myRank === null || myRank > SET_FULL_RANK) && (
                  <p className="font-data px-4 pt-3 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
                    Full sets run for the top {SET_FULL_RANK}. Below that, a
                    set plays its first song, then the shuffle takes it back.
                  </p>
                )}
              </>
            )}
            <ol className="mt-2">
              {results.map((t) => (
                <li
                  key={`${t.title}${t.project}${t.src}`}
                  className="border-b border-[var(--border)] px-4 py-3"
                >
                  <button
                    type="button"
                    onClick={() => play(t)}
                    className="flex w-full items-center gap-4 text-left"
                    aria-label={`Play ${t.title}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[16px] font-medium leading-snug">
                        {t.title}
                      </span>
                      <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                        {t.project}
                        {t.durationSec ? ` · ${fmtTime(t.durationSec)}` : ""}
                      </span>
                    </span>
                    <span className="font-pixel shrink-0 text-[16px] text-[var(--accent)]">
                      ▶
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// SONG PAGE — one song's postcard: its name, its project, its hearts and
// plays, the heart itself at the center, and a PLAY that starts this
// song. Reached cold from a shared /s/<slug> address or in-app from the
// now-playing link. Guests meet the same page; PLAY and the heart route
// them through the claim flow (see the intents in App).
// ---------------------------------------------------------------------------

function SongPage({
  track,
  guest,
  hearted,
  savedHearted,
  heartPending,
  onHeart,
  onPlay,
  onBack,
  onOpenProject,
  onAddToPlaylist,
}: {
  track: CatalogTrack | undefined;
  guest: boolean;
  hearted: boolean;
  savedHearted: boolean;
  heartPending: boolean;
  onHeart: () => void;
  onPlay: () => void;
  onBack: () => void;
  onOpenProject: (project: string) => void;
  onAddToPlaylist?: () => void;
}) {
  const stats = useQuery({
    queryKey: ["song-stats", track?.title, track?.project],
    queryFn: () =>
      api.getSongStats({
        trackTitle: track!.title,
        project: track!.project,
      }),
    enabled: !!track,
  });
  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused: the address bar still holds the link.
    }
  };

  // The postcard is the share unit: link in, link out, no render
  // queue. Where the browser offers a share sheet, the page's own
  // address rides it under the song's name; everywhere else the tap
  // performs the same copy as the Copy link control. A dismissed
  // share sheet is not an error and copies nothing.
  const sharePage = async () => {
    if (!track) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${track.title} · ${track.project}`,
          url: window.location.href,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Share refused for another reason: fall through to the copy.
      }
    }
    await copyLink();
  };

  return (
    <section aria-label="Song page" className="px-4 pt-4">
      <div className="nes-container with-title px-5 pb-6 pt-4">
        <p className="title font-pixel text-[11px]">POSTCARD</p>
        {track ? (
          <>
            <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              <a
                href={projectPath(track.project)}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenProject(track.project);
                }}
                className="underline underline-offset-4"
              >
                {track.project}
              </a>
            </p>
            <h2 className="font-pixel mt-3 break-words text-[30px] leading-[1.15] sm:text-[44px]">
              {track.title.toUpperCase()}
            </h2>
            <div className="mt-6 flex justify-center">
              <HeartButton
                size="page"
                hearted={hearted}
                savedHearted={savedHearted}
                pending={heartPending}
                label={
                  hearted
                    ? `Unheart ${track.title}`
                    : `Heart ${track.title}`
                }
                onToggle={onHeart}
              />
            </div>
            {stats.data && (
              <p className="mt-4 flex items-center justify-center gap-5">
                <span className="flex items-center gap-2">
                  <HeartIcon size={18} />
                  <span className="font-pixel text-[18px]">
                    {stats.data.hearts}
                  </span>
                </span>
                <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {stats.data.plays}{" "}
                  {stats.data.plays === 1 ? "play" : "plays"}
                </span>
              </p>
            )}
            <button
              type="button"
              onClick={onPlay}
              className="nes-btn is-pink mt-6 min-h-[56px] w-full px-4 py-3 text-left"
            >
              <span className="font-pixel text-[20px]">▶ PLAY</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                {track.title}
              </span>
            </button>
            {onAddToPlaylist && (
              <button
                type="button"
                onClick={onAddToPlaylist}
                className="nes-btn mt-3 min-h-[48px] w-full px-4 py-2 text-left"
              >
                <span className="font-pixel text-[16px]">+ PLAYLIST</span>
                <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                  Add this song to one of your lists
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void sharePage()}
              className="nes-btn mt-3 min-h-[48px] w-full px-4 py-2 text-left"
            >
              <span className="font-pixel text-[16px]">SHARE</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                {copied
                  ? "Link copied"
                  : "This postcard, as a link. Send it anywhere."}
              </span>
            </button>
            {guest && (
              <p className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Listening as a guest — your plays count. Claim a name to
                lock them in.
              </p>
            )}
            <div className="mt-6 flex items-center justify-between border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={onBack}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                ← The player
              </button>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                {copied ? "Link copied" : "Copy link"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-base leading-relaxed">
              That song is not in the catalog.
            </p>
            <p className="mt-4">
              <button
                type="button"
                onClick={onBack}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                ← The player
              </button>
            </p>
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PROJECT PAGE — one catalog project's own address (/p/<slug>): cover,
// tracklist, play front to back, share. The song page's sibling; the
// hard-copy buy button appears only once the megastore link is wired
// in storeLink.ts.
// ---------------------------------------------------------------------------

function ProjectPage({
  entry,
  guest,
  onPlay,
  onOpenSong,
  onBack,
}: {
  entry: ProjectEntry | undefined;
  guest: boolean;
  onPlay: () => void;
  onOpenSong: (idx: number) => void;
  onBack: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [artBroken, setArtBroken] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused: the address bar still holds the link.
    }
  };
  const sharePage = async () => {
    if (!entry) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${entry.project} · Charles Hamilton`,
          url: window.location.href,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Share refused for another reason: fall through to the copy.
      }
    }
    await copyLink();
  };

  const art = entry ? projectArtUrl(entry.project) : null;
  const storeUrl = entry ? storeUrlForProject(entry.slug) : null;
  const totalSec = entry
    ? entry.indices.reduce((sum, i) => sum + (CATALOG[i]?.durationSec ?? 0), 0)
    : 0;

  return (
    <section aria-label="Project page" className="px-4 pt-4">
      <div className="nes-container with-title px-5 pb-6 pt-4">
        <p className="title font-pixel text-[11px]">PROJECT</p>
        {entry ? (
          <>
            <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              Charles Hamilton · {entry.indices.length}{" "}
              {entry.indices.length === 1 ? "track" : "tracks"}
              {totalSec > 0 ? ` · ${fmtTime(totalSec)}` : ""}
            </p>
            <h2 className="font-pixel mt-3 break-words text-[30px] leading-[1.15] sm:text-[44px]">
              {entry.project.toUpperCase()}
            </h2>
            <div className="mt-6 flex justify-center">
              {art && !artBroken ? (
                <img
                  src={art}
                  alt={`${entry.project} cover art`}
                  onError={() => setArtBroken(true)}
                  className="aspect-square w-full max-w-[420px] border-2 border-[var(--border)] object-cover"
                />
              ) : (
                <div className="flex aspect-square w-full max-w-[420px] items-center justify-center border-2 border-[var(--border)]">
                  <PixelSkull grid={44} className="h-24 w-24" />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onPlay}
              className="nes-btn is-pink mt-6 min-h-[56px] w-full px-4 py-3 text-left"
            >
              <span className="font-pixel text-[20px]">▶ PLAY PROJECT</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                {entry.project}, front to back
              </span>
            </button>
            {storeUrl && (
              <a
                href={storeUrl}
                target="_blank"
                rel="noreferrer"
                className="nes-btn mt-3 block min-h-[48px] w-full px-4 py-2 text-left"
              >
                <span className="font-pixel text-[16px]">BUY HARD COPY</span>
                <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                  Own {entry.project}
                </span>
              </a>
            )}
            <button
              type="button"
              onClick={() => void sharePage()}
              className="nes-btn mt-3 min-h-[48px] w-full px-4 py-2 text-left"
            >
              <span className="font-pixel text-[16px]">SHARE</span>
              <span className="font-data block text-[11px] uppercase tracking-[0.12em]">
                {copied
                  ? "Link copied"
                  : "This project, as a link. Send it anywhere."}
              </span>
            </button>
            {guest && (
              <p className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                Listening as a guest — your plays count. Claim a name to
                lock them in.
              </p>
            )}
            <ol className="mt-6 border-t border-[var(--border)]">
              {entry.indices.map((idx, pos) => {
                const t = CATALOG[idx];
                if (!t) return null;
                return (
                  <li key={idx} className="border-b border-[var(--border)]">
                    <a
                      href={songPath(idx)}
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenSong(idx);
                      }}
                      className="flex min-h-[48px] items-baseline gap-3 px-1 py-3"
                    >
                      <span className="font-data shrink-0 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                        {pos + 1}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-base leading-snug">
                        {t.title}
                      </span>
                      <span className="font-data shrink-0 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                        {t.durationSec ? fmtTime(t.durationSec) : "--:--"}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ol>
            <div className="mt-6 flex items-center justify-between border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={onBack}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                ← The player
              </button>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                {copied ? "Link copied" : "Copy link"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-base leading-relaxed">
              That project is not in the catalog.
            </p>
            <p className="mt-4">
              <button
                type="button"
                onClick={onBack}
                className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
              >
                ← The player
              </button>
            </p>
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// CLAIM PANEL — claim a name with a password, or sign back in.
// ---------------------------------------------------------------------------

function ClaimPanel({
  onClaimed,
  welcomeBackName,
  guestIdentity,
}: {
  onClaimed: (id: Identity) => void;
  // Set when a stored identity's session went stale: the panel becomes
  // a sign-back-in, name prefilled. The password is never prefilled —
  // it is never stored anywhere.
  welcomeBackName?: string;
  // Set when this device is listening as a guest: the claim carries
  // the guest with it — a new name converts the guest account, and
  // signing into an owned name folds the guest's record into it.
  guestIdentity?: Identity | null;
}) {
  const [name, setName] = useState(welcomeBackName ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const claim = useMutation({
    mutationFn: async () => {
      let guestToken = guestIdentity?.token;
      if (guestIdentity) {
        // Re-attach first: a lapsed guest session would otherwise
        // leave the guest's record behind at the merge.
        try {
          const re = await api.startGuest({ token: guestIdentity.token });
          if (re.ok && re.token) guestToken = re.token;
        } catch {
          // The claim proceeds with the token on hand.
        }
      }
      return api.claimName({
        name,
        password,
        guestToken,
        catalogSize: CATALOG.length,
      });
    },
    onSuccess: (res) => {
      if (res.ok && res.listener && res.token) {
        onClaimed({
          id: res.listener.id,
          name: res.listener.name,
          code: res.listener.code,
          bugHunter: res.listener.bugHunter,
          builder: res.listener.builder,
          champ: res.listener.champ,
          hourglass: res.listener.hourglass,
          guest: res.listener.guest,
          token: res.token,
        });
      } else {
        setError(res.error ?? "That didn't work. Try again.");
      }
    },
    onError: () => setError("The board won't answer right now. Try again."),
  });

  return (
    <section aria-label="Claim your name" className="px-4 py-6">
      <div className="nes-container px-4 py-4">
      <h2 className="column-title font-pixel text-[24px] leading-relaxed">
        {welcomeBackName ? "SIGN BACK IN" : "YOUR NAME"}
      </h2>
      {welcomeBackName ? (
        <p className="mt-3 max-w-[62ch] text-base leading-relaxed">
          Welcome back, {welcomeBackName}. Your session ended — one
          sign-in lives at a time, and this device's went stale. The name
          and everything on your road are still yours; your password
          brings this device back.
        </p>
      ) : (
        <p className="mt-3 max-w-[62ch] text-base leading-relaxed">
          Claim a name with a password and it's yours on the board, on any
          device. The server keeps only a scrambled hash of the password —
          never the password itself. Beside your name sits a public code,
          assigned at claim time, that says nothing about your password.
        </p>
      )}
      {guestIdentity && (
        <p className="mt-3 max-w-[62ch] text-base leading-relaxed">
          You're listening as {guestIdentity.name}, and everything that
          guest has earned is saved. Claim a new name and the record
          becomes that name's — points, plays and hearts, untouched.
          Sign into a name you already own instead, and the guest's
          record folds into it. Either way, nothing is lost.
        </p>
      )}
      <div className="nes-balloon from-left mt-6 max-w-[420px]">
        <p className="font-pixel text-[11px] leading-relaxed">
          NO RESET EXISTS. LOSE THE PASSWORD, THE NAME IS GONE. NOBODY
          HOLDS IT FOR YOU.
        </p>
      </div>

      <form
        className="mt-8"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          claim.mutate();
        }}
      >
        <div className="nes-field">
          <label
            htmlFor="claim-name"
            className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]"
          >
            Name
          </label>
          <input
            id="claim-name"
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            maxLength={24}
            className="nes-input is-dark mt-1 w-full text-[16px]"
          />
        </div>
        <div className="nes-field mt-6">
          <label
            htmlFor="claim-password"
            className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]"
          >
            {welcomeBackName
              ? "Password"
              : "Password — 10+ characters, one you don't use anywhere else"}
          </label>
          <input
            id="claim-password"
            aria-label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="nes-input is-dark mt-1 w-full text-[16px]"
          />
        </div>
        {error && (
          <p role="alert" className="nes-text is-error mt-4 text-[16px] leading-relaxed">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={claim.isPending || name.trim().length === 0}
          className="nes-btn is-pink font-pixel mt-8 min-h-[56px] w-full px-4 text-[16px] disabled:opacity-40"
        >
          {claim.isPending
            ? "WORKING…"
            : welcomeBackName
              ? "SIGN BACK IN"
              : "CLAIM / SIGN IN"}
        </button>
        <p className="font-data mt-3 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
          {welcomeBackName
            ? "One live session at a time: signing in here signs out the other device."
            : "New name? This claims it. Already yours? The same password signs you back in — and signs out every other device."}
        </p>
      </form>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// MY ROAD — where I'm going.
// ---------------------------------------------------------------------------

function MyRoad({
  identity,
  onSignOut,
  onPlayTrack,
  onPlayHeartsPlaylist,
}: {
  identity: Identity;
  onSignOut: () => void;
  onPlayTrack: (trackTitle: string, project: string) => void;
  onPlayHeartsPlaylist: (favorites: RoadData["favorites"]) => void;
}) {
  const queryClient = useQueryClient();
  const road = useQuery({
    queryKey: ["road", identity.id],
    queryFn: () =>
      api.getMyRoad({
        token: identity.token,
        catalogSize: CATALOG.length,
        todayKey: localDayKey(new Date()),
      }),
    refetchInterval: 30000,
  });

  const del = useMutation({
    mutationFn: (playId: number) =>
      api.deletePlay({ token: identity.token, playId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["road"] });
      void queryClient.invalidateQueries({ queryKey: ["board"] });
      void queryClient.invalidateQueries({ queryKey: ["trackboard"] });
    },
  });

  const heart = useHeartToggle(() => identity.token);

  if (road.isPending) {
    return (
      <section aria-label="My road" className="px-4 py-10">
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Reading your road…
        </p>
      </section>
    );
  }
  const data: RoadData | undefined = road.data;
  if (road.error || !data?.ok) {
    return (
      <section aria-label="My road" className="px-4 py-10">
        <p className="text-base">
          {data?.error ??
            "Your session won't read. Sign out and back in with your password."}
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
        >
          Sign out
        </button>
      </section>
    );
  }

  const capPct =
    data.dayCapSec > 0
      ? Math.min(100, (data.todayEligibleSec / data.dayCapSec) * 100)
      : 0;

  return (
    <section aria-label="My road">
      <div className="px-4 pt-4">
        <div className="nes-container with-title relative px-5 pb-5 pt-4">
          <p className="title font-pixel text-[11px]">YOUR RANK</p>
          {/* The watermark numeral bleeds off the top BY DESIGN, so it
              clips inside its own full-panel wrapper — the container
              itself stays unclipped, which keeps the straddling title
              and the rank numeral whole at phone width. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <span className="font-pixel absolute -top-4 right-2 text-[121px] leading-none text-[var(--accent)] opacity-25">
              {data.rank ?? "—"}
            </span>
          </span>
          <p className="font-pixel mt-3 text-[54px] leading-[1.2]">
            № {data.rank ?? "—"}
          </p>
          <p className="mt-3 text-[16px] leading-relaxed">
            {identity.name}{" "}
            <span className="font-data text-[11px] text-[var(--dim)]">
              <TripCode code={identity.code} />
            </span>
            {(data.listener?.bugHunter ?? identity.bugHunter) && <BugGlyph />}
            {(data.listener?.builder ?? identity.builder) && <HammerGlyph />}
            {(data.listener?.champ ?? identity.champ) && <ChampGlyph />}
            {(data.listener?.hourglass ?? identity.hourglass) && <HourglassGlyph />}
          </p>
          <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {fmtPts2(data.score)} points · {data.minutes} minutes · {data.finishes}{" "}
            finishes · {data.depth} tracks deep
          </p>
          {data.gapAbove ? (
            <p className="mt-3 max-w-[55ch] text-[16px] leading-relaxed">
              <strong>{fmtPts2(data.gapAbove.points)} points</strong> behind{" "}
              {data.gapAbove.name}. That's the next name on your road.
            </p>
          ) : (
            <p className="mt-3 text-[16px] leading-relaxed">
              You're at the front. The road behind you is the only pressure.
            </p>
          )}
        </div>
      </div>

      {/* Your hearts — moved up under rank (Drew, Dec 24): collapsed
          preview, whole list only inside the playlist window. */}
      <div className="px-4 pt-4">
        <div className="nes-container px-4 py-4">
        <h3 className="column-title font-pixel text-[20px] leading-relaxed">
          YOUR HEARTS
        </h3>
        {data.favorites.length === 0 ? (
          <p className="mt-3 text-base leading-relaxed">
            Nothing hearted yet.
          </p>
        ) : (
          <>
          <button
            type="button"
            onClick={() => onPlayHeartsPlaylist(data.favorites)}
            className="nes-btn is-green font-pixel mt-3 px-4 py-3 text-[12px]"
          >
            ▶ PLAY THE LIST
          </button>
          <p className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {data.favorites.length}{" "}
            {data.favorites.length === 1 ? "song" : "songs"} hearted.
            {data.favorites.length > 3
              ? " Preview only, the whole list opens when you press play."
              : ""}
          </p>
          <ul>
            {data.favorites.slice(0, 3).map((f) => (
              <li
                key={`${f.trackTitle}::${f.project}`}
                className="flex items-baseline gap-3 border-b border-[var(--border)] py-3"
              >
                <button
                  type="button"
                  onClick={() => onPlayTrack(f.trackTitle, f.project)}
                  aria-label={`Play ${f.trackTitle}`}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block break-words text-[16px] font-medium leading-snug">
                    <span aria-hidden className="mr-2 text-[var(--accent)]">
                      ▶
                    </span>
                    {f.trackTitle}
                  </span>
                  <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    {f.project} · hearted{" "}
                    {new Date(f.heartedAt).toLocaleDateString()}
                  </span>
                </button>
                <HeartButton
                  size="row"
                  hearted={heart.display(true, {
                    trackTitle: f.trackTitle,
                    project: f.project,
                  })}
                  savedHearted={true}
                  pending={heart.isPending({
                    trackTitle: f.trackTitle,
                    project: f.project,
                  })}
                  label={
                    heart.display(true, {
                      trackTitle: f.trackTitle,
                      project: f.project,
                    })
                      ? `Unheart ${f.trackTitle}`
                      : `Heart ${f.trackTitle}`
                  }
                  onToggle={() =>
                    heart.toggle(
                      { trackTitle: f.trackTitle, project: f.project },
                      true,
                    )
                  }
                />
              </li>
            ))}
          </ul>
          </>
        )}
        </div>
      </div>
      {/* Today under the cap */}
      <div className="px-4 pt-4">
        <div className="nes-container px-4 py-4">
        <div className="flex items-baseline justify-between">
          <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            Today, scored time
          </p>
          <p className="font-data text-[11px] uppercase tracking-[0.12em]">
            {fmtTime(data.todayEligibleSec)} / {fmtTime(data.dayCapSec)}
          </p>
        </div>
        <div className="meter mt-2 h-[12px] w-full">
          <div
            className="h-full bg-[var(--text)]"
            style={{ width: `${capPct}%` }}
          />
        </div>
        <p className="font-data mt-2 text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
          Past 8 hours in a day the music still plays and finishes still
          count on the track board — they just stop scoring. Nobody wins
          this board by leaving a tablet running in a closet.
        </p>
        <p className="font-data mt-3 text-[11px] uppercase tracking-[0.12em]">
          Streak: {data.streak.current} days now · {data.streak.longest} best
          ever · {data.streak.freezesUsed} freeze
          {data.streak.freezesUsed === 1 ? "" : "s"} used
        </p>
        </div>
      </div>

      {/* Milestones */}
      <div className="px-4 pt-4">
        <div className="nes-container px-4 py-2">
        {data.milestones.map((m) => {
          const pct =
            m.target > 0 ? Math.min(100, (m.current / m.target) * 100) : 0;
          const shown =
            m.unit === "sec"
              ? `${fmtTime(m.current)} / ${fmtTime(m.target)}`
              : `${m.current} / ${m.target} ${m.unit}`;
          return (
            <div
              key={m.label}
              className="border-b border-[var(--border)] py-3 last:border-b-0"
            >
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {m.label}
                </p>
                <p className="font-data shrink-0 text-[11px] uppercase tracking-[0.12em]">
                  {shown}
                </p>
              </div>
              <div className="meter mt-2 h-[8px] w-full">
                <div
                  className="h-full bg-[var(--text)]"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
        </div>
      </div>

      {/* Recent plays */}
      <div className="px-4 pt-4">
        <div className="nes-container px-4 py-4">
        <h3 className="column-title font-pixel text-[20px] leading-relaxed">
          RECENT PLAYS
        </h3>
        {data.recentPlays.length === 0 ? (
          <p className="mt-3 text-base leading-relaxed">
            Nothing logged yet. Press play, let a track ride to the end, and
            it lands here.
          </p>
        ) : (
          <ul>
            {data.recentPlays.map((p) => (
              <li
                key={p.id}
                className="flex items-baseline gap-3 border-b border-[var(--border)] py-3"
              >
                {/* The row IS the replay door: tap the song, it plays
                    again. Remove is a sibling button, never nested, so
                    removing a play can't start one. */}
                <button
                  type="button"
                  onClick={() => onPlayTrack(p.trackTitle, p.project)}
                  aria-label={`Play ${p.trackTitle} again`}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block break-words text-[16px] font-medium leading-snug">
                    <span aria-hidden className="mr-2 text-[var(--accent)]">
                      ▶
                    </span>
                    {p.trackTitle}
                  </span>
                  <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                    {fmtTime(p.listenedSec)} of {fmtTime(p.durationSec)} ·{" "}
                    {p.finished ? "finished" : "partial"} · +{fmtPts2(p.points)} pts ·{" "}
                    {new Date(p.playedAt).toLocaleDateString()}
                  </span>
                </button>
                <HeartButton
                  size="row"
                  hearted={heart.display(p.hearted, {
                    trackTitle: p.trackTitle,
                    project: p.project,
                  })}
                  savedHearted={p.hearted}
                  pending={heart.isPending({
                    trackTitle: p.trackTitle,
                    project: p.project,
                  })}
                  label={
                    heart.display(p.hearted, {
                      trackTitle: p.trackTitle,
                      project: p.project,
                    })
                      ? `Unheart ${p.trackTitle}`
                      : `Heart ${p.trackTitle}`
                  }
                  onToggle={() =>
                    heart.toggle(
                      { trackTitle: p.trackTitle, project: p.project },
                      p.hearted,
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={`Remove the play of ${p.trackTitle} from ${new Date(p.playedAt).toLocaleDateString()}`}
                  onClick={() => del.mutate(p.id)}
                  disabled={del.isPending}
                  className="font-data shrink-0 px-2 py-2 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4 disabled:opacity-40"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        </div>
      </div>
      <div className="px-4">
        <button
          type="button"
          onClick={onSignOut}
          className="font-data mt-6 px-2 py-2 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
        >
          Sign out of {identity.name}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// OPERATOR TOOLS — house tools rendered only inside the admin panel's
// allowed branch. The server still gates every action itself.
// ---------------------------------------------------------------------------

function OperatorTools({ identity }: { identity: Identity }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("iM3HGWtXra");
  const [grant, setGrant] = useState(true);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [builderCode, setBuilderCode] = useState("");
  const [builderGrant, setBuilderGrant] = useState(true);
  const [builderResult, setBuilderResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [updateText, setUpdateText] = useState("");
  const [updateResult, setUpdateResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const board = useQuery({
    queryKey: ["board"],
    queryFn: () => api.getBoard({}),
  });
  const historyFeed = useQuery({
    queryKey: ["history"],
    queryFn: () => api.getHistory({}),
  });
  const postedUpdates = historyFeed.data?.updates ?? [];
  const hunters =
    board.data?.listeners.filter((listener) => listener.bugHunter) ?? [];
  const builders =
    board.data?.listeners.filter((listener) => listener.builder) ?? [];

  const setBug = useMutation({
    mutationFn: () =>
      api.setBugHunter({ token: identity.token, code: code.trim(), on: grant }),
    onSuccess: (res) => {
      if (res.ok && res.listener) {
        setResult({
          ok: true,
          text: grant
            ? `${res.listener} wears the bug now.`
            : `${res.listener}'s bug is off.`,
        });
        void queryClient.invalidateQueries({ queryKey: ["board"] });
        void queryClient.invalidateQueries({ queryKey: ["trackboard"] });
      } else {
        setResult({
          ok: false,
          text: res.error ?? "That didn't work. Try again.",
        });
      }
    },
    onError: () =>
      setResult({
        ok: false,
        text: "The board won't answer right now. Try again.",
      }),
  });

  const setHammer = useMutation({
    mutationFn: () =>
      api.setBuilder({
        token: identity.token,
        code: builderCode.trim(),
        on: builderGrant,
      }),
    onSuccess: (res) => {
      if (res.ok && res.listener) {
        setBuilderResult({
          ok: true,
          text: builderGrant
            ? `${res.listener} carries the hammer now.`
            : `${res.listener}'s hammer is off.`,
        });
        void queryClient.invalidateQueries({ queryKey: ["board"] });
        void queryClient.invalidateQueries({ queryKey: ["trackboard"] });
      } else {
        setBuilderResult({
          ok: false,
          text: res.error ?? "That didn't work. Try again.",
        });
      }
    },
    onError: () =>
      setBuilderResult({
        ok: false,
        text: "The board won't answer right now. Try again.",
      }),
  });

  const postUpdate = useMutation({
    mutationFn: () =>
      api.postSiteUpdate({ token: identity.token, text: updateText }),
    onSuccess: (res) => {
      if (res.ok) {
        setUpdateText("");
        setUpdateResult({ ok: true, text: "Posted to the history." });
        void queryClient.invalidateQueries({ queryKey: ["history"] });
      } else {
        setUpdateResult({
          ok: false,
          text: res.error ?? "That didn't work. Try again.",
        });
      }
    },
    onError: () =>
      setUpdateResult({
        ok: false,
        text: "The board won't answer right now. Try again.",
      }),
  });

  const deleteUpdate = useMutation({
    mutationFn: (id: number) =>
      api.deleteSiteUpdate({ token: identity.token, id }),
    onSuccess: (res) => {
      if (res.ok) {
        setUpdateResult({ ok: true, text: "Taken out of the history." });
        void queryClient.invalidateQueries({ queryKey: ["history"] });
      } else {
        setUpdateResult({
          ok: false,
          text: res.error ?? "That didn't work. Try again.",
        });
      }
    },
    onError: () =>
      setUpdateResult({
        ok: false,
        text: "The board won't answer right now. Try again.",
      }),
  });

  return (
    <div className="px-4 pb-8 pt-4">
      <div className="nes-container px-4 py-4">
        <h3 className="column-title font-pixel text-[20px] leading-relaxed">
          House tools
        </h3>
        <p className="font-data mt-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Bug hunters
        </p>
        {board.isPending ? (
          <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            Reading the board…
          </p>
        ) : board.error || !board.data ? (
          <p className="mt-2 text-base leading-relaxed">
            The board won't read right now.
          </p>
        ) : hunters.length === 0 ? (
          <p className="mt-2 text-base leading-relaxed">
            No bugs handed out yet.
          </p>
        ) : (
          <ul className="mt-2">
            {hunters.map((hunter) => (
              <li
                key={hunter.id}
                className="flex min-h-[44px] flex-wrap items-center gap-x-2 py-1 text-[16px]"
              >
                <span className="font-medium">{hunter.name}</span>
                <BugGlyph />
                <span className="font-data text-[11px] text-[var(--dim)]">
                  <TripCode code={hunter.code} />
                </span>
              </li>
            ))}
          </ul>
        )}

        <form
          className="mt-6"
          onSubmit={(e) => {
            e.preventDefault();
            setResult(null);
            setBug.mutate();
          }}
        >
          <div className="nes-field">
            <label
              htmlFor="operator-bug-code"
              className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]"
            >
              Listener !code
            </label>
            <input
              id="operator-bug-code"
              aria-label="Listener !code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              className="nes-input is-dark mt-1 min-h-[48px] w-full text-[16px]"
            />
          </div>
          <div
            className="mt-5 grid grid-cols-2 gap-2"
            role="group"
            aria-label="Bug grant choice"
          >
            <button
              type="button"
              aria-pressed={grant}
              onClick={() => setGrant(true)}
              className={`font-pixel min-h-[44px] px-3 text-[11px] ${
                grant
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--text)]"
              }`}
            >
              Grant
            </button>
            <button
              type="button"
              aria-pressed={!grant}
              onClick={() => setGrant(false)}
              className={`font-pixel min-h-[44px] px-3 text-[11px] ${
                !grant
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--text)]"
              }`}
            >
              Remove
            </button>
          </div>
          <button
            type="submit"
            disabled={setBug.isPending || code.trim().length === 0}
            className="nes-btn is-pink font-pixel mt-5 min-h-[48px] w-full px-4 text-[14px] disabled:opacity-40"
          >
            {setBug.isPending
              ? "Working…"
              : grant
                ? "Hand out the bug"
                : "Take the bug back"}
          </button>
          {result && (
            <p
              role={result.ok ? "status" : "alert"}
              className={`mt-4 text-[15px] leading-relaxed ${
                result.ok ? "text-[#4ade80]" : "text-[#f87171]"
              }`}
            >
              {result.text}
            </p>
          )}
        </form>

        <p className="font-data mt-8 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Builders
        </p>
        {board.isPending ? (
          <p className="font-data mt-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            Reading the board…
          </p>
        ) : board.error || !board.data ? (
          <p className="mt-2 text-base leading-relaxed">
            The board won't read right now.
          </p>
        ) : builders.length === 0 ? (
          <p className="mt-2 text-base leading-relaxed">
            No hammers handed out yet.
          </p>
        ) : (
          <ul className="mt-2">
            {builders.map((builder) => (
              <li
                key={builder.id}
                className="flex min-h-[44px] flex-wrap items-center gap-x-2 py-1 text-[16px]"
              >
                <span className="font-medium">{builder.name}</span>
                <HammerGlyph />
                <span className="font-data text-[11px] text-[var(--dim)]">
                  <TripCode code={builder.code} />
                </span>
              </li>
            ))}
          </ul>
        )}

        <form
          className="mt-6"
          onSubmit={(e) => {
            e.preventDefault();
            setBuilderResult(null);
            setHammer.mutate();
          }}
        >
          <div className="nes-field">
            <label
              htmlFor="operator-builder-code"
              className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]"
            >
              Listener !code
            </label>
            <input
              id="operator-builder-code"
              aria-label="Listener !code"
              value={builderCode}
              onChange={(e) => setBuilderCode(e.target.value)}
              autoComplete="off"
              className="nes-input is-dark mt-1 min-h-[48px] w-full text-[16px]"
            />
          </div>
          <div
            className="mt-5 grid grid-cols-2 gap-2"
            role="group"
            aria-label="Builder grant choice"
          >
            <button
              type="button"
              aria-pressed={builderGrant}
              onClick={() => setBuilderGrant(true)}
              className={`font-pixel min-h-[44px] px-3 text-[11px] ${
                builderGrant
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--text)]"
              }`}
            >
              Grant
            </button>
            <button
              type="button"
              aria-pressed={!builderGrant}
              onClick={() => setBuilderGrant(false)}
              className={`font-pixel min-h-[44px] px-3 text-[11px] ${
                !builderGrant
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--text)]"
              }`}
            >
              Remove
            </button>
          </div>
          <button
            type="submit"
            disabled={setHammer.isPending || builderCode.trim().length === 0}
            className="nes-btn is-pink font-pixel mt-5 min-h-[48px] w-full px-4 text-[14px] disabled:opacity-40"
          >
            {setHammer.isPending
              ? "Working…"
              : builderGrant
                ? "Hand out the hammer"
                : "Take the hammer back"}
          </button>
          {builderResult && (
            <p
              role={builderResult.ok ? "status" : "alert"}
              className={`mt-4 text-[15px] leading-relaxed ${
                builderResult.ok ? "text-[#4ade80]" : "text-[#f87171]"
              }`}
            >
              {builderResult.text}
            </p>
          )}
        </form>

        <p className="font-data mt-8 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Site updates
        </p>
        <p className="mt-2 text-base leading-relaxed">
          Post a headline to the history on the board. Your words land
          verbatim, with their time.
        </p>

        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            setUpdateResult(null);
            postUpdate.mutate();
          }}
        >
          <div className="nes-field">
            <label
              htmlFor="operator-update-text"
              className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]"
            >
              Headline
            </label>
            <input
              id="operator-update-text"
              aria-label="Site update headline"
              value={updateText}
              onChange={(e) => setUpdateText(e.target.value)}
              autoComplete="off"
              maxLength={280}
              className="nes-input is-dark mt-1 min-h-[48px] w-full text-[16px]"
            />
          </div>
          <button
            type="submit"
            disabled={postUpdate.isPending || updateText.trim().length === 0}
            className="nes-btn is-pink font-pixel mt-5 min-h-[48px] w-full px-4 text-[14px] disabled:opacity-40"
          >
            {postUpdate.isPending ? "Working…" : "Post a site update"}
          </button>
          {updateResult && (
            <p
              role={updateResult.ok ? "status" : "alert"}
              className={`mt-4 text-[15px] leading-relaxed ${
                updateResult.ok ? "text-[#4ade80]" : "text-[#f87171]"
              }`}
            >
              {updateResult.text}
            </p>
          )}
        </form>

        {postedUpdates.length > 0 && (
          <ul className="mt-4">
            {postedUpdates.map((item) => (
              <li
                key={item.id ?? item.atMs}
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 py-1 text-[16px]"
              >
                <span className="min-w-0 flex-1 break-words">{item.text}</span>
                <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                  {fmtAgo(item.atMs)}
                </span>
                <button
                  type="button"
                  disabled={deleteUpdate.isPending}
                  onClick={() => {
                    setUpdateResult(null);
                    if (item.id != null) deleteUpdate.mutate(item.id);
                  }}
                  className="font-data text-[11px] uppercase tracking-[0.12em] underline underline-offset-4 disabled:opacity-40"
                >
                  Take it down
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// THE ADMIN PANEL — the songs board. Operators' view, behind the footer
// affordance, never in the front nav.
// ---------------------------------------------------------------------------

// Crash reports: the flight recorder's anonymous death reports.
// Machine facts only, filed by the player itself when a session dies
// without a clean close. Operators' eyes only, same door as the rest
// of this room; reports are never used to identify anyone.
function CrashReports({ identity }: { identity: Identity }) {
  const reports = useQuery({
    queryKey: ["crashreports", identity.id],
    queryFn: () => api.getCrashReports({ token: identity.token }),
    refetchInterval: 60000,
  });
  if (!reports.data?.allowed) return null;
  const data = reports.data;
  return (
    <div className="px-4 pt-4">
      <div className="nes-container with-title px-4 py-3">
        <h3 className="title column-title font-pixel text-[11px]">
          CRASH REPORTS
        </h3>
        <p className="font-data max-w-[68ch] text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
          Anonymous death reports the player files itself when a session
          dies without a clean close. Machine facts only. Gone after 30
          days. {data.total} on file.
        </p>
        {data.reports.length > 0 && (
          <ol className="mt-3">
            {data.reports.slice(0, 8).map((r) => (
              <li
                key={r.id}
                className="font-data border-t border-[var(--border)] py-2 text-[11px] uppercase leading-relaxed tracking-[0.12em]"
              >
                {new Date(r.receivedAt).toLocaleString()} · {r.uaFamily} ·{" "}
                {r.eventCount} events · last: {r.lastEvent}
                {r.lastTrack
                  ? ` · ${r.lastTrack} at ${fmtTime(r.lastCt)} of ${fmtTime(r.lastDur)}`
                  : ""}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function BackRoom({ identity }: { identity: Identity }) {
  const board = useQuery({
    queryKey: ["trackboard", identity.id],
    queryFn: () => api.getTrackBoard({ token: identity.token }),
    refetchInterval: 30000,
  });

  if (board.isPending) {
    return (
      <section aria-label="The admin panel: track board" className="px-4 py-10">
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          Reading the track board…
        </p>
      </section>
    );
  }
  if (board.error || !board.data) {
    return (
      <section aria-label="The admin panel: track board" className="px-4 py-10">
        <p className="text-base">The track board won't read right now.</p>
        <button
          type="button"
          onClick={() => void board.refetch()}
          className="font-data mt-3 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
        >
          Try again
        </button>
      </section>
    );
  }

  const data: TrackBoardData = board.data;
  if (!data.allowed) {
    return (
      <section aria-label="The admin panel: track board" className="px-4 py-10">
        <div className="nes-container px-4 py-4">
        <h2 className="column-title font-pixel text-[24px] leading-relaxed">
          ADMIN PANEL
        </h2>
        <p className="mt-3 text-base leading-relaxed">
          The admin panel is for the operators.
        </p>
        </div>
      </section>
    );
  }
  const crowned = data.tracks.find((t) => t.crowned && t.rank === 1);

  return (
    <section aria-label="The admin panel: track board">
      <div className="px-4 pt-4">
        <div className="nes-container with-title px-4 py-3">
          <h2 className="title column-title font-pixel text-[11px]">
            ADMIN PANEL
          </h2>
          <p className="font-data max-w-[68ch] text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            Tracks ranked by share of plays finished, shrunk toward the mean
            (Wilson) so two lucky plays can't crown a track. A track needs 10
            starts to rank. Start = played over 5s · Finish = reached 90% or
            the natural end · Skip = bailed before 30s. Duration prints beside
            every % — short tracks finish easier, and the board says so.
          </p>
          <p className="font-data mt-3 max-w-[68ch] text-[11px] uppercase leading-relaxed tracking-[0.12em] text-[var(--dim)]">
            What gets skipped stays in this room.
          </p>
        </div>
      </div>

      <OperatorTools identity={identity} />

      <CrashReports identity={identity} />

      {data.tracks.length === 0 ? (
        <div className="px-4 py-8">
          <p className="font-pixel text-[20px] leading-relaxed">
            NO PLAYS LOGGED.
          </p>
          <p className="mt-3 max-w-[60ch] text-base leading-relaxed">
            The songs board fills in as listeners play. Nothing here is
            seeded — every start below will be a real one.
          </p>
        </div>
      ) : (
        <>
          {crowned && (
            <div className="px-4 pt-4">
              <div className="nes-container with-title px-4 py-4">
                <p className="title font-pixel text-[11px]">
                  № 1 · {crowned.band} BAND
                </p>
                <p className="mt-2 break-words text-[24px] font-semibold leading-relaxed">
                  {crowned.title}
                </p>
                <p className="font-pixel mt-2 text-[81px] leading-none text-[var(--accent-yellow)]">
                  {crowned.pct}%
                </p>
                <p className="font-data mt-1 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                of {crowned.starts} starts finished · runs{" "}
                {fmtTime(crowned.durationSec)}
                </p>
              </div>
            </div>
          )}
          <ol className="mt-4">
            {data.tracks.map((t) => (
              <li
                key={t.title}
                className="border-b border-[var(--border)] px-4 py-3"
              >
                <div className="flex items-baseline gap-4">
                  <span className="font-pixel w-[44px] shrink-0 text-[20px]">
                    {t.rank ?? "—"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[16px] font-medium leading-snug">
                      {t.title}
                      {t.crowned && (
                        <span className="font-data ml-2 bg-[var(--accent)] px-1 text-[11px] uppercase tracking-[0.12em] text-[var(--on-accent)]">
                          {t.band} crown
                        </span>
                      )}
                    </span>
                    <span className="font-data block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                      {t.project} · {fmtTime(t.durationSec)} · {t.starts}{" "}
                      starts · {t.finishes} finishes · {t.skips} skips
                      {t.rank === null &&
                        ` · needs ${Math.max(0, 10 - t.starts)} more starts to rank`}
                    </span>
                  </span>
                  <span className="font-pixel shrink-0 text-[20px]">
                    {t.rank === null ? "—" : `${t.pct}%`}
                  </span>
                </div>
                {t.rank !== null && (
                  <div className="meter ml-[60px] mt-2 h-[8px]">
                    <div
                      className="h-full bg-[var(--text)]"
                      style={{ width: `${t.pct}%` }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ol>
          <p className="font-data px-4 py-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
            {data.totals.tracks} tracks touched · {data.totals.starts} starts
            counted
          </p>
        </>
      )}
    </section>
  );
}
