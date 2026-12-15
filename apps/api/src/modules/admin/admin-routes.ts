import type { FastifyInstance } from "fastify";
import { z } from "zod";

import {
  AdminActivityLogQuerySchema,
  AdminHelperQuerySchema,
  AdminRecipientQuerySchema,
  AdminRequestQuerySchema,
  ApproveActivityLogRequestSchema,
  AssignHelperRequestSchema,
  CalculateSettlementsRequestSchema,
  CallbackCancellationSchema,
  CallbackConfirmationSchema,
  CreateAdminHelperRequestSchema,
  CreateAdminRecipientHelpRequestSchema,
  CreateAdminRecipientRequestSchema,
  DeactivateAdminHelperRequestSchema,
  LinkRequesterSchema,
  MarkWithdrawalPaidRequestSchema,
  RejectActivityLogRequestSchema,
  RejectWithdrawalRequestSchema,
  SettlementQuerySchema,
  UnassignHelperRequestSchema,
  UnlinkRequesterSchema,
  UpdateAdminHelperRequestSchema,
  UpdateAdminRecipientRequestSchema,
  UpdateAdminSettingsRequestSchema,
  WithdrawalQuerySchema,
} from "@darori/contracts";

import { AppError } from "../../lib/errors.js";
import { requireAdmin } from "../../plugins/admin-auth.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import type { AuthRepository } from "../auth/auth-repository.js";
import { linkContact } from "../recipients/linking.js";
import { changeVisit } from "../requests/visits.js";
import type { AdminRepository } from "./admin-repository.js";

const MonthQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

const RecipientIdParamSchema = z.object({
  recipientId: z.string().uuid(),
});

const HelperIdParamSchema = z.object({
  helperId: z.string().uuid(),
});

const RequestIdParamSchema = z.object({
  requestId: z.string().uuid(),
});

const ActivityLogIdParamSchema = z.object({
  activityLogId: z.string().uuid(),
});

const SettlementIdParamSchema = z.object({
  settlementId: z.string().uuid(),
});

const WithdrawalIdParamSchema = z.object({
  withdrawalId: z.string().uuid(),
});

export async function registerAdminRoutes(
  app: FastifyInstance,
  adminRepository: AdminRepository,
  authRepository: AuthRepository,
  db?: DaroriPrismaClient,
) {
  const adminAuth = requireAdmin(authRepository);

  app.register(
    async (adminApp) => {
      adminApp.addHook("preHandler", adminAuth);

      // ==========================================
      // Dashboard
      // ==========================================

      adminApp.get("/dashboard/budget", async (request, reply) => {
        const query = MonthQuerySchema.parse(request.query);
        const result = await adminRepository.getBudgetDashboard(query.month);
        return reply.status(200).send(result);
      });

      adminApp.get("/dashboard/helpers", async (request, reply) => {
        const query = MonthQuerySchema.parse(request.query);
        const result = await adminRepository.getHelpersDashboard(query.month);
        return reply.status(200).send(result);
      });

      adminApp.get("/dashboard/recipients", async (request, reply) => {
        const query = MonthQuerySchema.parse(request.query);
        const result = await adminRepository.getRecipientsDashboard(query.month);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Requests
      // ==========================================

      adminApp.get("/requests", async (request, reply) => {
        const query = AdminRequestQuerySchema.parse(request.query);
        const result = await adminRepository.listRequests(query);
        return reply.status(200).send(result);
      });

      adminApp.get("/requests/:requestId", async (request, reply) => {
        const params = RequestIdParamSchema.parse(request.params);
        const result = await adminRepository.getRequest(params.requestId);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Request not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients/:recipientId/requests", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const body = CreateAdminRecipientHelpRequestSchema.parse(request.body);
        const key = z.string().uuid().parse(request.headers["idempotency-key"]);
        const result = await adminRepository.createRecipientHelpRequest(params.recipientId, body, request.auth!.user.id, key);
        return reply.status(201).send(result);
      });

      if (db) {
        adminApp.post("/requests/:requestId/confirm-time", async request => {
          const { requestId } = RequestIdParamSchema.parse(request.params);
          const { proposedFor } = CallbackConfirmationSchema.parse(request.body);
          await changeVisit(db, request.auth!.user, requestId, "CONFIRM_TIME", proposedFor);
          return adminRepository.getRequest(requestId);
        });

        adminApp.post("/requests/:requestId/cancel", async request => {
          const { requestId } = RequestIdParamSchema.parse(request.params);
          CallbackCancellationSchema.parse(request.body);
          await changeVisit(db, request.auth!.user, requestId, "CANCEL");
          return adminRepository.getRequest(requestId);
        });

        for (const action of ["link-requester", "unlink-requester"]) {
          adminApp.post(`/recipients/:recipientId/${action}`, async request => {
            const { recipientId } = RecipientIdParamSchema.parse(request.params);
            const input = action === "link-requester"
              ? LinkRequesterSchema.parse(request.body)
              : UnlinkRequesterSchema.parse(request.body);
            await linkContact(db, recipientId, request.auth!.user.id, input);
            return adminRepository.getRecipient(recipientId);
          });
        }
      }

      // ==========================================
      // Activity Logs
      // ==========================================

      adminApp.get("/activity-logs", async (request, reply) => {
        const query = AdminActivityLogQuerySchema.parse(request.query);
        const result = await adminRepository.listActivityLogs(query);
        return reply.status(200).send(result);
      });

      adminApp.get("/activity-logs/:activityLogId", async (request, reply) => {
        const params = ActivityLogIdParamSchema.parse(request.params);
        const result = await adminRepository.getActivityLog(params.activityLogId);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Activity log not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.post("/activity-logs/:activityLogId/approve", async (request, reply) => {
        const params = ActivityLogIdParamSchema.parse(request.params);
        ApproveActivityLogRequestSchema.parse(request.body ?? {});
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.approveActivityLog(params.activityLogId, adminUserId);
        return reply.status(200).send(result);
      });

      adminApp.post("/activity-logs/:activityLogId/reject", async (request, reply) => {
        const params = ActivityLogIdParamSchema.parse(request.params);
        const body = RejectActivityLogRequestSchema.parse(request.body);
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.rejectActivityLog(params.activityLogId, body.reason, adminUserId);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Recipients
      // ==========================================

      adminApp.get("/recipients", async (request, reply) => {
        const query = AdminRecipientQuerySchema.parse(request.query);
        const result = await adminRepository.listRecipients(query);
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients", async (request, reply) => {
        const body = CreateAdminRecipientRequestSchema.parse(request.body);
        const result = await adminRepository.createRecipient(body);
        return reply.status(201).send(result);
      });

      adminApp.get("/recipients/:recipientId", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const result = await adminRepository.getRecipient(params.recipientId);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Recipient not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.patch("/recipients/:recipientId", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const body = UpdateAdminRecipientRequestSchema.parse(request.body);
        const result = await adminRepository.updateRecipient(params.recipientId, body);
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients/:recipientId/archive", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const result = await adminRepository.archiveRecipient(params.recipientId);
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients/:recipientId/restore", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const result = await adminRepository.restoreRecipient(params.recipientId);
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients/:recipientId/assign-helper", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const body = AssignHelperRequestSchema.parse(request.body);
        const result = await adminRepository.assignHelper(params.recipientId, body);
        return reply.status(200).send(result);
      });

      adminApp.post("/recipients/:recipientId/unassign-helper", async (request, reply) => {
        const params = RecipientIdParamSchema.parse(request.params);
        const body = UnassignHelperRequestSchema.parse(request.body ?? {});
        const result = await adminRepository.unassignHelper(params.recipientId, body);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Helpers
      // ==========================================

      adminApp.get("/helpers", async (request, reply) => {
        const query = AdminHelperQuerySchema.parse(request.query);
        const result = await adminRepository.listHelpers(query);
        return reply.status(200).send(result);
      });

      adminApp.post("/helpers", async (request, reply) => {
        const body = CreateAdminHelperRequestSchema.parse(request.body);
        const result = await adminRepository.createHelper(body);
        return reply.status(201).send(result);
      });

      adminApp.get("/helpers/:helperId", async (request, reply) => {
        const params = HelperIdParamSchema.parse(request.params);
        const query = MonthQuerySchema.parse(request.query);
        const result = await adminRepository.getHelper(params.helperId, query.month);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Helper not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.patch("/helpers/:helperId", async (request, reply) => {
        const params = HelperIdParamSchema.parse(request.params);
        const body = UpdateAdminHelperRequestSchema.parse(request.body);
        const result = await adminRepository.updateHelper(params.helperId, body);
        return reply.status(200).send(result);
      });

      adminApp.post("/helpers/:helperId/complete-education", async (request, reply) => {
        const params = HelperIdParamSchema.parse(request.params);
        const result = await adminRepository.completeEducation(params.helperId);
        return reply.status(200).send(result);
      });

      adminApp.post("/helpers/:helperId/activate", async (request, reply) => {
        const params = HelperIdParamSchema.parse(request.params);
        const result = await adminRepository.activateHelper(params.helperId);
        return reply.status(200).send(result);
      });

      adminApp.post("/helpers/:helperId/deactivate", async (request, reply) => {
        const params = HelperIdParamSchema.parse(request.params);
        const body = DeactivateAdminHelperRequestSchema.parse(request.body ?? {});
        const result = await adminRepository.deactivateHelper(params.helperId, body.reason);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Settlements
      // ==========================================

      adminApp.get("/settlements", async (request, reply) => {
        const query = SettlementQuerySchema.parse(request.query);
        const result = await adminRepository.listSettlements(query);
        return reply.status(200).send(result);
      });

      adminApp.post("/settlements/calculate", async (request, reply) => {
        const body = CalculateSettlementsRequestSchema.parse(request.body);
        const result = await adminRepository.calculateSettlements(body.month);
        return reply.status(200).send(result);
      });

      adminApp.get("/settlements/:settlementId", async (request, reply) => {
        const params = SettlementIdParamSchema.parse(request.params);
        const result = await adminRepository.getSettlement(params.settlementId);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Settlement not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.post("/settlements/:settlementId/approve", async (request, reply) => {
        const params = SettlementIdParamSchema.parse(request.params);
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.approveSettlement(params.settlementId, adminUserId);
        return reply.status(200).send(result);
      });

      adminApp.post("/settlements/:settlementId/cancel", async (request, reply) => {
        const params = SettlementIdParamSchema.parse(request.params);
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.cancelSettlement(params.settlementId, adminUserId);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Withdrawals
      // ==========================================

      adminApp.get("/withdrawals", async (request, reply) => {
        const query = WithdrawalQuerySchema.parse(request.query);
        const result = await adminRepository.listWithdrawals(query);
        return reply.status(200).send(result);
      });

      adminApp.get("/withdrawals/:withdrawalId", async (request, reply) => {
        const params = WithdrawalIdParamSchema.parse(request.params);
        const result = await adminRepository.getWithdrawal(params.withdrawalId);
        if (!result) {
          throw new AppError(404, "NOT_FOUND", "Withdrawal not found.");
        }
        return reply.status(200).send(result);
      });

      adminApp.post("/withdrawals/:withdrawalId/mark-paid", async (request, reply) => {
        const params = WithdrawalIdParamSchema.parse(request.params);
        const body = MarkWithdrawalPaidRequestSchema.parse(request.body ?? {});
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.markWithdrawalPaid(params.withdrawalId, body.paidAt, adminUserId);
        return reply.status(200).send(result);
      });

      adminApp.post("/withdrawals/:withdrawalId/reject", async (request, reply) => {
        const params = WithdrawalIdParamSchema.parse(request.params);
        const body = RejectWithdrawalRequestSchema.parse(request.body);
        const adminUserId = request.auth?.user.id;
        const result = await adminRepository.rejectWithdrawal(params.withdrawalId, body.reason, adminUserId);
        return reply.status(200).send(result);
      });

      // ==========================================
      // Settings
      // ==========================================

      adminApp.get("/settings", async (_request, reply) => {
        const result = await adminRepository.getSettings();
        return reply.status(200).send(result);
      });

      adminApp.put("/settings", async (request, reply) => {
        const body = UpdateAdminSettingsRequestSchema.parse(request.body);
        const result = await adminRepository.updateSettings(body);
        return reply.status(200).send(result);
      });
    },
    { prefix: "/admin" },
  );
}
