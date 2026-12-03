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
 if(path==='/api/whatsapp-webhook'){try{return await whatsappWebhook(request,env,url)}catch{return webhookText('Webhook unavailable',503)}}
 if(path==='/api/whatsapp-test')return json({error:'Teste de WhatsApp não habilitado na Cloudflare.'},503);
 if(path.startsWith('/api/'))return json({error:'Rota não encontrada.'},404);
 return env.ASSETS.fetch(request);
}};
