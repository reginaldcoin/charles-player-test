import { useEffect, useState } from "react";

/** PWA install plumbing (2026-12-25, a listener asked for a real app
 *  on the phone): registers the service worker, captures Chrome's
 *  beforeinstallprompt so the start screen's INSTALL APP button can
 *  fire the native Android/desktop prompt, and detects the cases
 *  with no prompt to fire — iPhone Safari (Share, then Add to Home
 *  Screen) and already-installed standalone mode (hide the button).
 *  The listeners attach at module load because beforeinstallprompt
 *  can fire before React mounts. */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
function emit() {
  for (const fn of listeners) fn();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    emit();
  });
}

/** Register /sw.js once the page has loaded, so it never competes
 *  with first paint or the first track. HTTPS (or localhost) only,
 *  which is also the only place service workers exist. */
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && location.hostname !== "localhost") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Installability is a bonus; a failed registration must never
      // break the player.
    });
  });
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari's own flag for home-screen launches.
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS reports as Mac with touch.
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export interface InstallState {
  /** True when Chrome handed us a native prompt to fire. */
  canPrompt: boolean;
  /** Already running as the installed app: no button at all. */
  standalone: boolean;
  ios: boolean;
  /** Fire the native prompt. Resolves "accepted" or "dismissed"
   *  from the user's choice, or false when there is no prompt to
   *  fire, so the caller can show manual instructions instead. */
  promptInstall: () => Promise<"accepted" | "dismissed" | false>;
}

export function useInstallPrompt(): InstallState {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return {
    canPrompt: deferredPrompt !== null,
    standalone: isStandalone(),
    ios: isIOS(),
    promptInstall: async () => {
      if (!deferredPrompt) return false;
      const evt = deferredPrompt;
      deferredPrompt = null;
      emit();
      await evt.prompt();
      const choice = await evt.userChoice;
      return choice.outcome;
    },
  };
}
