import {
  CreateVisitSchema, CursorPaginationQuerySchema, DraftActivityLogSchema, ProposeTimeSchema,
  RequestStatusSchema, SendMessageSchema, SubmitActivityLogSchema,
} from "@darori/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { AppError } from "../../lib/errors.js";
import { requireAnyRole, requireAuth, requireRole } from "../../plugins/auth.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import type { AuthRepository } from "../auth/auth-repository.js";
import { issueLinkCode } from "../recipients/linking.js";
import { activityWorkspace, recordActivity } from "./activity.js";
import {
  actions, changeVisit, createVisit, detail, getVisit, listVisits, lockedVisit, memberLinkPairs, page, pagination,
  recipientFields, recipientScope, visitScope,
} from "./visits.js";

const idParam = z.object({ id: z.string().uuid() });
const collection = CursorPaginationQuerySchema.extend({ cursor: z.string().uuid().optional() }).strict();
const visitQuery = collection.extend({ status: RequestStatusSchema.optional() });
const empty = z.object({}).strict();
const messageFields = {
  id: true, body: true, createdAt: true, sender: { select: { id: true, name: true, role: true } },
} as const;

export function registerVisitRoutes(app: FastifyInstance, db: DaroriPrismaClient, auth: AuthRepository) {
  app.register(async visits => {
    visits.addHook("preHandler", requireAuth(auth));
    visits.addHook("preHandler", requireAnyRole(["REQUESTER", "HELPER"]));
    visits.addHook("preHandler", async request => {
      const { user } = request.auth!;
      if (user.role === "HELPER" && user.helperStatus !== "ACTIVE") {
        throw new AppError(403, "FORBIDDEN", "Manager is not active.", "HELPER_NOT_ACTIVE");
      }
    });

    visits.post("/recipients/link-code", { preHandler: requireRole("REQUESTER") }, async request => {
      empty.parse(request.body ?? {});
      return issueLinkCode(db, request.auth!.user.id);
    });

    visits.get("/recipients", async request => {
      const query = collection.parse(request.query);
      const rows = await db.recipient.findMany({
        where: recipientScope(request.auth!.user), select: recipientFields,
        orderBy: [{ name: "asc" }, { id: "asc" }], ...pagination(query),
      });
      return page(rows, query.limit);
    });

    visits.get("/recipients/:id", async request => {
      const { id } = idParam.parse(request.params);
      const row = await db.recipient.findFirst({
        where: { id, ...recipientScope(request.auth!.user) },
        select: { ...recipientFields, address: true, phone: true, careNeeds: true },
      });
      if (!row) throw new AppError(404, "NOT_FOUND", "Recipient not found.");
      const { phone, ...recipient } = row;
      return { ...recipient, contactPhone: phone };
    });

    visits.get("/requests", async request => listVisits(db, request.auth!.user, visitQuery.parse(request.query)));

    visits.post("/requests", { preHandler: requireRole("REQUESTER") }, async (request, reply) => {
      const actor = request.auth!.user;
      const key = z.string().uuid().optional().parse(request.headers["idempotency-key"]);
      const row = await createVisit(db, actor, CreateVisitSchema.parse(request.body), key);
      return reply.status(201).send(detail(row, actor.role));
    });

    visits.get("/requests/:id", async request => {
      const actor = request.auth!.user;
      return detail(await getVisit(db, actor, idParam.parse(request.params).id), actor.role);
    });

    for (const [path, action, role] of [
      ["accept", "ACCEPT", "HELPER"],
      ["propose-time", "PROPOSE_TIME", "HELPER"],
      ["confirm-time", "CONFIRM_TIME", "REQUESTER"],
      ["cancel", "CANCEL", "REQUESTER"],
      ["complete", "COMPLETE", "HELPER"],
    ] as const) {
      visits.post(`/requests/:id/${path}`, { preHandler: requireRole(role) }, async request => {
        const actor = request.auth!.user;
        const { id } = idParam.parse(request.params);
        const proposedFor = action === "PROPOSE_TIME" ? ProposeTimeSchema.parse(request.body).proposedFor : undefined;
        if (!proposedFor) empty.parse(request.body ?? {});
        return detail(await changeVisit(db, actor, id, action, proposedFor), actor.role);
      });
    }

    const managerOnly = { preHandler: requireRole("HELPER") };
    visits.get("/requests/:id/activity-log", managerOnly, async request => {
      return activityWorkspace(db, request.auth!.user, idParam.parse(request.params).id);
    });
    for (const [suffix, schema] of [["", SubmitActivityLogSchema], ["/draft", DraftActivityLogSchema]] as const) {
      visits.post(`/requests/:id/activity-log${suffix}`, { ...managerOnly, bodyLimit: 1_500_000 }, async request => {
        const { id } = idParam.parse(request.params);
        return recordActivity(db, request.auth!.user, id, schema.parse(request.body), suffix === "/draft");
      });
    }

    visits.get("/requests/:id/messages", async request => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const query = collection.parse(request.query);
      await getVisit(db, actor, id);
      const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(db, actor.id) : [];
      const messages = await db.requestMessage.findMany({
        where: { requestId: id, request: visitScope(actor, pairs) }, select: messageFields,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], ...pagination(query),
      });
      return page(messages, query.limit);
    });

    visits.post("/requests/:id/messages", async (request, reply) => {
      const actor = request.auth!.user;
      const { id } = idParam.parse(request.params);
      const { body } = SendMessageSchema.parse(request.body);
      const message = await db.$transaction(async tx => {
        const row = await lockedVisit(tx, actor, id);
        if (!actions(row, actor.role).includes("SEND_MESSAGE")) {
          throw new AppError(409, "CONFLICT", "Conversation is closed.", "MESSAGE_THREAD_CLOSED");
        }
        return tx.requestMessage.create({
          data: { requestId: id, body, senderUserId: actor.id }, select: messageFields,
        });
      });
      return reply.status(201).send(message);
    });
  });
}
