import { useEffect, useState } from "react";
import type { AvailabilityResponse, NotificationStatus } from "../../shared/api";
import { api } from "../api/client";
import { AnswerBadge, DateLabel } from "../components/Badge";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { FormShell } from "../components/Shell";
import { Link } from "../router";
import { useMe, useSession } from "../session";

type Delivery = NotificationStatus | "loading" | "unknown";

/** Wording comes only from the delivery state the server reports; nothing is assumed sent. */
function deliveryCopy({ email }: NotificationStatus): { title: string; body: string } {
  const saved = "Your answers are safely saved; no need to send them again.";
  if (email === "sent") {
    return { title: "Confirmation sent.", body: "Your summary is on its way by email." };
  }
  if (email === "queued") {
    return { title: "Email queued.", body: `Your email confirmation is queued. ${saved}` };
  }
  if (email === "failed") {
    return {
      title: "Email pending.",
      body: `Your email confirmation hasn’t gone out yet. ${saved}`,
    };
  }
  return { title: "Your answers are saved.", body: "There’s nothing more you need to do." };
}

const settled = (status: NotificationStatus) => status.email !== "queued";

export function ThankYouPage() {
  const me = useMe();
  const { state } = useSession();
  const [summary, setSummary] = useState<AvailabilityResponse | null>(null);
  const [delivery, setDelivery] = useState<Delivery>("loading");

  useEffect(() => {
    let current = true;
    api
      .availability()
      .then((response) => current && setSummary(response))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    let checks = 0;
    // Queued messages usually go out within seconds, so look again a few times, then stop.
    const check = () => {
      api
        .notifications()
        .then((status) => {
          if (!current) return;
          setDelivery(status);
          checks += 1;
          if (!settled(status) && checks < 4) timer = window.setTimeout(check, 5000);
        })
        .catch(() => current && setDelivery((d) => (d === "loading" ? "unknown" : d)));
    };
    check();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, []);

  const copy = typeof delivery === "object" ? deliveryCopy(delivery) : null;
  const allSent = typeof delivery === "object" && delivery.email === "sent";

  return (
    <FormShell>
      <div className="thanks-head">
        <div className="success-orb">
          <Icon name="check" size={30} />
        </div>
        <p className="glass-kicker">Answers saved</p>
        <h1>
          You’re on the list, <em className="line">{me.firstName ?? "friend"}.</em>
        </h1>
        <p>We’ve got your details and availability. We’ll be in touch with the next update.</p>
      </div>

      {summary && (
        <div className="card">
          <h2>Your availability</h2>
          <ul className="summary-list">
            {summary.options.map((option) => (
              <li key={option.id} className="summary-row">
                <DateLabel option={option} />
                <AnswerBadge answer={summary.answers[option.id] ?? null} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="thanks-status">
        {delivery === "loading" && <Notice icon="mail">Checking on your confirmation…</Notice>}
        {delivery === "unknown" && (
          <Notice title="Your answers are saved." icon="info">
            We couldn’t check on your confirmation messages just now. There’s nothing you need to do
            again.
          </Notice>
        )}
        {copy && (
          <Notice title={copy.title} icon={allSent ? "mail" : "info"}>
            {copy.body}
          </Notice>
        )}
      </div>

      <Link className="btn block" to="/guest">
        See who’s in
        <Icon name="next" />
      </Link>
      <p className="below-button">
        {state.locked ? (
          "This isn’t a final RSVP yet."
        ) : (
          <>
            You can update your answers until the plans are locked in.
            <br />
            This isn’t a final RSVP yet.
          </>
        )}
      </p>
    </FormShell>
  );
}
