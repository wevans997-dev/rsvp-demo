import { randomInt, randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { DetailsRequest } from "../src/shared/api";
import {
  type ApprovePlusOneRequest,
  countPeople,
  type PlannerOk,
  shortDateLabel,
} from "../src/shared/planner-api";
import { call, createGuest, dialog, ownerPage, removeGuest, type TestGuest } from "./admin-helpers";
import { expectNoSidewaysScroll, uniquePhone } from "./helpers";
import {
  addCard,
  card,
  cardName,
  columnOf,
  filter,
  find,
  getBoard,
  moveCard,
  mustFind,
  openDetails,
  openPlanner,
  removeCards,
  result,
  tab,
} from "./planner-helpers";
import { resetRateLimits } from "./rate-limits";

test.beforeEach(() => resetRateLimits());
test.afterAll(() => resetRateLimits());

interface PlusOne {
  name: string;
  phone: string;
}

/** The guest asks for a plus-one on their own form. Fictional, and unique per call. */
async function requestPlusOne(guest: TestGuest, phone = uniquePhone().e164): Promise<PlusOne> {
  const plusOneFirstName = "Plusy";
  const plusOneLastName = `One${randomInt(10_000, 100_000)}`;
  const body: DetailsRequest = {
    ...guest.person,
    onSignal: false,
    wantsPlusOne: true,
    plusOneFirstName,
    plusOneLastName,
    plusOnePhone: phone,
    consent: true,
  };
  await call(guest.page, "PUT", "/me/details", body);
  return { name: `${plusOneFirstName} ${plusOneLastName}`, phone };
}

/** Approval as set-up, for tests that are about what happens afterwards. */
async function approve(owner: Page, hostName: string) {
  const host = mustFind(await getBoard(owner), hostName);
  const request = host.person.pendingPlusOne;
  if (!request) throw new Error("The test host has no pending request");
  const body: ApprovePlusOneRequest = {
    operationId: randomUUID(),
    hostPersonId: host.person.id,
    hostBlockVersion: host.block.version,
    requestKey: request.requestKey,
    ...(host.column === "confirmed" && { confirm: true }),
  };
  await call<PlannerOk>(owner, "POST", "/planner/plus-ones/approve", body);
}

/** One person's part of a card, which for a group is not the whole block. */
const personOn = (page: Page, name: string) =>
  page
    .locator(".pl-person")
    .filter({ has: page.getByRole("button", { name: `${name}, details` }) });

async function reviewRequest(owner: Page, hostName: string) {
  const drawer = await openDetails(owner, hostName);
  await drawer
    .getByRole("region", { name: "Pending +1 request" })
    .getByRole("button", { name: "Review request" })
    .click();
  const review = dialog(owner).last();
  await expect(review.getByText(`Requested by ${hostName}.`)).toBeVisible();
  return review;
}

test("a pending request shows on the host, can be kept pending, and is approved into a locked card", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  let plusOne: PlusOne | null = null;
  try {
    plusOne = await requestPlusOne(guest);
    const before = await getBoard(owner);
    await openPlanner(owner);
    await tab(owner, "Invited").click();

    const host = card(owner, guest.name);
    await expect(host).toContainText("Pending +1 request");
    await expect(host).toContainText(plusOne.name);
    await expect(host).toContainText("Number given");
    await expect(host).toContainText("Not counted until approved");

    const drawer = await openDetails(owner, guest.name);
    const panel = drawer.getByRole("region", { name: "Pending +1 request" });
    await expect(panel).toContainText(plusOne.name);
    await expect(panel).toContainText(plusOne.phone.slice(-4));
    await panel.getByRole("button", { name: "Review request" }).click();

    // The host is in Invited, so nothing here offers to confirm anyone.
    const review = dialog(owner).last();
    await expect(review.getByRole("heading", { name: `Approve ${plusOne.name}?` })).toBeVisible();
    await expect(review).toContainText(plusOne.phone.slice(-4));
    await expect(review).toContainText("locked to");
    await expect(review.getByRole("button", { name: /confirm/i })).toHaveCount(0);

    await review.getByRole("button", { name: "Keep pending" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    const kept = await getBoard(owner);
    expect(kept.revision).toBe(before.revision);
    expect(find(kept, plusOne.name)).toBeNull();
    expect(mustFind(kept, guest.name).person.pendingPlusOne?.name).toBe(plusOne.name);

    await panel.getByRole("button", { name: "Review request" }).click();
    await dialog(owner).last().getByRole("button", { name: "Approve +1", exact: true }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(result(owner)).toContainText(`${plusOne.name} approved as ${guest.name}’s +1`);
    await expect(panel).toHaveCount(0);
    await owner.keyboard.press("Escape");
    await expect(dialog(owner)).toHaveCount(0);

    // Their own card, locked to the host, with no answers of anyone's.
    await expect(host).toContainText("Locked group");
    await expect(host).not.toContainText("Pending +1 request");
    const theirs = personOn(owner, plusOne.name);
    await expect(theirs).toContainText(`Approved +1 · ${guest.name}`);
    await expect(theirs).toContainText("Not answered · own replies required");
    const replies = theirs.getByRole("list", { name: "Availability" }).getByRole("listitem");
    expect(await replies.count()).toBeGreaterThan(0);
    for (const reply of await replies.all()) await expect(reply).toContainText("Not answered");

    const after = await getBoard(owner);
    const created = mustFind(after, plusOne.name);
    expect(created.column).toBe("invited");
    expect(created.block.id).toBe(mustFind(after, guest.name).block.id);
    expect(created.person.answers).toBeNull();
    expect(created.person.confirmedAt).toBeNull();
    expect(countPeople(after.columns.confirmed)).toBe(countPeople(before.columns.confirmed));

    const details = await openDetails(owner, plusOne.name);
    await expect(details).toContainText(`Approved +1 · ${guest.name}`);
    await expect(details).toContainText("own replies required");
  } finally {
    if (plusOne) await removeCards(owner, [plusOne.name]);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("an approval from an out-of-date dialog creates nobody and shows the current request", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  const names: string[] = [];
  try {
    const first = await requestPlusOne(guest);
    names.push(first.name);
    await openPlanner(owner);
    await tab(owner, "Invited").click();
    const review = await reviewRequest(owner, guest.name);
    // Hold back the refresh, so the dialog is still showing the first request when it is sent.
    await owner.route(/\/api\/planner\?since=/, (route) => route.abort());
    const second = await requestPlusOne(guest);
    names.push(second.name);

    await review.getByRole("button", { name: "Approve +1", exact: true }).click();
    await expect(review.getByText("The request or the group changed.")).toBeVisible();
    await expect(review).toContainText("Nothing was approved.");
    await expect(review.getByRole("heading", { name: `Approve ${second.name}?` })).toBeVisible();
    expect(find(await getBoard(owner), first.name)).toBeNull();

    await review.getByRole("button", { name: "Approve +1", exact: true }).click();
    await expect(dialog(owner)).toHaveCount(1);
    const board = await getBoard(owner);
    expect(find(board, first.name)).toBeNull();
    expect(mustFind(board, second.name).person.plusOneOf?.approved.phone).toBe(second.phone);
  } finally {
    await removeCards(owner, names);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("approving for a confirmed host says so, confirms the plus-one and raises the count", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  let plusOne: PlusOne | null = null;
  try {
    plusOne = await requestPlusOne(guest);
    await moveCard(owner, guest.name, "confirmed");
    const before = countPeople((await getBoard(owner)).columns.confirmed);
    await openPlanner(owner);
    await tab(owner, "Confirmed").click();

    const review = await reviewRequest(owner, guest.name);
    await expect(review).toContainText("This confirms the plus-one");
    await expect(review.getByRole("button", { name: "Approve +1", exact: true })).toHaveCount(0);
    await expect(review.getByRole("button", { name: "Keep pending" })).toBeVisible();
    await review.getByRole("button", { name: "Approve & confirm +1" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(result(owner)).toContainText(`${plusOne.name} approved and confirmed`);
    await owner.keyboard.press("Escape");

    await expect(tab(owner, "Confirmed")).toContainText(`${before + 1} people`);
    const theirs = personOn(owner, plusOne.name);
    await expect(theirs).toContainText(`Approved +1 · ${guest.name}`);
    await expect(theirs).toContainText("Confirmed by");
    const after = await getBoard(owner);
    const created = mustFind(after, plusOne.name);
    expect(created.column).toBe("confirmed");
    expect(created.person.confirmedAt).not.toBeNull();
    expect(created.person.answers).toBeNull();
    expect(countPeople(after.columns.confirmed)).toBe(before + 1);
  } finally {
    if (plusOne) await removeCards(owner, [plusOne.name]);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a number that is already on a card can be linked as the plus-one where it stands", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  const existing = cardName("Already");
  const phone = uniquePhone().e164;
  try {
    await addCard(owner, existing, { phone });
    await requestPlusOne(guest, phone);
    await openPlanner(owner);
    await tab(owner, "Invited").click();

    const review = await reviewRequest(owner, guest.name);
    await review.getByRole("button", { name: "Approve +1", exact: true }).click();
    await expect(review.getByText(`${existing}’s card`).first()).toBeVisible();
    await expect(review).toContainText("already has this number");
    await expect(review).toContainText("does not move, group or confirm anyone");
    expect(mustFind(await getBoard(owner), existing).person.plusOneOf).toBeNull();

    await review.getByRole("button", { name: "Use that card as their +1" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(result(owner)).toContainText(`${existing}’s card is now marked as`);
    await owner.keyboard.press("Escape");

    const board = await getBoard(owner);
    const linked = mustFind(board, existing);
    const host = mustFind(board, guest.name);
    expect(linked.person.plusOneOf?.hostPersonId).toBe(host.person.id);
    expect(linked.column).toBe("proposed");
    expect(linked.block.members).toHaveLength(1);
    expect(host.person.pendingPlusOne).toBeNull();
    expect(host.block.members).toHaveLength(1);
    await tab(owner, "Proposed").click();
    await expect(card(owner, existing)).toContainText(`Approved +1 · ${guest.name}`);
  } finally {
    await removeCards(owner, [existing]);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a request the host changed is flagged, compared and applied only on request", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  const names: string[] = [];
  try {
    const plusOne = await requestPlusOne(guest);
    names.push(plusOne.name);
    await approve(owner, guest.name);

    const renamed = plusOne.name.replace("Plusy", "Renamed");
    names.push(renamed);
    await guest.page.goto("/guest/details");
    await guest.page.getByLabel("Plus-one first name").fill("Renamed");
    await guest.page.getByRole("button", { name: "Save changes" }).click();
    await expect(guest.page).toHaveURL(/\/guest$/);

    await openPlanner(owner);
    await tab(owner, "Invited").click();
    // Nothing was renamed for them, and the host has no second request.
    await expect(personOn(owner, plusOne.name)).toContainText("Request changed");
    await expect(card(owner, guest.name)).not.toContainText("Pending +1 request");

    const drawer = await openDetails(owner, plusOne.name);
    const compare = drawer.getByRole("region", { name: "Plus-one request review" });
    await expect(compare).toContainText(plusOne.name);
    await expect(compare).toContainText(renamed);
    await expect(compare.getByRole("button", { name: "Keep card as it is" })).toBeVisible();
    await expect(compare.getByRole("button", { name: "Remove the +1 link" })).toBeVisible();
    // The narrowest phone: the comparison and its actions wrap rather than push sideways.
    await owner.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(owner);
    await compare.getByRole("button", { name: "Update card to match" }).click();

    const confirm = dialog(owner).last();
    await expectNoSidewaysScroll(owner);
    await expect(confirm).toContainText(renamed);
    await expect(confirm).toContainText("Nobody is moved, unlocked, unconfirmed or deleted.");
    await confirm.getByRole("button", { name: "Update card to match" }).click();
    await expect(dialog(owner)).toHaveCount(0);

    const theirs = personOn(owner, renamed);
    await expect(theirs).toContainText(`Approved +1 · ${guest.name}`);
    await expect(theirs).not.toContainText("Request changed");
    await expectNoSidewaysScroll(owner);
    const board = await getBoard(owner);
    expect(find(board, plusOne.name)).toBeNull();
    const updated = mustFind(board, renamed);
    expect(updated.person.plusOneOf?.status).toBe("current");
    expect(updated.block.id).toBe(mustFind(board, guest.name).block.id);
  } finally {
    await removeCards(owner, names);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a request the host removed is flagged, and keeping the card clears the marker", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  let plusOne: PlusOne | null = null;
  try {
    plusOne = await requestPlusOne(guest);
    await approve(owner, guest.name);

    await guest.page.goto("/guest/details");
    await guest.page.getByLabel("Request a plus-one?").selectOption("no");
    await guest.page.getByRole("button", { name: "Save changes" }).click();
    await expect(guest.page).toHaveURL(/\/guest$/);

    await openPlanner(owner);
    await tab(owner, "Invited").click();
    const theirs = personOn(owner, plusOne.name);
    await expect(theirs).toContainText("Request removed");

    const drawer = await openDetails(owner, plusOne.name);
    const compare = drawer.getByRole("region", { name: "Plus-one request review" });
    await expect(compare).toContainText("No plus-one requested");
    await expect(compare.getByRole("button", { name: "Update card to match" })).toHaveCount(0);
    await expect(compare.getByRole("button", { name: "Remove the +1 link" })).toBeVisible();
    await compare.getByRole("button", { name: "Keep card as it is" }).click();

    const confirm = dialog(owner).last();
    await expect(confirm).toContainText("Nobody is moved, unlocked, unconfirmed or deleted.");
    await confirm.getByRole("button", { name: "Keep card as it is" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(compare).toHaveCount(0);
    await owner.keyboard.press("Escape");

    await expect(theirs).not.toContainText("Request removed");
    await expect(theirs).toContainText(`Approved +1 · ${guest.name}`);
    const board = await getBoard(owner);
    const kept = mustFind(board, plusOne.name);
    expect(kept.person.plusOneOf?.status).toBe("current");
    expect(kept.block.id).toBe(mustFind(board, guest.name).block.id);
  } finally {
    if (plusOne) await removeCards(owner, [plusOne.name]);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a plus-one who has not signed up is never counted in a weekend filter", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser, ["Yes"]);
  const tag = `t${randomInt(10_000, 100_000)}`;
  let plusOne: PlusOne | null = null;
  try {
    plusOne = await requestPlusOne(guest);
    await moveCard(owner, guest.name, "confirmed");
    await approve(owner, guest.name);
    for (const name of [guest.name, plusOne.name]) {
      const { person } = mustFind(await getBoard(owner), name);
      await call(owner, "PUT", `/planner/people/${person.id}`, {
        operationId: randomUUID(),
        version: person.version,
        tags: [tag],
      });
    }
    const [option] = (await getBoard(owner)).options;
    if (!option) throw new Error("The local database has no date options");
    const label = shortDateLabel(option.startDate);

    await openPlanner(owner);
    await tab(owner, "Confirmed").click();
    await filter(owner, "Tag").selectOption(tag);
    await expect(owner.getByText("2 confirmed people have this tag")).toBeVisible();

    // The host said Yes. Their plus-one said nothing, so only one person counts.
    await filter(owner, "Weekend").selectOption(option.id);
    await expect(owner.getByText(`1 confirmed for ${label} · 1 Yes + 0 Maybe`)).toBeVisible();
    await expect(columnOf(owner, "Confirmed").locator(".pl-entry")).toHaveCount(1);
    await expect(personOn(owner, guest.name)).toContainText(`${label} · Yes`);
    const theirs = personOn(owner, plusOne.name);
    await expect(theirs).toContainText("Group context · not a match");
    await expect(theirs).toContainText(`${label} · Not answered`);
    await expect(theirs).not.toContainText("Yes");
  } finally {
    if (plusOne) await removeCards(owner, [plusOne.name]);
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});
