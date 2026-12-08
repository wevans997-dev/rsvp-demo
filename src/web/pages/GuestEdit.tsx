import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Answer, HubOption, HubResponse, RegistrationRequest } from "../../shared/api";
import { ANSWERS } from "../../shared/api";
import { GUEST_PAGE } from "../../shared/event";
import { ApiFailure, api, failureCode } from "../api/client";
import { ANSWER_LABEL, AnswerBadge } from "../components/Badge";
import { Button } from "../components/Button";
import { SelectField, TextArea, TextField } from "../components/fields";
import { Notice } from "../components/Notice";
import { PhoneField } from "../components/PhoneField";
import { GlassPage, GlassPanel, Headline, PanelFooter } from "../components/Shell";
import { dateText } from "../lib/dates";
import {
  DETAIL_FIELDS,
  type DetailName,
  type DetailValues,
  detailMessage,
  detailsBody,
  detailValues,
  EMAIL_PATTERN,
  serverDetailErrors,
  validateDetails,
} from "../lib/details";
import { formatPhone } from "../lib/phone";
import { Link, useLocation, useNavigate, useUnsavedChangesWarning } from "../router";
import { useSession } from "../session";

const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
] as const;
const ANSWER_OPTIONS = ANSWERS.map((value) => ({ value, label: ANSWER_LABEL[value] }));
const yesNo = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");

const NOTE_TOO_LONG = "Keep your note under 1,000 characters.";
const LEAVE_MESSAGE = "Leave without saving? Your changes will be lost.";

interface Draft extends DetailValues {
  /** Option id to answer. A missing key means not answered yet. */
  answers: Record<string, Answer>;
  note: string;
}

function draftFrom(saved: HubResponse): Draft {
  const answers: Record<string, Answer> = {};
  for (const option of saved.options) if (option.myAnswer) answers[option.id] = option.myAnswer;
  return { ...detailValues(saved.me), answers, note: saved.note };
}

/** The control each detail lives in, for moving focus to the first problem. */
const DETAIL_IDS: Record<DetailName, string> = {
  firstName: "first-name",
  lastName: "last-name",
  email: "email",
  onSignal: "on-signal",
  signalUsername: "signal-username",
  wantsPlusOne: "plus-one",
  plusOneFirstName: "plus-one-first-name",
  plusOneLastName: "plus-one-last-name",
  plusOneCountry: "plus-one-phone",
  plusOnePhone: "plus-one-phone",
};
const dateId = (optionId: string) => `date-${optionId}`;

type Problem =
  | { kind: "invalid"; count: number }
  /** The reply never arrived, so the save may or may not have happened. */
  | { kind: "unsent" }
  | { kind: "conflict" }
  | { kind: "closed"; options: HubOption[] }
  | null;

const optionNames = (options: HubOption[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(options.map((o) => dateText(o).title));

interface EditorProps {
  saved: HubResponse;
  /** Which part an old link pointed at, if any. */
  section: "details" | "availability" | null;
  onReload: () => void;
}

function Editor({ saved, section, onReload }: EditorProps) {
  const session = useSession();
  const navigate = useNavigate();
  const { me } = saved;
  const initial = useMemo(() => draftFrom(saved), [saved]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem>(null);
  const [saving, setSaving] = useState(false);
  /** Options the server reported closed after this editor opened. */
  const [closedIds, setClosedIds] = useState<string[]>([]);
  const [attempts, setAttempts] = useState(0);
  /** The request whose reply was lost. "Try again" resends it unchanged, operation id included. */
  const unsent = useRef<RegistrationRequest | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const firstInvalid = useRef<string | null>(null);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);
  useUnsavedChangesWarning(dirty, LEAVE_MESSAGE);

  // An old link to one of the separate edit pages starts at the matching part of the form.
  useEffect(() => {
    if (!section) return;
    const heading = document.getElementById(`edit-${section}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }, [section]);

  // After a refused save, go to the first field at fault, or to the message if there is none.
  useEffect(() => {
    if (attempts === 0) return;
    const field = firstInvalid.current ? document.getElementById(firstInvalid.current) : null;
    (field ?? notice.current)?.focus();
  }, [attempts]);

  const isOpen = (option: HubOption) => option.isOpen && !closedIds.includes(option.id);
  const openOptions = saved.options.filter(isOpen);

  function change(patch: Partial<Draft>, cleared: string[]) {
    setDraft((d) => ({ ...d, ...patch }));
    // A changed draft is a new save, not a resend of the lost one.
    unsent.current = null;
    if (problem?.kind === "unsent") setProblem(null);
    setErrors((e) => {
      if (!cleared.some((key) => e[key])) return e;
      const next = { ...e };
      for (const key of cleared) delete next[key];
      return next;
    });
  }
  const set = <K extends DetailName>(name: K, value: DetailValues[K]) =>
    change({ [name]: value }, [name]);

  function refuse(found: Record<string, string>, next: Problem) {
    const order = [
      ...DETAIL_FIELDS.map((f) => [f.name, DETAIL_IDS[f.name]] as const),
      ...saved.options.map((o) => [o.id, dateId(o.id)] as const),
      ["note", "note"] as const,
    ];
    firstInvalid.current = order.find(([key]) => found[key])?.[1] ?? null;
    setErrors(found);
    setProblem(next);
    setAttempts((n) => n + 1);
    setSaving(false);
  }

  function validate(): Record<string, string> {
    const found: Record<string, string> = { ...validateDetails(draft) };
    for (const option of openOptions) {
      if (!draft.answers[option.id]) {
        found[option.id] = `Choose Yes, Maybe or No for ${dateText(option).title}.`;
      }
    }
    if (draft.note.trim().length > 1000) found.note = NOTE_TOO_LONG;
    return found;
  }

  function buildRequest(): RegistrationRequest {
    // Closed options keep their saved answer on the server; only open ones are sent.
    const answers: Record<string, Answer> = {};
    for (const option of openOptions) {
      const answer = draft.answers[option.id];
      if (answer) answers[option.id] = answer;
    }
    return {
      operationId: crypto.randomUUID(),
      expectedRevision: me.revision,
      details: detailsBody(draft),
      answers,
      note: draft.note.trim(),
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || problem?.kind === "conflict") return;
    const found = validate();
    const count = Object.keys(found).length;
    if (count > 0) {
      refuse(found, { kind: "invalid", count });
      return;
    }
    const request = unsent.current ?? buildRequest();
    unsent.current = null;
    setErrors({});
    setProblem(null);
    setSaving(true);
    try {
      const result = await api.saveRegistration(request);
      session.progressed("guest", result.me);
      navigate("/guest", { flash: "saved", force: true });
    } catch (error) {
      const code = failureCode(error);
      // The session layer has already moved a signed-out guest to sign in again.
      if (code === "not_authenticated" || code === "gate_required") return;
      if (code === "locked") {
        session.lockedChanged(true);
        navigate("/guest", { flash: "locked", replace: true, force: true });
      } else if (code === "conflict") {
        refuse({}, { kind: "conflict" });
      } else if (code === "option_closed" && error instanceof ApiFailure) {
        const ids = error.optionIds;
        const closed = saved.options.filter((o) => ids.includes(o.id));
        setClosedIds((current) => [...new Set([...current, ...ids])]);
        // The closed answers go back to what is saved; everything else in the draft stays.
        setDraft((d) => {
          const answers = { ...d.answers };
          for (const option of closed) {
            if (option.myAnswer) answers[option.id] = option.myAnswer;
            else delete answers[option.id];
          }
          return { ...d, answers };
        });
        refuse({}, { kind: "closed", options: closed });
      } else if (code === "validation_failed" && error instanceof ApiFailure) {
        const fields = error.fields;
        const fromServer: Record<string, string> = { ...serverDetailErrors(fields) };
        for (const option of saved.options) {
          if (fields[option.id]) {
            fromServer[option.id] = `Choose Yes, Maybe or No for ${dateText(option).title}.`;
          }
        }
        if (fields.note) fromServer.note = NOTE_TOO_LONG;
        const named = Object.keys(fromServer).length;
        if (named > 0) refuse(fromServer, { kind: "invalid", count: named });
        else refuse({}, { kind: "unsent" });
      } else {
        unsent.current = request;
        refuse({}, { kind: "unsent" });
      }
    }
  }

  const conflict = problem?.kind === "conflict";
  const hadPlusOne = Boolean(me.wantsPlusOne);
  const plusOneDrafted = Boolean(
    draft.plusOneFirstName || draft.plusOneLastName || draft.plusOnePhone,
  );

  return (
    <form onSubmit={submit} noValidate aria-busy={saving}>
      {problem?.kind === "invalid" && (
        <Notice
          ref={notice}
          kind="error"
          title={
            problem.count === 1 ? "One answer needs attention." : "A few details need attention."
          }
        >
          Nothing has been saved yet. Your other answers are still here.
        </Notice>
      )}
      {problem?.kind === "unsent" && (
        <Notice ref={notice} kind="error" title="Your changes have not saved.">
          Your draft is still here. Check your connection and try again.
        </Notice>
      )}
      {conflict && (
        <Notice ref={notice} kind="warning" title="Your saved information has changed.">
          It was updated somewhere else, perhaps in another tab, so nothing was saved from here.
          Your draft is still on this page. Load the saved information to continue; that replaces
          the draft.
        </Notice>
      )}
      {problem?.kind === "closed" && (
        <Notice
          ref={notice}
          kind="warning"
          icon="calendar"
          title={`${optionNames(problem.options)} ${problem.options.length === 1 ? "is" : "are"} closed.`}
        >
          {problem.options.length === 1
            ? "Its saved answer is kept"
            : "Their saved answers are kept"}
          , and nothing has been saved yet. The rest of your draft is still here: check it and save
          again.
        </Notice>
      )}

      {/* Named for screen readers and for old links that open the form at this part. */}
      <h2 id="edit-details" tabIndex={-1} className="sr-only">
        Your details
      </h2>
      <div className="edit-fields">
        <TextField
          id="first-name"
          label="First name"
          value={draft.firstName}
          onChange={(v) => set("firstName", v)}
          autoComplete="given-name"
          maxLength={80}
          required
          error={errors.firstName}
        />
        <TextField
          id="last-name"
          label="Last name"
          value={draft.lastName}
          onChange={(v) => set("lastName", v)}
          autoComplete="family-name"
          maxLength={80}
          required
          error={errors.lastName}
        />
        <div className="wide">
          <TextField
            id="email"
            label="Email"
            type="email"
            inputMode="email"
            value={draft.email}
            onChange={(v) => set("email", v)}
            onBlur={() => {
              // Flag a mistyped address as soon as they leave the field, not at save.
              const email = draft.email.trim();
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
        </div>
        <TextField
          label="Verified mobile"
          value={formatPhone(me.phone)}
          onChange={() => {}}
          readOnly
          hint="Your sign-in number. It can’t be changed here."
        />
        <SelectField
          id="on-signal"
          label="On Signal?"
          value={yesNo(draft.onSignal)}
          options={YES_NO}
          onChange={(v) => set("onSignal", v === "yes")}
          error={errors.onSignal}
          hint={
            draft.onSignal === false && me.signalUsername
              ? "Saving No removes your saved Signal username."
              : undefined
          }
        />
        {draft.onSignal && (
          <div className="wide">
            <TextField
              id="signal-username"
              label="Signal username (optional)"
              value={draft.signalUsername}
              onChange={(v) => set("signalUsername", v)}
              autoCapitalize="none"
              autoComplete="off"
              maxLength={64}
              placeholder="Use my mobile"
              error={errors.signalUsername}
            />
          </div>
        )}
        <SelectField
          id="plus-one"
          className="wide"
          label="Request a plus-one?"
          value={yesNo(draft.wantsPlusOne)}
          options={YES_NO}
          onChange={(v) => set("wantsPlusOne", v === "yes")}
          error={errors.wantsPlusOne}
          hint={
            draft.wantsPlusOne === false && (hadPlusOne || plusOneDrafted)
              ? hadPlusOne
                ? "Saving No removes your request. Their details are kept here until you save or cancel."
                : "Their details are kept here until you save or cancel."
              : undefined
          }
        />
        {draft.wantsPlusOne && (
          <>
            <TextField
              id="plus-one-first-name"
              label="Plus-one first name"
              value={draft.plusOneFirstName}
              onChange={(v) => set("plusOneFirstName", v)}
              autoComplete="off"
              maxLength={80}
              error={errors.plusOneFirstName}
            />
            <TextField
              id="plus-one-last-name"
              label="Plus-one last name"
              value={draft.plusOneLastName}
              onChange={(v) => set("plusOneLastName", v)}
              autoComplete="off"
              maxLength={80}
              error={errors.plusOneLastName}
            />
            <div className="wide">
              <PhoneField
                id="plus-one-phone"
                label="Plus-one mobile"
                countryLabel="Plus-one’s country"
                country={draft.plusOneCountry}
                onCountryChange={(c) => set("plusOneCountry", c)}
                value={draft.plusOnePhone}
                onChange={(v) => set("plusOnePhone", v)}
                autoComplete="off"
                hint="So we can recognise them if they sign up. We won’t text them."
                error={errors.plusOnePhone}
              />
            </div>
            <p className="glass-hint wide">
              {GUEST_PAGE.plusOneHelper} A request, not a confirmed place.
            </p>
          </>
        )}
      </div>

      <div className="glass-block">
        <h2 id="edit-availability" tabIndex={-1}>
          Your availability
        </h2>
      </div>
      <div className="edit-fields">
        {saved.options.map((option) => {
          const { title, range } = dateText(option);
          if (!isOpen(option)) {
            return (
              <div key={option.id} className="field closed-date">
                <span className="field-label">{title}</span>
                <p className="closed-answer">
                  <span className="badge neutral">Closed</span>
                  Your answer: <AnswerBadge answer={option.myAnswer} />
                </p>
              </div>
            );
          }
          return (
            <SelectField
              key={option.id}
              id={dateId(option.id)}
              label={title}
              value={draft.answers[option.id] ?? ""}
              options={ANSWER_OPTIONS}
              onChange={(answer) =>
                change({ answers: { ...draft.answers, [option.id]: answer } }, [option.id])
              }
              hint={[range, option.note].filter(Boolean).join(" · ") || undefined}
              error={errors[option.id]}
            />
          );
        })}
        <div className="wide">
          <TextArea
            id="note"
            label="Anything else?"
            optional
            name="note"
            value={draft.note}
            onChange={(v) => change({ note: v }, ["note"])}
            maxLength={1000}
            hint="Arrival timing or anything that affects your availability."
            error={errors.note}
          />
        </div>
      </div>

      <p className="glass-muted consent-line">
        Event text and email consent recorded. Reply STOP to opt out of event texts.
      </p>
      <div className="form-actions">
        <Link className="text-action" to="/guest">
          Cancel
        </Link>
        {conflict ? (
          <Button block={false} onClick={onReload}>
            Load saved information
          </Button>
        ) : (
          <Button block={false} type="submit" aria-disabled={saving}>
            {saving ? "Saving…" : problem?.kind === "unsent" ? "Try again" : "Save changes"}
          </Button>
        )}
      </div>
    </form>
  );
}

const SECTIONS: Record<string, "details" | "availability"> = {
  "section-details": "details",
  "section-availability": "availability",
};

/** One form and one save for a signed-up guest's details and availability. */
export function GuestEditPage() {
  const { lockedChanged } = useSession();
  const { flash } = useLocation();
  const [saved, setSaved] = useState<HubResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [load, setLoad] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `load` re-runs the request.
  useEffect(() => {
    let current = true;
    setFailed(false);
    setSaved(null);
    api
      .hub()
      .then((response) => {
        if (!current) return;
        // A locked event has no editor: the route guard returns the guest to their page.
        lockedChanged(response.locked);
        setSaved(response);
      })
      .catch((error: unknown) => {
        if (current && failureCode(error) !== "not_authenticated") setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [load]);

  return (
    <GlassPage>
      <GlassPanel className="guest-panel edit-panel">
        <p className="glass-kicker">{GUEST_PAGE.eyebrow}</p>
        <h1>
          <Headline lead={GUEST_PAGE.editHeading[0]} accent={GUEST_PAGE.editHeading[1]} />
        </h1>
        {failed && (
          <>
            <Notice kind="error" title="We couldn’t load your information.">
              Your saved answers have not changed. Check your connection and try again.
            </Notice>
            <Button onClick={() => setLoad((n) => n + 1)}>Try again</Button>
          </>
        )}
        {!saved && !failed && (
          <p className="loading" role="status">
            Getting your saved details and availability…
          </p>
        )}
        {saved && !saved.locked && (
          // Keyed by load so that reloading the saved values starts a clean draft.
          <Editor
            key={load}
            saved={saved}
            section={(flash && SECTIONS[flash]) || null}
            onReload={() => setLoad((n) => n + 1)}
          />
        )}
        <PanelFooter />
      </GlassPanel>
    </GlassPage>
  );
}
