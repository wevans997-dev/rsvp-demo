import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import type { Me, NextStep, StateResponse, Venue } from "../shared/api";
import { setAccessLossHandler } from "./api/client";

/** A code request in flight between /phone and /verify. Memory only: never stored or put in a URL. */
export interface PendingAuth {
  phone: string;
  /** Epoch milliseconds when the server allows another code. */
  resendAt: number;
  expiresInSeconds: number;
}

/** What happened to an invite link's password, so /invite can explain a failure. */
export type LinkOutcome =
  | { kind: "wrong" }
  | { kind: "limited"; retryAt: number }
  | { kind: "failed" };

interface SessionData {
  state: StateResponse;
  /** True when a signed-in visit ended and the guest must verify again. */
  expired: boolean;
  /** Where the guest was when the session ended, to return there after verifying. */
  returnTo: string | null;
  pendingAuth: PendingAuth | null;
  linkOutcome: LinkOutcome | null;
  /**
   * True from the moment the event password is accepted (typed or from an invite link)
   * until the visitor leaves the story reveal. A later visit never sets it.
   */
  reveal: boolean;
}

export interface Session extends SessionData {
  /** The event password was accepted; the venue arrives with that answer. */
  unlocked: (venue: Venue) => void;
  revealSeen: () => void;
  codeRequested: (pending: PendingAuth) => void;
  signedIn: (me: Me, nextStep: NextStep) => void;
  signedOut: () => void;
  progressed: (nextStep: NextStep, me?: Me) => void;
  lockedChanged: (locked: boolean) => void;
}

const SessionContext = createContext<Session | null>(null);

export const STEP_PATH: Record<NextStep, string> = {
  invite: "/invite",
  phone: "/phone",
  details: "/details",
  availability: "/availability",
  guest: "/guest",
};

interface ProviderProps {
  initial: StateResponse;
  linkOutcome: LinkOutcome | null;
  /** True when this page load exchanged an invite link's password for access. */
  linkAccepted: boolean;
  /** The path first requested, used to tell a returning guest from a new one. */
  initialPath: string;
  children: ReactNode;
}

const SIGNED_IN_PATHS = /^\/(guest|details|availability|thank-you|admin)(\/|$)/;

export function SessionProvider({
  initial,
  linkOutcome,
  linkAccepted,
  initialPath,
  children,
}: ProviderProps) {
  const [data, setData] = useState<SessionData>(() => {
    // Arriving on a signed-in page without a session means the old one ran out.
    const expired = initial.gate && !initial.me && SIGNED_IN_PATHS.test(initialPath);
    return {
      state: initial,
      expired,
      returnTo: expired ? initialPath : null,
      pendingAuth: null,
      linkOutcome,
      reveal: linkAccepted && initial.gate && !initial.me && !expired,
    };
  });

  useEffect(() => {
    setAccessLossHandler((code) => {
      setData((d) =>
        code === "gate_required"
          ? {
              ...d,
              // The venue goes with the gate: nothing past the entrance stays in memory.
              state: { ...d.state, gate: false, venue: null, me: null, nextStep: "invite" },
              pendingAuth: null,
              reveal: false,
            }
          : {
              ...d,
              state: { ...d.state, me: null, nextStep: "phone" },
              expired: d.state.me !== null || d.expired,
              returnTo: d.state.me !== null ? window.location.pathname : d.returnTo,
            },
      );
    });
    return () => setAccessLossHandler(() => {});
  }, []);

  const session = useMemo<Session>(
    () => ({
      ...data,
      unlocked: (venue) =>
        setData((d) => ({
          ...d,
          linkOutcome: null,
          reveal: !d.state.me,
          state: {
            ...d.state,
            gate: true,
            venue,
            nextStep: d.state.me ? d.state.nextStep : "phone",
          },
        })),
      revealSeen: () => setData((d) => (d.reveal ? { ...d, reveal: false } : d)),
      codeRequested: (pendingAuth) => setData((d) => ({ ...d, pendingAuth })),
      signedIn: (me, nextStep) =>
        setData((d) => ({
          ...d,
          state: { ...d.state, me, nextStep },
          expired: false,
          returnTo: null,
          pendingAuth: null,
        })),
      signedOut: () =>
        setData((d) => ({
          ...d,
          state: { ...d.state, me: null, nextStep: "phone" },
          expired: false,
          returnTo: null,
          pendingAuth: null,
        })),
      progressed: (nextStep, me) =>
        setData((d) => ({ ...d, state: { ...d.state, nextStep, me: me ?? d.state.me } })),
      lockedChanged: (locked) =>
        setData((d) => (d.state.locked === locked ? d : { ...d, state: { ...d.state, locked } })),
    }),
    [data],
  );

  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("Session is missing");
  return session;
}

/** For pages that only render when signed in. */
export function useMe(): Me {
  const { state } = useSession();
  if (!state.me) throw new Error("Not signed in");
  return state.me;
}
