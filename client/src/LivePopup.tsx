import { useEffect, useRef, useState } from "react";

// Charles live on YouTube, inside Zone 00.
//
// The server watches the channel (standalone/live-route.ts) and answers
// GET /live-status from one shared cache; this component polls that once
// a minute. A live stream opens the OS window once. Close snoozes that
// stream only (a new stream pops again), minimize drops it to a LIVE
// pill. Opening pauses Zone audio (the embed autoplays muted); closing,
// minimizing, or the stream ending resumes the radio where it left off,
// unless the listener touched playback meanwhile. When the stream ends,
// two consecutive offline checks close the window on their own.

interface LiveStatus {
  live: boolean;
  videoId: string | null;
  title: string | null;
  checkedAt: number;
}

const SNOOZE_KEY = "zone00-live-snoozed";
const POLL_MS = 60 * 1000;

type View = "hidden" | "open" | "pill";

export function LivePopup({
  enabled,
  onOpen,
  onDismiss,
}: {
  enabled: boolean;
  /** The window opened: Zone audio pauses here, remembering its place. */
  onOpen: () => void;
  /** Close, minimize, or stream end: resume the radio if it was playing. */
  onDismiss: () => void;
}) {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  // The last live stream seen, kept through the offline grace checks so
  // the window does not blink shut on the first offline answer.
  const [shown, setShown] = useState<{ videoId: string; title: string | null } | null>(null);
  const [view, setView] = useState<View>("hidden");
  // The stream currently on screen (open or pill), and how many distinct
  // offline checks have landed since it was last seen live.
  const shownId = useRef<string | null>(null);
  const offlineChecks = useRef(0);
  const lastCheckedAt = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const poll = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/live-status", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as LiveStatus;
        if (!cancelled) setStatus(data);
      } catch {
        // A failed poll changes nothing on screen.
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled]);

  useEffect(() => {
    if (!status) return;
    if (status.live && status.videoId) {
      offlineChecks.current = 0;
      lastCheckedAt.current = status.checkedAt;
      if (shownId.current === status.videoId) return;
      // A stream we have not shown yet. Snoozed stays down, pill and all.
      let snoozed: string | null = null;
      try {
        snoozed = window.localStorage.getItem(SNOOZE_KEY);
      } catch {
        snoozed = null;
      }
      shownId.current = status.videoId;
      setShown({ videoId: status.videoId, title: status.title });
      if (snoozed === status.videoId) {
        setView("hidden");
      } else {
        setView("open");
        onOpen();
      }
      return;
    }
    // Offline. Only distinct server checks count, so the shared cache
    // cannot close the window by repeating one answer. Two in a row and
    // the stream is over: close whatever is up.
    if (shownId.current && status.checkedAt !== lastCheckedAt.current) {
      lastCheckedAt.current = status.checkedAt;
      offlineChecks.current += 1;
      if (offlineChecks.current >= 2) {
        shownId.current = null;
        offlineChecks.current = 0;
        setShown(null);
        setView("hidden");
        onDismiss();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  if (!enabled || view === "hidden" || !shown) return null;
  const videoId = shown.videoId;

  const close = () => {
    try {
      window.localStorage.setItem(SNOOZE_KEY, videoId);
    } catch {
      // Snooze is a courtesy; failing to store it only means the next
      // visit pops again.
    }
    setView("hidden");
    onDismiss();
  };

  const minimize = () => {
    setView("pill");
    onDismiss();
  };

  const reopen = () => {
    setView("open");
    onOpen();
  };

  if (view === "pill") {
    return (
      <button
        type="button"
        onClick={reopen}
        aria-label="Charles is live on YouTube. Open the live window."
        className="font-pixel fixed bottom-[104px] right-3 z-40 flex min-h-[44px] items-center gap-2 px-4 text-[11px] sm:bottom-6"
        style={{
          background: "#000",
          color: "#fff",
          border: "3px solid #fff",
          boxShadow: "5px 5px 0 #FF69B4",
          cursor: "pointer",
        }}
      >
        <span
          aria-hidden
          className="inline-block h-[10px] w-[10px] animate-pulse"
          style={{ background: "#FF69B4" }}
        />
        LIVE
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Charles Hamilton live on YouTube"
      className="fixed bottom-[104px] left-3 right-3 z-40 sm:bottom-6 sm:left-auto sm:right-6 sm:w-[420px]"
      style={{
        background: "#000",
        border: "3px solid #fff",
        boxShadow: "8px 8px 0 #FF69B4",
      }}
    >
      {/* OS window title bar */}
      <div
        className="flex items-center gap-1 pl-3"
        style={{ background: "#FF69B4", borderBottom: "3px solid #fff" }}
      >
        <span
          aria-hidden
          className="inline-block h-[10px] w-[10px] shrink-0 animate-pulse"
          style={{ background: "#fff" }}
        />
        <span className="font-pixel min-w-0 flex-1 truncate text-[11px] text-white">
          CHARLES IS LIVE
        </span>
        <button
          type="button"
          aria-label="Minimize the live window"
          onClick={minimize}
          className="font-pixel flex h-[44px] w-[44px] shrink-0 items-center justify-center text-[14px] text-white"
          style={{ background: "transparent", border: "none", cursor: "pointer" }}
        >
          _
        </button>
        <button
          type="button"
          aria-label="Close the live window for this stream"
          onClick={close}
          className="font-pixel flex h-[44px] w-[44px] shrink-0 items-center justify-center text-[14px] text-white"
          style={{ background: "transparent", border: "none", cursor: "pointer" }}
        >
          ×
        </button>
      </div>

      <div className="relative w-full" style={{ aspectRatio: "16 / 9" }}>
        <iframe
          key={videoId}
          title={shown.title ?? "Charles Hamilton live on YouTube"}
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&playsinline=1&rel=0`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          className="absolute inset-0 h-full w-full"
          style={{ border: "none" }}
        />
      </div>

      {shown.title && (
        <p className="font-data truncate px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
          {shown.title}
        </p>
      )}
    </div>
  );
}
