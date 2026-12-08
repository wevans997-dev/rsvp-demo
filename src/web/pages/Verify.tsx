import { type FormEvent, useState } from "react";
import { ApiFailure, api, failureCode } from "../api/client";
import { Button } from "../components/Button";
import { CodeField } from "../components/fields";
import { Notice } from "../components/Notice";
import { FormHead, FormShell, Headline } from "../components/Shell";
import { BOT_CHECK_MESSAGE, useBotCheck } from "../lib/botCheck";
import { maskPhone } from "../lib/phone";
import { clock, useCountdown, waitInWords } from "../lib/time";
import { Link, useNavigate } from "../router";
import { type PendingAuth, useSession } from "../session";

type Problem =
  | { kind: "wrong" }
  | { kind: "incomplete" }
  | { kind: "expired" }
  | { kind: "limited"; wait: number }
  | { kind: "failed" }
  | { kind: "bot" }
  | null;

const RETURNABLE = /^\/(guest|admin)(\/|$)/;

export function VerifyPage({ pending }: { pending: PendingAuth }) {
  const session = useSession();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [resent, setResent] = useState(false);
  const [limitedUntil, setLimitedUntil] = useState<number | null>(null);
  const resendIn = useCountdown(pending.resendAt);
  const limitedFor = useCountdown(limitedUntil);
  const limited = limitedFor > 0;
  const expired = problem?.kind === "expired";
  const bot = useBotCheck();

  function rateLimited(error: unknown) {
    const wait = (error instanceof ApiFailure && error.retryAfterSeconds) || 60;
    setLimitedUntil(Date.now() + wait * 1000);
    setProblem({ kind: "limited", wait });
  }

  async function sendNewCode() {
    if (busy || limited) return;
    setBusy(true);
    setResent(false);
    try {
      const botToken = await bot.take();
      if (!botToken) {
        setProblem({ kind: "bot" });
        setBusy(false);
        return;
      }
      const sent = await api.authStart({ phone: pending.phone, botToken });
      session.codeRequested({
        phone: pending.phone,
        resendAt: Date.now() + sent.resendAfterSeconds * 1000,
        expiresInSeconds: sent.expiresInSeconds,
      });
      setCode("");
      setProblem(null);
      setResent(true);
    } catch (error) {
      const failure = failureCode(error);
      if (failure === "rate_limited") rateLimited(error);
      else if (failure === "bot_check_failed" || failure === "bot_check_unavailable") {
        setProblem({ kind: "bot" });
      } else if (failure !== "gate_required") setProblem({ kind: "failed" });
    }
    setBusy(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || limited) return;
    if (expired) return sendNewCode();
    if (code.length !== 6) {
      setProblem({ kind: "incomplete" });
      return;
    }
    setBusy(true);
    setResent(false);
    try {
      const result = await api.authVerify({ phone: pending.phone, code });
      const returnTo = session.returnTo;
      session.signedIn(result.me, result.nextStep);
      // The route guard sends everyone to their next step; only a completed guest goes back
      // to the page they were on when the session ended.
      if (result.nextStep === "guest" && returnTo && RETURNABLE.test(returnTo)) navigate(returnTo);
      return;
    } catch (error) {
      const failure = failureCode(error);
      if (failure === "wrong_code") setProblem({ kind: "wrong" });
      else if (failure === "code_expired") {
        setCode("");
        setProblem({ kind: "expired" });
      } else if (failure === "rate_limited") rateLimited(error);
      else if (failure !== "gate_required") setProblem({ kind: "failed" });
    }
    setBusy(false);
  }

  const fieldError =
    problem?.kind === "wrong"
      ? "That code did not match. Try again."
      : problem?.kind === "incomplete"
        ? "Enter all 6 digits of your code."
        : null;
  const minutes = Math.round(pending.expiresInSeconds / 60);

  return (
    <FormShell step={1} layout="door">
      <FormHead
        title={<Headline lead="Check your" accent="texts." />}
        intro={
          <>
            Enter the 6-digit code sent to <strong>{maskPhone(pending.phone)}</strong>.
          </>
        }
      />
      <Link className="inline-link" to="/phone">
        Change number
      </Link>
      {expired && (
        <Notice kind="error" title="That code has expired.">
          Request a new code to continue.
        </Notice>
      )}
      {problem?.kind === "limited" && (
        <Notice kind="warning" title="A little too fast.">
          You can try again in {waitInWords(problem.wait)}.
        </Notice>
      )}
      {problem?.kind === "bot" && (
        <Notice kind="error" title={BOT_CHECK_MESSAGE.title}>
          {BOT_CHECK_MESSAGE.body}
        </Notice>
      )}
      {problem?.kind === "failed" && (
        <Notice kind="error" title="We couldn’t check that just now.">
          Check your connection and try again.
        </Notice>
      )}
      {resent && !problem && (
        <Notice kind="success" icon="check" compact>
          New code sent. Only the newest code will work.
        </Notice>
      )}
      <form onSubmit={submit} noValidate>
        <CodeField
          label="Verification code"
          name="verification-code"
          value={code}
          onChange={setCode}
          disabled={expired}
          hint={
            expired
              ? "Only the newest code will work."
              : `Your code is valid for ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
          }
          error={fieldError}
        />
        <div className="code-helper">
          {limited ? (
            <>
              <span>Please wait before trying again.</span>
              <span>Retry in {clock(limitedFor)}</span>
            </>
          ) : expired ? (
            <span>Need another code?</span>
          ) : (
            <>
              <span>Didn’t get it?</span>
              {resendIn > 0 ? (
                <span>Resend in {clock(resendIn)}</span>
              ) : (
                <button type="button" className="link-button" onClick={sendNewCode} disabled={busy}>
                  Resend code
                </button>
              )}
            </>
          )}
        </div>
        {bot.slot}
        <Button type="submit" icon={limited || busy ? undefined : "next"} disabled={limited}>
          {limited
            ? "Try again shortly"
            : busy
              ? expired
                ? "Sending…"
                : "Checking…"
              : expired
                ? "Send new code"
                : "Verify & continue"}
        </Button>
      </form>
      <p className="below-button">
        Already registered? We’ll take you straight back to your saved place.
      </p>
    </FormShell>
  );
}
