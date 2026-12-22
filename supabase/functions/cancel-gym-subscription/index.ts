import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...CORS,"Content-Type":"application/json"}});
serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
 if(req.method!=="POST")return json({error_code:"method_not_allowed"},405);
 try{
  const auth=req.headers.get("Authorization");if(!auth)return json({error_code:"missing_auth"},401);
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!key)return json({error_code:"server_misconfiguration"},500);
  const client=createClient(url,anon,{global:{headers:{Authorization:auth}}});const {data:{user},error}=await client.auth.getUser(auth.replace("Bearer ",""));if(error||!user)return json({error_code:"invalid_token"},401);
  const {gym_id:gymId}=await req.json().catch(()=>({}));if(typeof gymId!=="string")return json({error_code:"invalid_gym"},400);
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:g}=await admin.from("gyms").select("id,owner_id").eq("id",gymId).maybeSingle();if(!g)return json({error_code:"not_gym_owner"},403);
  const {data:coowner}=await admin.from("gym_co_owners").select("user_id").eq("gym_id",gymId).eq("user_id",user.id).maybeSingle();if(g.owner_id!==user.id&&!coowner)return json({error_code:"not_gym_owner"},403);
  const {data:b}=await admin.from("gym_billing").select("razorpay_subscription_id,current_period_end,status").eq("gym_id",gymId).maybeSingle();if(!b?.razorpay_subscription_id)return json({error_code:"subscription_not_found"},404);
  if(b.status==="cancelled")return json({ok:true,already_cancelled:true,current_period_end:b.current_period_end});
  const kid=Deno.env.get("RAZORPAY_KEY_ID"),secret=Deno.env.get("RAZORPAY_KEY_SECRET");if(!kid||!secret)return json({error_code:"razorpay_misconfiguration"},500);
  const res=await fetch(`https://api.razorpay.com/v1/subscriptions/${b.razorpay_subscription_id}/cancel`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Basic ${btoa(`${kid}:${secret}`)}`},body:JSON.stringify({cancel_at_cycle_end:1})});
  if(!res.ok){console.error("gym subscription cancel failed",res.status,(await res.text()).slice(0,300));return json({error_code:"razorpay_cancel_failed"},502);}
  return json({ok:true,current_period_end:b.current_period_end});
 }catch(e){console.error("cancel-gym-subscription",e);return json({error_code:"server_error"},500);}
});
