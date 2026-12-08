import type { DateOption } from "../../shared/api";
import {
  type PlannerBlock,
  type PlannerColumn,
  type PlannerPerson,
  shortDateLabel,
} from "../../shared/planner-api";
import { dayParts } from "../admin/data";
import { Icon } from "../components/Icon";
import {
  ANSWER_TEXT,
  awaitsOwnReplies,
  blockName,
  type Filters,
  isFiltered,
  matches,
  outOfDateLabel,
  personName,
} from "./model";

const MAX_TAGS = 2;

interface StripProps {
  options: DateOption[];
  /** The person's own answers. A missing key is "not answered", never "no". */
  answers: Record<string, string>;
}

/** One labelled reply per weekend. The words carry the meaning; colour only repeats it. */
export function AvailabilityStrip({ options, answers }: StripProps) {
  if (options.length === 0) return null;
  return (
    <ul
      className="pl-avail"
      aria-label="Availability"
      style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 4)}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const answer = answers[option.id];
        const state = answer === "yes" || answer === "maybe" || answer === "no" ? answer : "none";
        return (
          <li key={option.id} className={`pl-answer ${state}`}>
            <b>{shortDateLabel(option.startDate)}</b> {ANSWER_TEXT[state]}
          </li>
        );
      })}
    </ul>
  );
}

export function CapacityLine({ cap }: { cap: number }) {
  return (
    <div className="pl-cut">
      <Icon name="scissors" size={12} />
      Capacity · {cap} {cap === 1 ? "person" : "people"}
    </div>
  );
}

interface PersonProps {
  person: PlannerPerson;
  column: PlannerColumn;
  /** Shown beside the name for a single card; a group shows it in its header. */
  rank: number | null;
  options: DateOption[];
  filters: Filters;
  onOpen: (personId: string) => void;
}

export function PersonCard({ person, column, rank, options, filters, onOpen }: PersonProps) {
  const name = personName(person);
  const context = isFiltered(filters) && !matches(person, filters);
  const weekend = filters.weekend ? options.find((o) => o.id === filters.weekend) : undefined;
  const weekendAnswer = weekend ? person.answers?.[weekend.id] : undefined;
  const ownReplies = awaitsOwnReplies(person);
  const outOfDate = outOfDateLabel(person);
  return (
    <div className={`pl-person ${context ? "context" : ""}`}>
      <div className="pl-name-row">
        {rank !== null && <span className="pl-rank">{rank}</span>}
        <button
          type="button"
          className="pl-name"
          aria-label={`${name}, details`}
          onClick={() => onOpen(person.id)}
        >
          {name}
        </button>
        {person.isYou && <span className="pl-you">You</span>}
        {person.note && (
          <span className="pl-note-flag">
            <Icon name="note" size={16} />
            <span className="sr-only">Has a private note</span>
          </span>
        )}
      </div>
      {person.plusOneOf && (
        <p className={`pl-relationship ${rank === null ? "flush" : ""}`}>
          Approved +1 · {person.plusOneOf.hostName}
        </p>
      )}
      <p className={`pl-meta ${rank === null ? "flush" : ""}`}>
        {person.signedUp ? (
          <span className="signed">
            <Icon name="check" size={12} /> Signed up
          </span>
        ) : person.phone ? (
          <>
            <Icon name="phone" size={12} /> Phone added
          </>
        ) : (
          <>
            <Icon name="phoneOff" size={12} /> No phone yet
          </>
        )}
      </p>
      {context && <p className="pl-roster-label">Group context · not a match</p>}
      {(person.declinedAt || person.unexpectedSignup || person.needsReview || outOfDate) && (
        <p className="pl-markers">
          {outOfDate && <span className="pl-badge outdated">{outOfDate}</span>}
          {person.declinedAt && (
            <span className="pl-badge declined">Declined · {dayParts(person.declinedAt).day}</span>
          )}
          {person.unexpectedSignup && (
            <span className="pl-badge unexpected">Unexpected sign-up</span>
          )}
          {person.needsReview && <span className="pl-badge review">Needs review</span>}
        </p>
      )}
      {column === "confirmed" && person.confirmedByName && (
        <p className="pl-manual">Confirmed by {person.confirmedByName}</p>
      )}
      {ownReplies && <p className="pl-own-replies">Not answered · own replies required</p>}
      {(person.signedUp || ownReplies) &&
        (weekend ? (
          <p className="pl-roster-label">
            {shortDateLabel(weekend.startDate)} · {ANSWER_TEXT[weekendAnswer ?? "none"]}
          </p>
        ) : (
          <AvailabilityStrip options={options} answers={person.answers ?? {}} />
        ))}
      {person.tags.length > 0 && (
        <ul className="pl-tags" aria-label="Tags">
          {person.tags.slice(0, MAX_TAGS).map((tag) => (
            <li key={tag} className="pl-tag">
              {tag}
            </li>
          ))}
          {person.tags.length > MAX_TAGS && (
            <li className="pl-tag">
              +{person.tags.length - MAX_TAGS}
              <span className="sr-only"> more</span>
            </li>
          )}
        </ul>
      )}
      {person.pendingPlusOne && (
        <div className="pl-request">
          Pending +1 request
          <strong>{person.pendingPlusOne.name}</strong>
          <span>{person.pendingPlusOne.phone ? "Number given" : "No number given"}</span>
          <span className="pl-request-note">Not counted until approved</span>
        </div>
      )}
    </div>
  );
}

export interface BlockActions {
  onOpenPerson: (personId: string) => void;
  onMoveTo: (blockId: string) => void;
  onStep: (blockId: string, direction: "up" | "down") => void;
  onDragStart: (blockId: string) => void;
  onDragEnd: () => void;
  onDragOverBlock: (column: PlannerColumn, blockId: string) => void;
  onDropOnBlock: (column: PlannerColumn, blockId: string) => void;
}

interface BlockProps extends BlockActions {
  block: PlannerBlock;
  /** Position in the column, from 1. Stays the global position while a filter is on. */
  rank: number;
  isFirst: boolean;
  isLast: boolean;
  options: DateOption[];
  filters: Filters;
  saving: boolean;
  canDrag: boolean;
  dragging: boolean;
  /** Text for the insertion marker when a dragged block would land above this one. */
  dropLabel: string | null;
  /** Draw the capacity line after this many members (0 means not inside this block). */
  cutAfter: number;
  cap: number;
}

/** One position: a single person, or a locked group that ranks and moves as one. */
export function BlockCard(props: BlockProps) {
  const { block, rank, options, filters, saving, canDrag, dragging, dropLabel } = props;
  const group = block.members.length > 1;
  const name = blockName(block);
  const filtered = isFiltered(filters);
  const classes = ["pl-entry", group && "group", saving && "saving", dragging && "dragging"];
  return (
    <li
      className={classes.filter(Boolean).join(" ")}
      aria-label={`Position ${rank}, ${name}`}
      aria-busy={saving || undefined}
      draggable={canDrag && !saving}
      data-drop-label={dropLabel ?? undefined}
      onDragStart={(event) => {
        // The payload is a fixed word: names and numbers never go on the clipboard.
        event.dataTransfer.setData("text/plain", "planner-block");
        event.dataTransfer.effectAllowed = "move";
        props.onDragStart(block.id);
      }}
      onDragEnd={props.onDragEnd}
      onDragOver={(event) => {
        if (!canDrag) return;
        event.preventDefault();
        event.stopPropagation();
        props.onDragOverBlock(block.column, block.id);
      }}
      onDrop={(event) => {
        if (!canDrag) return;
        event.preventDefault();
        event.stopPropagation();
        props.onDropOnBlock(block.column, block.id);
      }}
    >
      {group && (
        <div className="pl-group-head">
          <span>
            {rank} <Icon name="lock" size={12} /> Locked group
          </span>
          <span>{block.members.length} people</span>
        </div>
      )}
      {block.members.map((person, i) => (
        <div key={person.id} className="pl-member">
          <PersonCard
            person={person}
            column={block.column}
            rank={group ? null : rank}
            options={options}
            filters={filters}
            onOpen={props.onOpenPerson}
          />
          {props.cutAfter === i + 1 && <CapacityLine cap={props.cap} />}
        </div>
      ))}
      <div className="pl-entry-foot">
        <span className="pl-grip">
          {saving ? (
            <span role="status">Saving…</span>
          ) : (
            <>
              <span className="pl-grip-icon" aria-hidden="true">
                <Icon name="grip" size={16} />
              </span>
              {group && "Move together"}
            </>
          )}
        </span>
        <button
          type="button"
          className="pl-move"
          aria-label={`Move ${name} to…`}
          disabled={saving}
          onClick={() => props.onMoveTo(block.id)}
        >
          Move to <Icon name="chevron" size={12} />
        </button>
        <span className="pl-arrows">
          <button
            type="button"
            aria-label={`Move ${name} up`}
            disabled={saving || filtered || props.isFirst}
            onClick={() => props.onStep(block.id, "up")}
          >
            <Icon name="up" size={14} />
          </button>
          <button
            type="button"
            aria-label={`Move ${name} down`}
            disabled={saving || filtered || props.isLast}
            onClick={() => props.onStep(block.id, "down")}
          >
            <Icon name="down" size={14} />
          </button>
        </span>
      </div>
    </li>
  );
}
