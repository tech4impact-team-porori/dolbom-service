import {
  ErrorResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  type LoginResponse,
  type MeResponse,
} from "@darori/contracts";
import { Platform } from "react-native";

import { API_URL } from "../config/env";
import {
  clearSessionToken,
  getSessionToken,
  setSessionToken,
} from "../storage/session";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly responseBody: unknown,
  ) {
    const parsed = ErrorResponseSchema.safeParse(responseBody);
    super(parsed.success ? parsed.data.error.message : "API request failed");
    this.name = "ApiClientError";
  }
}

async function apiRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("content-type", "application/json");

  if (Platform.OS !== "web") {
    headers.set("x-darori-platform", "native");
    const token = await getSessionToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (response.status === 204) return null;

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiClientError(response.status, body);
  return body;
}

export async function loginRequest(email: string, password: string): Promise<LoginResponse> {
  const body = await apiRequest("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const parsed = LoginResponseSchema.parse(body);
  if (parsed.sessionToken) await setSessionToken(parsed.sessionToken);
  return parsed;
}

export async function meRequest(): Promise<MeResponse> {
  return MeResponseSchema.parse(await apiRequest("/auth/me"));
}

export async function logoutRequest() {
  try {
    await apiRequest("/auth/logout", { method: "POST" });
  } finally {
    await clearSessionToken();
  }
}
