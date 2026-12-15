import { randomUUID } from "node:crypto";
import { AdminActivityLogPageSchema, CalculateSettlementsResponseSchema } from "@darori/contracts";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { createPrismaClient } from "../src/plugins/prisma.js";

// Integration uses a separate, migrated database. Never fall back to DATABASE_URL.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("assigned care visits (PostgreSQL)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createPrismaClient>;
  const password = randomUUID();
  const requestedFor = new Date(Date.now() + 86_400_000).toISOString();
  const pickup = { careType: "PICKUP", requestedFor, exactTimeRequired: false, notes: "학교 앞" } as const;
  const report = {
    startTime: "2025-12-31T15:05:00.000Z", endTime: "2025-12-31T15:35:00.000Z",
    activityType: "GENERAL", participantCount: 2, locationText: "활동 장소", content: "활동 내용", notes: "내부 기록",
  };
  type Account = { id: string; cookie: string; profileId?: string };
  let admin: Account, family: Account, other: Account, manager: Account, substitute: Account;

  async function login(email: string) {
    const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password } });
    expect(res.statusCode).toBe(200);
    return { id: res.json().user.id as string, cookie: res.headers["set-cookie"]!.toString().split(";")[0]! };
  }

  async function account(role: "ADMIN" | "REQUESTER" | "HELPER"): Promise<Account> {
    const email = `${randomUUID()}@example.test`;
    const user = await db.user.create({
      data: {
        role, email, name: role, passwordHash: await bcrypt.hash(password, 4),
        ...(role === "HELPER" && { helperProfile: { create: { helperStatus: "ACTIVE" } } }),
        ...(role === "REQUESTER" && { requesterProfile: { create: {} } }),
      },
      include: { helperProfile: true },
    });
    return { ...await login(email), profileId: user.helperProfile?.id };
  }

  function get(actor: Account, path: string) {
    return app.inject({ method: "GET", url: path, headers: { cookie: actor.cookie } });
  }

  function post(actor: Account, path: string, payload: object = {}, key?: string) {
    return app.inject({
      method: "POST", url: path, payload,
      headers: { cookie: actor.cookie, ...(key && { "idempotency-key": key }) },
    });
  }

  async function recipient(owner: Account | null = family, helper: Account | null = manager) {
    return db.recipient.create({
      data: {
        name: "테스트", region: "금천면", type: "CHILD", phone: "010-0000-0000",
        requesterUserId: owner?.id,
        ...(helper && { assignments: { create: { helperId: helper.profileId! } } }),
      },
    });
  }

  async function confirmedVisit() {
    const child = await recipient();
    const created = await post(family, "/requests", { ...pickup, recipientId: child.id });
    const path = `/requests/${created.json().id}`;
    expect((await post(manager, `${path}/accept`)).statusCode).toBe(200);
    return { child, path, log: `${path}/activity-log` };
  }

  beforeAll(async () => {
    const target = new URL(url!);
    if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_test")) {
      throw new Error("Use a local database with a name ending in _test");
    }
    db = createPrismaClient(url!);
    app = await buildApp({
      config: { databaseUrl: url!, apiPort: 4000, sessionTtlDays: 1, cookieSecure: false, webOrigins: [] },
      logger: false,
    });
    [admin, family, other, manager, substitute] = await Promise.all([
      account("ADMIN"), account("REQUESTER"), account("REQUESTER"), account("HELPER"), account("HELPER"),
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it("combines the office region, manager and unassigned filters before paging", async () => {
    const helper = await account("HELPER");
    const assigned = await recipient(null, helper);
    const elsewhere = await recipient(null, helper);
    await db.recipient.update({ where: { id: elsewhere.id }, data: { region: "청도읍" } });

    const query = `/admin/recipients?region=${encodeURIComponent(assigned.region)}&helperId=${helper.profileId}&limit=1`;
    const result = await get(admin, query);
    expect(result.json()).toMatchObject({
      items: [{ id: assigned.id }], pageInfo: { hasMore: false, nextCursor: null },
    });
    expect((await get(admin, `${query}&unassignedOnly=true`)).json().items).toEqual([]);
  });

  it("keeps unfinished legacy work with its manager even if the assignment is missing", async () => {
    const child = await recipient(null, null);
    const { id: helperId } = await db.helperProfile.create({ data: { helperStatus: "ACTIVE" } });
    await db.helpRequest.create({
      data: { helperId, recipientId: child.id, requestedFor, careType: "GENERAL", status: "COMPLETED" },
    });
    const response = await post(admin, `/admin/helpers/${helperId}/deactivate`);
    expect.soft(response.json().error?.reason).toBe("ACTIVE_HELPER_WORK_EXISTS");
    const assign = `/admin/recipients/${child.id}/assign-helper`;
    const switchManager = await post(admin, assign, { helperId: substitute.profileId });
    expect(switchManager.json().error?.reason).toBe("ACTIVE_HELPER_WORK_EXISTS");
    expect((await post(admin, assign, { helperId })).statusCode).toBe(200);
  });

  it("counts a manager serving two households once and combines region and name filters", async () => {
    const region = `시범-${randomUUID().slice(0, 8)}`;
    const name = `manager-${randomUUID()}`;
    const { id: helperId } = await db.helperProfile.create({ data: { name, helperStatus: "ACTIVE", residenceRegion: region } });
    await db.helperProfile.create({ data: { name, helperStatus: "ACTIVE", residenceRegion: "화양읍" } });
    const children = await db.recipient.createManyAndReturn({
      data: ["가", "나"].map(childName => ({ name: childName, region, type: "CHILD" as const })),
    });
    for (const child of children) {
      expect((await post(admin, `/admin/recipients/${child.id}/assign-helper`, { helperId })).statusCode).toBe(200);
    }
    const filtered = await get(admin, `/admin/helpers?region=${encodeURIComponent(region)}&search=${name}`);
    expect.soft(filtered.json().items.map((h: { id: string }) => h.id)).toEqual([helperId]);
    const dashboard = await get(admin, "/admin/dashboard/helpers");
    expect(dashboard.json().regions.find((row: { region: string }) => row.region === region))
      .toMatchObject({ activeHelperCount: 1, assignedHelperCount: 1, recipientCount: 2 });
  });

  it("does not leave an inactive manager assigned when a switch and deactivation race", async () => {
    const child = await recipient(null, null);
    const { id: helperId } = await db.helperProfile.create({ data: { helperStatus: "ACTIVE" } });
    const results = await Promise.all([
      post(admin, `/admin/recipients/${child.id}/assign-helper`, { helperId }),
      post(admin, `/admin/helpers/${helperId}/deactivate`),
    ]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("does not remove a replacement manager from a stale edit form", async () => {
    const child = await recipient(null);
    const path = `/admin/recipients/${child.id}`;
    const previous = { previousHelperId: manager.profileId };
    const replace = await post(admin, `${path}/assign-helper`, { ...previous, helperId: substitute.profileId });
    expect(replace.statusCode).toBe(200);
    const remove = `${path}/unassign-helper`;
    expect.soft((await post(admin, remove, previous)).json().error?.reason).toBe("ACTIVE_HELPER_ASSIGNMENT_EXISTS");
    expect.soft((await post(admin, remove)).statusCode).toBe(400);
    expect((await get(admin, path)).json().assignedHelper?.id).toBe(substitute.profileId);
    expect((await post(admin, remove, { previousHelperId: substitute.profileId })).statusCode).toBe(200);
  });

  it("includes both ends of the Seoul month and excludes adjacent months for payouts", async () => {
    const { id: helperId } = await db.helperProfile.create({ data: { name: "월 경계" } });
    const instants = [
      "2026-12-31T14:59:59.999Z", "2026-12-31T15:00:00.000Z",
      "2027-01-31T14:59:59.999Z", "2027-01-31T15:00:00.000Z",
    ];
    await db.withdrawal.createMany({
      data: instants.map(requestedAt => ({ helperId, amount: 1000, requestedAt, status: "REJECTED" as const })),
    });
    const result = await get(admin, `/admin/withdrawals?month=2027-01&helperId=${helperId}`);
    expect(result.json().items).toMatchObject([{ requestedAt: instants[2] }, { requestedAt: instants[1] }]);
  });

  it("paginates same-time payouts without duplicates or skipped managers at the 50-row boundary", async () => {
    const { id: helperId } = await db.helperProfile.create({ data: { name: "동시 접수" } });
    const requestedAt = new Date("2026-01-01T01:00:00Z");
    const ids = Array.from({ length: 53 }, () => randomUUID());
    await db.withdrawal.createMany({
      data: ids.map(id => ({ id, helperId, amount: 1000, status: "REJECTED" as const, requestedAt })),
    });
    const url = `/admin/withdrawals?status=REJECTED&helperId=${helperId}&limit=50`;
    const first = (await get(admin, url)).json();
    const second = (await get(admin, `${url}&cursor=${first.pageInfo.nextCursor}`)).json();
    expect(first.items).toHaveLength(50);
    expect(second.items).toHaveLength(3);
    expect([...first.items, ...second.items].map(row => row.id)).toEqual(ids.sort().reverse());
  });

  it("records one call for the designated family and actual assigned profile, not an unrelated viewer", async () => {
    const child = await recipient();
    expect(manager.profileId).not.toBe(manager.id);
    const path = `/admin/recipients/${child.id}/requests`;
    expect((await post(admin, path, pickup)).statusCode).toBe(400);
    expect((await post(admin, path, { ...pickup, requesterUserId: family.id }, randomUUID())).statusCode).toBe(400);
    expect((await post(admin, path, { ...pickup, recordedByUserId: admin.id }, randomUUID())).statusCode).toBe(400);
    const key = randomUUID();
    const [first, retry] = await Promise.all([post(admin, path, pickup, key), post(admin, path, pickup, key)]);
    expect(first.statusCode).toBe(201);
    const id = first.json().id;
    expect(retry.json().id).toBe(id);
    expect((await post(admin, path, { ...pickup, notes: "다른 요청" }, key)).statusCode).toBe(409);
    expect(await db.helpRequest.findUnique({ where: { id } })).toMatchObject({
      recordedByUserId: admin.id, requesterUserId: family.id, helperId: manager.profileId,
    });
    for (const actor of [family, manager]) {
      const list = await get(actor, "/requests?status=REQUESTED");
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toMatchObject([{ id, source: "PHONE", recipient: { id: child.id } }]);
      expect(list.json().items[0].recipient.contactPhone).toBeUndefined();
      expect((await get(actor, `/requests/${id}`)).json().notes).toBe("학교 앞");
      expect((await get(actor, `/recipients/${child.id}`)).json().contactPhone).toBe(child.phone);
    }
    for (const actor of [other, substitute]) {
      expect((await get(actor, "/requests")).json().items).toEqual([]);
      expect((await get(actor, `/requests/${id}`)).statusCode).toBe(404);
      expect((await get(actor, `/recipients/${child.id}`)).statusCode).toBe(404);
    }
    expect((await get(admin, "/requests")).statusCode).toBe(403);
    expect((await app.inject({ url: "/requests" })).statusCode).toBe(401);
  });

  it("rejects concurrent reuse of a phone intake key for another recipient without a server error", async () => {
    const children = await Promise.all([recipient(null, null), recipient(null, null)]);
    const key = randomUUID();
    const results = await Promise.all(children.map(child =>
      post(admin, `/admin/recipients/${child.id}/requests`, pickup, key),
    ));
    expect(results.map(r => r.statusCode).sort()).toEqual([201, 409]);
    expect(results.find(r => r.statusCode === 409)!.json().error.reason).toBe("INTAKE_KEY_REUSED");
    const saved = results.find(r => r.statusCode === 201)!.json();
    expect(await db.helpRequest.findMany({
      where: { recordedByUserId: admin.id, intakeKey: key }, select: { id: true, recipientId: true },
    })).toEqual([{ id: saved.id, recipientId: saved.recipient.id }]);
  });

  it("accepts a call without a login and requires staff to verify the first link in person", async () => {
    const child = await recipient(null, null);
    const path = `/admin/recipients/${child.id}`;
    const request = await post(admin, `${path}/requests`, pickup, randomUUID());
    expect(request.statusCode).toBe(201);
    const id = request.json().id;
    expect(await db.helpRequest.findUnique({ where: { id } })).toMatchObject({
      recordedByUserId: admin.id, requesterUserId: null, helperId: null,
    });
    const code = (await post(family, "/recipients/link-code")).json().code;
    const verified = { code, verifiedInPerson: true };
    expect((await post(other, `${path}/link-requester`, verified)).statusCode).toBe(403);
    expect((await post(admin, `${path}/link-requester`, { code })).statusCode).toBe(400);
    expect((await post(admin, `${path}/link-requester`, verified)).statusCode).toBe(200);
    expect((await db.recipient.findUniqueOrThrow({ where: { id: child.id } })).linkedByUserId).toBe(admin.id);
    const second = await recipient(null);
    expect((await post(admin, `/admin/recipients/${second.id}/link-requester`, verified)).statusCode).toBe(409);
    const newContact = { code: (await post(other, "/recipients/link-code")).json().code, verifiedInPerson: true };
    expect((await post(admin, `${path}/link-requester`, newContact)).statusCode).toBe(409);
    expect((await get(family, `/requests/${id}`)).json().helper).toBeNull();
    expect((await post(admin, `${path}/assign-helper`, { helperId: manager.profileId })).statusCode).toBe(200);
    expect((await get(manager, `/requests/${id}`)).statusCode).toBe(200);
    expect((await post(family, `/requests/${id}/cancel`)).statusCode).toBe(200);
    expect((await post(admin, `${path}/unassign-helper`, { previousHelperId: manager.profileId })).statusCode).toBe(200);
    expect((await get(manager, `/requests/${id}`)).statusCode).toBe(404);
    await post(admin, `${path}/unlink-requester`, { userId: family.id });
    expect((await get(family, `/requests/${id}`)).statusCode).toBe(404);
    expect((await post(admin, `${path}/link-requester`, newContact)).statusCode).toBe(200);
    expect((await get(other, `/requests/${id}`)).statusCode).toBe(404);
  });

  it("invalidates replaced and expired codes and resolves concurrent in-person links once", async () => {
    const left = await recipient(null);
    const right = await recipient(null);
    const issue = async () => (await post(family, "/recipients/link-code")).json().code;
    const link = (id: string, code: string) =>
      post(admin, `/admin/recipients/${id}/link-requester`, { code, verifiedInPerson: true });
    const old = await issue();
    const expiring = await issue();
    expect((await link(left.id, old)).json().error.reason).toBe("LINK_CODE_INVALID");
    await db.requesterProfile.update({
      where: { userId: family.id }, data: { linkCodeExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await link(left.id, expiring)).json().error.reason).toBe("LINK_CODE_INVALID");
    const code = await issue();
    const links = await Promise.all([link(left.id, code), link(right.id, code)]);
    expect(links.map(r => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("keeps even an unanswered pickup with its manager until staff record a callback cancellation", async () => {
    const child = await recipient(null);
    const path = `/admin/recipients/${child.id}`;
    const request = await post(admin, `${path}/requests`, pickup, randomUUID());
    const id = request.json().id;
    const change = { previousHelperId: manager.profileId, helperId: substitute.profileId };
    expect((await post(admin, `${path}/unassign-helper`, { previousHelperId: manager.profileId })).json().error.reason)
      .toBe("ACTIVE_HELPER_WORK_EXISTS");
    expect((await post(admin, `${path}/assign-helper`, change)).statusCode).toBe(409);
    expect((await get(manager, `/requests/${id}`)).statusCode).toBe(200);
    expect((await get(substitute, `/requests/${id}`)).statusCode).toBe(404);
    const cancel = `/admin/requests/${id}/cancel`;
    expect((await post(admin, cancel)).statusCode).toBe(400);
    expect((await post(admin, cancel, { confirmedByPhone: false })).statusCode).toBe(400);
    expect((await post(manager, cancel, { confirmedByPhone: true })).statusCode).toBe(403);
    expect((await post(admin, cancel, { confirmedByPhone: true })).statusCode).toBe(200);
    expect(await db.helpRequest.findUnique({ where: { id } })).toMatchObject({
      requesterUserId: null, status: "CANCELLED", cancelledByUserId: admin.id,
    });
    expect((await post(admin, `${path}/assign-helper`, change)).statusCode).toBe(200);
    for (const actor of [manager, substitute]) expect((await get(actor, `/requests/${id}`)).statusCode).toBe(404);
    const next = await post(admin, `${path}/requests`, pickup, randomUUID());
    expect(next.json().helper.id).toBe(substitute.profileId);
  });

  it("lets a parent choose among linked children and prevents a cross-household assignment", async () => {
    const child = await recipient();
    const sibling = await recipient();
    const unassigned = await recipient(family, null);
    const foreign = await recipient(other);
    const create = (data: object) => post(family, "/requests", { ...pickup, ...data });
    expect((await create({})).json().error.reason).toBe("RECIPIENT_REQUIRED");
    expect((await create({ recipientId: foreign.id })).statusCode).toBe(404);
    expect((await create({ recipientId: child.id, helperId: substitute.profileId })).statusCode).toBe(400);
    expect((await create({ recipientId: unassigned.id })).json().error.reason).toBe("NO_ACTIVE_HELPER_ASSIGNMENT");
    expect((await create({ recipientId: child.id, requestedFor: "2000-01-01T00:00:00Z" })).statusCode).toBe(400);
    const key = randomUUID();
    const body = { ...pickup, recipientId: sibling.id, careType: "MEAL_SUPPORT" };
    const visit = await post(family, "/requests", body, key);
    expect(visit.statusCode).toBe(201);
    const id = visit.json().id;
    expect((await post(family, "/requests", body, key)).json().id).toBe(id);
    const second = await create({ recipientId: child.id });
    expect(second.statusCode).toBe(201);
    expect((await get(manager, `/requests/${id}`)).json().recipient.id).toBe(sibling.id);
    expect((await get(substitute, `/requests/${id}`)).statusCode).toBe(404);
    expect((await get(admin, `/admin/requests/${id}`)).json().createdBy).toBe("REQUESTER");
    const first = (await get(family, "/requests?limit=1")).json();
    expect(first.pageInfo.hasMore).toBe(true);
    const next = (await get(family, `/requests?cursor=${first.pageInfo.nextCursor}`)).json();
    expect(next.items.map((r: { id: string }) => r.id)).not.toContain(first.items[0].id);
  });

  it("lets a manager suggest a different time only for flexible visits; a message cannot confirm it", async () => {
    const { id: recipientId } = await recipient();
    const visit = await post(family, "/requests", { ...pickup, recipientId });
    expect(visit.statusCode).toBe(201);
    const path = `/requests/${visit.json().id}`;
    const proposedFor = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const offer = await post(manager, `${path}/propose-time`, { proposedFor });
    expect(offer.json()).toMatchObject({ status: "PROPOSED", proposedFor });
    expect((await post(manager, `${path}/messages`, { body: " 괜찮으세요? " })).statusCode).toBe(201);
    expect((await get(family, `${path}/messages`)).json().items[0]).toMatchObject({
      body: "괜찮으세요?", sender: { id: manager.id, role: "HELPER" },
    });
    expect((await get(other, `${path}/messages`)).statusCode).toBe(404);
    expect((await get(family, path)).json().status).toBe("PROPOSED");
    expect((await post(family, `${path}/confirm-time`)).json()).toMatchObject({ status: "CONFIRMED", confirmedFor: proposedFor });
    expect((await post(family, `${path}/cancel`)).statusCode).toBe(409);
    expect((await post(manager, `${path}/complete`)).json().status).toBe("COMPLETED");
    expect((await post(family, `${path}/messages`, { body: "late" })).json().error.reason).toBe("MESSAGE_THREAD_CLOSED");
    expect((await get(family, `${path}/messages`)).json().items).toHaveLength(1);
  });

  it("allows only one of competing acceptance and cancellation, and never moves a fixed time", async () => {
    const child = await recipient();
    const visit = await post(family, "/requests", { ...pickup, recipientId: child.id, exactTimeRequired: true });
    expect(visit.statusCode).toBe(201);
    const path = `/requests/${visit.json().id}`;
    const details = (await get(manager, path)).json();
    expect(details.availableActions).not.toContain("PROPOSE_TIME");
    const offer = await post(manager, `${path}/propose-time`, { proposedFor: requestedFor });
    expect(offer.json().error.reason).toBe("EXACT_TIME_CHANGE_FORBIDDEN");
    expect((await post(manager, `${path}/cancel`)).statusCode).toBe(403);
    const results = await Promise.all([post(family, `${path}/cancel`), post(manager, `${path}/accept`)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("allows cancellation while the family is considering a proposal, then rejects stale confirmation", async () => {
    const { id: recipientId } = await recipient();
    const visit = await post(family, "/requests", { ...pickup, recipientId });
    expect(visit.statusCode).toBe(201);
    const path = `/requests/${visit.json().id}`;
    const proposedFor = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect((await post(manager, `${path}/propose-time`, { proposedFor })).statusCode).toBe(200);
    expect((await post(admin, `/admin/recipients/${recipientId}/unassign-helper`, { previousHelperId: manager.profileId })).json().error.reason)
      .toBe("ACTIVE_HELPER_WORK_EXISTS");
    expect((await post(family, `${path}/cancel`)).json().status).toBe("CANCELLED");
    expect((await post(family, `${path}/confirm-time`)).statusCode).toBe(409);
  });

  it("allows direct acceptance only by the active assignee, even when another account is in the same region", async () => {
    const helper = await account("HELPER");
    const { id: recipientId } = await recipient(family, helper);
    const request = await post(family, "/requests", { ...pickup, recipientId, exactTimeRequired: true });
    expect(request.statusCode).toBe(201);
    const path = `/requests/${request.json().id}`;
    expect((await post(substitute, `${path}/accept`)).statusCode).toBe(404);
    expect((await post(helper, `${path}/accept`)).json()).toMatchObject({ status: "CONFIRMED", confirmedFor: requestedFor });
    await db.helperProfile.update({ where: { id: helper.profileId! }, data: { helperStatus: "INACTIVE" } });
    expect((await post(helper, `${path}/complete`)).json().error.reason).toBe("HELPER_NOT_ACTIVE");
    expect((await get(helper, `/recipients/${recipientId}`)).statusCode).toBe(403);
    expect((await get(family, path)).json().status).toBe("CONFIRMED");
  });

  it("identifies the coordinator who records a callback, not a fabricated requester", async () => {
    const child = await recipient(null);
    const request = await post(admin, `/admin/recipients/${child.id}/requests`, pickup, randomUUID());
    const id = request.json().id;
    const proposedFor = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect((await post(manager, `/requests/${id}/propose-time`, { proposedFor })).statusCode).toBe(200);
    const queue = await get(admin, `/admin/requests?status=PROPOSED&recipientId=${child.id}`);
    expect(queue.json().items).toMatchObject([{ id, proposedFor, createdBy: "ADMIN" }]);
    const path = `/admin/requests/${id}/confirm-time`;
    expect((await post(admin, path, { proposedFor, confirmedByPhone: false })).statusCode).toBe(400);
    expect((await post(admin, path, { proposedFor })).statusCode).toBe(400);
    expect((await post(admin, path, { proposedFor: requestedFor, confirmedByPhone: true })).statusCode).toBe(409);
    expect((await post(admin, path, { proposedFor, confirmedByPhone: true })).statusCode).toBe(200);
    expect((await post(admin, `/admin/requests/${id}/cancel`, { confirmedByPhone: true })).statusCode).toBe(409);
    expect(await db.helpRequest.findUnique({ where: { id } })).toMatchObject({
      status: "CONFIRMED", confirmedByUserId: admin.id, requesterUserId: null,
    });
  });

  it("keeps app and unknown-source bookings out of staff callback decisions", async () => {
    const child = await recipient();
    const visit = await post(family, "/requests", { ...pickup, recipientId: child.id });
    const legacy = await db.helpRequest.create({
      data: { ...pickup, recipientId: child.id, requesterUserId: family.id, helperId: manager.profileId },
    });
    const proposal = { proposedFor: new Date(Date.now() + 2 * 86_400_000).toISOString() };
    for (const [id, source] of [[visit.json().id, "REQUESTER"], [legacy.id, null]] as const) {
      const path = `/admin/requests/${id}`;
      expect.soft((await get(admin, path)).json().createdBy).toBe(source);
      expect((await post(manager, `/requests/${id}/propose-time`, proposal)).statusCode).toBe(200);
      expect.soft((await post(admin, `${path}/cancel`, { confirmedByPhone: true })).statusCode).toBe(409);
      expect.soft((await post(admin, `${path}/confirm-time`, { ...proposal, confirmedByPhone: true })).statusCode).toBe(409);
      expect.soft((await get(family, `/requests/${id}`)).json().status).toBe("PROPOSED");
    }
    const queue = await get(admin, `/admin/requests?recipientId=${child.id}`);
    expect(queue.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: legacy.id, createdBy: null }),
      expect.objectContaining({ id: visit.json().id, createdBy: "REQUESTER" }),
    ]));
  });

  it("opens one private manual log only for the active manager after completion", async () => {
    const { path, log, child } = await confirmedVisit();
    const unassign = () => post(admin, `/admin/recipients/${child.id}/unassign-helper`, { previousHelperId: manager.profileId });
    expect((await unassign()).statusCode).toBe(409);
    expect((await post(manager, log, report)).statusCode).toBe(409);
    const finishes = await Promise.all([post(manager, `${path}/complete`), post(manager, `${path}/complete`)]);
    expect(finishes.map(res => res.statusCode).sort()).toEqual([200, 409]);
    const visit = finishes.find(res => res.statusCode === 200)!.json();
    expect(visit.availableActions).toEqual(["WRITE_LOG"]);
    expect(visit.completedAt).toBeTruthy();
    expect((await get(family, path)).json()).toMatchObject({ status: "COMPLETED", completedAt: null, approvedActivity: null });
    expect((await unassign()).statusCode).toBe(409);
    expect((await get(manager, log)).json()).toMatchObject({ visit: { id: visit.id }, log: null });
    for (const actor of [family, other, admin]) {
      expect((await get(actor, log)).statusCode).toBe(403);
      expect((await post(actor, log, report)).statusCode).toBe(403);
    }
    expect((await get(substitute, log)).statusCode).toBe(404);
    expect((await post(substitute, log, report)).statusCode).toBe(404);
    expect((await post(manager, log, { ...report, endTime: requestedFor })).statusCode).toBe(400);
    expect((await post(manager, log, { ...report, reviewedByUserId: admin.id })).statusCode).toBe(400);
    const draft = await post(manager, `${log}/draft`, { ...report, content: "" });
    expect(draft.statusCode).toBe(200);
    const { id, updatedAt } = draft.json();
    expect((await get(manager, log)).json().log).toMatchObject({ id, status: "DRAFT", notes: report.notes });
    expect((await get(admin, `/admin/activity-logs/${id}`)).statusCode).toBe(404);
    const queue = await get(admin, `/admin/activity-logs?helperId=${manager.profileId}`);
    expect(queue.json().items.map((l: { id: string }) => l.id)).not.toContain(id);
    expect((await unassign()).statusCode).toBe(409);
    const stale = await post(manager, log, report);
    expect(stale.json().error.reason).toBe("ACTIVITY_LOG_CHANGED");
    expect((await post(manager, log, { ...report, expectedUpdatedAt: updatedAt })).json()).toMatchObject({
      id, status: "PENDING_REVIEW", content: report.content,
    });
    expect(await db.activityLog.findUnique({ where: { id } })).toMatchObject({
      requestId: visit.id, helperId: manager.profileId, recipientId: child.id, isManual: true,
      gpsStartLat: null, gpsEndLat: null, careType: "PICKUP", activityType: "GENERAL",
    });
  });

  it("serves photos only through the authenticated relative URL in review results", async () => {
    const { path, log } = await confirmedVisit();
    await post(manager, `${path}/complete`);
    const { id } = (await post(manager, log, {
      ...report, startTime: "2025-11-15T01:00:00Z", endTime: "2025-11-15T02:00:00Z",
    })).json();
    const storageKey = `private/${randomUUID()}.jpg`;
    const photo = await db.activityPhoto.create({
      data: { activityLogId: id, storageKey, contentType: "image/jpeg", byteSize: 100 },
    });
    const review = `/admin/activity-logs/${id}`;
    const queue = await get(admin, `/admin/activity-logs?helperId=${manager.profileId}`);
    expect.soft(queue.json().items).toContainEqual(expect.objectContaining({
      id,
      photos: [{
        id: photo.id, url: `${path}/photos/${photo.id}`, contentType: "image/jpeg", byteSize: 100,
      }],
    }));
    for (const response of [queue, await get(admin, review), await post(admin, `${review}/approve`), await get(family, path)]) {
      expect(response.statusCode).toBe(200);
      expect.soft(response.body).not.toContain(storageKey);
    }
    expect(await db.activityPhoto.findUnique({ where: { id: photo.id } })).toMatchObject({ storageKey });
  });

  it("counts one corrected report in the Seoul month and shares only approved times and type with the family", async () => {
    const { path, log, child } = await confirmedVisit();
    async function regionalCount(dashboard: "recipients" | "helpers") {
      const response = await get(admin, `/admin/dashboard/${dashboard}?month=2026-01`);
      return response.json().regions.find((r: { region: string }) => r.region === child.region).monthlyActivityCount as number;
    }
    const initialCount = await regionalCount("recipients");
    const settings = await db.systemSettings.upsert({
      where: { id: "singleton" }, create: { id: "singleton", activityUnitPrice: 10000 }, update: {},
    });
    async function monthlyRows() {
      const result = await post(admin, "/admin/settlements/calculate", { month: "2026-01" });
      return CalculateSettlementsResponseSchema.parse(result.json()).settlements
        .filter(row => row.helper.id === manager.profileId);
    }
    const assignment = `/admin/recipients/${child.id}/assign-helper`;
    const change = { previousHelperId: manager.profileId, helperId: substitute.profileId };
    await post(manager, `${path}/complete`);
    const submitted = await post(manager, log, report);
    expect(submitted.statusCode).toBe(200);
    expect.soft(await regionalCount("recipients")).toBe(initialCount);
    expect.soft(await regionalCount("helpers")).toBe(initialCount);
    const { id } = submitted.json();
    const review = `/admin/activity-logs/${id}`;
    const queue = await get(admin, `/admin/activity-logs?status=PENDING_REVIEW&month=2026-01&helperId=${manager.profileId}`);
    expect(AdminActivityLogPageSchema.parse(queue.json()).items).toContainEqual(expect.objectContaining({
      id, ...report, activityDate: "2026-01-01T00:00:00.000Z", isManual: true,
      recipient: { id: child.id, name: child.name, type: "CHILD", region: child.region },
    }));
    expect((await post(admin, assignment, change)).statusCode).toBe(409);
    expect((await post(admin, `${review}/reject`, { reason: " " })).statusCode).toBe(400);
    const reason = "활동 유형을 확인해 주세요.";
    expect((await post(admin, `${review}/reject`, { reason })).statusCode).toBe(200);
    const returned = (await get(manager, log)).json().log;
    expect(returned).toMatchObject({ id, ...report, status: "REJECTED", reviewNote: reason });
    expect(await monthlyRows()).toEqual([]);
    expect((await post(admin, assignment, change)).statusCode).toBe(409);
    const before = await get(family, path);
    expect(before.json().approvedActivity).toBeNull();
    expect(before.json()).not.toHaveProperty("logStatus");
    expect(before.body).not.toContain(reason);
    const correction = { ...report, activityType: "PICKUP", expectedUpdatedAt: returned.updatedAt };
    expect((await post(manager, log, correction)).json()).toMatchObject({ id, status: "PENDING_REVIEW", reviewNote: null });
    expect((await get(family, path)).json().approvedActivity).toBeNull();
    expect(await monthlyRows()).toEqual([]);
    expect((await post(admin, `${review}/approve`, { reviewedByUserId: other.id })).statusCode).toBe(400);
    expect((await post(admin, `${review}/approve`)).statusCode).toBe(200);
    expect((await post(manager, log, correction)).statusCode).toBe(409);
    expect((await post(admin, `${review}/reject`, { reason })).statusCode).toBe(409);
    expect((await get(manager, path)).json()).toMatchObject({ logStatus: "APPROVED", availableActions: ["VIEW_LOG"] });
    const approved = await get(family, path);
    expect(approved.json().approvedActivity).toEqual({
      startTime: report.startTime, endTime: report.endTime, activityType: "PICKUP",
    });
    for (const privateText of [report.content, report.notes, report.locationText, reason]) {
      expect(approved.body).not.toContain(privateText);
    }
    expect((await get(other, path)).statusCode).toBe(404);
    const saved = await db.activityLog.findMany({ where: { recipientId: child.id } });
    expect(saved).toMatchObject([{ id, status: "APPROVED", reviewedByUserId: admin.id }]);
    const stats = await get(admin, `/admin/helpers/${manager.profileId}?month=2026-01`);
    expect(stats.json().monthlyActivityCount).toBe(1);
    expect(await regionalCount("recipients")).toBe(initialCount + 1);
    expect(await regionalCount("helpers")).toBe(initialCount + 1);
    const rows = await monthlyRows();
    expect(rows).toMatchObject([{ activityCount: 1, amount: settings.activityUnitPrice, status: "PENDING", approvedAt: null }]);
    expect(await monthlyRows()).toMatchObject([{ id: rows[0]!.id, activityCount: 1, status: "PENDING" }]);
    const { overall } = (await get(admin, "/admin/dashboard/budget?month=2026-01")).json();
    const approvedCount = await db.activityLog.count({ where: { status: "APPROVED" } });
    expect(overall.averageActivityPayment).toBe(Math.floor(overall.paidWithdrawalAmount / approvedCount));
    expect((await post(admin, assignment, change)).statusCode).toBe(200);
    for (const actor of [manager, substitute]) expect((await get(actor, log)).statusCode).toBe(404);
    expect((await get(family, path)).json().approvedActivity).toEqual(approved.json().approvedActivity);
  });

  it("gives two coordinators the same settlement when they first calculate a month concurrently", async () => {
    const coordinator = await account("ADMIN");
    await db.systemSettings.upsert({
      where: { id: "singleton" }, create: { id: "singleton", activityUnitPrice: 10000 }, update: {},
    });
    const { path, log } = await confirmedVisit();
    await post(manager, `${path}/complete`);
    const { id } = (await post(manager, log, {
      ...report, startTime: "2025-10-15T01:00:00Z", endTime: "2025-10-15T02:00:00Z",
    })).json();
    expect((await post(admin, `/admin/activity-logs/${id}/approve`)).statusCode).toBe(200);

    const calculate = (staff: Account) => post(staff, "/admin/settlements/calculate", { month: "2025-10" });
    const results = await Promise.all([calculate(admin), calculate(coordinator)]);
    expect(results.map(r => r.statusCode)).toEqual([200, 200]);
    const runs = results.map(r => CalculateSettlementsResponseSchema.parse(r.json()));
    expect(runs.map(r => r.createdCount).sort()).toEqual([0, 1]);
    const rows = await db.monthlySettlement.findMany({
      where: { helperId: manager.profileId, year: 2025, month: 10 },
    });
    expect(rows).toMatchObject([{ activityCount: 1, amount: 10000, status: "PENDING" }]);
    const settlementId = rows[0]!.id;
    for (const run of runs) {
      expect(run.settlements).toContainEqual(expect.objectContaining({ id: settlementId, status: "PENDING" }));
    }
    const approved = await post(admin, `/admin/settlements/${settlementId}/approve`);
    expect(approved.statusCode).toBe(200);
    expect((await calculate(coordinator)).json().settlements).toContainEqual(approved.json());
  });

  it("reserves requested withdrawals without counting them as paid and releases them on rejection", async () => {
    const { id: helperId } = await db.helperProfile.create({ data: { name: "정산 시범", helperStatus: "INACTIVE" } });
    const budget = async () => (await get(admin, "/admin/dashboard/budget?month=2026-02")).json().overall;
    const before = await budget();
    const settlement = await db.monthlySettlement.create({
      data: { year: 2026, month: 2, helperId, amount: 10000, unitPrice: 10000, activityCount: 1, status: "APPROVED" },
    });
    const withdrawal = await db.withdrawal.create({ data: { helperId, amount: 6000 } });
    const stats = async () => (await get(admin, `/admin/helpers/${helperId}`)).json();
    expect.soft(await stats()).toMatchObject({ withdrawableBalance: 4000, paidWithdrawalAmount: 0 });
    expect.soft(await budget()).toMatchObject({
      approvedUnpaidSettlementAmount: before.approvedUnpaidSettlementAmount + 4000,
      paidWithdrawalAmount: before.paidWithdrawalAmount,
      remainingBudget: before.remainingBudget === null ? null : before.remainingBudget - 10000,
    });
    const dashboard = (await get(admin, "/admin/dashboard/helpers?month=2026-02")).json();
    expect.soft(dashboard.helperPayments).toContainEqual(expect.objectContaining({ id: helperId, withdrawableBalance: 4000 }));
    const cancel = `/admin/settlements/${settlement.id}/cancel`;
    expect((await post(admin, cancel)).json().error?.reason).toBe("SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE");
    const reject = `/admin/withdrawals/${withdrawal.id}/reject`;
    expect((await post(admin, reject, { reason: " " })).statusCode).toBe(400);
    expect((await post(admin, reject, { reason: "금액 확인" })).statusCode).toBe(200);
    expect(await stats()).toMatchObject({ withdrawableBalance: 10000, paidWithdrawalAmount: 0 });
    expect((await post(admin, cancel)).json().status).toBe("CANCELLED");
    expect((await stats()).withdrawableBalance).toBe(0);
  });

  it("serializes competing settlement reversals for one manager and accepts just one payout decision", async () => {
    const { id: helperId } = await db.helperProfile.create({ data: { name: "지급 시범" } });
    const rows = await db.monthlySettlement.createManyAndReturn({
      data: [3, 4].map(month => ({ year: 2026, month, helperId, amount: 10000, activityCount: 1 })),
    });
    const approve = `/admin/settlements/${rows[0]!.id}/approve`;
    const approvals = await Promise.all([post(admin, approve), post(admin, approve)]);
    expect.soft(approvals.map(r => r.statusCode).sort()).toEqual([200, 409]);
    await post(admin, `/admin/settlements/${rows[1]!.id}/approve`);
    const withdrawal = await db.withdrawal.create({ data: { helperId, amount: 8000 } });
    const reversals = await Promise.all(rows.map(row => post(admin, `/admin/settlements/${row.id}/cancel`)));
    expect.soft(reversals.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const path = `/admin/withdrawals/${withdrawal.id}`;
    const decisions = await Promise.all([
      post(admin, `${path}/mark-paid`), post(admin, `${path}/reject`, { reason: "확인 필요" }),
    ]);
    expect(decisions.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const paid = decisions[0]!.statusCode === 200;
    expect((await get(admin, `/admin/helpers/${helperId}`)).json()).toMatchObject({
      approvedSettlementAmount: 10000, paidWithdrawalAmount: paid ? 8000 : 0, withdrawableBalance: paid ? 2000 : 10000,
    });
  });

  it("allows only one submission and one staff decision when actions race", async () => {
    const { path, log } = await confirmedVisit();
    await post(manager, `${path}/complete`);
    const submits = await Promise.all([post(manager, log, report), post(manager, log, report)]);
    expect(submits.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const id = submits.find(r => r.statusCode === 200)!.json().id;
    const review = `/admin/activity-logs/${id}`;
    const decisions = await Promise.all([
      post(admin, `${review}/approve`), post(admin, `${review}/reject`, { reason: "다시 확인" }),
    ]);
    expect(decisions.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect(decisions.find(r => r.statusCode === 409)!.json().error.reason).toBe("ACTIVITY_LOG_NOT_REVIEWABLE");
  });
});
