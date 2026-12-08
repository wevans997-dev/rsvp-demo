import { randomInt, randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  PLANNER_COLUMNS,
  type PlannerBlock,
  type PlannerBoard,
  type PlannerColumn,
  type PlannerOk,
  type PlannerPerson,
} from "../src/shared/planner-api";
import { call, dialog } from "./admin-helpers";

/** Set-up and locators shared by the planner tests. */

/** Fictional, and unique per call so tests never share a card. */
export const cardName = (prefix: string) => `${prefix} Plan${randomInt(10_000, 100_000)}`;

export interface Found {
  person: PlannerPerson;
  block: PlannerBlock;
  column: PlannerColumn;
  index: number;
}

export function find(board: PlannerBoard, name: string): Found | null {
  for (const column of PLANNER_COLUMNS) {
    for (const [index, block] of board.columns[column].entries()) {
      const person = block.members.find((m) => m.name === name);
      if (person) return { person, block, column, index };
    }
  }
  return null;
}

export function mustFind(board: PlannerBoard, name: string): Found {
  const found = find(board, name);
  if (!found) throw new Error("A test card is missing from the board");
  return found;
}

export const getBoard = (owner: Page) => call<PlannerBoard>(owner, "GET", "/planner");

/** Set-up through the API, so each test spends its clicks on what it is about. */
export async function addCard(
  owner: Page,
  name: string,
  extra: { phone?: string; tags?: string[]; note?: string } = {},
) {
  await call<PlannerOk>(owner, "POST", "/planner/people", {
    operationId: randomUUID(),
    name,
    ...extra,
  });
}

export async function moveCard(
  owner: Page,
  name: string,
  toColumn: PlannerColumn,
  position: "top" | "end" = "end",
) {
  const board = await getBoard(owner);
  const { block } = mustFind(board, name);
  const first = board.columns[toColumn].find((b) => b.id !== block.id);
  await call<PlannerOk>(owner, "POST", "/planner/move", {
    operationId: randomUUID(),
    blockId: block.id,
    blockVersion: block.version,
    toColumn,
    beforeBlockId: position === "top" ? (first?.id ?? null) : null,
  });
}

export async function lockCards(owner: Page, name: string, otherName: string) {
  const board = await getBoard(owner);
  const a = mustFind(board, name).block;
  const b = mustFind(board, otherName).block;
  await call<PlannerOk>(owner, "POST", "/planner/lock", {
    operationId: randomUUID(),
    blockId: a.id,
    blockVersion: a.version,
    otherBlockId: b.id,
    otherBlockVersion: b.version,
  });
}

export async function setCap(owner: Page, cap: number) {
  await call<PlannerOk>(owner, "PUT", "/planner/cap", { operationId: randomUUID(), cap });
}

/** Removes the cards a test added. Cards that belong to a guest go when the guest does. */
export async function removeCards(owner: Page, names: string[]) {
  for (const name of names) {
    const found = find(await getBoard(owner), name);
    if (!found || found.person.signedUp) continue;
    await call(
      owner,
      "DELETE",
      `/planner/people/${found.person.id}?version=${found.person.version}&operationId=${randomUUID()}`,
    );
  }
}

export async function openPlanner(page: Page) {
  await page.goto("/admin/invite-planner");
  await expect(page.getByRole("heading", { level: 1, name: "Invite planner." })).toBeVisible();
}

export const tab = (page: Page, column: string) =>
  page.getByRole("group", { name: "Column to show" }).getByRole("button", { name: column });
export const columnOf = (page: Page, column: string) => page.getByRole("region", { name: column });
/** A block on the board, by any member's name. */
export const card = (page: Page, name: string) =>
  page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: `${name}, details` }) });
export const filter = (page: Page, name: string) =>
  page.getByRole("combobox", { name, exact: true });
export const result = (page: Page) => page.locator(".pl-toast");

export async function openDetails(page: Page, name: string): Promise<Locator> {
  await page.getByRole("button", { name: `${name}, details` }).click();
  const drawer = dialog(page).filter({ has: page.getByRole("heading", { name }) });
  await expect(drawer).toBeVisible();
  return drawer;
}
