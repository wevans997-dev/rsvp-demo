import { type MouseEvent, useRef, useState } from "react";
import { EVENT, INVITATION, withVenue } from "../../shared/event";
import { Art, POSTER_SIZES, posterAlt } from "../components/Art";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Masthead } from "../components/Shell";
import { useNavigate } from "../router";
import { useSession } from "../session";

type ArtState = "loading" | "ready" | "failed";

/**
 * The poster, then a personal invitation that explains the weekend before anyone is
 * asked for a phone number. Anyone who has entered the event password can come back to
 * this page at any time. Nothing here is a step that has to be completed: the invitation
 * is ordinary page content, and only the button under it starts sign-up.
 */
export function StoryPage() {
  const session = useSession();
  const navigate = useNavigate();
  const [art, setArt] = useState<ArtState>("loading");
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const me = session.state.me;

  /** The poster button only moves down the page. It starts nothing. */
  function readInvitation(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById("your-invitation")
      ?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    heading.current?.focus({ preventScroll: true });
  }

  /** The one action that leaves the invitation. The server still decides the next step. */
  function onward() {
    session.revealSeen();
    navigate(me ? "/" : "/phone");
  }

  // The route guard only lets this page render past the event password, and the venue
  // comes with that. Without one there is nothing to name, so nothing is drawn.
  const venue = session.state.venue;
  if (!venue) return null;

  return (
    <div className={`story ${art}`}>
      <Masthead />
      <main id="main" tabIndex={-1}>
        <h1 className="sr-only">{EVENT.title}</h1>
        <div className="story-gallery">
          <div className="story-frame">
            <figure className="story-poster">
              {art !== "failed" && (
                <Art
                  key={attempt}
                  alt={posterAlt(venue)}
                  sizes={POSTER_SIZES}
                  priority
                  onLoad={() => setArt("ready")}
                  onError={() => setArt("failed")}
                />
              )}
              {art === "loading" && (
                <div className="story-fallback" role="status">
                  <div>
                    <p className="story-fallback-title">{INVITATION.artworkLoading.title}</p>
                    <p>{INVITATION.artworkLoading.body}</p>
                  </div>
                </div>
              )}
              {art === "failed" && (
                <div className="story-fallback">
                  <div>
                    <p className="story-fallback-title">{INVITATION.artworkError.title}</p>
                    <p>{INVITATION.artworkError.body}</p>
                    <Button
                      variant="secondary"
                      block={false}
                      onClick={() => {
                        setAttempt((n) => n + 1);
                        setArt("loading");
                      }}
                    >
                      {INVITATION.artworkError.retry}
                    </Button>
                  </div>
                </div>
              )}
            </figure>
            <div className="story-ribbon">
              {/* biome-ignore lint/a11y/useValidAnchor: a real same-page link; the handler only adds smooth scrolling and moves focus to the heading */}
              <a className="btn story-button" href="#your-invitation" onClick={readInvitation}>
                {INVITATION.heroLabel}
                <Icon name="down" />
              </a>
            </div>
          </div>
        </div>

        <section id="your-invitation" className="invitation" aria-labelledby="invitation-heading">
          <p className="glass-kicker">{withVenue(INVITATION.eyebrow, venue)}</p>
          <h2 id="invitation-heading" ref={heading} tabIndex={-1}>
            {INVITATION.heading[0]} <em>{INVITATION.heading[1]}</em>
          </h2>
          <p>{withVenue(INVITATION.lead, venue)}</p>
          {INVITATION.paragraphs.map((text) => (
            <p key={text}>{withVenue(text, venue)}</p>
          ))}
          <p className="invitation-sign">
            {INVITATION.signoff}
            <em>{INVITATION.signature}</em>
          </p>

          {me ? (
            <Button block={false} icon="next" onClick={onward}>
              {me.detailsComplete && me.availabilityComplete
                ? "Back to your guest page"
                : "Continue signing up"}
            </Button>
          ) : (
            <>
              <Button block={false} icon="next" onClick={onward}>
                {INVITATION.signup.label}
              </Button>
              <p className="invitation-steps">{INVITATION.signup.steps}</p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
