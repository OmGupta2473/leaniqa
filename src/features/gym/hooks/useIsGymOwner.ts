import { useGymRole } from './useGymRole';

/**
 * @deprecated Use useGymRole for role-specific UI.
 * Returns true if the user is an owner OR a co-owner.
 */
export function useIsGymOwner(): boolean | undefined {
  const role = useGymRole();
  if (role === undefined) return undefined;
  return role === 'owner' || role === 'coowner';
}