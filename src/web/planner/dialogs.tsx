import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import {
  countPeople,
  type MoveRequest,
  PLANNER_COLUMNS,
  type PlannerBoard,
  type PlannerColumn,
  type PlannerEvent,
  type PlannerPerson,
} from "../../shared/planner-api";
import { formatDateTime, TIME_ZONE } from "../admin/data";
import { failureCode } from "../api/client";
import { type Outcome, plannerApi } from "../api/planner";
import { Dialog, failureText } from "../components/Dialog";
import { TextArea, TextField } from "../components/fields";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { PhoneField } from "../components/PhoneField";
import { type CountryCode, DEFAULT_COUNTRY, toE164 } from "../lib/phone";
import {
  blockName,
  COLUMN_LABEL,
  destination,
  findBlock,
  findPerson,
  type Located,
  parseTags,
  people,
  personName,
  whereIs,
} from "./model";
import { type Planner, problemText, useOperation } from "./usePlanner";

export const NOTE_MAX = 2000;
export const REASON_MAX = 200;
export const TAG_MAX = 24;
export const TAGS_MAX = 8;
export const CAP_MAX = 200;

/** A move without its operation id, which is added when it is sent. */
export type MoveIntent = Omit<MoveRequest, "operationId">;

/** "That number is already on Riley’s card (Invited, position 2)." */
export function duplicateText(board: PlannerBoard, personIds: string[]): string {
  const at = personIds.map((id) => findPerson(board, id)).find((found) => found !== null);
  return at
    ? `That number is already on ${personName(at.person)}’s card (${whereIs(at)}). Nothing was saved.`
    : "Another card already has that number. Nothing was saved.";
}

export function tagProblem(tags: string[]): string | null {
  if (tags.length > TAGS_MAX) return `Use at most ${TAGS_MAX} tags.`;
  if (tags.some((tag) => tag.length > TAG_MAX)) {
    return `Keep each tag to ${TAG_MAX} characters or fewer.`;
  }
  return null;
}

/** One change at a time for a dialog, with the saving state shown on the affected blocks. */
export function useChange(planner: Planner) {
  const attempt = useOperation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(
    blockIds: string[],
    payload: object,
    send: (operationId: string) => Promise<Outcome>,
  ): Promise<Outcome | null> {
    if (busy) return null;
    setBusy(true);
    setError(null);
    const outcome = await attempt(payload, (id) => planner.run(blockIds, () => send(id)));
    setBusy(false);
    return outcome;
  }
  return { busy, error, setError, submit };
}

interface ActionsProps {
  busy: boolean;
  cancelLabel?: string;
  submitLabel: string;
  danger?: boolean;
  disabled?: boolean;
  onCancel: () => void;
}

export function Actions({
  busy,
  cancelLabel = "Cancel",
  submitLabel,
  danger,
  disabled,
  onCancel,
}: ActionsProps) {
  return (
    <div className="button-row">
      <button type="button" className="btn secondary" onClick={onCancel} disabled={busy}>
        {cancelLabel}
      </button>
      <button type="submit" className={`btn ${danger ? "danger" : ""}`} disabled={busy || disabled}>
        {busy ? "Saving…" : submitLabel}
      </button>
    </div>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <Notice kind="error" compact title="That wasn’t saved.">
      {children}
    </Notice>
  );
}

interface TagsFieldProps {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  error?: string | null;
}

/** Free text, comma separated, with the tags already in use one tap away. */
export function TagsField({ value, onChange, suggestions, error }: TagsFieldProps) {
  const current = parseTags(value).map((tag) => tag.toLowerCase());
  const unused = suggestions.filter((tag) => !current.includes(tag.toLowerCase())).slice(0, 10);
  return (
    <div className="pl-tags-field">
      <TextField
        label="Tags"
        optional
        hint="Separate tags with commas."
        error={error}
        value={value}
        onChange={onChange}
        autoComplete="off"
      />
      {unused.length > 0 && (
        <ul className="pl-suggestions" aria-label="Tags already in use">
          {unused.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                aria-label={`Add tag ${tag}`}
                onClick={() => onChange([...parseTags(value), tag].join(", "))}
              >
                <Icon name="plus" size={12} /> {tag}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface BaseProps {
  planner: Planner;
  board: PlannerBoard;
  onClose: () => void;
  /** Called with a short sentence once the server has saved the change. */
  onDone: (message: string) => void;
}

export function AddPersonDialog({ planner, board, onClose, onDone }: BaseProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const [name, setName] = useState("");
  const [country, setCountry] = useState<CountryCode>(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [tags, setTags] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ name?: string; phone?: string; tags?: string }>({});

  async function save(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    const e164 = phone.trim() ? toE164(phone, country) : null;
    const tagList = parseTags(tags);
    const problems = {
      name: cleanName ? undefined : "Enter a name to start the card.",
      phone: phone.trim() && !e164 ? "Enter a valid mobile number, or leave it blank." : undefined,
      tags: tagProblem(tagList) ?? undefined,
    };
    setErrors(problems);
    if (problems.name || problems.phone || problems.tags) return;
    const body = { name: cleanName, phone: e164, tags: tagList, note: note.trim() };
    const outcome = await submit([], body, (operationId) =>
      plannerApi.addPerson({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onDone(`${cleanName} added to the end of Proposed.`);
    else if (outcome.kind === "duplicate_phone") {
      setErrors({ phone: duplicateText(outcome.board, outcome.personIds) });
    } else if (outcome.kind === "invalid" && outcome.fields.phone) {
      setErrors({ phone: "Enter a valid mobile number, or leave it blank." });
    } else setError(problemText(outcome));
  }

  return (
    <Dialog
      variant="drawer"
      eyebrow="Private planning"
      title="Add a person"
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save} noValidate>
        <p>Start with a name. They need a phone number before they can leave Proposed.</p>
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          error={errors.name}
          placeholder="First and last name"
          autoComplete="off"
          maxLength={120}
          aria-required="true"
          data-autofocus
        />
        <PhoneField
          id="planner-add-phone"
          label="Phone number"
          optional
          country={country}
          onCountryChange={setCountry}
          value={phone}
          onChange={setPhone}
          error={errors.phone}
          autoComplete="off"
        />
        <TagsField value={tags} onChange={setTags} suggestions={board.tags} error={errors.tags} />
        <TextArea
          label="Private note"
          optional
          value={note}
          onChange={setNote}
          maxLength={NOTE_MAX}
        />
        <p className="pl-note">Added to the end of Proposed. No invitation is sent.</p>
        {error && <Problem>{error}</Problem>}
        <Actions busy={busy} submitLabel="Add to Proposed" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

/** Members who need a number before the block can leave Proposed. */
export function missingPhones(at: Located, toColumn: PlannerColumn): PlannerPerson[] {
  if (at.column !== "proposed" || toColumn === "proposed") return [];
  return at.block.members.filter((m) => !m.phone);
}

interface MoveProps {
  planner: Planner;
  board: PlannerBoard;
  at: Located;
  onClose: () => void;
  onMoved: (intent: MoveIntent, board: PlannerBoard) => void;
  onNeedPhones: (intent: MoveIntent, personIds: string[]) => void;
}

/** The non-drag way to move: pick a column and a position, both named in full. */
export function MoveDialog({ planner, board, at, onClose, onMoved, onNeedPhones }: MoveProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const columnId = useId();
  const positionId = useId();
  const [column, setColumn] = useState<PlannerColumn>(at.column);
  // The block to sit above, or "" for the end. Kept by id so a refresh cannot shift it.
  const [before, setBefore] = useState("");
  const group = at.block.members.length > 1;
  const name = blockName(at.block);
  const others = destination(board, at.block.id, column);
  const beforeBlockId = others.some((b) => b.id === before) ? before : null;
  const confirming = column === "confirmed" && at.column !== "confirmed";
  const unchanged =
    column === at.column && (board.columns[column][at.index + 1]?.id ?? null) === beforeBlockId;

  async function save(event: FormEvent) {
    event.preventDefault();
    const intent: MoveIntent = {
      blockId: at.block.id,
      blockVersion: at.block.version,
      toColumn: column,
      beforeBlockId,
    };
    const missing = missingPhones(at, column);
    if (missing.length > 0) {
      onNeedPhones(
        intent,
        missing.map((m) => m.id),
      );
      return;
    }
    const outcome = await submit([at.block.id], intent, (operationId) =>
      plannerApi.move({ operationId, ...intent }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onMoved(intent, outcome.board);
    else if (outcome.kind === "phone_required") onNeedPhones(intent, outcome.personIds);
    else setError(problemText(outcome));
  }

  return (
    <Dialog
      variant="drawer"
      eyebrow={group ? "Locked group · moves together" : "Change position"}
      title={group ? `${name} (${people(at.block.members.length)})` : name}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save}>
        <p className="pl-current">
          <b>{at.index + 1}</b> Current position in {COLUMN_LABEL[at.column]}
        </p>
        <div className="field">
          <label className="field-label" htmlFor={columnId}>
            Move to column
          </label>
          <select
            id={columnId}
            className="pl-select"
            value={column}
            data-autofocus
            onChange={(e) => {
              const next = PLANNER_COLUMNS.find((c) => c === e.target.value);
              if (next) setColumn(next);
              setBefore("");
            }}
          >
            {PLANNER_COLUMNS.map((c) => (
              <option key={c} value={c}>
                {COLUMN_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor={positionId}>
            Position
          </label>
          <select
            id={positionId}
            className="pl-select"
            value={beforeBlockId ?? ""}
            onChange={(e) => setBefore(e.target.value)}
          >
            <option value="">{others.length + 1} · End of column</option>
            {others.map((b, i) => (
              <option key={b.id} value={b.id}>
                {i + 1} · {i === 0 ? "Top of column, above" : "Above"} {blockName(b)}
              </option>
            ))}
          </select>
        </div>
        {confirming && (
          <p className="pl-note">
            This confirms {name} by hand and records you as the person who did it. Confirmed has{" "}
            {countPeople(board.columns.confirmed)} of {board.cap} people now.
          </p>
        )}
        <p className="pl-note">
          {group && "Everyone in this group moves together. "}This only changes your plan. No
          message is sent.
        </p>
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          disabled={unchanged}
          submitLabel={
            confirming
              ? group
                ? "Confirm group"
                : "Confirm person"
              : group
                ? "Move group"
                : "Move person"
          }
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}

interface PhonesProps {
  planner: Planner;
  board: PlannerBoard;
  intent: MoveIntent;
  personIds: string[];
  onClose: () => void;
  onMoved: (intent: MoveIntent, board: PlannerBoard) => void;
}

/** Collects every missing number, then sends them with the move so it saves as one change. */
export function PhonesDialog({ planner, board, intent, personIds, onClose, onMoved }: PhonesProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const [values, setValues] = useState<Record<string, { country: CountryCode; text: string }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const at = findBlock(board, intent.blockId);
  const missing = (at?.block.members ?? []).filter((m) => personIds.includes(m.id));
  const target = COLUMN_LABEL[intent.toColumn];
  const value = (id: string) => values[id] ?? { country: DEFAULT_COUNTRY, text: "" };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!at) return;
    const phones: Record<string, string> = {};
    const problems: Record<string, string> = {};
    for (const member of missing) {
      const entry = value(member.id);
      const e164 = toE164(entry.text, entry.country);
      if (!e164) problems[member.id] = "Enter a valid mobile number.";
      else if (Object.values(phones).includes(e164)) {
        problems[member.id] = "Each person needs their own number.";
      } else phones[member.id] = e164;
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    // The version is read now, so a retry after a conflict is based on what is saved.
    const next: MoveIntent = { ...intent, blockVersion: at.block.version, phones };
    const outcome = await submit([at.block.id], next, (operationId) =>
      plannerApi.move({ operationId, ...next }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onMoved(next, outcome.board);
    else if (outcome.kind === "duplicate_phone") {
      setError(duplicateText(outcome.board, outcome.personIds));
    } else if (outcome.kind === "invalid" || outcome.kind === "phone_required") {
      setError("One of those numbers wasn’t accepted. Check them and try again.");
    } else setError(problemText(outcome));
  }

  return (
    <Dialog
      variant="drawer"
      eyebrow={missing.length > 1 ? "A few details needed" : "One detail needed"}
      title="Add a phone first"
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save} noValidate>
        <Notice kind="warning" compact announce="none">
          {missing.length > 1
            ? `Everyone in this group needs a phone number before moving to ${target}.`
            : `A phone number is needed before moving to ${target}.`}
        </Notice>
        <p>It lets us match each person to their sign-up later. No invitation is sent.</p>
        {missing.map((member) => (
          <PhoneField
            key={member.id}
            id={`planner-phone-${member.id}`}
            label={`Phone number for ${personName(member)}`}
            country={value(member.id).country}
            onCountryChange={(country) =>
              setValues((v) => ({ ...v, [member.id]: { ...value(member.id), country } }))
            }
            value={value(member.id).text}
            onChange={(text) =>
              setValues((v) => ({ ...v, [member.id]: { ...value(member.id), text } }))
            }
            error={errors[member.id]}
            autoComplete="off"
          />
        ))}
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          cancelLabel="Keep in Proposed"
          submitLabel={intent.toColumn === "confirmed" ? "Save & confirm" : "Save & move"}
          disabled={!at || missing.length === 0}
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}

export interface PersonActionProps extends BaseProps {
  at: Located & { person: PlannerPerson };
}

export function LockDialog({ planner, board, at, onClose, onDone }: PersonActionProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const selectId = useId();
  const choices = destination(board, at.block.id, at.column);
  const [otherId, setOtherId] = useState(choices[0]?.id ?? "");
  const other = choices.find((b) => b.id === otherId) ?? choices[0];
  const name = blockName(at.block);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!other) return;
    const body = {
      blockId: at.block.id,
      blockVersion: at.block.version,
      otherBlockId: other.id,
      otherBlockVersion: other.version,
    };
    const outcome = await submit([at.block.id, other.id], body, (operationId) =>
      plannerApi.lock({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") {
      onDone(`${name} and ${blockName(other)} are locked together as one position.`);
    } else setError(problemText(outcome));
  }

  return (
    <Dialog eyebrow="Move together" title="Lock a group" onClose={onClose} busy={busy}>
      <form onSubmit={save}>
        <p>
          {name} will share one position with the people you choose. Their individual details stay
          separate.
        </p>
        {other ? (
          <div className="field">
            <label className="field-label" htmlFor={selectId}>
              Lock with someone in {COLUMN_LABEL[at.column]}
            </label>
            <select
              id={selectId}
              className="pl-select"
              value={other.id}
              data-autofocus
              onChange={(e) => setOtherId(e.target.value)}
            >
              {choices.map((b) => (
                <option key={b.id} value={b.id}>
                  {blockName(b)}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <Notice compact announce="none">
            Nobody else is in {COLUMN_LABEL[at.column]}. Move the other person into this column
            first.
          </Notice>
        )}
        <p className="pl-note">
          The group takes position {at.index + 1}, where {name} is now. Nobody changes column, and
          you can unlock someone later.
        </p>
        {error && <Problem>{error}</Problem>}
        <Actions busy={busy} submitLabel="Lock group" disabled={!other} onCancel={onClose} />
      </form>
    </Dialog>
  );
}

export function UnlockDialog({ planner, at, onClose, onDone }: PersonActionProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const name = personName(at.person);

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = { personId: at.person.id, blockVersion: at.block.version };
    const outcome = await submit([at.block.id], body, (operationId) =>
      plannerApi.unlock({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onDone(`${name} now moves on their own.`);
    else setError(problemText(outcome));
  }

  return (
    <Dialog eyebrow="Locked group" title={`Unlock ${name}?`} onClose={onClose} busy={busy}>
      <form onSubmit={save}>
        <p>
          {name} leaves the group and lands directly below it in {COLUMN_LABEL[at.column]}. Their
          answers, notes and confirmation don’t change.
        </p>
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          cancelLabel="Keep group"
          submitLabel="Unlock person"
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}

export function DeclineDialog({ planner, at, onClose, onDone }: PersonActionProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const [reason, setReason] = useState("");
  const name = personName(at.person);

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = {
      personId: at.person.id,
      version: at.person.version,
      reason: reason.trim() || undefined,
    };
    const outcome = await submit([at.block.id], body, (operationId) =>
      plannerApi.decline({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onDone(`Decline recorded. ${name} is back in Proposed.`);
    else setError(problemText(outcome));
  }

  return (
    <Dialog eyebrow="Update the plan" title="Record a decline" onClose={onClose} busy={busy}>
      <form onSubmit={save}>
        <p>
          {name} moves to the end of Proposed with a dated Declined marker.
          {at.block.members.length > 1 && " They are released from their locked group first."}
          {at.column === "confirmed" && " Their confirmation is removed."}
        </p>
        <TextArea
          label="Reason"
          optional
          value={reason}
          onChange={setReason}
          maxLength={REASON_MAX}
          data-autofocus
        />
        <p className="pl-note">This only changes your plan. No message is sent.</p>
        {error && <Problem>{error}</Problem>}
        <Actions busy={busy} submitLabel="Record decline" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

export function RemoveCardDialog({ planner, at, onClose, onDone }: PersonActionProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const name = personName(at.person);

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = { personId: at.person.id, version: at.person.version };
    const outcome = await submit([at.block.id], body, (operationId) =>
      plannerApi.removePerson(body.personId, body.version, operationId),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onDone(`${name}’s card was removed.`);
    else setError(problemText(outcome));
  }

  return (
    <Dialog title={`Remove ${name}’s card?`} onClose={onClose} busy={busy}>
      <form onSubmit={save}>
        <p>
          The card, its note and its tags are deleted from the plan. Use this for a card added by
          mistake; to keep a record that someone said no, record a decline instead.
        </p>
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          cancelLabel="Keep card"
          submitLabel="Remove card"
          danger
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}

export function CapDialog({ planner, board, onClose, onDone }: BaseProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const [text, setText] = useState(String(board.cap));
  const [invalid, setInvalid] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const cap = Number(text.trim());
    if (!/^\d+$/.test(text.trim()) || cap < 1 || cap > CAP_MAX) {
      setInvalid(`Choose a whole number from 1 to ${CAP_MAX}.`);
      return;
    }
    setInvalid(null);
    const outcome = await submit([], { cap }, (operationId) =>
      plannerApi.setCap({ operationId, cap }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") onDone(`Capacity guide updated to ${people(cap)}.`);
    else setError(problemText(outcome));
  }

  return (
    <Dialog
      variant="drawer"
      eyebrow="Confirmed column"
      title="Set the capacity guide"
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save} noValidate>
        <p>
          The line counts people, including every member of a group. You can still move people below
          it.
        </p>
        <TextField
          label="People"
          value={text}
          onChange={setText}
          error={invalid}
          inputMode="numeric"
          autoComplete="off"
          aria-required="true"
          data-autofocus
        />
        <p className="pl-note">
          {people(countPeople(board.columns.confirmed))} confirmed right now. Changing this number
          only moves the red line.
        </p>
        {error && <Problem>{error}</Problem>}
        <Actions busy={busy} submitLabel="Update guide" onCancel={onClose} />
      </form>
    </Dialog>
  );
}

type HistoryState =
  | { status: "loading" }
  | { status: "failed"; text: string }
  | { status: "ready"; events: PlannerEvent[] };

export function HistoryDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<HistoryState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load.
  useEffect(() => {
    let current = true;
    setState({ status: "loading" });
    plannerApi
      .history()
      .then((response) => current && setState({ status: "ready", events: response.events }))
      .catch(
        (error: unknown) =>
          current && setState({ status: "failed", text: failureText(failureCode(error)) }),
      );
    return () => {
      current = false;
    };
  }, [attempt]);

  return (
    <Dialog variant="drawer" eyebrow="Private planning" title="Move history" onClose={onClose}>
      <p className="pl-lead">Who changed the plan, and when. Newest first.</p>
      {state.status === "loading" && <p className="pl-lead">Loading…</p>}
      {state.status === "failed" && (
        <>
          <Notice kind="error" compact title="We couldn’t load the history.">
            {state.text}
          </Notice>
          <button
            type="button"
            className="btn secondary small"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </>
      )}
      {state.status === "ready" &&
        (state.events.length === 0 ? (
          <p className="pl-empty">Nothing has been moved yet.</p>
        ) : (
          <>
            <ol className="pl-history">
              {state.events.map((event) => (
                <li key={event.id}>
                  {event.summary}
                  {event.confirmation && <span className="pl-badge review">Confirmed by hand</span>}
                  <small>
                    {event.actorName ?? "A removed account"} · {formatDateTime(event.at)}
                  </small>
                </li>
              ))}
            </ol>
            <p className="small muted">Times shown in {TIME_ZONE}.</p>
          </>
        ))}
    </Dialog>
  );
}
