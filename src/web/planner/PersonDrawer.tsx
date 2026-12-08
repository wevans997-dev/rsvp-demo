import { type FormEvent, useEffect, useState } from "react";
import type { EditPersonRequest, PlannerBoard, PlannerPerson } from "../../shared/planner-api";
import { formatDateTime } from "../admin/data";
import { plannerApi } from "../api/planner";
import { Dialog } from "../components/Dialog";
import { TextArea, TextField } from "../components/fields";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { PhoneField } from "../components/PhoneField";
import { type CountryCode, DEFAULT_COUNTRY, formatPhone, splitE164, toE164 } from "../lib/phone";
import { AvailabilityStrip } from "./cards";
import { duplicateText, NOTE_MAX, TagsField, tagProblem } from "./dialogs";
import {
  awaitsOwnReplies,
  COLUMN_LABEL,
  findPerson,
  type Located,
  parseTags,
  personName,
  sameTags,
} from "./model";
import { phoneText } from "./plusOnes";
import { type Planner, problemText, useOperation } from "./usePlanner";

export type PersonAction =
  | "lock"
  | "unlock"
  | "decline"
  | "remove"
  | "history"
  /** Review this person's pending +1 request. */
  | "approve"
  /** Settle this plus-one card after its host changed or withdrew the request. */
  | "update"
  | "keep"
  | "detach";

interface Props {
  planner: Planner;
  board: PlannerBoard;
  at: Located & { person: PlannerPerson };
  /** Goes up when a change made from this drawer was saved, so its base version follows. */
  ownChanges: number;
  onClose: () => void;
  onSaved: (message: string) => void;
  onAction: (action: PersonAction, personId: string) => void;
}

interface Draft {
  name: string;
  country: CountryCode;
  phone: string;
  note: string;
  tags: string;
}

function draftOf(person: PlannerPerson): Draft {
  const split = person.phone ? splitE164(person.phone) : null;
  return {
    name: person.name,
    country: split?.country ?? DEFAULT_COUNTRY,
    phone: split?.national ?? "",
    note: person.note,
    tags: person.tags.join(", "),
  };
}

/** The fields this drawer edits, as the server last sent them. */
function sameSaved(a: PlannerPerson, b: PlannerPerson): boolean {
  return a.name === b.name && a.phone === b.phone && a.note === b.note && sameTags(a.tags, b.tags);
}

/** What someone else saved, for the fields that differ from what this drawer started with. */
function newerValues(base: PlannerPerson, saved: PlannerPerson): [string, string][] {
  const rows: [string, string][] = [];
  if (saved.name !== base.name) rows.push(["Name", saved.name || "None"]);
  if (saved.phone !== base.phone) {
    rows.push(["Phone number", saved.phone ? formatPhone(saved.phone) : "None"]);
  }
  if (saved.note !== base.note) rows.push(["Private note", saved.note || "Empty"]);
  if (!sameTags(saved.tags, base.tags)) rows.push(["Tags", saved.tags.join(", ") || "None"]);
  return rows;
}

/**
 * One person's private planning details. What is typed here is never replaced by a
 * refresh: the form starts from the card as it was when opened and is only rebased
 * after a save, a refused save, or the user's own choice.
 */
export function PersonDrawer({
  planner,
  board,
  at,
  ownChanges,
  onClose,
  onSaved,
  onAction,
}: Props) {
  const live = at.person;
  const attempt = useOperation();
  const [base, setBase] = useState(live);
  const [draft, setDraft] = useState(() => draftOf(live));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; phone?: string; tags?: string }>({});
  const [newer, setNewer] = useState<[string, string][] | null>(null);
  const identityEditable = !live.signedUp && !live.nameLocked;
  const phoneEditable = !live.signedUp;
  const group = at.block.members.length > 1;
  const name = personName(live);
  const link = live.plusOneOf;
  const outOfDate = link && link.status !== "current" ? link : null;
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));

  // A lock, unlock or decline made from here bumps the card's version without touching
  // these fields. Follow it, or the next save would be refused as a conflict with ourselves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when one of our own changes lands.
  useEffect(() => {
    if (ownChanges > 0 && sameSaved(base, live)) setBase(live);
  }, [ownChanges]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const cleanName = draft.name.trim();
    const e164 = draft.phone.trim() ? toE164(draft.phone, draft.country) : null;
    const tags = parseTags(draft.tags);
    const problems = {
      name: identityEditable && !cleanName ? "A card needs a name." : undefined,
      phone:
        phoneEditable && draft.phone.trim() && !e164
          ? "Enter a valid mobile number, or leave it blank."
          : undefined,
      tags: tagProblem(tags) ?? undefined,
    };
    setErrors(problems);
    if (problems.name || problems.phone || problems.tags) return;

    // Only what was changed is sent, so two people can edit different fields of one card.
    const changes: Omit<EditPersonRequest, "operationId" | "version"> = {};
    if (identityEditable && cleanName !== base.name) changes.name = cleanName;
    if (phoneEditable && e164 !== base.phone) changes.phone = e164;
    if (draft.note.trim() !== base.note) changes.note = draft.note.trim();
    if (!sameTags(tags, base.tags)) changes.tags = tags;
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    setBusy(true);
    setError(null);
    const body = { version: base.version, ...changes };
    const outcome = await attempt({ id: base.id, ...body }, (operationId) =>
      planner.run([at.block.id], () => plannerApi.editPerson(base.id, { operationId, ...body })),
    );
    setBusy(false);
    if (outcome.kind === "ok") {
      onSaved(`Saved changes to ${cleanName || name}.`);
    } else if (outcome.kind === "conflict") {
      const saved = findPerson(outcome.board, base.id)?.person;
      if (saved) {
        setNewer(newerValues(base, saved));
        setBase(saved);
      }
    } else if (outcome.kind === "duplicate_phone") {
      setErrors({ phone: duplicateText(outcome.board, outcome.personIds) });
    } else if (outcome.kind === "invalid" && outcome.fields.phone) {
      setErrors({ phone: "Enter a valid mobile number, or leave it blank." });
    } else setError(problemText(outcome));
  }

  return (
    <Dialog
      variant="drawer"
      eyebrow={`${COLUMN_LABEL[at.column]} · Position ${at.index + 1}`}
      title={name}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save} noValidate>
        <p className="pl-linked">
          {live.signedUp ? (
            <>
              <Icon name="check" size={14} /> Linked to a guest sign-up
            </>
          ) : (
            "Planning record · not signed up"
          )}
          {live.isYou && " · This is your own card"}
        </p>
        {link && <p className="pl-linked">Approved +1 · {link.hostName}</p>}
        {outOfDate && (
          <Notice
            kind="warning"
            compact
            announce="none"
            title={
              outOfDate.status === "removed"
                ? `${outOfDate.hostName} removed this plus-one request.`
                : `${outOfDate.hostName} changed this plus-one request.`
            }
          >
            The card, its group and any confirmation are unchanged until you review it below.
          </Notice>
        )}
        {(live.unexpectedSignup || live.needsReview) && (
          <Notice compact announce="none">
            {live.needsReview
              ? "Signed up while locked in a group that is still in Proposed. Decide whether to move the group."
              : "Signed up without a card, so one was created in Invited."}
          </Notice>
        )}
        {newer && (
          <Notice kind="warning" compact title="Someone else changed this card first.">
            Nothing was saved, and what you typed is still here.
            {newer.length > 0 ? " Saved now:" : " Check it and save again."}
            {newer.length > 0 && (
              <ul className="pl-newer">
                {newer.map(([label, value]) => (
                  <li key={label}>
                    <b>{label}:</b> {value}
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="pl-text-button"
              onClick={() => {
                setDraft(draftOf(base));
                setNewer(null);
                setErrors({});
              }}
            >
              Use the saved values
            </button>
          </Notice>
        )}
        <TextField
          label="Name"
          value={identityEditable ? draft.name : name}
          onChange={(value) => set({ name: value })}
          error={errors.name}
          readOnly={!identityEditable}
          hint={identityEditable ? undefined : "From their own guest profile."}
          autoComplete="off"
          maxLength={120}
        />
        {phoneEditable ? (
          <PhoneField
            id="planner-person-phone"
            label="Phone number"
            optional
            country={draft.country}
            onCountryChange={(country) => set({ country })}
            value={draft.phone}
            onChange={(phone) => set({ phone })}
            error={errors.phone}
            autoComplete="off"
          />
        ) : (
          <TextField
            label="Verified phone number"
            value={live.phone ? formatPhone(live.phone) : ""}
            onChange={() => {}}
            readOnly
            hint="Verified by the guest. It can’t be changed here."
          />
        )}
        <h2>Availability</h2>
        {live.signedUp ? (
          <AvailabilityStrip options={board.options} answers={live.answers ?? {}} />
        ) : awaitsOwnReplies(live) ? (
          <>
            <AvailabilityStrip options={board.options} answers={{}} />
            <p className="pl-lead">
              Not answered · own replies required. {link?.hostName}’s answers are never used for
              them
              {at.column === "confirmed"
                ? ", so they count as a confirmed person but not in any weekend’s Yes or Maybe."
                : "."}
            </p>
          </>
        ) : (
          <p className="pl-lead">Not answered. They give their own answers when they sign up.</p>
        )}
        <TextArea
          label="Private note"
          optional
          value={draft.note}
          onChange={(note) => set({ note })}
          maxLength={NOTE_MAX}
        />
        <TagsField
          value={draft.tags}
          onChange={(tags) => set({ tags })}
          suggestions={board.tags}
          error={errors.tags}
        />
        {live.declinedAt && (
          <p className="pl-note">
            <b>Declined · {formatDateTime(live.declinedAt)}</b>
            <br />
            {live.declineReason || "No reason added."}
          </p>
        )}
        {at.column === "confirmed" && live.confirmedAt && (
          <p className="pl-note">
            Confirmed by {live.confirmedByName ?? "a removed account"} ·{" "}
            {formatDateTime(live.confirmedAt)}
          </p>
        )}
        {live.pendingPlusOne && (
          <section className="pl-request" aria-label="Pending +1 request">
            Pending +1 request
            <strong>{live.pendingPlusOne.name}</strong>
            <span>{phoneText(live.pendingPlusOne.phone)}</span>
            <span className="pl-request-note">Not a person yet, and not counted.</span>
            <button
              type="button"
              className="btn secondary small"
              disabled={busy}
              onClick={() => onAction("approve", live.id)}
            >
              Review request
            </button>
          </section>
        )}
        {outOfDate && (
          <section className="pl-compare" aria-label="Plus-one request review">
            <h2>{outOfDate.status === "removed" ? "Request removed" : "Request changed"}</h2>
            <dl>
              <div>
                <dt>Approved</dt>
                <dd>
                  {outOfDate.approved.name} · {phoneText(outOfDate.approved.phone)}
                </dd>
              </div>
              <div>
                <dt>{outOfDate.hostName}’s form now · not applied</dt>
                <dd>
                  {outOfDate.current
                    ? `${outOfDate.current.name} · ${phoneText(outOfDate.current.phone)}`
                    : "No plus-one requested"}
                </dd>
              </div>
            </dl>
            {outOfDate.status === "changed" && live.signedUp && (
              <p className="pl-request-note">
                {name} has signed up, so their own name and number stand.
              </p>
            )}
            <div className="pl-compare-actions">
              {outOfDate.status === "changed" && outOfDate.current && !live.signedUp && (
                <button
                  type="button"
                  className="btn secondary small"
                  disabled={busy}
                  onClick={() => onAction("update", live.id)}
                >
                  Update card to match
                </button>
              )}
              <button
                type="button"
                className="btn secondary small"
                disabled={busy}
                onClick={() => onAction("keep", live.id)}
              >
                Keep card as it is
              </button>
              <button
                type="button"
                className="btn secondary small"
                disabled={busy}
                onClick={() => onAction("detach", live.id)}
              >
                Remove the +1 link
              </button>
            </div>
          </section>
        )}
        <h2>{group ? "Locked group" : "Group membership"}</h2>
        {group ? (
          <ul className="pl-group-rows">
            {at.block.members.map((member) => (
              <li key={member.id}>
                <span>
                  <Icon name="lock" size={14} /> {personName(member)}
                  {member.plusOneOf && <small>Approved +1</small>}
                </span>
                <button
                  type="button"
                  className="pl-text-button"
                  aria-label={`Unlock ${personName(member)}`}
                  disabled={busy}
                  onClick={() => onAction("unlock", member.id)}
                >
                  Unlock
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pl-lead">Moves on their own.</p>
        )}
        <button
          type="button"
          className="btn secondary small"
          disabled={busy}
          onClick={() => onAction("lock", live.id)}
        >
          <Icon name="link" size={16} /> {group ? "Lock with more people" : "Lock with someone"}
        </button>
        {error && (
          <Notice kind="error" compact title="That wasn’t saved.">
            {error}
          </Notice>
        )}
        <div className="button-row">
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => onAction("history", live.id)}
          >
            History
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
        <div className="pl-drawer-end">
          <button
            type="button"
            className="pl-text-button"
            disabled={busy}
            onClick={() => onAction("decline", live.id)}
          >
            Record a decline
          </button>
          {!live.signedUp && (
            <button
              type="button"
              className="pl-text-button danger"
              disabled={busy}
              onClick={() => onAction("remove", live.id)}
            >
              Remove card
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
