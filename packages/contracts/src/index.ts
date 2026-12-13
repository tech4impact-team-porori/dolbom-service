import { z } from "zod";

// ==========================================
// Enums
// ==========================================

export const UserRoleSchema = z.enum(["ADMIN", "HELPER", "REQUESTER"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const UserStatusSchema = z.enum(["ACTIVE", "DISABLED"]);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const HelperStatusSchema = z.enum([
  "APPLIED",
  "EDUCATED",
  "ACTIVE",
  "INACTIVE",
]);
export type HelperStatus = z.infer<typeof HelperStatusSchema>;

export const RecipientTypeSchema = z.enum(["CHILD", "ELDERLY"]);
export type RecipientType = z.infer<typeof RecipientTypeSchema>;

export const AssignmentStatusSchema = z.enum(["ACTIVE", "ENDED"]);
export type AssignmentStatus = z.infer<typeof AssignmentStatusSchema>;

export const RequestStatusSchema = z.enum([
  "REQUESTED",
  "PROPOSED",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
]);
export type RequestStatus = z.infer<typeof RequestStatusSchema>;

export const CareTypeSchema = z.enum([
  "HOSPITAL_RIDE",
  "COMPANIONSHIP",
  "HOME_HELP",
  "MEAL_SUPPORT",
  "PICKUP",
  "GENERAL",
  "COMMUNITY",
  "EMERGENCY",
  "OTHER",
]);
export type CareType = z.infer<typeof CareTypeSchema>;
export const BookingCareTypeSchema = CareTypeSchema.exclude(["GENERAL", "COMMUNITY", "EMERGENCY"]);

export const ActivityLogStatusSchema = z.enum([
  "DRAFT",
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
]);
export type ActivityLogStatus = z.infer<typeof ActivityLogStatusSchema>;

export const SettlementStatusSchema = z.enum([
  "PENDING",
  "APPROVED",
  "PAID",
  "CANCELLED",
]);
export type SettlementStatus = z.infer<typeof SettlementStatusSchema>;

export const WithdrawalStatusSchema = z.enum([
  "REQUESTED",
  "PAID",
  "REJECTED",
]);
export type WithdrawalStatus = z.infer<typeof WithdrawalStatusSchema>;

export const ActivityTypeSchema = z.enum([
  "GENERAL",
  "PICKUP",
  "COMMUNITY",
  "EMERGENCY",
  "OTHER",
]);
export type ActivityType = z.infer<typeof ActivityTypeSchema>;

export const CreatedBySchema = z.enum(["ADMIN", "REQUESTER"]);
export type CreatedBy = z.infer<typeof CreatedBySchema>;

// ==========================================
// Errors & Error Reasons
// ==========================================

export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "INVALID_CREDENTIALS",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "USER_DISABLED",
  "NOT_FOUND",
  "CONFLICT",
  "INTERNAL_ERROR",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const AdminErrorReasonSchema = z.enum([
  "RECIPIENT_ARCHIVED",
  "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
  "ACTIVE_HELPER_WORK_EXISTS",
  "HELPER_NOT_ELIGIBLE",
  "INVALID_HELPER_STATUS_TRANSITION",
  "ACTIVITY_LOG_NOT_REVIEWABLE",
  "SETTLEMENT_NOT_PENDING",
  "SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE",
  "WITHDRAWAL_NOT_REQUESTED",
  "BUDGET_NOT_CONFIGURED",
]);
export type AdminErrorReason = z.infer<typeof AdminErrorReasonSchema>;

export const ApiErrorReasonSchema = z.enum([
  ...AdminErrorReasonSchema.options,
  "LINK_CODE_INVALID",
  "CONTACT_CHANGED",
  "NO_MANAGED_RECIPIENT",
  "RECIPIENT_REQUIRED",
  "NO_ACTIVE_HELPER_ASSIGNMENT",
  "HELPER_NOT_ACTIVE",
  "INTAKE_KEY_REUSED",
  "INVALID_REQUEST_TRANSITION",
  "EXACT_TIME_CHANGE_FORBIDDEN",
  "MESSAGE_THREAD_CLOSED",
  "ACTIVITY_LOG_CHANGED",
  "ACTIVITY_LOG_NOT_EDITABLE",
]);
export type ApiErrorReason = z.infer<typeof ApiErrorReasonSchema>;

export const ErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: ApiErrorCodeSchema,
        reason: ApiErrorReasonSchema.optional(),
        message: z.string(),
      })
      .strict(),
  })
  .strict();
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

// ==========================================
// Pagination & Common Envelopes
// ==========================================

export const PageInfoSchema = z
  .object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  })
  .strict();
export type PageInfo = z.infer<typeof PageInfoSchema>;

export const CursorPaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20).optional(),
  cursor: z.string().trim().min(1).optional(),
});
export type CursorPaginationQuery = z.infer<typeof CursorPaginationQuerySchema>;

export function createCursorPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z
    .object({
      items: z.array(itemSchema),
      pageInfo: PageInfoSchema,
    })
    .strict();
}

// ==========================================
// Auth Schemas
// ==========================================

export const LoginRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const PublicUserSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().email(),
    name: z.string(),
    role: UserRoleSchema,
  })
  .strict();
export type PublicUser = z.infer<typeof PublicUserSchema>;

export const MeResponseSchema = z
  .object({
    user: PublicUserSchema,
    helper: z
      .object({
        status: HelperStatusSchema,
      })
      .strict()
      .optional(),
  })
  .strict();
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const LoginResponseSchema = MeResponseSchema.extend({
  sessionToken: z.string().min(1).optional(),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

// Household and assigned-manager views deliberately omit staff and login IDs.
export const LinkCodeSchema = z.object({
  code: z.string().regex(/^\d{9}$/),
}).strict();
export const IssuedLinkCodeSchema = LinkCodeSchema.extend({ expiresAt: z.string().datetime() });
export const LinkRequesterSchema = LinkCodeSchema.extend({ verifiedInPerson: z.literal(true) });
export const UnlinkRequesterSchema = z.object({ userId: z.string().uuid() }).strict();
export const CallbackCancellationSchema = z.object({ confirmedByPhone: z.literal(true) }).strict();
export type IssuedLinkCode = z.infer<typeof IssuedLinkCodeSchema>;
export type LinkRequester = z.infer<typeof LinkRequesterSchema>;
export type UnlinkRequester = z.infer<typeof UnlinkRequesterSchema>;
export type CallbackCancellation = z.infer<typeof CallbackCancellationSchema>;

export const RecipientSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  type: RecipientTypeSchema,
  region: z.string(),
}).strict();
export type RecipientSummary = z.infer<typeof RecipientSummarySchema>;
export const RecipientPageSchema = createCursorPageSchema(RecipientSummarySchema);
export const RecipientDetailSchema = RecipientSummarySchema.extend({
  address: z.string().nullable(),
  contactPhone: z.string().nullable(),
  careNeeds: z.string().nullable(),
});
export type RecipientDetail = z.infer<typeof RecipientDetailSchema>;

export const CreateVisitSchema = z.object({
  recipientId: z.string().uuid().optional(),
  careType: BookingCareTypeSchema,
  requestedFor: z.string().datetime(),
  exactTimeRequired: z.boolean(),
  notes: z.string().trim().max(2000).nullable().optional(),
}).strict();
export type CreateVisit = z.infer<typeof CreateVisitSchema>;
export const ProposeTimeSchema = z.object({ proposedFor: z.string().datetime() }).strict();
export const CallbackConfirmationSchema = ProposeTimeSchema.extend(CallbackCancellationSchema.shape);
export const VisitActionSchema = z.enum([
  "ACCEPT", "PROPOSE_TIME", "CONFIRM_TIME", "CANCEL", "COMPLETE", "SEND_MESSAGE",
  "WRITE_LOG", "VIEW_LOG",
]);
export type VisitAction = z.infer<typeof VisitActionSchema>;

// This is the entire family-facing projection, not a redacted staff report.
export const ApprovedActivitySchema = z.object({
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  activityType: ActivityTypeSchema,
}).strict();
export type ApprovedActivity = z.infer<typeof ApprovedActivitySchema>;

export const VisitSummarySchema = z.object({
  id: z.string().uuid(),
  source: z.enum(["APP", "PHONE", "LEGACY"]),
  careType: CareTypeSchema,
  status: RequestStatusSchema,
  requestedFor: z.string().datetime(),
  exactTimeRequired: z.boolean(),
  proposedFor: z.string().datetime().nullable(),
  confirmedFor: z.string().datetime().nullable(),
  recipient: RecipientSummarySchema,
  helper: z.object({ id: z.string().uuid(), name: z.string(), status: HelperStatusSchema }).strict().nullable(),
  availableActions: z.array(VisitActionSchema),
  logStatus: ActivityLogStatusSchema.nullable().optional(),
}).strict();
export type VisitSummary = z.infer<typeof VisitSummarySchema>;
export const VisitPageSchema = createCursorPageSchema(VisitSummarySchema);
export const VisitDetailSchema = VisitSummarySchema.extend({
  notes: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  cancelledAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  approvedActivity: ApprovedActivitySchema.nullable(),
});
export type VisitDetail = z.infer<typeof VisitDetailSchema>;

const logForm = ApprovedActivitySchema.extend({
  locationText: z.string().trim().max(200).nullable().optional(),
  participantCount: z.number().int().positive().max(2_147_483_647),
  content: z.string().trim().max(2000),
  notes: z.string().trim().max(2000).nullable().optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});
function orderedTimes(input: z.infer<typeof logForm>) {
  return Date.parse(input.startTime) < Date.parse(input.endTime);
}
export const DraftActivityLogSchema = logForm.refine(orderedTimes);
export const SubmitActivityLogSchema = logForm.extend({
  content: z.string().trim().min(1).max(2000),
}).refine(orderedTimes);
export type ManualActivity = z.infer<typeof logForm>;

export const HelperActivityLogSchema = ApprovedActivitySchema.extend({
  id: z.string().uuid(),
  status: ActivityLogStatusSchema,
  locationText: z.string().nullable(),
  participantCount: z.number().int().nullable(),
  content: z.string(),
  notes: z.string().nullable(),
  reviewNote: z.string().nullable(),
  updatedAt: z.string().datetime(),
});
export type HelperActivityLog = z.infer<typeof HelperActivityLogSchema>;
export const ActivityWorkspaceSchema = z.object({
  visit: VisitSummarySchema,
  log: HelperActivityLogSchema.nullable(),
}).strict();
export type ActivityWorkspace = z.infer<typeof ActivityWorkspaceSchema>;

export const SendMessageSchema = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
export const VisitMessageSchema = SendMessageSchema.extend({
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
  sender: PublicUserSchema.pick({ id: true, name: true, role: true }),
});
export type VisitMessage = z.infer<typeof VisitMessageSchema>;
export const MessagePageSchema = createCursorPageSchema(VisitMessageSchema);

// ==========================================
// Recipient Schemas
// ==========================================

export const AdminAssignedHelperSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
  })
  .strict();
export type AdminAssignedHelperSummary = z.infer<typeof AdminAssignedHelperSummarySchema>;

export const AdminRecipientAccountSchema = z
  .object({
    isLinked: z.boolean(),
    userId: z.string().uuid().optional(),
  })
  .strict();
export type AdminRecipientAccount = z.infer<typeof AdminRecipientAccountSchema>;

export const AdminRecipientSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    type: RecipientTypeSchema,
    age: z.number().int().min(0).max(17).nullable(),
    region: z.string().min(1),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    careNeeds: z.string().nullable(),
    assignedHelper: AdminAssignedHelperSummarySchema.nullable(),
    account: AdminRecipientAccountSchema,
    isArchived: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.type === "ELDERLY" && val.age !== null && val.age !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elderly recipients cannot have an age specified",
        path: ["age"],
      });
    }
  });
export type AdminRecipient = z.infer<typeof AdminRecipientSchema>;

export const AdminRecipientAssignmentSchema = z
  .object({
    id: z.string().uuid(),
    helperId: z.string().uuid(),
    status: AssignmentStatusSchema,
    activeFrom: z.string().datetime(),
    activeTo: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type AdminRecipientAssignment = z.infer<typeof AdminRecipientAssignmentSchema>;

export const AdminRecipientDetailSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    type: RecipientTypeSchema,
    age: z.number().int().min(0).max(17).nullable(),
    region: z.string().min(1),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    careNeeds: z.string().nullable(),
    assignedHelper: AdminAssignedHelperSummarySchema.nullable(),
    account: AdminRecipientAccountSchema,
    isArchived: z.boolean(),
    assignment: AdminRecipientAssignmentSchema.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.type === "ELDERLY" && val.age !== null && val.age !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elderly recipients cannot have an age specified",
        path: ["age"],
      });
    }
  });
export type AdminRecipientDetail = z.infer<typeof AdminRecipientDetailSchema>;

export const AdminRecipientQuerySchema = CursorPaginationQuerySchema.extend({
  search: z.string().trim().optional(),
  region: z.string().trim().min(1).max(50).optional(),
  type: RecipientTypeSchema.optional(),
  helperId: z.string().uuid().optional(),
  unassignedOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  includeArchived: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});
export type AdminRecipientQuery = z.infer<typeof AdminRecipientQuerySchema>;

export const CreateAdminRecipientRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    type: RecipientTypeSchema,
    region: z.string().trim().min(1).max(50),
    age: z.number().int().min(0).max(17).nullable().optional(),
    address: z.string().trim().min(1).max(200).nullable().optional(),
    phone: z.string().trim().min(1).max(50).nullable().optional(),
    careNeeds: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.type === "ELDERLY" && val.age !== null && val.age !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elderly recipients cannot have an age specified",
        path: ["age"],
      });
    }
  });
export type CreateAdminRecipientRequest = z.infer<typeof CreateAdminRecipientRequestSchema>;

export const UpdateAdminRecipientRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    type: RecipientTypeSchema.optional(),
    region: z.string().trim().min(1).max(50).optional(),
    age: z.number().int().min(0).max(17).nullable().optional(),
    address: z.string().trim().min(1).max(200).nullable().optional(),
    phone: z.string().trim().min(1).max(50).nullable().optional(),
    careNeeds: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update",
  })
  .superRefine((val, ctx) => {
    if (val.type === "ELDERLY" && val.age !== null && val.age !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Elderly recipients cannot have an age specified",
        path: ["age"],
      });
    }
  });
export type UpdateAdminRecipientRequest = z.infer<typeof UpdateAdminRecipientRequestSchema>;

export const AssignHelperRequestSchema = z
  .object({
    helperId: z.string().uuid(),
    previousHelperId: z.string().uuid().optional(),
    activeFrom: z.string().datetime().optional(),
  })
  .strict();
export type AssignHelperRequest = z.infer<typeof AssignHelperRequestSchema>;

export const UnassignHelperRequestSchema = z
  .object({
    previousHelperId: z.string().uuid(),
    activeTo: z.string().datetime().optional(),
  })
  .strict();
export type UnassignHelperRequest = z.infer<typeof UnassignHelperRequestSchema>;

export const CreateAdminRecipientHelpRequestSchema = z
  .object({
    careType: BookingCareTypeSchema,
    requestedFor: z.string().datetime(),
    exactTimeRequired: z.boolean().default(false).optional(),
    notes: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .strict();
export type CreateAdminRecipientHelpRequest = z.infer<typeof CreateAdminRecipientHelpRequestSchema>;

// ==========================================
// Helper Schemas
// ==========================================

export const AdminHelperSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    email: z.string().email().nullable(),
    phone: z.string().min(1),
    status: HelperStatusSchema,
    residenceRegion: z.string().min(1),
    serviceRegions: z.array(z.string()),
    hasVehicle: z.boolean(),
    assignedRecipientCount: z.number().int().min(0),
    monthlyActivityCount: z.number().int().min(0),
    lifetimeActivityCount: z.number().int().min(0),
    approvedSettlementAmount: z.number().int().min(0),
    paidWithdrawalAmount: z.number().int().min(0),
    withdrawableBalance: z.number().int().min(0),
    educationCompletedAt: z.string().datetime().nullable(),
    approvedAt: z.string().datetime().nullable(),
  })
  .strict();
export type AdminHelper = z.infer<typeof AdminHelperSchema>;

export const AdminHelperDetailSchema = AdminHelperSchema;
export type AdminHelperDetail = AdminHelper;

export const AdminHelpersSummarySchema = z
  .object({
    totalHelpers: z.number().int().min(0),
    activeHelpers: z.number().int().min(0),
    totalAssignedRecipients: z.number().int().min(0),
    totalMonthlyActivities: z.number().int().min(0),
    totalApprovedSettlementAmount: z.number().int().min(0),
    totalPaidWithdrawalAmount: z.number().int().min(0),
    totalWithdrawableBalance: z.number().int().min(0),
  })
  .strict();
export type AdminHelpersSummary = z.infer<typeof AdminHelpersSummarySchema>;

export const AdminHelpersListResponseSchema = z
  .object({
    items: z.array(AdminHelperSchema),
    pageInfo: PageInfoSchema,
    summary: AdminHelpersSummarySchema,
  })
  .strict();
export type AdminHelpersListResponse = z.infer<typeof AdminHelpersListResponseSchema>;

export const AdminHelperQuerySchema = CursorPaginationQuerySchema.extend({
  search: z.string().trim().optional(),
  status: HelperStatusSchema.optional(),
  region: z.string().trim().optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});
export type AdminHelperQuery = z.infer<typeof AdminHelperQuerySchema>;

export const CreateAdminHelperRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().min(1).max(50),
    email: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
    residenceRegion: z.string().trim().min(1).max(50),
    serviceRegions: z.array(z.string().trim().min(1).max(50)).min(1),
    hasVehicle: z.boolean().default(false).optional(),
  })
  .strict();
export type CreateAdminHelperRequest = z.infer<typeof CreateAdminHelperRequestSchema>;

export const UpdateAdminHelperRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().min(1).max(50).optional(),
    email: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
    residenceRegion: z.string().trim().min(1).max(50).optional(),
    serviceRegions: z.array(z.string().trim().min(1).max(50)).min(1).optional(),
    hasVehicle: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update",
  });
export type UpdateAdminHelperRequest = z.infer<typeof UpdateAdminHelperRequestSchema>;

export const DeactivateAdminHelperRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type DeactivateAdminHelperRequest = z.infer<typeof DeactivateAdminHelperRequestSchema>;

// ==========================================
// Request (HelpRequest) Schemas
// ==========================================

export const AdminRequestRecipientSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    region: z.string().min(1),
  })
  .strict();
export type AdminRequestRecipientSummary = z.infer<typeof AdminRequestRecipientSummarySchema>;

export const AdminRequestHelperSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
  })
  .strict();
export type AdminRequestHelperSummary = z.infer<typeof AdminRequestHelperSummarySchema>;

export const AdminRequestListItemSchema = z
  .object({
    id: z.string().uuid(),
    status: RequestStatusSchema,
    careType: CareTypeSchema,
    requestedFor: z.string().datetime(),
    proposedFor: z.string().datetime().nullable().optional(),
    exactTimeRequired: z.boolean(),
    recipient: AdminRequestRecipientSummarySchema,
    helper: AdminRequestHelperSummarySchema.nullable(),
    createdBy: CreatedBySchema.nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type AdminRequestListItem = z.infer<typeof AdminRequestListItemSchema>;

export const AdminRequestDetailSchema = AdminRequestListItemSchema.extend({
  notes: z.string().nullable(),
  proposedFor: z.string().datetime().nullable(),
  confirmedFor: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
}).strict();
export type AdminRequestDetail = z.infer<typeof AdminRequestDetailSchema>;

export const AdminRequestQuerySchema = CursorPaginationQuerySchema.extend({
  search: z.string().trim().optional(),
  status: z.string().optional(),
  recipientId: z.string().uuid().optional(),
  helperId: z.string().uuid().optional(),
  region: z.string().trim().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type AdminRequestQuery = z.infer<typeof AdminRequestQuerySchema>;

// ==========================================
// Activity Log Schemas
// ==========================================

export const AdminActivityPhotoSchema = z
  .object({
    id: z.string().uuid(),
    url: z.string().url(),
    contentType: z.string(),
    byteSize: z.number().int().min(0),
  })
  .strict();
export type AdminActivityPhoto = z.infer<typeof AdminActivityPhotoSchema>;

export const GpsPointSchema = z
  .object({
    lat: z.number(),
    lng: z.number(),
    at: z.string().datetime(),
  })
  .strict();
export type GpsPoint = z.infer<typeof GpsPointSchema>;

export const AdminActivityLogSchema = z
  .object({
    id: z.string().uuid(),
    status: ActivityLogStatusSchema,
    activityDate: z.string().datetime(),
    startTime: z.string().datetime(),
    endTime: z.string().datetime(),
    activityType: ActivityTypeSchema,
    locationText: z.string().nullable(),
    participantCount: z.number().int().nullable(),
    content: z.string(),
    notes: z.string().nullable(),
    gpsDistanceMeters: z.number().int().nullable(),
    gpsStart: GpsPointSchema.nullable(),
    gpsEnd: GpsPointSchema.nullable(),
    isManual: z.boolean(),
    photos: z.array(AdminActivityPhotoSchema),
    helper: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
    recipient: RecipientSummarySchema,
    requestId: z.string().uuid(),
    reviewNote: z.string().nullable(),
    createdAt: z.string().datetime(),
    submittedAt: z.string().datetime().nullable(),
    reviewedAt: z.string().datetime().nullable(),
  })
  .strict();
export type AdminActivityLog = z.infer<typeof AdminActivityLogSchema>;
export const AdminActivityLogPageSchema = createCursorPageSchema(AdminActivityLogSchema);
export type AdminActivityLogPage = z.infer<typeof AdminActivityLogPageSchema>;

export const ApproveActivityLogRequestSchema = z.object({}).strict();
export type ApproveActivityLogRequest = z.infer<typeof ApproveActivityLogRequestSchema>;

export const RejectActivityLogRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type RejectActivityLogRequest = z.infer<typeof RejectActivityLogRequestSchema>;

export const AdminActivityLogQuerySchema = CursorPaginationQuerySchema.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  status: ActivityLogStatusSchema.optional(),
  helperId: z.string().uuid().optional(),
});
export type AdminActivityLogQuery = z.infer<typeof AdminActivityLogQuerySchema>;

// ==========================================
// Settlement Schemas
// ==========================================

export const SettlementSchema = z
  .object({
    id: z.string().uuid(),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    helper: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
    activityCount: z.number().int().min(0),
    unitPrice: z.number().int().min(0),
    amount: z.number().int().min(0),
    status: SettlementStatusSchema,
    approvedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type Settlement = z.infer<typeof SettlementSchema>;

export const SettlementQuerySchema = CursorPaginationQuerySchema.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  status: SettlementStatusSchema.optional(),
  helperId: z.string().uuid().optional(),
});
export type SettlementQuery = z.infer<typeof SettlementQuerySchema>;

export const CalculateSettlementsRequestSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
  })
  .strict();
export type CalculateSettlementsRequest = z.infer<typeof CalculateSettlementsRequestSchema>;

export const CalculateSettlementsResponseSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    createdCount: z.number().int().min(0),
    updatedPendingCount: z.number().int().min(0),
    skippedApprovedCount: z.number().int().min(0),
    settlements: z.array(SettlementSchema),
  })
  .strict();
export type CalculateSettlementsResponse = z.infer<typeof CalculateSettlementsResponseSchema>;

export const AdminSettlementsSummarySchema = z
  .object({
    totalAmount: z.number().int().min(0),
    helperCount: z.number().int().min(0),
    pendingAmount: z.number().int().min(0),
    approvedAmount: z.number().int().min(0),
  })
  .strict();
export type AdminSettlementsSummary = z.infer<typeof AdminSettlementsSummarySchema>;

export const AdminSettlementsListResponseSchema = z
  .object({
    items: z.array(SettlementSchema),
    pageInfo: PageInfoSchema,
    summary: AdminSettlementsSummarySchema,
  })
  .strict();
export type AdminSettlementsListResponse = z.infer<typeof AdminSettlementsListResponseSchema>;

// ==========================================
// Withdrawal Schemas
// ==========================================

export const WithdrawalSchema = z
  .object({
    id: z.string().uuid(),
    helper: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
    amount: z.number().int().min(0),
    status: WithdrawalStatusSchema,
    rejectionReason: z.string().nullable(),
    requestedAt: z.string().datetime(),
    paidAt: z.string().datetime().nullable(),
    rejectedAt: z.string().datetime().nullable(),
  })
  .strict();
export type Withdrawal = z.infer<typeof WithdrawalSchema>;

export const WithdrawalQuerySchema = CursorPaginationQuerySchema.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  status: WithdrawalStatusSchema.optional(),
  helperId: z.string().uuid().optional(),
});
export type WithdrawalQuery = z.infer<typeof WithdrawalQuerySchema>;

export const MarkWithdrawalPaidRequestSchema = z
  .object({
    paidAt: z.string().datetime().optional(),
  })
  .strict();
export type MarkWithdrawalPaidRequest = z.infer<typeof MarkWithdrawalPaidRequestSchema>;

export const RejectWithdrawalRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type RejectWithdrawalRequest = z.infer<typeof RejectWithdrawalRequestSchema>;

// ==========================================
// Settings Schemas
// ==========================================

export const AdminSettingsSchema = z
  .object({
    activityUnitPrice: z.number().int().positive().nullable(),
    totalBudget: z.number().int().min(0).nullable(),
    monthlyBudget: z.number().int().min(0).nullable(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type AdminSettings = z.infer<typeof AdminSettingsSchema>;

export const UpdateAdminSettingsRequestSchema = z
  .object({
    activityUnitPrice: z.number().int().positive(),
    totalBudget: z.number().int().min(0).nullable(),
    monthlyBudget: z.number().int().min(0).nullable(),
  })
  .strict();
export type UpdateAdminSettingsRequest = z.infer<typeof UpdateAdminSettingsRequestSchema>;

// ==========================================
// Dashboard KPI Schemas
// ==========================================

export const AdminBudgetDashboardResponseSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    pendingReviewCount: z.number().int().min(0),
    activityUnitPrice: z.number().int().positive().nullable(),
    estimatedMonthlyActivityCost: z.number().int().min(0).nullable(),
    overall: z
      .object({
        totalBudget: z.number().int().min(0).nullable(),
        paidWithdrawalAmount: z.number().int().min(0),
        approvedUnpaidSettlementAmount: z.number().int().min(0),
        pendingSettlementAmount: z.number().int().min(0),
        usageRate: z.number().nullable(),
        remainingBudget: z.number().int().nullable(),
        averageActivityPayment: z.number().int().nullable(),
        estimatedRemainingActivityCount: z.number().int().nullable(),
      })
      .strict(),
    monthly: z
      .object({
        monthlyBudget: z.number().int().min(0).nullable(),
        approvedSettlementAmount: z.number().int().min(0),
        pendingSettlementAmount: z.number().int().min(0),
        remainingBudget: z.number().int().nullable(),
        usageRate: z.number().nullable(),
      })
      .strict(),
  })
  .strict();
export type AdminBudgetDashboardResponse = z.infer<typeof AdminBudgetDashboardResponseSchema>;

export const AdminHelperRegionStatSchema = z
  .object({
    region: z.string(),
    activeHelperCount: z.number().int().min(0),
    assignedHelperCount: z.number().int().min(0),
    recipientCount: z.number().int().min(0),
    monthlyActivityCount: z.number().int().min(0),
    isUnderstaffed: z.boolean(),
  })
  .strict();
export type AdminHelperRegionStat = z.infer<typeof AdminHelperRegionStatSchema>;

export const AdminHelpersDashboardResponseSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    activeHelperCount: z.number().int().min(0),
    helperPayments: z.array(AdminHelperSchema),
    regions: z.array(AdminHelperRegionStatSchema),
  })
  .strict();
export type AdminHelpersDashboardResponse = z.infer<typeof AdminHelpersDashboardResponseSchema>;

export const AdminRecipientCountsSchema = z
  .object({
    total: z.number().int().min(0),
    elderly: z.number().int().min(0),
    child: z.number().int().min(0),
  })
  .strict();
export type AdminRecipientCounts = z.infer<typeof AdminRecipientCountsSchema>;

export const AdminMonthlyActivityStatSchema = z
  .object({
    total: z.number().int().min(0),
    submitted: z.number().int().min(0),
    approved: z.number().int().min(0),
  })
  .strict();
export type AdminMonthlyActivityStat = z.infer<typeof AdminMonthlyActivityStatSchema>;

export const AdminActivityTrendItemSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    submittedCount: z.number().int().min(0),
    approvedCount: z.number().int().min(0),
  })
  .strict();
export type AdminActivityTrendItem = z.infer<typeof AdminActivityTrendItemSchema>;

export const AdminRecipientRegionStatSchema = z
  .object({
    region: z.string(),
    recipientCount: z.number().int().min(0),
    monthlyActivityCount: z.number().int().min(0),
    activeHelperCount: z.number().int().min(0),
    isUnderstaffed: z.boolean(),
  })
  .strict();
export type AdminRecipientRegionStat = z.infer<typeof AdminRecipientRegionStatSchema>;

export const AdminRecipientsDashboardResponseSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    recipientCounts: AdminRecipientCountsSchema,
    monthlyActivity: AdminMonthlyActivityStatSchema,
    activityTrend: z.array(AdminActivityTrendItemSchema),
    regions: z.array(AdminRecipientRegionStatSchema),
  })
  .strict();
export type AdminRecipientsDashboardResponse = z.infer<typeof AdminRecipientsDashboardResponseSchema>;
