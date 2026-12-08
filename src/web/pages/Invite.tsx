import { type FormEvent, useState } from "react";
import { ENTRANCE, EVENT } from "../../shared/event";
import { ApiFailure, api, failureCode } from "../api/client";
import { Button } from "../components/Button";
import { PasswordField } from "../components/fields";
import { Notice } from "../components/Notice";
import { GlassPage, GlassPanel, Headline, Monogram } from "../components/Shell";
import { useCountdown, waitInWords } from "../lib/time";
import { useSession } from "../session";

const WRONG = "That password didn’t match. Check your invitation and try again.";

type Problem = { kind: "wrong" } | { kind: "limited"; wait: number } | { kind: "failed" } | null;

export function InvitePage() {
  const session = useSession();
  const link = session.linkOutcome;
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(
    link?.kind === "limited" ? link.retryAt : null,
  );
  const [problem, setProblem] = useState<Problem>(() => {
    if (!link) return null;
    if (link.kind === "limited") {
      return { kind: "limited", wait: Math.max(1, Math.ceil((link.retryAt - Date.now()) / 1000)) };
    }
    return link;
  });
  const waitLeft = useCountdown(retryAt);
  const limited = waitLeft > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || limited) return;
    if (!password.trim()) {
      setProblem({ kind: "wrong" });
      return;
    }
    setBusy(true);
    try {
      const { venue } = await api.gate({ password });
      session.unlocked(venue);
    } catch (error) {
      const code = failureCode(error);
      if (code === "wrong_password") {
        setProblem({ kind: "wrong" });
      } else if (code === "rate_limited") {
        const wait = (error instanceof ApiFailure && error.retryAfterSeconds) || 60;
        setRetryAt(Date.now() + wait * 1000);
        setProblem({ kind: "limited", wait });
      } else {
        setProblem({ kind: "failed" });
      }
      setBusy(false);
    }
  }

  // Nothing on this screen may request the artwork or name the venue: the visitor has not
  // entered the password. The arch and the glow behind the panel are drawn in CSS.
  return (
    <GlassPage backdrop="arch" layout="door">
      <GlassPanel className="door-panel gate-panel">
        <Monogram className="door-mark" />
        <p className="glass-kicker">{ENTRANCE.eyebrow}</p>
        <h1>
          <Headline lead={ENTRANCE.heading[0]} accent={ENTRANCE.heading[1]} stacked />
        </h1>
        <p className="glass-sub">{ENTRANCE.body}</p>
        {problem?.kind === "limited" && (
          <Notice kind="warning" title="Too many tries.">
            You can try the password again in {waitInWords(problem.wait)}.
          </Notice>
        )}
        {problem?.kind === "failed" && (
          <Notice kind="error" title="We couldn’t check that just now.">
            Check your connection and try again.
          </Notice>
        )}
        <form onSubmit={submit} noValidate aria-busy={busy}>
          <PasswordField
            label={ENTRANCE.field}
            name="event-password"
            value={password}
            onChange={setPassword}
            autoComplete="off"
            placeholder={ENTRANCE.field}
            error={problem?.kind === "wrong" ? WRONG : null}
          />
          <Button
            type="submit"
            icon={limited || busy ? undefined : "next"}
            disabled={limited}
            aria-disabled={busy}
          >
            {busy ? "Checking…" : limited ? "Try again shortly" : ENTRANCE.submit}
          </Button>
        </form>
        <p className="glass-footnote">
          {EVENT.title}
          <br />
          Just for the invited crowd.
        </p>
      </GlassPanel>
    </GlassPage>
  );
}
