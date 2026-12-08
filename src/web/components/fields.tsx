import {
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from "react";

interface FieldFrame {
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string | null;
}

interface FrameProps extends FieldFrame {
  id: string;
  children: ReactNode;
}

/** Label, control, then hint and error, each tied to the control by id. */
function Field({ id, label, optional, hint, error, children }: FrameProps) {
  return (
    <div className={`field ${error ? "invalid" : ""}`}>
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="optional">Optional</span>}
      </label>
      {children}
      {hint && (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="error-text">
          {error}
        </span>
      )}
    </div>
  );
}

function describedBy(id: string, { hint, error }: FieldFrame): string | undefined {
  const ids = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

type InputProps = FieldFrame &
  Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "id"> & {
    id?: string;
    value: string;
    onChange: (value: string) => void;
  };

export function TextField({
  label,
  optional,
  hint,
  error,
  id,
  value,
  onChange,
  ...rest
}: InputProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const frame = { label, optional, hint, error };
  return (
    <Field id={fieldId} {...frame}>
      <input
        id={fieldId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, frame)}
        {...rest}
      />
    </Field>
  );
}

/** Masked by default, with a Show/Hide control that says what it does. */
export function PasswordField({ label, hint, error, id, value, onChange, ...rest }: InputProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const [shown, setShown] = useState(false);
  const frame = { label, hint, error };
  return (
    <Field id={fieldId} {...frame}>
      <div className="input-wrap">
        <input
          id={fieldId}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, frame)}
          aria-required="true"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...rest}
        />
        <button
          type="button"
          className="input-action"
          aria-label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    </Field>
  );
}

/** One input for the whole code, so paste and SMS autofill work. */
export function CodeField({ label, hint, error, id, value, onChange, ...rest }: InputProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const frame = { label, hint, error };
  return (
    <Field id={fieldId} {...frame}>
      <input
        id={fieldId}
        className="otp"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        placeholder="000000"
        value={value}
        // Pasted codes often arrive as "123 456" or with a trailing space.
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onPaste={(e) => {
          e.preventDefault();
          onChange(e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6));
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, frame)}
        aria-required="true"
        {...rest}
      />
    </Field>
  );
}

type TextAreaProps = FieldFrame &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value" | "id"> & {
    id?: string;
    value: string;
    onChange: (value: string) => void;
  };

export function TextArea({
  label,
  optional,
  hint,
  error,
  id,
  value,
  onChange,
  ...rest
}: TextAreaProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const frame = { label, optional, hint, error };
  return (
    <Field id={fieldId} {...frame}>
      <textarea
        id={fieldId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, frame)}
        {...rest}
      />
    </Field>
  );
}

interface CheckboxProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string | null;
  children: ReactNode;
}

export function Checkbox({ id, checked, onChange, error, children }: CheckboxProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <div className={`consent ${error ? "invalid" : ""}`}>
      <label className="check" htmlFor={fieldId}>
        <input
          id={fieldId}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          aria-required="true"
        />
        <span>{children}</span>
      </label>
      {error && (
        <span id={`${fieldId}-error`} className="error-text">
          {error}
        </span>
      )}
    </div>
  );
}

interface SelectProps<T extends string> extends FieldFrame {
  id: string;
  /** Empty until the guest has chosen. */
  value: T | "";
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}

/** A compact native dropdown. Nothing is chosen for the guest: an empty value shows "Choose…". */
export function SelectField<T extends string>({
  id,
  label,
  hint,
  error,
  value,
  options,
  onChange,
  className = "",
}: SelectProps<T>) {
  const frame = { label, hint, error };
  return (
    <div className={className}>
      <Field id={id} {...frame}>
        <select
          id={id}
          value={value}
          onChange={(e) => {
            const chosen = options.find((o) => o.value === e.target.value);
            if (chosen) onChange(chosen.value);
          }}
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, frame)}
        >
          {value === "" && <option value="">Choose…</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}
