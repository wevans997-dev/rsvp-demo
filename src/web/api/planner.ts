import type {
  AddPersonRequest,
  ApprovePlusOneRequest,
  CapRequest,
  DeclineRequest,
  EditPersonRequest,
  LockRequest,
  MoveRequest,
  PlannerBoard,
  PlannerBoardResponse,
  PlannerHistoryResponse,
  PlannerOk,
  ReconcilePlusOneRequest,
  UndoRequest,
  UnlockRequest,
} from "../../shared/planner-api";
import { ApiFailure, failureCode, request } from "./client";

/**
 * How a planner change ended. Every answer that carries the saved board says so, so the
 * page can show what is saved now whether or not the change went through.
 */
export type Outcome =
  | { kind: "ok"; board: PlannerBoard }
  /** Someone else changed the card or block first. Nothing was saved. */
  | { kind: "conflict"; board: PlannerBoard }
  | { kind: "phone_required"; board: PlannerBoard; personIds: string[] }
  | { kind: "duplicate_phone"; board: PlannerBoard; personIds: string[] }
  | { kind: "nothing_to_undo" }
  /** No answer arrived. Safe to send again with the same operation id. */
  | { kind: "network" }
  | { kind: "invalid"; fields: Record<string, string> }
  | { kind: "gone" }
  | { kind: "forbidden" }
  | { kind: "error" };

function isBoard(value: unknown): value is PlannerBoard {
  return typeof value === "object" && value !== null && "columns" in value && "revision" in value;
}

function problem(error: unknown): Outcome {
  const code = failureCode(error);
  const payload: unknown = error instanceof ApiFailure ? error.payload : null;
  const body = typeof payload === "object" && payload !== null ? payload : {};
  const board = "board" in body && isBoard(body.board) ? body.board : null;
  const personIds =
    "personIds" in body && Array.isArray(body.personIds)
      ? body.personIds.filter((id): id is string => typeof id === "string")
      : [];
  if (code === "network") return { kind: "network" };
  if (code === "forbidden") return { kind: "forbidden" };
  if (code === "nothing_to_undo") return { kind: "nothing_to_undo" };
  if (code === "not_found") return { kind: "gone" };
  if (code === "validation_failed" || code === "invalid_phone") {
    const fields = error instanceof ApiFailure ? error.fields : {};
    return { kind: "invalid", fields: code === "invalid_phone" ? { phone: code } : fields };
  }
  if (board && (code === "conflict" || code === "phone_required" || code === "duplicate_phone")) {
    return code === "conflict" ? { kind: code, board } : { kind: code, board, personIds };
  }
  return { kind: "error" };
}

async function change(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: object,
): Promise<Outcome> {
  try {
    const response = await request<PlannerOk>(method, path, body);
    return { kind: "ok", board: response.board };
  } catch (error) {
    return problem(error);
  }
}

const id = encodeURIComponent;

/** Every call needs the owner or a super admin; anyone else gets 403 and no data. */
export const plannerApi = {
  board: (since?: number) =>
    request<PlannerBoardResponse>(
      "GET",
      since === undefined ? "/planner" : `/planner?since=${since}`,
    ),
  history: () => request<PlannerHistoryResponse>("GET", "/planner/history"),
  addPerson: (body: AddPersonRequest) => change("POST", "/planner/people", body),
  editPerson: (personId: string, body: EditPersonRequest) =>
    change("PUT", `/planner/people/${id(personId)}`, body),
  removePerson: (personId: string, version: number, operationId: string) =>
    change(
      "DELETE",
      `/planner/people/${id(personId)}?version=${version}&operationId=${id(operationId)}`,
    ),
  move: (body: MoveRequest) => change("POST", "/planner/move", body),
  lock: (body: LockRequest) => change("POST", "/planner/lock", body),
  unlock: (body: UnlockRequest) => change("POST", "/planner/unlock", body),
  decline: (body: DeclineRequest) => change("POST", "/planner/decline", body),
  setCap: (body: CapRequest) => change("PUT", "/planner/cap", body),
  undo: (body: UndoRequest) => change("POST", "/planner/undo", body),
  approvePlusOne: (body: ApprovePlusOneRequest) =>
    change("POST", "/planner/plus-ones/approve", body),
  reconcilePlusOne: (body: ReconcilePlusOneRequest) =>
    change("POST", "/planner/plus-ones/reconcile", body),
};
