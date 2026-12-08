import { type AnswerState, STATE_LABEL } from "./data";

/** A symbol and a word with each state, so nothing depends on colour. */
const SYMBOL: Record<AnswerState, string> = { yes: "✓", maybe: "~", no: "−", none: "·" };

export function StateBadge({ state }: { state: AnswerState }) {
  return (
    <span className={`badge ${state === "none" ? "unanswered" : state}`}>
      <span aria-hidden="true">{SYMBOL[state]}</span> {STATE_LABEL[state]}
    </span>
  );
}
