import { createContext, useCallback, useContext } from "react";
import { roleLabel, roleText, type PlayerRoles } from "../domain/player-roles";
import type { Model } from "../domain/valuation";

// Each player's NFL role for every screen: null until the nightly usage is loaded and fits the workbook.
export const RoleContext = createContext<{ roles: PlayerRoles | null; m: Model | null }>({ roles: null, m: null });
export const useRoles = () => useContext(RoleContext).roles;

// The position with its role, such as "RB 2", for text that can't hold a component.
export function useRoleLabel(): (p: { id: string; pos: string }) => string {
  const { roles, m } = useContext(RoleContext);
  return useCallback((p) => roleLabel(roles, m, p), [roles, m]);
}
export function useRoleTitle(id: string): string | undefined {
  const role = useContext(RoleContext).roles?.get(id);
  return role && roleText(role);
}
