import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import {
  choose,
  completeAvailability,
  completeDetails,
  dateGroups,
  EVENT_PASSWORD,
  enterCode,
  expectNoSidewaysScroll,
  fillDetails,
  helpPickTheDates,
  openEditor,
  requestCode,
  signIn,
  signUp,
  testPerson,
  uniquePhone,
  unlock,
  whosIn,
  yourInformation,
} from "./helpers";

test("a new guest signs up, is thanked, and lands on the guest page", async ({ page }) => {
  const person = testPerson();
  const phone = uniquePhone();
  await unlock(page);
  await requestCode(page, phone.national);
  // The number is masked on the code screen.
  await expect(page.getByText(`+1 ••• ••• ${phone.national.slice(-4)}`)).toBeVisible();
  await expect(page.getByLabel("Verification code")).toHaveAttribute(
    "autocomplete",
    "one-time-code",
  );
  await expect(page.getByLabel("Verification code")).toHaveAttribute("inputmode", "numeric");
  await enterCode(page);

  await expect(page).toHaveURL(/\/details$/);
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  // The Signal username only appears for Signal users.
  await expect(page.getByLabel(/Signal username/)).toHaveCount(0);
  await choose(page, "Are you on Signal?", "Yes");
  await expect(page.getByLabel(/Signal username/)).toBeVisible();
  await completeDetails(page, person);

  await expect(page.getByText("Step 3 of 3")).toBeVisible();
  const groups = dateGroups(page);
  await expect(groups).toHaveCount(4);
  // Real dates, and nothing chosen for the guest.
  await expect(page.getByRole("heading", { name: "Jul 2 to 4, 2027" })).toBeVisible();
  await expect(page.getByText(/Weekend A|Dates TBC|to be confirmed/i)).toHaveCount(0);
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await groups.nth(0).locator("label", { hasText: "Yes" }).click();
  await groups.nth(1).locator("label", { hasText: "Maybe" }).click();
  await groups.nth(2).locator("label", { hasText: /^No$/ }).click();
  await groups.nth(3).locator("label", { hasText: "Yes" }).click();
  await page.getByLabel(/Anything else/).fill("Arriving late on Friday.");
  await page.getByRole("button", { name: "Save availability" }).click();

  await expect(page).toHaveURL(/\/thank-you$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(person.firstName);
  // Local fake mode reports both messages as sent.
  await expect(page.getByText("Confirmation sent.")).toBeVisible();
  await page.getByRole("link", { name: "See who’s in" }).click();

  await expect(page).toHaveURL(/\/guest$/);
  await expect(page.getByText("This is a private event.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Hey, ${person.firstName}.`);
  await expect(page.getByText("Arriving late on Friday.")).toBeVisible();
  await expect(
    page.getByText(`${person.firstName} ${person.lastName}`, { exact: true }),
  ).toBeVisible();
  // The shared lists never carry a full surname, email or number.
  const roster = whosIn(page);
  await expect(roster).toBeVisible();
  await expect(roster).not.toContainText(person.lastName);
  await expect(roster).not.toContainText("@");
  await expect(roster).not.toContainText(phone.national.slice(-4));
  // Sign out lives in the panel footer.
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  // An ordinary guest gets no admin link, and the admin route sends them back.
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/guest$/);
});

test("a returning guest resumes at the step they had reached", async ({ page }) => {
  // Waits out the server's resend delay for the second code.
  test.slow();
  const phone = uniquePhone();
  await signIn(page, phone.national);
  await completeDetails(page, testPerson());

  // A signed-in guest cannot skip ahead, and a reload keeps their place.
  await page.goto("/guest");
  await expect(page).toHaveURL(/\/availability$/);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/phone$/);

  // Asking for a second code straight away is refused with the server's wait.
  await page.getByLabel("Mobile number").fill(phone.national);
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page.getByText("A little too fast.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again shortly" })).toBeDisabled();
  // The number is still there once the wait is over.
  await expect(page.getByRole("button", { name: "Text me a code" })).toBeEnabled({
    timeout: 40_000,
  });
  await expect(page.getByLabel("Mobile number")).toHaveValue(phone.national);
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page).toHaveURL(/\/verify$/);
  await enterCode(page);

  await expect(page).toHaveURL(/\/availability$/);
  await completeAvailability(page, "Maybe");
});

test("a wrong code is explained and the right one still works", async ({ page }) => {
  await unlock(page);
  await requestCode(page, uniquePhone().national);
  await page.getByLabel("Verification code").fill("123456");
  await page.getByRole("button", { name: "Verify & continue" }).click();
  await expect(page.getByText("That code did not match. Try again.")).toBeVisible();
  await expect(page.getByLabel("Verification code")).toHaveValue("123456");
  await expect(page.getByText(/Resend in \d:\d\d/)).toBeVisible();
  // Pasted codes with spaces are tidied into six digits.
  await page.getByLabel("Verification code").fill("000 000");
  await expect(page.getByLabel("Verification code")).toHaveValue("000000");
  await page.getByRole("button", { name: "Verify & continue" }).click();
  await expect(page).toHaveURL(/\/details$/);
});

test("an invalid phone number is caught without losing it", async ({ page }) => {
  await unlock(page);
  await page.getByLabel("Mobile number").fill("202 55");
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page.getByText(/Enter a valid mobile number/)).toBeVisible();
  await expect(page.getByLabel("Mobile number")).toHaveValue("202 55");
  await expect(page.getByLabel("Mobile number")).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/phone$/);
  await expect(page.getByLabel("Country")).toHaveValue("US");
});

test("validation errors keep what was entered", async ({ page }) => {
  await signIn(page, uniquePhone().national);
  await expect(page).toHaveURL(/\/details$/);

  await page.getByLabel("First name", { exact: true }).fill("Testy");
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  // Leaving the field flags the address straight away, before any submit.
  await page.getByLabel("Email", { exact: true }).blur();
  await expect(page.getByLabel("Email", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#email-error")).toContainText("Enter a valid email address");
  // No error summary yet: that only appears after a submit attempt.
  await expect(page.getByRole("alert")).toHaveCount(0);
  await choose(page, /plus-one/, "Yes");
  await page.getByLabel(/plus-one’s first name/i).fill("Guesty");
  await page.getByLabel("Plus-one’s mobile number", { exact: true }).fill("12345");
  await page.getByRole("button", { name: "Continue to dates" }).click();

  const summary = page.getByRole("alert");
  await expect(summary).toContainText("answers need attention");
  await expect(summary).toBeFocused();
  await expect(page).toHaveURL(/\/details$/);
  await expect(page.getByLabel("Last name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(
    page.getByText("Enter a valid email address", { exact: false }).last(),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveAttribute("aria-invalid", "true");
  // Everything typed is still there.
  await expect(page.getByLabel("First name", { exact: true })).toHaveValue("Testy");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("not-an-email");
  await expect(page.getByLabel(/plus-one’s first name/i)).toHaveValue("Guesty");
  await expect(page.getByLabel("Plus-one’s mobile number", { exact: true })).toHaveValue("12345");
  await expect(page.getByLabel("Plus-one’s mobile number", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  // The summary links to the first problem.
  await summary.getByRole("link", { name: "Enter your last name." }).click();
  await expect(page.getByLabel("Last name", { exact: true })).toBeFocused();

  const person = testPerson();
  await fillDetails(page, person);
  await page.getByRole("button", { name: "Continue to dates" }).click();
  await expect(page).toHaveURL(/\/availability$/);

  // A missing date answer is named, and the answers given and the note stay put.
  const groups = dateGroups(page);
  await groups.nth(0).locator("label", { hasText: "Maybe" }).click();
  await page.getByLabel(/Anything else/).fill("Keep this note.");
  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(page.getByRole("alert")).toContainText("3 answers are missing.");
  await expect(page).toHaveURL(/\/availability$/);
  await expect(groups.nth(0).getByRole("radio", { name: "Maybe" })).toBeChecked();
  await expect(groups.nth(1)).toHaveAttribute("aria-invalid", "true");
  await expect(groups.nth(1).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByLabel(/Anything else/)).toHaveValue("Keep this note.");
});

test("a guest edits everything in one save; a locked event is read-only; an ended session re-verifies", async ({
  page,
  context,
}) => {
  const person = await signUp(page);

  // Names appear as first name and last initial, with this guest's own marked.
  const shortName = `${person.firstName} ${person.lastName.charAt(0)}.`;
  const firstDate = whosIn(page).getByRole("listitem").first();
  if ((await firstDate.getByText("No other replies yet.").count()) === 0) {
    await expect(
      firstDate.getByRole("listitem").filter({ hasText: `${shortName} (you)` }),
    ).toBeVisible();
  }

  await openEditor(page);
  // The verified number is shown but cannot be changed.
  await expect(page.getByLabel("Verified mobile")).toHaveAttribute("readonly", "");
  await expect(page.getByLabel("First name", { exact: true })).toHaveValue(person.firstName);
  // Consent was recorded at sign-up: there is nothing to tick here.
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByText("Event text and email consent recorded.")).toBeVisible();
  await page.getByLabel("First name", { exact: true }).fill("Renamed");
  await page.getByLabel("On Signal?").selectOption("yes");
  await page.getByLabel(/Signal username/).fill("renamed.01");
  await expect(page.getByLabel("Jul 2 to 4, 2027")).toHaveValue("yes");
  await page.getByLabel("Jul 2 to 4, 2027").selectOption("no");
  await page.getByLabel(/Anything else/).fill("Changed my mind about the first one.");

  // Details and availability travel in one request.
  const saves: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") saves.push(new URL(r.url()).pathname);
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/guest$/);
  expect(saves).toEqual(["/api/me/registration"]);
  await expect(page.getByText("Your changes are saved.")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Hey, Renamed.");
  const info = yourInformation(page);
  await expect(info.getByText("renamed.01", { exact: true })).toBeVisible();
  await expect(info.getByText("Changed my mind about the first one.")).toBeVisible();
  const answers = info.getByRole("listitem");
  await expect(answers.nth(0)).toContainText("No");
  await expect(answers.nth(1)).toContainText("Yes");
  // The notice is shown once: it is gone after a reload.
  await page.reload();
  await expect(info.getByText("renamed.01", { exact: true })).toBeVisible();
  await expect(page.getByText("Your changes are saved.")).toHaveCount(0);

  // The same guest, to stay inside the local limit on code requests per run.
  await lockedThenSignedOut(page, context);
});

async function lockedThenSignedOut(page: Page, context: BrowserContext) {
  // Stand in for an admin locking in the date, without changing the shared local database.
  const locked = (extra: object) => async (route: Route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), locked: true, ...extra } });
  };
  await page.route("**/api/state", locked({}));
  await page.route("**/api/hub", locked({ lockedOptionId: "jul-16" }));
  await page.reload();
  await expect(page.getByText("Edits are closed.", { exact: true })).toBeVisible();
  // Saved answers stay readable, and the edit action gives way to a read-only note.
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
  await expect(yourInformation(page).getByText("renamed.01", { exact: true })).toBeVisible();
  await expect(page.getByText("Information is read-only")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
  for (const path of ["/guest/edit", "/guest/details", "/guest/availability"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/guest$/);
  }
  await page.unrouteAll({ behavior: "wait" });

  await page.goto("/guest");
  await expect(page.getByRole("link", { name: "Edit your information" })).toBeVisible();
  await context.clearCookies({ name: "rsvp_session" });
  await page.getByRole("link", { name: "Edit your information" }).click();
  await expect(page).toHaveURL(/\/phone$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome back.");
  await expect(page.getByText("Your answers are still saved.")).toBeVisible();
  await expect(page.getByLabel("Mobile number")).toBeVisible();
  // Nothing private is left on the screen.
  await expect(page.getByText("renamed.01")).toHaveCount(0);
}

test("availability can be completed with the keyboard alone", async ({ page }) => {
  await signIn(page, uniquePhone().national);
  await completeDetails(page, testPerson());

  const groups = dateGroups(page);
  await expect(groups).toHaveCount(4);
  await groups.nth(0).getByRole("radio", { name: "Yes" }).focus();
  // Space picks the focused answer; arrows move within a group; Tab moves to the next group.
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(groups.nth(0).getByRole("radio", { name: "Yes" })).toBeChecked();
  await expect(groups.nth(1).getByRole("radio", { name: "Maybe" })).toBeChecked();
  await expect(groups.nth(2).getByRole("radio", { name: "No" })).toBeChecked();
  await expect(groups.nth(3).getByRole("radio", { name: "Yes" })).toBeChecked();

  await page.keyboard.press("Tab");
  await expect(page.getByLabel(/Anything else/)).toBeFocused();
  await page.keyboard.type("Typed without a mouse.");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Save availability" })).toBeFocused();
  // A confirmation that has not gone out yet must be shown as queued, never as sent.
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { email: "queued" } }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/thank-you$/);
  await expect(page.getByText("Email queued.")).toBeVisible();
  await expect(page.getByText("Your email confirmation is queued.")).toBeVisible();
  await expect(page.getByText("Confirmation sent.")).toHaveCount(0);
});

test("no guest screen scrolls sideways at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/invite");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto(`/invite?k=${EVENT_PASSWORD}`);
  await expect(helpPickTheDates(page)).toBeVisible();
  await expectNoSidewaysScroll(page);
  await helpPickTheDates(page).click();
  await expect(page.getByLabel("Mobile number")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await requestCode(page, uniquePhone().national);
  await expectNoSidewaysScroll(page);
  await enterCode(page);

  await expect(page).toHaveURL(/\/details$/);
  // Open the conditional fields and the error summary: the widest this screen gets.
  await choose(page, "Are you on Signal?", "Yes");
  await choose(page, /plus-one/, "Yes");
  await page.getByRole("button", { name: "Continue to dates" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await completeDetails(page, testPerson());

  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await completeAvailability(page, "Maybe");
  await expect(page.getByText(/Confirmation sent|Your answers are saved/)).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.getByRole("link", { name: "See who’s in" }).click();
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await openEditor(page);
  // Open the conditional fields and the error messages: the widest the editor gets.
  await page.getByLabel("On Signal?").selectOption("yes");
  await page.getByLabel("Request a plus-one?").selectOption("yes");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expectNoSidewaysScroll(page);
  // At this width the field pairs stack.
  const first = await page.getByLabel("First name", { exact: true }).boundingBox();
  const last = await page.getByLabel("Last name", { exact: true }).boundingBox();
  expect(first && last && last.y > first.y + first.height - 1).toBe(true);
});

test("a plus-one needs a first name, last name and a number chosen with the country picker", async ({
  page,
}) => {
  await signIn(page, uniquePhone().national);
  await fillDetails(page, testPerson());
  await choose(page, /plus-one/, "Yes");
  await page.getByRole("button", { name: "Continue to dates" }).click();

  const summary = page.getByRole("alert");
  await expect(summary).toContainText("Enter your plus-one’s first name.");
  await expect(summary).toContainText("Enter your plus-one’s last name.");
  await expect(summary).toContainText("Enter your plus-one’s mobile number.");

  await page.getByLabel("Plus-one’s first name").fill("Robin");
  await page.getByLabel("Plus-one’s last name").fill("Example");
  // A UK number typed the way people write it at home, with the country picked from the list.
  await page.getByLabel("Plus-one’s country").selectOption("GB");
  await page.getByLabel("Plus-one’s mobile number", { exact: true }).fill("07400 123456");
  await page.getByRole("button", { name: "Continue to dates" }).click();
  await expect(page).toHaveURL(/\/availability$/);

  await completeAvailability(page);
  await page.getByRole("link", { name: "See who’s in" }).click();
  await expect(page.getByText("Requested · Robin Example")).toBeVisible();
  await expect(page.getByText("+44 7400 123456")).toBeVisible();

  // Editing shows the saved number split back into its country and national digits.
  await openEditor(page);
  await expect(page.getByLabel("Plus-one’s country")).toHaveValue("GB");
  await expect(page.getByLabel("Plus-one mobile", { exact: true })).toHaveValue("07400 123456");
});
