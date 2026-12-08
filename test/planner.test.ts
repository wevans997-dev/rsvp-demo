import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import type { PlannerBlock, PlannerBoard, PlannerPerson } from "../src/shared/planner-api";
import { allAnswers, Client, uniquePhone } from "./helpers";

const OWNER = "+12025550100";
const op = () => crypto.randomUUID();

afterEach(async () => {
  for (const table of ["planner_people", "planner_blocks", "planner_events", "planner_ops"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await env.DB.prepare("UPDATE planner_state SET cap = 40").run();
  await env.DB.prepare(
    "UPDATE guests SET role = 'guest' WHERE role IN ('admin', 'super_admin')",
  ).run();
});

async function owner() {
  const c = new Client();
  await c.signIn(OWNER);
  return c;
}

async function guest(details: Record<string, unknown> = {}, phone = uniquePhone()) {
  const c = new Client();
  await c.signIn(phone);
  await c.completeDetails(details);
  await c.completeAvailability(allAnswers("yes"));
  const id: string = (await c.get("/api/state")).body.me.id;
  return { c, id, phone };
}

const everyone = (board: PlannerBoard): PlannerPerson[] =>
  Object.values(board.columns).flatMap((blocks) => blocks.flatMap((b) => b.members));
const blockOf = (board: PlannerBoard, name: string): PlannerBlock => {
  const found = Object.values(board.columns)
    .flat()
    .find((b) => b.members.some((m) => m.name === name));
  if (!found) throw new Error(`no block for ${name}`);
  return found;
};
const personOf = (board: PlannerBoard, name: string): PlannerPerson => {
  const found = everyone(board).find((p) => p.name === name);
  if (!found) throw new Error(`no person ${name}`);
  return found;
};

async function add(o: Client, name: string, extra: Record<string, unknown> = {}) {
  const res = await o.post("/api/planner/people", { operationId: op(), name, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.board as PlannerBoard;
}

async function move(
  o: Client,
  board: PlannerBoard,
  name: string,
  toColumn: string,
  extra: Record<string, unknown> = {},
) {
  const block = blockOf(board, name);
  return o.post("/api/planner/move", {
    operationId: op(),
    blockId: block.id,
    blockVersion: block.version,
    toColumn,
    beforeBlockId: null,
    ...extra,
  });
}

describe("planner access", () => {
  const routes = [
    ["GET", "/api/planner"],
    ["GET", "/api/planner/history"],
    ["POST", "/api/planner/people"],
    ["PUT", "/api/planner/people/x"],
    ["DELETE", "/api/planner/people/x"],
    ["POST", "/api/planner/move"],
    ["POST", "/api/planner/undo"],
    ["POST", "/api/planner/lock"],
    ["POST", "/api/planner/unlock"],
    ["POST", "/api/planner/decline"],
    ["PUT", "/api/planner/cap"],
  ] as const;

  it("gives a guest and a regular admin nothing on any planner route", async () => {
    const o = await owner();
    const g = await guest();
    const a = await guest();
    await o.put(`/api/admin/guests/${a.id}/role`, { role: "admin" });
    expect((await a.c.get("/api/admin/guests")).status).toBe(200);
    for (const client of [g.c, a.c]) {
      for (const [method, path] of routes) {
        const res = await client.request(method, path, method === "GET" ? undefined : {});
        expect(res.status, path).toBe(403);
        expect(res.body, path).toEqual({ error: "forbidden" });
      }
    }
    expect((await new Client().get("/api/planner")).status).toBe(401);
  });

  it("never puts planner data in what a guest can fetch", async () => {
    const o = await owner();
    await add(o, "Secret Ranked Person", { note: "private planner note", tags: ["vip-tag"] });
    const g = await guest();
    for (const path of ["/api/state", "/api/hub", "/api/availability"]) {
      const text = (await g.c.get(path)).text;
      for (const secret of ["Secret Ranked Person", "private planner note", "vip-tag"]) {
        expect(text, path).not.toContain(secret);
      }
    }
  });
});

describe("roles", () => {
  it("lets only the owner grant super admin, and protects higher roles", async () => {
    const o = await owner();
    const a = await guest();
    const b = await guest();
    await o.put(`/api/admin/guests/${a.id}/role`, { role: "admin" });
    // A regular admin cannot hand out super admin.
    expect((await a.c.put(`/api/admin/guests/${b.id}/role`, { role: "super_admin" })).status).toBe(
      403,
    );
    expect((await o.put(`/api/admin/guests/${b.id}/role`, { role: "super_admin" })).status).toBe(
      200,
    );
    expect((await b.c.get("/api/planner")).status).toBe(200);
    // A regular admin cannot change or remove a super admin.
    expect((await a.c.put(`/api/admin/guests/${b.id}/role`, { role: "guest" })).status).toBe(403);
    expect((await a.c.request("DELETE", `/api/admin/guests/${b.id}`)).status).toBe(403);
    expect((await a.c.get(`/api/admin/guests/${b.id}`)).body).toMatchObject({
      canChangeRole: false,
      assignableRoles: [],
      canDelete: false,
    });
    // A super admin cannot change the owner or another super admin, or grant super admin.
    const ownerId: string = (await o.get("/api/state")).body.me.id;
    expect((await b.c.put(`/api/admin/guests/${ownerId}/role`, { role: "guest" })).status).toBe(
      403,
    );
    expect((await b.c.put(`/api/admin/guests/${a.id}/role`, { role: "super_admin" })).status).toBe(
      403,
    );
    expect((await b.c.get(`/api/admin/guests/${a.id}`)).body.assignableRoles).toEqual([
      "guest",
      "admin",
    ]);
    expect((await o.get(`/api/admin/guests/${a.id}`)).body.assignableRoles).toEqual([
      "guest",
      "admin",
      "super_admin",
    ]);
    // Removing the role ends planner access at once.
    await o.put(`/api/admin/guests/${b.id}/role`, { role: "admin" });
    expect((await b.c.get("/api/planner")).status).toBe(403);
  });
});

describe("the board", () => {
  it("starts with a cap of 40 and gives the owner an unflagged card in Invited", async () => {
    const o = await owner();
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    expect(board.cap).toBe(40);
    const me = everyone(board).find((p) => p.isYou);
    expect(me).toMatchObject({ signedUp: true, unexpectedSignup: false, confirmedAt: null });
    expect(board.columns.invited.some((b) => b.members.some((m) => m.isYou))).toBe(true);
    expect(board.columns.confirmed).toEqual([]);
  });

  it("adds a person to the bottom of Proposed and validates input", async () => {
    const o = await owner();
    const bad = await o.post("/api/planner/people", { operationId: op(), name: " ", phone: "123" });
    expect(bad.body.fields).toEqual({ name: "required", phone: "invalid" });
    await add(o, "First Card");
    const board = await add(o, "Second Card", {
      tags: ["Book club", "book club", " "],
      note: " hi ",
    });
    expect(board.columns.proposed.map((b) => b.members[0]?.name)).toEqual([
      "First Card",
      "Second Card",
    ]);
    expect(personOf(board, "Second Card")).toMatchObject({
      tags: ["Book club"],
      note: "hi",
      signedUp: false,
      answers: null,
    });
    expect(board.tags).toEqual(["Book club"]);
  });

  it("refuses a number that another card already has", async () => {
    const o = await owner();
    const first = await add(o, "Holder", { phone: "+12025557001" });
    const res = await o.post("/api/planner/people", {
      operationId: op(),
      name: "Copy",
      phone: "+12025557001",
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      error: "duplicate_phone",
      personIds: [personOf(first, "Holder").id],
    });
  });

  it("applies a repeated operation once", async () => {
    const o = await owner();
    const operationId = op();
    await o.post("/api/planner/people", { operationId, name: "Once Only" });
    const again = await o.post("/api/planner/people", { operationId, name: "Once Only" });
    expect(again.status).toBe(200);
    expect(everyone(again.body.board).filter((p) => p.name === "Once Only")).toHaveLength(1);
  });

  it("reports unchanged to a poll, and a new revision after a guest saves answers", async () => {
    const o = await owner();
    const g = await guest();
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    expect((await o.get(`/api/planner?since=${board.revision}`)).body).toEqual({
      unchanged: true,
      revision: board.revision,
    });
    await g.c.completeAvailability(allAnswers("maybe"));
    const next = (await o.get(`/api/planner?since=${board.revision}`)).body;
    expect(next.revision).toBeGreaterThan(board.revision);
  });
});

describe("moving and confirming", () => {
  it("needs a number for every member before leaving Proposed, and saves numbers given", async () => {
    const o = await owner();
    let board = await add(o, "No Phone");
    const blocked = await move(o, board, "No Phone", "invited");
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      error: "phone_required",
      personIds: [personOf(board, "No Phone").id],
    });
    expect(blockOf(blocked.body.board, "No Phone").column).toBe("proposed");

    const id = personOf(board, "No Phone").id;
    const ok = await move(o, board, "No Phone", "invited", { phones: { [id]: "+12025557002" } });
    expect(ok.status).toBe(200);
    board = ok.body.board;
    expect(blockOf(board, "No Phone").column).toBe("invited");
    expect(personOf(board, "No Phone").phone).toBe("+12025557002");
  });

  it("records who confirmed each member, and removes it when they leave Confirmed", async () => {
    const o = await owner();
    let board = await add(o, "To Confirm", { phone: "+12025557003" });
    board = (await move(o, board, "To Confirm", "confirmed")).body.board;
    const confirmed = personOf(board, "To Confirm");
    expect(confirmed.confirmedAt).toBeTruthy();
    expect(confirmed.confirmedByName).toBeTruthy();
    const history = (await o.get("/api/planner/history")).body.events;
    expect(history[0]).toMatchObject({ confirmation: true });
    expect(history[0].summary).toContain("Confirmed To Confirm");
    board = (await move(o, board, "To Confirm", "invited")).body.board;
    expect(personOf(board, "To Confirm").confirmedAt).toBeNull();
  });

  it("refuses a move based on an out-of-date block and saves nothing", async () => {
    const o = await owner();
    const stale = await add(o, "Racer", { phone: "+12025557004" });
    await move(o, stale, "Racer", "invited");
    const res = await move(o, stale, "Racer", "confirmed");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("conflict");
    expect(blockOf(res.body.board, "Racer").column).toBe("invited");
    expect(personOf(res.body.board, "Racer").confirmedAt).toBeNull();
  });

  it("places a block above the one named, and renumbers by order", async () => {
    const o = await owner();
    await add(o, "A");
    await add(o, "B");
    let board = await add(o, "C");
    const res = await move(o, board, "C", "proposed", { beforeBlockId: blockOf(board, "A").id });
    board = res.body.board;
    expect(board.columns.proposed.map((b) => b.members[0]?.name)).toEqual(["C", "A", "B"]);
  });

  it("undoes your last move, but not once the block has changed again", async () => {
    const o = await owner();
    let board = await add(o, "Undo Me", { phone: "+12025557005" });
    board = (await move(o, board, "Undo Me", "confirmed")).body.board;
    expect(board.undo?.summary).toContain("Confirmed Undo Me");
    board = (await o.post("/api/planner/undo", { operationId: op() })).body.board;
    expect(blockOf(board, "Undo Me").column).toBe("proposed");
    expect(personOf(board, "Undo Me").confirmedAt).toBeNull();
    expect(board.undo).toBeNull();

    board = (await move(o, board, "Undo Me", "invited")).body.board;
    await add(o, "Partner", { phone: "+12025557006" });
    board = (await o.get("/api/planner")).body;
    const partner = (await move(o, board, "Partner", "invited")).body.board as PlannerBoard;
    await o.post("/api/planner/lock", {
      operationId: op(),
      blockId: blockOf(partner, "Undo Me").id,
      blockVersion: blockOf(partner, "Undo Me").version,
      otherBlockId: blockOf(partner, "Partner").id,
      otherBlockVersion: blockOf(partner, "Partner").version,
    });
    // The owner's latest move is now Partner's; undoing it must not disturb the lock.
    const res = await o.post("/api/planner/undo", { operationId: op() });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("nothing_to_undo");
  });
});

describe("simultaneous changes", () => {
  it("refuses a write batch when the board revision has moved on", async () => {
    const stale = env.DB.batch([
      env.DB.prepare(
        "INSERT INTO planner_guard (ok) SELECT (SELECT revision FROM planner_state WHERE id = 1) = -1",
      ),
      env.DB.prepare("UPDATE planner_state SET cap = 7 WHERE id = 1"),
    ]);
    await expect(stale).rejects.toThrow();
    const row = await env.DB.prepare("SELECT cap FROM planner_state").first<{ cap: number }>();
    expect(row?.cap).toBe(40);
  });

  it("keeps every move when several arrive at the same moment", async () => {
    const o = await owner();
    const names = ["P1", "P2", "P3", "P4", "P5", "P6"];
    let board: PlannerBoard = (await o.get("/api/planner")).body;
    for (const [i, name] of names.entries())
      board = await add(o, name, { phone: `+1202555708${i}` });
    const results = await Promise.all(names.map((name) => move(o, board, name, "invited")));
    // A request that loses the race three times running reports a conflict; none may be lost silently.
    const moved = results.filter((r) => r.status === 200).length;
    expect(results.every((r) => r.status === 200 || r.body.error === "conflict")).toBe(true);
    const after: PlannerBoard = (await o.get("/api/planner")).body;
    const invited = after.columns.invited.flatMap((b) => b.members.map((m) => m.name));
    expect(invited.filter((n) => names.includes(n))).toHaveLength(moved);
    const ids = after.columns.invited.flatMap((b) => b.members.map((m) => m.id));
    expect(new Set(ids).size).toBe(ids.length);
    const positions = await env.DB.prepare(
      "SELECT position FROM planner_blocks WHERE column = 'invited' ORDER BY position",
    ).all<{ position: number }>();
    expect(positions.results.map((r) => r.position)).toEqual(
      positions.results.map((_, i) => i + 1),
    );
    expect(moved).toBeGreaterThan(0);
  });
});

describe("groups", () => {
  async function pair(o: Client) {
    await add(o, "Lead", { phone: "+12025557010" });
    const board = await add(o, "Follow", { phone: "+12025557011" });
    const res = await o.post("/api/planner/lock", {
      operationId: op(),
      blockId: blockOf(board, "Lead").id,
      blockVersion: blockOf(board, "Lead").version,
      otherBlockId: blockOf(board, "Follow").id,
      otherBlockVersion: blockOf(board, "Follow").version,
    });
    expect(res.status).toBe(200);
    return res.body.board as PlannerBoard;
  }

  it("locks two blocks into one position and moves them together", async () => {
    const o = await owner();
    let board = await pair(o);
    expect(blockOf(board, "Lead").members.map((m) => m.name)).toEqual(["Lead", "Follow"]);
    board = (await move(o, board, "Follow", "confirmed")).body.board;
    expect(board.columns.confirmed).toHaveLength(1);
    expect(board.columns.confirmed[0]?.members.every((m) => m.confirmedAt)).toBe(true);
  });

  it("will not lock across columns", async () => {
    const o = await owner();
    await add(o, "Here", { phone: "+12025557012" });
    let board = await add(o, "There", { phone: "+12025557013" });
    board = (await move(o, board, "There", "invited")).body.board;
    const res = await o.post("/api/planner/lock", {
      operationId: op(),
      blockId: blockOf(board, "Here").id,
      blockVersion: blockOf(board, "Here").version,
      otherBlockId: blockOf(board, "There").id,
      otherBlockVersion: blockOf(board, "There").version,
    });
    expect(res.status).toBe(400);
  });

  it("unlocks one person to directly below the group", async () => {
    const o = await owner();
    await add(o, "Above");
    let board = await pair(o);
    await add(o, "Below");
    board = (await o.get("/api/planner")).body;
    const res = await o.post("/api/planner/unlock", {
      operationId: op(),
      personId: personOf(board, "Follow").id,
      blockVersion: blockOf(board, "Lead").version,
    });
    expect(
      res.body.board.columns.proposed.map((b: PlannerBlock) =>
        b.members.map((m) => m.name).join("+"),
      ),
    ).toEqual(["Above", "Lead", "Follow", "Below"]);
  });

  it("sends only the person who declined back to Proposed, marked, and unconfirmed", async () => {
    const o = await owner();
    let board = await pair(o);
    board = (await move(o, board, "Lead", "confirmed")).body.board;
    const follow = personOf(board, "Follow");
    const res = await o.post("/api/planner/decline", {
      operationId: op(),
      personId: follow.id,
      version: follow.version,
      reason: "Away that month",
    });
    board = res.body.board;
    expect(blockOf(board, "Follow").column).toBe("proposed");
    expect(personOf(board, "Follow")).toMatchObject({
      declineReason: "Away that month",
      confirmedAt: null,
    });
    expect(personOf(board, "Follow").declinedAt).toBeTruthy();
    expect(blockOf(board, "Lead").column).toBe("confirmed");
    // Re-inviting clears the marker.
    board = (await move(o, board, "Follow", "invited")).body.board;
    expect(personOf(board, "Follow").declinedAt).toBeNull();
  });
});

describe("sign-ups", () => {
  it("links a lone Proposed card to the sign-up and moves it to Invited, never Confirmed", async () => {
    const o = await owner();
    const phone = uniquePhone();
    await add(o, "Typed Name", { phone, note: "kept note" });
    await guest({ firstName: "Real", lastName: "Name" }, phone);
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    const p = personOf(board, "Real Name");
    expect(p).toMatchObject({
      signedUp: true,
      nameLocked: true,
      unexpectedSignup: false,
      note: "kept note",
      confirmedAt: null,
      answers: allAnswers("yes"),
    });
    expect(blockOf(board, "Real Name").column).toBe("invited");
    expect(everyone(board).filter((x) => x.phone === phone)).toHaveLength(1);
  });

  it("keeps a signed-up member of a Proposed group in place and flags the group", async () => {
    const o = await owner();
    const phone = uniquePhone();
    await add(o, "Grouped", { phone });
    let board = await add(o, "Buddy");
    board = (
      await o.post("/api/planner/lock", {
        operationId: op(),
        blockId: blockOf(board, "Grouped").id,
        blockVersion: blockOf(board, "Grouped").version,
        otherBlockId: blockOf(board, "Buddy").id,
        otherBlockVersion: blockOf(board, "Buddy").version,
      })
    ).body.board;
    await guest({ firstName: "Grouped", lastName: "Signup" }, phone);
    board = (await o.get("/api/planner")).body;
    expect(blockOf(board, "Grouped Signup").column).toBe("proposed");
    expect(personOf(board, "Grouped Signup").needsReview).toBe(true);
  });

  it("leaves a Confirmed card where it is when that person signs up", async () => {
    const o = await owner();
    const phone = uniquePhone();
    let board = await add(o, "Early Confirm", { phone });
    board = (await move(o, board, "Early Confirm", "confirmed")).body.board;
    await guest({ firstName: "Early", lastName: "Confirm" }, phone);
    board = (await o.get("/api/planner")).body;
    expect(blockOf(board, "Early Confirm").column).toBe("confirmed");
    expect(personOf(board, "Early Confirm").signedUp).toBe(true);
  });

  it("flags a sign-up with no card as unexpected, in Invited", async () => {
    const o = await owner();
    await guest({ firstName: "Surprise", lastName: "Guest" });
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    expect(personOf(board, "Surprise Guest").unexpectedSignup).toBe(true);
    expect(blockOf(board, "Surprise Guest").column).toBe("invited");
  });

  it("shows a requested plus-one as pending on the host's card, counted nowhere", async () => {
    const o = await owner();
    await guest({
      firstName: "Host",
      lastName: "Person",
      wantsPlusOne: true,
      plusOneFirstName: "Plus",
      plusOneLastName: "One",
      plusOnePhone: "+12025557020",
    });
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    expect(personOf(board, "Host Person").pendingPlusOne).toMatchObject({
      name: "Plus One",
      phone: "+12025557020",
    });
    expect(everyone(board).some((p) => p.name === "Plus One")).toBe(false);
  });

  it("will not let a signed-up person's name or number be edited, or their card removed", async () => {
    const o = await owner();
    await guest({ firstName: "Fixed", lastName: "Identity" });
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    const p = personOf(board, "Fixed Identity");
    const edit = await o.put(`/api/planner/people/${p.id}`, {
      operationId: op(),
      version: p.version,
      name: "Renamed",
      phone: "+12025557021",
    });
    expect(edit.body.fields).toEqual({ name: "invalid", phone: "invalid" });
    const del = await o.request(
      "DELETE",
      `/api/planner/people/${p.id}?version=${p.version}&operationId=${op()}`,
    );
    expect(del.status).toBe(400);
    // Their private note and tags can still be edited.
    const note = await o.put(`/api/planner/people/${p.id}`, {
      operationId: op(),
      version: p.version,
      note: "ok",
      tags: ["Local"],
    });
    expect(personOf(note.body.board, "Fixed Identity")).toMatchObject({
      note: "ok",
      tags: ["Local"],
    });
    const stale = await o.put(`/api/planner/people/${p.id}`, {
      operationId: op(),
      version: p.version,
      note: "old",
    });
    expect(stale.body.error).toBe("conflict");
  });
});

describe("cap, history and deletion", () => {
  it("changes the cap within limits and records it", async () => {
    const o = await owner();
    expect((await o.put("/api/planner/cap", { operationId: op(), cap: 0 })).status).toBe(400);
    const res = await o.put("/api/planner/cap", { operationId: op(), cap: 30 });
    expect(res.body.board.cap).toBe(30);
    const events = (await o.get("/api/planner/history")).body.events;
    expect(events[0].summary).toBe("Changed the Confirmed guide from 40 to 30");
  });

  it("keeps private text out of the history", async () => {
    const o = await owner();
    const board = await add(o, "Quiet", { note: "do not log this" });
    const p = personOf(board, "Quiet");
    await o.put(`/api/planner/people/${p.id}`, {
      operationId: op(),
      version: p.version,
      note: "nor this",
    });
    const text = (await o.get("/api/planner/history")).text;
    expect(text).not.toContain("do not log this");
    expect(text).not.toContain("nor this");
    expect(text).toContain("Edited Quiet: note");
  });

  it("removes a card added by mistake", async () => {
    const o = await owner();
    const board = await add(o, "Mistake");
    const p = personOf(board, "Mistake");
    const res = await o.request(
      "DELETE",
      `/api/planner/people/${p.id}?version=${p.version}&operationId=${op()}`,
    );
    expect(res.status).toBe(200);
    expect(everyone(res.body.board).some((x) => x.name === "Mistake")).toBe(false);
  });

  it("deletes a guest's card with the guest, and clears the board on a full wipe", async () => {
    const o = await owner();
    const g = await guest({ firstName: "Going", lastName: "Away" });
    await add(o, "Manual Card");
    let board: PlannerBoard = (await o.get("/api/planner")).body;
    expect(everyone(board).some((p) => p.name === "Going Away")).toBe(true);
    await o.request("DELETE", `/api/admin/guests/${g.id}`);
    board = (await o.get("/api/planner")).body;
    expect(everyone(board).some((p) => p.name === "Going Away")).toBe(false);

    await o.post("/api/admin/wipe", { confirm: "DELETE ALL GUEST DATA" });
    board = (await o.get("/api/planner")).body;
    // Only the owner is left, re-added because they are still a guest.
    expect(everyone(board).map((p) => p.isYou)).toEqual([true]);
    expect((await o.get("/api/planner/history")).body.events).toEqual([]);
  });
});

describe("plus-one requests", () => {
  const plusOne = (phone: string, first = "Plus", last = "One") => ({
    wantsPlusOne: true,
    plusOneFirstName: first,
    plusOneLastName: last,
    plusOnePhone: phone,
  });

  async function hostWithRequest(o: Client, name: string, phone: string) {
    const [firstName, lastName] = name.split(" ");
    const host = await guest({ firstName, lastName, ...plusOne(phone) });
    const board: PlannerBoard = (await o.get("/api/planner")).body;
    return { host, board };
  }

  const approve = (
    o: Client,
    board: PlannerBoard,
    hostName: string,
    extra: Record<string, unknown> = {},
  ) =>
    o.post("/api/planner/plus-ones/approve", {
      operationId: op(),
      hostPersonId: personOf(board, hostName).id,
      hostBlockVersion: blockOf(board, hostName).version,
      requestKey: personOf(board, hostName).pendingPlusOne?.requestKey,
      ...extra,
    });

  const reconcile = (o: Client, p: PlannerPerson, action: string) =>
    o.post("/api/planner/plus-ones/reconcile", {
      operationId: op(),
      personId: p.id,
      version: p.version,
      action,
    });

  it("approves a request into a card locked to the host, with no answers of its own", async () => {
    const o = await owner();
    const { board } = await hostWithRequest(o, "Inviting Host", "+12025557101");
    const res = await approve(o, board, "Inviting Host");
    expect(res.status).toBe(200);
    const after: PlannerBoard = res.body.board;
    const block = blockOf(after, "Inviting Host");
    expect(block.column).toBe("invited");
    expect(block.members.map((m) => m.name)).toEqual(["Inviting Host", "Plus One"]);
    expect(personOf(after, "Plus One")).toMatchObject({
      phone: "+12025557101",
      signedUp: false,
      // The host answered yes to everything. None of it carries over.
      answers: null,
      confirmedAt: null,
      plusOneOf: { hostName: "Inviting Host", status: "current" },
    });
    expect(personOf(after, "Inviting Host").pendingPlusOne).toBeNull();
  });

  it("will not confirm a plus-one unless the approval says so", async () => {
    const o = await owner();
    let { board } = await hostWithRequest(o, "Confirmed Host", "+12025557102");
    board = (await move(o, board, "Confirmed Host", "confirmed")).body.board;
    const plain = await approve(o, board, "Confirmed Host");
    expect(plain.status).toBe(400);
    expect(plain.body.fields).toEqual({ confirm: "required" });
    board = (await o.get("/api/planner")).body;
    expect(everyone(board).some((p) => p.name === "Plus One")).toBe(false);

    const explicit = await approve(o, board, "Confirmed Host", { confirm: true });
    expect(explicit.status).toBe(200);
    const p = personOf(explicit.body.board, "Plus One");
    expect(p.confirmedAt).toBeTruthy();
    expect(p.confirmedByName).toBeTruthy();
    expect(blockOf(explicit.body.board, "Plus One").column).toBe("confirmed");
    const events = (await o.get("/api/planner/history")).body.events;
    expect(events[0]).toMatchObject({ confirmation: true });
    expect(events[0].summary).toContain("Approved and confirmed Plus One");
  });

  it("refuses an approval made from an out-of-date request", async () => {
    const o = await owner();
    const { host, board } = await hostWithRequest(o, "Changing Host", "+12025557103");
    await host.c.completeDetails({
      firstName: "Changing",
      lastName: "Host",
      ...plusOne("+12025557103", "Different", "Person"),
    });
    const res = await approve(o, board, "Changing Host");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("conflict");
    expect(everyone(res.body.board).some((p) => p.name === "Plus One")).toBe(false);
    expect(personOf(res.body.board, "Changing Host").pendingPlusOne?.name).toBe("Different Person");
  });

  it("points at an existing card with the same number, and can link it without moving it", async () => {
    const o = await owner();
    const number = uniquePhone();
    await guest({ firstName: "Already", lastName: "Here" }, number);
    const { board } = await hostWithRequest(o, "Linking Host", number);
    const dup = await approve(o, board, "Linking Host");
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("duplicate_phone");
    const existingId = personOf(dup.body.board, "Already Here").id;
    expect(dup.body.personIds).toEqual([existingId]);

    const before = blockOf(dup.body.board, "Already Here");
    const linked = await approve(o, dup.body.board, "Linking Host", {
      existingPersonId: existingId,
    });
    expect(linked.status).toBe(200);
    const after: PlannerBoard = linked.body.board;
    expect(personOf(after, "Already Here").plusOneOf).toMatchObject({ hostName: "Linking Host" });
    // Marked as the plus-one only: same block, same place, own answers kept.
    expect(blockOf(after, "Already Here").id).toBe(before.id);
    expect(blockOf(after, "Already Here").members).toHaveLength(1);
    expect(personOf(after, "Already Here").answers).toEqual(allAnswers("yes"));
    expect(personOf(after, "Linking Host").pendingPlusOne).toBeNull();
  });

  it("flags a changed request without touching the card, then updates it on request", async () => {
    const o = await owner();
    const { host, board } = await hostWithRequest(o, "Editing Host", "+12025557105");
    await approve(o, board, "Editing Host");
    await host.c.completeDetails({
      firstName: "Editing",
      lastName: "Host",
      ...plusOne("+12025557106", "Renamed", "Guest"),
    });
    const after: PlannerBoard = (await o.get("/api/planner")).body;
    const flagged = personOf(after, "Plus One");
    expect(flagged.phone).toBe("+12025557105");
    expect(flagged.plusOneOf).toMatchObject({
      status: "changed",
      approved: { name: "Plus One", phone: "+12025557105" },
      current: { name: "Renamed Guest", phone: "+12025557106" },
    });
    // No second pending request appears while the first is being reconciled.
    expect(personOf(after, "Editing Host").pendingPlusOne).toBeNull();

    const res = await reconcile(o, flagged, "update");
    expect(res.status).toBe(200);
    expect(personOf(res.body.board, "Renamed Guest")).toMatchObject({
      phone: "+12025557106",
      plusOneOf: { status: "current" },
    });
  });

  it("flags a removed request and keeps a confirmed plus-one exactly as they are", async () => {
    const o = await owner();
    const made = await hostWithRequest(o, "Withdrawing Host", "+12025557107");
    let board = (await move(o, made.board, "Withdrawing Host", "confirmed")).body
      .board as PlannerBoard;
    board = (await approve(o, board, "Withdrawing Host", { confirm: true })).body.board;
    await made.host.c.completeDetails({
      firstName: "Withdrawing",
      lastName: "Host",
      wantsPlusOne: false,
    });
    board = (await o.get("/api/planner")).body;
    const p = personOf(board, "Plus One");
    expect(p.plusOneOf).toMatchObject({ status: "removed", current: null });
    expect(p.confirmedAt).toBeTruthy();
    expect(blockOf(board, "Plus One").members).toHaveLength(2);

    expect((await reconcile(o, p, "update")).status).toBe(400);

    const kept = await reconcile(o, p, "keep");
    const after = personOf(kept.body.board, "Plus One");
    expect(after.plusOneOf).toMatchObject({ status: "current" });
    expect(after.confirmedAt).toBe(p.confirmedAt);
    expect(blockOf(kept.body.board, "Plus One").column).toBe("confirmed");

    const detached = await reconcile(o, after, "detach");
    expect(personOf(detached.body.board, "Plus One").plusOneOf).toBeNull();
    expect(blockOf(detached.body.board, "Plus One").members).toHaveLength(2);
  });

  it("links the plus-one's own sign-up to their approved card and keeps their answers separate", async () => {
    const o = await owner();
    const number = uniquePhone();
    const { board } = await hostWithRequest(o, "Patient Host", number);
    await approve(o, board, "Patient Host");
    const plus = new Client();
    await plus.signIn(number);
    await plus.completeDetails({ firstName: "Plus", lastName: "Signed" });
    await plus.completeAvailability(allAnswers("no"));
    const after: PlannerBoard = (await o.get("/api/planner")).body;
    expect(personOf(after, "Plus Signed")).toMatchObject({
      signedUp: true,
      answers: allAnswers("no"),
      plusOneOf: { hostName: "Patient Host" },
    });
    expect(blockOf(after, "Plus Signed").members).toHaveLength(2);
    expect(everyone(after).filter((x) => x.phone === number)).toHaveLength(1);
  });

  it("gives a regular admin nothing from the plus-one routes", async () => {
    const o = await owner();
    const a = await guest();
    await o.put(`/api/admin/guests/${a.id}/role`, { role: "admin" });
    for (const path of ["/api/planner/plus-ones/approve", "/api/planner/plus-ones/reconcile"]) {
      expect((await a.c.post(path, {})).status, path).toBe(403);
    }
  });
});
