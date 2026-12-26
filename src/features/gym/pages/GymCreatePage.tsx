import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { gymService } from '../services/gymService';
import { GymBillingOptions } from '../components/GymBillingOptions';
import {
  openGymOneTimeCheckout,
  openGymSubscriptionCheckout,
} from '../services/gymCheckout';
import '../styles/gymOwner.css';

export function GymCreatePage() {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [oneTimeLoading, setOneTimeLoading] = useState(false);
  const create = useMutation({
    mutationFn: () => gymService.createSubscription(name),
    onSuccess: async (result) => {
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setConfirming(true);
      if (result.data.short_url) {
        window.location.assign(result.data.short_url);
        return;
      }
      if (result.data.razorpay_key_id) {
        try {
          await openGymSubscriptionCheckout(
            {
              subscription_id: result.data.subscription_id,
              razorpay_key_id: result.data.razorpay_key_id,
            },
            {
              onConfirming: () => setConfirming(true),
              onVerified: () =>
                window.location.assign(`/gym/${result.data.gym_id}`),
              onError: (message) => {
                setError(message);
                setConfirming(false);
              },
              onDismiss: () => setConfirming(false),
            },
          );
        } catch (checkoutError) {
          setError(
            checkoutError instanceof Error
              ? checkoutError.message
              : 'Could not open Razorpay checkout.'
          );
          setConfirming(false);
        }
      }
    },
    onError: () =>
      setError('Could not start checkout. Check your connection and retry.'),
  });
  const createOneMonth = useMutation({
    mutationFn: () => gymService.createOneTimeOrder(name),
    onSuccess: async (result) => {
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOneTimeLoading(true);
      try {
        await openGymOneTimeCheckout(result.data, {
          onConfirming: () => setConfirming(true),
          onVerified: () =>
            window.location.assign(`/gym/${result.data.gym_id}`),
          onError: (message) => {
            setError(message);
            setConfirming(false);
            setOneTimeLoading(false);
          },
          onDismiss: () => setOneTimeLoading(false),
        });
      } catch (checkoutError) {
        setError(
          checkoutError instanceof Error
            ? checkoutError.message
            : 'Could not open Razorpay checkout.'
        );
        setOneTimeLoading(false);
      }
    },
    onError: () =>
      setError('Could not create the one-month payment. Try again.'),
  });
  const busy = create.isPending || createOneMonth.isPending || oneTimeLoading;
  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6">
      <div className="mx-auto w-full max-w-[720px] gym-stack">
        <Link to="/gym" className="gym-secondary-btn w-fit">
          <ArrowLeft size={18} /> Back to Gym
        </Link>
        <header>
          <div className="gym-label">NEW GYM</div>
          <h1 className="gym-title">Start your gym</h1>
          <p className="gym-caption">
            Choose monthly auto-renewal or pay once for 30 days. Gym billing
            is separate from your Leaniqa plan.
          </p>
        </header>

        {confirming ? (
          <section className="gym-glass gym-stack" role="status">
            <h2 className="gym-card-title">Confirming payment…</h2>
            <p className="gym-caption">
              Your gym becomes active after Razorpay confirms payment.
            </p>
            <Link to="/gym" className="gym-secondary-btn w-fit">
              Return to Gym
            </Link>
          </section>
        ) : (
          <form
            className="gym-glass gym-stack"
            onSubmit={(event) => {
              event.preventDefault();
              setError('');
              create.mutate();
            }}
          >
            <div className="gym-field">
              <label className="gym-label" htmlFor="gym-name">
                Gym name
              </label>
              <input
                id="gym-name"
                className="gym-field-input"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                autoComplete="organization"
              />
              <p className="gym-caption">
                Names must be unique among your open gyms.
              </p>
            </div>
            {error && (
              <p className="gym-notice is-error" role="alert">
                {error}
              </p>
            )}
            <GymBillingOptions
              onSubscribe={() => {
                setError('');
                create.mutate();
              }}
              onOneMonth={() => {
                setError('');
                createOneMonth.mutate();
              }}
              subscribeDisabled={busy || name.trim().length === 0}
              oneMonthDisabled={busy || name.trim().length === 0}
            />
            {busy && (
              <LoaderCircle
                className="animate-spin"
                aria-label="Opening payment"
              />
            )}
          </form>
        )}
      </div>
    </main>
  );
}