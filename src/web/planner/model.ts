import type { Answer } from "../../shared/api";
import {
  countPeople,
  PLANNER_COLUMNS,
  type PlannerBlock,
  type PlannerBoard,
  type PlannerColumn,
  type PlannerPerson,
  shortDateLabel,
} from "../../shared/planner-api";

export const COLUMN_LABEL: Record<PlannerColumn, string> = {
  proposed: "Proposed",
  invited: "Invited",
  confirmed: "Confirmed",
};

export const ANSWER_TEXT: Record<Answer | "none", string> = {
  yes: "Yes",
  maybe: "Maybe",
  no: "No",
  none: "Not answered",
};

/** A signed-up guest may not have given a name yet; the card still needs a label. */
export function personName(person: Pick<PlannerPerson, "name">): string {
  return person.name.trim() || "Name not given yet";
}

/**
 * An approved plus-one who has not signed up. They have no answers of their own yet, and
 * their host's answers are never shown or counted for them.
 */
export function awaitsOwnReplies(person: PlannerPerson): boolean {
  return person.plusOneOf !== null && person.answers === null;
}

/** The marker for a plus-one card whose host has since changed or withdrawn the request. */
export function outOfDateLabel(person: PlannerPerson): string | null {
  if (person.plusOneOf?.status === "changed") return "Request changed";
  if (person.plusOneOf?.status === "removed") return "Request removed";
  return null;
}

/** "Alex Bell", "Alex Bell and Kit Bell", "Alex Bell and 2 others". */
export function blockName(block: PlannerBlock): string {
  const [first, second, ...rest] = block.members.map(personName);
  if (!first) return "Empty position";
  if (!second) return first;
  return rest.length === 0 ? `${first} and ${second}` : `${first} and ${rest.length + 1} others`;
}

export function people(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

export function positions(count: number): string {
  return count === 1 ? "1 position" : `${count} positions`;
}

export interface Located {
  block: PlannerBlock;
  column: PlannerColumn;
  /** Zero-based place of the block in its column. */
  index: number;
}

export function findBlock(board: PlannerBoard, blockId: string): Located | null {
  for (const column of PLANNER_COLUMNS) {
    const index = board.columns[column].findIndex((b) => b.id === blockId);
    const block = board.columns[column][index];
    if (block) return { block, column, index };
  }
  return null;
}

export function findPerson(
  board: PlannerBoard,
  personId: string,
): (Located & { person: PlannerPerson }) | null {
  for (const column of PLANNER_COLUMNS) {
    for (const [index, block] of board.columns[column].entries()) {
      const person = block.members.find((m) => m.id === personId);
      if (person) return { block, column, index, person };
    }
  }
  return null;
}

/** "Invited, position 2": where a card is, in words. */
export function whereIs(at: Located): string {
  return `${COLUMN_LABEL[at.column]}, position ${at.index + 1}`;
}

export function totals(board: PlannerBoard): { people: number; positions: number } {
  let peopleCount = 0;
  let positionCount = 0;
  for (const column of PLANNER_COLUMNS) {
    peopleCount += countPeople(board.columns[column]);
    positionCount += board.columns[column].length;
  }
  return { people: peopleCount, positions: positionCount };
}

/** Personal view state. Never sent to the server. */
export interface Filters {
  /** A date option id, or null for all weekends. */
  weekend: string | null;
  tag: string | null;
}

export const NO_FILTERS: Filters = { weekend: null, tag: null };

export function isFiltered(filters: Filters): boolean {
  return filters.weekend !== null || filters.tag !== null;
}

/** Both filters must hold for the same person. Only the person's own Yes or Maybe counts. */
export function matches(person: PlannerPerson, filters: Filters): boolean {
  if (filters.tag !== null && !person.tags.includes(filters.tag)) return false;
  if (filters.weekend !== null) {
    const answer = person.answers?.[filters.weekend];
    if (answer !== "yes" && answer !== "maybe") return false;
  }
  return true;
}

export interface Roster {
  /** Confirmed people who match the filters. */
  total: number;
  yes: number;
  maybe: number;
}

export function roster(board: PlannerBoard, filters: Filters): Roster {
  const result: Roster = { total: 0, yes: 0, maybe: 0 };
  for (const block of board.columns.confirmed) {
    for (const person of block.members) {
      if (!matches(person, filters)) continue;
      result.total += 1;
      const answer = filters.weekend ? person.answers?.[filters.weekend] : undefined;
      if (answer === "yes") result.yes += 1;
      if (answer === "maybe") result.maybe += 1;
    }
  }
  return result;
}

export function weekendLabel(board: PlannerBoard, optionId: string): string {
  const option = board.options.find((o) => o.id === optionId);
  return option ? shortDateLabel(option.startDate) : "that weekend";
}

/** Comma-separated text to a clean tag list: trimmed, no blanks, no repeats. */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of text.split(",")) {
    const tag = part.trim().replace(/\s+/g, " ");
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

/**
 * Where a block would land. `others` is the destination column without the moving block;
 * position n (from 1) puts it directly above `others[n - 1]`, and past the end is the bottom.
 */
export function destination(
  board: PlannerBoard,
  blockId: string,
  column: PlannerColumn,
): PlannerBlock[] {
  return board.columns[column].filter((b) => b.id !== blockId);
}
