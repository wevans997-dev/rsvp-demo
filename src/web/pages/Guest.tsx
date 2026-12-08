import { useEffect, useState } from "react";
import type { Answer, HubOption, HubResponse, Me } from "../../shared/api";
import { EVENT, GUEST_PAGE } from "../../shared/event";
import { displayName, fullName } from "../../shared/format";
import { api, failureCode } from "../api/client";
import { ANSWER_LABEL, AnswerBadge, DateLabel } from "../components/Badge";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { GlassPage, GlassPanel, PanelFooter } from "../components/Shell";
import { dateText } from "../lib/dates";
import { formatPhone } from "../lib/phone";
import { Link, useLocation } from "../router";
import { useMe, useSession } from "../session";

interface PeopleProps {
  answer: "yes" | "maybe";
  names: string[];
  /** This guest's own display name when they gave this answer, to mark their chip. */
  mine: string | null;
}

function People({ answer, names, mine }: PeopleProps) {
  if (names.length === 0) return null;
  // Two guests can share a display name, so only the first match is marked as this guest.
  const own = mine === null ? -1 : names.indexOf(mine);
  return (
    <div className={`roster-group ${answer}`}>
      <p className="roster-group-label">
        <span aria-hidden="true">{answer === "yes" ? "✓" : "~"}</span>
        {answer === "yes" ? "Yes" : "Maybe"}
      </p>
      <ul className="name-chips">
        {names.map((name, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: names can repeat and the list is static between loads.
          <li key={`${name}-${i}`} className={`name-chip ${i === own ? "mine" : ""}`}>
            {name}
            {i === own && <span className="you"> (you)</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The weekend with strictly the most Yes replies, once at least two people have said yes.
 * Uses only the counts the guest can already see.
 */
function leadingOption(options: HubOption[]): string | null {
  const ranked = [...options].sort((a, b) => b.yes.length - a.yes.length);
  const [first, second] = ranked;
  if (!first || first.yes.length < 2) return null;
  return second && second.yes.length === first.yes.length ? null : first.id;
}

function Weekend({ option, me, leading }: { option: HubOption; me: Me; leading: boolean }) {
  const { title, range } = dateText(option);
  const answered = option.myAnswer === "yes" || option.myAnswer === "maybe";
  // The lists include this guest, so the others are whoever is left.
  const others = option.yes.length + option.maybe.length - (answered ? 1 : 0);
  const myName = me.firstName && me.lastName ? displayName(me.firstName, me.lastName) : null;
  return (
    <li className={`roster-weekend ${leading ? "leading" : ""}`}>
      <div className="roster-top">
        <div>
          <h3>{title}</h3>
          {range && <p className="roster-meta">{range}</p>}
          {option.note && <p className="roster-meta">{option.note}</p>}
          {!option.isOpen && <p className="roster-meta">Answers closed</p>}
        </div>
        <p className="roster-mine">
          <span>You</span>
          <AnswerBadge answer={option.myAnswer} />
        </p>
      </div>
      <p className="roster-counts">
        <span className="roster-count yes">
          <b>{option.yes.length}</b> Yes
        </span>
        <span className="roster-count maybe">
          <b>{option.maybe.length}</b> Maybe
        </span>
        {leading && (
          <span className="roster-leading">
            <Icon name="up" size={12} /> Most yeses so far
          </span>
        )}
      </p>
      {others > 0 ? (
        <>
          <People
            answer="yes"
            names={option.yes}
            mine={option.myAnswer === "yes" ? myName : null}
          />
          <People
            answer="maybe"
            names={option.maybe}
            mine={option.myAnswer === "maybe" ? myName : null}
          />
        </>
      ) : (
        <p className="roster-empty">
          No other replies yet.{" "}
          {answered ? "You’re the first one in for this weekend." : "Your answer is saved."}
        </p>
      )}
    </li>
  );
}

/** The roster has a panel of its own, beside the guest's information on a wide screen. */
function WhosIn({ hub }: { hub: HubResponse }) {
  const leading = leadingOption(hub.options);
  return (
    <GlassPanel className="roster" labelledBy="whos-in-title">
      <div className="roster-head">
        <p className="glass-kicker">Replies so far</p>
        <h2 id="whos-in-title">Who’s in</h2>
        <p className="glass-muted">
          Only Yes and Maybe are shared, by first name and last initial.
        </p>
      </div>
      <ul className="roster-list">
        {hub.options.map((option) => (
          <Weekend key={option.id} option={option} me={hub.me} leading={option.id === leading} />
        ))}
      </ul>
    </GlassPanel>
  );
}

/** The guest's own answer in words: gold for Yes and Maybe, quiet for No or none yet. */
function MyAnswer({ answer }: { answer: Answer | null }) {
  return (
    <strong className={`my-answer ${answer ?? "none"}`}>
      {answer ? ANSWER_LABEL[answer] : "No answer"}
    </strong>
  );
}

function YourInformation({ hub }: { hub: HubResponse }) {
  const { me } = hub;
  const plusOneName = fullName(me.plusOneFirstName, me.plusOneLastName);
  return (
    <>
      <section className="glass-block" aria-labelledby="your-details-title">
        <h2 id="your-details-title">Your details</h2>
        <dl className="glass-details">
          <dt>Name</dt>
          <dd>{fullName(me.firstName, me.lastName)}</dd>
          <dt>Verified mobile</dt>
          <dd>{formatPhone(me.phone)}</dd>
          <dt>Email</dt>
          <dd>{me.email ?? "Not answered"}</dd>
          <dt>Signal</dt>
          <dd>
            {me.onSignal === null
              ? "Not answered"
              : me.onSignal
                ? (me.signalUsername ?? "Use my mobile")
                : "No"}
          </dd>
          <dt>Plus-one</dt>
          <dd>
            {me.wantsPlusOne === null
              ? "Not answered"
              : me.wantsPlusOne
                ? ["Requested", plusOneName].filter(Boolean).join(" · ")
                : "Not requested"}
          </dd>
          {me.wantsPlusOne && me.plusOnePhone && (
            <>
              <dt>Plus-one’s mobile</dt>
              <dd>{formatPhone(me.plusOnePhone)}</dd>
            </>
          )}
          <dt>Event updates</dt>
          <dd>Text and email consent recorded</dd>
        </dl>
      </section>

      <section className="glass-block" aria-labelledby="your-availability-title">
        <h2 id="your-availability-title">Your availability</h2>
        <ul className="answer-list">
          {hub.options.map((option) => (
            <li key={option.id}>
              <DateLabel option={option} />
              <MyAnswer answer={option.myAnswer} />
            </li>
          ))}
        </ul>
        {hub.note && (
          <>
            <p className="glass-muted note-label">Your note</p>
            <p className="note-text">{hub.note}</p>
          </>
        )}
        <p className="glass-hint">
          {!hub.locked && `${GUEST_PAGE.availabilityHelper} `}
          Availability isn’t a confirmed place. Plus-ones answer for themselves.
        </p>
      </section>

      <div className="panel-actions">
        {hub.locked ? (
          <p className="read-only-action">
            <Icon name="lock" size={16} /> Information is read-only
          </p>
        ) : (
          <Link className="btn block" to="/guest/edit">
            {GUEST_PAGE.editAction}
            <Icon name="next" />
          </Link>
        )}
      </div>
    </>
  );
}

export function GuestPage() {
  const sessionMe = useMe();
  const { lockedChanged } = useSession();
  const { flash } = useLocation();
  const [hub, setHub] = useState<HubResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on retry.
  useEffect(() => {
    let current = true;
    setFailed(false);
    api
      .hub()
      .then((response) => {
        if (!current) return;
        setHub(response);
        lockedChanged(response.locked);
      })
      .catch((error: unknown) => {
        if (current && failureCode(error) !== "not_authenticated") setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  const me = hub?.me ?? sessionMe;

  return (
    <GlassPage layout={hub ? "pair" : "column"}>
      <GlassPanel className="guest-panel" labelledBy="guest-information-title">
        <p id="guest-information-title" className="glass-kicker">
          {GUEST_PAGE.eyebrow}
        </p>
        <h1>
          {GUEST_PAGE.greeting} <em>{me.firstName}.</em>
        </h1>
        <p className="glass-sub">{hub?.locked ? GUEST_PAGE.introLocked : GUEST_PAGE.intro}</p>
        {flash === "no-access" && (
          <Notice icon="shield" title="That page is for event admins." compact>
            This page has your details, availability and the latest replies.
          </Notice>
        )}
        {flash === "saved" && (
          <Notice kind="success" icon="check" compact>
            Your changes are saved.
          </Notice>
        )}
        {flash === "locked" && (
          <Notice kind="warning" icon="calendar" title="Nothing was changed.">
            The event date was locked in before your changes could be saved.
          </Notice>
        )}
        {hub?.locked && (
          <Notice kind="warning" icon="calendar" title="Edits are closed." announce="none">
            Your answers are saved. We’ll be in touch with the final plan.
          </Notice>
        )}
        {failed && (
          <>
            <Notice kind="error" title="We couldn’t load your information.">
              Your saved answers have not changed. Check your connection and try again.
            </Notice>
            <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          </>
        )}
        {!hub && !failed && (
          <p className="loading" role="status">
            Getting your saved details and the latest replies…
          </p>
        )}
        {hub && <YourInformation hub={hub} />}
        <p className="glass-hint">{GUEST_PAGE.privacy}</p>
        <p className="glass-hint glass-private">{EVENT.privacyNotice}</p>
        <PanelFooter />
      </GlassPanel>
      {hub && <WhosIn hub={hub} />}
    </GlassPage>
  );
}
