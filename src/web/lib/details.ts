import type { DetailsRequest, Me } from "../../shared/api";
import { type CountryCode, DEFAULT_COUNTRY, splitE164, toE164 } from "./phone";

/** The details a guest gives about themselves: one set of rules for signup and for editing. */
export interface DetailValues {
  firstName: string;
  lastName: string;
  email: string;
  onSignal: boolean | null;
  signalUsername: string;
  wantsPlusOne: boolean | null;
  plusOneFirstName: string;
  plusOneLastName: string;
  plusOneCountry: CountryCode;
  plusOnePhone: string;
}

export type DetailName = keyof DetailValues;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Display order and the message for each kind of failure. */
export const DETAIL_FIELDS: readonly {
  name: DetailName;
  messages: Record<string, string>;
}[] = [
  {
    name: "firstName",
    messages: {
      required: "Enter your first name.",
      too_long: "Keep your first name under 80 characters.",
    },
  },
  {
    name: "lastName",
    messages: {
      required: "Enter your last name.",
      too_long: "Keep your last name under 80 characters.",
    },
  },
  {
    name: "email",
    messages: {
      required: "Enter your email address.",
      invalid: "Enter a valid email address, like name@example.com.",
    },
  },
  { name: "onSignal", messages: { required: "Choose Yes or No for Signal." } },
  {
    name: "signalUsername",
    messages: { too_long: "Keep your Signal username under 64 characters." },
  },
  { name: "wantsPlusOne", messages: { required: "Choose Yes or No for a plus-one." } },
  {
    name: "plusOneFirstName",
    messages: {
      required: "Enter your plus-one’s first name.",
      too_long: "Keep the plus-one’s first name under 80 characters.",
    },
  },
  {
    name: "plusOneLastName",
    messages: {
      required: "Enter your plus-one’s last name.",
      too_long: "Keep the plus-one’s last name under 80 characters.",
    },
  },
  {
    name: "plusOnePhone",
    messages: {
      required: "Enter your plus-one’s mobile number.",
      invalid: "Enter a valid mobile number for the country shown. It can’t be your own number.",
    },
  },
];

export type DetailErrors = Partial<Record<DetailName, string>>;

export function detailMessage(name: DetailName, key: string): string {
  const field = DETAIL_FIELDS.find((f) => f.name === name);
  return field?.messages[key] ?? field?.messages.required ?? "Check this answer.";
}

export function detailValues(me: Me): DetailValues {
  const plusOnePhone = me.plusOnePhone ? splitE164(me.plusOnePhone) : null;
  return {
    firstName: me.firstName ?? "",
    lastName: me.lastName ?? "",
    email: me.email ?? "",
    onSignal: me.onSignal,
    signalUsername: me.signalUsername ?? "",
    wantsPlusOne: me.wantsPlusOne,
    plusOneFirstName: me.plusOneFirstName ?? "",
    plusOneLastName: me.plusOneLastName ?? "",
    plusOneCountry: plusOnePhone?.country ?? DEFAULT_COUNTRY,
    plusOnePhone: plusOnePhone?.national ?? "",
  };
}

export function validateDetails(v: DetailValues): DetailErrors {
  const errors: DetailErrors = {};
  const need = (name: DetailName, missing: boolean, key = "required") => {
    if (missing) errors[name] = detailMessage(name, key);
  };
  need("firstName", !v.firstName.trim());
  need("lastName", !v.lastName.trim());
  if (!v.email.trim()) need("email", true);
  else need("email", !EMAIL_PATTERN.test(v.email.trim()), "invalid");
  need("onSignal", v.onSignal === null);
  need("wantsPlusOne", v.wantsPlusOne === null);
  if (v.wantsPlusOne) {
    need("plusOneFirstName", !v.plusOneFirstName.trim());
    need("plusOneLastName", !v.plusOneLastName.trim());
    if (!v.plusOnePhone.trim()) need("plusOnePhone", true);
    else need("plusOnePhone", toE164(v.plusOnePhone, v.plusOneCountry) === null, "invalid");
  }
  return errors;
}

/** Messages for the fields a validation_failed reply names. */
export function serverDetailErrors(fields: Record<string, string>): DetailErrors {
  const errors: DetailErrors = {};
  for (const field of DETAIL_FIELDS) {
    const key = fields[field.name];
    if (key) errors[field.name] = detailMessage(field.name, key);
  }
  return errors;
}

/** What is sent to the server. Answers hidden by a "No" are left out, not sent blank. */
export function detailsBody(v: DetailValues): Omit<DetailsRequest, "consent"> {
  return {
    firstName: v.firstName.trim(),
    lastName: v.lastName.trim(),
    email: v.email.trim(),
    onSignal: v.onSignal === true,
    signalUsername: v.onSignal ? v.signalUsername.trim() || null : null,
    wantsPlusOne: v.wantsPlusOne === true,
    plusOneFirstName: v.wantsPlusOne ? v.plusOneFirstName.trim() || null : null,
    plusOneLastName: v.wantsPlusOne ? v.plusOneLastName.trim() || null : null,
    plusOnePhone: v.wantsPlusOne ? toE164(v.plusOnePhone, v.plusOneCountry) : null,
  };
}
