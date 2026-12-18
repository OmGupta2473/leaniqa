import { useQuery } from '@tanstack/react-query';
import { gymOwnerService } from '../services/gymOwnerService';
import { useAuthSession } from '@/router/useAuthSession';

export type GymRole = 'owner' | 'coowner' | 'member' | 'none';

export function useGymRole(gymId?: string): GymRole | undefined {
  const { session } = useAuthSession();
  
  const { data: gyms, isLoading } = useQuery({
    queryKey: ['gymOwned'],
    queryFn: () => gymOwnerService.listOwnedGyms(),
    enabled: !!session,
    staleTime: 60_000,
  });

  if (!session) return 'none';
  if (isLoading) return undefined;

  if (gymId) {
    const gym = gyms?.find((g) => g.id === gymId);
    if (!gym) return 'none';
    return gym.role === 'creator' ? 'owner' : 'coowner';
  }

  if (!gyms || gyms.length === 0) return 'none';
  return gyms[0].role === 'creator' ? 'owner' : 'coowner';
}