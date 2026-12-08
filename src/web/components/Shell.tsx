import { type ReactNode, useState } from "react";
import { canSeeDashboard } from "../../shared/api";
import { EVENT } from "../../shared/event";
import { api } from "../api/client";
import { Link, useConfirmLeave } from "../router";
import { useSession } from "../session";
import { Art, BACKDROP_SIZES } from "./Art";

/** The hosts' initials, drawn as W, a small ampersand, G. Decorative: the name is given in text. */
export function Monogram({ className }: { className: string }) {
  const [first, second] = EVENT.monogram.split("&");
  return (
    <span className={className} aria-hidden="true">
      {first}
      <i>&amp;</i>
      {second}
    </span>
  );
}

/**
 * The bar across the top of every guest screen. The public entrance shows the mark alone:
 * the venue's name and town arrive from the server only once the event password is in.
 */
export function Masthead() {
  const { venue } = useSession().state;
  return (
    <header className="masthead">
      <Link className="masthead-brand" to="/" aria-label={EVENT.title}>
        <Monogram className="masthead-mark" />
        {venue && <span className="masthead-venue">{venue.name}</span>}
      </Link>
      {venue && <span className="masthead-location">{venue.location}</span>}
    </header>
  );
}

interface GlassPageProps {
  /**
   * "arch" is the public entrance and "wash" the sign-in steps: both are drawn in CSS and
   * request no image. "art" puts the poster behind the panels, for signed-in screens.
   */
  backdrop?: "arch" | "wash" | "art";
  /** How the panels sit: one centred column, or two side by side on wide screens. */
  layout?: "door" | "column" | "pair";
  children: ReactNode;
}

/** The guest shell: masthead, backdrop, and a stage for glass panels. */
export function GlassPage({ backdrop = "art", layout = "column", children }: GlassPageProps) {
  return (
    <div className={`glass-page ${backdrop} ${layout}`}>
      <Masthead />
      <div className="glass-stage">
        <div className="glass-backdrop" aria-hidden="true">
          {backdrop === "art" && <Art alt="" sizes={BACKDROP_SIZES} />}
          {backdrop === "arch" && <div className="glass-arch" />}
        </div>
        <main id="main" tabIndex={-1} className="glass-content">
          {children}
        </main>
      </div>
    </div>
  );
}

interface GlassPanelProps {
  className?: string;
  labelledBy?: string;
  children: ReactNode;
}

export function GlassPanel({ className = "", labelledBy, children }: GlassPanelProps) {
  return (
    <section className={`glass-panel ${className}`} aria-labelledby={labelledBy}>
      {children}
    </section>
  );
}

/** Sign out, and the dashboard link for admins. Sits at the foot of a signed-in panel. */
export function PanelFooter() {
  const session = useSession();
  const confirmLeave = useConfirmLeave();
  const me = session.state.me;
  const [leaving, setLeaving] = useState(false);
  if (!me) return null;

  async function signOut() {
    if (leaving || !confirmLeave()) return;
    setLeaving(true);
    try {
      await api.logout();
    } catch {
      // Whatever happened, show the signed-out view; the server re-checks every request.
    }
    session.signedOut();
  }

  return (
    <footer className="panel-foot">
      <Link to="/story">Read the invitation</Link>
      {canSeeDashboard(me.role) && <Link to="/admin">Admin</Link>}
      <button type="button" className="link-button" onClick={signOut} disabled={leaving}>
        Sign out
      </button>
    </footer>
  );
}

const STAGES = ["Verify number", "Your details", "Availability"] as const;

/** The three signup stages. The gate and the thank-you screen sit outside it. */
export function Progress({ step }: { step: 1 | 2 | 3 }) {
  return (
    <p className="glass-kicker glass-progress">
      <b>Step {step} of 3</b>
      <span>{STAGES[step - 1]}</span>
    </p>
  );
}

interface FormShellProps {
  step?: 1 | 2 | 3;
  /** "door" is the short centred panel for the number and the code; forms use "column". */
  layout?: "door" | "column";
  children: ReactNode;
}

/** One glass panel for the sign-in and signup steps. */
export function FormShell({ step, layout = "column", children }: FormShellProps) {
  return (
    <GlassPage layout={layout} backdrop={layout === "door" ? "wash" : "art"}>
      <GlassPanel className={layout === "door" ? "door-panel" : ""}>
        {step && <Progress step={step} />}
        {children}
        <PanelFooter />
      </GlassPanel>
    </GlassPage>
  );
}

/**
 * A headline in the two voices of the look: plain serif, then an italic gold phrase.
 * `stacked` puts the gold phrase on its own line.
 */
export function Headline({
  lead,
  accent,
  stacked = false,
}: {
  lead: string;
  accent: string;
  stacked?: boolean;
}) {
  return (
    <>
      {lead} <em className={stacked ? "line" : undefined}>{accent}</em>
    </>
  );
}

export function FormHead({ title, intro }: { title: ReactNode; intro: ReactNode }) {
  return (
    <div className="form-head">
      <h1>{title}</h1>
      <p className="intro">{intro}</p>
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p className="loading" role="status">
      {label}
    </p>
  );
}
