import { type FormEvent, useEffect, useRef, useState } from "react";
import type {
  Answer,
  AvailabilityResponse,
  AvailabilitySaveResponse,
  DateOption,
} from "../../shared/api";
import { ApiFailure, api, failureCode } from "../api/client";
import { AnswerBadge } from "../components/Badge";
import { Button } from "../components/Button";
import { AnswerGroup } from "../components/Choice";
import { TextArea } from "../components/fields";
import { Notice } from "../components/Notice";
import { Loading } from "../components/Shell";
import { dateText } from "../lib/dates";

const groupName = (option: DateOption) => `date-${option.id}`;

interface Props {
  onSaved: (response: AvailabilitySaveResponse) => void;
  /** An admin locked in the date while this page was open, or before it loaded. */
  onLocked: () => void;
}

/** The signup step. Later changes go through the combined editor. */
export function AvailabilityForm({ onSaved, onLocked }: Props) {
  const [loaded, setLoaded] = useState<AvailabilityResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [problem, setProblem] = useState<"failed" | "closed" | null>(null);
  const [saving, setSaving] = useState(false);
  const [submits, setSubmits] = useState(0);
  const alert = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on retry.
  useEffect(() => {
    let current = true;
    setLoadFailed(false);
    api
      .availability()
      .then((response) => {
        if (!current) return;
        if (response.locked) onLocked();
        setLoaded(response);
        // Answers the guest has already chosen on this screen win over a reload.
        setAnswers((chosen) => ({ ...response.answers, ...chosen }));
        setNote((typed) => typed || response.note);
      })
      .catch((error: unknown) => {
        if (current && failureCode(error) !== "not_authenticated") setLoadFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (submits > 0) alert.current?.focus();
  }, [submits]);

  if (loadFailed) {
    return (
      <>
        <Notice kind="error" title="We couldn’t load the dates.">
          Check your connection and try again.
        </Notice>
        <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </>
    );
  }
  if (!loaded) return <Loading label="Loading dates…" />;
  if (loaded.locked) {
    return (
      <Notice kind="warning" icon="calendar" title="Dates are closed.">
        Availability answers are paused while we finalize the plans.
      </Notice>
    );
  }

  const open = loaded.options.filter((o) => o.isOpen);
  const missingOptions = open.filter((o) => missing.includes(o.id));

  function choose(option: DateOption, answer: Answer) {
    setAnswers((a) => ({ ...a, [option.id]: answer }));
    setMissing((m) => m.filter((id) => id !== option.id));
  }

  function failed(next: () => void) {
    next();
    setSubmits((n) => n + 1);
    setSaving(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    setNoteError(null);
    const unanswered = open.filter((o) => !answers[o.id]).map((o) => o.id);
    if (unanswered.length > 0) {
      failed(() => setMissing(unanswered));
      return;
    }
    setSaving(true);
    // Closed options keep their saved answer on the server; only open ones are sent.
    const openAnswers: Record<string, Answer> = {};
    for (const option of open) {
      const answer = answers[option.id];
      if (answer) openAnswers[option.id] = answer;
    }
    try {
      onSaved(await api.saveAvailability({ answers: openAnswers, note: note.trim() }));
      return;
    } catch (error) {
      const code = failureCode(error);
      if (code === "not_authenticated") return;
      if (code === "locked") {
        onLocked();
        setLoaded((l) => (l ? { ...l, locked: true } : l));
        setSaving(false);
      } else if (code === "option_closed") {
        // Reload so the option that just closed shows as read-only, keeping the other answers.
        failed(() => setProblem("closed"));
        setAttempt((n) => n + 1);
      } else if (code === "validation_failed" && error instanceof ApiFailure) {
        const fields = error.fields;
        const ids = open.filter((o) => fields[o.id]).map((o) => o.id);
        failed(() => {
          setMissing(ids);
          if (fields.note) setNoteError("Keep your note under 1,000 characters.");
          if (ids.length === 0 && !fields.note) setProblem("failed");
        });
      } else {
        failed(() => setProblem("failed"));
      }
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      {missingOptions.length > 0 && (
        <Notice
          ref={alert}
          kind="error"
          title={
            missingOptions.length === 1
              ? "One answer is missing."
              : `${missingOptions.length} answers are missing.`
          }
        >
          Your other answers are still here.
          <ul>
            {missingOptions.map((o) => (
              <li key={o.id}>
                <a href={`#${groupName(o)}-yes`}>Choose an answer for {dateText(o).title}.</a>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {problem === "failed" && (
        <Notice ref={alert} kind="error" title="Your availability hasn’t saved yet.">
          Your answers are still here. Check your connection and try again.
        </Notice>
      )}
      {problem === "closed" && (
        <Notice
          ref={alert}
          kind="warning"
          icon="calendar"
          title="A date closed while you were answering."
        >
          Your other answers are still here. Check them and save again.
        </Notice>
      )}

      {loaded.options.map((option) => {
        const isMissing = missing.includes(option.id);
        const { title, range } = dateText(option);
        return (
          <section key={option.id} className={`date-card ${isMissing ? "error" : ""}`}>
            <h2>{title}</h2>
            <p className="date-meta">
              {range && <span>{range}</span>}
              {option.note && <span>{option.note}</span>}
            </p>
            {option.isOpen ? (
              <AnswerGroup
                name={groupName(option)}
                legend={`Your availability for ${title}`}
                legendHidden
                value={answers[option.id] ?? null}
                onChange={(answer) => choose(option, answer)}
                error={isMissing ? `Choose Yes, Maybe or No for ${title}.` : null}
              />
            ) : (
              <p className="closed-answer">
                <span className="badge neutral">Closed</span>
                Your answer: <AnswerBadge answer={loaded.answers[option.id] ?? null} />
              </p>
            )}
          </section>
        );
      })}

      <TextArea
        label="Anything else?"
        optional
        name="note"
        value={note}
        onChange={setNote}
        maxLength={1000}
        placeholder="Optional"
        hint="Arrival timing or anything that affects your availability."
        error={noteError}
      />
      <Button type="submit" icon={saving ? undefined : "check"} aria-disabled={saving}>
        {saving ? "Saving…" : "Save availability"}
      </Button>
      <p className="below-button">This is availability, not your final RSVP.</p>
    </form>
  );
}
