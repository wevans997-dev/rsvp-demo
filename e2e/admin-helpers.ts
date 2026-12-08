import { type Browser, type BrowserContext, expect, type Page } from "@playwright/test";
import type { AdminGuestsResponse } from "../src/shared/admin-api";
import {
  completeDetails,
  dateGroups,
  type Person,
  signIn,
  testPerson,
  uniquePhone,
} from "./helpers";

/** Set-up shared by the dashboard and planner tests. */

/** Local fake mode: this fictional number is the owner. See README. */
export const OWNER_NATIONAL = "2025550100";

/** Same-origin call from the page, with its cookies. Used only to set up and restore state. */
export async function call<T>(page: Page, method: string, path: string, body?: object): Promise<T> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const response = await fetch(`/api${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
      return response.json();
    },
    { method, path, body },
  ) as Promise<T>;
}

/** Signs the owner in, finishing their own signup first if the local database is new. */
export async function ownerPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, OWNER_NATIONAL);
  await expect(page).toHaveURL(/\/(details|availability|guest)$/);
  if (page.url().endsWith("/details")) {
    await completeDetails(page, {
      firstName: "Owner",
      lastName: "Testhost",
      email: "owner@example.com",
    });
  }
  if (page.url().endsWith("/availability")) await answerDates(page, ["Yes"]);
  await page.goto("/admin/guests");
  await expect(page.getByRole("heading", { level: 1, name: "Guests" })).toBeVisible();
  return page;
}

/** Answers the open dates in order, repeating the last answer if there are more dates. */
export async function answerDates(page: Page, answers: string[]) {
  const groups = dateGroups(page);
  await expect(groups.first()).toBeVisible();
  const all = await groups.all();
  for (const [i, group] of all.entries()) {
    const answer = answers[Math.min(i, answers.length - 1)] ?? "Yes";
    await group.locator("label", { hasText: new RegExp(`^${answer}$`) }).click();
  }
  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(page).toHaveURL(/\/thank-you$/);
}

export interface TestGuest {
  person: Person;
  name: string;
  national: string;
  context: BrowserContext;
  page: Page;
}

/** A complete guest in their own browser context, with known answers. */
export async function createGuest(browser: Browser, answers = ["Yes"]): Promise<TestGuest> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const person = testPerson();
  const { national } = uniquePhone();
  await signIn(page, national);
  await completeDetails(page, person);
  await answerDates(page, answers);
  return { person, name: `${person.firstName} ${person.lastName}`, national, context, page };
}

/** Tidies up a test guest so the shared local database does not fill with them. */
export async function removeGuest(owner: Page, guest: TestGuest) {
  const { guests } = await call<AdminGuestsResponse>(owner, "GET", "/admin/guests");
  const found = guests.find((g) => g.phone === `+1${guest.national}`);
  if (found) await call(owner, "DELETE", `/admin/guests/${found.id}`);
  await guest.context.close();
}

export const search = (page: Page) => page.getByRole("searchbox", { name: /Search guests/ });
export const dialog = (page: Page) => page.getByRole("dialog");

export async function openGuest(owner: Page, guest: TestGuest) {
  await owner.goto("/admin/guests");
  await search(owner).fill(guest.national);
  await owner.getByRole("link", { name: guest.name }).click();
  await expect(owner.getByRole("heading", { level: 1, name: guest.name })).toBeVisible();
}
