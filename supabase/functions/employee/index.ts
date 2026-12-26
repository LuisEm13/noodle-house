import {createClient} from 'npm:@supabase/supabase-js@2'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'}
const result=(status:number,message:string)=>Response.json({message},{status,headers})
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers})
 const token=req.headers.get('Authorization')
 if(!token||req.method!=='POST')return result(401,'Authorization required')
 const url=Deno.env.get('SUPABASE_URL')!
 const client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:token}}})
 const {data,error}=await client.rpc('nh_is_owner')
 if(error||data!==true)return result(403,'Owner account required')
 const {email}=await req.json()
 if(typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email))return result(400,'Valid email required')
 const server=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
 const invite=await server.auth.admin.inviteUserByEmail(email.trim().toLowerCase())
 if(invite.error&&!['email_exists','user_already_exists'].includes(invite.error.code||''))return result(400,'Invite failed')
 return result(200,'Account ready for staff assignment')
})
