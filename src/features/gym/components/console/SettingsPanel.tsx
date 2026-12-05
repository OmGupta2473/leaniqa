import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { gymOwnerService, type OwnedGym } from '../../services/gymOwnerService';

export function SettingsPanel({
  gym,
  paused,
}: {
  gym: OwnedGym;
  paused: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(gym.name);
  const [capacity, setCapacity] = useState(
    gym.maxMembers === null ? '' : String(gym.maxMembers),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(gym.name);
    setCapacity(gym.maxMembers === null ? '' : String(gym.maxMembers));
    setError(null);
  }, [gym.id, gym.name, gym.maxMembers]);

  const mutation = useMutation({
    mutationFn: ({
      name,
      maxMembers,
    }: {
      name: string;
      maxMembers: number | null;
    }) => gymOwnerService.updateGym(gym.id, name, maxMembers),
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
  const capRaw = capacity.trim();
  const capParsed: number | null = capRaw === '' ? null : Number(capRaw);
  const capIsValid =
    capParsed === null || (Number.isInteger(capParsed) && capParsed >= 1);

  const canSubmit =
    trimmed.length > 0 &&
    trimmed.length <= 120 &&
    capIsValid &&
    !mutation.isPending &&
    !paused;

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
            disabled={mutation.isPending || paused}
            className="w-full bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 focus:border-[#D4FF00] outline-none transition-colors min-h-[44px]"
          />
        </div>
        <div>
          <label htmlFor="settings-cap" className="gym-label mb-1 block">
            Max members (optional — leave blank for unlimited)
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
            placeholder="Unlimited"
            disabled={mutation.isPending || paused}
            className="w-full bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 focus:border-[#D4FF00] outline-none transition-colors min-h-[44px]"
          />
          <p className="gym-caption mt-1">
            Leave blank to allow unlimited members. If you set a cap, it cannot
            be lower than your current active member count.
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
        {paused && (
          <p className="gym-caption">
            Your plan has ended. Upgrade to Discipline or above to edit gym settings.
          </p>
        )}
        <button
          type="button"
          onClick={() => mutation.mutate({ name: trimmed, maxMembers: capParsed })}
          disabled={!canSubmit}
          className="gym-primary-btn w-full"
        >
          {mutation.isPending ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </div>
  );
}