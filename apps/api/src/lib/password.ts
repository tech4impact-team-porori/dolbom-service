import bcrypt from "bcryptjs";

export const PASSWORD_COST = 12;

export function hashPassword(password: string) {
  return bcrypt.hash(password, PASSWORD_COST);
}

export function verifyPassword(password: string, passwordHash: string) {
  return bcrypt.compare(password, passwordHash);
}
