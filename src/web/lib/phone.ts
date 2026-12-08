import {
  type CountryCode,
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
} from "libphonenumber-js/min";

export type { CountryCode };

export const DEFAULT_COUNTRY: CountryCode = "US";

export interface CountryChoice {
  code: CountryCode;
  name: string;
  callingCode: string;
}

let cachedCountries: CountryChoice[] | null = null;

/** Every dialable country, alphabetical, with the default first. */
export function countryChoices(): CountryChoice[] {
  if (cachedCountries) return cachedCountries;
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const all = getCountries()
    .map((code) => ({
      code,
      name: names.of(code) ?? code,
      callingCode: getCountryCallingCode(code),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  cachedCountries = [
    ...all.filter((c) => c.code === DEFAULT_COUNTRY),
    ...all.filter((c) => c.code !== DEFAULT_COUNTRY),
  ];
  return cachedCountries;
}

export function callingCodeFor(country: CountryCode): string {
  return getCountryCallingCode(country);
}

/** Returns E.164, or null when the number is not valid. A leading + overrides the picker. */
export function toE164(input: string, country: CountryCode): string | null {
  const parsed = parsePhoneNumberFromString(input, country);
  return parsed?.isValid() ? parsed.number : null;
}

/** Splits a stored number back into the picker's country and the national digits. */
export function splitE164(e164: string): { country: CountryCode; national: string } {
  const parsed = parsePhoneNumberFromString(e164);
  if (!parsed?.country) return { country: DEFAULT_COUNTRY, national: e164 };
  return { country: parsed.country, national: parsed.formatNational() };
}

export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** "+1 ••• ••• 0147": enough to recognise the number without showing it. */
export function maskPhone(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  const prefix = parsed ? `+${parsed.countryCallingCode}` : "";
  return `${prefix} ••• ••• ${e164.slice(-4)}`.trim();
}

export function lastFour(e164: string): string {
  return e164.slice(-4);
}
