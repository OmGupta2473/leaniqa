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
  // True when createSubscription was rejected because a one-time payment is
  // already pending server-side. Drives the "Complete pending payment" CTA.
  const [pendingOneTime, setPendingOneTime] = useState(false);
  const create = useMutation({
    mutationFn: () => gymService.createSubscription(name),
    onSuccess: async (result) => {
      if (!result.ok) {
        const msg = result.message ?? '';
        // Server blocks new subscriptions while a one-time order is pending.
        // Show the server message AND surface a one-click CTA to complete it.
        if (/pending/i.test(msg) && /one[- ]month/i.test(msg)) {
          setPendingOneTime(true);
        }
        setError(msg);
        return;
      }
      setPendingOneTime(false);
      if (result.data.short_url) {
        window.location.assign(result.data.short_url);
        return;
      }
      if (result.data.razorpay_key_id) {
        // Only switch to the "Confirming payment…" screen once we know we're
        // about to open checkout — otherwise the confirming screen can get
        // stuck forever if both short_url and razorpay_key_id are missing.
        setConfirming(true);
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
      } else {
        setError('Could not start checkout. Please try again.');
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
      setPendingOneTime(false);
      setOneTimeLoading(true);
      try {
        await openGymOneTimeCheckout(result.data, {
          onConfirming: () => setConfirming(true),
          onVerified: () => {
            // Reset loading BEFORE navigating so a blocked navigation doesn't
            // leave the button disabled forever.
            setOneTimeLoading(false);
            window.location.assign(`/gym/${result.data.gym_id}`);
          },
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
              <div className="gym-notice is-error" role="alert">
                <p>{error}</p>
                {pendingOneTime && (
                  <button
                    type="button"
                    className="gym-secondary-btn w-fit"
                    onClick={() => {
                      setError('');
                      setPendingOneTime(false);
                      createOneMonth.mutate();
                    }}
                  >
                    Complete pending payment
                  </button>
                )}
              </div>
            )}
            <GymBillingOptions
              onSubscribe={() => {
                setError('');
                setPendingOneTime(false);
                create.mutate();
              }}
              onOneMonth={() => {
                setError('');
                setPendingOneTime(false);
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