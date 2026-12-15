import { createHash, randomInt } from "node:crypto";

import {
  CreateScheduleChangeRequestSchema, CreateScheduleRequestSchema, CreateWithdrawalRequestSchema,
  HouseholdInviteRequestSchema, HouseholdJoinRequestSchema, SignupRequestSchema, UpdateProfileRequestSchema,
  type ScheduleChange as ScheduleChangeContract,
} from "@darori/contracts";
import type { Prisma } from "@prisma/client";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { AppError } from "../../lib/errors.js";
import { hashPassword } from "../../lib/password.js";
import { requireAnyRole, requireAuth, requireRole } from "../../plugins/auth.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import type { AuthRepository } from "../auth/auth-repository.js";
import { createPhotoStore } from "./photos.js";
import {
  activeAssignment, detail, lockRecipient, lockedVisit, memberLinkPairs, recipientScope, visitScope, type Actor,
} from "./visits.js";

const KST = 9 * 3_600_000;
const DAY = 86_400_000;
const idParam = z.object({ id: z.string().uuid() });
const empty = z.object({}).strict();

function verificationShape(v: {
  startedAt: Date | null; startLat: unknown; startLng: unknown; startAccuracy: number | null;
  endedAt: Date | null; endLat: unknown; endLng: unknown; endAccuracy: number | null;
  manuallyCompleted: boolean;
}) {
  return {
    startedAt: v.startedAt?.toISOString() ?? null,
    startLat: v.startLat === null ? null : Number(v.startLat),
    startLng: v.startLng === null ? null : Number(v.startLng),
    startAccuracy: v.startAccuracy,
    endedAt: v.endedAt?.toISOString() ?? null,
    endLat: v.endLat === null ? null : Number(v.endLat),
    endLng: v.endLng === null ? null : Number(v.endLng),
    endAccuracy: v.endAccuracy,
    manuallyCompleted: v.manuallyCompleted,
  };
}

function hashCode(code: string) {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

function parseKstDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

function kstInstant(date: string, time: string) {
  const [hh, mm] = time.split(":").map(Number);
  return new Date(parseKstDate(date) + (hh! * 60 + mm!) * 60_000 - KST);
}

function kstDateString(instant: Date) {
  return new Date(instant.getTime() + KST).toISOString().slice(0, 10);
}

function kstTimeString(instant: Date) {
  return new Date(instant.getTime() + KST).toISOString().slice(11, 16);
}

// Calendar dates and their weekdays are timezone-independent; the time-of-day is KST.
// Generation never looks backwards: it begins on the later of today and the start date.
export function scheduleOccurrences(startDate: string, endDate: string, weekdays: number[], time: string) {
  const instants: Date[] = [];
  const end = parseKstDate(endDate);
  const today = parseKstDate(new Date(Date.now() + KST).toISOString().slice(0, 10));
  for (let day = Math.max(parseKstDate(startDate), today); day <= end; day += DAY) {
    if (!weekdays.includes(new Date(day).getUTCDay())) continue;
    const date = new Date(day).toISOString().slice(0, 10);
    instants.push(kstInstant(date, time));
  }
  return instants.filter(instant => instant.getTime() > Date.now());
}

function scheduleShape(row: {
  id: string; recipientId: string; careType: string; weekdays: number[]; time: string;
  startDate: Date; endDate: Date; location: string | null; notes: string | null; createdAt: Date;
}) {
  return {
    id: row.id, recipientId: row.recipientId, careType: row.careType, weekdays: row.weekdays, time: row.time,
    startDate: row.startDate.toISOString().slice(0, 10), endDate: row.endDate.toISOString().slice(0, 10),
    location: row.location, notes: row.notes, createdAt: row.createdAt.toISOString(),
  };
}

function changeShape(row: Prisma.ScheduleChangeGetPayload<{ include: { requestedBy: { select: { name: true; role: true } } } }>, actor: Actor): ScheduleChangeContract {
  return {
    id: row.id, scheduleId: row.scheduleId, requestId: row.requestId, kind: row.kind, status: row.status,
    reason: row.reason, date: row.date ? row.date.toISOString().slice(0, 10) : null, time: row.time,
    location: row.location, notes: row.notes, weekdays: row.weekdays, careType: row.careType,
    requestedByUserId: row.requestedByUserId, requestedByName: row.requestedBy.name,
    canDecide: row.status === "PENDING" && actor.role !== "ADMIN" && row.requestedBy.role !== actor.role,
    createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

const changeInclude = { requestedBy: { select: { name: true, role: true } } } as const;

async function visibleSchedule(tx: Prisma.TransactionClient | DaroriPrismaClient, actor: Actor, id: string) {
  const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(tx, actor.id) : [];
  const schedule = await tx.careSchedule.findFirst({
    where: { id, recipient: recipientScope(actor), requests: { some: visitScope(actor, pairs) } },
  });
  if (!schedule) throw new AppError(404, "NOT_FOUND", "Schedule not found.");
  return schedule;
}

function mutableOccurrence(visit: {
  status: string; requestedFor: Date; confirmedFor: Date | null;
  verification: { startedAt: Date | null } | null;
}) {
  if (!["REQUESTED", "PROPOSED", "CONFIRMED"].includes(visit.status)) return false;
  if (visit.verification?.startedAt) return false;
  return (visit.confirmedFor ?? visit.requestedFor).getTime() > Date.now();
}

export function registerProductRoutes(app: FastifyInstance, db: DaroriPrismaClient, auth: AuthRepository) {
  const store = createPhotoStore();

  // ------------------------------------------------------------------ signup
  app.post("/auth/signup", async (request, reply) => {
    const input = SignupRequestSchema.parse(request.body);
    if (Buffer.byteLength(input.password, "utf8") > 72) {
      throw new AppError(400, "VALIDATION_ERROR", "Password must be at most 72 bytes.", "PASSWORD_TOO_LONG");
    }
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await db.user.create({
        data: {
          email, passwordHash, name: input.name, phone: input.phone,
          role: input.kind === "HELPER" ? "HELPER" : "REQUESTER",
          ...(input.kind === "HELPER"
            ? {
                helperProfile: {
                  create: {
                    helperStatus: "APPLIED",
                    name: input.name, email, phone: input.phone,
                    hasVehicle: input.hasVehicle ?? false,
                    residenceRegion: input.residenceRegion ?? null,
                    serviceRegions: { create: input.serviceRegions!.map(region => ({ region })) },
                  },
                },
              }
            : {
                requesterProfile: {
                  create: { kind: input.kind, residenceRegion: input.residenceRegion ?? null },
                },
              }),
        },
        select: { id: true },
      });
      return reply.status(201).send({ id: user.id });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        throw new AppError(409, "CONFLICT", "Email is already registered.", "EMAIL_TAKEN");
      }
      throw error;
    }
  });

  app.register(async product => {
    product.addHook("preHandler", requireAuth(auth));

    const activeHelperGate = async (request: FastifyRequest) => {
      const { user } = request.auth!;
      if (user.role === "HELPER" && user.helperStatus !== "ACTIVE") {
        throw new AppError(403, "FORBIDDEN", "Manager is not active.", "HELPER_NOT_ACTIVE");
      }
    };

    // ---------------------------------------------------------------- profile
    product.get("/profile", async request => {
      const { user } = request.auth!;
      const row = await db.user.findUniqueOrThrow({
        where: { id: user.id },
        include: {
          requesterProfile: true,
          helperProfile: { include: { serviceRegions: true } },
        },
      });
      const helper = row.helperProfile;
      return {
        role: row.role, name: row.name, email: row.email, phone: row.phone ?? "",
        residenceRegion: row.role === "HELPER"
          ? helper?.residenceRegion ?? null
          : row.requesterProfile?.residenceRegion ?? null,
        contactHours: row.role === "HELPER"
          ? helper?.contactHours ?? null
          : row.requesterProfile?.contactHours ?? null,
        kind: row.requesterProfile?.kind ?? null,
        helper: helper
          ? {
              serviceRegions: helper.serviceRegions.map(r => r.region),
              availability: helper.availability, travelRange: helper.travelRange,
              hasVehicle: helper.hasVehicle, careTypes: helper.careTypes,
            }
          : null,
      };
    });

    product.post("/profile", async request => {
      const { user } = request.auth!;
      const input = UpdateProfileRequestSchema.parse(request.body);
      const helperKeys = ["serviceRegions", "availability", "travelRange", "hasVehicle", "careTypes", "changeReason"] as const;
      if (user.role !== "HELPER" && helperKeys.some(key => input[key] !== undefined)) {
        throw new AppError(400, "VALIDATION_ERROR", "These fields are only editable by managers.");
      }
      await db.$transaction(async tx => {
        if (input.name !== undefined || input.phone !== undefined) {
          await tx.user.update({
            where: { id: user.id },
            data: { ...(input.name !== undefined && { name: input.name }), ...(input.phone !== undefined && { phone: input.phone }) },
          });
        }
        if (user.role === "HELPER") {
          const profile = await tx.helperProfile.findUnique({ where: { userId: user.id } });
          if (!profile) throw new AppError(409, "CONFLICT", "Manager profile is missing.");
          await tx.helperProfile.update({
            where: { id: profile.id },
            data: {
              // keep the staff-facing mirror in sync with account edits
              ...(input.name !== undefined && { name: input.name }),
              ...(input.phone !== undefined && { phone: input.phone }),
              ...(input.residenceRegion !== undefined && { residenceRegion: input.residenceRegion }),
              ...(input.contactHours !== undefined && { contactHours: input.contactHours }),
              ...(input.availability !== undefined && { availability: input.availability }),
              ...(input.travelRange !== undefined && { travelRange: input.travelRange }),
              ...(input.hasVehicle !== undefined && { hasVehicle: input.hasVehicle }),
              ...(input.careTypes !== undefined && { careTypes: input.careTypes }),
            },
          });
          if (input.serviceRegions !== undefined) {
            await tx.helperServiceRegion.deleteMany({ where: { helperId: profile.id } });
            await tx.helperServiceRegion.createMany({
              data: input.serviceRegions.map(region => ({ helperId: profile.id, region })),
            });
          }
        } else if (user.role === "REQUESTER") {
          await tx.requesterProfile.upsert({
            where: { userId: user.id },
            create: {
              userId: user.id,
              residenceRegion: input.residenceRegion ?? null,
              contactHours: input.contactHours ?? null,
            },
            update: {
              ...(input.residenceRegion !== undefined && { residenceRegion: input.residenceRegion }),
              ...(input.contactHours !== undefined && { contactHours: input.contactHours }),
            },
          });
        }
      });
      return { ok: true };
    });

    // --------------------------------------------------------------- household
    const requesterOnly = { preHandler: requireRole("REQUESTER") };

    product.post("/household/invite", requesterOnly, async request => {
      const { recipientId } = HouseholdInviteRequestSchema.parse(request.body);
      const actor = request.auth!.user;
      const recipient = await db.recipient.findFirst({
        where: { id: recipientId, requesterUserId: actor.id, archivedAt: null },
        select: { id: true },
      });
      if (!recipient) throw new AppError(404, "NOT_FOUND", "Recipient not found.");
      const code = randomInt(1_000_000_000).toString().padStart(9, "0");
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      await db.householdInvite.deleteMany({ where: { recipientId, primaryUserId: actor.id } });
      await db.householdInvite.create({
        data: { recipientId, primaryUserId: actor.id, codeHash: hashCode(code), expiresAt },
      });
      return { code, expiresAt: expiresAt.toISOString() };
    });

    product.post("/household/join", requesterOnly, async (request, reply) => {
      const { code } = HouseholdJoinRequestSchema.parse(request.body);
      const actor = request.auth!.user;
      return db.$transaction(async tx => {
        const invite = await tx.householdInvite.findFirst({
          where: { codeHash: hashCode(code), expiresAt: { gt: new Date() } },
        });
        if (!invite) throw new AppError(409, "CONFLICT", "Invalid or expired invite.", "INVITE_INVALID");
        if (invite.primaryUserId === actor.id) {
          throw new AppError(409, "CONFLICT", "You are the primary contact.", "HOUSEHOLD_LINK_INVALID");
        }
        await lockRecipient(tx, invite.recipientId);
        // Everything authorization depends on is re-read under the household row lock.
        const recipient = await tx.recipient.findUnique({
          where: { id: invite.recipientId }, select: { requesterUserId: true, archivedAt: true },
        });
        if (!recipient || recipient.archivedAt || recipient.requesterUserId !== invite.primaryUserId) {
          throw new AppError(409, "CONFLICT", "Invalid or expired invite.", "INVITE_INVALID");
        }
        const existing = await tx.householdLink.findUnique({
          where: { recipientId_memberUserId: { recipientId: invite.recipientId, memberUserId: actor.id } },
        });
        // An approved member is never demoted back to pending by reusing an invite.
        if (existing?.status === "APPROVED") {
          throw new AppError(409, "CONFLICT", "Already a household member.", "HOUSEHOLD_LINK_INVALID");
        }
        const link = existing?.status === "PENDING"
          ? existing
          : await tx.householdLink.upsert({
              where: { recipientId_memberUserId: { recipientId: invite.recipientId, memberUserId: actor.id } },
              create: {
                recipientId: invite.recipientId, primaryUserId: invite.primaryUserId,
                memberUserId: actor.id, status: "PENDING",
              },
              update: { status: "PENDING", primaryUserId: invite.primaryUserId, decidedAt: null },
            });
        await tx.householdInvite.delete({ where: { id: invite.id } });
        return reply.status(201).send({
          id: link.id, recipientId: link.recipientId, primaryUserId: link.primaryUserId,
          memberUserId: link.memberUserId, memberName: actor.name, status: link.status,
          role: "MEMBER", createdAt: link.createdAt.toISOString(), decidedAt: link.decidedAt?.toISOString() ?? null,
        });
      });
    });

    product.get("/household", requesterOnly, async request => {
      const actor = request.auth!.user;
      const links = await db.householdLink.findMany({
        where: { OR: [{ primaryUserId: actor.id }, { memberUserId: actor.id }] },
        include: { member: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      });
      return {
        links: links.map(link => ({
          id: link.id, recipientId: link.recipientId, primaryUserId: link.primaryUserId,
          memberUserId: link.memberUserId, memberName: link.member.name, status: link.status,
          role: link.primaryUserId === actor.id ? "PRIMARY" : "MEMBER",
          createdAt: link.createdAt.toISOString(), decidedAt: link.decidedAt?.toISOString() ?? null,
        })),
      };
    });

    for (const action of ["approve", "reject", "revoke"] as const) {
      product.post(`/household/:id/${action}`, requesterOnly, async request => {
        const actor = request.auth!.user;
        const { id } = idParam.parse(request.params);
        empty.parse(request.body ?? {});
        return db.$transaction(async tx => {
          const probe = await tx.householdLink.findUnique({ where: { id }, select: { recipientId: true } });
          if (!probe) throw new AppError(404, "NOT_FOUND", "Household link not found.");
          await lockRecipient(tx, probe.recipientId);
          const link = await tx.householdLink.findUnique({
            where: { id }, include: { recipient: { select: { requesterUserId: true } } },
          });
          if (!link) throw new AppError(404, "NOT_FOUND", "Household link not found.");
          const isPrimary = link.primaryUserId === actor.id;
          const isSelfLeave = action === "revoke" && link.memberUserId === actor.id;
          if (!isPrimary && !isSelfLeave) {
            throw new AppError(403, "FORBIDDEN", "Only the primary contact can decide.", "HOUSEHOLD_LINK_INVALID");
          }
          if (link.recipient.requesterUserId !== link.primaryUserId) {
            throw new AppError(409, "CONFLICT", "Household link is no longer valid.", "HOUSEHOLD_LINK_INVALID");
          }
          if (!["PENDING", "APPROVED"].includes(link.status)) {
            throw new AppError(409, "CONFLICT", "Household link is already decided.", "HOUSEHOLD_LINK_INVALID");
          }
          if (action !== "revoke" && link.status !== "PENDING") {
            throw new AppError(409, "CONFLICT", "Household link is already decided.", "HOUSEHOLD_LINK_INVALID");
          }
          const status = action === "approve" ? "APPROVED" : action === "reject" ? "REJECTED" : "REVOKED";
          const updated = await tx.householdLink.update({
            where: { id }, data: { status, decidedAt: new Date() },
            include: { member: { select: { name: true } } },
          });
          return {
            id: updated.id, recipientId: updated.recipientId, primaryUserId: updated.primaryUserId,
            memberUserId: updated.memberUserId, memberName: updated.member.name, status: updated.status,
            role: updated.primaryUserId === actor.id ? "PRIMARY" : "MEMBER",
            createdAt: updated.createdAt.toISOString(), decidedAt: updated.decidedAt?.toISOString() ?? null,
          };
        });
      });
    }

    // --------------------------------------------------------------- schedules
    product.get("/schedules", async request => {
      const actor = request.auth!.user;
      const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(db, actor.id) : [];
      const rows = await db.careSchedule.findMany({
        where: { recipient: recipientScope(actor), requests: { some: visitScope(actor, pairs) } },
        orderBy: { createdAt: "desc" },
      });
      return { items: rows.map(scheduleShape) };
    });

    product.post("/schedules", { preHandler: requireRole("REQUESTER") }, async (request, reply) => {
      const actor = request.auth!.user;
      const input = CreateScheduleRequestSchema.parse(request.body);
      const spanDays = (parseKstDate(input.endDate) - parseKstDate(input.startDate)) / DAY;
      if (spanDays < 0 || spanDays > 90) {
        throw new AppError(400, "VALIDATION_ERROR", "Schedules span at most 90 days.", "SCHEDULE_SPAN_TOO_LONG");
      }
      const result = await db.$transaction(async tx => {
        await lockRecipient(tx, input.recipientId);
        const recipient = await tx.recipient.findFirst({
          where: {
            id: input.recipientId, archivedAt: null,
            OR: [
              { requesterUserId: actor.id },
              { householdLinks: { some: { memberUserId: actor.id, status: "APPROVED" } } },
            ],
          },
          select: {
            requesterUserId: true,
            assignments: { where: activeAssignment(), select: { helperId: true } },
          },
        });
        if (!recipient) throw new AppError(404, "NOT_FOUND", "Recipient not found.");
        const helperId = recipient.assignments[0]?.helperId ?? null;
        if (!helperId) {
          throw new AppError(409, "CONFLICT", "No assigned manager.", "NO_ACTIVE_HELPER_ASSIGNMENT");
        }
        const instants = scheduleOccurrences(input.startDate, input.endDate, [...new Set(input.weekdays)], input.time);
        if (!instants.length) {
          throw new AppError(400, "VALIDATION_ERROR", "Schedule has no future occurrences.");
        }
        const schedule = await tx.careSchedule.create({
          data: {
            recipientId: input.recipientId, careType: input.careType, weekdays: [...new Set(input.weekdays)],
            time: input.time, startDate: new Date(parseKstDate(input.startDate)), endDate: new Date(parseKstDate(input.endDate)),
            location: input.location ?? null, notes: input.notes ?? null, createdByUserId: actor.id,
          },
        });
        for (const requestedFor of instants) {
          await tx.helpRequest.create({
            data: {
              recipientId: input.recipientId, scheduleId: schedule.id, helperId,
              requesterUserId: recipient.requesterUserId, recordedByUserId: actor.id,
              careType: input.careType, requestedFor, exactTimeRequired: true,
              location: input.location ?? null, notes: input.notes ?? null,
            },
          });
        }
        return schedule;
      });
      return reply.status(201).send(scheduleShape(result));
    });

    product.get("/schedules/:id", async request => {
      const actor = request.auth!.user;
      const schedule = await visibleSchedule(db, actor, idParam.parse(request.params).id);
      // Occurrences are visits: exactly the ones visible to this actor, nothing more.
      const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(db, actor.id) : [];
      const occurrences = await db.helpRequest.findMany({
        where: { scheduleId: schedule.id, ...visitScope(actor, pairs) },
        orderBy: { requestedFor: "asc" },
        select: {
          id: true, status: true, requestedFor: true, confirmedFor: true, location: true, notes: true,
          verification: { select: { startedAt: true } },
        },
      });
      return {
        ...scheduleShape(schedule),
        occurrences: occurrences.map(row => ({
          id: row.id, status: row.status, requestedFor: row.requestedFor.toISOString(),
          confirmedFor: row.confirmedFor?.toISOString() ?? null, location: row.location, notes: row.notes,
          canChange: mutableOccurrence(row),
        })),
      };
    });

    product.post("/schedules/:id/changes", async (request, reply) => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const input = CreateScheduleChangeRequestSchema.parse(request.body);
      const change = await db.$transaction(async tx => {
        const probe = await visibleSchedule(tx, actor, id);
        await lockRecipient(tx, probe.recipientId);
        const schedule = await visibleSchedule(tx, actor, id);
        const kind = input.requestId ? "OCCURRENCE" : "SERIES";
        if (kind === "OCCURRENCE") {
          const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(tx, actor.id) : [];
          const visit = await tx.helpRequest.findFirst({
            where: { id: input.requestId!, scheduleId: id, ...visitScope(actor, pairs) },
            include: { verification: { select: { startedAt: true } } },
          });
          if (!visit) throw new AppError(404, "NOT_FOUND", "Occurrence not found.");
          if (!mutableOccurrence(visit)) {
            throw new AppError(409, "CONFLICT", "Occurrence can no longer change.", "SCHEDULE_CHANGE_NOT_EDITABLE");
          }
          if (!input.date && !input.time && input.location === undefined && input.notes === undefined) {
            throw new AppError(400, "VALIDATION_ERROR", "Nothing to change.");
          }
        } else if (!input.weekdays && !input.time && !input.careType && input.location === undefined && input.notes === undefined) {
          throw new AppError(400, "VALIDATION_ERROR", "Nothing to change.");
        }
        // One open question per target at a time: a second pending change is a duplicate.
        const duplicate = await tx.scheduleChange.findFirst({
          where: { scheduleId: id, kind, requestId: input.requestId ?? null, status: "PENDING" },
          select: { id: true },
        });
        if (duplicate) {
          throw new AppError(409, "CONFLICT", "A change is already pending.", "SCHEDULE_CHANGE_NOT_EDITABLE");
        }
        return tx.scheduleChange.create({
          data: {
            scheduleId: id, requestId: input.requestId ?? null, kind, reason: input.reason,
            requestedByUserId: actor.id,
            date: input.date ? new Date(parseKstDate(input.date)) : null,
            time: input.time ?? null, location: input.location ?? null, notes: input.notes ?? null,
            weekdays: input.weekdays ?? [], careType: input.careType ?? null,
          },
          include: changeInclude,
        });
      });
      return reply.status(201).send(changeShape(change, actor));
    });

    product.get("/changes", async request => {
      const actor = request.auth!.user;
      const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(db, actor.id) : [];
      const rows = await db.scheduleChange.findMany({
        where: { schedule: { recipient: recipientScope(actor), requests: { some: visitScope(actor, pairs) } } },
        include: changeInclude,
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return { items: rows.map(row => changeShape(row, actor)) };
    });

    // A change dies with its author: if the initiator lost access (revoked household
    // member, former primary, unassigned manager) the other party cannot apply it.
    async function initiatorStillAuthorized(
      tx: Prisma.TransactionClient,
      change: { requestedByUserId: string; schedule: { recipientId: string } },
    ) {
      const initiator = await tx.user.findUnique({
        where: { id: change.requestedByUserId },
        select: { role: true, status: true, helperProfile: { select: { id: true, helperStatus: true } } },
      });
      if (!initiator || initiator.status !== "ACTIVE") return false;
      const recipientId = change.schedule.recipientId;
      if (initiator.role === "HELPER") {
        if (!initiator.helperProfile || initiator.helperProfile.helperStatus !== "ACTIVE") return false;
        const assignment = await tx.careAssignment.findFirst({
          where: { recipientId, helperId: initiator.helperProfile.id, ...activeAssignment() },
          select: { id: true },
        });
        return Boolean(assignment);
      }
      if (initiator.role !== "REQUESTER") return false;
      const recipient = await tx.recipient.findUnique({
        where: { id: recipientId }, select: { requesterUserId: true },
      });
      if (recipient?.requesterUserId === change.requestedByUserId) return true;
      if (!recipient?.requesterUserId) return false;
      const link = await tx.householdLink.findFirst({
        where: {
          recipientId, memberUserId: change.requestedByUserId,
          primaryUserId: recipient.requesterUserId, status: "APPROVED",
        },
        select: { id: true },
      });
      return Boolean(link);
    }

    for (const decision of ["approve", "reject"] as const) {
      product.post(`/changes/:id/${decision}`, async request => {
        const actor = request.auth!.user;
        const { id } = idParam.parse(request.params);
        empty.parse(request.body ?? {});
        const updated = await db.$transaction(async tx => {
          const probe = await tx.scheduleChange.findUnique({
            where: { id }, include: { schedule: { select: { recipientId: true } } },
          });
          if (!probe) throw new AppError(404, "NOT_FOUND", "Schedule change not found.");
          await visibleSchedule(tx, actor, probe.scheduleId);
          await lockRecipient(tx, probe.schedule.recipientId);
          // Status and everything authorization depends on is re-read under the lock.
          const change = await tx.scheduleChange.findUnique({
            where: { id },
            include: { ...changeInclude, schedule: true },
          });
          if (!change) throw new AppError(404, "NOT_FOUND", "Schedule change not found.");
          if (change.status !== "PENDING") {
            throw new AppError(409, "CONFLICT", "Schedule change is already decided.", "SCHEDULE_CHANGE_NOT_EDITABLE");
          }
          if (change.requestedByUserId === actor.id || change.requestedBy.role === actor.role) {
            throw new AppError(403, "FORBIDDEN", "The other party decides.", "SCHEDULE_CHANGE_NOT_EDITABLE");
          }
          if (!(await initiatorStillAuthorized(tx, change))) {
            throw new AppError(409, "CONFLICT", "The initiator no longer has access.", "SCHEDULE_CHANGE_NOT_EDITABLE");
          }
          if (decision === "reject") {
            return tx.scheduleChange.update({
              where: { id }, data: { status: "REJECTED", decidedByUserId: actor.id, decidedAt: new Date() },
              include: changeInclude,
            });
          }
          if (change.kind === "OCCURRENCE") {
            const visit = await tx.helpRequest.findUnique({
              where: { id: change.requestId! },
              include: { verification: { select: { startedAt: true } } },
            });
            if (!visit || !mutableOccurrence(visit)) {
              throw new AppError(409, "CONFLICT", "Occurrence can no longer change.", "SCHEDULE_CHANGE_NOT_EDITABLE");
            }
            const base = visit.confirmedFor ?? visit.requestedFor;
            const date = change.date ? change.date.toISOString().slice(0, 10) : kstDateString(base);
            const time = change.time ?? kstTimeString(base);
            const requestedFor = kstInstant(date, time);
            if (requestedFor.getTime() <= Date.now()) {
              throw new AppError(400, "VALIDATION_ERROR", "Choose a future time.");
            }
            await tx.helpRequest.update({
              where: { id: visit.id },
              data: {
                requestedFor,
                confirmedFor: visit.status === "CONFIRMED" ? requestedFor : visit.confirmedFor,
                proposedFor: visit.status === "PROPOSED" ? requestedFor : visit.proposedFor,
                ...(change.location !== null && { location: change.location }),
                ...(change.notes !== null && { notes: change.notes }),
              },
            });
          } else {
            const schedule = change.schedule;
            const oldWeekdays = schedule.weekdays;
            const oldTime = schedule.time;
            const weekdays = change.weekdays.length ? change.weekdays : oldWeekdays;
            const time = change.time ?? oldTime;
            const careType = change.careType ?? schedule.careType;
            const location = change.location ?? schedule.location;
            const notes = change.notes ?? schedule.notes;
            await tx.careSchedule.update({
              where: { id: schedule.id },
              data: { weekdays, time, careType, location, notes },
            });
            const endDate = schedule.endDate.toISOString().slice(0, 10);
            const wanted = new Map(
              scheduleOccurrences(schedule.startDate.toISOString().slice(0, 10), endDate, weekdays, time)
                .map(instant => [instant.getTime(), instant]),
            );
            const occurrences = await tx.helpRequest.findMany({
              where: { scheduleId: schedule.id },
              include: { verification: { select: { startedAt: true } } },
            });
            // Days holding a visit the realignment must not touch (started, past, terminal,
            // cancelled, or individually moved exceptions) never gain a second occurrence.
            const occupiedDays = new Set<string>();
            const realigning = [];
            for (const visit of occurrences) {
              const kstWeekday = new Date(visit.requestedFor.getTime() + KST).getUTCDay();
              const followsTemplate = oldWeekdays.includes(kstWeekday) && kstTimeString(visit.requestedFor) === oldTime;
              if (!mutableOccurrence(visit) || !followsTemplate) {
                occupiedDays.add(kstDateString(visit.requestedFor));
              } else {
                realigning.push(visit);
              }
            }
            for (const visit of realigning) {
              const key = visit.requestedFor.getTime();
              if (wanted.has(key)) {
                wanted.delete(key);
                occupiedDays.add(kstDateString(visit.requestedFor));
                await tx.helpRequest.update({
                  where: { id: visit.id },
                  data: {
                    careType, location, notes, requestedFor: new Date(key),
                    confirmedFor: visit.status === "CONFIRMED" ? new Date(key) : visit.confirmedFor,
                  },
                });
              } else {
                await tx.helpRequest.update({
                  where: { id: visit.id },
                  data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: actor.id },
                });
              }
            }
            const recipient = await tx.recipient.findUniqueOrThrow({
              where: { id: schedule.recipientId },
              select: {
                requesterUserId: true,
                assignments: { where: activeAssignment(), select: { helperId: true } },
              },
            });
            const helperId = recipient.assignments[0]?.helperId ?? null;
            if (!helperId && wanted.size) {
              throw new AppError(409, "CONFLICT", "No assigned manager.", "NO_ACTIVE_HELPER_ASSIGNMENT");
            }
            for (const instant of wanted.values()) {
              if (occupiedDays.has(kstDateString(instant))) continue;
              occupiedDays.add(kstDateString(instant));
              await tx.helpRequest.create({
                data: {
                  recipientId: schedule.recipientId, scheduleId: schedule.id, helperId,
                  requesterUserId: recipient.requesterUserId,
                  recordedByUserId: schedule.createdByUserId ?? actor.id,
                  careType, requestedFor: instant, exactTimeRequired: true, location, notes,
                },
              });
            }
          }
          return tx.scheduleChange.update({
            where: { id }, data: { status: "APPROVED", decidedByUserId: actor.id, decidedAt: new Date() },
            include: changeInclude,
          });
        });
        return changeShape(updated, actor);
      });
    }

    // -------------------------------------------------------------------- GPS
    const helperOnly = { preHandler: [requireRole("HELPER"), activeHelperGate] };

    async function helperProfileId(userId: string) {
      const profile = await db.helperProfile.findUnique({ where: { userId }, select: { id: true } });
      if (!profile) throw new AppError(403, "FORBIDDEN", "Manager profile is missing.");
      return profile.id;
    }

    for (const step of ["start", "finish"] as const) {
      product.post(`/requests/:id/${step}`, helperOnly, async request => {
        const actor = request.auth!.user;
        const { id } = idParam.parse(request.params);
        const input = z.object({
          lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
          accuracy: z.number().positive().max(100000),
        }).strict().parse(request.body);
        // Resolved outside the transaction: a second pool connection inside one can deadlock.
        const profileId = await helperProfileId(actor.id);
        return db.$transaction(async tx => {
          const row = await lockedVisit(tx, actor, id);
          const assigned = row.helperId === profileId && row.recipient.assignments.some(a => a.helperId === row.helperId);
          if (!assigned) throw new AppError(403, "FORBIDDEN", "Only the assigned manager can verify.");
          if (row.status !== "CONFIRMED" && row.status !== "COMPLETED") {
            throw new AppError(409, "CONFLICT", "Visit is not confirmed.", "INVALID_REQUEST_TRANSITION");
          }
          const verification = await tx.activityVerification.findUnique({ where: { requestId: id } });
          if (step === "start") {
            if (row.status !== "CONFIRMED") {
              throw new AppError(409, "CONFLICT", "Visit already completed.", "VISIT_ALREADY_COMPLETED");
            }
            if (verification?.startedAt) {
              throw new AppError(409, "CONFLICT", "Visit already started.", "VISIT_ALREADY_STARTED");
            }
            const started = await tx.activityVerification.upsert({
              where: { requestId: id },
              create: {
                requestId: id, startedAt: new Date(),
                startLat: input.lat, startLng: input.lng, startAccuracy: input.accuracy,
              },
              update: { startedAt: new Date(), startLat: input.lat, startLng: input.lng, startAccuracy: input.accuracy },
            });
            return { verification: verificationShape(started) };
          }
          if (row.status === "COMPLETED") {
            throw new AppError(409, "CONFLICT", "Visit already completed.", "VISIT_ALREADY_COMPLETED");
          }
          if (!verification?.startedAt) {
            throw new AppError(409, "CONFLICT", "Start the visit first.", "VISIT_NOT_STARTED");
          }
          const now = new Date();
          await tx.activityVerification.update({
            where: { requestId: id },
            data: { endedAt: now, endLat: input.lat, endLng: input.lng, endAccuracy: input.accuracy },
          });
          await tx.helpRequest.update({ where: { id }, data: { status: "COMPLETED", completedAt: now } });
          const finished = await tx.activityVerification.findUniqueOrThrow({ where: { requestId: id } });
          return { verification: verificationShape(finished) };
        });
      });
    }

    product.get("/requests/:id/verification", helperOnly, async request => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const row = await lockedVisit(db, actor, id);
      const profileId = await helperProfileId(actor.id);
      if (row.helperId !== profileId) throw new AppError(403, "FORBIDDEN", "Only the assigned manager can verify.");
      const v = await db.activityVerification.findUnique({ where: { requestId: id } });
      return { verification: v ? verificationShape(v) : null };
    });

    // ----------------------------------------------------------------- report
    product.get("/requests/:id/report", { preHandler: requireRole("REQUESTER") }, async request => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const pairs = await memberLinkPairs(db, actor.id);
      const row = await db.helpRequest.findFirst({
        where: { id, ...visitScope(actor, pairs) },
        select: { id: true },
      });
      if (!row) throw new AppError(404, "NOT_FOUND", "Visit not found.");
      const log = await db.activityLog.findUnique({
        where: { requestId: id },
        include: { photos: { select: { id: true } } },
      });
      // Only explicit new submissions are family-visible; legacy private reports never are.
      if (!log || !log.familyShared || log.status === "DRAFT" || log.status === "REJECTED") return { report: null };
      return {
        report: {
          status: log.status, startTime: log.startTime.toISOString(), endTime: log.endTime.toISOString(),
          activityType: log.activityType, content: log.content, locationText: log.locationText,
          photoIds: log.photos.map(photo => photo.id),
        },
      };
    });

    product.get("/requests/:id/photos/:photoId", async (request, reply) => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const { photoId } = z.object({ photoId: z.string().uuid() }).parse(request.params);
      const photo = await db.activityPhoto.findUnique({
        where: { id: photoId },
        include: { activityLog: { include: { request: { select: { id: true, recipientId: true, helperId: true, requesterUserId: true } } } } },
      });
      if (!photo || photo.activityLog.requestId !== id) throw new AppError(404, "NOT_FOUND", "Photo not found.");
      const log = photo.activityLog;
      if (actor.role === "ADMIN") {
        // staff review access
      } else if (actor.role === "HELPER") {
        if (actor.helperStatus !== "ACTIVE") throw new AppError(404, "NOT_FOUND", "Photo not found.");
        const visible = await db.helpRequest.findFirst({
          where: { id, ...visitScope(actor) }, select: { id: true },
        });
        if (!visible) throw new AppError(404, "NOT_FOUND", "Photo not found.");
      } else {
        if (!log.familyShared || !["PENDING_REVIEW", "APPROVED"].includes(log.status)) {
          throw new AppError(404, "NOT_FOUND", "Photo not found.");
        }
        const pairs = await memberLinkPairs(db, actor.id);
        const visible = await db.helpRequest.findFirst({
          where: { id, ...visitScope(actor, pairs) }, select: { id: true },
        });
        if (!visible) throw new AppError(404, "NOT_FOUND", "Photo not found.");
      }
      const buffer = await store.read(photo.storageKey);
      return reply
        .header("Cache-Control", "no-store")
        .header("Content-Type", photo.contentType)
        .send(buffer);
    });

    // --------------------------------------------------------------- payments
    product.get("/payments", helperOnly, async request => {
      const actor = request.auth!.user;
      const profileId = await helperProfileId(actor.id);
      const [settlements, withdrawals] = await Promise.all([
        db.monthlySettlement.findMany({ where: { helperId: profileId }, orderBy: [{ year: "desc" }, { month: "desc" }] }),
        db.withdrawal.findMany({ where: { helperId: profileId }, orderBy: { requestedAt: "desc" } }),
      ]);
      const approved = settlements.filter(s => s.status === "APPROVED").reduce((sum, s) => sum + s.amount, 0);
      const spent = withdrawals
        .filter(w => ["REQUESTED", "PAID"].includes(w.status))
        .reduce((sum, w) => sum + w.amount, 0);
      return {
        balance: approved - spent,
        settlements: settlements.map(s => ({
          id: s.id, year: s.year, month: s.month, amount: s.amount, activityCount: s.activityCount, status: s.status,
        })),
        withdrawals: withdrawals.map(w => ({
          id: w.id, amount: w.amount, status: w.status, requestedAt: w.requestedAt.toISOString(),
          paidAt: w.paidAt?.toISOString() ?? null, rejectedAt: w.rejectedAt?.toISOString() ?? null,
        })),
      };
    });

    product.post("/payments/withdrawals", helperOnly, async (request, reply) => {
      const actor = request.auth!.user;
      const { amount } = CreateWithdrawalRequestSchema.parse(request.body);
      const key = z.string().uuid().optional().parse(request.headers["idempotency-key"]);
      if (!key) {
        throw new AppError(400, "VALIDATION_ERROR", "Idempotency-Key header is required.", "IDEMPOTENCY_KEY_REQUIRED");
      }
      const profileId = await helperProfileId(actor.id);
      const withdrawal = await db.$transaction(async tx => {
        // Withdrawals draw on the same balance as settlement reversals.
        await tx.$queryRaw`SELECT "id" FROM "HelperProfile" WHERE "id" = ${profileId} FOR UPDATE`;
        const existing = await tx.withdrawal.findUnique({
          where: { helperId_idempotencyKey: { helperId: profileId, idempotencyKey: key } },
        });
        if (existing) {
          if (existing.amount !== amount) {
            throw new AppError(409, "CONFLICT", "Retry does not match original request.", "INTAKE_KEY_REUSED");
          }
          return { row: existing, created: false };
        }
        const approved = await tx.monthlySettlement.aggregate({
          _sum: { amount: true }, where: { helperId: profileId, status: "APPROVED" },
        });
        const spent = await tx.withdrawal.aggregate({
          _sum: { amount: true }, where: { helperId: profileId, status: { in: ["REQUESTED", "PAID"] } },
        });
        const balance = (approved._sum.amount ?? 0) - (spent._sum.amount ?? 0);
        if (amount > balance) {
          throw new AppError(409, "CONFLICT", "Amount exceeds available balance.", "WITHDRAWAL_EXCEEDS_BALANCE");
        }
        const row = await tx.withdrawal.create({ data: { helperId: profileId, amount, idempotencyKey: key } });
        return { row, created: true };
      });
      const body = {
        id: withdrawal.row.id, amount: withdrawal.row.amount, status: withdrawal.row.status,
        requestedAt: withdrawal.row.requestedAt.toISOString(),
      };
      return reply.status(withdrawal.created ? 201 : 200).send(body);
    });

    // ------------------------------------------------------------ admin reads
    product.get("/admin/schedule-changes", { preHandler: requireRole("ADMIN") }, async request => {
      const actor = request.auth!.user;
      const rows = await db.scheduleChange.findMany({
        include: changeInclude,
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return { items: rows.map(row => changeShape(row, actor)) };
    });
  });
}
