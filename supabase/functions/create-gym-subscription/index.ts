import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkPaymentRateLimit, clientIpFrom } from "../_shared/rateLimit.ts";

const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...CORS,"Content-Type":"application/json"}});
serve(async(req)=>{
 if(req.method==="OPTIONS") return new Response("ok",{headers:CORS});
 if(req.method!=="POST") return json({error_code:"method_not_allowed"},405);
 try {
  const auth=req.headers.get("Authorization"); if(!auth)return json({error_code:"missing_auth"},401);
  const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!, key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!key)return json({error_code:"server_misconfiguration"},500);
  const client=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const {data:{user},error:authErr}=await client.auth.getUser(auth.replace("Bearer ",""));
  if(authErr||!user)return json({error_code:"invalid_token"},401);
  if((user as {is_anonymous?:boolean}).is_anonymous)return json({error_code:"account_required"},403);
  const body=await req.json().catch(()=>null) as {name?:unknown;gym_id?:unknown}|null;
  if(!body || (body.name!==undefined && typeof body.name!=="string") || (body.gym_id!==undefined && typeof body.gym_id!=="string"))return json({error_code:"invalid_request"},400);
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const rl=await checkPaymentRateLimit(admin,user.id,clientIpFrom(req),"create-gym-subscription",5,20,60);
  if(!rl.allowed)return json({error_code:"rate_limited",retry_after:rl.retryAfterSeconds},429);
  let gymId:string;
  if(body.gym_id){
   const {data:g,error}=await admin.from("gyms").select("id,name,owner_id,status").eq("id",body.gym_id).maybeSingle();
   if(error)return json({error_code:"db_error"},500);
   if(!g||!(g.status==="paused"||g.status==="pending_payment"))return json({error_code:"gym_not_resumable"},404);
   const {data:coowner}=await admin.from("gym_co_owners").select("user_id").eq("gym_id",g.id).eq("user_id",user.id).maybeSingle();
   if(g.owner_id!==user.id&&!coowner)return json({error_code:"not_gym_owner"},403);
   gymId=g.id;
  } else {
   const {data,error}=await admin.rpc("create_gym_pending",{p_owner:user.id,p_name:body.name});
   if(error)return json({error_code:error.message.includes("invalid_name")?"invalid_name":error.code==="23505"?"name_taken":"gym_create_failed"},400);
   gymId=Array.isArray(data)?data[0]?.gym_id:data?.gym_id;
   if(!gymId)return json({error_code:"gym_create_failed"},500);
  }
  const {data:pendingOrder,error:pendingError}=await admin.from("gym_one_time_orders").select("order_id").eq("gym_id",gymId).eq("status","created").maybeSingle();
  if(pendingError)return json({error_code:"db_error"},500);
  if(pendingOrder)return json({error_code:"one_time_order_pending"},409);
  const {data:oneTimePeriod, error:periodError}=await admin.from("gym_billing_history").select("period_end").eq("gym_id",gymId).eq("payment_type","one_time").gt("period_end",new Date().toISOString()).order("period_end",{ascending:false}).limit(1).maybeSingle();
  if(periodError)return json({error_code:"db_error"},500);
  if(oneTimePeriod)return json({error_code:"one_time_period_active"},409);
  const {data:billing}=await admin.from("gym_billing").select("status,razorpay_subscription_id").eq("gym_id",gymId).maybeSingle();
  const plan=Deno.env.get("RAZORPAY_GYM_PLAN_ID"), kid=Deno.env.get("RAZORPAY_KEY_ID"), secret=Deno.env.get("RAZORPAY_KEY_SECRET");
  if(!plan||!kid||!secret)return json({error_code:"razorpay_misconfiguration"},500);
  const authorization=`Basic ${btoa(`${kid}:${secret}`)}`;
  if(billing?.status==="created"&&billing.razorpay_subscription_id){
   const existing=await fetch(`https://api.razorpay.com/v1/subscriptions/${billing.razorpay_subscription_id}`,{headers:{Authorization:authorization}});
   if(!existing.ok)return json({error_code:"razorpay_create_failed"},502);
   const current=await existing.json() as {id:string;short_url?:string};
   return json({gym_id:gymId,subscription_id:current.id,short_url:current.short_url,razorpay_key_id:kid,amount:14900,currency:"INR"});
  }
  if(billing?.status==="active"||billing?.status==="cancelled"||billing?.status==="created"||billing?.status==="authenticated"||billing?.status==="pending")return json({error_code:"subscription_exists"},409);
  const res=await fetch("https://api.razorpay.com/v1/subscriptions",{method:"POST",headers:{"Content-Type":"application/json",Authorization:authorization},body:JSON.stringify({plan_id:plan,total_count:120,quantity:1,customer_notify:1,notes:{kind:"gym",gym_id:gymId,owner_user_id:user.id}})});
  if(!res.ok){console.error("gym subscription create failed",res.status,(await res.text()).slice(0,300));return json({error_code:"razorpay_create_failed"},502);}
  const rz=await res.json() as {id:string;short_url?:string};
  const {error:attachErr}=await admin.rpc("attach_gym_subscription",{p_gym_id:gymId,p_subscription_id:rz.id,p_plan_id:plan});
  if(attachErr){console.error("gym subscription attach failed",attachErr.message);return json({error_code:"subscription_attach_failed"},500);}
  return json({gym_id:gymId,subscription_id:rz.id,short_url:rz.short_url,razorpay_key_id:kid,amount:14900,currency:"INR"});
 } catch(e){console.error("create-gym-subscription",e);return json({error_code:"server_error"},500);}
});
