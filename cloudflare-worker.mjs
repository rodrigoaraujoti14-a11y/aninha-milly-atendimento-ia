import {handleAtendimento} from './api/atendimento-ia.mjs';
const ORIGIN='https://aninha-milly-atendimento-ia.rodrigoaraujoti14.workers.dev';
const MAX_BODY=262144;
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
async function readBody(request){
 if(Number(request.headers.get('content-length')||0)>MAX_BODY)throw new RangeError('body');
 const reader=request.body?.getReader();if(!reader) return null;
 let size=0,chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw new RangeError('body')}chunks.push(value)}}
 finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return JSON.parse(new TextDecoder().decode(bytes));
}
// Canal separado da Aninha&Milly. Nunca processa mensagens reais nesta etapa.
const webhookText=(value,status=200,headers={})=>new Response(value,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
const idOK=v=>typeof v==='string'&&/^\d{5,25}$/.test(v);
const secretOK=v=>typeof v==='string'&&v.length>=32&&v.length<=512;
async function sameSecret(a,b){
 if(typeof a!=='string'||a.length>512||!secretOK(b))return false;
 const enc=new TextEncoder();
 const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a)),crypto.subtle.digest('SHA-256',enc.encode(b))]);
 const xx=new Uint8Array(x),yy=new Uint8Array(y);let diff=0;for(let i=0;i<xx.length;i++)diff|=xx[i]^yy[i];return diff===0;
}
async function rawWebhook(request){
 if(Number(request.headers.get('content-length')||0)>MAX_BODY)throw new RangeError('body');
 const reader=request.body?.getReader();if(!reader)throw Error('body');
 let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw new RangeError('body')}chunks.push(value)}}finally{reader.releaseLock()}
 const raw=new Uint8Array(size);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength}return raw;
}
async function verifiedSignature(raw,signature,secret){
 if(!secretOK(secret)||!/^sha256=[0-9a-f]{64}$/i.test(signature||''))return false;
 const hex=signature.slice(7),sig=Uint8Array.from(hex.match(/../g),x=>parseInt(x,16));
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 return crypto.subtle.verify('HMAC',key,sig,raw);
}
async function whatsappWebhook(request,env,url){
 if(url.origin!==ORIGIN)return webhookText('Forbidden',403);
 // A verification flag alone cannot enable receiving events or sending anything.
 if(request.method==='GET'){
  if(env.AM_WA_VERIFY_ENABLED!=='true'||!secretOK(env.AM_WA_VERIFY_TOKEN))return webhookText('Disabled',503);
  const mode=url.searchParams.get('hub.mode'),challenge=url.searchParams.get('hub.challenge'),token=url.searchParams.get('hub.verify_token');
  if(mode!=='subscribe'||!/^\d{1,64}$/.test(challenge||'')||!await sameSecret(token,env.AM_WA_VERIFY_TOKEN))return webhookText('Forbidden',403);
  return webhookText(challenge);
 }
 if(request.method!=='POST')return webhookText('Method not allowed',405,{Allow:'GET, POST'});
 if(env.AM_WA_DRY_RUN_ENABLED!=='true'||!secretOK(env.AM_WA_APP_SECRET)||!idOK(env.AM_WA_TEST_WABA_ID)||!idOK(env.AM_WA_TEST_PHONE_ID))return webhookText('Disabled',503);
 if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return webhookText('Unsupported media type',415);
 let raw;try{raw=await rawWebhook(request)}catch(e){return webhookText(e instanceof RangeError?'Too large':'Invalid body',e instanceof RangeError?413:400)}
 if(!await verifiedSignature(raw,request.headers.get('x-hub-signature-256'),env.AM_WA_APP_SECRET))return webhookText('Forbidden',403);
 let payload;try{payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}catch{return webhookText('Invalid JSON',400)}
 if(payload?.object!=='whatsapp_business_account'||!Array.isArray(payload.entry)||!payload.entry.length)return webhookText('Invalid event',400);
 // Reject mixed-account batches in their entirety. No event data is logged, saved or sent to AI.
 for(const entry of payload.entry){
  if(entry?.id!==env.AM_WA_TEST_WABA_ID||!Array.isArray(entry.changes)||!entry.changes.length)return webhookText('Account not permitted',403);
  for(const change of entry.changes){if(change?.field!=='messages'||change.value?.messaging_product!=='whatsapp'||change.value?.metadata?.phone_number_id!==env.AM_WA_TEST_PHONE_ID)return webhookText('Account not permitted',403)}
 }
 return webhookText('TEST ONLY - discarded');
}


async function authorizeWhatsAppAdmin(request,url){
 if(request.method!=='POST')return json({error:'Método não permitido.'},405,{Allow:'POST'});
 if(url.origin!==ORIGIN||request.headers.get('origin')!==ORIGIN||request.headers.get('x-am-auth')!=='supabase')return json({error:'Origem não autorizada.'},403);
 const authorization=request.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]{20,5000}$/.test(authorization))return json({error:'Sessão inválida.'},401);
 const base='https://xecjkdpgrdfmgwvseyat.supabase.co';
 const headers={apikey:'sb_publishable_88jhb7kZXlCO-Qb9r8hnAw_-fTtyv5p',Authorization:authorization};
 try{
  const [u,t]=await Promise.all([fetch(base+'/auth/v1/user',{headers,redirect:'manual',signal:AbortSignal.timeout(5000)}),fetch(base+'/rest/v1/equipe?select=ativo,papel',{headers,redirect:'manual',signal:AbortSignal.timeout(5000)})]);
  if(!u.ok||!t.ok)return json({error:'Sessão inválida ou sem acesso.'},401);
  const user=await u.json(),members=await t.json();
  // AAL is read only after the same signed token is validated by Supabase.
  const part=authorization.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const claims=JSON.parse(atob(part.padEnd(Math.ceil(part.length/4)*4,'=')));
  if(!user.id||user.id!==claims.sub||claims.aal!=='aal2'||members.length!==1||members[0].ativo!==true||members[0].papel!=='administrador')return json({error:'Entre como administrador com verificação em duas etapas.'},403);
 }catch{return json({error:'Não foi possível validar a sessão.'},503)}
 return null;
}
async function whatsappDiagnostic(request,env,url){
 const denied=await authorizeWhatsAppAdmin(request,url);if(denied)return denied;
 const access=env.AM_WA_ACCESS_TOKEN,waba=env.AM_WA_TEST_WABA_ID,phone=env.AM_WA_TEST_PHONE_ID;
 if(typeof access!=='string'||access.length<32||access.length>4096||!idOK(waba)||!idOK(phone))return json({error:'Confira o token e os identificadores de teste na Cloudflare.'},503);
 // Read-only, fixed host, fixed test IDs. No caller-supplied Graph paths.
 const graph='https://graph.facebook.com/v27.0/';
 async function get(path){
  try{const res=await fetch(graph+path,{headers:{Authorization:'Bearer '+access},redirect:'manual',signal:AbortSignal.timeout(10000)});
   const data=await res.json().catch(()=>({}));return {ok:res.ok&&!data.error,status:res.status,code:Number.isInteger(data.error?.code)?data.error.code:null,subcode:Number.isInteger(data.error?.error_subcode)?data.error.error_subcode:null,data};
  }catch{return {ok:false,status:0,code:null,subcode:null,data:{}}}
 }
 const [a,b,c]=await Promise.all([get(waba+'?fields=id'),get(phone+'?fields=id'),get(waba+'/phone_numbers?fields=id&limit=100')]);
 const account=a.ok&&a.data.id===waba,number=b.ok&&b.data.id===phone,linked=c.ok&&Array.isArray(c.data.data)&&c.data.data.some(x=>x.id===phone);
 const publicCheck=(r,ok)=>({ok,http:r.status,code:r.code,subcode:r.subcode});
 return json({account:publicCheck(a,account),number:publicCheck(b,number),linked:publicCheck(c,linked),verified:account&&number&&linked,automatic:false,mode:'read-only'});
}


async function whatsappManualTest(request,env,url){
 const denied=await authorizeWhatsAppAdmin(request,url);if(denied)return denied;
 if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return json({error:'Formato não permitido.'},415);
 let body;try{body=await readBody(request)}catch(e){return json({error:'Solicitação inválida.'},e instanceof RangeError?413:400)}
 if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'Solicitação inválida.'},400);
 const access=env.AM_WA_ACCESS_TOKEN,to=env.AM_WA_TEST_RECIPIENT,phone=env.AM_WA_TEST_PHONE_ID,waba=env.AM_WA_TEST_WABA_ID;
 // Explicitly pin the Meta sandbox IDs, in addition to checking the deployment configuration.
 const sandbox=phone==='1322966294241786'&&waba==='1139836548951887';
 const configured=sandbox&&typeof access==='string'&&access.length>=32&&access.length<=4096&&typeof to==='string'&&/^[1-9]\d{7,14}$/.test(to);
 const enabled=env.AM_WA_MANUAL_TEST_ENABLED==='true';
 if(body.action==='status')return json({configured,enabled,recipientSuffix:configured?to.slice(-4):null,automatic:false});
 if(body.action!=='send')return json({error:'Ação inválida.'},400);
 if(!enabled||!configured)return json({error:'Envio manual de teste desativado ou incompleto na Cloudflare.'},503);
 if(body.confirm!==true||typeof body.recipientSuffix!=='string'||body.recipientSuffix!==to.slice(-4))return json({error:'Confirme os quatro últimos dígitos do destinatário autorizado.'},400);
 if(Object.keys(body).some(k=>!['action','confirm','recipientSuffix'].includes(k)))return json({error:'Somente o modelo fixo de teste é permitido.'},400);
 try{
  const res=await fetch('https://graph.facebook.com/v27.0/'+phone+'/messages',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(12000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to,type:'template',template:{name:'hello_world',language:{code:'en_US'}}})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok||data.error)return json({error:'Meta recusou o envio de teste.',http:res.status,code:Number.isInteger(data.error?.code)?data.error.code:null,subcode:Number.isInteger(data.error?.error_subcode)?data.error.error_subcode:null},502);
  if(typeof data.messages?.[0]?.id!=='string'||!data.messages[0].id)return json({error:'A Meta não confirmou o aceite. Confira o WhatsApp antes de repetir.'},502);
  return json({accepted:true,automatic:false,note:'Aceito pela API. Confira a entrega no WhatsApp autorizado.'});
 }catch{return json({error:'Resultado incerto. Confira o WhatsApp antes de repetir; não há reenvio automático.'},502)}
}

export default {async fetch(request,env){
 const url=new URL(request.url),path=url.pathname;
 if(path==='/api/atendimento-ia'){
  if(request.method!=='POST')return json({error:'Método não permitido.'},405,{Allow:'POST'});
  if(request.headers.get('origin')!==ORIGIN||url.origin!==ORIGIN||!(request.headers.get('content-type')||'').startsWith('application/json'))return json({error:'Origem não permitida.'},403);
  if(request.headers.get('x-am-auth')!=='supabase')return json({error:'Use o login da central online na Cloudflare.'},403);
  let body;try{body=await readBody(request)}catch(e){return json({error:e instanceof RangeError?'Solicitação muito grande.':'JSON inválido.'},e instanceof RangeError?413:400)}
  let status=200,response;
  const headers={};
  const res={setHeader(k,v){headers[k]=v},status(n){status=n;return this},json(data){response=json(data,status,headers);return response}};
  try{await handleAtendimento({method:request.method,headers:Object.fromEntries(request.headers),body},res,{AI_GATEWAY_API_KEY:env.AI_GATEWAY_API_KEY,AM_AI_ENABLED:env.AM_AI_ENABLED},ORIGIN);return response||json({error:'Resposta da IA indisponível.'},502)}catch{return json({error:'Erro interno ao consultar IA.'},500)}
 }
 if(path==='/api/whatsapp-manual-test')return whatsappManualTest(request,env,url);
 if(path==='/api/whatsapp-diagnostic')return whatsappDiagnostic(request,env,url);
 if(path==='/api/whatsapp-webhook'){try{return await whatsappWebhook(request,env,url)}catch{return webhookText('Webhook unavailable',503)}}
 if(path==='/api/whatsapp-test')return json({error:'Teste de WhatsApp não habilitado na Cloudflare.'},503);
 if(path.startsWith('/api/'))return json({error:'Rota não encontrada.'},404);
 return env.ASSETS.fetch(request);
}};
