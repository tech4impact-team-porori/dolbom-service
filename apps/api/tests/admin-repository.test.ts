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
    await repository.markWithdrawalPaid(withdrawal.id);

    // Cancelling the settlement now would make balance -10,000, which should reject!
    await expect(repository.cancelSettlement(settlementId, "admin-1")).rejects.toMatchObject({
      code: "CONFLICT",
      reason: "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
    });
  });
});
