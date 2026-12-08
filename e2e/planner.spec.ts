import { randomInt, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { AdminGuestsResponse } from "../src/shared/admin-api";
import { countPeople, shortDateLabel } from "../src/shared/planner-api";
import {
  call,
  createGuest,
  dialog,
  openGuest,
  ownerPage,
  removeGuest,
  type TestGuest,
} from "./admin-helpers";
import { expectNoSidewaysScroll, uniquePhone } from "./helpers";
import {
  addCard,
  card,
  cardName,
  columnOf,
  filter,
  find,
  getBoard,
  lockCards,
  moveCard,
  mustFind,
  openDetails,
  openPlanner,
  removeCards,
  result,
  setCap,
  tab,
} from "./planner-helpers";
import { resetRateLimits } from "./rate-limits";

test.beforeEach(() => resetRateLimits());
test.afterAll(() => resetRateLimits());

test("the owner sees their own card, and adds, edits and removes a person", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const name = cardName("Addie");
  const taken = cardName("Taken");
  const phone = uniquePhone();
  try {
    await addCard(owner, taken, { phone: phone.e164 });
    await owner
      .getByRole("navigation", { name: "Event dashboard" })
      .getByRole("link", { name: "Invite planner" })
      .click();
    await expect(owner.getByRole("heading", { level: 1, name: "Invite planner." })).toBeVisible();

    // Everyone who has signed up has a card, the owner included.
    await tab(owner, "Invited").click();
    await expect(columnOf(owner, "Invited").getByText("You", { exact: true })).toBeVisible();

    await owner.getByRole("button", { name: "Add person" }).click();
    const add = dialog(owner);
    await add.getByRole("button", { name: "Add to Proposed" }).click();
    await expect(add.getByText("Enter a name to start the card.")).toBeVisible();
    await add.getByLabel("Name").fill(name);

    // A number that is already on a card is refused, and the form stays as typed.
    await add.getByLabel("Phone number").fill(phone.national);
    await add.getByRole("button", { name: "Add to Proposed" }).click();
    await expect(add.getByText(`already on ${taken}’s card`)).toBeVisible();
    await expect(add.getByLabel("Name")).toHaveValue(name);
    await add.getByLabel("Phone number").fill("");
    await add.getByLabel("Tags").fill("book club");
    await add.getByLabel("Private note").fill("Met at the lake.");
    await add.getByRole("button", { name: "Add to Proposed" }).click();
    await expect(dialog(owner)).toHaveCount(0);

    // New people land at the bottom of Proposed, and the phone view follows them there.
    await expect(tab(owner, "Proposed")).toHaveAttribute("aria-pressed", "true");
    await expect(result(owner)).toContainText(`${name} added to the end of Proposed.`);
    const added = card(owner, name);
    await expect(added).toContainText("No phone yet");
    await expect(added).toContainText("book club");
    await expect(added.getByText("Has a private note")).toBeAttached();
    await expect(columnOf(owner, "Proposed").locator(".pl-entry").last()).toContainText(name);

    const drawer = await openDetails(owner, name);
    await expect(drawer.getByLabel("Private note")).toHaveValue("Met at the lake.");
    await drawer.getByLabel("Private note").fill("Met at the lake. Drives.");
    await drawer.getByLabel("Tags").fill("book club, local, choir");
    await drawer.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    // Two tags show; the rest are counted.
    await expect(added.getByRole("list", { name: "Tags" })).toHaveText("book clublocal+1 more");
    const saved = mustFind(await getBoard(owner), name).person;
    expect(saved.note).toBe("Met at the lake. Drives.");
    expect(saved.tags).toEqual(["book club", "local", "choir"]);

    const again = await openDetails(owner, name);
    await again.getByRole("button", { name: "Remove card" }).click();
    await dialog(owner).last().getByRole("button", { name: "Remove card" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(card(owner, name)).toHaveCount(0);
    expect(find(await getBoard(owner), name)).toBeNull();
    // The drawer and its confirmation close together; the page must scroll again afterwards.
    expect(await owner.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
  } finally {
    await removeCards(owner, [name, taken]);
    await owner.context().close();
  }
});

test("a card moves by buttons, needs a phone to leave Proposed, is confirmed, and the move can be undone", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const first = cardName("Mover");
  const second = cardName("Below");
  const phone = uniquePhone();
  try {
    await addCard(owner, first);
    await addCard(owner, second, { phone: uniquePhone().e164 });
    await openPlanner(owner);
    await tab(owner, "Proposed").click();
    const position = async (name: string) => mustFind(await getBoard(owner), name).index;
    const start = await position(first);

    // Down one, then undo puts it back.
    await owner.getByRole("button", { name: `Move ${first} down` }).click();
    await expect(result(owner)).toContainText(`${first} moved to Proposed, position ${start + 2}.`);
    expect(await position(first)).toBe(start + 1);
    await expect(owner.getByRole("button", { name: `Move ${first} down` })).toBeDisabled();
    await result(owner).getByRole("button", { name: "Undo move" }).click();
    await expect(result(owner)).toContainText("Move undone.");
    expect(await position(first)).toBe(start);
    await owner.getByRole("button", { name: `Move ${second} up` }).click();
    await expect(result(owner)).toContainText(
      `${second} moved to Proposed, position ${start + 1}.`,
    );

    // Leaving Proposed needs a number; it is collected and saved with the move.
    await owner.getByRole("button", { name: `Move ${first} to…` }).click();
    const move = dialog(owner);
    await move.getByLabel("Move to column").selectOption("Invited");
    await move.getByRole("button", { name: "Move person" }).click();
    const phones = dialog(owner);
    await expect(phones.getByRole("heading", { name: "Add a phone first" })).toBeVisible();
    await phones.getByRole("button", { name: "Save & move" }).click();
    await expect(phones.getByText("Enter a valid mobile number.")).toBeVisible();
    expect(mustFind(await getBoard(owner), first).column).toBe("proposed");
    await phones.getByLabel(`Phone number for ${first}`).fill(phone.national);
    await phones.getByRole("button", { name: "Save & move" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(result(owner)).toContainText(`${first} moved to Invited, position`);
    await tab(owner, "Invited").click();
    await expect(card(owner, first)).toContainText("Phone added");
    expect(mustFind(await getBoard(owner), first).person.phone).toBe(phone.e164);

    // Choosing Confirmed turns the button into an explicit confirmation.
    await owner.getByRole("button", { name: `Move ${first} to…` }).click();
    await dialog(owner).getByLabel("Move to column").selectOption("Confirmed");
    const top = dialog(owner).getByLabel("Position").locator("option").nth(1);
    if ((await top.count()) > 0) {
      await dialog(owner)
        .getByLabel("Position")
        .selectOption((await top.getAttribute("value")) ?? "");
    }
    await dialog(owner).getByRole("button", { name: "Confirm person" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    const board = await getBoard(owner);
    const total = countPeople(board.columns.confirmed);
    await expect(result(owner)).toContainText(
      `${first} confirmed at position 1. Confirmed now has ${total} of ${board.cap} people.`,
    );
    await tab(owner, "Confirmed").click();
    const confirmed = columnOf(owner, "Confirmed");
    await expect(confirmed.getByText(`${total} of ${board.cap} people`)).toBeVisible();
    await expect(card(owner, first)).toContainText(/Confirmed by \S+/);
    expect(mustFind(board, first).person.confirmedByName).toBeTruthy();

    // History names what happened and marks the confirmation.
    await owner.getByRole("button", { name: "History" }).click();
    const history = dialog(owner);
    await expect(history.getByRole("heading", { name: "Move history" })).toBeVisible();
    const entries = history.getByRole("listitem").filter({ hasText: first });
    await expect(entries.first()).toBeVisible();
    expect(await entries.count()).toBeGreaterThanOrEqual(3);
    await expect(entries.filter({ hasText: "Confirmed by hand" }).first()).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(dialog(owner)).toHaveCount(0);
  } finally {
    await removeCards(owner, [first, second]);
    await owner.context().close();
  }
});

test("people lock into a group, the capacity line counts people, and a person unlocks", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const lead = cardName("Lead");
  const partner = cardName("Partner");
  const originalCap = (await getBoard(owner)).cap;
  try {
    await addCard(owner, lead, { phone: uniquePhone().e164 });
    await addCard(owner, partner, { phone: uniquePhone().e164 });
    await openPlanner(owner);
    await tab(owner, "Proposed").click();

    const drawer = await openDetails(owner, lead);
    await drawer.getByRole("button", { name: "Lock with someone" }).click();
    const lock = dialog(owner).last();
    await lock.getByLabel("Lock with someone in Proposed").selectOption({ label: partner });
    await lock.getByRole("button", { name: "Lock group" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    // The drawer underneath is still open and now lists the group.
    await expect(drawer.getByRole("button", { name: `Unlock ${partner}` })).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(dialog(owner)).toHaveCount(0);

    const group = card(owner, lead);
    await expect(group).toContainText("Locked group");
    await expect(group).toContainText("2 people");
    await expect(group).toContainText(partner);

    // One move confirms the whole group.
    await owner.getByRole("button", { name: `Move ${lead} and ${partner} to…` }).click();
    await dialog(owner).getByLabel("Move to column").selectOption("Confirmed");
    await dialog(owner).getByRole("button", { name: "Confirm group" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await tab(owner, "Confirmed").click();
    const confirmed = columnOf(owner, "Confirmed");
    const total = countPeople((await getBoard(owner)).columns.confirmed);
    const line = confirmed.locator(".pl-cut");

    const changeCap = async (value: string) => {
      await confirmed.getByRole("button", { name: /Change the capacity guide/ }).click();
      await dialog(owner).getByLabel("People").fill(value);
      await dialog(owner).getByRole("button", { name: "Update guide" }).click();
    };
    await changeCap("0");
    await expect(dialog(owner).getByText("Choose a whole number from 1 to 200.")).toBeVisible();
    await owner.keyboard.press("Escape");

    // One short of everyone: the line falls between the two members of the last group.
    await changeCap(String(total - 1));
    await expect(dialog(owner)).toHaveCount(0);
    await expect(confirmed.getByText(`${total} of ${total - 1} people`)).toBeVisible();
    await expect(line).toHaveCount(1);
    await expect(group.locator(".pl-cut")).toHaveText(
      `Capacity · ${total - 1} ${total - 1 === 1 ? "person" : "people"}`,
    );
    const members = group.locator(".pl-member");
    await expect(members.nth(0)).toContainText(lead);
    await expect(members.nth(0).locator(".pl-cut")).toHaveCount(1);
    await expect(members.nth(1)).toContainText(partner);

    // Exactly at capacity: the line follows the last person, outside the group.
    await changeCap(String(total));
    await expect(confirmed.getByText(`${total} of ${total} people`)).toBeVisible();
    await expect(group.locator(".pl-cut")).toHaveCount(0);
    await expect(line).toHaveCount(1);
    await expect(confirmed.getByRole("list").first().locator("> li").last()).toHaveText(
      `Capacity · ${total} people`,
    );

    // Under capacity: the spare places are named, then the line.
    await changeCap(String(total + 3));
    await expect(confirmed.getByText("3 places below the cap remain")).toBeVisible();
    await expect(line).toHaveText(`Capacity · ${total + 3} people`);

    // Unlocking releases one person directly below the other.
    const partnerDrawer = await openDetails(owner, partner);
    await partnerDrawer.getByRole("button", { name: `Unlock ${partner}` }).click();
    await dialog(owner).last().getByRole("button", { name: "Unlock person" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(partnerDrawer.getByText("Moves on their own.")).toBeVisible();
    await owner.keyboard.press("Escape");
    const board = await getBoard(owner);
    expect(mustFind(board, lead).block.members).toHaveLength(1);
    expect(mustFind(board, partner).index).toBe(mustFind(board, lead).index + 1);
    expect(mustFind(board, partner).column).toBe("confirmed");
  } finally {
    await setCap(owner, originalCap);
    await removeCards(owner, [lead, partner]);
    await owner.context().close();
  }
});

test("a decline returns the card to Proposed with a dated marker", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const name = cardName("Decliner");
  try {
    await addCard(owner, name, { phone: uniquePhone().e164 });
    await moveCard(owner, name, "invited", "top");
    await openPlanner(owner);
    await tab(owner, "Invited").click();

    const drawer = await openDetails(owner, name);
    await drawer.getByRole("button", { name: "Record a decline" }).click();
    const decline = dialog(owner).last();
    await expect(decline).toContainText(`${name} moves to the end of Proposed`);
    await decline.getByLabel("Reason").fill("Away that month.");
    await decline.getByRole("button", { name: "Record decline" }).click();
    await expect(dialog(owner)).toHaveCount(1);
    await expect(drawer).toContainText("Away that month.");
    await owner.keyboard.press("Escape");

    await tab(owner, "Proposed").click();
    await expect(card(owner, name)).toContainText(/Declined · [A-Z][a-z]{2} \d{1,2}/);
    const found = mustFind(await getBoard(owner), name);
    expect(found.column).toBe("proposed");
    expect(found.person.declineReason).toBe("Away that month.");
  } finally {
    await removeCards(owner, [name]);
    await owner.context().close();
  }
});

test("weekend and tag filters narrow the board and count confirmed people", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const tag = `t${randomInt(10_000, 100_000)}`;
  const proposed = cardName("Tagged");
  const context = cardName("Untagged");
  const confirmed = cardName("Sure");
  let guest: TestGuest | null = null;
  try {
    guest = await createGuest(browser, ["Yes", "Maybe", "No"]);
    await addCard(owner, proposed, { tags: [tag] });
    await addCard(owner, context);
    await lockCards(owner, proposed, context);
    await addCard(owner, confirmed, { phone: uniquePhone().e164, tags: [tag] });
    await moveCard(owner, confirmed, "confirmed");
    // The guest's card was made by signing up. Tag it and confirm it.
    const theirs = mustFind(await getBoard(owner), guest.name);
    await call(owner, "PUT", `/planner/people/${theirs.person.id}`, {
      operationId: randomUUID(),
      version: theirs.person.version,
      tags: [tag],
    });
    await moveCard(owner, guest.name, "confirmed");
    const board = await getBoard(owner);
    const [firstOption, secondOption] = board.options;
    if (!firstOption) throw new Error("The local database has no date options");

    await openPlanner(owner);
    await tab(owner, "Proposed").click();
    await filter(owner, "Tag").selectOption(tag);
    await expect(owner.getByText("2 confirmed people have this tag")).toBeVisible();

    // One block matches in Proposed. Its other member stays, marked as context.
    const proposedColumn = columnOf(owner, "Proposed");
    await expect(proposedColumn.locator(".pl-entry")).toHaveCount(1);
    const group = card(owner, proposed);
    await expect(group).toContainText(context);
    await expect(group.getByText("Group context · not a match")).toHaveCount(1);
    // The position is the one from the full board, and only "Move to" can change it.
    const at = mustFind(board, proposed);
    await expect(group).toHaveAccessibleName(new RegExp(`^Position ${at.index + 1},`));
    await expect(group.getByRole("button", { name: /up$/ })).toBeDisabled();
    await expect(group.getByRole("button", { name: /down$/ })).toBeDisabled();
    await expect(group.getByRole("button", { name: /to…$/ })).toBeEnabled();

    await tab(owner, "Confirmed").click();
    const confirmedColumn = columnOf(owner, "Confirmed");
    await expect(confirmedColumn.locator(".pl-entry")).toHaveCount(2);
    await expect(confirmedColumn.locator(".pl-cut")).toHaveCount(0);
    await expect(
      confirmedColumn.getByText("The capacity line shows in the unfiltered view."),
    ).toBeVisible();

    // Add a weekend: only people with their own Yes or Maybe remain.
    await filter(owner, "Weekend").selectOption(firstOption.id);
    const firstLabel = shortDateLabel(firstOption.startDate);
    await expect(owner.getByText(`1 confirmed for ${firstLabel} · 1 Yes + 0 Maybe`)).toBeVisible();
    await expect(confirmedColumn.locator(".pl-entry")).toHaveCount(1);
    await expect(card(owner, guest.name)).toContainText(`${firstLabel} · Yes`);
    if (secondOption) {
      await filter(owner, "Weekend").selectOption(secondOption.id);
      await expect(
        owner.getByText(
          `1 confirmed for ${shortDateLabel(secondOption.startDate)} · 0 Yes + 1 Maybe`,
        ),
      ).toBeVisible();
    }
    await tab(owner, "Proposed").click();
    await expect(proposedColumn.getByText("No matching people")).toBeVisible();

    await owner.getByRole("button", { name: "Clear filters" }).click();
    await expect(filter(owner, "Tag")).toHaveValue("");
    await expect(filter(owner, "Weekend")).toHaveValue("");
    await expect(group.getByText("Group context · not a match")).toHaveCount(0);
    await tab(owner, "Confirmed").click();
    await expect(confirmedColumn.locator(".pl-cut")).toHaveCount(1);
    // Signed-up people show each weekend by its date, with the answer in words.
    await expect(card(owner, guest.name).getByRole("list", { name: "Availability" })).toContainText(
      `${firstLabel} Yes`,
    );
  } finally {
    await removeCards(owner, [proposed, context, confirmed]);
    if (guest) await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a save that loses to a newer one shows the newer value and keeps the draft", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const name = cardName("Contested");
  try {
    await addCard(owner, name, { note: "Original." });
    await openPlanner(owner);
    await tab(owner, "Proposed").click();
    const drawer = await openDetails(owner, name);
    await drawer.getByLabel("Private note").fill("My draft.");

    // Someone else saves the same card first.
    const before = mustFind(await getBoard(owner), name).person;
    await call(owner, "PUT", `/planner/people/${before.id}`, {
      operationId: randomUUID(),
      version: before.version,
      note: "Their newer note.",
    });

    await drawer.getByRole("button", { name: "Save changes" }).click();
    await expect(drawer.getByText("Someone else changed this card first.")).toBeVisible();
    await expect(drawer).toContainText("Nothing was saved");
    await expect(drawer).toContainText("Their newer note.");
    await expect(drawer.getByLabel("Private note")).toHaveValue("My draft.");
    expect(mustFind(await getBoard(owner), name).person.note).toBe("Their newer note.");

    // Saving again is a deliberate choice, checked against the newer version.
    await drawer.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    expect(mustFind(await getBoard(owner), name).person.note).toBe("My draft.");

    // A lost connection can be retried, and the retry is the same operation.
    const again = await openDetails(owner, name);
    await again.getByLabel("Private note").fill("After a retry.");
    const sent: string[] = [];
    await owner.route("**/api/planner/people/*", async (route) => {
      sent.push(route.request().postDataJSON().operationId);
      if (sent.length === 1) await route.abort();
      else await route.continue();
    });
    await again.getByRole("button", { name: "Save changes" }).click();
    await expect(again.getByRole("alert")).toContainText("couldn’t reach the server");
    await expect(again.getByLabel("Private note")).toHaveValue("After a retry.");
    await again.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await owner.unrouteAll({ behavior: "wait" });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    expect(mustFind(await getBoard(owner), name).person.note).toBe("After a retry.");
  } finally {
    await removeCards(owner, [name]);
    await owner.context().close();
  }
});

test("another person's change arrives by itself without disturbing an open form", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const name = cardName("Watched");
  const arriving = cardName("Arriving");
  try {
    await addCard(owner, name);
    await openPlanner(owner);
    await tab(owner, "Proposed").click();
    const drawer = await openDetails(owner, name);
    await drawer.getByLabel("Private note").fill("Still typing");

    await addCard(owner, arriving);
    // The board refreshes every few seconds.
    await expect(card(owner, arriving)).toBeAttached({ timeout: 12_000 });
    await expect(drawer.getByLabel("Private note")).toHaveValue("Still typing");
    await expect(tab(owner, "Proposed")).toHaveAttribute("aria-pressed", "true");
    await owner.keyboard.press("Escape");
  } finally {
    await removeCards(owner, [name, arriving]);
    await owner.context().close();
  }
});

test("a regular admin has no planner; a Super Admin granted by the owner does", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  try {
    const { guests } = await call<AdminGuestsResponse>(owner, "GET", "/admin/guests");
    const id = guests.find((g) => g.phone === `+1${guest.national}`)?.id;
    await call(owner, "PUT", `/admin/guests/${id}/role`, { role: "admin" });

    // An admin sees the dashboard with no trace of the planner, and the route asks for nothing.
    const plannerRequests: string[] = [];
    guest.page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/planner")) {
        plannerRequests.push(request.url());
      }
    });
    await guest.page.goto("/admin/guests");
    await expect(guest.page.getByRole("heading", { level: 1, name: "Guests" })).toBeVisible();
    await expect(guest.page.getByRole("link", { name: "Invite planner" })).toHaveCount(0);
    await guest.page.goto("/admin/invite-planner");
    await expect(guest.page).toHaveURL(/\/admin\/guests$/);
    await expect(guest.page.getByRole("heading", { level: 1, name: "Guests" })).toBeVisible();
    expect(plannerRequests).toEqual([]);
    for (const path of ["/api/planner", "/api/planner/history"]) {
      const response = await guest.page.request.get(path);
      expect(response.status()).toBe(403);
      expect(await response.text()).not.toContain("columns");
    }

    // The owner grants Super Admin through the role control, after reading what it opens up.
    await openGuest(owner, guest);
    const roles = owner.getByRole("radiogroup", { name: `Event role for ${guest.name}` });
    await expect(roles.getByRole("radio", { name: /^Admin/ })).toBeChecked();
    await roles.getByRole("radio", { name: /^Super Admin/ }).check();
    await owner.getByRole("button", { name: "Save role" }).click();
    await expect(dialog(owner)).toContainText(guest.name);
    await expect(dialog(owner)).toContainText("private invite planner");
    await dialog(owner).getByRole("button", { name: "Grant access" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(roles.getByRole("radio", { name: /^Super Admin/ })).toBeChecked();

    await guest.page.goto("/admin/guests");
    await guest.page
      .getByRole("navigation", { name: "Event dashboard" })
      .getByRole("link", { name: "Invite planner" })
      .click();
    await expect(
      guest.page.getByRole("heading", { level: 1, name: "Invite planner." }),
    ).toBeVisible();
    await tab(guest.page, "Invited").click();
    await expect(card(guest.page, guest.name)).toContainText("You");

    // A Super Admin cannot hand out their own level of access.
    await guest.page.goto("/admin/guests");
    await guest.page.getByRole("searchbox", { name: /Search guests/ }).fill(guest.national);
    await guest.page.getByRole("link", { name: guest.name }).click();
    await expect(guest.page.getByRole("heading", { name: "Event role" })).toBeVisible();
    await expect(guest.page.locator("input[value='super_admin']:enabled")).toHaveCount(0);

    // When the owner takes the role away, the open board is dropped on its next refresh.
    await openPlanner(guest.page);
    await call(owner, "PUT", `/admin/guests/${id}/role`, { role: "admin" });
    await expect(guest.page).toHaveURL(/\/admin\/guests$/, { timeout: 12_000 });
    await expect(guest.page.locator(".planner")).toHaveCount(0);
    await expect(guest.page.getByRole("link", { name: "Invite planner" })).toHaveCount(0);
  } finally {
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("the phone layout shows one column behind tabs and never scrolls sideways", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const name = cardName("Bartholomew-Maximilian Featherstonehaugh-Cholmondeley");
  try {
    await addCard(owner, name, { tags: ["a fairly long tag name", "another long tag here"] });
    await openPlanner(owner);
    for (const column of ["Proposed", "Invited", "Confirmed"]) {
      await tab(owner, column).click();
      await expect(tab(owner, column)).toHaveAttribute("aria-pressed", "true");
      await expect(tab(owner, column)).toContainText(/\d+ (person|people)/);
      await expect(owner.getByRole("region")).toHaveCount(1);
      await expect(columnOf(owner, column)).toBeVisible();
    }
    // The last tab is remembered on this device.
    await owner.reload();
    await expect(tab(owner, "Confirmed")).toHaveAttribute("aria-pressed", "true");

    await owner.setViewportSize({ width: 320, height: 640 });
    for (const column of ["Confirmed", "Invited", "Proposed"]) {
      await tab(owner, column).click();
      await expect(columnOf(owner, column)).toBeVisible();
      await expectNoSidewaysScroll(owner);
    }
    await expect(card(owner, name)).toBeVisible();
    await filter(owner, "Tag").selectOption("a fairly long tag name");
    await expectNoSidewaysScroll(owner);
    await owner.getByRole("button", { name: "Clear filters" }).click();

    // Every control on a card is big enough to tap.
    for (const control of await card(owner, name).getByRole("button").all()) {
      const box = await control.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    await openDetails(owner, name);
    await expectNoSidewaysScroll(owner);
    await owner.keyboard.press("Escape");
    await owner.getByRole("button", { name: `Move ${name} to…` }).click();
    await expect(dialog(owner)).toBeVisible();
    await expectNoSidewaysScroll(owner);
    await owner.keyboard.press("Escape");
    await owner.getByRole("button", { name: "Add person" }).click();
    await expect(dialog(owner)).toBeVisible();
    await expectNoSidewaysScroll(owner);
    await owner.keyboard.press("Escape");
    await owner.getByRole("button", { name: "History" }).click();
    await expect(dialog(owner)).toBeVisible();
    await expectNoSidewaysScroll(owner);
  } finally {
    await removeCards(owner, [name]);
    await owner.context().close();
  }
});

test("three columns sit side by side and dragging into Confirmed confirms @desktop", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const name = cardName("Dragged");
  try {
    await addCard(owner, name, { phone: uniquePhone().e164 });
    await moveCard(owner, name, "invited", "top");
    await openPlanner(owner);
    for (const column of ["Proposed", "Invited", "Confirmed"]) {
      await expect(columnOf(owner, column)).toBeVisible();
    }
    await expect(owner.getByRole("group", { name: "Column to show" })).toBeHidden();
    await expectNoSidewaysScroll(owner);

    const before = countPeople((await getBoard(owner)).columns.confirmed);
    const source = card(owner, name);
    await expect(source).toHaveAttribute("draggable", "true");
    await source.dragTo(columnOf(owner, "Confirmed").getByRole("list").first());

    // The drag is the confirmation: no second dialog, and the result is announced.
    await expect(dialog(owner)).toHaveCount(0);
    await expect(result(owner)).toContainText(`${name} confirmed at position`);
    await expect(owner.getByRole("status").filter({ hasText: `${name} confirmed` })).toBeAttached();
    const board = await getBoard(owner);
    expect(mustFind(board, name).column).toBe("confirmed");
    expect(countPeople(board.columns.confirmed)).toBe(before + 1);
    await expect(card(owner, name)).toContainText(/Confirmed by \S+/);

    // Undo reverses the confirmation too.
    await result(owner).getByRole("button", { name: "Undo move" }).click();
    await expect(result(owner)).toContainText("Move undone.");
    expect(mustFind(await getBoard(owner), name).column).toBe("invited");

    // With a filter on, dragging is off.
    const weekends = await filter(owner, "Weekend").locator("option").count();
    if (weekends > 1) {
      await filter(owner, "Weekend").selectOption({ index: 1 });
      await expect(owner.locator(".pl-entry[draggable='true']")).toHaveCount(0);
    }
  } finally {
    await removeCards(owner, [name]);
    await owner.context().close();
  }
});
