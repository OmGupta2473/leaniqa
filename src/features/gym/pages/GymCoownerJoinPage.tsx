import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { gymOwnerService } from '../services/gymOwnerService';
import { SectionCard } from '../components/ui';
import '../styles/gymOwner.css';

export function GymCoownerJoinPage() {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const redeem = useMutation({
    mutationFn: () => gymOwnerService.redeemCoOwnerInvite(code),
    onSuccess: (r) => {
      setMessage(
        r.ok
          ? 'You are now a co-owner.'
          : r.error ?? 'That code is invalid or no longer available.'
      );
      if (r.ok) {
        void client.invalidateQueries({ queryKey: ['gym'] });
        setCode('');
      }
    },
  });
  return (
    <main className="gym-page min-h-[100dvh] px-4 pb-28 pt-6">
      <div className="gym-stack mx-auto w-full max-w-[560px]">
        <Link to="/gym" className="gym-secondary-btn w-fit">
          <ArrowLeft size={18} /> Back to Gym
        </Link>
        <header>
          <p className="gym-label">GYM TEAM</p>
          <h1 className="gym-title">Join as co-owner</h1>
          <p className="gym-caption">
            A co-owner code is separate from a member gym code and can be used
            once.
          </p>
        </header>

        <SectionCard>
          <form
            className="gym-stack"
            onSubmit={(e) => {
              e.preventDefault();
              setMessage('');
              redeem.mutate();
            }}
          >
            <div className="gym-hub-form-icon" aria-hidden="true">
              <ShieldCheck size={22} />
            </div>
            <div className="gym-field">
              <label className="gym-label" htmlFor="coowner-code-entry">
                Co-owner code
              </label>
              <input
                id="coowner-code-entry"
                className="gym-field-input"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                maxLength={40}
                required
                aria-describedby="coowner-code-help"
              />
              <p id="coowner-code-help" className="gym-caption">
                The code is checked privately. Invalid codes do not reveal
                which gym issued them.
              </p>
            </div>
            {message && (
              <p
                className={redeem.data?.ok ? 'gym-notice' : 'gym-notice is-error'}
                role="status"
              >
                {message}
              </p>
            )}
            <button
              className="gym-primary-btn"
              type="submit"
              disabled={!code.trim() || redeem.isPending}
            >
              {redeem.isPending ? 'Checking code…' : 'Join as co-owner'}
            </button>
          </form>
        </SectionCard>
      </div>
    </main>
  );
}