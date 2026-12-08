import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createServices, type DataMode, type Services } from "./api/services";

const Ctx = createContext<{ mode: DataMode; api: Services } | null>(null);

export function DataModeProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => createServices("live"), []);
  return <Ctx.Provider value={{ mode: "live", api }}>{children}</Ctx.Provider>;
}

export function useDataMode() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDataMode must be used inside DataModeProvider");
  return v;
}
