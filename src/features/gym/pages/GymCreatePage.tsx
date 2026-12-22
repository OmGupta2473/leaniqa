import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { gymService } from '../services/gymService';
import '../styles/gymOwner.css';

export function GymCreatePage() {
  const [name, setName] = useState(''); const [error, setError] = useState(''); const [confirming, setConfirming] = useState(false);
  const create = useMutation({ mutationFn: () => gymService.createSubscription(name), onSuccess: (result) => {
    if (!result.ok) { setError(result.message); return; }
    setConfirming(true);
    if (result.data.short_url) window.location.assign(result.data.short_url);
  }, onError: () => setError('Could not start checkout. Check your connection and retry.') });
  return <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6"><div className="mx-auto w-full max-w-[720px] gym-stack">
    <Link to="/gym" className="gym-secondary-btn"><ArrowLeft size={18}/> Back to Gym</Link><header><div className="gym-label">NEW GYM</div><h1 className="gym-title">Start your gym</h1><p className="gym-caption">₹149 per month for this gym. Gym billing is separate from your Leaniqa plan.</p></header>
    {confirming ? <section className="gym-glass" role="status"><h2 className="gym-card-title">Confirming payment…</h2><p className="gym-caption">Your gym becomes active after Razorpay confirms payment. You can return to Gym while confirmation completes.</p><Link to="/gym" className="gym-secondary-btn">Return to Gym</Link></section> : <form className="gym-glass gym-stack" onSubmit={(event) => { event.preventDefault(); setError(''); create.mutate(); }}>
      <label className="gym-label" htmlFor="gym-name">Gym name</label><input id="gym-name" className="gym-field-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="organization" />
      <p className="gym-caption">Names must be unique among your open gyms.</p>{error && <p className="gym-error" role="alert">{error}</p>}
      <button className="gym-primary-btn" type="submit" disabled={create.isPending || name.trim().length === 0}>{create.isPending ? <LoaderCircle className="animate-spin"/> : 'Continue to Razorpay · ₹149/month'}</button>
    </form>}
  </div></main>;
}
