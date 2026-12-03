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
 if(path==='/api/whatsapp-test')return json({error:'Teste de WhatsApp não habilitado na Cloudflare.'},503);
 if(path.startsWith('/api/'))return json({error:'Rota não encontrada.'},404);
 return env.ASSETS.fetch(request);
}};
