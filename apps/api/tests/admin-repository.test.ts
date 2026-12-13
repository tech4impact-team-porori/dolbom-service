import { beforeEach, describe, expect, it } from "vitest";

import { MemoryAdminRepository } from "../src/modules/admin/admin-repository.js";

describe("Admin repository invariants", () => {
  let repository: MemoryAdminRepository;

  beforeEach(() => {
    repository = new MemoryAdminRepository();
  });

  it("fails to archive recipient when active assignment exists", async () => {
    const helper = await repository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      email: "helper@example.com",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
      hasVehicle: true,
    });
    await repository.completeEducation(helper.id);
    await repository.activateHelper(helper.id);

    const recipient = await repository.createRecipient({
      name: "최할머니",
      type: "ELDERLY",
      region: "청도읍",
      address: "청도읍 고수리 100",
      phone: "010-2222-0001",
      careNeeds: "말벗",
    });

    await repository.assignHelper(recipient.id, { helperId: helper.id });

    await expect(repository.archiveRecipient(recipient.id)).rejects.toMatchObject({
      code: "CONFLICT",
      reason: "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
    });
  });

  it("fails to deactivate helper when active assignment or work exists", async () => {
    const helper = await repository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      email: "helper@example.com",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
      hasVehicle: true,
    });
    await repository.completeEducation(helper.id);
    await repository.activateHelper(helper.id);

    const recipient = await repository.createRecipient({
      name: "김아동",
      type: "CHILD",
      age: 8,
      region: "청도읍",
      address: "청도읍 21",
      phone: "010-2222-0002",
    });

    await repository.assignHelper(recipient.id, { helperId: helper.id });

    await expect(repository.deactivateHelper(helper.id)).rejects.toMatchObject({
      code: "CONFLICT",
      reason: "ACTIVE_HELPER_WORK_EXISTS",
    });
  });

  it("fails when validation rule is broken on recipient creation", async () => {
    await expect(
      repository.createRecipient({
        name: "할머니",
        type: "ELDERLY",
        age: 70 as any,
        region: "청도읍",
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
  });

  it("guards phone work before and after the first assignment in the memory adapter", async () => {
    const child = await repository.createRecipient({ name: "가", type: "CHILD", region: "청도읍" });
    const visit = await repository.createRecipientHelpRequest(child.id, { careType: "PICKUP", requestedFor: "2026-08-10T08:00:00Z" });
    await expect(repository.archiveRecipient(child.id)).rejects.toMatchObject({ reason: "ACTIVE_HELPER_WORK_EXISTS" });
    const manager = await repository.createHelper({
      name: "시범", phone: "010-0000-0000", residenceRegion: "청도읍", serviceRegions: ["청도읍"],
    });
    await repository.completeEducation(manager.id);
    await repository.activateHelper(manager.id);
    await repository.assignHelper(child.id, { helperId: manager.id });
    expect((await repository.getRequest(visit.id))?.helper?.id).toBe(manager.id);
    await expect(repository.unassignHelper(child.id, { previousHelperId: manager.id }))
      .rejects.toMatchObject({ reason: "ACTIVE_HELPER_WORK_EXISTS" });
  });

  it("counts assigned managers once and only replaces the expected assignment", async () => {
    const a = await repository.createHelper({
      name: "가", phone: "010-0000-0001", residenceRegion: "청도읍", serviceRegions: ["청도읍"],
    });
    const b = await repository.createHelper({
      name: "나", phone: "010-0000-0002", residenceRegion: "청도읍", serviceRegions: ["청도읍"],
    });
    for (const helper of [a, b]) {
      await repository.completeEducation(helper.id);
      await repository.activateHelper(helper.id);
    }
    const one = await repository.createRecipient({ name: "하나", type: "CHILD", region: "청도읍" });
    const two = await repository.createRecipient({ name: "둘", type: "CHILD", region: "청도읍" });
    for (const child of [one, two]) await repository.assignHelper(child.id, { helperId: a.id });
    expect.soft((await repository.getHelpersDashboard()).regions[0]?.assignedHelperCount).toBe(1);
    await expect(repository.assignHelper(one.id, { helperId: b.id })).rejects.toMatchObject({
      reason: "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
    });
    await repository.assignHelper(one.id, { helperId: b.id, previousHelperId: a.id });
    await expect(repository.unassignHelper(one.id, { previousHelperId: a.id }))
      .rejects.toMatchObject({ reason: "ACTIVE_HELPER_ASSIGNMENT_EXISTS" });
    expect((await repository.getHelpersDashboard()).regions[0]?.assignedHelperCount).toBe(2);
  });

  it("excludes drafts from submission trends and counts only approved visits for the region", async () => {
    const recipient = await repository.createRecipient({ name: "시범", type: "ELDERLY", region: "화양읍" });
    for (const status of ["DRAFT", "PENDING_REVIEW", "REJECTED", "APPROVED"]) {
      await repository.createActivityLogDirect({
        requestId: status, helperId: "test-helper", recipientId: recipient.id, status,
        activityDate: "2026-01-01T00:00:00Z", startTime: "2025-12-31T15:05:00Z", endTime: "2025-12-31T16:05:00Z",
        careType: "PICKUP", content: "등원 동행",
      });
    }
    const recipients = await repository.getRecipientsDashboard("2026-01");
    const helpers = await repository.getHelpersDashboard("2026-01");
    expect.soft(recipients.monthlyActivity).toMatchObject({ submitted: 3, approved: 1 });
    expect.soft(recipients.activityTrend.at(-1)).toMatchObject({ submittedCount: 3, approvedCount: 1 });
    for (const dashboard of [recipients, helpers]) {
      expect.soft(dashboard.regions).toMatchObject([{ region: "화양읍", monthlyActivityCount: 1 }]);
    }
  });

  it("filters withdrawals by the Seoul request month, not the UTC date", async () => {
    const payout = await repository.createWithdrawalDirect({
      helperId: "helper", amount: 1000, requestedAt: "2026-12-31T15:00:00Z",
    });
    expect((await repository.listWithdrawals({ month: "2026-12" })).items).toEqual([]);
    expect((await repository.listWithdrawals({ month: "2027-01" })).items).toEqual([payout]);
  });

  it("enforces settlement reversal balance check", async () => {
    await repository.updateSettings({
      activityUnitPrice: 10000,
      totalBudget: 20000000,
      monthlyBudget: 3000000,
    });

    const helper = await repository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      email: "helper@example.com",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
      hasVehicle: true,
    });
    await repository.completeEducation(helper.id);
    await repository.activateHelper(helper.id);

    const recipient = await repository.createRecipient({
      name: "김아동",
      type: "CHILD",
      age: 9,
      region: "청도읍",
    });

    const req = await repository.createRecipientHelpRequest(recipient.id, {
      careType: "PICKUP",
      requestedFor: "2026-08-10T08:00:00Z",
    });

    // Create activity log and approve it
    const log = await repository.createActivityLogDirect({
      requestId: req.id,
      helperId: helper.id,
      recipientId: recipient.id,
      activityDate: "2026-08-10T08:00:00Z",
      startTime: "2026-08-10T08:00:00Z",
      endTime: "2026-08-10T09:00:00Z",
      careType: "PICKUP",
      activityType: "PICKUP",
      content: "등원 동행",
    });
    await repository.approveActivityLog(log.id, "admin-1");

    const calc = await repository.calculateSettlements("2026-08");
    const settlementId = calc.settlements[0]!.id;
    await repository.approveSettlement(settlementId, "admin-1");

    // Helper requests withdrawal of full amount (10,000)
    const withdrawal = await repository.createWithdrawalDirect({
      helperId: helper.id,
      amount: 10000,
    });
    expect.soft(await repository.getHelper(helper.id)).toMatchObject({ withdrawableBalance: 0, paidWithdrawalAmount: 0 });
    expect.soft((await repository.getBudgetDashboard("2026-08")).overall).toMatchObject({
      remainingBudget: 19990000, paidWithdrawalAmount: 0, approvedUnpaidSettlementAmount: 0, averageActivityPayment: 0,
    });
    await expect(repository.cancelSettlement(settlementId)).rejects.toMatchObject({
      reason: "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
    });
    await repository.markWithdrawalPaid(withdrawal.id);
    await repository.updateSettings({ activityUnitPrice: 9000, totalBudget: 18000, monthlyBudget: null });
    expect((await repository.getBudgetDashboard("2026-08")).overall).toMatchObject({
      averageActivityPayment: 10000, remainingBudget: 8000, estimatedRemainingActivityCount: 0,
    });

    // Cancelling the settlement now would make balance -10,000, which should reject!
    await expect(repository.cancelSettlement(settlementId, "admin-1")).rejects.toMatchObject({
      code: "CONFLICT",
      reason: "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
    });
  });
});
