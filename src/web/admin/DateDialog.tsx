import { type FormEvent, useId, useState } from "react";
import type { AdminDateOption, DateOptionRequest } from "../../shared/admin-api";
import { formatDateRange } from "../../shared/format";
import { adminApi } from "../api/admin";
import { ApiFailure, failureCode } from "../api/client";
import { Dialog, useSubmit } from "../components/Dialog";
import { TextField } from "../components/fields";
import { Notice } from "../components/Notice";

type FieldName = "label" | "startDate" | "endDate" | "sortOrder" | "note";
type Errors = Partial<Record<FieldName, string>>;

interface Values {
  label: string;
  startDate: string;
  endDate: string;
  note: string;
  sortOrder: string;
  isOpen: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validate(v: Values): Errors {
  const errors: Errors = {};
  if (!v.label.trim()) errors.label = "Enter a label.";
  if (!ISO_DATE.test(v.startDate)) errors.startDate = "Choose a start date.";
  if (!ISO_DATE.test(v.endDate)) errors.endDate = "Choose an end date.";
  // ISO date-only strings compare correctly as text, with no timezone involved.
  else if (ISO_DATE.test(v.startDate) && v.endDate < v.startDate) {
    errors.endDate = "The end date can’t be before the start date.";
  }
  if (!/^\d+$/.test(v.sortOrder.trim())) errors.sortOrder = "Enter a whole number, such as 1.";
  return errors;
}

const SERVER_FIELD_TEXT: Record<FieldName, string> = {
  label: "The server didn’t accept this label.",
  startDate: "The server didn’t accept this start date.",
  endDate: "The end date can’t be before the start date.",
  sortOrder: "The server didn’t accept this order.",
  note: "The server didn’t accept this note.",
};

interface DateDialogProps {
  /** The option being edited, or null to add one. */
  option: AdminDateOption | null;
  nextOrder: number;
  onSaved: () => void;
  onClose: () => void;
}

export function DateDialog({ option, nextOrder, onSaved, onClose }: DateDialogProps) {
  const [values, setValues] = useState<Values>({
    label: option?.label ?? "",
    startDate: option?.startDate ?? "",
    endDate: option?.endDate ?? "",
    note: option?.note ?? "",
    sortOrder: String(option?.sortOrder ?? nextOrder),
    isOpen: option?.isOpen ?? true,
  });
  const [errors, setErrors] = useState<Errors>({});
  /** Set once the server has asked for the date change to be confirmed. */
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run, clearError } = useSubmit();
  const openId = useId();

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  function save(confirmRangeChange: boolean) {
    const found = validate(values);
    setErrors(found);
    const firstInvalid = (Object.keys(found) as FieldName[])[0];
    if (firstInvalid) {
      setConfirming(false);
      document.getElementById(`date-${firstInvalid}`)?.focus();
      return;
    }
    const body: DateOptionRequest = {
      label: values.label.trim(),
      startDate: values.startDate,
      endDate: values.endDate,
      note: values.note.trim() || null,
      sortOrder: Number(values.sortOrder.trim()),
      isOpen: values.isOpen,
      ...(confirmRangeChange ? { confirmRangeChange: true } : {}),
    };
    void run(
      async () => {
        if (option) await adminApi.updateDate(option.id, body);
        else await adminApi.createDate(body);
        onSaved();
      },
      (failure) => {
        const code = failureCode(failure);
        if (code === "confirmation_required") {
          setConfirming(true);
          return true;
        }
        if (code === "validation_failed" && failure instanceof ApiFailure) {
          const fromServer: Errors = {};
          for (const name of Object.keys(SERVER_FIELD_TEXT) as FieldName[]) {
            if (failure.fields[name]) fromServer[name] = SERVER_FIELD_TEXT[name];
          }
          if (Object.keys(fromServer).length > 0) {
            setConfirming(false);
            setErrors(fromServer);
            return true;
          }
        }
        return false;
      },
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save(confirming);
  };
  const failed = error && (
    <Notice kind="error" compact title="That didn’t go through.">
      {error} What you entered is still here.
    </Notice>
  );

  if (option && confirming) {
    const answers = option.responseCount === 1 ? "1 answer" : `${option.responseCount} answers`;
    return (
      <Dialog
        key="confirm"
        title={`Change the dates for ${option.label}?`}
        onClose={onClose}
        busy={busy}
      >
        <form onSubmit={onSubmit}>
          <p>
            {answers} were given for {formatDateRange(option.startDate, option.endDate)}. If you
            save, they stay attached to this option and will read as answers for{" "}
            {formatDateRange(values.startDate, values.endDate)}.
          </p>
          <Notice kind="warning" compact title="Existing answers were given for the old dates.">
            Nothing is sent to guests automatically. Ask them to review their availability.
          </Notice>
          {failed}
          <div className="button-row">
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => {
                clearError();
                setConfirming(false);
              }}
            >
              Go back
            </button>
            <button type="submit" className="btn danger" disabled={busy} data-autofocus>
              {busy ? "Saving…" : "Change dates anyway"}
            </button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      key="form"
      title={option ? `Edit ${option.label}` : "Add date option"}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={onSubmit} noValidate>
        <p>
          {option
            ? "Update the label, dates and response status."
            : "Add another weekend for guests to consider."}
        </p>
        {option && option.responseCount > 0 && (
          <Notice kind="warning" compact title="This option has existing answers." announce="none">
            If you change its dates, ask guests to review their availability.
          </Notice>
        )}
        <TextField
          id="date-label"
          label="Label"
          value={values.label}
          onChange={(v) => set("label", v)}
          error={errors.label}
          aria-required="true"
          maxLength={60}
          data-autofocus
        />
        <div className="field-row">
          <TextField
            id="date-startDate"
            label="Start date"
            type="date"
            value={values.startDate}
            onChange={(v) => set("startDate", v)}
            error={errors.startDate}
            aria-required="true"
          />
          <TextField
            id="date-endDate"
            label="End date"
            type="date"
            min={values.startDate || undefined}
            value={values.endDate}
            onChange={(v) => set("endDate", v)}
            error={errors.endDate}
            aria-required="true"
          />
        </div>
        <TextField
          id="date-note"
          label="Note"
          optional
          hint="Shown to guests beside the dates, for example a holiday weekend."
          value={values.note}
          onChange={(v) => set("note", v)}
          error={errors.note}
          maxLength={120}
        />
        <TextField
          id="date-sortOrder"
          label="Display order"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={values.sortOrder}
          onChange={(v) => set("sortOrder", v)}
          error={errors.sortOrder}
          aria-required="true"
        />
        <label className="check" htmlFor={openId}>
          <input
            id={openId}
            type="checkbox"
            checked={values.isOpen}
            onChange={(event) => set("isOpen", event.target.checked)}
          />
          <span>Open for responses</span>
        </label>
        {failed}
        <div className="button-row">
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {busy ? "Saving…" : option ? "Save changes" : "Add date option"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
