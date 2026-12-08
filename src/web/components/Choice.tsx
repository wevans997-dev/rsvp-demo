import type { ReactNode } from "react";
import { ANSWERS, type Answer } from "../../shared/api";
import { ANSWER_LABEL } from "./Badge";

interface Option<T extends string> {
  value: T;
  label: string;
}

interface ChoiceGroupProps<T extends string> {
  /** Also the id prefix: the first radio is `${name}-${options[0].value}`. */
  name: string;
  legend: string;
  legendHidden?: boolean;
  options: readonly Option<T>[];
  value: T | null;
  onChange: (value: T) => void;
  hint?: ReactNode;
  error?: string | null;
  /** One option per row on phones, for longer labels. */
  stacked?: boolean;
}

/**
 * A required radio group drawn as buttons. Native radios underneath keep arrow-key
 * behaviour; nothing is selected until the guest chooses.
 */
export function ChoiceGroup<T extends string>({
  name,
  legend,
  legendHidden = false,
  options,
  value,
  onChange,
  hint,
  error,
  stacked = false,
}: ChoiceGroupProps<T>) {
  const describedBy = [error ? `${name}-error` : null, hint ? `${name}-hint` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={`field-group ${stacked ? "stacked" : ""} ${error ? "invalid" : ""}`}
      role="radiogroup"
      aria-labelledby={`${name}-legend`}
      aria-required="true"
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy || undefined}
    >
      <p id={`${name}-legend`} className={legendHidden ? "sr-only" : "legend"}>
        {legend}
      </p>
      <div className="segmented">
        {options.map((option) => (
          <label key={option.value} className={option.value}>
            <input
              type="radio"
              id={`${name}-${option.value}`}
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <span id={`${name}-hint`} className="hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${name}-error`} className="error-text">
          {error}
        </span>
      )}
    </div>
  );
}

const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
] as const;

type YesNoProps = Omit<ChoiceGroupProps<"yes" | "no">, "options" | "value" | "onChange"> & {
  value: boolean | null;
  onChange: (value: boolean) => void;
};

export function YesNo({ value, onChange, ...rest }: YesNoProps) {
  return (
    <ChoiceGroup
      {...rest}
      options={YES_NO}
      value={value === null ? null : value ? "yes" : "no"}
      onChange={(v) => onChange(v === "yes")}
    />
  );
}

const ANSWER_OPTIONS = ANSWERS.map((value) => ({ value, label: ANSWER_LABEL[value] }));

type AnswerGroupProps = Omit<ChoiceGroupProps<Answer>, "options">;

export function AnswerGroup(props: AnswerGroupProps) {
  return <ChoiceGroup {...props} options={ANSWER_OPTIONS} />;
}
