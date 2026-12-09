import { createContext, useContext, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDataMode } from "./data-mode";
import { ApiError, isApiConfigured } from "./api/client";
import type { AuthUser } from "./api/types";

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isUnauthenticated: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { api } = useDataMode();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => api.authMe(),
    enabled: isApiConfigured(),
    retry: false,
    staleTime: 60_000,
  });

  const user = query.data?.user ?? null;
  const isUnauthenticated =
    isApiConfigured() &&
    !query.isLoading &&
    query.error instanceof ApiError &&
    query.error.status === 401;

  const login = async (email: string, password: string): Promise<AuthUser> => {
    const res = await api.authLogin(email, password);
    qc.setQueryData(["auth-me"], { user: res.user });
    await qc.invalidateQueries();
    return res.user;
  };

  const logout = async (): Promise<void> => {
    await api.authLogout().catch(() => {});
    qc.clear();
    await qc.invalidateQueries({ queryKey: ["auth-me"] });
  };

  return (
    <AuthCtx.Provider
      value={{
        user,
        isLoading: isApiConfigured() && query.isLoading,
        isAuthenticated: Boolean(user),
        isUnauthenticated,
        login,
        logout,
      }}
    >
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
