import { expect, test } from "@playwright/test";
import type { AdminDatesResponse } from "../src/shared/admin-api";
import { WIPE_PHRASE } from "../src/shared/admin-api";
import {
  call,
  createGuest,
  dialog,
  OWNER_NATIONAL,
  openGuest,
  ownerPage,
  removeGuest,
  search,
} from "./admin-helpers";
import { expectNoSidewaysScroll } from "./helpers";
import { resetRateLimits } from "./rate-limits";

/**
 * Every sign-in asks for a code, and the local API allows ten a run from one address and
 * one per number every 30 seconds. These tests sign several people in, so the counters are
 * cleared around each one, which also leaves the full allowance for the guest-flow tests.
 */
test.beforeEach(() => resetRateLimits());
test.afterAll(() => resetRateLimits());

test("the owner sees, searches, sorts and can export the guest list", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  try {
    await owner.reload();
    const table = owner.getByRole("table");
    const row = table.getByRole("row").filter({ hasText: guest.name });
    await expect(row).toContainText(guest.person.email);
    await expect(row).toContainText(
      `+1 202 ${guest.national.slice(3, 6)} ${guest.national.slice(6)}`,
    );

    // Default order is by name, ascending, and says so.
    const nameHeader = table.getByRole("columnheader", { name: /Name/ });
    await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    await expect(owner.getByText("Sorted by name · A–Z")).toBeVisible();
    const names = async () =>
      (await table.locator("tbody th a").allTextContents())
        .map((n) => n.toLowerCase())
        // Guests who have not given a name yet always sort last, in either direction.
        .filter((n) => n !== "name not given yet");
    const sorted = (list: string[], direction: 1 | -1) =>
      list.every((n, i) => i === 0 || (list[i - 1] ?? "").localeCompare(n) * direction <= 0);
    expect(sorted(await names(), 1)).toBe(true);
    expect((await names()).length).toBeGreaterThan(1);

    await owner.getByRole("button", { name: /Sort by Name/ }).click();
    await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(sorted(await names(), -1)).toBe(true);

    // Phone and Email share a column but sort separately.
    await owner.getByRole("button", { name: /Sort by Email/ }).click();
    await expect(nameHeader).toHaveAttribute("aria-sort", "none");
    const contact = table.getByRole("columnheader", { name: /Phone/ });
    await expect(contact).toHaveAttribute("aria-sort", "ascending");
    await expect(owner.getByText("Sorted by email · A–Z")).toBeVisible();
    await owner.getByRole("button", { name: /Sort by Phone/ }).click();
    await expect(owner.getByText("Sorted by phone · ascending")).toBeVisible();

    // Search narrows the list, and the export follows the search.
    await search(owner).fill(guest.person.email);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(owner.getByText(/^1 of \d+ guests · Matching search$/)).toBeVisible();
    await expect(owner.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `/api/admin/export.csv?q=${encodeURIComponent(guest.person.email)}`,
    );
    const download = owner.waitForEvent("download");
    await owner.getByRole("link", { name: "Export CSV" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);

    await search(owner).fill("nobody-has-this-name-zzz");
    await expect(owner.getByRole("heading", { name: "No matching guests" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Export CSV" })).toBeDisabled();
    await owner.getByRole("button", { name: "Clear search" }).click();
    await expect(search(owner)).toHaveValue("");
    await expect(row).toBeVisible();
  } finally {
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("the availability grid totals the rows it shows", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser, ["Yes", "Maybe", "No"]);
  try {
    await owner.goto("/admin/availability");
    const grid = owner.getByRole("table");
    await expect(grid.getByRole("row").filter({ hasText: guest.name })).toBeVisible();
    await search(owner).fill(guest.national);
    await expect(owner.getByText(/Filtered: 1 of \d+ guests/).first()).toBeVisible();

    const row = grid.getByRole("row").filter({ hasText: guest.name });
    await expect(row.getByRole("cell").nth(0)).toHaveText(/Yes/);
    await expect(row.getByRole("cell").nth(1)).toHaveText(/Maybe/);
    await expect(row.getByRole("cell").nth(2)).toHaveText(/No/);

    const totals = grid.getByRole("row").filter({ hasText: "Totals" }).getByRole("cell");
    await expect(totals.nth(0)).toHaveText("1 Yes0 Maybe0 No0 Not answered");
    await expect(totals.nth(1)).toHaveText("0 Yes1 Maybe0 No0 Not answered");
    await expect(totals.nth(2)).toHaveText("0 Yes0 Maybe1 No0 Not answered");
    // The summary cards above use the same filtered rows.
    const firstCard = owner.locator(".date-stat").first();
    await expect(firstCard.locator(".yes dd")).toHaveText("1");
    await expect(firstCard.locator(".none dd")).toHaveText("0");

    // The name column stays pinned while the grid scrolls sideways.
    await search(owner).fill("");
    await expect(grid.locator("thead th").first()).toHaveCSS("position", "sticky");
  } finally {
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a role is granted and removed through a confirmation", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  try {
    await openGuest(owner, guest);
    await expect(owner.getByText(guest.person.email)).toBeVisible();
    const roles = owner.getByRole("radiogroup", { name: `Event role for ${guest.name}` });
    const role = (name: string) => roles.getByRole("radio", { name: new RegExp(`^${name}`) });
    const save = owner.getByRole("button", { name: "Save role" });
    await expect(role("Guest")).toBeChecked();
    await expect(save).toBeDisabled();

    // Escape cancels, changes nothing, and focus returns to the button.
    await role("Admin").check();
    await save.click();
    await expect(dialog(owner)).toContainText(guest.name);
    await expect(dialog(owner)).toContainText("contact details");
    await owner.keyboard.press("Escape");
    await expect(dialog(owner)).toHaveCount(0);
    await expect(save).toBeFocused();
    await expect(owner.getByText("guest → admin")).toHaveCount(0);

    // A failed change keeps the dialog open and the old role.
    await save.click();
    await owner.route("**/api/admin/guests/*/role", (route) => route.abort());
    await dialog(owner).getByRole("button", { name: "Grant access" }).click();
    await expect(dialog(owner).getByRole("alert")).toContainText("couldn’t reach the server");
    await owner.unrouteAll({ behavior: "wait" });

    await dialog(owner).getByRole("button", { name: "Grant access" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(role("Admin")).toBeChecked();
    await expect(save).toBeDisabled();
    await expect(owner.getByText("guest → admin")).toBeVisible();

    // The new admin can now open the dashboard.
    await guest.page.goto("/admin/guests");
    await expect(guest.page.getByRole("heading", { level: 1, name: "Guests" })).toBeVisible();

    await role("Guest").check();
    await save.click();
    await expect(dialog(owner).getByRole("heading")).toContainText("Remove");
    await dialog(owner).getByRole("button", { name: "Remove access" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(role("Guest")).toBeChecked();
    await expect(owner.getByText("admin → guest")).toBeVisible();

    // The owner's own role is protected: there is nothing to choose.
    await owner.goto("/admin/guests");
    await search(owner).fill(OWNER_NATIONAL);
    await owner.getByRole("table").locator("tbody th a").click();
    await expect(owner.getByText("Owner role is protected.")).toBeVisible();
    await expect(owner.getByRole("radio")).toHaveCount(0);
    await expect(owner.getByRole("button", { name: "Save role" })).toHaveCount(0);
    await expect(owner.getByRole("button", { name: "Remove this guest" })).toHaveCount(0);
  } finally {
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a guest who is not an admin is sent away and gets no admin data", async ({ browser }) => {
  const guest = await createGuest(browser);
  const adminResponses: number[] = [];
  guest.page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/api/admin")) {
      adminResponses.push(response.status());
    }
  });
  for (const path of ["/admin", "/admin/guests", "/admin/availability", "/admin/dates"]) {
    await guest.page.goto(path);
    await expect(guest.page).toHaveURL(/\/guest$/);
    await expect(guest.page.getByText("That page is for event admins.")).toBeVisible();
  }
  await expect(guest.page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  // The app never asked, and asking directly is refused.
  expect(adminResponses).toEqual([]);
  for (const path of ["/api/admin/guests", "/api/admin/dates", "/api/admin/export.csv"]) {
    const response = await guest.page.request.get(path);
    expect(response.status()).toBe(403);
    expect(await response.text()).not.toContain(guest.person.email);
  }

  const owner = await ownerPage(browser);
  await removeGuest(owner, guest);
  await owner.context().close();
});

test("a date option is added, edited, closed and deleted", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const label = `Test option ${Date.now()}`;
  try {
    await owner.goto("/admin/dates");
    const addButton = owner.getByRole("button", { name: "+ Add date option" });
    await addButton.click();
    await expect(owner.getByLabel("Label")).toBeFocused();
    await expect(owner.getByLabel("Open for responses")).toBeChecked();

    // Inline validation keeps what was typed.
    await owner.getByLabel("Label").fill(label);
    await owner.getByLabel("Start date").fill("2027-03-12");
    await owner.getByLabel("End date").fill("2027-03-10");
    await dialog(owner).getByRole("button", { name: "Add date option" }).click();
    await expect(
      dialog(owner).getByText("The end date can’t be before the start date."),
    ).toBeVisible();
    await expect(owner.getByLabel("Label")).toHaveValue(label);
    await owner.getByLabel("End date").fill("2027-03-14");
    await owner.getByLabel("Note").fill("Spare weekend");
    await dialog(owner).getByRole("button", { name: "Add date option" }).click();
    await expect(dialog(owner)).toHaveCount(0);

    const card = owner.getByRole("listitem").filter({ hasText: label });
    await expect(card).toContainText("Mar 12 to 14, 2027");
    await expect(card).toContainText("Spare weekend");
    await expect(card).toContainText("Open");
    await expect(card).toContainText("0 responses");

    // Edit: rename and close it.
    await card.getByRole("button", { name: /^Edit/ }).click();
    await expect(owner.getByLabel("Start date")).toHaveValue("2027-03-12");
    await owner.getByLabel("Label").fill(`${label} b`);
    await owner.getByLabel("Open for responses").uncheck();
    await dialog(owner).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    const renamed = owner.getByRole("listitem").filter({ hasText: `${label} b` });
    await expect(renamed).toContainText("Closed");

    await renamed.getByRole("button", { name: /^Delete/ }).click();
    await dialog(owner).getByRole("button", { name: "Delete option" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(owner.getByText(label)).toHaveCount(0);

    // An answered option cannot be deleted, and changing its dates needs a second yes.
    const answered = owner.getByRole("listitem").filter({ hasText: "Jul 23 to 25, 2027" });
    await expect(answered.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await answered.getByRole("button", { name: /^Edit/ }).click();
    await expect(dialog(owner).getByText("This option has existing answers.")).toBeVisible();
    await owner.getByLabel("End date").fill("2027-07-26");
    await dialog(owner).getByRole("button", { name: "Save changes" }).click();
    await expect(
      dialog(owner).getByText("Existing answers were given for the old dates."),
    ).toBeVisible();
    await dialog(owner).getByRole("button", { name: "Go back" }).click();
    await expect(owner.getByLabel("End date")).toHaveValue("2027-07-26");
    await dialog(owner).getByRole("button", { name: "Cancel" }).click();
    await expect(answered).toContainText("Jul 23 to 25, 2027");
  } finally {
    const { options } = await call<AdminDatesResponse>(owner, "GET", "/admin/dates");
    for (const option of options.filter((o) => o.label.startsWith(label))) {
      await call(owner, "DELETE", `/admin/dates/${option.id}`);
    }
    await owner.context().close();
  }
});

test("closing all dates asks first, and they can be reopened", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const before = await call<AdminDatesResponse>(owner, "GET", "/admin/dates");
  try {
    await owner.goto("/admin/dates");
    const closeAll = owner.getByRole("button", { name: "Close all dates" });
    await closeAll.click();
    await expect(dialog(owner)).toContainText("Existing answers stay saved");
    await dialog(owner).getByRole("button", { name: "Keep dates open" }).click();
    await expect(closeAll).toBeFocused();
    await expect(owner.getByRole("listitem").filter({ hasText: "Closed" })).toHaveCount(0);

    await closeAll.click();
    await dialog(owner).getByRole("button", { name: "Close all dates" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(owner.getByRole("listitem").filter({ hasText: "Open" })).toHaveCount(0);
    await expect(closeAll).toBeDisabled();

    // Reopen one from its edit dialog.
    const first = owner.getByRole("listitem").first();
    await first.getByRole("button", { name: /^Edit/ }).click();
    await owner.getByLabel("Open for responses").check();
    await dialog(owner).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(first).toContainText("Open");
  } finally {
    for (const o of before.options) {
      await call(owner, "PUT", `/admin/dates/${o.id}`, {
        label: o.label,
        startDate: o.startDate,
        endDate: o.endDate,
        note: o.note,
        sortOrder: o.sortOrder,
        isOpen: o.isOpen,
      });
    }
    await owner.context().close();
  }
});

test("locking in the event date makes the guest page read-only until it is unlocked", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  try {
    await guest.page.goto("/guest");
    await expect(guest.page.getByRole("link", { name: "Edit your information" })).toBeVisible();

    await owner.goto("/admin/dates");
    const option = owner.getByRole("listitem").filter({ hasText: "Jul 16 to 18, 2027" });
    await option.getByRole("button", { name: /^Lock in/ }).click();
    await expect(dialog(owner)).toContainText("no longer be able to edit");
    await expect(dialog(owner)).toContainText("An admin can unlock it.");
    await dialog(owner).getByRole("button", { name: "Lock in date" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(owner.getByText("The event date is locked in: Jul 16 to 18, 2027")).toBeVisible();
    await expect(option).toContainText("Event date");
    await expect(owner.getByRole("button", { name: /^Lock in/ })).toHaveCount(0);
    await owner.goto("/admin/availability");
    await expect(owner.getByText("Locked in: Jul 16 to 18, 2027")).toBeVisible();

    await guest.page.reload();
    await expect(guest.page.getByText("Edits are closed.", { exact: true })).toBeVisible();
    await expect(guest.page.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
    await guest.page.goto("/guest/availability");
    await expect(guest.page).toHaveURL(/\/guest$/);

    await owner.goto("/admin/dates");
    await owner.getByRole("button", { name: "Unlock" }).click();
    await dialog(owner).getByRole("button", { name: "Unlock" }).click();
    await expect(dialog(owner)).toHaveCount(0);
    await expect(owner.getByText("Proposed dates, not final plans.")).toBeVisible();

    await guest.page.reload();
    await expect(guest.page.getByRole("link", { name: "Edit your information" })).toBeVisible();
  } finally {
    await call(owner, "PUT", "/admin/lock", { dateOptionId: null });
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("a guest is removed after a confirmation that names them", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const guest = await createGuest(browser);
  try {
    await openGuest(owner, guest);
    const remove = owner.getByRole("button", { name: "Remove this guest" });
    await remove.click();
    await expect(dialog(owner).getByRole("heading")).toHaveText(`Remove ${guest.name}?`);
    await expect(dialog(owner)).toContainText("This cannot be undone.");
    await dialog(owner).getByRole("button", { name: "Keep guest" }).click();
    await expect(remove).toBeFocused();

    await remove.click();
    await dialog(owner).getByRole("button", { name: "Remove guest" }).click();
    await expect(owner).toHaveURL(/\/admin\/guests$/);
    await expect(owner.getByText("The guest was removed")).toBeVisible();
    await search(owner).fill(guest.national);
    await expect(owner.getByRole("heading", { name: "No matching guests" })).toBeVisible();

    // Their session is gone too.
    await guest.page.goto("/guest");
    await expect(guest.page).toHaveURL(/\/phone$/);
  } finally {
    await removeGuest(owner, guest);
    await owner.context().close();
  }
});

test("dialogs trap focus, close on Escape, and the wipe needs its exact phrase", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  await owner.goto("/admin/dates");
  const add = owner.getByRole("button", { name: "+ Add date option" });
  await add.focus();
  await owner.keyboard.press("Enter");
  await expect(dialog(owner)).toHaveAttribute("aria-modal", "true");
  await expect(owner.getByLabel("Label")).toBeFocused();
  const inside = () => owner.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
  for (let i = 0; i < 12; i++) {
    await owner.keyboard.press("Tab");
    expect(await inside()).toBe(true);
  }
  for (let i = 0; i < 12; i++) {
    await owner.keyboard.press("Shift+Tab");
    expect(await inside()).toBe(true);
  }
  await owner.getByLabel("Label").fill("Never saved");
  await owner.keyboard.press("Escape");
  await expect(dialog(owner)).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(owner.getByText("Never saved")).toHaveCount(0);

  // The danger zone is the owner's, and its button stays off until the phrase matches.
  await owner.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await owner.getByRole("button", { name: "Delete all guest data" }).click();
  await expect(dialog(owner)).toContainText("cannot be undone");
  const confirm = dialog(owner).getByRole("button", { name: "Delete all guest data" });
  const phrase = owner.getByLabel(`Type ${WIPE_PHRASE} to confirm`);
  await expect(confirm).toBeDisabled();
  await phrase.fill(WIPE_PHRASE.toLowerCase());
  await expect(confirm).toBeDisabled();
  await phrase.fill(`${WIPE_PHRASE} `);
  await expect(confirm).toBeDisabled();
  await phrase.fill(WIPE_PHRASE);
  await expect(confirm).toBeEnabled();
  // Not confirmed: the local database is shared with the other tests.
  await dialog(owner).getByRole("button", { name: "Keep everything" }).click();
  await expect(dialog(owner)).toHaveCount(0);
  await owner.context().close();
});

test("no admin screen scrolls sideways at 320px", async ({ browser }) => {
  const owner = await ownerPage(browser);
  await owner.setViewportSize({ width: 320, height: 640 });

  await owner.goto("/admin/guests");
  const wrap = owner.getByRole("region", { name: "Guest list" });
  await expect(wrap).toBeVisible();
  await expectNoSidewaysScroll(owner);
  // The table scrolls inside its own container, and says so.
  expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(owner.getByText("Scroll sideways for all columns.")).toBeVisible();
  await search(owner).fill("nobody-has-this-name-zzz");
  await expectNoSidewaysScroll(owner);
  await search(owner).fill(OWNER_NATIONAL);

  await owner.getByRole("table").locator("tbody th a").click();
  await expect(owner.getByRole("heading", { name: "Event role" })).toBeVisible();
  await expectNoSidewaysScroll(owner);

  await owner.goto("/admin/availability");
  await expect(owner.getByRole("region", { name: "Availability grid" })).toBeVisible();
  await expectNoSidewaysScroll(owner);

  await owner.goto("/admin/dates");
  await expect(owner.getByRole("listitem").first()).toBeVisible();
  await expectNoSidewaysScroll(owner);
  await owner.getByRole("button", { name: /^Edit/ }).first().click();
  await expect(dialog(owner)).toBeVisible();
  await expectNoSidewaysScroll(owner);
  await owner.keyboard.press("Escape");

  await owner.goto("/admin/settings");
  await owner.getByRole("button", { name: "Delete all guest data" }).click();
  await expect(dialog(owner)).toBeVisible();
  await expectNoSidewaysScroll(owner);
  await owner.context().close();
});

test("the dashboard has a sidebar on a wide screen @desktop", async ({ browser }) => {
  const owner = await ownerPage(browser);
  const nav = owner.getByRole("navigation", { name: "Event dashboard" }).first();
  await expect(nav.getByRole("link", { name: "Guests" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Availability" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Date options" })).toBeVisible();
  await expect(owner.getByRole("link", { name: /Back to guest page/ })).toBeVisible();
  await expectNoSidewaysScroll(owner);
  await owner.context().close();
});
