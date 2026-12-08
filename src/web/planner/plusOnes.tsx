import { type FormEvent, useState } from "react";
import {
  type ApprovePlusOneRequest,
  countPeople,
  type PlusOneRequest,
  type ReconcilePlusOneRequest,
} from "../../shared/planner-api";
import { plannerApi } from "../api/planner";
import { Dialog } from "../components/Dialog";
import { Notice } from "../components/Notice";
import { formatPhone } from "../lib/phone";
import { Actions, type PersonActionProps, Problem, useChange } from "./dialogs";
import { COLUMN_LABEL, findPerson, people, personName, whereIs } from "./model";
import { problemText } from "./usePlanner";

export function phoneText(phone: string | null): string {
  return phone ? formatPhone(phone) : "No number given";
}

/** Said in every plus-one dialog that settles a relationship without touching the board. */
const NOBODY_MOVES = "Nobody is moved, unlocked, unconfirmed or deleted.";

/**
 * Reviews a host's pending request and turns it into a card. `at` is the host.
 *
 * The request on screen is the one captured when the dialog opened, and its key is what is
 * sent: a refresh never swaps the name or number under the organiser's eyes.
 */
export function ApprovePlusOneDialog({ planner, board, at, onClose, onDone }: PersonActionProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const [reviewed, setReviewed] = useState<PlusOneRequest | null>(at.person.pendingPlusOne);
  const [changed, setChanged] = useState(false);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [confirmRequired, setConfirmRequired] = useState(false);
  const host = personName(at.person);
  const live = at.person.pendingPlusOne;
  const column = COLUMN_LABEL[at.column];
  // The button says "confirm" exactly when `confirm: true` is sent.
  const confirming = at.column === "confirmed" || confirmRequired;
  const duplicate = duplicateId ? findPerson(board, duplicateId) : null;
  const confirmedNow = countPeople(board.columns.confirmed);

  if (!reviewed || !live) {
    return (
      <Dialog eyebrow="Pending plus-one" title="No pending request" onClose={onClose}>
        <Notice kind="warning" compact>
          {changed
            ? `The request or the group changed, so nothing was approved. ${host} no longer has a pending +1 request.`
            : `${host} no longer has a pending +1 request. Nothing was approved.`}
        </Notice>
        <div className="button-row">
          <button type="button" className="btn secondary" data-autofocus onClick={onClose}>
            Close
          </button>
        </div>
      </Dialog>
    );
  }

  const name = reviewed.name.trim() || "Name not given";
  const stale = live.requestKey !== reviewed.requestKey;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!reviewed || stale) return;
    const body: Omit<ApprovePlusOneRequest, "operationId"> = {
      hostPersonId: at.person.id,
      hostBlockVersion: at.block.version,
      requestKey: reviewed.requestKey,
      ...(duplicate ? { existingPersonId: duplicate.person.id } : confirming && { confirm: true }),
    };
    const usedCard = duplicate ? personName(duplicate.person) : null;
    const outcome = await submit([at.block.id], body, (operationId) =>
      plannerApi.approvePlusOne({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") {
      if (usedCard) {
        onDone(
          `${usedCard}’s card is now marked as ${host}’s +1. Nobody was moved, grouped or confirmed.`,
        );
      } else if (body.confirm) {
        onDone(
          `${name} approved and confirmed as ${host}’s +1. Confirmed now has ${countPeople(outcome.board.columns.confirmed)} of ${outcome.board.cap} people.`,
        );
      } else onDone(`${name} approved as ${host}’s +1 and locked with them in ${column}.`);
    } else if (outcome.kind === "conflict") {
      setReviewed(findPerson(outcome.board, at.person.id)?.person.pendingPlusOne ?? null);
      setChanged(true);
      setDuplicateId(null);
    } else if (outcome.kind === "duplicate_phone" && outcome.personIds[0]) {
      setDuplicateId(outcome.personIds[0]);
    } else if (outcome.kind === "invalid" && outcome.fields.confirm === "required" && !duplicate) {
      setConfirmRequired(true);
    } else setError(problemText(outcome));
  }

  return (
    <Dialog
      eyebrow="Pending plus-one"
      title={duplicate ? "A card already has this number" : `Approve ${name}?`}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save}>
        <p>
          Requested by {host}. {host} is in {column}.
        </p>
        {stale ? (
          <Notice kind="warning" compact title="This request changed while you were reviewing it.">
            Nothing was approved.
            <button
              type="button"
              className="pl-text-button"
              onClick={() => {
                setReviewed(live);
                setDuplicateId(null);
                setError(null);
              }}
            >
              Show the current request
            </button>
          </Notice>
        ) : (
          changed && (
            <Notice kind="warning" compact title="The request or the group changed.">
              Nothing was approved. This is the request as it stands now. Check it before approving.
            </Notice>
          )
        )}
        <div className="pl-reviewed">
          <strong>{name}</strong>
          <span>{phoneText(reviewed.phone)}</span>
        </div>
        {duplicate ? (
          <>
            <Notice kind="warning" compact title="Nothing was approved.">
              {personName(duplicate.person)}’s card ({whereIs(duplicate)}) already has this number.
            </Notice>
            <p className="pl-note">
              Use that card as their +1 marks {personName(duplicate.person)}’s existing card as{" "}
              {host}’s plus-one. It marks the relationship only: it does not move, group or confirm
              anyone, and no second card is created.
            </p>
          </>
        ) : confirming ? (
          <p className="pl-note">
            {confirmRequired && at.column !== "confirmed" && `${host} is now in Confirmed. `}
            Approve &amp; confirm +1 creates {name}’s own card in Confirmed, locked to {host}. This
            confirms the plus-one by hand and records you as the person who did it. Confirmed goes
            from {confirmedNow} to {people(confirmedNow + 1)}; the guide stays at {board.cap}. Their
            weekend answers stay Not answered until they sign up and reply themselves.
          </p>
        ) : (
          <p className="pl-note">
            Approve +1 creates {name}’s own card in {column}, locked to {host}. A plus-one counts
            toward the Confirmed guide only when their host is in Confirmed, so this one does not.
            Their weekend answers stay Not answered until they sign up and reply themselves.
          </p>
        )}
        <p className="pl-note">This only changes your plan. No message is sent.</p>
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          cancelLabel="Keep pending"
          submitLabel={
            duplicate
              ? "Use that card as their +1"
              : confirming
                ? "Approve & confirm +1"
                : "Approve +1"
          }
          disabled={stale}
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}

type ReconcileAction = ReconcilePlusOneRequest["action"];

const RECONCILE_TITLE: Record<ReconcileAction, string> = {
  update: "Update card to match?",
  keep: "Keep card as it is?",
  detach: "Remove the +1 link?",
};

const RECONCILE_SUBMIT: Record<ReconcileAction, string> = {
  update: "Update card to match",
  keep: "Keep card as it is",
  detach: "Remove the +1 link",
};

interface ReconcileProps extends PersonActionProps {
  action: ReconcileAction;
}

/** Settles a plus-one card whose host changed or withdrew the request. `at` is the plus-one. */
export function ReconcilePlusOneDialog({ planner, at, action, onClose, onDone }: ReconcileProps) {
  const { busy, error, setError, submit } = useChange(planner);
  const name = personName(at.person);
  const link = at.person.plusOneOf;
  const current = link?.current ?? null;
  // Someone else may settle it first; then there is nothing left to do here.
  const settled =
    !link ||
    link.status === "current" ||
    (action === "update" && (link.status !== "changed" || at.person.signedUp || !current));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (settled) return;
    const body = { personId: at.person.id, version: at.person.version, action };
    const outcome = await submit([at.block.id], body, (operationId) =>
      plannerApi.reconcilePlusOne({ operationId, ...body }),
    );
    if (!outcome) return;
    if (outcome.kind === "ok") {
      const saved = findPerson(outcome.board, at.person.id)?.person;
      if (action === "update") {
        onDone(`Card updated to match the request: ${saved ? personName(saved) : name}.`);
      } else if (action === "keep") onDone(`${name}’s card was kept as it is.`);
      else onDone(`${name} is no longer marked as ${link?.hostName ?? "anyone"}’s +1.`);
    } else setError(problemText(outcome));
  }

  return (
    <Dialog
      eyebrow="Approved plus-one"
      title={RECONCILE_TITLE[action]}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={save}>
        {settled ? (
          <Notice kind="warning" compact>
            This has already been settled, or the request changed again. Close this and check the
            card.
          </Notice>
        ) : (
          <>
            {action === "update" && current && (
              <>
                <p>
                  {name}’s card takes the name and number that {link.hostName}’s form gives now:
                </p>
                <div className="pl-reviewed">
                  <strong>{current.name}</strong>
                  <span>{phoneText(current.phone)}</span>
                </div>
              </>
            )}
            {action === "keep" && (
              <p>
                {name}’s card stays exactly as it is, still marked as {link.hostName}’s +1, and the
                “{link.status === "removed" ? "Request removed" : "Request changed"}” marker is
                cleared.
              </p>
            )}
            {action === "detach" && (
              <p>
                {name}’s card stays exactly as it is, but is no longer marked as {link.hostName}’s
                +1.
              </p>
            )}
            <p className="pl-note">{NOBODY_MOVES} No message is sent.</p>
          </>
        )}
        {error && <Problem>{error}</Problem>}
        <Actions
          busy={busy}
          submitLabel={RECONCILE_SUBMIT[action]}
          disabled={settled}
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
}
