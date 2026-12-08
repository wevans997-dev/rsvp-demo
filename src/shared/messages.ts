import type { Answer } from "./api";
import { EVENT } from "./event";
import { formatDateRange } from "./format";

/** What a confirmation needs. Only ever the guest's own information. */
export interface ConfirmationData {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  onSignal: boolean;
  signalUsername: string | null;
  wantsPlusOne: boolean;
  plusOneName: string | null;
  answers: { startDate: string; endDate: string; answer: Answer | null }[];
  note: string;
  guestUrl: string;
}

const ANSWER_WORD: Record<Answer, string> = { yes: "Yes", maybe: "Maybe", no: "No" };

function signalLine(d: ConfirmationData): string {
  if (!d.onSignal) return "not on Signal";
  return d.signalUsername ? d.signalUsername : "use mobile";
}

function plusOneLine(d: ConfirmationData): string {
  if (!d.wantsPlusOne) return "no";
  return d.plusOneName ? d.plusOneName : "yes";
}

function answerLines(d: ConfirmationData): string[] {
  return d.answers.map(
    (a) =>
      `${formatDateRange(a.startDate, a.endDate)}: ${a.answer ? ANSWER_WORD[a.answer] : "No answer"}`,
  );
}

const escapeHtml = (v: string) =>
  v
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Email clients ignore stylesheets and web fonts, so the HTML version uses inline
 * styles, system fonts and stacked rows in the colours of the design package.
 */
function emailHtml(d: ConfirmationData, rows: [string, string][], answers: string[]): string {
  const row = ([label, value]: [string, string]) =>
    `<tr><td style="padding:6px 0;color:#E0CBBB;font-size:14px">${escapeHtml(label)}</td></tr>` +
    `<tr><td style="padding:0 0 10px;color:#FFF3E2;font-size:16px">${escapeHtml(value)}</td></tr>`;
  const heading = (t: string) =>
    `<h2 style="margin:28px 0 8px;font-size:18px;color:#FFF3E2">${escapeHtml(t)}</h2>`;
  return [
    '<div style="margin:0;padding:24px 16px;background:#200E18;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">',
    '<div style="max-width:480px;margin:0 auto;padding:24px;background:#2D1725;border:1px solid #6B5148;border-radius:16px">',
    `<p style="margin:0 0 8px;color:#EBC685;font-size:13px;letter-spacing:2px;text-transform:uppercase">${escapeHtml(EVENT.title)}</p>`,
    `<h1 style="margin:0 0 12px;font-size:28px;font-weight:400;font-family:Georgia,'Times New Roman',serif;color:#FFF3E2">Thanks, ${escapeHtml(d.firstName)}!</h1>`,
    '<p style="margin:0;color:#E0CBBB;font-size:16px;line-height:1.5">We have your details and availability. Here is what we saved.</p>',
    heading("Your details"),
    `<table role="presentation" style="width:100%;border-collapse:collapse">${rows.map(row).join("")}</table>`,
    heading("Your availability"),
    `<table role="presentation" style="width:100%;border-collapse:collapse">${answers
      .map(
        (a) =>
          `<tr><td style="padding:8px 0;color:#FFF3E2;font-size:16px;border-top:1px solid #57404A">${escapeHtml(a)}</td></tr>`,
      )
      .join("")}</table>`,
    d.note
      ? `${heading("Your note")}<p style="margin:0;color:#FFF3E2;font-size:16px">${escapeHtml(d.note)}</p>`
      : "",
    `<p style="margin:28px 0 0"><a href="${escapeHtml(d.guestUrl)}" style="display:inline-block;padding:14px 22px;background:#EBC685;color:#301924;font-weight:700;font-size:16px;text-decoration:none;border-radius:6px">View or update your answers</a></p>`,
    `<p style="margin:24px 0 0;color:#E0CBBB;font-size:13px;line-height:1.5">${escapeHtml(EVENT.privacyNotice)}</p>`,
    "</div></div>",
  ].join("");
}

export function confirmationEmail(d: ConfirmationData): {
  subject: string;
  text: string;
  html: string;
} {
  const rows: [string, string][] = [
    ["Name", `${d.firstName} ${d.lastName}`],
    ["Mobile", d.phone],
    ["Email", d.email],
    ["Signal", signalLine(d)],
    ["Plus-one", plusOneLine(d)],
  ];
  const text = [
    `Thanks, ${d.firstName}! We have your details and availability for ${EVENT.title}.`,
    "",
    "Your details",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    "Your availability",
    ...answerLines(d),
    ...(d.note ? ["", `Note: ${d.note}`] : []),
    "",
    `View or update your answers: ${d.guestUrl}`,
    "",
    EVENT.privacyNotice,
  ].join("\n");
  return {
    subject: `${EVENT.title}: we have your answers`,
    text,
    html: emailHtml(d, rows, answerLines(d)),
  };
}

/** What the owner is told when a guest signs up or changes their answers. */
export interface OwnerNoticeData {
  kind: "new" | "updated";
  guest: ConfirmationData;
  /** For "updated": one line per thing that changed, already worded. */
  changes: string[];
  adminUrl: string;
}

/**
 * The email to the owner. Plain and short: who, what changed, where they stand now.
 * It carries a guest's details, so it only ever goes to the owner's own address.
 */
export function ownerNoticeEmail(n: OwnerNoticeData): {
  subject: string;
  text: string;
  html: string;
} {
  const d = n.guest;
  const name = `${d.firstName} ${d.lastName}`;
  const lead = n.kind === "new" ? `${name} signed up.` : `${name} changed their answers.`;
  const facts = [`Plus-one: ${plusOneLine(d)}`];
  const text = [
    lead,
    ...(n.changes.length > 0 ? ["", "What changed", ...n.changes] : []),
    "",
    n.kind === "new" ? "Availability" : "Where they stand now",
    ...answerLines(d),
    ...facts,
    ...(d.note ? [`Note: ${d.note}`] : []),
    "",
    `Guest list: ${n.adminUrl}`,
  ].join("\n");
  const line = (v: string) =>
    `<tr><td style="padding:8px 0;color:#FFF3E2;font-size:16px;border-top:1px solid #57404A">${escapeHtml(v)}</td></tr>`;
  const table = (rows: string[]) =>
    `<table role="presentation" style="width:100%;border-collapse:collapse">${rows.map(line).join("")}</table>`;
  const heading = (t: string) =>
    `<h2 style="margin:28px 0 8px;font-size:18px;color:#FFF3E2">${escapeHtml(t)}</h2>`;
  const html = [
    '<div style="margin:0;padding:24px 16px;background:#200E18;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">',
    '<div style="max-width:480px;margin:0 auto;padding:24px;background:#2D1725;border:1px solid #6B5148;border-radius:16px">',
    `<p style="margin:0 0 8px;color:#EBC685;font-size:13px;letter-spacing:2px;text-transform:uppercase">${escapeHtml(EVENT.title)}</p>`,
    `<h1 style="margin:0;font-size:24px;font-weight:400;font-family:Georgia,'Times New Roman',serif;color:#FFF3E2">${escapeHtml(lead)}</h1>`,
    n.changes.length > 0 ? heading("What changed") + table(n.changes) : "",
    heading(n.kind === "new" ? "Availability" : "Where they stand now"),
    table([...answerLines(d), ...facts, ...(d.note ? [`Note: ${d.note}`] : [])]),
    `<p style="margin:28px 0 0"><a href="${escapeHtml(n.adminUrl)}" style="display:inline-block;padding:14px 22px;background:#EBC685;color:#301924;font-weight:700;font-size:16px;text-decoration:none;border-radius:6px">Open the guest list</a></p>`,
    "</div></div>",
  ].join("");
  return {
    subject: n.kind === "new" ? `New sign-up: ${name}` : `Answers changed: ${name}`,
    text,
    html,
  };
}

/** The answers the owner cares about, in a form two saves can be compared in. */
export interface AnswerSnapshot {
  answers: Record<string, Answer | undefined>;
  plusOne: string;
  note: string;
}

/** Worded differences between two snapshots, weekends first. Empty when nothing changed. */
export function describeChanges(
  before: AnswerSnapshot,
  after: AnswerSnapshot,
  options: { id: string; startDate: string; endDate: string }[],
): string[] {
  const word = (a: Answer | undefined) => (a ? ANSWER_WORD[a] : "No answer");
  const lines: string[] = [];
  for (const o of options) {
    if (before.answers[o.id] === after.answers[o.id]) continue;
    lines.push(
      `${formatDateRange(o.startDate, o.endDate)}: ${word(before.answers[o.id])} → ${word(after.answers[o.id])}`,
    );
  }
  if (before.plusOne !== after.plusOne) {
    lines.push(`Plus-one: ${before.plusOne} → ${after.plusOne}`);
  }
  if (before.note !== after.note) {
    lines.push(after.note ? (before.note ? "Note changed" : "Note added") : "Note removed");
  }
  return lines;
}
