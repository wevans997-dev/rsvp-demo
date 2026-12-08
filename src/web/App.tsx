import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { NextStep, StateResponse } from "../shared/api";
import { DEMO, EVENT } from "../shared/event";
import { ApiFailure, api, failureCode } from "./api/client";
import { Button } from "./components/Button";
import { Notice } from "./components/Notice";
import { adminRoute } from "./pages/Admin";
import { AvailabilityPage } from "./pages/Availability";
import { DetailsPage } from "./pages/Details";
import { GuestPage } from "./pages/Guest";
import { GuestEditPage } from "./pages/GuestEdit";
import { InvitePage } from "./pages/Invite";
import { PhonePage } from "./pages/Phone";
import { StoryPage } from "./pages/Story";
import { ThankYouPage } from "./pages/ThankYou";
import { VerifyPage } from "./pages/Verify";
import { Redirect, RouterProvider, useLocation } from "./router";
import { type LinkOutcome, type Session, SessionProvider, STEP_PATH, useSession } from "./session";

interface Boot {
  state: StateResponse;
  linkOutcome: LinkOutcome | null;
  linkAccepted: boolean;
  initialPath: string;
}

/**
 * An invite link carries the event password as ?k=. It is taken out of the address bar
 * before anything else happens, then exchanged for the gate cookie.
 */
async function exchangeInviteLink(): Promise<LinkOutcome | "accepted" | null> {
  const url = new URL(window.location.href);
  const password = url.searchParams.get("k");
  if (password === null) return null;
  url.searchParams.delete("k");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  if (!password) return { kind: "wrong" };
  try {
    await api.gate({ password });
    return "accepted";
  } catch (error) {
    const code = failureCode(error);
    if (code === "wrong_password") return { kind: "wrong" };
    if (code === "rate_limited") {
      const wait = (error instanceof ApiFailure && error.retryAfterSeconds) || 60;
      return { kind: "limited", retryAt: Date.now() + wait * 1000 };
    }
    return { kind: "failed" };
  }
}

let booting: Promise<Boot> | null = null;

/** One bootstrap per page load, even when React mounts effects twice in development. */
function boot(): Promise<Boot> {
  booting ??= (async () => {
    const initialPath = window.location.pathname;
    const link = await exchangeInviteLink();
    return {
      state: await api.state(),
      linkOutcome: link === "accepted" ? null : link,
      linkAccepted: link === "accepted",
      initialPath,
    };
  })();
  return booting;
}

interface Route {
  step: NextStep;
  title: string;
  render: (session: Session) => ReactNode;
}

/** Every page belongs to one step. A visitor only sees pages for the step the server says. */
const ROUTES: Record<string, Route> = {
  "/invite": { step: "invite", title: "You're invited", render: () => <InvitePage /> },
  // The poster and the personal invitation. Anyone past the event password may read it at
  // any time (see the guard below). It proves nothing and completes nothing: leaving it
  // always goes to the step the server names.
  "/story": { step: "phone", title: "Your invitation", render: () => <StoryPage /> },
  "/phone": { step: "phone", title: "Your number", render: () => <PhonePage /> },
  "/verify": {
    step: "phone",
    title: "Check your texts",
    render: (s) =>
      s.pendingAuth ? <VerifyPage pending={s.pendingAuth} /> : <Redirect to="/phone" />,
  },
  "/details": { step: "details", title: "Your details", render: () => <DetailsPage /> },
  "/availability": {
    step: "availability",
    title: "Availability",
    render: () => <AvailabilityPage />,
  },
  "/thank-you": { step: "guest", title: "Answers saved", render: () => <ThankYouPage /> },
  "/guest": { step: "guest", title: "Guest page", render: () => <GuestPage /> },
  "/guest/edit": {
    step: "guest",
    title: "Edit your information",
    render: (s) => (s.state.locked ? <Redirect to="/guest" /> : <GuestEditPage />),
  },
  // The separate edit pages are gone; links to them in older emails open the combined editor.
  "/guest/details": {
    step: "guest",
    title: "Edit your information",
    render: () => <Redirect to="/guest/edit" flash="section-details" />,
  },
  "/guest/availability": {
    step: "guest",
    title: "Edit your information",
    render: () => <Redirect to="/guest/edit" flash="section-availability" />,
  },
};

function Routes() {
  const session = useSession();
  const { pathname } = useLocation();
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  // Memoised so the page-change effect below runs once per path, not once per render.
  const route = useMemo<Route | undefined>(
    () =>
      path === "/admin" || path.startsWith("/admin/")
        ? { step: "guest", ...adminRoute(path) }
        : ROUTES[path],
    [path],
  );
  // The invitation is the one page not tied to a step: it only needs the event password.
  const allowed =
    route?.step === session.state.nextStep || (path === "/story" && session.state.gate);
  const firstRender = useRef(true);

  useEffect(() => {
    if (!allowed || !route) return;
    document.title = `${route.title} · ${EVENT.title}`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // A new page: start at the top and put keyboard and screen-reader focus on its content.
    window.scrollTo(0, 0);
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [allowed, route]);

  if (!route || !allowed) {
    const next = session.state.nextStep;
    return <Redirect to={session.reveal && next === "phone" ? "/story" : STEP_PATH[next]} />;
  }
  return route.render(session);
}

/** The strip across the top of every screen on a demo site. Renders nothing anywhere else. */
function DemoBanner() {
  const { demo } = useSession().state;
  if (!demo) return null;
  const howTo = DEMO.howTo.replace("{password}", demo.password).replace("{code}", demo.code);
  return (
    <aside className="demo-banner" aria-label="About this demo">
      <p>
        <b>{DEMO.label}</b> <span className="demo-how">{howTo}</span>
      </p>
      <p className="demo-note">{DEMO.note}</p>
    </aside>
  );
}

export function App() {
  const [loaded, setLoaded] = useState<Boot | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    boot()
      .then((result) => current && setLoaded(result))
      .catch(() => {
        booting = null;
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, []);

  if (failed) {
    return (
      <main id="main" className="center-state">
        <h1>{EVENT.title}</h1>
        <Notice kind="error" title="We couldn’t load the page.">
          Check your connection and try again.
        </Notice>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </main>
    );
  }
  if (!loaded) return null;

  return (
    <RouterProvider>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <SessionProvider
        initial={loaded.state}
        linkOutcome={loaded.linkOutcome}
        linkAccepted={loaded.linkAccepted}
        initialPath={loaded.initialPath}
      >
        <DemoBanner />
        <Routes />
      </SessionProvider>
    </RouterProvider>
  );
}
