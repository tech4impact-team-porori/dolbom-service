import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

import bcrypt from "bcryptjs";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { createPrismaClient } from "../src/plugins/prisma.js";

process.env.PHOTO_STORAGE_DIR = path.join(tmpdir(), `darori-test-photos-${randomUUID()}`);

// Integration uses a separate, migrated database. Never fall back to DATABASE_URL.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("product surface (PostgreSQL)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createPrismaClient>;
  const password = "password-123";
  type Account = { id: string; cookie: string; profileId?: string };

  async function login(email: string) {
    const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password } });
    expect(res.statusCode).toBe(200);
    return { id: res.json().user.id as string, cookie: res.headers["set-cookie"]!.toString().split(";")[0]! };
  }

  async function account(role: "ADMIN" | "REQUESTER" | "HELPER", helperStatus = "ACTIVE"): Promise<Account> {
    const email = `${randomUUID()}@example.test`;
    const user = await db.user.create({
      data: {
        role, email, name: role, passwordHash: await bcrypt.hash(password, 4), phone: "010-1234-5678",
        ...(role === "HELPER" && { helperProfile: { create: { helperStatus: helperStatus as never } } }),
        ...(role === "REQUESTER" && { requesterProfile: { create: {} } }),
      },
      include: { helperProfile: true },
    });
    return { ...await login(email), profileId: user.helperProfile?.id };
  }

  function get(actor: Account, path2: string) {
    return app.inject({ method: "GET", url: path2, headers: { cookie: actor.cookie } });
  }

  function post(actor: Account, path2: string, payload: object = {}, key?: string) {
    return app.inject({
      method: "POST", url: path2, payload,
      headers: { cookie: actor.cookie, ...(key && { "idempotency-key": key }) },
    });
  }

  async function recipient(owner: Account, helper: Account) {
    return db.recipient.create({
      data: {
        name: "대상자", region: "금천면", type: "CHILD", phone: "010-0000-0000",
        requesterUserId: owner.id,
        assignments: { create: { helperId: helper.profileId! } },
      },
    });
  }

  function kst(daysAhead: number, time: string) {
    const base = new Date(Date.now() + daysAhead * 86_400_000 + 9 * 3_600_000);
    const date = base.toISOString().slice(0, 10);
    return { date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay(), time };
  }

  async function jpegBase64() {
    const buffer = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 10, g: 20, b: 30 } } })
      .jpeg().toBuffer();
    return buffer.toString("base64");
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
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  // ------------------------------------------------------------------ signup
  it("enforces signup gates: helper regions, unique normalized email, password byte limit", async () => {
    const base = { name: "가입자", password: "password-1", phone: "010-1111-2222" };
    const noRegions = await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { ...base, kind: "HELPER", email: `${randomUUID()}@x.test` },
    });
    expect(noRegions.statusCode).toBe(400);

    const email = `${randomUUID()}@Example.TEST`;
    const helper = await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { ...base, kind: "HELPER", email, serviceRegions: ["금천면"], hasVehicle: true },
    });
    expect(helper.statusCode).toBe(201);
    const created = await db.user.findUniqueOrThrow({
      where: { id: helper.json().id }, include: { helperProfile: { include: { serviceRegions: true } } },
    });
    expect(created.email).toBe(email.toLowerCase());
    expect(created.helperProfile?.helperStatus).toBe("APPLIED");
    expect(created.helperProfile?.serviceRegions.map(r => r.region)).toEqual(["금천면"]);

    const duplicate = await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { ...base, kind: "SELF", email: email.toUpperCase() },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.reason).toBe("EMAIL_TAKEN");

    const longPassword = await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { ...base, kind: "SELF", email: `${randomUUID()}@x.test`, password: "가".repeat(25) },
    });
    expect(longPassword.statusCode).toBe(400);

    const short = await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { ...base, kind: "SELF", email: `${randomUUID()}@x.test`, password: "short" },
    });
    expect(short.statusCode).toBe(400);

    for (const kind of ["SELF", "GUARDIAN"] as const) {
      const res = await app.inject({
        method: "POST", url: "/auth/signup",
        payload: { ...base, kind, email: `${randomUUID()}@x.test`, residenceRegion: "청도읍" },
      });
      expect(res.statusCode).toBe(201);
      const requester = await db.user.findUniqueOrThrow({
        where: { id: res.json().id }, include: { requesterProfile: true },
      });
      expect(requester.role).toBe("REQUESTER");
      expect(requester.requesterProfile?.kind).toBe(kind);
    }
  });

  it("keeps applied managers out of active operations until staff activation", async () => {
    const email = `${randomUUID()}@x.test`;
    await app.inject({
      method: "POST", url: "/auth/signup",
      payload: { kind: "HELPER", name: "n", email, password, phone: "010-1", serviceRegions: ["금천면"] },
    });
    const applied = await login(email);
    const res = await get(applied, "/payments");
    expect(res.statusCode).toBe(403);
    expect(res.json().error.reason).toBe("HELPER_NOT_ACTIVE");
  });

  // ---------------------------------------------------------------- household
  it("runs household invite, pending privacy, approval, and revoke", async () => {
    const primary = await account("REQUESTER");
    const member = await account("REQUESTER");
    const stranger = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });

    // only the primary can invite
    expect((await post(member, "/household/invite", { recipientId: child.id })).statusCode).toBe(404);
    const invite = await post(primary, "/household/invite", { recipientId: child.id });
    expect(invite.statusCode).toBe(200);
    const { code } = invite.json();

    // garbage codes do not join
    expect((await post(member, "/household/join", { code: "000000000" })).statusCode).toBe(409);
    const joined = await post(member, "/household/join", { code });
    expect(joined.statusCode).toBe(201);
    expect(joined.json().status).toBe("PENDING");

    // pending members see neither the recipient nor the visit
    expect((await get(member, "/recipients")).json().items).toEqual([]);
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(404);
    // the joiner never sees recipient details in the link payload
    const memberLinks = (await get(member, "/household")).json().links;
    expect(memberLinks[0]).toMatchObject({ status: "PENDING", role: "MEMBER" });
    expect(memberLinks[0]).not.toHaveProperty("recipient");

    // only the primary approves
    const linkId = memberLinks[0].id;
    expect((await post(member, `/household/${linkId}/approve`)).statusCode).toBe(403);
    expect((await post(stranger, `/household/${linkId}/approve`)).statusCode).toBe(403);
    expect((await post(primary, `/household/${linkId}/approve`)).statusCode).toBe(200);

    // approved members see the visit booked under the primary
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(200);
    const householdRecipients = (await get(member, "/recipients")).json().items;
    expect(householdRecipients.map((r: { id: string }) => r.id)).toContain(child.id);

    // member self-leave through revoke drops access again
    expect((await post(member, `/household/${linkId}/revoke`)).statusCode).toBe(200);
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(404);
  });

  it("rejects do not leak and staff unlink invalidates household edges", async () => {
    const admin = await account("ADMIN");
    const primary = await account("REQUESTER");
    const member = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });

    const invite = await post(primary, "/household/invite", { recipientId: child.id });
    await post(member, "/household/join", { code: invite.json().code });
    const linkId = (await get(member, "/household")).json().links[0].id;
    expect((await post(primary, `/household/${linkId}/reject`)).statusCode).toBe(200);
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(404);

    // rejoin, approve, then staff unlink: the edge dies with the contact
    const invite2 = await post(primary, "/household/invite", { recipientId: child.id });
    await post(member, "/household/join", { code: invite2.json().code });
    const link2 = (await get(member, "/household")).json().links.find((l: { status: string }) => l.status === "PENDING");
    expect((await post(primary, `/household/${link2.id}/approve`)).statusCode).toBe(200);
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(200);

    const unlink = await post(admin, `/admin/recipients/${child.id}/unlink-requester`, { userId: primary.id });
    expect(unlink.statusCode).toBe(200);
    expect((await get(member, `/requests/${visit.id}`)).statusCode).toBe(404);
    expect((await get(primary, `/requests/${visit.id}`)).statusCode).toBe(404);
    const edge = await db.householdLink.findUniqueOrThrow({ where: { id: link2.id } });
    expect(edge.status).toBe("REVOKED");
  });

  // ---------------------------------------------------------------- schedules
  async function scheduleFixture() {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    return { primary, manager, child };
  }

  it("creates recurring KST occurrences and enforces the 90 day limit", async () => {
    const { primary, child } = await scheduleFixture();
    const start = kst(1, "14:30");
    const endDate = new Date(Date.now() + 14 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const created = await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP", location: "학교", notes: "메모",
    });
    expect(created.statusCode).toBe(201);
    const detailRes = await get(primary, `/schedules/${created.json().id}`);
    expect(detailRes.statusCode).toBe(200);
    const occurrences = detailRes.json().occurrences;
    expect(occurrences.length).toBeGreaterThanOrEqual(2);
    expect(occurrences.every((o: { status: string }) => o.status === "REQUESTED")).toBe(true);
    expect(occurrences.every((o: { canChange: boolean }) => o.canChange === true)).toBe(true);
    // 14:30 KST == 05:30 UTC on the same calendar day
    const first = new Date(occurrences[0].requestedFor);
    expect(first.toISOString().slice(11, 16)).toBe("05:30");
    expect(occurrences[0].location).toBe("학교");

    const tooLong = await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [1], time: "10:00",
      startDate: "2030-01-01", endDate: "2030-05-01", careType: "PICKUP",
    });
    expect(tooLong.statusCode).toBe(400);

    // without an active assignment no schedule is created
    const solo = await account("REQUESTER");
    const noHelper = await db.recipient.create({
      data: { name: "x", region: "r", type: "CHILD", requesterUserId: solo.id },
    });
    const unassigned = await post(solo, "/schedules", {
      recipientId: noHelper.id, weekdays: [1], time: "10:00",
      startDate: start.date, endDate, careType: "PICKUP",
    });
    expect(unassigned.statusCode).toBe(409);
    expect(unassigned.json().error.reason).toBe("NO_ACTIVE_HELPER_ASSIGNMENT");
  });

  it("processes occurrence changes with opposite-party approval and stale checks", async () => {
    const { primary, manager, child } = await scheduleFixture();
    const start = kst(2, "09:00");
    const endDate = new Date(Date.now() + 10 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const schedule = (await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP",
    })).json();
    const occurrences = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    const target = occurrences[0];

    // requester asks, requester cannot self-approve, manager can
    const change = await post(primary, `/schedules/${schedule.id}/changes`, {
      requestId: target.id, reason: "병원 시간 변경", time: "10:30",
    });
    expect(change.statusCode).toBe(201);
    const changeId = change.json().id;
    expect((await post(primary, `/changes/${changeId}/approve`)).statusCode).toBe(403);

    const managerChanges = (await get(manager, "/changes")).json().items;
    expect(managerChanges.find((c: { id: string }) => c.id === changeId)).toMatchObject({ canDecide: true });
    expect((await post(manager, `/changes/${changeId}/approve`)).statusCode).toBe(200);

    const after = await db.helpRequest.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.requestedFor.toISOString().slice(11, 16)).toBe("01:30"); // 10:30 KST

    // already-decided changes cannot be re-decided
    expect((await post(manager, `/changes/${changeId}/approve`)).statusCode).toBe(409);

    // rejection leaves the occurrence untouched
    const change2 = await post(manager, `/schedules/${schedule.id}/changes`, {
      requestId: occurrences[1].id, reason: "사정", time: "11:00",
    });
    expect((await post(primary, `/changes/${change2.json().id}/reject`)).statusCode).toBe(200);
    const untouched = await db.helpRequest.findUniqueOrThrow({ where: { id: occurrences[1].id } });
    expect(untouched.requestedFor.toISOString().slice(11, 16)).toBe("00:00");

    // admin read endpoint
    const admin = await account("ADMIN");
    const adminList = (await get(admin, "/admin/schedule-changes")).json().items;
    expect(adminList.some((c: { id: string }) => c.id === changeId)).toBe(true);
  });

  it("applies series changes to future occurrences only and allows cancelling confirmed occurrences", async () => {
    const { primary, manager, child } = await scheduleFixture();
    const start = kst(1, "09:00");
    const endDate = new Date(Date.now() + 13 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const schedule = (await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP",
    })).json();
    const before = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    expect(before.length).toBe(2);

    // accept the first occurrence so it becomes CONFIRMED
    expect((await post(manager, `/requests/${before[0].id}/accept`)).statusCode).toBe(200);

    // series change to a different weekday: original occurrences cancel, new ones appear
    const newWeekday = (start.weekday + 1) % 7;
    const change = await post(manager, `/schedules/${schedule.id}/changes`, {
      reason: "요일 변경", weekdays: [newWeekday],
    });
    expect((await post(primary, `/changes/${change.json().id}/approve`)).statusCode).toBe(200);
    const after = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    const cancelled = after.filter((o: { status: string }) => o.status === "CANCELLED");
    const live = after.filter((o: { status: string }) => ["REQUESTED", "CONFIRMED"].includes(o.status));
    expect(cancelled.length).toBe(2);
    expect(live.length).toBeGreaterThanOrEqual(1);
    for (const occurrence of live) {
      const kstDay = new Date(new Date(occurrence.requestedFor).getTime() + 9 * 3_600_000);
      expect(kstDay.getUTCDay()).toBe(newWeekday);
    }

    // requester cancels a future confirmed occurrence before it starts
    const confirmTarget = after.find((o: { status: string }) => o.status === "REQUESTED");
    expect((await post(manager, `/requests/${confirmTarget.id}/accept`)).statusCode).toBe(200);
    const cancelledOccurrence = await post(primary, `/requests/${confirmTarget.id}/cancel`);
    expect(cancelledOccurrence.statusCode).toBe(200);
    expect(cancelledOccurrence.json().status).toBe("CANCELLED");
  });

  // ---------------------------------------------------------------------- GPS
  async function confirmedVisitFixture() {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });
    await post(manager, `/requests/${visit.id}/accept`);
    return { primary, manager, child, visit };
  }
  const gps = { lat: 35.65, lng: 128.73, accuracy: 12 };

  it("enforces GPS ordering and records server-side times", async () => {
    const { manager, visit } = await confirmedVisitFixture();
    const path = `/requests/${visit.id}`;

    // finish before start is rejected
    const earlyFinish = await post(manager, `${path}/finish`, gps);
    expect(earlyFinish.statusCode).toBe(409);
    expect(earlyFinish.json().error.reason).toBe("VISIT_NOT_STARTED");

    const started = await post(manager, `${path}/start`, gps);
    expect(started.statusCode).toBe(200);
    expect(started.json().verification).toMatchObject({ startLat: 35.65, startLng: 128.73, startAccuracy: 12 });
    expect(new Date(started.json().verification.startedAt).getTime()).toBeLessThanOrEqual(Date.now());

    // double start is rejected
    expect((await post(manager, `${path}/start`, gps)).statusCode).toBe(409);

    const finished = await post(manager, `${path}/finish`, { lat: 35.66, lng: 128.74, accuracy: 20 });
    expect(finished.statusCode).toBe(200);
    expect(finished.json().verification).toMatchObject({ endLat: 35.66, endAccuracy: 20 });
    const row = await db.helpRequest.findUniqueOrThrow({ where: { id: visit.id } });
    expect(row.status).toBe("COMPLETED");
    expect(row.completedAt).not.toBeNull();

    const verification = (await get(manager, `${path}/verification`)).json().verification;
    expect(verification).toMatchObject({
      startLat: 35.65, startLng: 128.73, startAccuracy: 12,
      endLat: 35.66, endAccuracy: 20, manuallyCompleted: false,
    });

    // no second finish
    expect((await post(manager, `${path}/finish`, gps)).statusCode).toBe(409);
  });

  it("rejects GPS capture from unconfirmed visits and other managers", async () => {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const other = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });
    // still REQUESTED: no capture
    expect((await post(manager, `/requests/${visit.id}/start`, gps)).statusCode).toBe(409);
    await post(manager, `/requests/${visit.id}/accept`);
    expect((await post(other, `/requests/${visit.id}/start`, gps)).statusCode).toBe(404);
  });

  it("keeps the manual completion fallback honest after a GPS start", async () => {
    const { manager, visit } = await confirmedVisitFixture();
    const path = `/requests/${visit.id}`;
    await post(manager, `${path}/start`, gps);
    const completed = await post(manager, `${path}/complete`);
    expect(completed.statusCode).toBe(200);
    const verification = (await get(manager, `${path}/verification`)).json().verification;
    // the manual fallback upserts: real start survives, no invented end coordinates
    expect(verification).toMatchObject({
      manuallyCompleted: true, startLat: 35.65, endLat: null, endLng: null,
    });
    expect(verification.endedAt).not.toBeNull();

    while (Date.now() <= Date.parse(verification.endedAt)) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const endTime = new Date().toISOString();
    const submitted = await post(manager, `${path}/activity-log`, {
      startTime: "2020-01-01T00:00:00.000Z", endTime,
      activityType: "GENERAL", participantCount: 1, content: "활동했습니다",
    });
    expect(submitted.statusCode).toBe(200);
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    expect(log.startTime.toISOString()).toBe(verification.startedAt);
    expect(log.endTime.toISOString()).toBe(endTime);
    expect(log.isManual).toBe(true);
    expect(log.gpsEndAt).toBeNull();
  });

  it("copies verified GPS into the activity log and uses verified times", async () => {
    const { manager, visit } = await confirmedVisitFixture();
    const path = `/requests/${visit.id}`;
    await post(manager, `${path}/start`, gps);
    await post(manager, `${path}/finish`, { lat: 35.66, lng: 128.74, accuracy: 15 });

    const report = {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL", participantCount: 1, content: "활동했습니다",
    };
    const submitted = await post(manager, `${path}/activity-log`, report);
    expect(submitted.statusCode).toBe(200);
    // verified times win over the manual entry
    expect(submitted.json().startTime).not.toBe(report.startTime);
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    expect(log.isManual).toBe(false);
    expect(Number(log.gpsStartLat)).toBeCloseTo(35.65);
    expect(Number(log.gpsEndLat)).toBeCloseTo(35.66);
    expect(log.gpsDistanceMeters).toBeGreaterThan(0);
  });

  it("allows corrections on rejected logs including GPS-derived ones", async () => {
    const admin = await account("ADMIN");
    const { manager, visit } = await confirmedVisitFixture();
    const path = `/requests/${visit.id}`;
    await post(manager, `${path}/start`, gps);
    await post(manager, `${path}/finish`, { lat: 35.66, lng: 128.74, accuracy: 15 });
    const base = {
      activityType: "GENERAL", participantCount: 1, content: "원본",
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
    };
    const first = await post(manager, `${path}/activity-log`, base);
    expect((await post(admin, `/admin/activity-logs/${(await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } })).id}/reject`, { reason: "보완 필요" })).statusCode).toBe(200);
    void first;
    const workspace = (await get(manager, `${path}/activity-log`)).json();
    expect(workspace.log.status).toBe("REJECTED");
    const corrected = await post(manager, `${path}/activity-log`, {
      ...base, content: "수정본", expectedUpdatedAt: workspace.log.updatedAt,
    });
    expect(corrected.statusCode).toBe(200);
    expect(corrected.json().content).toBe("수정본");
    expect(corrected.json().status).toBe("PENDING_REVIEW");
  });

  // ------------------------------------------------- family reports & photos
  async function reportedVisit(photo?: string) {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() - 86_400_000),
        status: "COMPLETED", completedAt: new Date(),
      },
    });
    const payload = {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL" as const, participantCount: 1, content: "활동 내용", notes: "내부 비고",
      familyShared: true as const,
      ...(photo !== undefined && { photo }),
    };
    await post(manager, `/requests/${visit.id}/activity-log`, payload);
    return { primary, manager, child, visit };
  }

  it("publishes pending reports with photos and strips private fields", async () => {
    const admin = await account("ADMIN");
    const photo = await jpegBase64();
    const { primary, manager, visit } = await reportedVisit(photo);

    const reportRes = await get(primary, `/requests/${visit.id}/report`);
    expect(reportRes.statusCode).toBe(200);
    const report = reportRes.json().report;
    expect(report).toMatchObject({ status: "PENDING_REVIEW", content: "활동 내용" });
    expect(report.photoIds).toHaveLength(1);
    expect(report).not.toHaveProperty("notes");
    expect(report).not.toHaveProperty("reviewNote");
    expect(report).not.toHaveProperty("gpsStart");

    // photo is visible to family, the assigned manager and staff — and no one else
    const photoPath = `/requests/${visit.id}/photos/${report.photoIds[0]}`;
    const familyPhoto = await get(primary, photoPath);
    expect(familyPhoto.statusCode).toBe(200);
    expect(familyPhoto.headers["content-type"]).toBe("image/jpeg");
    expect(familyPhoto.headers["cache-control"]).toContain("no-store");
    expect(familyPhoto.rawPayload.length).toBeGreaterThan(100);
    expect((await get(manager, photoPath)).statusCode).toBe(200);
    expect((await get(admin, photoPath)).statusCode).toBe(200);
    const stranger = await account("REQUESTER");
    expect((await get(stranger, photoPath)).statusCode).toBe(404);
    // re-encoding stripped any metadata and produced a valid jpeg
    expect(familyPhoto.rawPayload[0]).toBe(0xff);
    expect(familyPhoto.rawPayload[1]).toBe(0xd8);

    // admin review surface carries the authenticated relative photo URL
    const logs = (await get(admin, `/admin/activity-logs?helperId=${manager.profileId}`)).json().items;
    const entry = logs.find((l: { requestId: string }) => l.requestId === visit.id);
    expect(entry.photos[0].url).toBe(photoPath);
  });

  it("hides drafts and rejected reports instantly, photos included", async () => {
    const admin = await account("ADMIN");
    const photo = await jpegBase64();
    const { primary, manager, visit } = await reportedVisit(photo);
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    const photoRow = await db.activityPhoto.findFirstOrThrow({ where: { activityLogId: log.id } });
    const photoPath = `/requests/${visit.id}/photos/${photoRow.id}`;

    expect((await post(admin, `/admin/activity-logs/${log.id}/reject`, { reason: "다시 작성" })).statusCode).toBe(200);
    const hidden = await get(primary, `/requests/${visit.id}/report`);
    expect(hidden.json().report).toBeNull();
    expect((await get(primary, photoPath)).statusCode).toBe(404);
    // the manager still sees their own photo
    expect((await get(manager, photoPath)).statusCode).toBe(200);
  });

  it("keeps draft reports and photos private until submission", async () => {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() - 86_400_000),
        status: "COMPLETED", completedAt: new Date(),
      },
    });
    const photo = await jpegBase64();
    await post(manager, `/requests/${visit.id}/activity-log/draft`, {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL", participantCount: 1, content: "초안", photo,
    });
    expect((await get(primary, `/requests/${visit.id}/report`)).json().report).toBeNull();
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    const photoRow = await db.activityPhoto.findFirstOrThrow({ where: { activityLogId: log.id } });
    expect((await get(primary, `/requests/${visit.id}/photos/${photoRow.id}`)).statusCode).toBe(404);

    // omitted photo on resubmission preserves the existing one
    await post(manager, `/requests/${visit.id}/activity-log`, {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL", participantCount: 1, content: "제출",
    });
    const photos = await db.activityPhoto.findMany({ where: { activityLogId: log.id } });
    expect(photos).toHaveLength(1);
  });

  // ----------------------------------------------------------------- payments
  async function settledHelper(amounts: number[]) {
    const manager = await account("HELPER");
    for (const [index, amount] of amounts.entries()) {
      await db.monthlySettlement.create({
        data: {
          helperId: manager.profileId!, year: 2026, month: index + 1, amount,
          activityCount: 1, status: "PENDING",
        },
      });
    }
    return manager;
  }

  it("counts only approved settlements in the balance", async () => {
    const admin = await account("ADMIN");
    const manager = await settledHelper([100000]);
    expect((await get(manager, "/payments")).json().balance).toBe(0);
    const settlement = await db.monthlySettlement.findFirstOrThrow({ where: { helperId: manager.profileId } });
    expect((await post(admin, `/admin/settlements/${settlement.id}/approve`)).statusCode).toBe(200);
    const payments = (await get(manager, "/payments")).json();
    expect(payments.balance).toBe(100000);
    expect(payments.settlements[0].status).toBe("APPROVED");
  });

  it("enforces withdrawal balance, idempotency and concurrency safety", async () => {
    const admin = await account("ADMIN");
    const manager = await settledHelper([100000]);
    const settlement = await db.monthlySettlement.findFirstOrThrow({ where: { helperId: manager.profileId } });
    await post(admin, `/admin/settlements/${settlement.id}/approve`);

    // missing or malformed idempotency keys are rejected
    expect((await post(manager, "/payments/withdrawals", { amount: 1000 })).statusCode).toBe(400);
    expect((await post(manager, "/payments/withdrawals", { amount: 1000 }, "not-a-uuid")).statusCode).toBe(400);

    // over-balance withdrawal rejected
    const tooMuch = await post(manager, "/payments/withdrawals", { amount: 100001 }, randomUUID());
    expect(tooMuch.statusCode).toBe(409);
    expect(tooMuch.json().error.reason).toBe("WITHDRAWAL_EXCEEDS_BALANCE");

    // same key replays the same withdrawal without double spending
    const key = randomUUID();
    const first = await post(manager, "/payments/withdrawals", { amount: 40000 }, key);
    expect(first.statusCode).toBe(201);
    const replay = await post(manager, "/payments/withdrawals", { amount: 40000 }, key);
    expect(replay.json().id).toBe(first.json().id);
    expect((await get(manager, "/payments")).json().balance).toBe(60000);

    // concurrent withdrawals for the full remaining balance: exactly one wins
    const [a, b] = await Promise.all([
      post(manager, "/payments/withdrawals", { amount: 60000 }, randomUUID()),
      post(manager, "/payments/withdrawals", { amount: 60000 }, randomUUID()),
    ]);
    const successes = [a, b].filter(r => r.statusCode === 201);
    expect(successes).toHaveLength(1);
    expect((await get(manager, "/payments")).json().balance).toBe(0);
  });

  // ------------------------------------------------------------------ profile
  it("edits only role-specific profile fields", async () => {
    const manager = await account("HELPER");
    const edited = await post(manager, "/profile", {
      serviceRegions: ["금천면", "청도읍"], hasVehicle: true, availability: "평일 오전",
      travelRange: "10km", careTypes: ["PICKUP"], contactHours: "09-18시", residenceRegion: "청도읍",
      changeReason: "이사",
    });
    expect(edited.statusCode).toBe(200);
    const profile = (await get(manager, "/profile")).json();
    expect(profile.helper).toMatchObject({
      serviceRegions: ["금천면", "청도읍"], hasVehicle: true, availability: "평일 오전",
      travelRange: "10km", careTypes: ["PICKUP"],
    });

    const family = await account("REQUESTER");
    const rejected = await post(family, "/profile", { serviceRegions: ["금천면"] });
    expect(rejected.statusCode).toBe(400);
    const ok = await post(family, "/profile", { residenceRegion: "화양읍", contactHours: "오후" });
    expect(ok.statusCode).toBe(200);
    expect((await get(family, "/profile")).json()).toMatchObject({ residenceRegion: "화양읍", contactHours: "오후" });
  });

  // ------------------------------------------------------- regression suite
  it("never publishes legacy private submissions, even after staff approval", async () => {
    const admin = await account("ADMIN");
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() - 86_400_000),
        status: "COMPLETED", completedAt: new Date(),
      },
    });
    // no familyShared flag: a private legacy-style submission
    await post(manager, `/requests/${visit.id}/activity-log`, {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL", participantCount: 1, content: "비공개 보고", photo: await jpegBase64(),
    });
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    expect(log.familyShared).toBe(false);
    const photoRow = await db.activityPhoto.findFirstOrThrow({ where: { activityLogId: log.id } });

    expect((await get(primary, `/requests/${visit.id}/report`)).json().report).toBeNull();
    expect((await post(admin, `/admin/activity-logs/${log.id}/approve`)).statusCode).toBe(200);
    // even approved, a report nobody chose to share stays private
    expect((await get(primary, `/requests/${visit.id}/report`)).json().report).toBeNull();
    expect((await get(primary, `/requests/${visit.id}/photos/${photoRow.id}`)).statusCode).toBe(404);
    // but legacy approvedActivity projection is unchanged for approved logs
    expect((await get(primary, `/requests/${visit.id}`)).json().approvedActivity).not.toBeNull();
  });

  it("removes the photo explicitly with photo null on correction", async () => {
    const manager = await account("HELPER");
    const primary = await account("REQUESTER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() - 86_400_000),
        status: "COMPLETED", completedAt: new Date(),
      },
    });
    const base = {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL" as const, participantCount: 1, familyShared: true as const,
    };
    await post(manager, `/requests/${visit.id}/activity-log/draft`, { ...base, content: "초안", photo: await jpegBase64() });
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    expect(await db.activityPhoto.count({ where: { activityLogId: log.id } })).toBe(1);

    const workspace = (await get(manager, `/requests/${visit.id}/activity-log`)).json();
    const corrected = await post(manager, `/requests/${visit.id}/activity-log`, {
      ...base, content: "사진 없이 제출", photo: null, expectedUpdatedAt: workspace.log.updatedAt,
    });
    expect(corrected.statusCode).toBe(200);
    expect(await db.activityPhoto.count({ where: { activityLogId: log.id } })).toBe(0);
    expect((await get(primary, `/requests/${visit.id}/report`)).json().report.photoIds).toEqual([]);
  });

  it("hides a former primary's past bookings when they rejoin as a household member", async () => {
    const admin = await account("ADMIN");
    const former = await account("REQUESTER");
    const successor = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(former, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: former.id,
        recordedByUserId: former.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });
    expect((await get(former, `/requests/${visit.id}`)).statusCode).toBe(200);

    // staff move the contact to the successor
    expect((await post(admin, `/admin/recipients/${child.id}/unlink-requester`, { userId: former.id })).statusCode).toBe(200);
    const code = (await post(successor, "/recipients/link-code")).json().code;
    expect((await post(admin, `/admin/recipients/${child.id}/link-requester`, { code, verifiedInPerson: true })).statusCode).toBe(200);

    // the former primary joins the successor's household as a member
    const invite = await post(successor, "/household/invite", { recipientId: child.id });
    await post(former, "/household/join", { code: invite.json().code });
    const link = (await get(successor, "/household")).json().links[0];
    expect((await post(successor, `/household/${link.id}/approve`)).statusCode).toBe(200);

    // the old booking was made under the former primary: nobody in the new household sees it
    expect((await get(former, `/requests/${visit.id}`)).statusCode).toBe(404);
    expect((await get(successor, `/requests/${visit.id}`)).statusCode).toBe(404);
    // but a new booking under the successor is visible to both
    const fresh = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: successor.id,
        recordedByUserId: successor.id, careType: "PICKUP", requestedFor: new Date(Date.now() + 86_400_000),
      },
    });
    expect((await get(former, `/requests/${fresh.id}`)).statusCode).toBe(200);
    expect((await get(successor, `/requests/${fresh.id}`)).statusCode).toBe(200);
  });

  it("drops photo and visit access for the previous manager after reassignment", async () => {
    const admin = await account("ADMIN");
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const substitute = await account("HELPER");
    const child = await recipient(primary, manager);
    const visit = await db.helpRequest.create({
      data: {
        recipientId: child.id, helperId: manager.profileId, requesterUserId: primary.id,
        recordedByUserId: primary.id, careType: "PICKUP", requestedFor: new Date(Date.now() - 86_400_000),
        status: "COMPLETED", completedAt: new Date(),
      },
    });
    await post(manager, `/requests/${visit.id}/activity-log`, {
      startTime: "2020-01-01T00:00:00.000Z", endTime: "2020-01-01T01:00:00.000Z",
      activityType: "GENERAL", participantCount: 1, content: "완료", familyShared: true, photo: await jpegBase64(),
    });
    const log = await db.activityLog.findUniqueOrThrow({ where: { requestId: visit.id } });
    const photoRow = await db.activityPhoto.findFirstOrThrow({ where: { activityLogId: log.id } });
    const photoPath = `/requests/${visit.id}/photos/${photoRow.id}`;
    expect((await get(manager, photoPath)).statusCode).toBe(200);

    // staff approve the report and move the recipient to a different manager
    expect((await post(admin, `/admin/activity-logs/${log.id}/approve`)).statusCode).toBe(200);
    expect((await post(admin, `/admin/recipients/${child.id}/unassign-helper`, { previousHelperId: manager.profileId })).statusCode).toBe(200);
    expect((await post(admin, `/admin/recipients/${child.id}/assign-helper`, { helperId: substitute.profileId })).statusCode).toBe(200);

    expect((await get(manager, photoPath)).statusCode).toBe(404);
    expect((await get(manager, `/requests/${visit.id}`)).statusCode).toBe(404);
    // the family keeps access
    expect((await get(primary, photoPath)).statusCode).toBe(200);
  });

  it("masks photos across requests and unknown ids", async () => {
    const photo = await jpegBase64();
    const { primary, visit } = await reportedVisit(photo);
    const report = (await get(primary, `/requests/${visit.id}/report`)).json().report;
    const valid = report.photoIds[0];
    expect((await get(primary, `/requests/${visit.id}/photos/${randomUUID()}`)).statusCode).toBe(404);
    const other = await db.helpRequest.create({
      data: {
        recipientId: visit.recipientId, requesterUserId: primary.id, recordedByUserId: primary.id,
        careType: "PICKUP", requestedFor: new Date(),
      },
    });
    expect((await get(primary, `/requests/${other.id}/photos/${valid}`)).statusCode).toBe(404);
  });

  it("blocks GPS start after cancellation and cancellation after start", async () => {
    const primary = await account("REQUESTER");
    const manager = await account("HELPER");
    const child = await recipient(primary, manager);
    const start = kst(2, "09:00");
    const endDate = new Date(Date.now() + 12 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const schedule = (await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP",
    })).json();
    const initialDetail = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    const occurrence = initialDetail[0];
    expect(occurrence.canChange).toBe(true);
    expect((await post(manager, `/requests/${occurrence.id}/accept`)).statusCode).toBe(200);
    expect((await post(primary, `/requests/${occurrence.id}/cancel`)).statusCode).toBe(200);
    const afterCancel = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences
      .find((o: { id: string }) => o.id === occurrence.id);
    expect(afterCancel.canChange).toBe(false);
    const started = await post(manager, `/requests/${occurrence.id}/start`, gps);
    expect(started.statusCode).toBe(409);

    // and a started visit cannot be cancelled anymore
    const second = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences
      .find((o: { status: string; id: string }) => o.status === "REQUESTED" && o.id !== occurrence.id);
    expect((await post(manager, `/requests/${second.id}/accept`)).statusCode).toBe(200);
    expect((await post(manager, `/requests/${second.id}/start`, gps)).statusCode).toBe(200);
    const afterStart = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences
      .find((o: { id: string }) => o.id === second.id);
    expect(afterStart.canChange).toBe(false);
    expect((await post(primary, `/requests/${second.id}/cancel`)).statusCode).toBe(409);
  });

  it("lets exactly one competing decision win and rejects mismatched withdrawal retries", async () => {
    const { primary, manager, child } = await scheduleFixture();
    const start = kst(2, "09:00");
    const endDate = new Date(Date.now() + 12 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const schedule = (await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP",
    })).json();
    const occurrences = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    expect(occurrences.length).toBeGreaterThanOrEqual(2);
    const change = await post(primary, `/schedules/${schedule.id}/changes`, {
      requestId: occurrences[0].id, reason: "시간 변경", time: "10:00",
    });
    expect(change.statusCode).toBe(201);

    // duplicate pending change for the same occurrence is refused
    const duplicate = await post(manager, `/schedules/${schedule.id}/changes`, {
      requestId: occurrences[0].id, reason: "다른 시간", time: "11:00",
    });
    expect(duplicate.statusCode).toBe(409);

    // competing approve/reject: exactly one wins
    const results = await Promise.all([
      post(manager, `/changes/${change.json().id}/approve`),
      post(manager, `/changes/${change.json().id}/reject`),
    ]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);

    // the initiator losing access blocks approval entirely
    const change2 = await post(manager, `/schedules/${schedule.id}/changes`, {
      requestId: occurrences[1].id, reason: "또 변경", time: "12:00",
    });
    expect(change2.statusCode).toBe(201);
    await db.careAssignment.updateMany({
      where: { recipientId: child.id, helperId: manager.profileId },
      data: { status: "ENDED", activeTo: new Date() },
    });
    const blocked = await post(primary, `/changes/${change2.json().id}/approve`);
    expect(blocked.statusCode).toBe(409);

    // mismatched idempotent withdrawal retry
    const admin = await account("ADMIN");
    const wealthy = await settledHelper([50000]);
    const settlement = await db.monthlySettlement.findFirstOrThrow({ where: { helperId: wealthy.profileId } });
    await post(admin, `/admin/settlements/${settlement.id}/approve`);
    const key = randomUUID();
    expect((await post(wealthy, "/payments/withdrawals", { amount: 10000 }, key)).statusCode).toBe(201);
    const mismatched = await post(wealthy, "/payments/withdrawals", { amount: 20000 }, key);
    expect(mismatched.statusCode).toBe(409);
    const replay = await post(wealthy, "/payments/withdrawals", { amount: 10000 }, key);
    expect(replay.statusCode).toBe(200);
  });

  it("rejects schedules with no future occurrences", async () => {
    const { primary, child } = await scheduleFixture();
    const past = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const empty = await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [0, 1, 2, 3, 4, 5, 6], time: "09:00",
      startDate: past, endDate: yesterday, careType: "PICKUP",
    });
    expect(empty.statusCode).toBe(400);
  });

  it("never backfills earlier occurrences when a future series is edited", async () => {
    const { primary, manager, child } = await scheduleFixture();
    const start = kst(14, "09:00");
    const endDate = new Date(Date.now() + 27 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const schedule = (await post(primary, "/schedules", {
      recipientId: child.id, weekdays: [start.weekday], time: start.time,
      startDate: start.date, endDate, careType: "PICKUP",
    })).json();
    expect(schedule.startDate).toBe(start.date);
    const before = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences;
    expect(before.length).toBe(2);
    const earliestBefore = before[0].requestedFor;

    // edit the series before it even starts: a different weekday, approved by the manager
    const change = await post(primary, `/schedules/${schedule.id}/changes`, {
      reason: "요일 조정", weekdays: [(start.weekday + 2) % 7],
    });
    expect((await post(manager, `/changes/${change.json().id}/approve`)).statusCode).toBe(200);

    const live = (await get(primary, `/schedules/${schedule.id}`)).json().occurrences
      .filter((o: { status: string }) => ["REQUESTED", "CONFIRMED"].includes(o.status));
    expect(live.length).toBeGreaterThanOrEqual(1);
    for (const occurrence of live) {
      // nothing materializes before the original series start or in the past
      expect(new Date(occurrence.requestedFor).getTime()).toBeGreaterThanOrEqual(new Date(earliestBefore).getTime() - 7 * 86_400_000);
      expect(new Date(occurrence.requestedFor).getTime()).toBeGreaterThan(Date.now());
      const kstDay = new Date(new Date(occurrence.requestedFor).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
      expect(kstDay >= schedule.startDate).toBe(true);
    }
  });
});
