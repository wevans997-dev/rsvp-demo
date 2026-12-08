import { useCallback, useEffect, useRef, useState } from "react";
import type { PlannerBoard } from "../../shared/planner-api";
import { failureCode } from "../api/client";
import { type Outcome, plannerApi } from "../api/planner";
import { useNavigate } from "../router";
import { useSession } from "../session";

const POLL_MS = 5000;

export interface Planner {
  board: PlannerBoard | null;
  /** The first load failed and there is nothing to show. */
  failed: boolean;
  reload: () => void;
  /** Blocks with a change in flight. Nothing is shown as saved until the server answers. */
  pending: ReadonlySet<string>;
  /** Sends one change, marks the blocks as saving meanwhile and applies the board it returns. */
  run: (blockIds: string[], send: () => Promise<Outcome>) => Promise<Outcome>;
}

/**
 * The board, kept fresh without a live connection: every change returns the whole board,
 * and the page asks again every few seconds while it is visible.
 */
export function usePlanner(): Planner {
  const session = useSession();
  const navigate = useNavigate();
  const [board, setBoard] = useState<PlannerBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef<PlannerBoard | null>(null);
  const alive = useRef(true);
  const polling = useRef(false);
  const context = useRef({ session, navigate });
  context.current = { session, navigate };

  const apply = useCallback((next: PlannerBoard) => {
    // A slow poll can arrive after the answer to a newer change; never go backwards.
    if (latest.current && next.revision < latest.current.revision) return;
    latest.current = next;
    setBoard(next);
  }, []);

  /** Access was removed: drop the private data at once and leave the route. */
  const lostAccess = useCallback(() => {
    latest.current = null;
    setBoard(null);
    const { session: current, navigate: go } = context.current;
    const me = current.state.me;
    // The dashboard's own calls correct the role further if it is lower still.
    if (me) current.progressed(current.state.nextStep, { ...me, role: "admin" });
    go("/admin/guests", { replace: true });
  }, []);

  const poll = useCallback(async () => {
    if (polling.current || document.hidden) return;
    polling.current = true;
    try {
      const response = await plannerApi.board(latest.current?.revision);
      if (!alive.current) return;
      if (!("unchanged" in response)) apply(response);
      setFailed(false);
    } catch (error) {
      if (!alive.current) return;
      const code = failureCode(error);
      if (code === "forbidden") lostAccess();
      // A missed refresh is not worth a banner; the next one catches up.
      else if (!latest.current && code !== "not_authenticated" && code !== "gate_required") {
        setFailed(true);
      }
    } finally {
      polling.current = false;
    }
  }, [apply, lostAccess]);

  useEffect(() => {
    alive.current = true;
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll]);

  const run = useCallback(
    async (blockIds: string[], send: () => Promise<Outcome>) => {
      setPending((current) => new Set([...current, ...blockIds]));
      const outcome = await send();
      if (!alive.current) return outcome;
      setPending((current) => {
        const next = new Set(current);
        for (const id of blockIds) next.delete(id);
        return next;
      });
      if ("board" in outcome) apply(outcome.board);
      if (outcome.kind === "forbidden") lostAccess();
      if (outcome.kind === "gone" || outcome.kind === "nothing_to_undo") void poll();
      return outcome;
    },
    [apply, lostAccess, poll],
  );

  const reload = useCallback(() => {
    setFailed(false);
    void poll();
  }, [poll]);

  return { board, failed, reload, pending, run };
}

/**
 * Operation ids for one form. A request that got no answer is sent again under the same
 * id, so the server applies it once; anything else gets a fresh id.
 */
export function useOperation() {
  const unanswered = useRef<{ key: string; id: string } | null>(null);
  return useCallback(
    async (payload: object, send: (operationId: string) => Promise<Outcome>): Promise<Outcome> => {
      const key = JSON.stringify(payload);
      const operationId =
        unanswered.current?.key === key ? unanswered.current.id : crypto.randomUUID();
      unanswered.current = { key, id: operationId };
      const outcome = await send(operationId);
      if (outcome.kind !== "network") unanswered.current = null;
      return outcome;
    },
    [],
  );
}

/** What to tell the user when a change did not go through. */
export function problemText(outcome: Outcome): string {
  switch (outcome.kind) {
    case "conflict":
      return "Someone else changed this first, so nothing was saved. You’re now looking at the latest version.";
    case "network":
      return "We couldn’t reach the server, so nothing has changed. Try again.";
    case "gone":
      return "That card no longer exists. The board has been refreshed.";
    case "invalid":
      return "Some of that wasn’t accepted. Check the details and try again.";
    case "forbidden":
      return "You no longer have access to the invite planner.";
    default:
      return "Something went wrong and nothing was changed. Try again.";
  }
}
