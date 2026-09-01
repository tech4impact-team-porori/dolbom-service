import { randomUUID } from "node:crypto";
import type {
  AdminActivityLog,
  AdminActivityLogQuery,
  AdminBudgetDashboardResponse,
  AdminHelper,
  AdminHelperQuery,
  AdminHelpersDashboardResponse,
  AdminHelpersListResponse,
  AdminRecipient,
  AdminRecipientDetail,
  AdminRecipientQuery,
  AdminRecipientsDashboardResponse,
  AdminRequestDetail,
  AdminRequestListItem,
  AdminRequestQuery,
  AdminSettings,
  AdminSettlementsListResponse,
  AssignHelperRequest,
  CalculateSettlementsResponse,
  CreateAdminHelperRequest,
  CreateAdminRecipientHelpRequest,
  CreateAdminRecipientRequest,
  PageInfo,
  Settlement,
  SettlementQuery,
  UnassignHelperRequest,
  UpdateAdminHelperRequest,
  UpdateAdminRecipientRequest,
  UpdateAdminSettingsRequest,
  Withdrawal,
  WithdrawalQuery,
} from "@darori/contracts";
import {
  CreateAdminHelperRequestSchema,
  CreateAdminRecipientRequestSchema,
  UpdateAdminHelperRequestSchema,
  UpdateAdminRecipientRequestSchema,
} from "@darori/contracts";

import { AppError } from "../../lib/errors.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";

export function getCurrentMonthSeoul(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
  });
  return formatter.format(now); // e.g. "2026-08"
}

export function parseYearMonth(monthStr: string): { year: number; month: number } {
  const [y, m] = monthStr.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid month format. Expected YYYY-MM.");
  }
  return { year: y, month: m };
}

export interface AdminRepository {
  // Settings
  getSettings(): Promise<AdminSettings>;
  updateSettings(input: UpdateAdminSettingsRequest): Promise<AdminSettings>;

  // Dashboard
  getBudgetDashboard(month?: string): Promise<AdminBudgetDashboardResponse>;
  getHelpersDashboard(month?: string): Promise<AdminHelpersDashboardResponse>;
  getRecipientsDashboard(month?: string): Promise<AdminRecipientsDashboardResponse>;

  // Recipients
  listRecipients(query: AdminRecipientQuery): Promise<{ items: AdminRecipient[]; pageInfo: PageInfo }>;
  getRecipient(id: string): Promise<AdminRecipientDetail | null>;
  createRecipient(input: CreateAdminRecipientRequest): Promise<AdminRecipient>;
  updateRecipient(id: string, input: UpdateAdminRecipientRequest): Promise<AdminRecipient>;
  archiveRecipient(id: string): Promise<AdminRecipient>;
  restoreRecipient(id: string): Promise<AdminRecipient>;
  assignHelper(recipientId: string, input: AssignHelperRequest): Promise<AdminRecipientDetail>;
  unassignHelper(recipientId: string, input: UnassignHelperRequest): Promise<AdminRecipientDetail>;
  createRecipientHelpRequest(recipientId: string, input: CreateAdminRecipientHelpRequest): Promise<AdminRequestListItem>;

  // Helpers
  listHelpers(query: AdminHelperQuery): Promise<AdminHelpersListResponse>;
  getHelper(id: string, month?: string): Promise<AdminHelper | null>;
  createHelper(input: CreateAdminHelperRequest): Promise<AdminHelper>;
  updateHelper(id: string, input: UpdateAdminHelperRequest): Promise<AdminHelper>;
  completeEducation(id: string): Promise<AdminHelper>;
  activateHelper(id: string): Promise<AdminHelper>;
  deactivateHelper(id: string, reason?: string): Promise<AdminHelper>;

  // Requests
  listRequests(query: AdminRequestQuery): Promise<{ items: AdminRequestListItem[]; pageInfo: PageInfo }>;
  getRequest(id: string): Promise<AdminRequestDetail | null>;

  // Activity Logs
  listActivityLogs(query: AdminActivityLogQuery): Promise<{ items: AdminActivityLog[]; pageInfo: PageInfo }>;
  getActivityLog(id: string): Promise<AdminActivityLog | null>;
  approveActivityLog(id: string, adminUserId?: string): Promise<AdminActivityLog>;
  rejectActivityLog(id: string, reason: string, adminUserId?: string): Promise<AdminActivityLog>;

  // Settlements
  listSettlements(query: SettlementQuery): Promise<AdminSettlementsListResponse>;
  getSettlement(id: string): Promise<Settlement | null>;
  calculateSettlements(month: string): Promise<CalculateSettlementsResponse>;
  approveSettlement(id: string, adminUserId?: string): Promise<Settlement>;
  cancelSettlement(id: string, adminUserId?: string): Promise<Settlement>;

  // Withdrawals
  listWithdrawals(query: WithdrawalQuery): Promise<{ items: Withdrawal[]; pageInfo: PageInfo }>;
  getWithdrawal(id: string): Promise<Withdrawal | null>;
  markWithdrawalPaid(id: string, paidAt?: string, adminUserId?: string): Promise<Withdrawal>;
  rejectWithdrawal(id: string, reason: string, adminUserId?: string): Promise<Withdrawal>;
}

// =========================================================================
// Memory Repository for high-speed tests and mock environments
// =========================================================================

export class MemoryAdminRepository implements AdminRepository {
  settings: AdminSettings = {
    activityUnitPrice: 10000,
    totalBudget: 20000000,
    monthlyBudget: 3000000,
    updatedAt: new Date().toISOString(),
  };

  recipients = new Map<string, any>();
  helpers = new Map<string, any>();
  assignments = new Map<string, any>();
  requests = new Map<string, any>();
  activityLogs = new Map<string, any>();
  settlements = new Map<string, any>();
  withdrawals = new Map<string, any>();

  async getSettings(): Promise<AdminSettings> {
    return { ...this.settings };
  }

  async updateSettings(input: UpdateAdminSettingsRequest): Promise<AdminSettings> {
    this.settings = {
      activityUnitPrice: input.activityUnitPrice,
      totalBudget: input.totalBudget ?? null,
      monthlyBudget: input.monthlyBudget ?? null,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.settings };
  }

  private getHelperStats(helperId: string, monthStr?: string) {
    const selectedMonth = monthStr ?? getCurrentMonthSeoul();
    let monthlyCount = 0;
    let lifetimeCount = 0;
    for (const log of this.activityLogs.values()) {
      if (log.helperId === helperId && log.status === "APPROVED") {
        lifetimeCount++;
        if (log.activityDate.startsWith(selectedMonth)) {
          monthlyCount++;
        }
      }
    }

    let approvedSettlementAmount = 0;
    for (const s of this.settlements.values()) {
      if (s.helperId === helperId && s.status === "APPROVED") {
        approvedSettlementAmount += s.amount;
      }
    }

    let paidWithdrawalAmount = 0;
    for (const w of this.withdrawals.values()) {
      if (w.helperId === helperId && w.status === "PAID") {
        paidWithdrawalAmount += w.amount;
      }
    }

    let assignedRecipientCount = 0;
    for (const a of this.assignments.values()) {
      if (a.helperId === helperId && a.status === "ACTIVE" && !a.activeTo) {
        assignedRecipientCount++;
      }
    }

    const withdrawableBalance = Math.max(0, approvedSettlementAmount - paidWithdrawalAmount);

    return {
      monthlyActivityCount: monthlyCount,
      lifetimeActivityCount: lifetimeCount,
      approvedSettlementAmount,
      paidWithdrawalAmount,
      withdrawableBalance,
      assignedRecipientCount,
    };
  }

  private mapHelper(raw: any, monthStr?: string): AdminHelper {
    const stats = this.getHelperStats(raw.id, monthStr);
    return {
      id: raw.id,
      name: raw.name,
      email: raw.email ?? null,
      phone: raw.phone,
      status: raw.status,
      residenceRegion: raw.residenceRegion,
      serviceRegions: raw.serviceRegions,
      hasVehicle: raw.hasVehicle,
      assignedRecipientCount: stats.assignedRecipientCount,
      monthlyActivityCount: stats.monthlyActivityCount,
      lifetimeActivityCount: stats.lifetimeActivityCount,
      approvedSettlementAmount: stats.approvedSettlementAmount,
      paidWithdrawalAmount: stats.paidWithdrawalAmount,
      withdrawableBalance: stats.withdrawableBalance,
      educationCompletedAt: raw.educationCompletedAt ?? null,
      approvedAt: raw.approvedAt ?? null,
    };
  }

  private getActiveAssignment(recipientId: string) {
    return (
      [...this.assignments.values()].find(
        (a) => a.recipientId === recipientId && a.status === "ACTIVE" && !a.activeTo,
      ) ?? null
    );
  }

  private mapRecipient(raw: any): AdminRecipient {
    const assignment = this.getActiveAssignment(raw.id);
    const assignedHelper = assignment
      ? {
          id: assignment.helperId,
          name: this.helpers.get(assignment.helperId)?.name ?? "알 수 없음",
        }
      : null;

    return {
      id: raw.id,
      name: raw.name,
      type: raw.type,
      age: raw.type === "CHILD" ? (raw.age ?? null) : null,
      region: raw.region,
      address: raw.address ?? null,
      phone: raw.phone ?? null,
      careNeeds: raw.careNeeds ?? null,
      assignedHelper,
      account: {
        isLinked: !!raw.userId,
        ...(raw.userId ? { userId: raw.userId } : {}),
      },
      isArchived: !!raw.archivedAt,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }

  async getBudgetDashboard(monthStr?: string): Promise<AdminBudgetDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const settings = await this.getSettings();

    let pendingReviewCount = 0;
    for (const log of this.activityLogs.values()) {
      if (log.status === "PENDING_REVIEW") pendingReviewCount++;
    }

    let paidWithdrawalAmount = 0;
    for (const w of this.withdrawals.values()) {
      if (w.status === "PAID") paidWithdrawalAmount += w.amount;
    }

    let approvedUnpaidSettlementAmount = 0;
    let overallApprovedSettlementAmount = 0;
    for (const s of this.settlements.values()) {
      if (s.status === "APPROVED") {
        overallApprovedSettlementAmount += s.amount;
      }
    }
    approvedUnpaidSettlementAmount = Math.max(0, overallApprovedSettlementAmount - paidWithdrawalAmount);

    let pendingSettlementAmount = 0;
    let monthlyApprovedSettlementAmount = 0;
    let monthlyPendingSettlementAmount = 0;
    for (const s of this.settlements.values()) {
      if (s.status === "PENDING") {
        pendingSettlementAmount += s.amount;
        if (s.month === month) monthlyPendingSettlementAmount += s.amount;
      }
      if (s.month === month && s.status === "APPROVED") {
        monthlyApprovedSettlementAmount += s.amount;
      }
    }

    const totalBudget = settings.totalBudget ?? null;
    const monthlyBudget = settings.monthlyBudget ?? null;
    const unitPrice = settings.activityUnitPrice ?? null;

    const overallRemaining = totalBudget !== null ? totalBudget - (paidWithdrawalAmount + approvedUnpaidSettlementAmount) : null;
    const overallUsageRate = totalBudget && totalBudget > 0 ? (paidWithdrawalAmount + approvedUnpaidSettlementAmount) / totalBudget : null;

    const monthlyRemaining = monthlyBudget !== null ? monthlyBudget - monthlyApprovedSettlementAmount : null;
    const monthlyUsageRate = monthlyBudget && monthlyBudget > 0 ? monthlyApprovedSettlementAmount / monthlyBudget : null;

    const totalApprovedCount = [...this.activityLogs.values()].filter((l) => l.status === "APPROVED").length;
    const avgPayment = totalApprovedCount > 0 && unitPrice ? unitPrice : unitPrice;
    const estimatedRemainingCount =
      overallRemaining !== null && avgPayment && avgPayment > 0 ? Math.floor(overallRemaining / avgPayment) : null;

    const estimatedMonthlyActivityCost = unitPrice !== null ? pendingReviewCount * unitPrice : null;

    return {
      month,
      pendingReviewCount,
      activityUnitPrice: unitPrice,
      estimatedMonthlyActivityCost,
      overall: {
        totalBudget,
        paidWithdrawalAmount,
        approvedUnpaidSettlementAmount,
        pendingSettlementAmount,
        usageRate: overallUsageRate !== null ? Number(overallUsageRate.toFixed(4)) : null,
        remainingBudget: overallRemaining,
        averageActivityPayment: avgPayment,
        estimatedRemainingActivityCount: estimatedRemainingCount,
      },
      monthly: {
        monthlyBudget,
        approvedSettlementAmount: monthlyApprovedSettlementAmount,
        pendingSettlementAmount: monthlyPendingSettlementAmount,
        remainingBudget: monthlyRemaining,
        usageRate: monthlyUsageRate !== null ? Number(monthlyUsageRate.toFixed(4)) : null,
      },
    };
  }

  async getHelpersDashboard(monthStr?: string): Promise<AdminHelpersDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const activeHelpers = [...this.helpers.values()].filter((h) => h.status === "ACTIVE");
    const helperPayments = activeHelpers.map((h) => this.mapHelper(h, month));

    // Regions
    const allRegions = new Set<string>();
    for (const h of this.helpers.values()) {
      if (h.residenceRegion) allRegions.add(h.residenceRegion);
      for (const r of h.serviceRegions) allRegions.add(r);
    }
    for (const r of this.recipients.values()) {
      if (r.region) allRegions.add(r.region);
    }

    const regions = [...allRegions].sort().map((region) => {
      const regionActiveHelpers = activeHelpers.filter(
        (h) => h.residenceRegion === region || h.serviceRegions.includes(region),
      );
      const regionRecipients = [...this.recipients.values()].filter(
        (rec) => rec.region === region && !rec.archivedAt,
      );
      const regionAssignedHelperCount = regionRecipients.filter(
        (rec) => !!this.getActiveAssignment(rec.id),
      ).length;

      let monthlyActivityCount = 0;
      for (const log of this.activityLogs.values()) {
        const rec = this.recipients.get(log.recipientId);
        if (rec?.region === region && log.activityDate.startsWith(month)) {
          monthlyActivityCount++;
        }
      }

      const isUnderstaffed =
        regionRecipients.length > 0 &&
        (regionActiveHelpers.length === 0 || regionRecipients.length / regionActiveHelpers.length >= 3);

      return {
        region,
        activeHelperCount: regionActiveHelpers.length,
        assignedHelperCount: regionAssignedHelperCount,
        recipientCount: regionRecipients.length,
        monthlyActivityCount,
        isUnderstaffed,
      };
    });

    return {
      month,
      activeHelperCount: activeHelpers.length,
      helperPayments,
      regions,
    };
  }

  async getRecipientsDashboard(monthStr?: string): Promise<AdminRecipientsDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const activeRecipients = [...this.recipients.values()].filter((r) => !r.archivedAt);
    const elderly = activeRecipients.filter((r) => r.type === "ELDERLY").length;
    const child = activeRecipients.filter((r) => r.type === "CHILD").length;

    let submitted = 0;
    let approved = 0;
    for (const log of this.activityLogs.values()) {
      if (log.activityDate.startsWith(month)) {
        submitted++;
        if (log.status === "APPROVED") approved++;
      }
    }

    // Activity trend for past 6 months
    const { year: curY, month: curM } = parseYearMonth(month);
    const activityTrend = [];
    for (let i = 5; i >= 0; i--) {
      let targetMonth = curM - i;
      let targetYear = curY;
      while (targetMonth <= 0) {
        targetMonth += 12;
        targetYear -= 1;
      }
      const mStr = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;
      let sub = 0;
      let app = 0;
      for (const log of this.activityLogs.values()) {
        if (log.activityDate.startsWith(mStr)) {
          sub++;
          if (log.status === "APPROVED") app++;
        }
      }
      activityTrend.push({
        month: mStr,
        submittedCount: sub,
        approvedCount: app,
      });
    }

    const allRegions = new Set<string>();
    for (const r of this.recipients.values()) {
      if (r.region) allRegions.add(r.region);
    }
    for (const h of this.helpers.values()) {
      if (h.residenceRegion) allRegions.add(h.residenceRegion);
      for (const s of h.serviceRegions) allRegions.add(s);
    }

    const regions = [...allRegions].sort().map((region) => {
      const regionRecipients = activeRecipients.filter((r) => r.region === region);
      const regionHelpers = [...this.helpers.values()].filter(
        (h) =>
          h.status === "ACTIVE" &&
          (h.residenceRegion === region || h.serviceRegions.includes(region)),
      );
      let monthlyCount = 0;
      for (const log of this.activityLogs.values()) {
        const rec = this.recipients.get(log.recipientId);
        if (rec?.region === region && log.activityDate.startsWith(month)) {
          monthlyCount++;
        }
      }

      const isUnderstaffed =
        regionRecipients.length > 0 &&
        (regionHelpers.length === 0 || regionRecipients.length / regionHelpers.length >= 3);

      return {
        region,
        recipientCount: regionRecipients.length,
        monthlyActivityCount: monthlyCount,
        activeHelperCount: regionHelpers.length,
        isUnderstaffed,
      };
    });

    return {
      month,
      recipientCounts: {
        total: activeRecipients.length,
        elderly,
        child,
      },
      monthlyActivity: {
        total: submitted,
        submitted,
        approved,
      },
      activityTrend,
      regions,
    };
  }

  // Recipients
  async listRecipients(query: AdminRecipientQuery): Promise<{ items: AdminRecipient[]; pageInfo: PageInfo }> {
    let list = [...this.recipients.values()];
    if (!query.includeArchived) {
      list = list.filter((r) => !r.archivedAt);
    }
    if (query.type) {
      list = list.filter((r) => r.type === query.type);
    }
    if (query.search) {
      const q = query.search.toLowerCase();
      list = list.filter((r) => {
        const assignment = this.getActiveAssignment(r.id);
        const helperName = assignment ? this.helpers.get(assignment.helperId)?.name?.toLowerCase() : "";
        return (
          r.name.toLowerCase().includes(q) ||
          r.region.toLowerCase().includes(q) ||
          (helperName && helperName.includes(q))
        );
      });
    }
    if (query.unassignedOnly) {
      list = list.filter((r) => !this.getActiveAssignment(r.id));
    }
    if (query.helperId) {
      list = list.filter((r) => this.getActiveAssignment(r.id)?.helperId === query.helperId);
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((r) => r.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    return {
      items: paged.map((r) => this.mapRecipient(r)),
      pageInfo: { nextCursor, hasMore },
    };
  }

  async getRecipient(id: string): Promise<AdminRecipientDetail | null> {
    const raw = this.recipients.get(id);
    if (!raw) return null;
    const base = this.mapRecipient(raw);
    const assignmentRaw = this.getActiveAssignment(id);
    const assignment = assignmentRaw
      ? {
          id: assignmentRaw.id,
          helperId: assignmentRaw.helperId,
          status: assignmentRaw.status,
          activeFrom: assignmentRaw.activeFrom,
          activeTo: assignmentRaw.activeTo ?? null,
          createdAt: assignmentRaw.createdAt,
        }
      : null;
    return {
      ...base,
      assignment,
    };
  }

  async createRecipient(input: CreateAdminRecipientRequest): Promise<AdminRecipient> {
    const parsed = CreateAdminRecipientRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid recipient creation input");
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const record = {
      id,
      name: input.name,
      type: input.type,
      age: input.type === "CHILD" ? (input.age ?? null) : null,
      region: input.region,
      address: input.address ?? null,
      phone: input.phone ?? null,
      careNeeds: input.careNeeds ?? null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.recipients.set(id, record);
    return this.mapRecipient(record);
  }

  async updateRecipient(id: string, input: UpdateAdminRecipientRequest): Promise<AdminRecipient> {
    const parsed = UpdateAdminRecipientRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid recipient update input");
    }

    const existing = this.recipients.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    const updated = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.region !== undefined ? { region: input.region } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.careNeeds !== undefined ? { careNeeds: input.careNeeds } : {}),
      age: (input.type ?? existing.type) === "CHILD" ? (input.age !== undefined ? input.age : existing.age) : null,
      updatedAt: new Date().toISOString(),
    };
    this.recipients.set(id, updated);
    return this.mapRecipient(updated);
  }

  async archiveRecipient(id: string): Promise<AdminRecipient> {
    const existing = this.recipients.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    const activeAssignment = this.getActiveAssignment(id);
    if (activeAssignment) {
      throw new AppError(
        409,
        "CONFLICT",
        "Cannot archive recipient with active helper assignment",
        "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
      );
    }

    existing.archivedAt = new Date().toISOString();
    existing.updatedAt = new Date().toISOString();
    return this.mapRecipient(existing);
  }

  async restoreRecipient(id: string): Promise<AdminRecipient> {
    const existing = this.recipients.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    existing.archivedAt = null;
    existing.updatedAt = new Date().toISOString();
    return this.mapRecipient(existing);
  }

  async assignHelper(recipientId: string, input: AssignHelperRequest): Promise<AdminRecipientDetail> {
    const recipient = this.recipients.get(recipientId);
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }
    if (recipient.archivedAt) {
      throw new AppError(409, "CONFLICT", "Recipient is archived", "RECIPIENT_ARCHIVED");
    }

    const helper = this.helpers.get(input.helperId);
    if (!helper || helper.status !== "ACTIVE") {
      throw new AppError(409, "CONFLICT", "Helper is not eligible for assignment", "HELPER_NOT_ELIGIBLE");
    }

    const activeAssignment = this.getActiveAssignment(recipientId);
    if (activeAssignment) {
      throw new AppError(
        409,
        "CONFLICT",
        "Active helper assignment already exists",
        "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
      );
    }

    const now = new Date().toISOString();
    const assignment = {
      id: randomUUID(),
      recipientId,
      helperId: input.helperId,
      status: "ACTIVE",
      activeFrom: input.activeFrom ?? now,
      activeTo: null,
      createdAt: now,
    };
    this.assignments.set(assignment.id, assignment);

    return (await this.getRecipient(recipientId))!;
  }

  async unassignHelper(recipientId: string, input: UnassignHelperRequest): Promise<AdminRecipientDetail> {
    const recipient = this.recipients.get(recipientId);
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    const activeAssignment = this.getActiveAssignment(recipientId);
    if (activeAssignment) {
      activeAssignment.status = "ENDED";
      activeAssignment.activeTo = input.activeTo ?? new Date().toISOString();
    }

    return (await this.getRecipient(recipientId))!;
  }

  async createRecipientHelpRequest(
    recipientId: string,
    input: CreateAdminRecipientHelpRequest,
  ): Promise<AdminRequestListItem> {
    const recipient = this.recipients.get(recipientId);
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }
    if (recipient.archivedAt) {
      throw new AppError(409, "CONFLICT", "Recipient is archived", "RECIPIENT_ARCHIVED");
    }

    const activeAssignment = this.getActiveAssignment(recipientId);
    const now = new Date().toISOString();
    const id = randomUUID();

    const requestRecord = {
      id,
      recipientId,
      helperId: activeAssignment ? activeAssignment.helperId : null,
      careType: input.careType,
      status: "REQUESTED",
      requestedFor: input.requestedFor,
      exactTimeRequired: input.exactTimeRequired ?? false,
      notes: input.notes ?? null,
      proposedFor: null,
      confirmedFor: null,
      cancelledAt: null,
      completedAt: null,
      createdBy: "ADMIN",
      createdAt: now,
      updatedAt: now,
    };
    this.requests.set(id, requestRecord);

    const helper = requestRecord.helperId ? this.helpers.get(requestRecord.helperId) : null;

    return {
      id: requestRecord.id,
      status: requestRecord.status as any,
      careType: requestRecord.careType as any,
      requestedFor: requestRecord.requestedFor,
      exactTimeRequired: requestRecord.exactTimeRequired,
      recipient: {
        id: recipient.id,
        name: recipient.name,
        region: recipient.region,
      },
      helper: helper ? { id: helper.id, name: helper.name } : null,
      createdBy: "ADMIN" as const,
      createdAt: requestRecord.createdAt,
    };

  }

  // Helpers
  async listHelpers(query: AdminHelperQuery): Promise<AdminHelpersListResponse> {
    let list = [...this.helpers.values()];
    if (query.status) {
      list = list.filter((h) => h.status === query.status);
    }
    if (query.region) {
      list = list.filter(
        (h) => h.residenceRegion === query.region || h.serviceRegions.includes(query.region!),
      );
    }
    if (query.search) {
      const q = query.search.toLowerCase();
      list = list.filter(
        (h) =>
          h.name.toLowerCase().includes(q) ||
          (h.email && h.email.toLowerCase().includes(q)) ||
          h.residenceRegion?.toLowerCase().includes(q) ||
          h.serviceRegions.some((r: string) => r.toLowerCase().includes(q)),
      );
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((h) => h.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const mapped = paged.map((h) => this.mapHelper(h, query.month));

    const allMapped = list.map((h) => this.mapHelper(h, query.month));
    const summary = {
      totalHelpers: list.length,
      activeHelpers: list.filter((h) => h.status === "ACTIVE").length,
      totalAssignedRecipients: allMapped.reduce((acc, h) => acc + h.assignedRecipientCount, 0),
      totalMonthlyActivities: allMapped.reduce((acc, h) => acc + h.monthlyActivityCount, 0),
      totalApprovedSettlementAmount: allMapped.reduce((acc, h) => acc + h.approvedSettlementAmount, 0),
      totalPaidWithdrawalAmount: allMapped.reduce((acc, h) => acc + h.paidWithdrawalAmount, 0),
      totalWithdrawableBalance: allMapped.reduce((acc, h) => acc + h.withdrawableBalance, 0),
    };

    return {
      items: mapped,
      pageInfo: { nextCursor, hasMore },
      summary,
    };
  }

  async getHelper(id: string, monthStr?: string): Promise<AdminHelper | null> {
    const raw = this.helpers.get(id);
    if (!raw) return null;
    return this.mapHelper(raw, monthStr);
  }

  async createHelper(input: CreateAdminHelperRequest): Promise<AdminHelper> {
    const parsed = CreateAdminHelperRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid helper creation input");
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const record = {
      id,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      status: "APPLIED",
      residenceRegion: input.residenceRegion,
      serviceRegions: input.serviceRegions,
      hasVehicle: input.hasVehicle ?? false,
      educationCompletedAt: null,
      approvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.helpers.set(id, record);
    return this.mapHelper(record);
  }

  async updateHelper(id: string, input: UpdateAdminHelperRequest): Promise<AdminHelper> {
    const parsed = UpdateAdminHelperRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid helper update input");
    }

    const existing = this.helpers.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }

    const updated = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.residenceRegion !== undefined ? { residenceRegion: input.residenceRegion } : {}),
      ...(input.serviceRegions !== undefined ? { serviceRegions: input.serviceRegions } : {}),
      ...(input.hasVehicle !== undefined ? { hasVehicle: input.hasVehicle } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.helpers.set(id, updated);
    return this.mapHelper(updated);
  }

  async completeEducation(id: string): Promise<AdminHelper> {
    const existing = this.helpers.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.status !== "APPLIED") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    existing.status = "EDUCATED";
    existing.educationCompletedAt = new Date().toISOString();
    existing.updatedAt = new Date().toISOString();
    return this.mapHelper(existing);
  }

  async activateHelper(id: string): Promise<AdminHelper> {
    const existing = this.helpers.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.status !== "EDUCATED" && existing.status !== "INACTIVE") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    existing.status = "ACTIVE";
    if (!existing.approvedAt) {
      existing.approvedAt = new Date().toISOString();
    }
    existing.updatedAt = new Date().toISOString();
    return this.mapHelper(existing);
  }

  async deactivateHelper(id: string, _reason?: string): Promise<AdminHelper> {
    const existing = this.helpers.get(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.status !== "ACTIVE") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    // Check active assignments
    const hasActiveAssignment = [...this.assignments.values()].some(
      (a) => a.helperId === id && a.status === "ACTIVE" && !a.activeTo,
    );
    // Check non-terminal requests
    const hasActiveRequests = [...this.requests.values()].some(
      (r) =>
        r.helperId === id &&
        ["REQUESTED", "PROPOSED", "CONFIRMED"].includes(r.status),
    );

    if (hasActiveAssignment || hasActiveRequests) {
      throw new AppError(
        409,
        "CONFLICT",
        "Cannot deactivate helper with active assignments or requests",
        "ACTIVE_HELPER_WORK_EXISTS",
      );
    }

    existing.status = "INACTIVE";
    existing.updatedAt = new Date().toISOString();
    return this.mapHelper(existing);
  }

  // Requests
  async listRequests(query: AdminRequestQuery): Promise<{ items: AdminRequestListItem[]; pageInfo: PageInfo }> {
    let list = [...this.requests.values()];
    if (query.recipientId) {
      list = list.filter((r) => r.recipientId === query.recipientId);
    }
    if (query.helperId) {
      list = list.filter((r) => r.helperId === query.helperId);
    }
    if (query.status) {
      const statuses = query.status.split(",");
      list = list.filter((r) => statuses.includes(r.status));
    }
    if (query.from) {
      list = list.filter((r) => new Date(r.requestedFor) >= new Date(query.from!));
    }
    if (query.to) {
      list = list.filter((r) => new Date(r.requestedFor) <= new Date(query.to!));
    }
    if (query.search) {
      const q = query.search.toLowerCase();
      list = list.filter((r) => {
        const recipient = this.recipients.get(r.recipientId);
        const helper = r.helperId ? this.helpers.get(r.helperId) : null;
        return (
          recipient?.name.toLowerCase().includes(q) ||
          helper?.name.toLowerCase().includes(q) ||
          (r.notes && r.notes.toLowerCase().includes(q))
        );
      });
    }

    list.sort((a, b) => new Date(b.requestedFor).getTime() - new Date(a.requestedFor).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((r) => r.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const items: AdminRequestListItem[] = paged.map((r) => {
      const rec = this.recipients.get(r.recipientId);
      const h = r.helperId ? this.helpers.get(r.helperId) : null;
      return {
        id: r.id,
        status: r.status as any,
        careType: r.careType as any,
        requestedFor: r.requestedFor,
        exactTimeRequired: r.exactTimeRequired,
        recipient: {
          id: rec?.id ?? r.recipientId,
          name: rec?.name ?? "알 수 없음",
          region: rec?.region ?? "",
        },
        helper: h ? { id: h.id, name: h.name } : null,
        createdBy: r.createdBy as any,
        createdAt: r.createdAt,
      };
    });

    return { items, pageInfo: { nextCursor, hasMore } };
  }

  async getRequest(id: string): Promise<AdminRequestDetail | null> {
    const r = this.requests.get(id);
    if (!r) return null;
    const rec = this.recipients.get(r.recipientId);
    const h = r.helperId ? this.helpers.get(r.helperId) : null;
    return {
      id: r.id,
      status: r.status as any,
      careType: r.careType as any,
      requestedFor: r.requestedFor,
      exactTimeRequired: r.exactTimeRequired,
      recipient: {
        id: rec?.id ?? r.recipientId,
        name: rec?.name ?? "알 수 없음",
        region: rec?.region ?? "",
      },
      helper: h ? { id: h.id, name: h.name } : null,
      createdBy: r.createdBy as any,
      createdAt: r.createdAt,
      notes: r.notes ?? null,
      proposedFor: r.proposedFor ?? null,
      confirmedFor: r.confirmedFor ?? null,
      cancelledAt: r.cancelledAt ?? null,
      completedAt: r.completedAt ?? null,
      updatedAt: r.updatedAt,
    };

  }

  // Activity Logs
  async createActivityLogDirect(input: any): Promise<AdminActivityLog> {
    const id = input.id ?? randomUUID();
    const record = {
      id,
      requestId: input.requestId,
      helperId: input.helperId,
      recipientId: input.recipientId,
      status: input.status ?? "PENDING_REVIEW",
      activityDate: input.activityDate,
      startTime: input.startTime,
      endTime: input.endTime,
      careType: input.careType,
      activityType: input.activityType ?? "GENERAL",
      locationText: input.locationText ?? null,
      participantCount: input.participantCount ?? null,
      content: input.content,
      notes: input.notes ?? null,
      gpsDistanceMeters: input.gpsDistanceMeters ?? null,
      gpsStart: input.gpsStart ?? null,
      gpsEnd: input.gpsEnd ?? null,
      isManual: input.isManual ?? false,
      photos: input.photos ?? [],
      reviewNote: null,
      submittedAt: input.submittedAt ?? new Date().toISOString(),
      reviewedAt: null,
    };
    this.activityLogs.set(id, record);
    return this.getActivityLog(id) as Promise<AdminActivityLog>;
  }

  async listActivityLogs(query: AdminActivityLogQuery): Promise<{ items: AdminActivityLog[]; pageInfo: PageInfo }> {
    let list = [...this.activityLogs.values()];
    if (query.month) {
      list = list.filter((l) => l.activityDate.startsWith(query.month!));
    }
    if (query.status) {
      list = list.filter((l) => l.status === query.status);
    }
    if (query.helperId) {
      list = list.filter((l) => l.helperId === query.helperId);
    }

    list.sort((a, b) => new Date(b.activityDate).getTime() - new Date(a.activityDate).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((l) => l.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const items = paged.map((l) => {
      const h = this.helpers.get(l.helperId);
      const r = this.recipients.get(l.recipientId);
      return {
        id: l.id,
        status: l.status,
        activityDate: l.activityDate,
        startTime: l.startTime,
        endTime: l.endTime,
        activityType: l.activityType,
        locationText: l.locationText ?? null,
        participantCount: l.participantCount ?? null,
        content: l.content,
        notes: l.notes ?? null,
        gpsDistanceMeters: l.gpsDistanceMeters ?? null,
        gpsStart: l.gpsStart ?? null,
        gpsEnd: l.gpsEnd ?? null,
        isManual: l.isManual,
        photos: l.photos ?? [],
        helper: { id: h?.id ?? l.helperId, name: h?.name ?? "알 수 없음" },
        recipient: { id: r?.id ?? l.recipientId, name: r?.name ?? "알 수 없음" },
        requestId: l.requestId,
        reviewNote: l.reviewNote ?? null,
        submittedAt: l.submittedAt ?? null,
        reviewedAt: l.reviewedAt ?? null,
      };
    });

    return { items, pageInfo: { nextCursor, hasMore } };
  }

  async getActivityLog(id: string): Promise<AdminActivityLog | null> {
    const l = this.activityLogs.get(id);
    if (!l) return null;
    const h = this.helpers.get(l.helperId);
    const r = this.recipients.get(l.recipientId);
    return {
      id: l.id,
      status: l.status,
      activityDate: l.activityDate,
      startTime: l.startTime,
      endTime: l.endTime,
      activityType: l.activityType,
      locationText: l.locationText ?? null,
      participantCount: l.participantCount ?? null,
      content: l.content,
      notes: l.notes ?? null,
      gpsDistanceMeters: l.gpsDistanceMeters ?? null,
      gpsStart: l.gpsStart ?? null,
      gpsEnd: l.gpsEnd ?? null,
      isManual: l.isManual,
      photos: l.photos ?? [],
      helper: { id: h?.id ?? l.helperId, name: h?.name ?? "알 수 없음" },
      recipient: { id: r?.id ?? l.recipientId, name: r?.name ?? "알 수 없음" },
      requestId: l.requestId,
      reviewNote: l.reviewNote ?? null,
      submittedAt: l.submittedAt ?? null,
      reviewedAt: l.reviewedAt ?? null,
    };
  }

  async approveActivityLog(id: string, _adminUserId?: string): Promise<AdminActivityLog> {
    const l = this.activityLogs.get(id);
    if (!l) {
      throw new AppError(404, "NOT_FOUND", "Activity log not found");
    }
    if (l.status !== "PENDING_REVIEW") {
      throw new AppError(
        409,
        "CONFLICT",
        "Activity log is not reviewable",
        "ACTIVITY_LOG_NOT_REVIEWABLE",
      );
    }

    l.status = "APPROVED";
    l.reviewedAt = new Date().toISOString();
    return (await this.getActivityLog(id))!;
  }

  async rejectActivityLog(id: string, reason: string, _adminUserId?: string): Promise<AdminActivityLog> {
    const l = this.activityLogs.get(id);
    if (!l) {
      throw new AppError(404, "NOT_FOUND", "Activity log not found");
    }
    if (l.status !== "PENDING_REVIEW") {
      throw new AppError(
        409,
        "CONFLICT",
        "Activity log is not reviewable",
        "ACTIVITY_LOG_NOT_REVIEWABLE",
      );
    }
    if (!reason || reason.trim().length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Rejection reason is required");
    }

    l.status = "REJECTED";
    l.reviewNote = reason;
    l.reviewedAt = new Date().toISOString();
    return (await this.getActivityLog(id))!;
  }

  // Settlements
  async listSettlements(query: SettlementQuery): Promise<AdminSettlementsListResponse> {
    let list = [...this.settlements.values()].filter((s) => s.month === query.month);
    if (query.status) {
      list = list.filter((s) => s.status === query.status);
    }
    if (query.helperId) {
      list = list.filter((s) => s.helperId === query.helperId);
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((s) => s.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const items: Settlement[] = paged.map((s) => {
      const h = this.helpers.get(s.helperId);
      return {
        id: s.id,
        month: s.month,
        helper: { id: h?.id ?? s.helperId, name: h?.name ?? "알 수 없음" },
        activityCount: s.activityCount,
        unitPrice: s.unitPrice,
        amount: s.amount,
        status: s.status,
        approvedAt: s.approvedAt ?? null,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    });

    const summary = {
      totalAmount: list.reduce((acc, s) => acc + s.amount, 0),
      helperCount: new Set(list.map((s) => s.helperId)).size,
      pendingAmount: list.filter((s) => s.status === "PENDING").reduce((acc, s) => acc + s.amount, 0),
      approvedAmount: list.filter((s) => s.status === "APPROVED").reduce((acc, s) => acc + s.amount, 0),
    };

    return { items, pageInfo: { nextCursor, hasMore }, summary };
  }

  async getSettlement(id: string): Promise<Settlement | null> {
    const s = this.settlements.get(id);
    if (!s) return null;
    const h = this.helpers.get(s.helperId);
    return {
      id: s.id,
      month: s.month,
      helper: { id: h?.id ?? s.helperId, name: h?.name ?? "알 수 없음" },
      activityCount: s.activityCount,
      unitPrice: s.unitPrice,
      amount: s.amount,
      status: s.status,
      approvedAt: s.approvedAt ?? null,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  async calculateSettlements(monthStr: string): Promise<CalculateSettlementsResponse> {
    parseYearMonth(monthStr);
    const settings = await this.getSettings();
    if (!settings.activityUnitPrice) {
      throw new AppError(409, "CONFLICT", "Activity unit price not configured", "BUDGET_NOT_CONFIGURED");
    }

    const unitPrice = settings.activityUnitPrice;

    // Count approved logs per helper for this month
    const helperCounts = new Map<string, number>();
    for (const log of this.activityLogs.values()) {
      if (log.activityDate.startsWith(monthStr) && log.status === "APPROVED") {
        helperCounts.set(log.helperId, (helperCounts.get(log.helperId) ?? 0) + 1);
      }
    }

    let createdCount = 0;
    let updatedPendingCount = 0;
    let skippedApprovedCount = 0;
    const resultSettlements: Settlement[] = [];

    for (const [helperId, count] of helperCounts.entries()) {
      const existing = [...this.settlements.values()].find(
        (s) => s.helperId === helperId && s.month === monthStr,
      );

      const now = new Date().toISOString();
      if (!existing) {
        const id = randomUUID();
        const rec = {
          id,
          month: monthStr,
          helperId,
          activityCount: count,
          unitPrice,
          amount: count * unitPrice,
          status: "PENDING",
          approvedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.settlements.set(id, rec);
        createdCount++;
        resultSettlements.push((await this.getSettlement(id))!);
      } else if (existing.status === "PENDING") {
        existing.activityCount = count;
        existing.unitPrice = unitPrice;
        existing.amount = count * unitPrice;
        existing.updatedAt = now;
        updatedPendingCount++;
        resultSettlements.push((await this.getSettlement(existing.id))!);
      } else {
        skippedApprovedCount++;
        resultSettlements.push((await this.getSettlement(existing.id))!);
      }
    }

    return {
      month: monthStr,
      createdCount,
      updatedPendingCount,
      skippedApprovedCount,
      settlements: resultSettlements,
    };
  }

  async approveSettlement(id: string, _adminUserId?: string): Promise<Settlement> {
    const s = this.settlements.get(id);
    if (!s) {
      throw new AppError(404, "NOT_FOUND", "Settlement not found");
    }
    if (s.status !== "PENDING") {
      throw new AppError(409, "CONFLICT", "Settlement is not pending", "SETTLEMENT_NOT_PENDING");
    }

    s.status = "APPROVED";
    s.approvedAt = new Date().toISOString();
    s.updatedAt = new Date().toISOString();
    return (await this.getSettlement(id))!;
  }

  async cancelSettlement(id: string, _adminUserId?: string): Promise<Settlement> {
    const s = this.settlements.get(id);
    if (!s) {
      throw new AppError(404, "NOT_FOUND", "Settlement not found");
    }
    if (s.status !== "APPROVED") {
      throw new AppError(409, "CONFLICT", "Only approved settlements can be cancelled");
    }

    // Check balance reversal
    const helperId = s.helperId;
    let totalApproved = 0;
    for (const other of this.settlements.values()) {
      if (other.helperId === helperId && other.status === "APPROVED") {
        totalApproved += other.amount;
      }
    }
    let totalPaid = 0;
    for (const w of this.withdrawals.values()) {
      if (w.helperId === helperId && w.status === "PAID") {
        totalPaid += w.amount;
      }
    }

    if (totalApproved - s.amount < totalPaid) {
      throw new AppError(
        409,
        "CONFLICT",
        "Settlement reversal would make helper balance negative",
        "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
      );
    }

    s.status = "CANCELLED";
    s.updatedAt = new Date().toISOString();
    return (await this.getSettlement(id))!;
  }

  // Withdrawals
  async createWithdrawalDirect(input: any): Promise<Withdrawal> {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const rec = {
      id,
      helperId: input.helperId,
      amount: input.amount,
      status: input.status ?? "REQUESTED",
      rejectionReason: null,
      requestedAt: input.requestedAt ?? now,
      paidAt: null,
      rejectedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.withdrawals.set(id, rec);
    return (await this.getWithdrawal(id))!;
  }

  async listWithdrawals(query: WithdrawalQuery): Promise<{ items: Withdrawal[]; pageInfo: PageInfo }> {
    let list = [...this.withdrawals.values()];
    if (query.month) {
      list = list.filter((w) => w.requestedAt.startsWith(query.month!));
    }
    if (query.status) {
      list = list.filter((w) => w.status === query.status);
    }
    if (query.helperId) {
      list = list.filter((w) => w.helperId === query.helperId);
    }

    list.sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());

    const limit = query.limit ?? 20;
    const startIndex = query.cursor ? list.findIndex((w) => w.id === query.cursor) + 1 : 0;
    const paged = list.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < list.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const items: Withdrawal[] = paged.map((w) => {
      const h = this.helpers.get(w.helperId);
      return {
        id: w.id,
        helper: { id: h?.id ?? w.helperId, name: h?.name ?? "알 수 없음" },
        amount: w.amount,
        status: w.status,
        rejectionReason: w.rejectionReason ?? null,
        requestedAt: w.requestedAt,
        paidAt: w.paidAt ?? null,
        rejectedAt: w.rejectedAt ?? null,
      };
    });

    return { items, pageInfo: { nextCursor, hasMore } };
  }

  async getWithdrawal(id: string): Promise<Withdrawal | null> {
    const w = this.withdrawals.get(id);
    if (!w) return null;
    const h = this.helpers.get(w.helperId);
    return {
      id: w.id,
      helper: { id: h?.id ?? w.helperId, name: h?.name ?? "알 수 없음" },
      amount: w.amount,
      status: w.status,
      rejectionReason: w.rejectionReason ?? null,
      requestedAt: w.requestedAt,
      paidAt: w.paidAt ?? null,
      rejectedAt: w.rejectedAt ?? null,
    };
  }

  async markWithdrawalPaid(id: string, paidAt?: string, _adminUserId?: string): Promise<Withdrawal> {
    const w = this.withdrawals.get(id);
    if (!w) {
      throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    }
    if (w.status !== "REQUESTED") {
      throw new AppError(409, "CONFLICT", "Withdrawal is not requested", "WITHDRAWAL_NOT_REQUESTED");
    }

    w.status = "PAID";
    w.paidAt = paidAt ?? new Date().toISOString();
    w.updatedAt = new Date().toISOString();
    return (await this.getWithdrawal(id))!;
  }

  async rejectWithdrawal(id: string, reason: string, _adminUserId?: string): Promise<Withdrawal> {
    const w = this.withdrawals.get(id);
    if (!w) {
      throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    }
    if (w.status !== "REQUESTED") {
      throw new AppError(409, "CONFLICT", "Withdrawal is not requested", "WITHDRAWAL_NOT_REQUESTED");
    }
    if (!reason || reason.trim().length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Rejection reason is required");
    }

    w.status = "REJECTED";
    w.rejectionReason = reason;
    w.rejectedAt = new Date().toISOString();
    w.updatedAt = new Date().toISOString();
    return (await this.getWithdrawal(id))!;
  }
}

// =========================================================================
// Prisma Repository Implementation
// =========================================================================

export class PrismaAdminRepository implements AdminRepository {
  constructor(private readonly prisma: DaroriPrismaClient) {}

  async getSettings(): Promise<AdminSettings> {
    const s = await this.prisma.systemSettings.findUnique({ where: { id: "singleton" } });
    if (!s) {
      return {
        activityUnitPrice: null,
        totalBudget: null,
        monthlyBudget: null,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      activityUnitPrice: s.activityUnitPrice ?? null,
      totalBudget: s.totalBudget ?? null,
      monthlyBudget: s.monthlyBudget ?? null,
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async updateSettings(input: UpdateAdminSettingsRequest): Promise<AdminSettings> {
    const s = await this.prisma.systemSettings.upsert({
      where: { id: "singleton" },
      update: {
        activityUnitPrice: input.activityUnitPrice,
        totalBudget: input.totalBudget ?? null,
        monthlyBudget: input.monthlyBudget ?? null,
      },
      create: {
        id: "singleton",
        activityUnitPrice: input.activityUnitPrice,
        totalBudget: input.totalBudget ?? null,
        monthlyBudget: input.monthlyBudget ?? null,
      },
    });
    return {
      activityUnitPrice: s.activityUnitPrice ?? null,
      totalBudget: s.totalBudget ?? null,
      monthlyBudget: s.monthlyBudget ?? null,
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async getBudgetDashboard(monthStr?: string): Promise<AdminBudgetDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const { year, month: mNum } = parseYearMonth(month);
    const settings = await this.getSettings();

    const pendingReviewCount = await this.prisma.activityLog.count({
      where: { status: "PENDING_REVIEW" },
    });

    const paidWithdrawalsAggregate = await this.prisma.withdrawal.aggregate({
      _sum: { amount: true },
      where: { status: "PAID" },
    });
    const paidWithdrawalAmount = paidWithdrawalsAggregate._sum.amount ?? 0;

    const approvedSettlementsAggregate = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { status: "APPROVED" },
    });
    const approvedSettlementTotal = approvedSettlementsAggregate._sum.amount ?? 0;
    const approvedUnpaidSettlementAmount = Math.max(0, approvedSettlementTotal - paidWithdrawalAmount);

    const pendingSettlementsAggregate = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { status: "PENDING" },
    });
    const pendingSettlementAmount = pendingSettlementsAggregate._sum.amount ?? 0;

    const monthlyApprovedSettlementAggregate = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { year, month: mNum, status: "APPROVED" },
    });
    const monthlyApprovedSettlementAmount = monthlyApprovedSettlementAggregate._sum.amount ?? 0;

    const monthlyPendingSettlementAggregate = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { year, month: mNum, status: "PENDING" },
    });
    const monthlyPendingSettlementAmount = monthlyPendingSettlementAggregate._sum.amount ?? 0;

    const totalBudget = settings.totalBudget ?? null;
    const monthlyBudget = settings.monthlyBudget ?? null;
    const unitPrice = settings.activityUnitPrice ?? null;

    const overallRemaining = totalBudget !== null ? totalBudget - (paidWithdrawalAmount + approvedUnpaidSettlementAmount) : null;
    const overallUsageRate = totalBudget && totalBudget > 0 ? (paidWithdrawalAmount + approvedUnpaidSettlementAmount) / totalBudget : null;

    const monthlyRemaining = monthlyBudget !== null ? monthlyBudget - monthlyApprovedSettlementAmount : null;
    const monthlyUsageRate = monthlyBudget && monthlyBudget > 0 ? monthlyApprovedSettlementAmount / monthlyBudget : null;

    const totalApprovedCount = await this.prisma.activityLog.count({ where: { status: "APPROVED" } });
    const avgPayment = totalApprovedCount > 0 && unitPrice ? unitPrice : unitPrice;
    const estimatedRemainingCount =
      overallRemaining !== null && avgPayment && avgPayment > 0 ? Math.floor(overallRemaining / avgPayment) : null;

    const estimatedMonthlyActivityCost = unitPrice !== null ? pendingReviewCount * unitPrice : null;

    return {
      month,
      pendingReviewCount,
      activityUnitPrice: unitPrice,
      estimatedMonthlyActivityCost,
      overall: {
        totalBudget,
        paidWithdrawalAmount,
        approvedUnpaidSettlementAmount,
        pendingSettlementAmount,
        usageRate: overallUsageRate !== null ? Number(overallUsageRate.toFixed(4)) : null,
        remainingBudget: overallRemaining,
        averageActivityPayment: avgPayment,
        estimatedRemainingActivityCount: estimatedRemainingCount,
      },
      monthly: {
        monthlyBudget,
        approvedSettlementAmount: monthlyApprovedSettlementAmount,
        pendingSettlementAmount: monthlyPendingSettlementAmount,
        remainingBudget: monthlyRemaining,
        usageRate: monthlyUsageRate !== null ? Number(monthlyUsageRate.toFixed(4)) : null,
      },
    };
  }

  async getHelpersDashboard(monthStr?: string): Promise<AdminHelpersDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const activeHelpers = await this.prisma.helperProfile.findMany({
      where: { helperStatus: "ACTIVE" },
      include: {
        user: true,
        serviceRegions: true,
      },
    });

    const helperPayments = await Promise.all(
      activeHelpers.map(async (h) => (await this.getHelper(h.id, month))!),
    );

    const recipients = await this.prisma.recipient.findMany({
      where: { archivedAt: null },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
        },
      },
    });

    const regionsSet = new Set<string>();
    for (const h of activeHelpers) {
      if (h.residenceRegion) regionsSet.add(h.residenceRegion);
      for (const r of h.serviceRegions) regionsSet.add(r.region);
    }
    for (const rec of recipients) {
      if (rec.region) regionsSet.add(rec.region);
    }

    const { year, month: mNum } = parseYearMonth(month);
    const startDate = new Date(Date.UTC(year, mNum - 1, 1));
    const endDate = new Date(Date.UTC(year, mNum, 1));

    const regions = await Promise.all(
      [...regionsSet].sort().map(async (region) => {
        const regionActiveHelpers = activeHelpers.filter(
          (h) => h.residenceRegion === region || h.serviceRegions.some((r) => r.region === region),
        );
        const regionRecipients = recipients.filter((rec) => rec.region === region);
        const assignedCount = regionRecipients.filter((rec) => rec.assignments.length > 0).length;

        const monthlyActivityCount = await this.prisma.activityLog.count({
          where: {
            recipient: { region },
            activityDate: { gte: startDate, lt: endDate },
          },
        });

        const isUnderstaffed =
          regionRecipients.length > 0 &&
          (regionActiveHelpers.length === 0 || regionRecipients.length / regionActiveHelpers.length >= 3);

        return {
          region,
          activeHelperCount: regionActiveHelpers.length,
          assignedHelperCount: assignedCount,
          recipientCount: regionRecipients.length,
          monthlyActivityCount,
          isUnderstaffed,
        };
      }),
    );

    return {
      month,
      activeHelperCount: activeHelpers.length,
      helperPayments,
      regions,
    };
  }

  async getRecipientsDashboard(monthStr?: string): Promise<AdminRecipientsDashboardResponse> {
    const month = monthStr ?? getCurrentMonthSeoul();
    const { year, month: mNum } = parseYearMonth(month);
    const startDate = new Date(Date.UTC(year, mNum - 1, 1));
    const endDate = new Date(Date.UTC(year, mNum, 1));

    const total = await this.prisma.recipient.count({ where: { archivedAt: null } });
    const elderly = await this.prisma.recipient.count({ where: { type: "ELDERLY", archivedAt: null } });
    const child = await this.prisma.recipient.count({ where: { type: "CHILD", archivedAt: null } });

    const submitted = await this.prisma.activityLog.count({
      where: { activityDate: { gte: startDate, lt: endDate } },
    });
    const approved = await this.prisma.activityLog.count({
      where: { activityDate: { gte: startDate, lt: endDate }, status: "APPROVED" },
    });

    const activityTrend = [];
    for (let i = 5; i >= 0; i--) {
      let targetMonth = mNum - i;
      let targetYear = year;
      while (targetMonth <= 0) {
        targetMonth += 12;
        targetYear -= 1;
      }
      const mStr = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;
      const mStart = new Date(Date.UTC(targetYear, targetMonth - 1, 1));
      const mEnd = new Date(Date.UTC(targetYear, targetMonth, 1));

      const sub = await this.prisma.activityLog.count({
        where: { activityDate: { gte: mStart, lt: mEnd } },
      });
      const app = await this.prisma.activityLog.count({
        where: { activityDate: { gte: mStart, lt: mEnd }, status: "APPROVED" },
      });
      activityTrend.push({
        month: mStr,
        submittedCount: sub,
        approvedCount: app,
      });
    }

    const recipients = await this.prisma.recipient.findMany({
      where: { archivedAt: null },
    });
    const activeHelpers = await this.prisma.helperProfile.findMany({
      where: { helperStatus: "ACTIVE" },
      include: { serviceRegions: true },
    });

    const regionsSet = new Set<string>();
    for (const r of recipients) {
      if (r.region) regionsSet.add(r.region);
    }
    for (const h of activeHelpers) {
      if (h.residenceRegion) regionsSet.add(h.residenceRegion);
      for (const s of h.serviceRegions) regionsSet.add(s.region);
    }

    const regions = await Promise.all(
      [...regionsSet].sort().map(async (region) => {
        const regionRecipients = recipients.filter((r) => r.region === region);
        const regionHelpers = activeHelpers.filter(
          (h) => h.residenceRegion === region || h.serviceRegions.some((s) => s.region === region),
        );
        const monthlyCount = await this.prisma.activityLog.count({
          where: {
            recipient: { region },
            activityDate: { gte: startDate, lt: endDate },
          },
        });

        const isUnderstaffed =
          regionRecipients.length > 0 &&
          (regionHelpers.length === 0 || regionRecipients.length / regionHelpers.length >= 3);

        return {
          region,
          recipientCount: regionRecipients.length,
          monthlyActivityCount: monthlyCount,
          activeHelperCount: regionHelpers.length,
          isUnderstaffed,
        };
      }),
    );

    return {
      month,
      recipientCounts: { total, elderly, child },
      monthlyActivity: { total: submitted, submitted, approved },
      activityTrend,
      regions,
    };
  }

  // Recipients
  async listRecipients(query: AdminRecipientQuery): Promise<{ items: AdminRecipient[]; pageInfo: PageInfo }> {
    const where: any = {};
    if (!query.includeArchived) {
      where.archivedAt = null;
    }
    if (query.type) {
      where.type = query.type;
    }
    if (query.unassignedOnly) {
      where.assignments = {
        none: { status: "ACTIVE", activeTo: null },
      };
    }
    if (query.helperId) {
      where.assignments = {
        some: { helperId: query.helperId, status: "ACTIVE", activeTo: null },
      };
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: "insensitive" } },
        { region: { contains: query.search, mode: "insensitive" } },
        {
          assignments: {
            some: {
              status: "ACTIVE",
              activeTo: null,
              helper: {
                OR: [
                  { name: { contains: query.search, mode: "insensitive" } },
                  { user: { name: { contains: query.search, mode: "insensitive" } } },
                ],
              },
            },
          },
        },
      ];
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.recipient.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { createdAt: "desc" },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
          include: { helper: { include: { user: true } } },
        },
      },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    return {
      items: paged.map((r) => {
        const activeAssignment = r.assignments[0];
        const assignedHelper = activeAssignment
          ? {
              id: activeAssignment.helper.id,
              name: activeAssignment.helper.name ?? activeAssignment.helper.user?.name ?? "알 수 없음",
            }
          : null;
        return {
          id: r.id,
          name: r.name,
          type: r.type,
          age: r.type === "CHILD" ? (r.age ?? null) : null,
          region: r.region,
          address: r.address ?? null,
          phone: r.phone ?? null,
          careNeeds: r.careNeeds ?? null,
          assignedHelper,
          account: {
            isLinked: !!r.requesterUserId,
            ...(r.requesterUserId ? { userId: r.requesterUserId } : {}),
          },
          isArchived: !!r.archivedAt,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        };
      }),
      pageInfo: { nextCursor, hasMore },
    };
  }

  async getRecipient(id: string): Promise<AdminRecipientDetail | null> {
    const r = await this.prisma.recipient.findUnique({
      where: { id },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
          include: { helper: { include: { user: true } } },
        },
      },
    });
    if (!r) return null;

    const activeAssignment = r.assignments[0];
    const assignedHelper = activeAssignment
      ? {
          id: activeAssignment.helper.id,
          name: activeAssignment.helper.name ?? activeAssignment.helper.user?.name ?? "알 수 없음",
        }
      : null;

    const assignment = activeAssignment
      ? {
          id: activeAssignment.id,
          helperId: activeAssignment.helperId,
          status: activeAssignment.status,
          activeFrom: activeAssignment.activeFrom.toISOString(),
          activeTo: activeAssignment.activeTo ? activeAssignment.activeTo.toISOString() : null,
          createdAt: activeAssignment.createdAt.toISOString(),
        }
      : null;

    return {
      id: r.id,
      name: r.name,
      type: r.type,
      age: r.type === "CHILD" ? (r.age ?? null) : null,
      region: r.region,
      address: r.address ?? null,
      phone: r.phone ?? null,
      careNeeds: r.careNeeds ?? null,
      assignedHelper,
      account: {
        isLinked: !!r.requesterUserId,
        ...(r.requesterUserId ? { userId: r.requesterUserId } : {}),
      },
      isArchived: !!r.archivedAt,
      assignment,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async createRecipient(input: CreateAdminRecipientRequest): Promise<AdminRecipient> {
    const parsed = CreateAdminRecipientRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid recipient creation input");
    }

    const r = await this.prisma.recipient.create({
      data: {
        name: input.name,
        type: input.type,
        region: input.region,
        age: input.type === "CHILD" ? (input.age ?? null) : null,
        address: input.address ?? null,
        phone: input.phone ?? null,
        careNeeds: input.careNeeds ?? null,
      },
    });

    return {
      id: r.id,
      name: r.name,
      type: r.type,
      age: r.type === "CHILD" ? (r.age ?? null) : null,
      region: r.region,
      address: r.address ?? null,
      phone: r.phone ?? null,
      careNeeds: r.careNeeds ?? null,
      assignedHelper: null,
      account: { isLinked: false },
      isArchived: false,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async updateRecipient(id: string, input: UpdateAdminRecipientRequest): Promise<AdminRecipient> {
    const parsed = UpdateAdminRecipientRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid recipient update input");
    }

    const existing = await this.prisma.recipient.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    const updated = await this.prisma.recipient.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.careNeeds !== undefined ? { careNeeds: input.careNeeds } : {}),
        age: (input.type ?? existing.type) === "CHILD" ? (input.age !== undefined ? input.age : existing.age) : null,
      },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
          include: { helper: { include: { user: true } } },
        },
      },
    });

    const activeAssignment = updated.assignments[0];
    const assignedHelper = activeAssignment
      ? {
          id: activeAssignment.helper.id,
          name: activeAssignment.helper.name ?? activeAssignment.helper.user?.name ?? "알 수 없음",
        }
      : null;

    return {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      age: updated.type === "CHILD" ? (updated.age ?? null) : null,
      region: updated.region,
      address: updated.address ?? null,
      phone: updated.phone ?? null,
      careNeeds: updated.careNeeds ?? null,
      assignedHelper,
      account: {
        isLinked: !!updated.requesterUserId,
        ...(updated.requesterUserId ? { userId: updated.requesterUserId } : {}),
      },
      isArchived: !!updated.archivedAt,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async archiveRecipient(id: string): Promise<AdminRecipient> {
    const existing = await this.prisma.recipient.findUnique({
      where: { id },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
        },
      },
    });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }
    if (existing.assignments.length > 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Cannot archive recipient with active helper assignment",
        "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
      );
    }

    const updated = await this.prisma.recipient.update({
      where: { id },
      data: { archivedAt: new Date() },
    });

    return {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      age: updated.type === "CHILD" ? (updated.age ?? null) : null,
      region: updated.region,
      address: updated.address ?? null,
      phone: updated.phone ?? null,
      careNeeds: updated.careNeeds ?? null,
      assignedHelper: null,
      account: {
        isLinked: !!updated.requesterUserId,
        ...(updated.requesterUserId ? { userId: updated.requesterUserId } : {}),
      },
      isArchived: true,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async restoreRecipient(id: string): Promise<AdminRecipient> {
    const existing = await this.prisma.recipient.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    const updated = await this.prisma.recipient.update({
      where: { id },
      data: { archivedAt: null },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
          include: { helper: { include: { user: true } } },
        },
      },
    });

    const activeAssignment = updated.assignments[0];
    const assignedHelper = activeAssignment
      ? {
          id: activeAssignment.helper.id,
          name: activeAssignment.helper.name ?? activeAssignment.helper.user?.name ?? "알 수 없음",
        }
      : null;

    return {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      age: updated.type === "CHILD" ? (updated.age ?? null) : null,
      region: updated.region,
      address: updated.address ?? null,
      phone: updated.phone ?? null,
      careNeeds: updated.careNeeds ?? null,
      assignedHelper,
      account: {
        isLinked: !!updated.requesterUserId,
        ...(updated.requesterUserId ? { userId: updated.requesterUserId } : {}),
      },
      isArchived: false,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async assignHelper(recipientId: string, input: AssignHelperRequest): Promise<AdminRecipientDetail> {
    const recipient = await this.prisma.recipient.findUnique({
      where: { id: recipientId },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
        },
      },
    });
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }
    if (recipient.archivedAt) {
      throw new AppError(409, "CONFLICT", "Recipient is archived", "RECIPIENT_ARCHIVED");
    }

    const activeAssignment = recipient.assignments[0];
    if (activeAssignment && activeAssignment.helperId === input.helperId) {
      return (await this.getRecipient(recipientId))!;
    }

    const helper = await this.prisma.helperProfile.findUnique({
      where: { id: input.helperId },
    });
    if (!helper || helper.helperStatus !== "ACTIVE") {
      throw new AppError(409, "CONFLICT", "Helper is not eligible for assignment", "HELPER_NOT_ELIGIBLE");
    }

    if (activeAssignment) {
      await this.prisma.careAssignment.update({
        where: { id: activeAssignment.id },
        data: {
          status: "ENDED",
          activeTo: new Date(),
        },
      });
    }

    await this.prisma.careAssignment.create({
      data: {
        recipientId,
        helperId: input.helperId,
        status: "ACTIVE",
        activeFrom: input.activeFrom ? new Date(input.activeFrom) : new Date(),
      },
    });

    return (await this.getRecipient(recipientId))!;
  }

  async unassignHelper(recipientId: string, input: UnassignHelperRequest): Promise<AdminRecipientDetail> {
    const recipient = await this.prisma.recipient.findUnique({
      where: { id: recipientId },
    });
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }

    await this.prisma.careAssignment.updateMany({
      where: { recipientId, status: "ACTIVE", activeTo: null },
      data: {
        status: "ENDED",
        activeTo: input.activeTo ? new Date(input.activeTo) : new Date(),
      },
    });

    return (await this.getRecipient(recipientId))!;
  }

  async createRecipientHelpRequest(
    recipientId: string,
    input: CreateAdminRecipientHelpRequest,
  ): Promise<AdminRequestListItem> {
    const recipient = await this.prisma.recipient.findUnique({
      where: { id: recipientId },
      include: {
        assignments: {
          where: { status: "ACTIVE", activeTo: null },
          include: { helper: { include: { user: true } } },
        },
      },
    });
    if (!recipient) {
      throw new AppError(404, "NOT_FOUND", "Recipient not found");
    }
    if (recipient.archivedAt) {
      throw new AppError(409, "CONFLICT", "Recipient is archived", "RECIPIENT_ARCHIVED");
    }

    const activeAssignment = recipient.assignments[0];
    const helperId = activeAssignment?.helperId ?? null;

    // We also need a requesterUserId for HelpRequest foreign key
    const requesterUserId = recipient.requesterUserId ?? (await this.prisma.user.findFirst({ where: { role: "ADMIN" } }))!.id;

    const request = await this.prisma.helpRequest.create({
      data: {
        recipientId,
        requesterUserId,
        helperId,
        careType: input.careType,
        status: "REQUESTED",
        requestedFor: new Date(input.requestedFor),
        exactTimeRequired: input.exactTimeRequired ?? false,
        notes: input.notes ?? null,
      },
      include: {
        recipient: true,
        helperProfile: { include: { user: true } },
      },
    });

    const h = request.helperProfile;

    return {
      id: request.id,
      status: request.status,
      careType: request.careType,
      requestedFor: request.requestedFor.toISOString(),
      exactTimeRequired: request.exactTimeRequired,
      recipient: {
        id: recipient.id,
        name: recipient.name,
        region: recipient.region,
      },
      helper: h ? { id: h.id, name: h.name ?? h.user?.name ?? "알 수 없음" } : null,
      createdBy: "ADMIN",
      createdAt: request.createdAt.toISOString(),
    };
  }

  // Helpers
  async listHelpers(query: AdminHelperQuery): Promise<AdminHelpersListResponse> {
    const where: any = {};
    if (query.status) {
      where.helperStatus = query.status;
    }
    if (query.region) {
      where.OR = [
        { residenceRegion: query.region },
        { serviceRegions: { some: { region: query.region } } },
      ];
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: "insensitive" } },
        { email: { contains: query.search, mode: "insensitive" } },
        { user: { name: { contains: query.search, mode: "insensitive" } } },
        { user: { email: { contains: query.search, mode: "insensitive" } } },
        { residenceRegion: { contains: query.search, mode: "insensitive" } },
        { serviceRegions: { some: { region: { contains: query.search, mode: "insensitive" } } } },
      ];
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.helperProfile.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { createdAt: "desc" },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const mapped = await Promise.all(paged.map(async (h) => (await this.getHelper(h.id, query.month))!));

    const allHelpers = await this.prisma.helperProfile.findMany({ where });
    const allMapped = await Promise.all(allHelpers.map(async (h) => (await this.getHelper(h.id, query.month))!));

    const summary = {
      totalHelpers: allHelpers.length,
      activeHelpers: allHelpers.filter((h) => h.helperStatus === "ACTIVE").length,
      totalAssignedRecipients: allMapped.reduce((acc, h) => acc + h.assignedRecipientCount, 0),
      totalMonthlyActivities: allMapped.reduce((acc, h) => acc + h.monthlyActivityCount, 0),
      totalApprovedSettlementAmount: allMapped.reduce((acc, h) => acc + h.approvedSettlementAmount, 0),
      totalPaidWithdrawalAmount: allMapped.reduce((acc, h) => acc + h.paidWithdrawalAmount, 0),
      totalWithdrawableBalance: allMapped.reduce((acc, h) => acc + h.withdrawableBalance, 0),
    };

    return {
      items: mapped,
      pageInfo: { nextCursor, hasMore },
      summary,
    };
  }

  async getHelper(id: string, monthStr?: string): Promise<AdminHelper | null> {
    const h = await this.prisma.helperProfile.findUnique({
      where: { id },
      include: {
        user: true,
        serviceRegions: true,
        assignments: { where: { status: "ACTIVE", activeTo: null } },
      },
    });
    if (!h) return null;

    const month = monthStr ?? getCurrentMonthSeoul();
    const { year, month: mNum } = parseYearMonth(month);
    const startDate = new Date(Date.UTC(year, mNum - 1, 1));
    const endDate = new Date(Date.UTC(year, mNum, 1));

    const monthlyActivityCount = await this.prisma.activityLog.count({
      where: {
        helperId: id,
        status: "APPROVED",
        activityDate: { gte: startDate, lt: endDate },
      },
    });

    const lifetimeActivityCount = await this.prisma.activityLog.count({
      where: { helperId: id, status: "APPROVED" },
    });

    const approvedSettlements = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { helperId: id, status: "APPROVED" },
    });
    const approvedSettlementAmount = approvedSettlements._sum.amount ?? 0;

    const paidWithdrawals = await this.prisma.withdrawal.aggregate({
      _sum: { amount: true },
      where: { helperId: id, status: "PAID" },
    });
    const paidWithdrawalAmount = paidWithdrawals._sum.amount ?? 0;

    const withdrawableBalance = Math.max(0, approvedSettlementAmount - paidWithdrawalAmount);

    return {
      id: h.id,
      name: h.name ?? h.user?.name ?? "알 수 없음",
      email: h.email ?? h.user?.email ?? null,
      phone: h.phone ?? h.user?.phone ?? "",
      status: h.helperStatus,
      residenceRegion: h.residenceRegion ?? "",
      serviceRegions: h.serviceRegions.map((r) => r.region),
      hasVehicle: h.hasVehicle,
      assignedRecipientCount: h.assignments.length,
      monthlyActivityCount,
      lifetimeActivityCount,
      approvedSettlementAmount,
      paidWithdrawalAmount,
      withdrawableBalance,
      educationCompletedAt: h.educationCompletedAt ? h.educationCompletedAt.toISOString() : null,
      approvedAt: h.approvedAt ? h.approvedAt.toISOString() : null,
    };
  }

  async createHelper(input: CreateAdminHelperRequest): Promise<AdminHelper> {
    const parsed = CreateAdminHelperRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid helper creation input");
    }

    const h = await this.prisma.helperProfile.create({
      data: {
        name: input.name,
        phone: input.phone,
        email: input.email ?? null,
        residenceRegion: input.residenceRegion,
        hasVehicle: input.hasVehicle ?? false,
        helperStatus: "APPLIED",
        serviceRegions: {
          create: input.serviceRegions.map((region) => ({ region })),
        },
      },
    });

    return (await this.getHelper(h.id))!;
  }

  async updateHelper(id: string, input: UpdateAdminHelperRequest): Promise<AdminHelper> {
    const parsed = UpdateAdminHelperRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid helper update input");
    }

    const existing = await this.prisma.helperProfile.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }

    await this.prisma.helperProfile.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.residenceRegion !== undefined ? { residenceRegion: input.residenceRegion } : {}),
        ...(input.hasVehicle !== undefined ? { hasVehicle: input.hasVehicle } : {}),
      },
    });

    if (input.serviceRegions) {
      await this.prisma.helperServiceRegion.deleteMany({ where: { helperId: id } });
      await this.prisma.helperServiceRegion.createMany({
        data: input.serviceRegions.map((region) => ({ helperId: id, region })),
      });
    }

    return (await this.getHelper(id))!;
  }

  async completeEducation(id: string): Promise<AdminHelper> {
    const existing = await this.prisma.helperProfile.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.helperStatus !== "APPLIED") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    await this.prisma.helperProfile.update({
      where: { id },
      data: {
        helperStatus: "EDUCATED",
        educationCompletedAt: new Date(),
      },
    });

    return (await this.getHelper(id))!;
  }

  async activateHelper(id: string): Promise<AdminHelper> {
    const existing = await this.prisma.helperProfile.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.helperStatus !== "EDUCATED" && existing.helperStatus !== "INACTIVE") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    await this.prisma.helperProfile.update({
      where: { id },
      data: {
        helperStatus: "ACTIVE",
        approvedAt: existing.approvedAt ?? new Date(),
      },
    });

    return (await this.getHelper(id))!;
  }

  async deactivateHelper(id: string, _reason?: string): Promise<AdminHelper> {
    const existing = await this.prisma.helperProfile.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Helper not found");
    }
    if (existing.helperStatus !== "ACTIVE") {
      throw new AppError(
        409,
        "CONFLICT",
        "Invalid helper status transition",
        "INVALID_HELPER_STATUS_TRANSITION",
      );
    }

    const activeAssignments = await this.prisma.careAssignment.count({
      where: { helperId: id, status: "ACTIVE", activeTo: null },
    });
    const activeRequests = await this.prisma.helpRequest.count({
      where: { helperId: id, status: { in: ["REQUESTED", "PROPOSED", "CONFIRMED"] } },
    });

    if (activeAssignments > 0 || activeRequests > 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Cannot deactivate helper with active assignments or requests",
        "ACTIVE_HELPER_WORK_EXISTS",
      );
    }

    await this.prisma.helperProfile.update({
      where: { id },
      data: { helperStatus: "INACTIVE" },
    });

    return (await this.getHelper(id))!;
  }

  // Requests
  async listRequests(query: AdminRequestQuery): Promise<{ items: AdminRequestListItem[]; pageInfo: PageInfo }> {
    const where: any = {};
    if (query.recipientId) {
      where.recipientId = query.recipientId;
    }
    if (query.helperId) {
      where.helperId = query.helperId;
    }
    if (query.status) {
      where.status = { in: query.status.split(",") };
    }
    if (query.from || query.to) {
      where.requestedFor = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    if (query.region) {
      where.recipient = { region: query.region };
    }
    if (query.search) {
      where.OR = [
        { recipient: { name: { contains: query.search, mode: "insensitive" } } },
        { helperProfile: { name: { contains: query.search, mode: "insensitive" } } },
        { helperProfile: { user: { name: { contains: query.search, mode: "insensitive" } } } },
        { notes: { contains: query.search, mode: "insensitive" } },
      ];
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.helpRequest.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { requestedFor: "desc" },
      include: {
        recipient: true,
        helperProfile: { include: { user: true } },
      },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    return {
      items: paged.map((r) => {
        const h = r.helperProfile;
        return {
          id: r.id,
          status: r.status,
          careType: r.careType,
          requestedFor: r.requestedFor.toISOString(),
          exactTimeRequired: r.exactTimeRequired,
          recipient: {
            id: r.recipient.id,
            name: r.recipient.name,
            region: r.recipient.region,
          },
          helper: h ? { id: h.id, name: h.name ?? h.user?.name ?? "알 수 없음" } : null,
          createdBy: "ADMIN",
          createdAt: r.createdAt.toISOString(),
        };
      }),
      pageInfo: { nextCursor, hasMore },
    };
  }

  async getRequest(id: string): Promise<AdminRequestDetail | null> {
    const r = await this.prisma.helpRequest.findUnique({
      where: { id },
      include: {
        recipient: true,
        helperProfile: { include: { user: true } },
      },
    });
    if (!r) return null;

    const h = r.helperProfile;
    return {
      id: r.id,
      status: r.status,
      careType: r.careType,
      requestedFor: r.requestedFor.toISOString(),
      exactTimeRequired: r.exactTimeRequired,
      recipient: {
        id: r.recipient.id,
        name: r.recipient.name,
        region: r.recipient.region,
      },
      helper: h ? { id: h.id, name: h.name ?? h.user?.name ?? "알 수 없음" } : null,
      createdBy: "ADMIN",
      createdAt: r.createdAt.toISOString(),
      notes: r.notes ?? null,
      proposedFor: r.proposedFor ? r.proposedFor.toISOString() : null,
      confirmedFor: r.confirmedFor ? r.confirmedFor.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  // Activity Logs
  async listActivityLogs(query: AdminActivityLogQuery): Promise<{ items: AdminActivityLog[]; pageInfo: PageInfo }> {
    const where: any = {};
    if (query.month) {
      const { year, month: mNum } = parseYearMonth(query.month);
      where.activityDate = {
        gte: new Date(Date.UTC(year, mNum - 1, 1)),
        lt: new Date(Date.UTC(year, mNum, 1)),
      };
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.helperId) {
      where.helperId = query.helperId;
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.activityLog.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { activityDate: "desc" },
      include: {
        helper: { include: { user: true } },
        recipient: true,
        photos: true,
      },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    return {
      items: paged.map((l) => ({
        id: l.id,
        status: l.status,
        activityDate: l.activityDate.toISOString(),
        startTime: l.startTime.toISOString(),
        endTime: l.endTime.toISOString(),
        activityType: l.activityType,
        locationText: l.locationText ?? null,
        participantCount: l.participantCount ?? null,
        content: l.content,
        notes: l.notes ?? null,
        gpsDistanceMeters: l.gpsDistanceMeters ?? null,
        gpsStart:
          l.gpsStartLat && l.gpsStartLng && l.gpsStartAt
            ? {
                lat: Number(l.gpsStartLat),
                lng: Number(l.gpsStartLng),
                at: l.gpsStartAt.toISOString(),
              }
            : null,
        gpsEnd:
          l.gpsEndLat && l.gpsEndLng && l.gpsEndAt
            ? {
                lat: Number(l.gpsEndLat),
                lng: Number(l.gpsEndLng),
                at: l.gpsEndAt.toISOString(),
              }
            : null,
        isManual: l.isManual,
        photos: l.photos.map((p) => ({
          id: p.id,
          url: `https://storage.example.invalid/${p.storageKey}`,
          contentType: p.contentType,
          byteSize: p.byteSize,
        })),
        helper: { id: l.helper.id, name: l.helper.name ?? l.helper.user?.name ?? "알 수 없음" },
        recipient: { id: l.recipient.id, name: l.recipient.name },
        requestId: l.requestId,
        reviewNote: l.reviewNote ?? null,
        submittedAt: l.submittedAt ? l.submittedAt.toISOString() : null,
        reviewedAt: l.reviewedAt ? l.reviewedAt.toISOString() : null,
      })),
      pageInfo: { nextCursor, hasMore },
    };
  }

  async getActivityLog(id: string): Promise<AdminActivityLog | null> {
    const l = await this.prisma.activityLog.findUnique({
      where: { id },
      include: {
        helper: { include: { user: true } },
        recipient: true,
        photos: true,
      },
    });
    if (!l) return null;

    return {
      id: l.id,
      status: l.status,
      activityDate: l.activityDate.toISOString(),
      startTime: l.startTime.toISOString(),
      endTime: l.endTime.toISOString(),
      activityType: l.activityType,
      locationText: l.locationText ?? null,
      participantCount: l.participantCount ?? null,
      content: l.content,
      notes: l.notes ?? null,
      gpsDistanceMeters: l.gpsDistanceMeters ?? null,
      gpsStart:
        l.gpsStartLat && l.gpsStartLng && l.gpsStartAt
          ? {
              lat: Number(l.gpsStartLat),
              lng: Number(l.gpsStartLng),
              at: l.gpsStartAt.toISOString(),
            }
          : null,
      gpsEnd:
        l.gpsEndLat && l.gpsEndLng && l.gpsEndAt
          ? {
              lat: Number(l.gpsEndLat),
              lng: Number(l.gpsEndLng),
              at: l.gpsEndAt.toISOString(),
            }
          : null,
      isManual: l.isManual,
      photos: l.photos.map((p) => ({
        id: p.id,
        url: `https://storage.example.invalid/${p.storageKey}`,
        contentType: p.contentType,
        byteSize: p.byteSize,
      })),
      helper: { id: l.helper.id, name: l.helper.name ?? l.helper.user?.name ?? "알 수 없음" },
      recipient: { id: l.recipient.id, name: l.recipient.name },
      requestId: l.requestId,
      reviewNote: l.reviewNote ?? null,
      submittedAt: l.submittedAt ? l.submittedAt.toISOString() : null,
      reviewedAt: l.reviewedAt ? l.reviewedAt.toISOString() : null,
    };
  }

  async approveActivityLog(id: string, adminUserId?: string): Promise<AdminActivityLog> {
    const log = await this.prisma.activityLog.findUnique({ where: { id } });
    if (!log) {
      throw new AppError(404, "NOT_FOUND", "Activity log not found");
    }
    if (log.status !== "PENDING_REVIEW") {
      throw new AppError(
        409,
        "CONFLICT",
        "Activity log is not reviewable",
        "ACTIVITY_LOG_NOT_REVIEWABLE",
      );
    }

    await this.prisma.activityLog.update({
      where: { id },
      data: {
        status: "APPROVED",
        reviewedAt: new Date(),
        reviewedByUserId: adminUserId ?? null,
      },
    });

    return (await this.getActivityLog(id))!;
  }

  async rejectActivityLog(id: string, reason: string, adminUserId?: string): Promise<AdminActivityLog> {
    const log = await this.prisma.activityLog.findUnique({ where: { id } });
    if (!log) {
      throw new AppError(404, "NOT_FOUND", "Activity log not found");
    }
    if (log.status !== "PENDING_REVIEW") {
      throw new AppError(
        409,
        "CONFLICT",
        "Activity log is not reviewable",
        "ACTIVITY_LOG_NOT_REVIEWABLE",
      );
    }
    if (!reason || reason.trim().length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Rejection reason is required");
    }

    await this.prisma.activityLog.update({
      where: { id },
      data: {
        status: "REJECTED",
        reviewNote: reason,
        reviewedAt: new Date(),
        reviewedByUserId: adminUserId ?? null,
      },
    });

    return (await this.getActivityLog(id))!;
  }

  // Settlements
  async listSettlements(query: SettlementQuery): Promise<AdminSettlementsListResponse> {
    const { year, month: mNum } = parseYearMonth(query.month);
    const where: any = { year, month: mNum };
    if (query.status) {
      where.status = query.status;
    }
    if (query.helperId) {
      where.helperId = query.helperId;
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.monthlySettlement.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { createdAt: "desc" },
      include: { helper: { include: { user: true } } },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    const allSettlements = await this.prisma.monthlySettlement.findMany({ where });
    const summary = {
      totalAmount: allSettlements.reduce((acc, s) => acc + s.amount, 0),
      helperCount: new Set(allSettlements.map((s) => s.helperId)).size,
      pendingAmount: allSettlements.filter((s) => s.status === "PENDING").reduce((acc, s) => acc + s.amount, 0),
      approvedAmount: allSettlements.filter((s) => s.status === "APPROVED").reduce((acc, s) => acc + s.amount, 0),
    };

    return {
      items: paged.map((s) => ({
        id: s.id,
        month: `${s.year}-${String(s.month).padStart(2, "0")}`,
        helper: { id: s.helper.id, name: s.helper.name ?? s.helper.user?.name ?? "알 수 없음" },
        activityCount: s.activityCount,
        unitPrice: s.unitPrice,
        amount: s.amount,
        status: s.status,
        approvedAt: s.approvedAt ? s.approvedAt.toISOString() : null,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
      pageInfo: { nextCursor, hasMore },
      summary,
    };
  }

  async getSettlement(id: string): Promise<Settlement | null> {
    const s = await this.prisma.monthlySettlement.findUnique({
      where: { id },
      include: { helper: { include: { user: true } } },
    });
    if (!s) return null;

    return {
      id: s.id,
      month: `${s.year}-${String(s.month).padStart(2, "0")}`,
      helper: { id: s.helper.id, name: s.helper.name ?? s.helper.user?.name ?? "알 수 없음" },
      activityCount: s.activityCount,
      unitPrice: s.unitPrice,
      amount: s.amount,
      status: s.status,
      approvedAt: s.approvedAt ? s.approvedAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async calculateSettlements(monthStr: string): Promise<CalculateSettlementsResponse> {
    const { year, month: mNum } = parseYearMonth(monthStr);
    const settings = await this.getSettings();
    if (!settings.activityUnitPrice) {
      throw new AppError(409, "CONFLICT", "Activity unit price not configured", "BUDGET_NOT_CONFIGURED");
    }

    const unitPrice = settings.activityUnitPrice;
    const startDate = new Date(Date.UTC(year, mNum - 1, 1));
    const endDate = new Date(Date.UTC(year, mNum, 1));

    const approvedLogs = await this.prisma.activityLog.findMany({
      where: {
        activityDate: { gte: startDate, lt: endDate },
        status: "APPROVED",
      },
    });

    const helperCounts = new Map<string, number>();
    for (const log of approvedLogs) {
      helperCounts.set(log.helperId, (helperCounts.get(log.helperId) ?? 0) + 1);
    }

    let createdCount = 0;
    let updatedPendingCount = 0;
    let skippedApprovedCount = 0;
    const resultSettlements: Settlement[] = [];

    for (const [helperId, count] of helperCounts.entries()) {
      const existing = await this.prisma.monthlySettlement.findUnique({
        where: { helperId_year_month: { helperId, year, month: mNum } },
      });

      if (!existing) {
        const created = await this.prisma.monthlySettlement.create({
          data: {
            helperId,
            year,
            month: mNum,
            activityCount: count,
            unitPrice,
            amount: count * unitPrice,
            status: "PENDING",
          },
        });
        createdCount++;
        resultSettlements.push((await this.getSettlement(created.id))!);
      } else if (existing.status === "PENDING") {
        const updated = await this.prisma.monthlySettlement.update({
          where: { id: existing.id },
          data: {
            activityCount: count,
            unitPrice,
            amount: count * unitPrice,
          },
        });
        updatedPendingCount++;
        resultSettlements.push((await this.getSettlement(updated.id))!);
      } else {
        skippedApprovedCount++;
        resultSettlements.push((await this.getSettlement(existing.id))!);
      }
    }

    return {
      month: monthStr,
      createdCount,
      updatedPendingCount,
      skippedApprovedCount,
      settlements: resultSettlements,
    };
  }

  async approveSettlement(id: string, adminUserId?: string): Promise<Settlement> {
    const s = await this.prisma.monthlySettlement.findUnique({ where: { id } });
    if (!s) {
      throw new AppError(404, "NOT_FOUND", "Settlement not found");
    }
    if (s.status !== "PENDING") {
      throw new AppError(409, "CONFLICT", "Settlement is not pending", "SETTLEMENT_NOT_PENDING");
    }

    await this.prisma.monthlySettlement.update({
      where: { id },
      data: {
        status: "APPROVED",
        approvedAt: new Date(),
        reviewedByUserId: adminUserId ?? null,
      },
    });

    return (await this.getSettlement(id))!;
  }

  async cancelSettlement(id: string, _adminUserId?: string): Promise<Settlement> {
    const s = await this.prisma.monthlySettlement.findUnique({ where: { id } });
    if (!s) {
      throw new AppError(404, "NOT_FOUND", "Settlement not found");
    }
    if (s.status !== "APPROVED") {
      throw new AppError(409, "CONFLICT", "Only approved settlements can be cancelled");
    }

    const helperId = s.helperId;
    const approvedTotal = await this.prisma.monthlySettlement.aggregate({
      _sum: { amount: true },
      where: { helperId, status: "APPROVED" },
    });
    const paidTotal = await this.prisma.withdrawal.aggregate({
      _sum: { amount: true },
      where: { helperId, status: "PAID" },
    });

    const totalApproved = approvedTotal._sum.amount ?? 0;
    const totalPaid = paidTotal._sum.amount ?? 0;

    if (totalApproved - s.amount < totalPaid) {
      throw new AppError(
        409,
        "CONFLICT",
        "Settlement reversal would make helper balance negative",
        "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
      );
    }

    await this.prisma.monthlySettlement.update({
      where: { id },
      data: { status: "CANCELLED" },
    });

    return (await this.getSettlement(id))!;
  }

  // Withdrawals
  async listWithdrawals(query: WithdrawalQuery): Promise<{ items: Withdrawal[]; pageInfo: PageInfo }> {
    const where: any = {};
    if (query.month) {
      const { year, month: mNum } = parseYearMonth(query.month);
      where.requestedAt = {
        gte: new Date(Date.UTC(year, mNum - 1, 1)),
        lt: new Date(Date.UTC(year, mNum, 1)),
      };
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.helperId) {
      where.helperId = query.helperId;
    }

    const limit = query.limit ?? 20;
    const items = await this.prisma.withdrawal.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { requestedAt: "desc" },
      include: { helper: { include: { user: true } } },
    });

    const hasMore = items.length > limit;
    const paged = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1]!.id : null;

    return {
      items: paged.map((w) => ({
        id: w.id,
        helper: { id: w.helper.id, name: w.helper.name ?? w.helper.user?.name ?? "알 수 없음" },
        amount: w.amount,
        status: w.status,
        rejectionReason: w.rejectionReason ?? null,
        requestedAt: w.requestedAt.toISOString(),
        paidAt: w.paidAt ? w.paidAt.toISOString() : null,
        rejectedAt: w.rejectedAt ? w.rejectedAt.toISOString() : null,
      })),
      pageInfo: { nextCursor, hasMore },
    };
  }

  async getWithdrawal(id: string): Promise<Withdrawal | null> {
    const w = await this.prisma.withdrawal.findUnique({
      where: { id },
      include: { helper: { include: { user: true } } },
    });
    if (!w) return null;

    return {
      id: w.id,
      helper: { id: w.helper.id, name: w.helper.name ?? w.helper.user?.name ?? "알 수 없음" },
      amount: w.amount,
      status: w.status,
      rejectionReason: w.rejectionReason ?? null,
      requestedAt: w.requestedAt.toISOString(),
      paidAt: w.paidAt ? w.paidAt.toISOString() : null,
      rejectedAt: w.rejectedAt ? w.rejectedAt.toISOString() : null,
    };
  }

  async markWithdrawalPaid(id: string, paidAt?: string, adminUserId?: string): Promise<Withdrawal> {
    const w = await this.prisma.withdrawal.findUnique({ where: { id } });
    if (!w) {
      throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    }
    if (w.status !== "REQUESTED") {
      throw new AppError(409, "CONFLICT", "Withdrawal is not requested", "WITHDRAWAL_NOT_REQUESTED");
    }

    await this.prisma.withdrawal.update({
      where: { id },
      data: {
        status: "PAID",
        paidAt: paidAt ? new Date(paidAt) : new Date(),
        reviewedByUserId: adminUserId ?? null,
      },
    });

    return (await this.getWithdrawal(id))!;
  }

  async rejectWithdrawal(id: string, reason: string, adminUserId?: string): Promise<Withdrawal> {
    const w = await this.prisma.withdrawal.findUnique({ where: { id } });
    if (!w) {
      throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    }
    if (w.status !== "REQUESTED") {
      throw new AppError(409, "CONFLICT", "Withdrawal is not requested", "WITHDRAWAL_NOT_REQUESTED");
    }
    if (!reason || reason.trim().length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Rejection reason is required");
    }

    await this.prisma.withdrawal.update({
      where: { id },
      data: {
        status: "REJECTED",
        rejectionReason: reason,
        rejectedAt: new Date(),
        reviewedByUserId: adminUserId ?? null,
      },
    });

    return (await this.getWithdrawal(id))!;
  }
}
