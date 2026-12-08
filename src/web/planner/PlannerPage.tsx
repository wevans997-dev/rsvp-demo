import { useCallback, useEffect, useId, useState } from "react";
import {
  countPeople,
  PLANNER_COLUMNS,
  type PlannerBoard,
  type PlannerColumn,
} from "../../shared/planner-api";
import { AdminShell, LoadState } from "../admin/AdminShell";
import { type Outcome, plannerApi } from "../api/planner";
import { Icon } from "../components/Icon";
import { dateText } from "../lib/dates";
import { Board } from "./Board";
import {
  AddPersonDialog,
  CapDialog,
  DeclineDialog,
  HistoryDialog,
  LockDialog,
  MoveDialog,
  type MoveIntent,
  missingPhones,
  PhonesDialog,
  RemoveCardDialog,
  UnlockDialog,
} from "./dialogs";
import {
  blockName,
  COLUMN_LABEL,
  type Filters,
  findBlock,
  findPerson,
  isFiltered,
  NO_FILTERS,
  people,
  positions,
  roster,
  totals,
  weekendLabel,
  whereIs,
} from "./model";
import { type PersonAction, PersonDrawer } from "./PersonDrawer";
import { ApprovePlusOneDialog, ReconcilePlusOneDialog } from "./plusOnes";
import { problemText, usePlanner } from "./usePlanner";

const TAB_KEY = "planner.column";
/** Below this the three columns no longer fit side by side and become tabs. */
const TABS_QUERY = "(max-width: 1100px)";

function rememberedColumn(): PlannerColumn {
  try {
    const stored = window.localStorage.getItem(TAB_KEY);
    return PLANNER_COLUMNS.find((c) => c === stored) ?? "proposed";
  } catch {
    return "proposed";
  }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

type OpenDialog =
  | { kind: "add" }
  | { kind: "cap" }
  | { kind: "history" }
  | { kind: "move"; blockId: string }
  | { kind: "phones"; intent: MoveIntent; personIds: string[] }
  | {
      kind: "lock" | "unlock" | "decline" | "remove" | "approve" | "update" | "keep" | "detach";
      personId: string;
    };

interface Toast {
  tone: "success" | "error";
  text: string;
  /** Offer to undo, for as long as the server says the move can still be undone. */
  undo?: boolean;
  retry?: () => void;
  history?: boolean;
}

function movedText(intent: MoveIntent, from: PlannerColumn, board: PlannerBoard): string {
  const at = findBlock(board, intent.blockId);
  if (!at) return "Move saved.";
  const name = blockName(at.block);
  if (at.column === "confirmed" && from !== "confirmed") {
    const count = countPeople(board.columns.confirmed);
    return `${name} confirmed at position ${at.index + 1}. Confirmed now has ${count} of ${board.cap} people.`;
  }
  return `${name} moved to ${whereIs(at)}.`;
}

export function PlannerPage() {
  const planner = usePlanner();
  const { board, run } = planner;
  const weekendId = useId();
  const tagId = useId();
  const tabbed = useMediaQuery(TABS_QUERY);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [column, setColumn] = useState<PlannerColumn>(rememberedColumn);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [said, setSaid] = useState("");
  const [ownChanges, setOwnChanges] = useState(0);

  const showColumn = useCallback((next: PlannerColumn) => {
    setColumn(next);
    try {
      window.localStorage.setItem(TAB_KEY, next);
    } catch {
      // Private browsing: the choice just lasts for this visit.
    }
  }, []);

  /** Shows the result and says it once to screen readers. */
  const report = useCallback((next: Toast) => {
    setToast(next);
    setSaid(next.text);
  }, []);

  const moved = useCallback(
    (intent: MoveIntent, from: PlannerColumn, next: PlannerBoard) => {
      setDialog(null);
      report({ tone: "success", text: movedText(intent, from, next), undo: true });
    },
    [report],
  );

  /** A move made straight from the board: by drag, or by the up and down buttons. */
  const quickMove = useCallback(
    async (intent: MoveIntent, operationId: string = crypto.randomUUID()) => {
      if (!board) return;
      const at = findBlock(board, intent.blockId);
      if (!at) return;
      const missing = missingPhones(at, intent.toColumn);
      if (missing.length > 0) {
        setDialog({ kind: "phones", intent, personIds: missing.map((m) => m.id) });
        return;
      }
      setToast(null);
      const outcome: Outcome = await run([intent.blockId], () =>
        plannerApi.move({ operationId, ...intent }),
      );
      if (outcome.kind === "ok") moved(intent, at.column, outcome.board);
      else if (outcome.kind === "phone_required") {
        setDialog({ kind: "phones", intent, personIds: outcome.personIds });
      } else if (outcome.kind === "network") {
        // The same operation id goes out again, so a move that did arrive is not repeated.
        report({
          tone: "error",
          text: problemText(outcome),
          retry: () => void quickMove(intent, operationId),
        });
      } else if (outcome.kind !== "forbidden") {
        report({ tone: "error", text: problemText(outcome) });
      }
    },
    [board, run, moved, report],
  );

  const step = (blockId: string, direction: "up" | "down") => {
    if (!board) return;
    const at = findBlock(board, blockId);
    if (!at) return;
    const blocks = board.columns[at.column];
    const before = direction === "up" ? blocks[at.index - 1] : blocks[at.index + 2];
    if (direction === "up" && !before) return;
    void quickMove({
      blockId,
      blockVersion: at.block.version,
      toColumn: at.column,
      beforeBlockId: before?.id ?? null,
    });
  };

  const dropped = (blockId: string, toColumn: PlannerColumn, beforeBlockId: string | null) => {
    if (!board) return;
    const at = findBlock(board, blockId);
    if (!at) return;
    const after = board.columns[at.column][at.index + 1]?.id ?? null;
    // Dropped back where it already is.
    if (toColumn === at.column && after === beforeBlockId) return;
    void quickMove({ blockId, blockVersion: at.block.version, toColumn, beforeBlockId });
  };

  async function undo() {
    setToast(null);
    const outcome = await run([], () => plannerApi.undo({ operationId: crypto.randomUUID() }));
    if (outcome.kind === "ok") report({ tone: "success", text: "Move undone." });
    else if (outcome.kind === "nothing_to_undo" || outcome.kind === "conflict") {
      report({
        tone: "error",
        text: "That move can no longer be undone, because something changed since. Nothing was changed.",
        history: true,
      });
    } else if (outcome.kind !== "forbidden") report({ tone: "error", text: problemText(outcome) });
  }

  if (!board) {
    return (
      <AdminShell active="planner">
        <LoadState
          state={{
            data: null,
            failed: planner.failed,
            missing: false,
            reload: planner.reload,
            setData: () => {},
          }}
          what="the invite planner"
        />
      </AdminShell>
    );
  }

  const filtered = isFiltered(filters);
  const count = totals(board);
  const matching = roster(board, filters);
  const drawer = drawerId ? findPerson(board, drawerId) : null;
  const dialogPerson = dialog && "personId" in dialog ? findPerson(board, dialog.personId) : null;
  const dialogBlock = dialog?.kind === "move" ? findBlock(board, dialog.blockId) : null;
  const closeDialog = () => setDialog(null);
  /** A change made from a dialog that may sit over the open drawer. */
  const done = (message: string) => {
    setDialog(null);
    setOwnChanges((n) => n + 1);
    report({ tone: "success", text: message });
  };
  const personAction = (action: PersonAction, personId: string) =>
    setDialog(action === "history" ? { kind: "history" } : { kind: action, personId });
  const summary = filters.weekend
    ? `${matching.total} confirmed for ${weekendLabel(board, filters.weekend)} · ${matching.yes} Yes + ${matching.maybe} Maybe`
    : `${matching.total} confirmed ${matching.total === 1 ? "person has" : "people have"} this tag`;

  return (
    <AdminShell active="planner">
      <div className="planner">
        <div className="page-head">
          <div>
            <p className="eyebrow pl-eyebrow">
              <Icon name="lock" size={12} /> Private planning
            </p>
            <h1>
              Invite planner<span className="pink">.</span>
            </h1>
            <p>Plan together. Confirm people by hand.</p>
          </div>
          <div className="page-actions">
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setDialog({ kind: "history" })}
            >
              <Icon name="history" size={16} /> History
            </button>
            <button type="button" className="btn small" onClick={() => setDialog({ kind: "add" })}>
              <Icon name="plus" size={16} /> Add person
            </button>
          </div>
        </div>

        <div className="pl-filters">
          <div className="pl-filter">
            <label htmlFor={weekendId}>Weekend</label>
            <select
              id={weekendId}
              className="pl-select"
              value={filters.weekend ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, weekend: e.target.value || null }))}
            >
              <option value="">All weekends</option>
              {board.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {dateText(option).title}
                </option>
              ))}
            </select>
          </div>
          <div className="pl-filter">
            <label htmlFor={tagId}>Tag</label>
            <select
              id={tagId}
              className="pl-select"
              value={filters.tag ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, tag: e.target.value || null }))}
            >
              <option value="">All tags</option>
              {/* A tag that was just removed everywhere stays listed while it is selected. */}
              {[...new Set([...board.tags, ...(filters.tag ? [filters.tag] : [])])].map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </div>
          <p className="pl-filter-note">
            <Icon name="info" size={14} /> Moving a person never sends an invitation.
          </p>
        </div>

        {filtered && (
          <div className="pl-roster">
            <div>
              <strong>{summary}</strong>
              <small>
                Positions are the ones from the full board. People shown as group context don’t
                match and aren’t counted. Use Move to for changes while a filter is on.
              </small>
            </div>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setFilters(NO_FILTERS)}
            >
              Clear filters
            </button>
          </div>
        )}

        <p className="pl-meta-line">
          {people(count.people)} · {positions(count.positions)}
        </p>

        <fieldset className="pl-tabs">
          <legend className="sr-only">Column to show</legend>
          {PLANNER_COLUMNS.map((c) => (
            <button key={c} type="button" aria-pressed={column === c} onClick={() => showColumn(c)}>
              {COLUMN_LABEL[c]}
              <b>{people(countPeople(board.columns[c]))}</b>
            </button>
          ))}
        </fieldset>

        <Board
          board={board}
          filters={filters}
          activeColumn={column}
          pending={planner.pending}
          canDrag={!filtered && !tabbed}
          onOpenPerson={setDrawerId}
          onMoveTo={(blockId) => setDialog({ kind: "move", blockId })}
          onStep={step}
          onDrop={dropped}
          onEditCap={() => setDialog({ kind: "cap" })}
        />

        <div className="pl-footer">
          <span>Position is per column. A locked group shares one position.</span>
          <span>Only the owner and Super Admins can see this board.</span>
        </div>

        {toast && (
          <div
            className={`pl-toast ${toast.tone}`}
            role={toast.tone === "error" ? "alert" : undefined}
          >
            <Icon name={toast.tone === "error" ? "info" : "check"} size={16} />
            <span>{toast.text}</span>
            {toast.undo && board.undo && (
              <button type="button" onClick={() => void undo()}>
                Undo move
              </button>
            )}
            {toast.retry && (
              <button type="button" onClick={toast.retry}>
                Try again
              </button>
            )}
            {toast.history && (
              <button type="button" onClick={() => setDialog({ kind: "history" })}>
                View history
              </button>
            )}
            <button
              type="button"
              className="pl-toast-close"
              aria-label="Dismiss message"
              onClick={() => setToast(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        {/* Always present, so a new result is announced without moving focus. */}
        <p className="sr-only" role="status">
          {said}
        </p>
      </div>

      {drawer && (
        <PersonDrawer
          key={drawer.person.id}
          planner={planner}
          board={board}
          at={drawer}
          ownChanges={ownChanges}
          onClose={() => setDrawerId(null)}
          onSaved={(message) => {
            setDrawerId(null);
            report({ tone: "success", text: message });
          }}
          onAction={personAction}
        />
      )}
      {dialog?.kind === "add" && (
        <AddPersonDialog
          planner={planner}
          board={board}
          onClose={closeDialog}
          onDone={(message) => {
            showColumn("proposed");
            done(message);
          }}
        />
      )}
      {dialog?.kind === "cap" && (
        <CapDialog planner={planner} board={board} onClose={closeDialog} onDone={done} />
      )}
      {dialog?.kind === "history" && <HistoryDialog onClose={closeDialog} />}
      {dialog?.kind === "move" && dialogBlock && (
        <MoveDialog
          planner={planner}
          board={board}
          at={dialogBlock}
          onClose={closeDialog}
          onMoved={(intent, next) => moved(intent, dialogBlock.column, next)}
          onNeedPhones={(intent, personIds) => setDialog({ kind: "phones", intent, personIds })}
        />
      )}
      {dialog?.kind === "phones" && (
        <PhonesDialog
          planner={planner}
          board={board}
          intent={dialog.intent}
          personIds={dialog.personIds}
          onClose={closeDialog}
          onMoved={(intent, next) => moved(intent, "proposed", next)}
        />
      )}
      {dialog?.kind === "lock" && dialogPerson && (
        <LockDialog
          planner={planner}
          board={board}
          at={dialogPerson}
          onClose={closeDialog}
          onDone={done}
        />
      )}
      {dialog?.kind === "unlock" && dialogPerson && (
        <UnlockDialog
          planner={planner}
          board={board}
          at={dialogPerson}
          onClose={closeDialog}
          onDone={done}
        />
      )}
      {dialog?.kind === "decline" && dialogPerson && (
        <DeclineDialog
          planner={planner}
          board={board}
          at={dialogPerson}
          onClose={closeDialog}
          onDone={done}
        />
      )}
      {dialog?.kind === "remove" && dialogPerson && (
        <RemoveCardDialog
          planner={planner}
          board={board}
          at={dialogPerson}
          onClose={closeDialog}
          onDone={(message) => {
            setDrawerId(null);
            done(message);
          }}
        />
      )}
      {dialog?.kind === "approve" && dialogPerson && (
        <ApprovePlusOneDialog
          planner={planner}
          board={board}
          at={dialogPerson}
          onClose={closeDialog}
          onDone={done}
        />
      )}
      {(dialog?.kind === "update" || dialog?.kind === "keep" || dialog?.kind === "detach") &&
        dialogPerson && (
          <ReconcilePlusOneDialog
            planner={planner}
            board={board}
            at={dialogPerson}
            action={dialog.kind}
            onClose={closeDialog}
            onDone={(message) => {
              // An update rewrites the name and number this drawer's form was started from.
              if (dialog.kind === "update") setDrawerId(null);
              done(message);
            }}
          />
        )}
    </AdminShell>
  );
}
