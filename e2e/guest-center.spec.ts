import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type Route, test } from "@playwright/test";
import type { HubResponse, RegistrationRequest } from "../src/shared/api";
import {
  EVENT_PASSWORD,
  helpPickTheDates,
  openEditor,
  poster,
  readYourInvitation,
  signUp,
  VENUE_WORDS,
  whosIn,
  yourInformation,
} from "./helpers";
import { resetRateLimits } from "./rate-limits";

test.beforeEach(() => resetRateLimits());
test.afterAll(() => resetRateLimits());
// Some tests stand in for the server; a reply still in flight when one ends is not a failure.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const ART_FILE = "/art/collage-800.webp";
const REGISTRATION = "**/api/me/registration";

/** Every request path the page makes from now on. */
function watchRequests(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (r) => paths.push(new URL(r.url()).pathname));
  return paths;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

test.describe("artwork privacy", () => {
  test("the public entrance requests no artwork and names no venue, whatever happens on it", async ({
    page,
  }) => {
    const paths = watchRequests(page);
    // Everything the entrance is sent as text: pages, scripts, styles and API replies.
    const bodies: Promise<string>[] = [];
    page.on("response", (response) => {
      const type = response.headers()["content-type"] ?? "";
      if (/html|javascript|css|json/.test(type)) bodies.push(response.text().catch(() => ""));
    });
    await page.goto("/invite");
    await expect(page.getByLabel("Event password", { exact: true })).toBeVisible();
    await page.getByLabel("Event password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Step inside" }).click();
    await expect(page.getByText("That password didn’t match.")).toBeVisible();
    // Give any lazy image a chance to start before judging.
    await page.waitForLoadState("networkidle");

    expect(paths.filter((p) => p.startsWith("/art"))).toEqual([]);
    const images = paths.filter((p) => /\.(png|jpe?g|webp|avif|gif|svg)$/.test(p));
    // The arch and the glow are drawn in CSS: the tab icon is the only image.
    expect(images.every((p) => p === "/favicon.svg")).toBe(true);
    // Nothing is preloaded or embedded either.
    await expect(page.locator('link[rel="preload"][as="image"]')).toHaveCount(0);
    expect(await page.content()).not.toContain("/art/");

    // The venue is private too. It is not on the screen, not in the page, and not in
    // anything the browser was sent, a wrong password included.
    await expect(page.locator("body")).not.toContainText(VENUE_WORDS);
    expect(await page.content()).not.toMatch(VENUE_WORDS);
    expect(bodies.length).toBeGreaterThan(2);
    for (const text of await Promise.all(bodies)) expect(text).not.toMatch(VENUE_WORDS);
    const state = await page.request.get("/api/state");
    expect((await state.json()).venue).toBeNull();
  });

  test("the built site keeps artwork out of the bundle and out of public folders", () => {
    const root = path.resolve("dist/client");
    const files = filesUnder(root).map((file) => path.relative(root, file));
    expect(files.some((file) => file.startsWith("art/"))).toBe(true);
    const strayImages = files.filter(
      (file) =>
        /\.(png|jpe?g|webp|avif|gif|bmp|tiff?)$/i.test(file) &&
        !file.startsWith("art/") &&
        !file.startsWith("optin/") &&
        // The link preview card: public on purpose, text only, no poster art.
        file !== "invite-card.png",
    );
    expect(strayImages).toEqual([]);
    for (const file of files.filter((f) => /\.(js|css|html)$/.test(f))) {
      const text = readFileSync(path.join(root, file), "utf8");
      expect(text, `${file} embeds an image`).not.toMatch(/data:image\/(?!svg)/);
    }
  });

  test("artwork files answer 401 without the event password and 200 with it", async ({
    request,
  }) => {
    for (const file of [ART_FILE, "/art/collage-1254.avif", "/art/collage-480.jpg"]) {
      const refused = await request.get(file);
      expect(refused.status()).toBe(401);
      expect((await refused.body()).length).toBe(0);
      expect((await request.head(file)).status()).toBe(401);
    }

    expect((await request.post("/api/gate", { data: { password: EVENT_PASSWORD } })).ok()).toBe(
      true,
    );
    const allowed = await request.get(ART_FILE);
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()["content-type"]).toBe("image/webp");
    expect(allowed.headers()["cache-control"]).toMatch(/\bprivate\b/);
    expect(allowed.headers()["cache-control"]).not.toMatch(/public/);
    // A name that is not an image never falls through to a page.
    expect((await request.get("/art/missing.webp")).status()).toBe(404);
  });

  test("a refused image sends the visitor back to the entrance", async ({ page }) => {
    // The event password stops being accepted while the story is on screen.
    await page.route("**/art/**", (route) => route.fulfill({ status: 401, body: "" }));
    await page.goto(`/invite?k=${EVENT_PASSWORD}`);
    await expect(page).toHaveURL(/\/invite$/);
    await expect(page.getByLabel("Event password", { exact: true })).toBeVisible();
    await expect(page.getByRole("img")).toHaveCount(0);
  });
});

test.describe("story reveal", () => {
  test("the whole poster shows in a frame of at most 680px, with the button in the ribbon under it", async ({
    page,
  }) => {
    const boxes = async () => {
      const frame = await page.locator(".story-poster").boundingBox();
      const ribbon = await page.locator(".story-ribbon").boundingBox();
      const button = await readYourInvitation(page).boundingBox();
      if (!frame || !ribbon || !button) {
        throw new Error("The story is missing its poster, ribbon or button");
      }
      // The button sits in the middle of the ribbon's height. Its 3px shadow hangs below
      // its box, so the gap under the box is that much larger than the gap above.
      const above = button.y - ribbon.y;
      const below = ribbon.y + ribbon.height - (button.y + button.height);
      expect(above).toBeGreaterThanOrEqual(8);
      expect(Math.abs(below - 3 - above)).toBeLessThanOrEqual(2);
      return { frame, button };
    };
    const reveal = async (width: number) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/invite?k=${EVENT_PASSWORD}`);
      await expect(page).toHaveURL(/\/story$/);
      const img = poster(page);
      await expect(img).toBeVisible();
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
      // The whole square is shown: never cropped, never wider than the window or the cap.
      expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe("contain");
      const { frame } = await boxes();
      expect(Math.abs(frame.width - frame.height)).toBeLessThan(1);
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(width);
      expect(frame.width).toBeLessThanOrEqual(680);
      // The browser is told the poster's real width, so it never fetches more than it shows.
      expect(await img.getAttribute("sizes")).toBe("(max-width: 680px) 100vw, 680px");
      return boxes();
    };

    // Wide: the frame is capped and centred, and the button sits in the ribbon under it.
    for (const width of [1280, 768, 551]) {
      const wide = await reveal(width);
      expect(wide.frame.width).toBeGreaterThan(Math.min(width, 680) - 3);
      expect(Math.abs(wide.frame.x + wide.frame.width / 2 - width / 2)).toBeLessThan(2);
      expect(wide.button.y).toBeGreaterThanOrEqual(wide.frame.y + wide.frame.height);
      expect(wide.button.width).toBeLessThan(wide.frame.width / 2);
      expect(wide.button.height).toBeGreaterThanOrEqual(44);
    }

    // Compact: the poster takes the window's width and the full button sits below it.
    for (const width of [550, 390, 320]) {
      const narrow = await reveal(width);
      expect(narrow.frame.width).toBe(width);
      expect(narrow.button.y).toBeGreaterThanOrEqual(narrow.frame.y + narrow.frame.height);
      expect(narrow.button.height).toBeGreaterThanOrEqual(44);
      expect(narrow.button.width).toBeLessThanOrEqual(360);
      expect(narrow.button.width).toBeGreaterThanOrEqual(Math.min(width, 360) - 40);
    }

    // Keyboard focus is visible on the button. Enter moves to the invitation on the same
    // page and puts focus on its heading; it does not start sign-up.
    // The first stop is the skip link, then the masthead's link home; the button is next.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(readYourInvitation(page)).toBeFocused();
    expect(await readYourInvitation(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
      "solid",
    );
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/story$/);
    await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeFocused();
    await helpPickTheDates(page).click();
    await expect(page).toHaveURL(/\/phone$/);
  });

  test("reduced motion skips the reveal animation", async ({ page }) => {
    const animation = () => poster(page).evaluate((el) => getComputedStyle(el).animationName);
    await page.goto(`/invite?k=${EVENT_PASSWORD}`);
    await expect(page).toHaveURL(/\/story$/);
    await expect.poll(animation).toBe("story-unveil");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await animation()).toBe("none");
  });

  test("when the artwork cannot load there is still copy and a way on", async ({ page }) => {
    await page.route("**/art/**", (route) => route.abort());
    await page.goto(`/invite?k=${EVENT_PASSWORD}`);
    await expect(page).toHaveURL(/\/story$/);
    await expect(page.getByText("Your invitation is ready.")).toBeVisible();
    // The invitation and the way into sign-up do not wait for the picture.
    await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeVisible();
    await expect(helpPickTheDates(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Try artwork again" })).toBeVisible();
    await expect(page.getByRole("img")).toHaveCount(0);

    // Retrying brings the poster back once the image can be fetched.
    await page.unrouteAll({ behavior: "wait" });
    await page.getByRole("button", { name: "Try artwork again" }).click();
    await expect(poster(page)).toBeVisible();

    await page.route("**/art/**", (route) => route.abort());
    await page.reload();
    // A refresh keeps the guest on the invitation, which reads fine without the artwork.
    await expect(page).toHaveURL(/\/story$/);
    await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeVisible();
    // Arriving fresh on a later visit still goes straight to the phone step.
    await page.goto("/");
    await expect(page).toHaveURL(/\/phone$/);
    await expect(page.getByLabel("Mobile number")).toBeVisible();
    // From there the invitation is one link away, and comes back to the phone step.
    await page.getByRole("link", { name: "Read the invitation again" }).click();
    await expect(page).toHaveURL(/\/story$/);
    await helpPickTheDates(page).click();
    await expect(page).toHaveURL(/\/phone$/);
  });
});

/** Rewrites the guest page's data, to show states the shared local database cannot promise. */
async function rewriteHub(page: Page, change: (hub: HubResponse) => HubResponse) {
  await page.route("**/api/hub", async (route: Route) => {
    const response = await route.fetch();
    const hub = (await response.json()) as HubResponse;
    await route.fulfill({ response, json: change(hub) });
  });
}

test.describe("guest page", () => {
  test("who’s in shows counts and names on landing, with an empty state", async ({ page }) => {
    const person = await signUp(page);
    const me = `${person.firstName} ${person.lastName.charAt(0)}.`;
    await rewriteHub(page, (hub) => ({
      ...hub,
      options: hub.options.map((option, i) => ({
        ...option,
        myAnswer: i === 2 ? "maybe" : "yes",
        yes: i === 0 ? ["Avery Q.", me, "Noah S."] : i === 1 ? [me] : i === 2 ? [] : [me, "Jun R."],
        maybe: i === 0 ? ["Jun R."] : i === 2 ? [me, "Avery Q."] : [],
      })),
    }));
    await page.reload();

    // No click: the roster is on the page as it lands, in a panel of its own that comes
    // straight after the guest's information on a phone.
    const roster = whosIn(page);
    await expect(roster).toBeVisible();
    await expect(page.getByText("This is a private event.")).toBeVisible();
    const order = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
      const information = box(".guest-panel");
      return {
        greeting: box("h1")?.top ?? Number.NaN,
        details: box("#your-details-title")?.top ?? Number.NaN,
        informationEnd: information?.bottom ?? Number.NaN,
        roster: box(".glass-panel.roster")?.top ?? Number.NaN,
      };
    });
    expect(order.greeting).toBeLessThan(order.details);
    expect(order.details).toBeLessThan(order.roster);
    // Nothing sits between the two panels but their gap.
    expect(order.roster - order.informationEnd).toBeGreaterThanOrEqual(0);
    expect(order.roster - order.informationEnd).toBeLessThan(40);
    await expect(roster.getByRole("heading", { name: "Who’s in" })).toBeVisible();

    const weekends = roster.locator(".roster-weekend");
    await expect(weekends).toHaveCount(4);
    const first = weekends.nth(0);
    await expect(first.getByRole("heading", { name: "Jul 2 to 4, 2027" })).toBeVisible();
    await expect(first.locator(".roster-counts")).toContainText("3 Yes");
    await expect(first.locator(".roster-counts")).toContainText("1 Maybe");
    await expect(first.locator(".roster-group.yes")).toContainText("Yes");
    await expect(first.locator(".roster-group.yes").getByRole("listitem")).toHaveText([
      "Avery Q.",
      `${me} (you)`,
      "Noah S.",
    ]);
    await expect(first.locator(".roster-group.maybe")).toContainText("Maybe");
    await expect(first.locator(".roster-group.maybe").getByRole("listitem")).toHaveText(["Jun R."]);
    await expect(first.locator(".roster-mine")).toContainText("Yes");
    // The one weekend that clearly leads on Yes replies says so, in words.
    await expect(roster.getByText("Most yeses so far")).toHaveCount(1);
    await expect(first.getByText("Most yeses so far")).toBeVisible();

    const alone = weekends.nth(1);
    await expect(alone.locator(".roster-counts")).toContainText("1 Yes");
    await expect(alone.locator(".roster-counts")).toContainText("0 Maybe");
    await expect(alone.getByText("No other replies yet.")).toBeVisible();
    await expect(weekends.nth(2).locator(".roster-mine")).toContainText("Maybe");
    await expect(weekends.nth(2).locator(".roster-group.maybe")).toContainText(`${me} (you)`);

    // Nothing from the planner or anyone's contact details reaches this page.
    await expect(roster).not.toContainText(/confirmed|waitlist|rank|@/i);

    // A signed-in guest can reread the invitation from their page and come straight back.
    await page.getByRole("link", { name: "Read the invitation" }).click();
    await expect(page).toHaveURL(/\/story$/);
    await expect(page.getByRole("heading", { name: /A little getaway/ })).toBeVisible();
    await expect(helpPickTheDates(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Back to your guest page" }).click();
    await expect(page).toHaveURL(/\/guest$/);
  });

  test("loading and a failed refresh never invent answers", async ({ page }) => {
    await signUp(page);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/hub", async (route) => {
      await held;
      await route.abort();
    });
    await page.reload();
    await expect(
      page.getByText("Getting your saved details and the latest replies…"),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your details" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    release();
    await expect(page.getByText("We couldn’t load your information.")).toBeVisible();
    await expect(page.getByText("Your saved answers have not changed.")).toBeVisible();
    await expect(whosIn(page)).toHaveCount(0);

    await page.unrouteAll({ behavior: "wait" });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(whosIn(page)).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit your information" })).toBeVisible();
  });
});

const firstName = (page: Page) => page.getByLabel("First name", { exact: true });
const lastName = (page: Page) => page.getByLabel("Last name", { exact: true });

test.describe("combined editor", () => {
  test("validation marks the fields, focuses the first and keeps the draft", async ({ page }) => {
    await signUp(page);
    await openEditor(page);

    await lastName(page).fill("");
    await page.getByLabel("Email", { exact: true }).fill("not-an-email");
    // Leaving the field flags the address straight away.
    await page.getByLabel("Email", { exact: true }).blur();
    await expect(page.locator("#email-error")).toContainText("Enter a valid email address");

    // Switching the plus-one to No hides the fields but keeps what was typed.
    await page.getByLabel("Request a plus-one?").selectOption("yes");
    await page.getByLabel("Plus-one first name").fill("Robin");
    await page.getByLabel("Request a plus-one?").selectOption("no");
    await expect(page.getByLabel("Plus-one first name")).toHaveCount(0);
    await expect(page.getByText("kept here until you save or cancel")).toBeVisible();
    await page.getByLabel("Request a plus-one?").selectOption("yes");
    await expect(page.getByLabel("Plus-one first name")).toHaveValue("Robin");

    const saves = watchRequests(page);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert")).toContainText("A few details need attention.");
    await expect(lastName(page)).toBeFocused();
    await expect(lastName(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#last-name-error")).toHaveText("Enter your last name.");
    await expect(page.getByLabel("Plus-one last name")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Plus-one mobile", { exact: true })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page).toHaveURL(/\/guest\/edit$/);
    expect(saves.filter((p) => p.includes("registration"))).toEqual([]);
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue("not-an-email");
    await expect(page.getByLabel("Plus-one first name")).toHaveValue("Robin");

    // The server's own verdict is shown the same way.
    await lastName(page).fill("Kept");
    await page.getByLabel("Email", { exact: true }).fill("kept@example.com");
    await page.getByLabel("Request a plus-one?").selectOption("no");
    await page.route(REGISTRATION, (route) =>
      route.fulfill({
        status: 400,
        json: { error: "validation_failed", fields: { email: "invalid", note: "too_long" } },
      }),
    );
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByLabel("Email", { exact: true })).toBeFocused();
    await expect(page.locator("#email-error")).toContainText("Enter a valid email address");
    await expect(page.locator("#note-error")).toContainText("under 1,000 characters");
    await expect(lastName(page)).toHaveValue("Kept");
  });

  test("a stale editor is told the saved information changed, and keeps its draft", async ({
    page,
    browser,
  }) => {
    const person = await signUp(page);
    await openEditor(page);

    // The same guest saves from another tab while this editor is open.
    const other = await browser.newContext({ storageState: await page.context().storageState() });
    const second = await other.newPage();
    await second.goto("/guest/edit");
    await second.getByLabel(/Anything else/).fill("Saved from the other tab.");
    await second.getByRole("button", { name: "Save changes" }).click();
    await expect(second).toHaveURL(/\/guest$/);
    await other.close();

    await firstName(page).fill("Stale");
    await page.getByRole("button", { name: "Save changes" }).click();
    const notice = page
      .getByRole("status")
      .filter({ hasText: "Your saved information has changed." });
    await expect(notice).toBeVisible();
    await expect(notice).toBeFocused();
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(firstName(page)).toHaveValue("Stale");
    // Saving again from the stale draft is not on offer; loading the saved values is.
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

    await page.getByRole("button", { name: "Load saved information" }).click();
    await expect(page.getByLabel(/Anything else/)).toHaveValue("Saved from the other tab.");
    await expect(firstName(page)).toHaveValue(person.firstName);
    // With the newer values loaded, a save goes through.
    await firstName(page).fill("Fresh");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/guest$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Hey, Fresh.");
    await expect(yourInformation(page).getByText("Saved from the other tab.")).toBeVisible();
  });

  test("a closed weekend is read-only, and one that closes mid-save is named", async ({ page }) => {
    await signUp(page);
    await rewriteHub(page, (hub) => ({
      ...hub,
      options: hub.options.map((option, i) => (i === 0 ? { ...option, isOpen: false } : option)),
    }));
    await openEditor(page);
    // The closed weekend shows its saved answer and has no control.
    const closed = page.locator(".closed-date").filter({ hasText: "Jul 2 to 4, 2027" });
    await expect(closed).toContainText("Closed");
    await expect(closed).toContainText("Your answer:");
    await expect(closed).toContainText("Yes");
    await expect(page.getByLabel("Jul 2 to 4, 2027")).toHaveCount(0);
    await expect(page.getByLabel("Jul 9 to 11, 2027")).toBeEnabled();

    // A second weekend closes while the guest is editing: the server refuses the whole save.
    let sent: RegistrationRequest | null = null;
    await page.route(REGISTRATION, async (route) => {
      sent = route.request().postDataJSON() as RegistrationRequest;
      const second = Object.keys(sent.answers)[0];
      await route.fulfill({ status: 409, json: { error: "option_closed", optionIds: [second] } });
    });
    await firstName(page).fill("Drafted");
    await page.getByLabel("Jul 9 to 11, 2027").selectOption("no");
    await page.getByLabel("Jul 16 to 18, 2027").selectOption("maybe");
    await page.getByRole("button", { name: "Save changes" }).click();

    const notice = page.getByRole("status").filter({ hasText: "Jul 9 to 11, 2027 is closed." });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("nothing has been saved yet");
    // The closed weekend was left out of the request, and only open ones were sent.
    expect(Object.keys((sent as RegistrationRequest | null)?.answers ?? {})).toHaveLength(3);
    await expect(page.getByLabel("Jul 9 to 11, 2027")).toHaveCount(0);
    const nowClosed = page.locator(".closed-date").filter({ hasText: "Jul 9 to 11, 2027" });
    // Its saved answer is shown again, not the one the guest was trying to set.
    await expect(nowClosed).toContainText("Yes");
    // The rest of the draft is still there for another try.
    await expect(firstName(page)).toHaveValue("Drafted");
    await expect(page.getByLabel("Jul 16 to 18, 2027")).toHaveValue("maybe");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await expect(page).toHaveURL(/\/guest\/edit$/);
  });

  test("an event locked during editing saves nothing and returns to the read-only page", async ({
    page,
  }) => {
    const person = await signUp(page);
    await openEditor(page);
    await page.route(REGISTRATION, (route) =>
      route.fulfill({ status: 409, json: { error: "locked" } }),
    );
    await page.route("**/api/hub", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), locked: true } });
    });
    await firstName(page).fill("Toolate");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(/\/guest$/);
    await expect(page.getByText("Nothing was changed.")).toBeVisible();
    await expect(page.getByText("Edits are closed.", { exact: true })).toBeVisible();
    await expect(page.getByText("Information is read-only")).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit your information" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      `Hey, ${person.firstName}.`,
    );
  });

  test("a lost connection keeps the draft, and Try again resends the same operation", async ({
    page,
  }) => {
    await signUp(page);
    await openEditor(page);
    const operations: string[] = [];
    let offline = true;
    await page.route(REGISTRATION, async (route) => {
      operations.push((route.request().postDataJSON() as RegistrationRequest).operationId);
      if (offline) await route.abort();
      else await route.continue();
    });
    await firstName(page).fill("Patient");
    const save = page.getByRole("button", { name: "Save changes" });
    // A double press sends one request.
    await save.dblclick();
    await expect(page.getByRole("alert")).toContainText("Your changes have not saved.");
    expect(operations).toHaveLength(1);
    await expect(firstName(page)).toHaveValue("Patient");
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(page.getByText(/checking whether/i)).toHaveCount(0);

    offline = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page).toHaveURL(/\/guest$/);
    expect(operations).toHaveLength(2);
    expect(operations[1]).toBe(operations[0]);
    await expect(page.getByText("Your changes are saved.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Hey, Patient.");
  });

  test("cancel discards the draft, and leaving with unsaved changes asks first", async ({
    page,
  }) => {
    const person = await signUp(page);
    const beforeUnloadBlocked = () =>
      page.evaluate(() => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      });
    const questions: string[] = [];
    let answer: "accept" | "dismiss" = "dismiss";
    page.on("dialog", (dialog) => {
      questions.push(dialog.message());
      void dialog[answer]();
    });

    // An untouched editor lets the guest go without a question.
    await openEditor(page);
    expect(await beforeUnloadBlocked()).toBe(false);
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/guest$/);
    expect(questions).toEqual([]);

    await openEditor(page);
    await firstName(page).fill("Unsaved");
    expect(await beforeUnloadBlocked()).toBe(true);
    // Declining keeps the guest and the draft where they were.
    await page.getByRole("link", { name: "Cancel" }).click();
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain("Leave without saving?");
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(firstName(page)).toHaveValue("Unsaved");
    await page.goBack();
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(firstName(page)).toHaveValue("Unsaved");
    expect(questions).toHaveLength(2);
    await page.getByRole("button", { name: "Sign out" }).click();
    expect(questions).toHaveLength(3);
    await expect(page).toHaveURL(/\/guest\/edit$/);

    // Agreeing leaves, and nothing was saved.
    answer = "accept";
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/guest$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      `Hey, ${person.firstName}.`,
    );
    await expect(page.getByText("Your changes are saved.")).toHaveCount(0);
    expect(await beforeUnloadBlocked()).toBe(false);
  });

  test("old edit links open the editor at the matching part, and it works by keyboard alone", async ({
    page,
  }) => {
    await signUp(page);
    await page.goto("/guest/details");
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(page.getByRole("heading", { name: "Your details", exact: true })).toBeFocused();
    await page.goto("/guest/availability");
    await expect(page).toHaveURL(/\/guest\/edit$/);
    await expect(page.getByRole("heading", { name: "Your availability" })).toBeFocused();

    // From here on, no mouse: Tab moves on, typing fills, a letter picks from a dropdown.
    const tabTo = async (label: string | RegExp) => {
      const target = page.getByLabel(label);
      for (let presses = 0; presses < 40; presses += 1) {
        if (await target.evaluate((el) => el === document.activeElement)) return;
        await page.keyboard.press("Tab");
      }
      throw new Error(`Tab never reached ${label}`);
    };
    await tabTo("Jul 2 to 4, 2027");
    await page.keyboard.type("m");
    await expect(page.getByLabel("Jul 2 to 4, 2027")).toHaveValue("maybe");
    await tabTo("Jul 9 to 11, 2027");
    await page.keyboard.type("n");
    await tabTo(/Anything else/);
    await page.keyboard.type("Typed without a mouse.");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/guest$/);
    const answers = yourInformation(page).getByRole("listitem");
    await expect(answers.nth(0)).toContainText("Maybe");
    await expect(answers.nth(1)).toContainText("No");
    await expect(yourInformation(page).getByText("Typed without a mouse.")).toBeVisible();
  });
});
