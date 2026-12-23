import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Dumbbell, Plus, Users, ShieldCheck } from 'lucide-react';
import { gymService } from '../services/gymService';
import { gymBillingPresentation } from '../utils/gymBillingPresentation';
import '../styles/gymOwner.css';

export function GymHubPage() {
  const owned = useQuery({ queryKey: ['gym', 'owned'], queryFn: gymService.owned, refetchInterval: 20_000 });
  const member = useQuery({ queryKey: ['gym', 'member-state'], queryFn: gymService.state, refetchInterval: 20_000 });
  const eligibility = useQuery({ queryKey: ['gym','can-join'], queryFn: gymService.canJoin });
  const canJoin = eligibility.data?.ok && eligibility.data.data;
  const error = owned.data && !owned.data.ok ? owned.data.message : member.data && !member.data.ok ? member.data.message : eligibility.data && !eligibility.data.ok ? eligibility.data.message : owned.isError || member.isError || eligibility.isError ? 'Could not load gym details. Check your connection and retry.' : null;
  return <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6"><div className="mx-auto w-full max-w-[720px] gym-stack">
    <header><p className="gym-label">LEANIQA</p><h1 className="gym-title">Gym</h1><p className="gym-caption">Start a gym or manage your membership.</p></header>
    {(owned.isLoading || member.isLoading || eligibility.isLoading) && <div className="gym-glass gym-skeleton" aria-label="Loading gym" />}
    {error && <section className="gym-glass" role="alert"><div className="gym-error">{error}<button type="button" className="gym-secondary-btn" onClick={() => { void owned.refetch(); void member.refetch(); void eligibility.refetch(); }}>Try again</button></div></section>}
    {owned.data?.ok && <section className="gym-stack" aria-label="Gyms you manage">
      {owned.data.data.map((gym) => {
        const billing = gymBillingPresentation(gym);
        return (
          <Link key={gym.gym_id} to={`/gym/${gym.gym_id}`} className="gym-glass gym-row" style={{ textDecoration: 'none' }}>
            <Dumbbell size={20} />
            <div className="gym-row-main"><strong className="gym-row-title">{gym.gym_name}</strong><span className="gym-caption">{billing.label}{gym.gym_status === 'paused' ? '' : ` · ${gym.member_count ?? 0} members`}</span></div>
            <ArrowRight size={18} />
          </Link>
        );
      })}
      <Link className="gym-secondary-btn" to="/gym/create"><Plus size={18}/> Start another gym · ₹149/month</Link>
      <Link className="gym-glass gym-row" to="/gym/co-owner" style={{ textDecoration: 'none' }}><ShieldCheck/><span className="gym-row-main"><strong className="gym-row-title">Join as co-owner</strong><small className="gym-caption">Use a separate co-owner code</small></span><ArrowRight size={18}/></Link>
    </section>}
    {owned.data?.ok && owned.data.data.length>0 && member.data?.ok && member.data.data.length===0 && <Link to={canJoin?'/gym/join':'/pricing'} className="gym-glass gym-row" style={{textDecoration:'none'}}><Users/><span className="gym-row-main"><strong className="gym-row-title">Join a gym</strong><small className="gym-caption">Free with Discipline or above · owner approval required</small></span><ArrowRight size={18}/></Link>}
    {member.data?.ok && member.data.data.map((state) => <section className="gym-glass gym-stack" key={state.gym_id}>
      <div className="gym-label">{state.request_status ? 'Request pending' : 'My gym'}</div><h2 className="gym-card-title">{state.gym_name}</h2>
      {state.gym_paused && <p className="gym-banner-paused-body">Your gym is paused. Nothing is being shared.</p>}
      {state.request_status ? <p className="gym-caption">Waiting for the owner to approve your request.</p> : <p className="gym-caption">Member since {state.joined_at ? new Date(state.joined_at).toLocaleDateString('en-IN') : '—'}</p>}
      <Link className="gym-secondary-btn" to="/gym/join">Manage sharing and membership <ArrowRight size={18}/></Link>
    </section>)}
    {!owned.isLoading && !member.isLoading && !error && (owned.data?.ok && owned.data.data.length === 0) && (member.data?.ok && member.data.data.length === 0) && <section className="gym-grid-two">
      <Link to="/gym/create" className="gym-glass gym-stack" style={{ textDecoration: 'none' }}><Dumbbell/><h2 className="gym-card-title">Start your gym</h2><p className="gym-caption">₹149/month, billed per gym.</p><span className="gym-primary-btn">Create a gym</span></Link>
      <Link to={canJoin ? '/gym/join' : '/pricing'} className="gym-glass gym-stack" style={{ textDecoration: 'none' }}><Users/><h2 className="gym-card-title">Join a gym</h2><p className="gym-caption">Free with Discipline or above. Owner approval required.</p><span className="gym-secondary-btn">{canJoin ? 'Enter gym code' : 'Upgrade to join'}</span></Link>
      <Link to="/gym/co-owner" className="gym-glass gym-stack" style={{ textDecoration: 'none' }}><ShieldCheck/><h2 className="gym-card-title">Join as co-owner</h2><p className="gym-caption">Use a private code from a gym owner.</p><span className="gym-secondary-btn">Enter co-owner code</span></Link>
    </section>}
    {!owned.isLoading && !member.isLoading && !error && owned.data?.ok && owned.data.data.length===0 && member.data?.ok && member.data.data.length>0 && <Link to="/gym/co-owner" className="gym-glass gym-row" style={{textDecoration:'none'}}><ShieldCheck/><span className="gym-row-main"><strong className="gym-row-title">Join as co-owner</strong><small className="gym-caption">Use a separate co-owner code</small></span><ArrowRight size={18}/></Link>}
  </div></main>;
}
