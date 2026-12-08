import type { Answer, DateOption } from "../../shared/api";
import { dateText } from "../lib/dates";

export const ANSWER_LABEL: Record<Answer, string> = { yes: "Yes", maybe: "Maybe", no: "No" };
/** A symbol with each answer so the badge does not rely on colour. */
const ANSWER_SYMBOL: Record<Answer, string> = { yes: "✓", maybe: "~", no: "−" };

/** `null` is "not answered", which is deliberately not the same as "No". */
export function AnswerBadge({ answer }: { answer: Answer | null }) {
  if (!answer) return <span className="badge neutral">No answer</span>;
  return (
    <span className={`badge ${answer}`}>
      <span aria-hidden="true">{ANSWER_SYMBOL[answer]}</span> {ANSWER_LABEL[answer]}
    </span>
  );
}

/** A date option's title with its range beneath, for summary rows. */
export function DateLabel({ option }: { option: DateOption }) {
  const { title, range } = dateText(option);
  return (
    <span>
      {title}
      {range && <small>{range}</small>}
    </span>
  );
}
