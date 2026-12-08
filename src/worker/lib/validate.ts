import type { DetailsRequest } from "../../shared/api";

export const isE164 = (v: unknown): v is string =>
  typeof v === "string" && /^\+[1-9]\d{6,14}$/.test(v);

export const isCode = (v: unknown): v is string => typeof v === "string" && /^\d{6}$/.test(v);

type Fields = Record<string, string>;

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

function optionalText(v: unknown, max: number): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length > max) return undefined;
  return t === "" ? null : t;
}

export type CleanDetails = Omit<
  DetailsRequest,
  "consent" | "signalUsername" | "plusOneFirstName" | "plusOneLastName" | "plusOnePhone"
> & {
  signalUsername: string | null;
  plusOneFirstName: string | null;
  plusOneLastName: string | null;
  plusOnePhone: string | null;
};

/** Returns cleaned values, or the fields that failed. */
export function parseDetails(
  body: unknown,
  ownPhone: string,
): { ok: CleanDetails } | { fields: Fields } {
  const b = (body ?? {}) as Record<string, unknown>;
  const fields: Fields = {};
  const firstName = text(b.firstName, 80);
  const lastName = text(b.lastName, 80);
  const email = text(b.email, 254)?.toLowerCase() ?? null;
  if (!firstName) fields.firstName = "required";
  if (!lastName) fields.lastName = "required";
  if (!email) fields.email = "required";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "invalid";
  if (typeof b.onSignal !== "boolean") fields.onSignal = "required";
  if (typeof b.wantsPlusOne !== "boolean") fields.wantsPlusOne = "required";
  if (b.consent !== true) fields.consent = "required";
  // Conditional fields are only kept when their switch is on, so stale values never linger.
  const signalUsername = b.onSignal === true ? optionalText(b.signalUsername, 64) : null;
  if (signalUsername === undefined) fields.signalUsername = "too_long";
  // A requested plus-one needs a name and a number, so they can be matched if they sign up.
  let plusOnePhone: string | null = null;
  let plusOneFirstName: string | null = null;
  let plusOneLastName: string | null = null;
  if (b.wantsPlusOne === true) {
    for (const [field, value] of [
      ["plusOneFirstName", b.plusOneFirstName],
      ["plusOneLastName", b.plusOneLastName],
    ] as const) {
      const cleaned = optionalText(value, 80);
      if (cleaned === undefined) fields[field] = "too_long";
      else if (cleaned === null) fields[field] = "required";
      else if (field === "plusOneFirstName") plusOneFirstName = cleaned;
      else plusOneLastName = cleaned;
    }
    if (b.plusOnePhone === undefined || b.plusOnePhone === null || b.plusOnePhone === "") {
      fields.plusOnePhone = "required";
    } else if (!isE164(b.plusOnePhone) || b.plusOnePhone === ownPhone) {
      fields.plusOnePhone = "invalid";
    } else {
      plusOnePhone = b.plusOnePhone;
    }
  }

  if (Object.keys(fields).length > 0 || !firstName || !lastName || !email) {
    return { fields };
  }
  return {
    ok: {
      firstName,
      lastName,
      email,
      onSignal: b.onSignal === true,
      signalUsername: signalUsername ?? null,
      wantsPlusOne: b.wantsPlusOne === true,
      plusOneFirstName,
      plusOneLastName,
      plusOnePhone,
    },
  };
}
