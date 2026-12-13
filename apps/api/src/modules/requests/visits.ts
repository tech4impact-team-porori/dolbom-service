import type {
  CreateVisit, CursorPaginationQuery, RequestStatus, UserRole, VisitAction, VisitDetail, VisitSummary,
} from "@darori/contracts";
import type { Prisma } from "@prisma/client";

import { AppError } from "../../lib/errors.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";

export type Actor = { id: string; role: UserRole };
type Tx = Prisma.TransactionClient;

export function activeAssignment() {
  return {
    status: "ACTIVE", activeTo: null, activeFrom: { lte: new Date() },
    helper: { helperStatus: "ACTIVE" },
  } satisfies Prisma.CareAssignmentWhereInput;
}

export function recipientScope(actor: Actor): Prisma.RecipientWhereInput {
  return {
    archivedAt: null,
    ...(actor.role === "REQUESTER"
      ? { requesterUserId: actor.id }
      : { assignments: { some: { ...activeAssignment(), helper: { userId: actor.id, helperStatus: "ACTIVE" } } } }),
  };
}

export function visitScope(actor: Actor): Prisma.HelpRequestWhereInput {
  return {
    recipient: recipientScope(actor),
    ...(actor.role === "REQUESTER"
      ? { requesterUserId: actor.id }
      : { helperProfile: { userId: actor.id, helperStatus: "ACTIVE" } }),
  };
}

export const recipientFields = { id: true, name: true, type: true, region: true } as const;
export const recorder = { select: { role: true } } as const;

// Linking a household changes who can see the visit, not how it was booked.
export function bookedBy({ recordedBy }: { recordedBy: { role: UserRole } | null }) {
  return recordedBy?.role === "REQUESTER" || recordedBy?.role === "ADMIN" ? recordedBy.role : null;
}

export function visitRelations() {
  return {
    recordedBy: recorder,
    activityLog: { select: {
      status: true, activityType: true, startTime: true, endTime: true, updatedAt: true, isManual: true,
    } },
    recipient: {
      select: {
        ...recipientFields, requesterUserId: true,
        assignments: { where: activeAssignment(), select: { helperId: true } },
      },
    },
    helperProfile: { select: {
      id: true, helperStatus: true, name: true, user: { select: { name: true, status: true } },
    } },
  } satisfies Prisma.HelpRequestInclude;
}

export type Visit = Prisma.HelpRequestGetPayload<{ include: ReturnType<typeof visitRelations> }>;

function stillAssigned(row: Visit) {
  return row.helperId !== null && row.recipient.assignments.some(a => a.helperId === row.helperId);
}

export function actions(row: Visit, role: UserRole): VisitAction[] {
  const result: VisitAction[] = [];
  if (role === "ADMIN" && bookedBy(row) !== "ADMIN") return result;
  if (row.status === "CANCELLED") return result;
  if (row.status === "COMPLETED") {
    if (role !== "HELPER" || !stillAssigned(row)) return result;
    const log = row.activityLog;
    const editable = !log || (log.isManual && (log.status === "DRAFT" || log.status === "REJECTED"));
    return [editable ? "WRITE_LOG" : "VIEW_LOG"];
  }
  if (role !== "HELPER" && (row.status === "REQUESTED" || row.status === "PROPOSED")) {
    result.push("CANCEL");
  }
  if (!stillAssigned(row)) return result;
  if (role === "HELPER") {
    if (row.status === "REQUESTED") {
      result.push("ACCEPT");
      if (!row.exactTimeRequired) result.push("PROPOSE_TIME");
    }
    if (row.status === "CONFIRMED") result.push("COMPLETE");
  } else if (row.status === "PROPOSED" && row.proposedFor) {
    result.push("CONFIRM_TIME");
  }
  if (role !== "ADMIN" && row.requesterUserId && row.requesterUserId === row.recipient.requesterUserId &&
      row.helperProfile?.user?.status === "ACTIVE") {
    result.push("SEND_MESSAGE");
  }
  return result;
}

export function summary(row: Visit, role: UserRole): VisitSummary {
  const { id, name, type, region } = row.recipient;
  const helper = row.helperProfile;
  const creator = bookedBy(row);
  return {
    id: row.id,
    source: creator === "ADMIN" ? "PHONE" : creator === "REQUESTER" ? "APP" : "LEGACY",
    careType: row.careType,
    status: row.status,
    exactTimeRequired: row.exactTimeRequired,
    requestedFor: row.requestedFor.toISOString(),
    proposedFor: row.proposedFor?.toISOString() ?? null,
    confirmedFor: row.confirmedFor?.toISOString() ?? null,
    recipient: { id, name, type, region },
    helper: helper ? {
      id: helper.id, name: helper.name ?? helper.user?.name ?? "알 수 없음", status: helper.helperStatus,
    } : null,
    availableActions: actions(row, role),
    ...(role === "HELPER" && row.status === "COMPLETED" && { logStatus: row.activityLog?.status ?? null }),
  };
}

export function detail(row: Visit, role: UserRole): VisitDetail {
  const log = row.activityLog;
  return {
    ...summary(row, role),
    approvedActivity: role === "REQUESTER" && row.status === "COMPLETED" && log?.status === "APPROVED"
      ? { startTime: log.startTime.toISOString(), endTime: log.endTime.toISOString(), activityType: log.activityType }
      : null,
    notes: row.notes,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    completedAt: role === "HELPER" ? row.completedAt?.toISOString() ?? null : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function page<T extends { id: string }>(rows: T[], limit = 20) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return { items, pageInfo: { hasMore, nextCursor: hasMore ? items[limit - 1]!.id : null } };
}

export function pagination({ cursor, limit = 20 }: CursorPaginationQuery) {
  return { take: limit + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }) };
}

export async function listVisits(db: Tx, actor: Actor, query: CursorPaginationQuery & { status?: RequestStatus }) {
  const rows = await db.helpRequest.findMany({
    where: { ...visitScope(actor), status: query.status },
    include: visitRelations(),
    orderBy: [{ requestedFor: "desc" }, { id: "desc" }],
    ...pagination(query),
  });
  return page(rows.map(r => summary(r, actor.role)), query.limit);
}

export async function getVisit(db: Tx, actor: Actor, id: string) {
  const row = await db.helpRequest.findFirst({
    where: { id, ...visitScope(actor) }, include: visitRelations(),
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Visit not found.");
  return row;
}

// Intake, reassignment, contact changes and actions take the same household
// row lock before resolving relationships. A concurrent write must recheck them.
export async function lockRecipient(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Recipient" WHERE "id" = ${id} FOR UPDATE`;
}

export async function requireFinishedWork(
  tx: Tx, scope: { recipientId: string; helperId?: { not: string } } | { helperId: string },
) {
  const pending = await tx.helpRequest.findFirst({
    where: {
      ...scope,
      OR: [
        { status: { in: ["REQUESTED", "PROPOSED", "CONFIRMED"] } },
        { status: "COMPLETED", activityLog: { isNot: { status: "APPROVED" } } },
      ],
    },
    select: { id: true },
  });
  if (pending) throw new AppError(409, "CONFLICT", "Resolve outstanding visits and reports first.", "ACTIVE_HELPER_WORK_EXISTS");
}

export async function lockedVisit(tx: Tx, actor: Actor, id: string) {
  await tx.$queryRaw`SELECT r."id" FROM "Recipient" r JOIN "HelpRequest" v
    ON r."id" = v."recipientId" WHERE v."id" = ${id} FOR UPDATE OF r`;
  if (actor.role !== "ADMIN") return getVisit(tx, actor, id);
  const row = await tx.helpRequest.findFirst({
    where: { id, recipient: { archivedAt: null } }, include: visitRelations(),
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Visit not found.");
  return row;
}

export function requireMatchingIntake(
  prior: Pick<Visit, "recipientId" | "careType" | "exactTimeRequired" | "notes"> & { requestedFor: string | Date },
  recipientId: string,
  input: CreateVisit,
) {
  if (prior.recipientId !== recipientId || prior.careType !== input.careType ||
      new Date(prior.requestedFor).getTime() !== Date.parse(input.requestedFor) ||
      prior.exactTimeRequired !== input.exactTimeRequired || prior.notes !== (input.notes || null)) {
    throw new AppError(409, "CONFLICT", "Retry does not match original request.", "INTAKE_KEY_REUSED");
  }
}

export async function createVisit(db: DaroriPrismaClient, actor: Actor, input: CreateVisit, intakeKey?: string) {
  return db.$transaction(async tx => {
    let recipientId = input.recipientId;
    if (!recipientId) {
      const owned = await tx.recipient.findMany({
        where: { requesterUserId: actor.id, archivedAt: null }, select: { id: true }, take: 2,
      });
      if (!owned.length) throw new AppError(409, "CONFLICT", "No linked recipient.", "NO_MANAGED_RECIPIENT");
      if (owned.length > 1) throw new AppError(409, "CONFLICT", "Choose a recipient.", "RECIPIENT_REQUIRED");
      recipientId = owned[0]!.id;
    }
    await lockRecipient(tx, recipientId);
    const recipient = await tx.recipient.findFirst({
      where: { id: recipientId, ...(actor.role !== "ADMIN" && { requesterUserId: actor.id }) },
      select: {
        requesterUserId: true, archivedAt: true,
        assignments: { where: activeAssignment(), select: { helperId: true } },
      },
    });
    if (!recipient) throw new AppError(404, "NOT_FOUND", "Recipient not found.");
    if (recipient.archivedAt) throw new AppError(409, "CONFLICT", "Archived recipient.", "RECIPIENT_ARCHIVED");
    const requestedFor = new Date(input.requestedFor);
    const notes = input.notes || null;
    if (intakeKey) {
      // The recorder's retry key spans recipients, so their separate row locks are not enough.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${actor.id}), hashtext(${intakeKey}))`;
      const prior = await tx.helpRequest.findUnique({
        where: { recordedByUserId_intakeKey: { recordedByUserId: actor.id, intakeKey } },
        include: visitRelations(),
      });
      if (prior) {
        requireMatchingIntake(prior, recipientId, input);
        return prior;
      }
    }
    const helperId = recipient.assignments[0]?.helperId ?? null;
    if (actor.role === "REQUESTER") {
      if (requestedFor.getTime() <= Date.now()) throw new AppError(400, "VALIDATION_ERROR", "Choose a future time.");
      if (!helperId) throw new AppError(409, "CONFLICT", "No assigned manager.", "NO_ACTIVE_HELPER_ASSIGNMENT");
    }
    return tx.helpRequest.create({
      data: {
        recordedByUserId: actor.id, requesterUserId: recipient.requesterUserId,
        recipientId, helperId, intakeKey, requestedFor, notes,
        careType: input.careType, exactTimeRequired: input.exactTimeRequired,
      },
      include: visitRelations(),
    });
  });
}

export async function changeVisit(
  db: DaroriPrismaClient, actor: Actor, id: string, action: Exclude<VisitAction, "SEND_MESSAGE" | "WRITE_LOG" | "VIEW_LOG">,
  proposedFor?: string,
) {
  return db.$transaction(async tx => {
    const row = await lockedVisit(tx, actor, id);
    if (action === "PROPOSE_TIME" && row.exactTimeRequired) {
      throw new AppError(409, "CONFLICT", "Time is fixed.", "EXACT_TIME_CHANGE_FORBIDDEN");
    }
    if (!actions(row, actor.role).includes(action) ||
        (actor.role === "ADMIN" && action === "CONFIRM_TIME" && row.proposedFor?.getTime() !== Date.parse(proposedFor!))) {
      throw new AppError(409, "CONFLICT", "Visit changed.", "INVALID_REQUEST_TRANSITION");
    }
    const data: Prisma.HelpRequestUncheckedUpdateInput = { status: "CONFIRMED" };
    switch (action) {
      case "ACCEPT":
      case "CONFIRM_TIME":
        data.confirmedFor = action === "ACCEPT" ? row.requestedFor : row.proposedFor;
        data.confirmedByUserId = actor.id;
        break;
      case "PROPOSE_TIME":
        if (!proposedFor || Date.parse(proposedFor) <= Date.now()) {
          throw new AppError(400, "VALIDATION_ERROR", "Choose a future time.");
        }
        data.status = "PROPOSED";
        data.proposedFor = new Date(proposedFor);
        break;
      case "CANCEL":
        data.status = "CANCELLED";
        data.cancelledAt = new Date();
        data.cancelledByUserId = actor.id;
        break;
      case "COMPLETE":
        data.status = "COMPLETED";
        data.completedAt = new Date();
        data.verification = { create: { endedAt: data.completedAt, manuallyCompleted: true } };
        break;
    }
    return tx.helpRequest.update({ where: { id }, data, include: visitRelations() });
  });
}
