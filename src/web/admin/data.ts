import { useCallback, useEffect, useState } from "react";
import type { AdminGuest } from "../../shared/admin-api";
import type { Answer, Role } from "../../shared/api";
import { failureCode } from "../api/client";
import { useSession } from "../session";

export interface Loaded<T> {
  data: T | null;
  failed: boolean;
  missing: boolean;
  reload: () => void;
  setData: (data: T) => void;
}

/**
 * Loads one admin resource. If the server says this account may no longer see the dashboard, the
 * session is corrected and the route guard sends the visitor back to the guest page.
 */
export function useAdminLoad<T>(load: () => Promise<T>): Loaded<T> {
  const session = useSession();
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load; callers pass a stable loader.
  useEffect(() => {
    let current = true;
    setFailed(false);
    load()
      .then((response) => {
        if (current) setData(response);
      })
      .catch((error: unknown) => {
        if (!current) return;
        const code = failureCode(error);
        if (code === "forbidden") {
          const me = session.state.me;
          if (me) session.progressed(session.state.nextStep, { ...me, role: "guest" });
        } else if (code === "not_found") setMissing(true);
        else if (code !== "not_authenticated" && code !== "gate_required") setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt, load]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, failed, missing, reload, setData };
}

export function fullName(g: Pick<AdminGuest, "firstName" | "lastName">): string {
  return [g.firstName, g.lastName].filter(Boolean).join(" ");
}

/** A guest who has verified a number but not yet given a name still needs a row label. */
export function nameOrPlaceholder(g: Pick<AdminGuest, "firstName" | "lastName">): string {
  return fullName(g) || "Name not given yet";
}

export const ROLE_LABEL: Record<Role, string> = {
  guest: "Guest",
  admin: "Admin",
  super_admin: "Super Admin",
  owner: "Owner",
};

/** The four display states of an answer. "none" is never counted as "no". */
export const ANSWER_STATES = ["yes", "maybe", "no", "none"] as const;
export type AnswerState = (typeof ANSWER_STATES)[number];
export const STATE_LABEL: Record<AnswerState, string> = {
  yes: "Yes",
  maybe: "Maybe",
  no: "No",
  none: "Not answered",
};

export function answerState(answer: Answer | undefined): AnswerState {
  return answer ?? "none";
}

export function countStates(guests: AdminGuest[], optionId: string): Record<AnswerState, number> {
  const counts: Record<AnswerState, number> = { yes: 0, maybe: 0, no: 0, none: 0 };
  for (const g of guests) counts[answerState(g.answers[optionId])] += 1;
  return counts;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const YEAR = new Intl.DateTimeFormat("en-US", { year: "numeric" });
const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** "Nov 20" and "2026", in the admin's own timezone. */
export function dayParts(iso: string): { day: string; year: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { day: "Unknown", year: "" };
  return { day: DAY.format(date), year: YEAR.format(date) };
}

/** "Nov 20, 2026" */
export function formatDay(iso: string): string {
  const { day, year } = dayParts(iso);
  return year ? `${day}, ${year}` : day;
}

/** "Nov 20, 2026 · 2:36 PM" */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return `${formatDay(iso)} · ${TIME.format(date)}`;
}

export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
