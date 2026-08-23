import type { MeResponse } from "@darori/contracts";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  ApiClientError,
  loginRequest,
  logoutRequest,
  meRequest,
} from "../api/client";
import { clearSessionToken } from "../storage/session";

export type AuthState = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  state: AuthState;
  me: MeResponse | null;
  login(email: string, password: string): Promise<MeResponse>;
  logout(): Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<AuthState>("loading");
  const [me, setMe] = useState<MeResponse | null>(null);

  const restore = useCallback(async () => {
    try {
      const current = await meRequest();
      setMe(current);
      setState("authenticated");
    } catch (error) {
      if (error instanceof ApiClientError && error.status !== 401) {
        console.warn("Unable to restore Darori session", error.status);
      }
      await clearSessionToken();
      setMe(null);
      setState("unauthenticated");
    }
  }, []);

  useEffect(() => {
    void restore();
  }, [restore]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await loginRequest(email, password);
    const current: MeResponse = {
      user: response.user,
      ...(response.helper ? { helper: response.helper } : {}),
    };
    setMe(current);
    setState("authenticated");
    return current;
  }, []);

  const logout = useCallback(async () => {
    await logoutRequest();
    setMe(null);
    setState("unauthenticated");
  }, []);

  const value = useMemo(
    () => ({ state, me, login, logout }),
    [state, me, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
