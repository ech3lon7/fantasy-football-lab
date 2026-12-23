import { useRoleLabel, useRoleTitle } from "./roleContext";

// A player's position with his role on his NFL team; hovering shows his share of the work.
export function RolePos({ p }: { p: { id: string; pos: string } }) {
  const label = useRoleLabel(), title = useRoleTitle(p.id);
  return <span title={title}>{label(p)}</span>;
}
