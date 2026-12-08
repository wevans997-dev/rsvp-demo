import { useState } from "react";
import type { AdminDateOption, AdminDatesResponse } from "../../shared/admin-api";
import { formatDateRange } from "../../shared/format";
import { adminApi } from "../api/admin";
import { ConfirmDialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { dateText } from "../lib/dates";
import { useSession } from "../session";
import { AdminShell, LoadState, PageHead } from "./AdminShell";
import { DateDialog } from "./DateDialog";
import { useAdminLoad } from "./data";

type Open =
  | { kind: "add" }
  | { kind: "edit"; option: AdminDateOption }
  | { kind: "delete"; option: AdminDateOption }
  | { kind: "lock"; option: AdminDateOption }
  | { kind: "unlock" }
  | { kind: "close-all" };

interface OptionCardProps {
  option: AdminDateOption;
  position: number;
  lockedOptionId: string | null;
  onOpen: (open: Open) => void;
}

function OptionCard({ option, position, lockedOptionId, onOpen }: OptionCardProps) {
  const text = dateText(option);
  const isLocked = option.id === lockedOptionId;
  const responses = option.responseCount === 1 ? "1 response" : `${option.responseCount} responses`;
  return (
    <li className={`date-option ${isLocked ? "locked" : ""}`}>
      <div>
        <p className="eyebrow">Option {position}</p>
        <h2>{option.label}</h2>
        <p>{formatDateRange(option.startDate, option.endDate)}</p>
        {option.note && <p>{option.note}</p>}
        <p className="counts">
          <span className="badge neutral">{responses}</span>
          <span className="small muted">Display order {option.sortOrder}</span>
        </p>
      </div>
      <div className="option-actions">
        {isLocked && (
          <span className="badge owner">
            <Icon name="lock" size={12} /> Event date
          </span>
        )}
        <span className={`badge ${option.isOpen ? "yes" : "neutral"}`}>
          {option.isOpen ? "Open" : "Closed"}
        </span>
        <button
          type="button"
          className="btn secondary small"
          aria-label={`Edit ${text.title}`}
          onClick={() => onOpen({ kind: "edit", option })}
        >
          Edit
        </button>
        {lockedOptionId === null && (
          <button
            type="button"
            className="btn secondary small"
            aria-label={`Lock in ${text.title} as the event date`}
            onClick={() => onOpen({ kind: "lock", option })}
          >
            Lock in as the event date
          </button>
        )}
        {option.responseCount === 0 && !isLocked && (
          <button
            type="button"
            className="btn secondary small"
            aria-label={`Delete ${text.title}`}
            onClick={() => onOpen({ kind: "delete", option })}
          >
            Delete
          </button>
        )}
      </div>
    </li>
  );
}

function Dates({ data, reload }: { data: AdminDatesResponse; reload: () => void }) {
  const [open, setOpen] = useState<Open | null>(null);
  const { lockedChanged } = useSession();
  const { options, lockedOptionId } = data;
  const locked = options.find((o) => o.id === lockedOptionId) ?? null;
  const anyOpen = options.some((o) => o.isOpen);
  const close = () => setOpen(null);
  const done = () => {
    close();
    reload();
  };

  async function setLock(dateOptionId: string | null) {
    await adminApi.setLock({ dateOptionId });
    lockedChanged(dateOptionId !== null);
    done();
  }

  return (
    <>
      <PageHead
        title="Date options"
        description="Set the weekends guests can respond to."
        actions={
          <>
            <button
              type="button"
              className="btn secondary small"
              disabled={!anyOpen}
              onClick={() => setOpen({ kind: "close-all" })}
            >
              Close all dates
            </button>
            <button type="button" className="btn small" onClick={() => setOpen({ kind: "add" })}>
              + Add date option
            </button>
          </>
        }
      />
      {locked ? (
        <div className="notice success lock-notice">
          <Icon name="lock" />
          <div>
            <strong>The event date is locked in: {dateText(locked).title}</strong>
            Guests can no longer edit their details or availability. Unlock to let them edit again.
          </div>
          <button
            type="button"
            className="btn secondary small"
            onClick={() => setOpen({ kind: "unlock" })}
          >
            Unlock
          </button>
        </div>
      ) : (
        <Notice icon="calendar" title="Proposed dates, not final plans." announce="none">
          Guests can change their answer for any open weekend. Closing a weekend locks only its
          answers. Everything locks when you lock in the event date.
        </Notice>
      )}
      {options.length === 0 ? (
        <section className="card">
          <div className="empty">
            <div className="icon">
              <Icon name="calendar" size={24} />
            </div>
            <h2>No date options yet</h2>
            <p>Add the first weekend for guests to answer.</p>
          </div>
        </section>
      ) : (
        <ul className="date-options">
          {options.map((option, i) => (
            <OptionCard
              key={option.id}
              option={option}
              position={i + 1}
              lockedOptionId={lockedOptionId}
              onOpen={setOpen}
            />
          ))}
        </ul>
      )}
      <p className="small muted">
        Options are listed by display order. Edit an option to change its order or reopen responses.
        An option can be deleted only while nobody has answered it.
      </p>

      {(open?.kind === "add" || open?.kind === "edit") && (
        <DateDialog
          option={open.kind === "edit" ? open.option : null}
          nextOrder={Math.max(0, ...options.map((o) => o.sortOrder)) + 1}
          onSaved={done}
          onClose={close}
        />
      )}
      {open?.kind === "close-all" && (
        <ConfirmDialog
          title="Close all date options?"
          confirmLabel="Close all dates"
          cancelLabel="Keep dates open"
          danger
          onConfirm={async () => {
            await adminApi.closeAllDates();
            done();
          }}
          onClose={close}
        >
          <p>
            Guests will no longer be able to change their availability. Existing answers stay saved,
            and guests can still edit their own details.
          </p>
          <Notice compact icon="calendar" title="You can reopen dates later." announce="none">
            This does not confirm a final weekend or send a final RSVP.
          </Notice>
        </ConfirmDialog>
      )}
      {open?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete ${dateText(open.option).title}?`}
          confirmLabel="Delete option"
          cancelLabel="Keep option"
          danger
          onConfirm={async () => {
            await adminApi.deleteDate(open.option.id);
            done();
          }}
          onClose={close}
        >
          <p>
            Nobody has answered this option, so no answers are lost. Guests will no longer see it.
          </p>
        </ConfirmDialog>
      )}
      {open?.kind === "lock" && (
        <ConfirmDialog
          title={`Lock in ${dateText(open.option).title}?`}
          confirmLabel="Lock in date"
          onConfirm={() => setLock(open.option.id)}
          onClose={close}
        >
          <p>
            This makes {formatDateRange(open.option.startDate, open.option.endDate)} the event date.
            Guests will no longer be able to edit their details or availability.
          </p>
          <Notice compact icon="lock" title="An admin can unlock it." announce="none">
            Answers stay saved, and unlocking lets guests edit again.
          </Notice>
        </ConfirmDialog>
      )}
      {open?.kind === "unlock" && (
        <ConfirmDialog
          title="Unlock the event date?"
          confirmLabel="Unlock"
          cancelLabel="Keep it locked"
          onConfirm={() => setLock(null)}
          onClose={close}
        >
          <p>
            {locked ? `${dateText(locked).title} will no longer be the event date. ` : ""}
            Guests will be able to edit their details and their availability for open options again.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function DatesPage() {
  const state = useAdminLoad(adminApi.dates);
  return (
    <AdminShell active="dates">
      {state.data ? (
        <Dates data={state.data} reload={state.reload} />
      ) : (
        <LoadState state={state} what="the date options" />
      )}
    </AdminShell>
  );
}
