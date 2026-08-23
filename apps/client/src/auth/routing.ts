import type { UserRole } from "@darori/contracts";

export type AuthenticatedDestination =
  | "/(helper)"
  | "/(requester)"
  | "/admin-not-supported";

export function roleDestination(role: UserRole): AuthenticatedDestination {
  switch (role) {
    case "HELPER":
      return "/(helper)";
    case "REQUESTER":
      return "/(requester)";
    case "ADMIN":
      return "/admin-not-supported";
  }
}
