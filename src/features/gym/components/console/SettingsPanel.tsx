import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { gymOwnerService, type OwnedGym } from '../../services/gymOwnerService';

export function SettingsPanel({ gym }: { gym: OwnedGym }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(gym.name);
  const [capacity, setCapacity] = useState(String(gym.maxMembers));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(gym.name);
    setCapacity(String(gym.maxMembers));
    setError(null);
  }, [gym.id, gym.name, gym.maxMembers]);

  const mutation = useMutation({
    mutationFn: ({ name, maxMembers }: { name: string; maxMembers: number }) =>
      gymOwnerService.updateGym(gym.id, name, maxMembers),
    onMutate: async ({ name, maxMembers }) => {
      await queryClient.cancelQueries({ queryKey: ['gymOwned'] });
      const prev = queryClient.getQueryData<OwnedGym[]>(['gymOwned']);
      queryClient.setQueryData<OwnedGym[]>(['gymOwned'], (old) =>
        old?.map((g) => (g.id === gym.id ? { ...g, name, maxMembers } : g)),
      );
      return { prev };
    },
    onSuccess: (result, _vars, ctx) => {
      if (!result.ok) {
        if (ctx?.prev) queryClient.setQueryData(['gymOwned'], ctx.prev);
        if (
          result.errorCode === 'invalid_name' ||
          result.errorCode === 'invalid_capacity' ||
          result.errorCode === 'capacity_below_current'
        ) {
          setError(result.error ?? 'Invalid input.');
        } else {
          toast({ type: 'error', message: result.error ?? 'Could not save settings.' });
        }
        return;
      }
      haptics.success();
      toast({ type: 'success', message: 'Settings saved.', duration: 2500 });
      setError(null);
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['gymOwned'], ctx.prev);
      toast({ type: 'error', message: 'Could not save settings.' });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['gymOwned'] });
    },
  });

  const trimmed = name.trim();
  const cap = Number(capacity);
  const canSubmit =
    trimmed.length > 0 &&
    trimmed.length <= 120 &&
    Number.isInteger(cap) &&
    cap >= 1 &&
    !mutation.isPending;

  return (
    <div className="gym-glass">
      <div className="gym-stack">
        <div>
          <label htmlFor="settings-name" className="gym-label mb-1 block">
            Gym name
          </label>
          <input
            id="settings-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            maxLength={120}
            disabled={mutation.isPending}
            className="w-full bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 focus:border-[#D4FF00] outline-none transition-colors min-h-[44px]"
          />
        </div>
        <div>
          <label htmlFor="settings-cap" className="gym-label mb-1 block">
            Member capacity
          </label>
          <input
            id="settings-cap"
            type="number"
            value={capacity}
            onChange={(e) => {
              setCapacity(e.target.value);
              setError(null);
            }}
            min={1}
            disabled={mutation.isPending}
            className="w-full bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3 text-[15px] text-white focus:border-[#D4FF00] outline-none transition-colors min-h-[44px]"
          />
          <p className="gym-caption mt-1">
            Current active members count toward this limit and cannot be exceeded.
          </p>
        </div>
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[rgba(255,92,77,0.3)] bg-[rgba(255,92,77,0.08)] px-3 py-2.5 text-[12.5px] text-[#FF5C4D]"
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => mutation.mutate({ name: trimmed, maxMembers: cap })}
          disabled={!canSubmit}
          className="gym-primary-btn w-full"
        >
          {mutation.isPending ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </div>
  );
}