import { useEffect, useState } from "react";

/** Seconds left until `until` (epoch ms), ticking once a second and stopping at zero. */
export function useCountdown(until: number | null): number {
  const remaining = () =>
    until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `remaining` only depends on `until`.
  useEffect(() => {
    setSeconds(remaining());
    if (until === null || until <= Date.now()) return;
    const timer = window.setInterval(() => {
      const left = remaining();
      setSeconds(left);
      if (left === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until]);

  return seconds;
}

/** "0:30" */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A wait in words, rounded up so it never promises too early: "30 seconds", "2 minutes". */
export function waitInWords(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "1 hour" : `${hours} hours`;
}
