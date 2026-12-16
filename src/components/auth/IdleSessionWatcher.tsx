"use client";

import { useEffect } from "react";
import {
  endIdleSession,
  getToken,
  isSessionIdle,
  touchSessionActivity,
} from "@/lib/auth";

const ACTIVITY_EVENTS = [
  "mousedown",
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
  "click",
  "wheel",
] as const;

const CHECK_INTERVAL_MS = 15_000;
const ACTIVITY_THROTTLE_MS = 1_000;

/**
 * Ends the portal session after 5 minutes without user interaction.
 * Mount only inside authenticated shells (AuthGuard).
 */
export function IdleSessionWatcher() {
  useEffect(() => {
    if (!getToken()) return;

    // Existing sessions without an activity stamp start the idle clock now.
    touchSessionActivity();

    let lastTouch = 0;
    let idleEnded = false;

    function onActivity() {
      if (idleEnded) return;
      const now = Date.now();
      if (now - lastTouch < ACTIVITY_THROTTLE_MS) return;
      lastTouch = now;
      touchSessionActivity();
    }

    function checkIdle() {
      if (idleEnded || !getToken()) return;
      if (!isSessionIdle()) return;
      idleEnded = true;
      endIdleSession();
    }

    function onVisibility() {
      if (document.visibilityState === "visible") {
        checkIdle();
        onActivity();
      }
    }

    function onStorage(event: StorageEvent) {
      // Another tab cleared the session (idle or manual logout).
      if (event.key === "lipahuru_token" && event.newValue === null && event.oldValue) {
        idleEnded = true;
        window.location.replace("/login");
        return;
      }
      if (event.key === "lipahuru_last_activity") {
        checkIdle();
      }
    }

    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("storage", onStorage);

    const interval = window.setInterval(checkIdle, CHECK_INTERVAL_MS);
    checkIdle();

    return () => {
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity);
      }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
      window.clearInterval(interval);
    };
  }, []);

  return null;
}
