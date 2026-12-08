import { randomInt } from "node:crypto";
import { expect, type Page } from "@playwright/test";

/** Local fake mode: see README. Nothing here is a real credential or a real person. */
export const EVENT_PASSWORD = "letmein";
export const TEXT_CODE = "000000";

/** A fresh US-format number for every call, so tests never share a guest. */
export function uniquePhone(): { national: string; e164: string } {
  const exchange = String(randomInt(200, 1000)).replace(/11$/, "12");
  const national = `202${exchange}${String(randomInt(0, 10_000)).padStart(4, "0")}`;
  return { national, e164: `+1${national}` };
}

export interface Person {
  firstName: string;
  lastName: string;
  email: string;
}

export function testPerson(): Person {
  // Wide enough that a search by this email never matches a guest left by an earlier run.
  const tag = randomInt(1_000_000, 10_000_000);
  return { firstName: "Testy", lastName: `Mc${tag}`, email: `testy.${tag}@example.com` };
}

/** The button on the poster. It scrolls to the invitation and starts nothing. */
export const readYourInvitation = (page: Page) =>
  page.getByRole("link", { name: "Read your invitation" });

/** The action under the invitation. Only this one begins sign-up. */
export const helpPickTheDates = (page: Page) =>
  page.getByRole("button", { name: "Help pick the dates" });

/** Opens the site through an invite link: the poster and invitation first, then the phone step. */
export async function unlock(page: Page) {
  await page.goto(`/invite?k=${EVENT_PASSWORD}`);
  await expect(page).toHaveURL(/\/story$/);
  await helpPickTheDates(page).click();
  await expect(page).toHaveURL(/\/phone$/);
}

export async function requestCode(page: Page, national: string) {
  await page.getByLabel("Mobile number").fill(national);
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page).toHaveURL(/\/verify$/);
}

export async function enterCode(page: Page) {
  await page.getByLabel("Verification code").fill(TEXT_CODE);
  await page.getByRole("button", { name: "Verify & continue" }).click();
}

/** Gate, phone and code: ends on whichever step the guest is due. */
export async function signIn(page: Page, national: string) {
  await unlock(page);
  await requestCode(page, national);
  await enterCode(page);
}

const group = (page: Page, name: string | RegExp) => page.getByRole("radiogroup", { name });

/** Radios are drawn as buttons over visually hidden inputs, so click the visible label. */
export async function choose(page: Page, groupName: string | RegExp, answer: string) {
  await group(page, groupName)
    .locator("label", { hasText: new RegExp(`^${answer}$`) })
    .click();
  await expect(
    group(page, groupName).getByRole("radio", { name: answer, exact: true }),
  ).toBeChecked();
}

export async function fillDetails(page: Page, person: Person) {
  await page.getByLabel("First name", { exact: true }).fill(person.firstName);
  await page.getByLabel("Last name", { exact: true }).fill(person.lastName);
  await page.getByLabel("Email", { exact: true }).fill(person.email);
  await choose(page, "Are you on Signal?", "No");
  await choose(page, /plus-one/, "No");
  await page.getByRole("checkbox").check();
}

export async function completeDetails(page: Page, person: Person) {
  await expect(page).toHaveURL(/\/details$/);
  await fillDetails(page, person);
  await page.getByRole("button", { name: "Continue to dates" }).click();
  await expect(page).toHaveURL(/\/availability$/);
}

export const dateGroups = (page: Page) =>
  page.getByRole("radiogroup", { name: /^Your availability for/ });

/** Answers every open date with the same answer and saves. */
export async function completeAvailability(page: Page, answer = "Yes") {
  const groups = dateGroups(page);
  await expect(groups.first()).toBeVisible();
  for (const g of await groups.all()) {
    await g.locator("label", { hasText: new RegExp(`^${answer}$`) }).click();
  }
  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(page).toHaveURL(/\/thank-you$/);
}

/** A complete guest, standing on the guest page. */
export async function signUp(page: Page): Promise<Person> {
  const person = testPerson();
  await signIn(page, uniquePhone().national);
  await completeDetails(page, person);
  await completeAvailability(page);
  await page.getByRole("link", { name: "See who’s in" }).click();
  await expect(page).toHaveURL(/\/guest$/);
  return person;
}

/** Opens the combined editor from the guest page and waits for the saved values. */
export async function openEditor(page: Page) {
  await page.getByRole("link", { name: "Edit your information" }).click();
  await expect(page).toHaveURL(/\/guest\/edit$/);
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
}

export const whosIn = (page: Page) => page.getByRole("region", { name: "Who’s in" });
export const yourInformation = (page: Page) =>
  page.getByRole("region", { name: "Guest information" });

/** The poster on the reveal, found by the description that names the event and the venue. */
export const poster = (page: Page) =>
  page.getByRole("img", { name: /Summer Weekend at Juniper Point Lodge/ });

/**
 * Where the party is. Private until the event password is entered, so these words may
 * appear in tests only: never in the web app's source, and never on the public entrance.
 */
export const VENUE_WORDS = /Juniper|Marlow|Cascade/i;

export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `sideways overflow on ${new URL(page.url()).pathname}`).toBeLessThanOrEqual(0);
}
