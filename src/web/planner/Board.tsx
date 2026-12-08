import { useState } from "react";
import {
  countPeople,
  PLANNER_COLUMNS,
  type PlannerBoard,
  type PlannerColumn,
} from "../../shared/planner-api";
import { Icon } from "../components/Icon";
import { BlockCard, CapacityLine } from "./cards";
import {
  COLUMN_LABEL,
  destination,
  type Filters,
  isFiltered,
  matches,
  people,
  positions,
} from "./model";

interface BoardProps {
  board: PlannerBoard;
  filters: Filters;
  /** The column shown at phone size, where the other two sit behind tabs. */
  activeColumn: PlannerColumn;
  pending: ReadonlySet<string>;
  /** Dragging is for wide screens with no filter on; every move also has a button. */
  canDrag: boolean;
  onOpenPerson: (personId: string) => void;
  onMoveTo: (blockId: string) => void;
  onStep: (blockId: string, direction: "up" | "down") => void;
  onDrop: (blockId: string, column: PlannerColumn, beforeBlockId: string | null) => void;
  onEditCap: () => void;
}

interface DropTarget {
  column: PlannerColumn;
  beforeBlockId: string | null;
}

const COLUMN_HINT: Record<PlannerColumn, string> = {
  proposed: "Being considered",
  invited: "Given the link, or signed up",
  confirmed: "Confirmed by hand",
};

export function Board(props: BoardProps) {
  const { board, filters, pending, canDrag } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  const filtered = isFiltered(filters);

  const endDrag = () => {
    setDragId(null);
    setOver(null);
  };
  const hover = (column: PlannerColumn, beforeBlockId: string | null) => {
    if (!dragId || beforeBlockId === dragId) return;
    setOver((current) =>
      current?.column === column && current.beforeBlockId === beforeBlockId
        ? current
        : { column, beforeBlockId },
    );
  };
  const drop = (column: PlannerColumn, beforeBlockId: string | null) => {
    const blockId = dragId;
    endDrag();
    if (blockId && beforeBlockId !== blockId) props.onDrop(blockId, column, beforeBlockId);
  };
  /** What a drop would do, in words: the destination is named before anything is saved. */
  const dropText = (column: PlannerColumn, beforeBlockId: string | null) => {
    if (!dragId) return "";
    const others = destination(board, dragId, column);
    const index = beforeBlockId ? others.findIndex((b) => b.id === beforeBlockId) : others.length;
    const verb = column === "confirmed" ? "Confirm here" : "Move here";
    return `${verb} · ${COLUMN_LABEL[column]}, position ${index + 1}`;
  };

  return (
    <div className="pl-board">
      {PLANNER_COLUMNS.map((column) => {
        const blocks = board.columns[column];
        const count = countPeople(blocks);
        const showLine = column === "confirmed" && !filtered;
        let before = 0;
        const cards = blocks.map((block, index) => {
          const start = before;
          before += block.members.length;
          if (filtered && !block.members.some((m) => matches(m, filters))) return null;
          // The line follows the cap-th person, wherever that falls, even inside a group.
          const within = board.cap - start;
          const cutAfter = showLine && within >= 1 && within <= block.members.length ? within : 0;
          const lastMember = cutAfter === block.members.length;
          return [
            <BlockCard
              key={block.id}
              block={block}
              rank={index + 1}
              isFirst={index === 0}
              isLast={index === blocks.length - 1}
              options={board.options}
              filters={filters}
              saving={pending.has(block.id)}
              canDrag={canDrag}
              dragging={dragId === block.id}
              dropLabel={
                over?.column === column && over.beforeBlockId === block.id
                  ? dropText(column, block.id)
                  : null
              }
              cutAfter={lastMember ? 0 : cutAfter}
              cap={board.cap}
              onOpenPerson={props.onOpenPerson}
              onMoveTo={props.onMoveTo}
              onStep={props.onStep}
              // Deferred: changing the page inside dragstart makes the browser cancel the drag.
              onDragStart={(id) => window.setTimeout(() => setDragId(id), 0)}
              onDragEnd={endDrag}
              onDragOverBlock={hover}
              onDropOnBlock={drop}
            />,
            lastMember && (
              <li key={`${block.id}-cap`} className="pl-cut-row">
                <CapacityLine cap={board.cap} />
              </li>
            ),
          ];
        });
        const visible = cards.some((card) => card !== null);
        const overEnd = over?.column === column && over.beforeBlockId === null;
        return (
          <section
            key={column}
            className={`pl-column ${column === props.activeColumn ? "active" : ""}`}
            aria-label={COLUMN_LABEL[column]}
          >
            <div className="pl-column-head">
              <div>
                <h2>{COLUMN_LABEL[column]}</h2>
                <p>
                  {column === "confirmed"
                    ? `${count} of ${board.cap} people`
                    : `${people(count)} · ${positions(blocks.length)}`}
                </p>
                <p>{COLUMN_HINT[column]}</p>
              </div>
              {column === "confirmed" && (
                <button
                  type="button"
                  className="pl-cap-button"
                  aria-label={`Change the capacity guide, now ${people(board.cap)}`}
                  onClick={props.onEditCap}
                >
                  Cap {board.cap} <Icon name="edit" size={12} />
                </button>
              )}
            </div>
            <ol
              className={`pl-stack ${dragId ? "dragging" : ""}`}
              aria-label={`${COLUMN_LABEL[column]}, in rank order`}
              onDragOver={(event) => {
                if (!dragId) return;
                event.preventDefault();
                hover(column, null);
              }}
              onDrop={(event) => {
                if (!dragId) return;
                event.preventDefault();
                drop(column, null);
              }}
            >
              {cards}
              {!visible && (
                <li className="pl-empty">
                  {filtered ? "No matching people" : "No people here yet"}
                </li>
              )}
              {dragId && (
                <li className={`pl-drop-slot ${overEnd ? "over" : ""}`}>
                  {dropText(column, null)}
                </li>
              )}
            </ol>
            {showLine && count < board.cap && (
              <>
                <p className="pl-cap-empty">
                  {board.cap - count === 1
                    ? "1 place below the cap remains"
                    : `${board.cap - count} places below the cap remain`}
                </p>
                <CapacityLine cap={board.cap} />
              </>
            )}
            {column === "confirmed" && filtered && (
              <p className="pl-cap-note">The capacity line shows in the unfiltered view.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
