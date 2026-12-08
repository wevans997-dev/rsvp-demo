import { type FormEvent, useEffect, useRef, useState } from "react";
import type { DetailsResponse, Me } from "../../shared/api";
import { EVENT } from "../../shared/event";
import { ApiFailure, api, failureCode } from "../api/client";
import { Button } from "../components/Button";
import { YesNo } from "../components/Choice";
import { Checkbox, TextField } from "../components/fields";
import { Notice } from "../components/Notice";
import { PhoneField } from "../components/PhoneField";
import {
  type DetailValues,
  detailMessage,
  detailsBody,
  detailValues,
  EMAIL_PATTERN,
  serverDetailErrors,
  validateDetails,
} from "../lib/details";
import { lastFour } from "../lib/phone";
import { useSession } from "../session";

type Values = DetailValues & { consent: boolean };
type FieldName = keyof Values;
type Errors = Partial<Record<FieldName, string>>;

const CONSENT_REQUIRED = "Tick the box to agree to event texts and emails.";

/** The element the error summary jumps to for each field, in display order. */
const ANCHORS: readonly [FieldName, string][] = [
  ["firstName", "first-name"],
  ["lastName", "last-name"],
  ["email", "email"],
  ["onSignal", "on-signal-yes"],
  ["signalUsername", "signal-username"],
  ["wantsPlusOne", "plus-one-yes"],
  ["plusOneFirstName", "plus-one-first-name"],
  ["plusOneLastName", "plus-one-last-name"],
  ["plusOnePhone", "plus-one-phone"],
  ["consent", "event-consent"],
];

function validate(v: Values): Errors {
  const errors: Errors = validateDetails(v);
  if (!v.consent) errors.consent = CONSENT_REQUIRED;
  return errors;
}

interface Props {
  me: Me;
  onSaved: (response: DetailsResponse) => void;
}

/** The signup step. Later changes go through the combined editor. */
export function DetailsForm({ me, onSaved }: Props) {
  const session = useSession();
  // Consent is never pre-ticked.
  const [values, setValues] = useState<Values>({ ...detailValues(me), consent: false });
  const [errors, setErrors] = useState<Errors>({});
  const [saveFailed, setSaveFailed] = useState(false);
  const [lockedOut, setLockedOut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submits, setSubmits] = useState(0);
  const summary = useRef<HTMLDivElement>(null);
  const failure = useRef<HTMLDivElement>(null);

  // After a failed submit, move to the summary so the problem is read out and reachable.
  useEffect(() => {
    if (submits === 0) return;
    (summary.current ?? failure.current)?.focus();
  }, [submits]);

  function set<K extends FieldName>(name: K, value: Values[K]) {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => (e[name] ? { ...e, [name]: undefined } : e));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = validate(values);
    setSaveFailed(false);
    setLockedOut(false);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setSubmits((n) => n + 1);
      return;
    }
    setErrors({});
    setSaving(true);
    const body = { ...detailsBody(values), consent: values.consent };
    try {
      onSaved(await api.saveDetails(body));
      return;
    } catch (error) {
      const code = failureCode(error);
      if (code === "not_authenticated") return;
      if (code === "locked") {
        setLockedOut(true);
        session.lockedChanged(true);
      } else if (code === "validation_failed" && error instanceof ApiFailure) {
        const fromServer: Errors = serverDetailErrors(error.fields);
        if (error.fields.consent) fromServer.consent = CONSENT_REQUIRED;
        if (Object.keys(fromServer).length > 0) setErrors(fromServer);
        else setSaveFailed(true);
      } else {
        setSaveFailed(true);
      }
      setSubmits((n) => n + 1);
      setSaving(false);
    }
  }

  const invalid = ANCHORS.filter(([name]) => errors[name]);

  return (
    <form onSubmit={submit} noValidate>
      {/* The summary belongs to a submit attempt. An on-blur check only marks its own field. */}
      {submits > 0 && invalid.length > 0 && (
        <Notice
          ref={summary}
          kind="error"
          title={
            invalid.length === 1
              ? "One answer needs attention."
              : `${invalid.length} answers need attention.`
          }
        >
          Your other answers are still here.
          <ul>
            {invalid.map(([name, anchor]) => (
              <li key={name}>
                <a href={`#${anchor}`}>{errors[name]}</a>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {lockedOut && (
        <Notice ref={failure} kind="warning" icon="calendar" title="Dates are closed.">
          Profile edits are paused while we finalize the plans.
        </Notice>
      )}
      {saveFailed && (
        <Notice ref={failure} kind="error" title="Your details haven’t saved yet.">
          Your answers are still here. Check your connection and try again.
        </Notice>
      )}

      <Notice kind="success" icon="check" compact announce="none">
        Mobile number verified · ending {lastFour(me.phone)}
      </Notice>

      <div className="field-row">
        <TextField
          id="first-name"
          label="First name"
          value={values.firstName}
          onChange={(v) => set("firstName", v)}
          autoComplete="given-name"
          maxLength={80}
          required
          error={errors.firstName}
        />
        <TextField
          id="last-name"
          label="Last name"
          value={values.lastName}
          onChange={(v) => set("lastName", v)}
          autoComplete="family-name"
          maxLength={80}
          required
          error={errors.lastName}
        />
      </div>
      <TextField
        id="email"
        label="Email"
        type="email"
        inputMode="email"
        value={values.email}
        onChange={(v) => set("email", v)}
        onBlur={() => {
          // Flag a mistyped address as soon as they leave the field, not at submit.
          const email = values.email.trim();
          if (email && !EMAIL_PATTERN.test(email)) {
            setErrors((e) => ({ ...e, email: detailMessage("email", "invalid") }));
          }
        }}
        autoComplete="email"
        autoCapitalize="none"
        maxLength={254}
        required
        error={errors.email}
      />
      <hr className="section-divider" />

      <YesNo
        name="on-signal"
        legend="Are you on Signal?"
        value={values.onSignal}
        onChange={(v) => set("onSignal", v)}
        error={errors.onSignal}
      />
      {values.onSignal && (
        <TextField
          id="signal-username"
          label="Signal username"
          optional
          value={values.signalUsername}
          onChange={(v) => set("signalUsername", v)}
          autoCapitalize="none"
          autoComplete="off"
          maxLength={64}
          hint="Leave blank to use your mobile number."
          error={errors.signalUsername}
        />
      )}
      <hr className="section-divider" />

      <YesNo
        name="plus-one"
        legend="Would you like to bring a plus-one?"
        value={values.wantsPlusOne}
        onChange={(v) => set("wantsPlusOne", v)}
        error={errors.wantsPlusOne}
        hint="A preference for now. We’ll confirm plus-ones later."
      />
      {values.wantsPlusOne && (
        <>
          <div className="field-row">
            <TextField
              id="plus-one-first-name"
              label="Plus-one’s first name"
              value={values.plusOneFirstName}
              onChange={(v) => set("plusOneFirstName", v)}
              autoComplete="off"
              maxLength={80}
              error={errors.plusOneFirstName}
            />
            <TextField
              id="plus-one-last-name"
              label="Plus-one’s last name"
              value={values.plusOneLastName}
              onChange={(v) => set("plusOneLastName", v)}
              autoComplete="off"
              maxLength={80}
              error={errors.plusOneLastName}
            />
          </div>
          <PhoneField
            id="plus-one-phone"
            label="Plus-one’s mobile number"
            countryLabel="Plus-one’s country"
            country={values.plusOneCountry}
            onCountryChange={(c) => set("plusOneCountry", c)}
            value={values.plusOnePhone}
            onChange={(v) => set("plusOnePhone", v)}
            autoComplete="off"
            hint="So we can recognise them if they sign up. We won’t text them."
            error={errors.plusOnePhone}
          />
        </>
      )}

      <Checkbox
        id="event-consent"
        checked={values.consent}
        onChange={(v) => set("consent", v)}
        error={errors.consent}
      >
        {EVENT.consentText}
      </Checkbox>
      <p className="hint consent-links">
        Message frequency varies. Reply HELP for help. See the{" "}
        <a href="/privacy" target="_blank" rel="noopener">
          privacy policy
        </a>{" "}
        and{" "}
        <a href="/terms" target="_blank" rel="noopener">
          message terms
        </a>
        .
      </p>

      <Button type="submit" icon={saving ? undefined : "next"} aria-disabled={saving}>
        {saving ? "Saving…" : saveFailed ? "Try saving again" : "Continue to dates"}
      </Button>
      <p className="below-button">You can edit these details until the plans are locked in.</p>
    </form>
  );
}
