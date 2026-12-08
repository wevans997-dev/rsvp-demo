import { useMemo } from "react";
import { type CountryCode, callingCodeFor, countryChoices } from "../lib/phone";
import { Icon } from "./Icon";

interface Props {
  id: string;
  label: string;
  /** Accessible name of the country picker. Must not contain the field's own label. */
  countryLabel?: string;
  country: CountryCode;
  onCountryChange: (country: CountryCode) => void;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string | null;
  /** Browser autofill hint for the number. "off" for someone else's number. */
  autoComplete?: string;
  name?: string;
  /** For a number that may be left blank. */
  optional?: boolean;
}

/**
 * A phone number with a country picker. The picker supplies the country code, so the
 * guest types only the national number and every number is stored in one format.
 */
export function PhoneField({
  id,
  label,
  countryLabel = "Country",
  country,
  onCountryChange,
  value,
  onChange,
  hint,
  error,
  autoComplete = "tel",
  name,
  optional = false,
}: Props) {
  const countries = useMemo(countryChoices, []);
  return (
    <div className={`field ${error ? "invalid" : ""}`}>
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="optional">Optional</span>}
      </label>
      <div className="phone-row">
        <div className="phone-country">
          <span aria-hidden="true">
            {country} +{callingCodeFor(country)}
          </span>
          <Icon name="chevron" size={14} />
          <select
            aria-label={countryLabel}
            autoComplete={autoComplete === "off" ? "off" : "country"}
            value={country}
            onChange={(e) => {
              const next = countries.find((c) => c.code === e.target.value);
              if (next) onCountryChange(next.code);
            }}
          >
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} (+{c.callingCode})
              </option>
            ))}
          </select>
        </div>
        <input
          id={id}
          type="tel"
          name={name}
          autoComplete={autoComplete}
          inputMode="tel"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-required={optional ? undefined : "true"}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        />
      </div>
      {error ? (
        <span id={`${id}-error`} className="error-text">
          {error}
        </span>
      ) : (
        hint && (
          <span id={`${id}-hint`} className="hint">
            {hint}
          </span>
        )
      )}
    </div>
  );
}
