import { type FormEvent, useId, useState } from "react";
import { ApiFailure, api, failureCode } from "../api/client";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { PhoneField } from "../components/PhoneField";
import { FormHead, FormShell, Headline } from "../components/Shell";
import { BOT_CHECK_MESSAGE, useBotCheck } from "../lib/botCheck";
import { type CountryCode, DEFAULT_COUNTRY, toE164 } from "../lib/phone";
import { useCountdown, waitInWords } from "../lib/time";
import { Link, useNavigate } from "../router";
import { useSession } from "../session";

const INVALID =
  "Enter a valid mobile number for the country shown, or start with + and your country code.";

type Problem =
  | { kind: "invalid" }
  | { kind: "limited"; wait: number }
  | { kind: "failed" }
  | { kind: "bot" }
  | null;

export function PhonePage() {
  const session = useSession();
  const navigate = useNavigate();
  const id = useId();
  const [country, setCountry] = useState<CountryCode>(DEFAULT_COUNTRY);
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const limited = useCountdown(retryAt) > 0;
  const invalid = problem?.kind === "invalid";
  const bot = useBotCheck();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || limited) return;
    const phone = toE164(number, country);
    if (!phone) {
      setProblem({ kind: "invalid" });
      return;
    }
    setBusy(true);
    try {
      const botToken = await bot.take();
      if (!botToken) {
        setProblem({ kind: "bot" });
        setBusy(false);
        return;
      }
      const sent = await api.authStart({ phone, botToken });
      session.codeRequested({
        phone,
        resendAt: Date.now() + sent.resendAfterSeconds * 1000,
        expiresInSeconds: sent.expiresInSeconds,
      });
      navigate("/verify");
    } catch (error) {
      const code = failureCode(error);
      if (code === "invalid_phone") setProblem({ kind: "invalid" });
      else if (code === "rate_limited") {
        const wait = (error instanceof ApiFailure && error.retryAfterSeconds) || 60;
        setRetryAt(Date.now() + wait * 1000);
        setProblem({ kind: "limited", wait });
      } else if (code === "bot_check_failed" || code === "bot_check_unavailable") {
        setProblem({ kind: "bot" });
      } else if (code !== "gate_required") setProblem({ kind: "failed" });
      setBusy(false);
    }
  }

  return (
    <FormShell step={session.expired ? undefined : 1} layout="door">
      {session.expired ? (
        <>
          <FormHead
            title={<Headline lead="Welcome" accent="back." />}
            intro="Your session has expired. Verify your number again to return to your saved answers."
          />
          <Notice kind="warning" title="Your answers are still saved." icon="lock" announce="none">
            You won’t need to start over. We’ll take you back to your page once you’ve verified.
          </Notice>
        </>
      ) : (
        <FormHead
          title={<Headline lead="Your number." accent="Your invitation." stacked />}
          intro="We’ll text you a code so you can save your details and come back any time."
        />
      )}
      {problem?.kind === "limited" && (
        <Notice kind="warning" title="A little too fast.">
          You can request another code in {waitInWords(problem.wait)}.
        </Notice>
      )}
      {problem?.kind === "bot" && (
        <Notice kind="error" title={BOT_CHECK_MESSAGE.title}>
          {BOT_CHECK_MESSAGE.body}
        </Notice>
      )}
      {problem?.kind === "failed" && (
        <Notice kind="error" title="We couldn’t send a code just now.">
          Your number is still here. Check your connection and try again.
        </Notice>
      )}
      <form onSubmit={submit} noValidate>
        <PhoneField
          id={`${id}-number`}
          label="Mobile number"
          name="mobile-number"
          country={country}
          onCountryChange={setCountry}
          value={number}
          onChange={setNumber}
          error={invalid ? INVALID : null}
          hint="Outside the US? Choose your country, or start with + and your country code."
        />
        {bot.slot}
        <Button type="submit" icon={busy || limited ? undefined : "next"} disabled={limited}>
          {busy ? "Sending…" : limited ? "Try again shortly" : "Text me a code"}
        </Button>
      </form>
      <p className="below-button">
        This code verifies your number. Event messaging preferences come next.
      </p>
      <p className="below-button">
        <Link to="/story">Read the invitation again</Link>
      </p>
      <div className="privacy-line">
        <Icon name="lock" size={16} />
        <span>
          Your number stays private. Other guests only see your first name and last initial.
        </span>
      </div>
    </FormShell>
  );
}
