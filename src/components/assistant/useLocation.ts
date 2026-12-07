"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type DeviceLocation = { latitude: number; longitude: number; accuracyMeters?: number };
export type LocationPermission = "unknown" | "prompt" | "granted" | "denied" | "unsupported";

const CACHE_MS = 2 * 60_000;
const DISMISS_KEY = "ultron.location.dismissed";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Device location for the current turn only. Nothing is stored server-side; the browser keeps a
 * two-minute cache in memory so consecutive questions don't re-query GPS.
 */
export function useLocation() {
  // Lazy initial values: on the server both resolve to "nothing to ask", matching the first client render.
  const [permission, setPermission] = useState<LocationPermission>(() =>
    typeof navigator !== "undefined" && !navigator.geolocation ? "unsupported" : "unknown",
  );
  const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && readDismissed());
  const cache = useRef<{ at: number; value: DeviceLocation } | null>(null);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    let status: PermissionStatus | null = null;
    const update = () => status && setPermission(status.state as LocationPermission);
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        status = s;
        update();
        s.addEventListener("change", update);
      })
      .catch(() => setPermission("prompt"));
    return () => status?.removeEventListener("change", update);
  }, []);

  const locate = useCallback(
    (timeoutMs = 8000): Promise<DeviceLocation | null> =>
      new Promise((resolve) => {
        if (!navigator.geolocation) return resolve(null);
        if (cache.current && Date.now() - cache.current.at < CACHE_MS) return resolve(cache.current.value);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const value = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyMeters: Math.round(pos.coords.accuracy) };
            cache.current = { at: Date.now(), value };
            setPermission("granted");
            resolve(value);
          },
          (err) => {
            if (err.code === err.PERMISSION_DENIED) setPermission("denied");
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: CACHE_MS },
        );
      }),
    [],
  );

  /** Location to attach to a turn: only when the owner has already granted access. */
  const forTurn = useCallback(() => (permission === "granted" ? locate(5000) : Promise.resolve(null)), [permission, locate]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Private mode: the prompt simply comes back next visit.
    }
  }, []);

  return { permission, shouldAsk: permission === "prompt" && !dismissed, request: locate, forTurn, dismiss };
}
