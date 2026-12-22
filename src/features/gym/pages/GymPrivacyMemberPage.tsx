import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { gymService } from '../services/gymService';
import '../styles/gymOwner.css';

export function GymPrivacyMemberPage(){
 const {gymId='',memberId=''}=useParams();
 const detail=useQuery({queryKey:['gym','member-detail',gymId,memberId],queryFn:()=>gymService.memberDetail(gymId,memberId),enabled:!!gymId&&!!memberId});
 const person=detail.data?.ok?detail.data.data[0] as Record<string,unknown>|undefined:undefined;
 const joined=typeof person?.joined_at==='string'?person.joined_at:null;
 const since=joined?new Date(joined).toISOString():new Date().toISOString();
 const localDate=joined?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(joined)):new Date().toISOString().slice(0,10);
 const meals=useQuery({queryKey:['gym','privacy-meals',gymId,memberId],queryFn:()=>gymService.meals(gymId,memberId,since,new Date().toISOString()),enabled:!!person?.share_meals&&person?.plan_active===true});
 const reports=useQuery({queryKey:['gym','privacy-reports',gymId,memberId],queryFn:()=>gymService.reports(gymId,memberId,localDate,new Date().toISOString().slice(0,10)),enabled:!!person?.share_reports&&person?.plan_active===true});
 const err=detail.data&&!detail.data.ok?detail.data.message:null;
 return <main className="page-enter min-h-[100dvh] bg-[#080809] px-4 pb-28 pt-6"><div className="mx-auto max-w-[640px] gym-stack"><Link to={`/gym/${gymId}`} className="gym-secondary-btn"><ArrowLeft size={18}/> Gym</Link>
 {detail.isLoading?<div className="gym-glass gym-skeleton" aria-label="Loading member"/>:err?<div className="gym-glass gym-error" role="alert">{err}<Link to={`/gym/${gymId}`} className="gym-secondary-btn">Back to gym</Link></div>:detail.isError?<div className="gym-glass gym-error" role="alert">Could not load member details.<button type="button" className="gym-secondary-btn" onClick={()=>void detail.refetch()}>Try again</button></div>:!person?<div className="gym-glass gym-error">Member not found.</div>:<>
 <header><h1 className="gym-title">{person.display_name as string}</h1><p className="gym-caption">Joined {joined?new Date(joined).toLocaleDateString('en-IN'):'—'}</p></header>
 {person.plan_active!==true&&<section className="gym-glass gym-locked"><Lock/><h2 className="gym-card-title">Member&apos;s plan lapsed</h2><p className="gym-caption">Sharing is paused until the member renews an eligible plan.</p></section>}
 {person.share_body_stats===true&&person.plan_active===true&&<section className="gym-glass gym-stack"><h2 className="gym-card-title">Body stats</h2><p className="gym-caption">Age {String(person.age??'—')} · Height {String(person.height??'—')} cm · Weight {String(person.weight??'—')} kg</p></section>}
 {person.share_body_stats!==true&&<Locked title="Body stats not shared"/>}
 {person.share_meals===true&&person.plan_active===true&&<section className="gym-glass gym-stack"><h2 className="gym-card-title">Meals</h2>{meals.isLoading?<p className="gym-caption">Loading meals…</p>:meals.isError?<div className="gym-error" role="alert">Could not load meals.<button type="button" className="gym-secondary-btn" onClick={()=>void meals.refetch()}>Try again</button></div>:meals.data&&!meals.data.ok?<p className="gym-error">{meals.data.message}</p>:meals.data?.ok&&meals.data.data.length?meals.data.data.map((r,i)=><div className="gym-row" key={String(r.meal_id??i)}><span className="gym-row-main"><strong>{String(r.meal_text??'Meal')}</strong><small className="gym-caption">{new Date(String(r.meal_time)).toLocaleString('en-IN')} · {String(r.calories)} kcal · P {String(r.protein)}g</small></span></div>):<p className="gym-caption">No shared meals from the approval date onward.</p>}</section>}
 {person.share_meals!==true&&<Locked title="Meals not shared"/>}
 {person.share_reports===true&&person.plan_active===true&&<section className="gym-glass gym-stack"><h2 className="gym-card-title">Weekly reports</h2>{reports.isLoading?<p className="gym-caption">Loading reports…</p>:reports.isError?<div className="gym-error" role="alert">Could not load weekly reports.<button type="button" className="gym-secondary-btn" onClick={()=>void reports.refetch()}>Try again</button></div>:reports.data&&!reports.data.ok?<p className="gym-error">{reports.data.message}</p>:reports.data?.ok&&reports.data.data.length?reports.data.data.map((r,i)=><div className="gym-row" key={`${String(r.week_start)}-${i}`}><span className="gym-row-main"><strong>Week of {String(r.week_start)}</strong><small className="gym-caption">{String(r.days_with_meals)} meal days · {String(r.avg_calories)} kcal avg · score {String(r.weekly_score)}</small></span></div>):<p className="gym-caption">No shared reports from the approval date onward.</p>}</section>}
 {person.share_reports!==true&&<Locked title="Reports not shared"/>}
 </>}</div></main>;
}
function Locked({title}:{title:string}){return <section className="gym-glass gym-locked"><Lock size={18}/><h2 className="gym-card-title">{title}</h2><p className="gym-caption">The member controls this choice.</p></section>;}
