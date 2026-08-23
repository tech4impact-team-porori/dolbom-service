import { z } from "zod";

export const UserRoleSchema = z.enum(["ADMIN", "HELPER", "REQUESTER"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const HelperStatusSchema = z.enum([
  "APPLIED",
  "EDUCATED",
  "ACTIVE",
  "INACTIVE",
]);
export type HelperStatus = z.infer<typeof HelperStatusSchema>;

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

export const ErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: ApiErrorCodeSchema,
        message: z.string(),
      })
      .strict(),
  })
  .strict();
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
