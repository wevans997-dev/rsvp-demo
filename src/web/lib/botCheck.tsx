import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { BOT_CHECK_OFF_TOKEN } from "../../shared/api";
import { useSession } from "../session";

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme: "dark";
      appearance: "interaction-only";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

// The only third-party script the site loads, and only on the screens that send a code.
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_MS = 10_000;

let script: Promise<void> | null = null;
function loadScript(): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      script = null;
      reject(new Error("bot check script failed to load"));
    };
    document.head.append(tag);
  });
  return script;
}

/**
 * Proof for the server that a real browser is asking for a code. Most visitors never
 * see anything; a few are shown one checkbox in the slot.
 *
 * `take()` resolves to a proof, or null if none could be obtained in time. Each proof
 * works once, so taking one asks Cloudflare for the next.
 */
export function useBotCheck(): { slot: ReactNode; take: () => Promise<string | null> } {
  const siteKey = useSession().state.botCheck?.siteKey ?? null;
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const waiting = useRef<((token: string | null) => void)[]>([]);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    const settle = (value: string | null) => {
      token.current = value;
      for (const resolve of waiting.current.splice(0)) resolve(value);
    };
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey,
          theme: "dark",
          appearance: "interaction-only",
          callback: settle,
          "expired-callback": () => {
            token.current = null;
          },
          "error-callback": () => settle(null),
        });
      })
      .catch(() => settle(null));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
      token.current = null;
    };
  }, [siteKey]);

  const take = useCallback(async () => {
    if (!siteKey) return BOT_CHECK_OFF_TOKEN;
    const proof =
      token.current ??
      (await new Promise<string | null>((resolve) => {
        waiting.current.push(resolve);
        window.setTimeout(() => resolve(null), WAIT_MS);
      }));
    token.current = null;
    if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
    return proof;
  }, [siteKey]);

  return { slot: siteKey ? <div ref={box} className="bot-check" /> : null, take };
}

/** Shown when no proof could be obtained, or the server turned one down. */
export const BOT_CHECK_MESSAGE = {
  title: "We couldn’t confirm your browser just now.",
  body: "No code was sent. Wait a moment and try again. If a checkbox appears, tick it first.",
};
