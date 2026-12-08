import { expect, test } from "@playwright/test";
import {
  EVENT_PASSWORD,
  expectNoSidewaysScroll,
  helpPickTheDates,
  poster,
  readYourInvitation,
  VENUE_WORDS,
} from "./helpers";

test("wrong password is explained, then the right one opens the story and then the phone step", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/invite$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The weekend starts here.");
  await expect(page.getByText("A private invitation")).toBeVisible();
  // Before the password the masthead carries the hosts' mark and nothing about the place.
  await expect(page.getByRole("banner")).not.toContainText(VENUE_WORDS);
  await expect(page.locator("body")).not.toContainText(VENUE_WORDS);

  const password = page.getByLabel("Event password", { exact: true });
  await password.fill("not-the-password");
  await page.getByRole("button", { name: "Step inside" }).click();
  await expect(page.getByText("That password didn’t match.")).toBeVisible();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  // The attempt stays in the field, still masked.
  await expect(password).toHaveValue("not-the-password");
  await expect(password).toHaveAttribute("type", "password");

  await page.getByRole("button", { name: "Show event password" }).click();
  await expect(password).toHaveAttribute("type", "text");

  await password.fill(EVENT_PASSWORD);
  await page.getByRole("button", { name: "Step inside" }).click();
  // The reveal comes first, with one way forward.
  await expect(page).toHaveURL(/\/story$/);
  await expect(poster(page)).toBeVisible();
  // The venue arrives with the accepted password: its name and town are on the masthead.
  await expect(page.getByRole("banner")).toContainText("Juniper Point Lodge");
  await expect(page.getByRole("banner")).toContainText("Lake Marlow, Oregon");
  // The poster button only scrolls to the invitation. It sends nothing and goes nowhere.
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  await readYourInvitation(page).click();
  await expect(page).toHaveURL(/\/story$/);
  await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeFocused();
  await expect(page.getByText("Help us choose a July weekend", { exact: false })).toBeVisible();
  await expect(page.getByText("at Juniper Point Lodge in the Cascade lakes")).toBeVisible();
  await expect(
    page.getByText("First, verify your number. Then add your details and availability."),
  ).toBeVisible();
  expect(requests).toEqual([]);

  // Only the action under the invitation starts sign-up.
  await helpPickTheDates(page).click();
  await expect(page).toHaveURL(/\/phone$/);
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
});

test("an invite link unlocks the site and its password leaves the address bar", async ({
  page,
}) => {
  await page.goto(`/invite?k=${EVENT_PASSWORD}`);
  await expect(page).toHaveURL(/\/story$/);
  expect(page.url()).not.toContain(EVENT_PASSWORD);
  expect(page.url()).not.toContain("k=");
  await helpPickTheDates(page).click();
  await expect(page).toHaveURL(/\/phone$/);

  // The unlock is remembered by cookie, not by the link. A later visit with the password
  // but no sign-in goes straight to the phone step: the invitation is not shown unasked.
  for (const path of ["/invite", "/"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/phone$/);
  }
  // Asking for the invitation by its own address always works once the password is known.
  await page.goto("/story");
  await expect(page).toHaveURL(/\/story$/);
  await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeVisible();
});

test("an invite link with a wrong password is stripped and explained", async ({ page }) => {
  await page.goto("/invite?k=stale-password");
  await expect(page.getByText("That password didn’t match.")).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/);
});

test("signed-out visitors cannot reach guest pages", async ({ page }) => {
  await page.goto("/guest");
  await expect(page).toHaveURL(/\/invite$/);
  // Nor the invitation: it needs the event password first.
  await page.goto("/story");
  await expect(page).toHaveURL(/\/invite$/);
  await expect(page.getByRole("heading", { name: /A little getaway/ })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(VENUE_WORDS);
});

test("the site asks search engines to stay away and loads nothing from elsewhere", async ({
  page,
  request,
  baseURL,
}) => {
  const origins = new Set<string>();
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith("http")) origins.add(url.origin);
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect([...origins]).toEqual([new URL(baseURL ?? "").origin]);
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).toContain("Disallow: /");
});

test("health endpoint reaches the database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ ok: true, dateOptions: 4 });
});

test("the entrance is a centred panel with no artwork on a wide screen @desktop", async ({
  page,
}) => {
  await page.goto("/");
  const viewport = page.viewportSize();
  const panel = await page.locator(".gate-panel").boundingBox();
  if (!viewport || !panel) throw new Error("The entrance panel is missing");
  expect(panel.width).toBeLessThanOrEqual(410);
  expect(Math.abs(panel.x + panel.width / 2 - viewport.width / 2)).toBeLessThan(2);
  await expect(page.getByRole("img")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});
