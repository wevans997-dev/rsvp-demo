import { useId, useState } from "react";
import { WIPE_PHRASE } from "../../shared/admin-api";
import { adminApi } from "../api/admin";
import { ConfirmDialog } from "../components/Dialog";
import { Notice } from "../components/Notice";
import { AdminShell, PageHead } from "./AdminShell";

function WipeDialog({
  onDone,
  onClose,
}: {
  onDone: (deleted: number) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  return (
    <ConfirmDialog
      title="Delete all guest data?"
      confirmLabel="Delete all guest data"
      cancelLabel="Keep everything"
      danger
      confirmDisabled={typed !== WIPE_PHRASE}
      onConfirm={async () => {
        const response = await adminApi.wipe({ confirm: typed });
        onDone(response.deleted);
      }}
      onClose={onClose}
    >
      <p>
        Every guest except you, the owner, is deleted, along with all of their answers, notes and
        sign-ins. Other admins are deleted too. Date options are kept.
      </p>
      <Notice kind="error" compact title="This cannot be undone." announce="none">
        There is no backup to restore from. Export the guest list first if you might need it.
      </Notice>
      <div className="field">
        <label className="field-label" htmlFor={inputId}>
          Type {WIPE_PHRASE} to confirm
        </label>
        <input
          id={inputId}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby={`${inputId}-hint`}
          data-autofocus
        />
        <span id={`${inputId}-hint`} className="hint">
          Capital letters, exactly as shown. The button stays off until it matches.
        </span>
      </div>
    </ConfirmDialog>
  );
}

/** Owner only. The route sends other admins back to the guest list. */
export function SettingsPage() {
  const [open, setOpen] = useState(false);
  const [deleted, setDeleted] = useState<number | null>(null);
  return (
    <AdminShell active="settings">
      <PageHead title="Settings" description="Owner-only controls for the event’s data." />
      {deleted !== null && (
        <Notice kind="success" icon="check" title="All guest data was deleted.">
          {deleted === 1 ? "1 guest was removed." : `${deleted} guests were removed.`} Your own
          account is kept.
        </Notice>
      )}
      <section className="card danger-zone">
        <p className="eyebrow">Danger zone</p>
        <h2>Delete all guest data</h2>
        <p className="small muted card-lead">
          Removes every guest except the owner, with all answers, notes and sign-ins. Use this after
          the event, when the data is no longer needed.
        </p>
        <button type="button" className="btn danger small" onClick={() => setOpen(true)}>
          Delete all guest data
        </button>
      </section>
      {open && (
        <WipeDialog
          onClose={() => setOpen(false)}
          onDone={(count) => {
            setOpen(false);
            setDeleted(count);
          }}
        />
      )}
    </AdminShell>
  );
}
