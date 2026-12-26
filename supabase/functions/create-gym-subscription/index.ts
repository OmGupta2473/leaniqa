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
  const body=await req.json().catch(()=>null) as {name?:unknown;gym_name?:unknown;gym_id?:unknown}|null;
  if(!body || (body.name!==undefined && typeof body.name!=="string") || (body.gym_name!==undefined && typeof body.gym_name!=="string") || (body.gym_id!==undefined && typeof body.gym_id!=="string"))return json({error_code:"invalid_request",message:"Request must contain gym_id or a string name/gym_name"},400);
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const rl=await checkPaymentRateLimit(admin,user.id,clientIpFrom(req),"create-gym-subscription",5,20,60);
  if(!rl.allowed)return json({error_code:"rate_limited",retry_after:rl.retryAfterSeconds},429);
  let gymId:string;
  if(body.gym_id){
   const {data:g,error}=await admin.from("gyms").select("id,name,owner_id,status").eq("id",body.gym_id).maybeSingle();
   if(error)return json({error_code:"db_error"},500);
   if(!g||!(g.status==="paused"||g.status==="pending_payment"))return json({error_code:"gym_not_resumable"},404);
   if(g.owner_id!==user.id)return json({error_code:"not_gym_owner"},403);
   gymId=g.id;
  } else {
   const gymName=typeof body.name==="string"?body.name:typeof body.gym_name==="string"?body.gym_name:"";
   if(!gymName.trim())return json({error_code:"invalid_name",message:"Enter a gym name between 1 and 120 characters"},400);
   const {data,error}=await admin.rpc("create_gym_pending",{p_owner:user.id,p_name:gymName.trim()});
   if(error){
    console.error("create-gym-subscription: create_gym_pending failed",{
     userId:user.id,gymName:gymName.trim(),code:error.code,message:error.message,details:error.details,hint:error.hint
    });
    const code=error.message?.includes("invalid_name")?"invalid_name":error.code==="23505"?"name_taken":"gym_create_failed";
    return json({error_code:code,message:error.message||"Could not create the pending gym",detail:error.details,hint:error.hint},400);
   }
   gymId=Array.isArray(data)?data[0]?.gym_id:data?.gym_id;
   if(!gymId)return json({error_code:"gym_create_failed",message:"Gym creation returned no gym_id"},500);
  }
  const {data:pendingOrder,error:pendingError}=await admin.from("gym_one_time_orders").select("order_id").eq("gym_id",gymId).eq("status","created").maybeSingle();
  if(pendingError){console.error("create-gym-subscription: pending order lookup failed",pendingError);return json({error_code:"db_error",message:pendingError.message,detail:pendingError.details},500);}
  if(pendingOrder)return json({error_code:"one_time_order_pending"},409);
  const {data:oneTimePeriod, error:periodError}=await admin.from("gym_billing_history").select("period_end").eq("gym_id",gymId).eq("payment_type","one_time").gt("period_end",new Date().toISOString()).order("period_end",{ascending:false}).limit(1).maybeSingle();
  if(periodError){console.error("create-gym-subscription: one-time period lookup failed",periodError);return json({error_code:"db_error",message:periodError.message,detail:periodError.details},500);}
  if(oneTimePeriod)return json({error_code:"one_time_period_active"},409);
  const {data:billing,error:billingError}=await admin.from("gym_billing").select("status,razorpay_subscription_id").eq("gym_id",gymId).maybeSingle();
  if(billingError){console.error("create-gym-subscription: billing lookup failed",{gymId,message:billingError.message,code:billingError.code,details:billingError.details});return json({error_code:"db_error",message:billingError.message,detail:billingError.details},500);}
  const plan=Deno.env.get("RAZORPAY_PLAN_GYM_MONTHLY")?.trim(), kid=Deno.env.get("RAZORPAY_KEY_ID")?.trim(), secret=Deno.env.get("RAZORPAY_KEY_SECRET")?.trim();
  if(!plan||!kid||!secret){
   console.error("create-gym-subscription: missing/blank Razorpay configuration",{hasPlan:!!plan,hasKeyId:!!kid,hasSecret:!!secret});
   return json({error_code:"razorpay_misconfiguration",message:"Gym payment configuration is missing"},500);
  }
  const authorization=`Basic ${btoa(`${kid}:${secret}`)}`;
  if(billing?.status==="created"&&billing.razorpay_subscription_id){
   const existing=await fetch(`https://api.razorpay.com/v1/subscriptions/${billing.razorpay_subscription_id}`,{headers:{Authorization:authorization}});
   if(!existing.ok){const body=await existing.text().catch(()=> "");console.error("create-gym-subscription: existing subscription lookup failed",{status:existing.status,body:body.slice(0,500)});return json({error_code:"razorpay_create_failed",message:"Could not retrieve the existing Razorpay subscription",detail:body},502);}
   const current=await existing.json() as {id:string;short_url?:string};
   return json({gym_id:gymId,subscription_id:current.id,short_url:current.short_url,razorpay_key_id:kid,amount:14900,currency:"INR"});
  }
  if(billing?.status==="active"||billing?.status==="cancelled"||billing?.status==="created"||billing?.status==="authenticated"||billing?.status==="pending")return json({error_code:"subscription_exists"},409);
  const payload={plan_id:plan,total_count:120,customer_notify:1,notes:{type:"gym",gym_id:gymId,owner_id:user.id}};
  const res=await fetch("https://api.razorpay.com/v1/subscriptions",{method:"POST",headers:{"Content-Type":"application/json",Authorization:authorization},body:JSON.stringify(payload)});
  if(!res.ok){const responseBody=await res.text().catch(()=> "");console.error("gym subscription create failed",{status:res.status,body:responseBody.slice(0,1000),gymId,userId:user.id,planId:plan,payloadNotes:payload.notes});return json({error_code:"razorpay_create_failed",message:"Razorpay could not create the gym subscription",detail:responseBody,status:res.status},502);}
  const rz=await res.json() as {id:string;short_url?:string};
  const {error:attachErr}=await admin.rpc("attach_gym_subscription",{p_gym_id:gymId,p_subscription_id:rz.id,p_plan_id:plan});
  if(attachErr){console.error("gym subscription attach failed",{message:attachErr.message,code:attachErr.code,details:attachErr.details,hint:attachErr.hint,gymId,subscriptionId:rz.id});return json({error_code:"subscription_attach_failed",message:attachErr.message,detail:attachErr.details,hint:attachErr.hint},500);}
  return json({gym_id:gymId,subscription_id:rz.id,short_url:rz.short_url,razorpay_key_id:kid,amount:14900,currency:"INR"});
 } catch(e){console.error("create-gym-subscription unhandled",{message:e instanceof Error?e.message:String(e),stack:e instanceof Error?e.stack:undefined});return json({error_code:"server_error",message:e instanceof Error?e.message:"Unexpected Gym subscription error"},500);}
});
