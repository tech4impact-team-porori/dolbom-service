import type { HelperActivityLog, ManualActivity } from "@darori/contracts";
import type { Prisma } from "@prisma/client";

import { AppError } from "../../lib/errors.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import { actions, lockedVisit, summary, visitRelations, visitScope, type Actor } from "./visits.js";

const logFields = {
  ...visitRelations().activityLog.select,
  id: true, locationText: true, participantCount: true, content: true, notes: true, reviewNote: true,
} as const;

type Log = Prisma.ActivityLogGetPayload<{ select: typeof logFields }>;

function helperLog(log: Log): HelperActivityLog {
  return {
    id: log.id, status: log.status, activityType: log.activityType,
    startTime: log.startTime.toISOString(), endTime: log.endTime.toISOString(),
    locationText: log.locationText, participantCount: log.participantCount,
    content: log.content, notes: log.notes, reviewNote: log.reviewNote, updatedAt: log.updatedAt.toISOString(),
  };
}

export async function activityWorkspace(db: DaroriPrismaClient, actor: Actor, id: string) {
  const row = await db.helpRequest.findFirst({
    where: { id, ...visitScope(actor) },
    include: { ...visitRelations(), activityLog: { select: logFields } },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Visit not found.");
  if (row.status !== "COMPLETED") {
    throw new AppError(409, "CONFLICT", "Finish the visit first.", "ACTIVITY_LOG_NOT_EDITABLE");
  }
  return { visit: summary(row, actor.role), log: row.activityLog && helperLog(row.activityLog) };
}

export async function recordActivity(
  db: DaroriPrismaClient, actor: Actor, id: string, input: ManualActivity, draft: boolean,
) {
  return db.$transaction(async tx => {
    const row = await lockedVisit(tx, actor, id);
    if (!row.helperId || !actions(row, actor.role).includes("WRITE_LOG")) {
      throw new AppError(409, "CONFLICT", "Report is not editable.", "ACTIVITY_LOG_NOT_EDITABLE");
    }
    if (row.activityLog?.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new AppError(409, "CONFLICT", "Reload the current report.", "ACTIVITY_LOG_CHANGED");
    }
    const startTime = new Date(input.startTime);
    const endTime = new Date(input.endTime);
    if (endTime.getTime() > Date.now()) {
      throw new AppError(400, "VALIDATION_ERROR", "Actual times cannot be in the future.");
    }
    // Existing settlement queries use UTC midnight as a date key, not an instant.
    const activityDate = new Date(startTime.getTime() + 9 * 3_600_000);
    activityDate.setUTCHours(0, 0, 0, 0);
    const fields = {
      activityDate, startTime, endTime, activityType: input.activityType, participantCount: input.participantCount,
      locationText: input.locationText || null, content: input.content, notes: input.notes || null,
      status: draft ? "DRAFT" : "PENDING_REVIEW", isManual: true,
      submittedAt: draft ? null : new Date(),
      ...(!draft && { reviewedAt: null, reviewedByUserId: null, reviewNote: null }),
    } satisfies Prisma.ActivityLogUncheckedUpdateInput;
    const log = await tx.activityLog.upsert({
      where: { requestId: id },
      create: { ...fields, requestId: id, helperId: row.helperId, recipientId: row.recipientId, careType: row.careType },
      update: fields,
      select: logFields,
    });
    return helperLog(log);
  });
}
