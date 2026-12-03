import { timingSafeEqual, createHash } from 'node:crypto';
const SITE='https://aninha-milly-atendimento-ia.vercel.app';
const digest=v=>createHash('sha256').update(v).digest();
const templates=Object.freeze({retirada:{name:'aninha_milly_confirmacao_retirada_teste',text:'Sua encomenda de número {{1}} está pronta para retirada na loja. Obrigada pela preferência!',example:['1234']},encomenda:{name:'aninha_milly_confirmacao_encomenda_teste',text:'Sua encomenda de número {{1}} foi confirmada. A retirada está prevista para {{2}}. Obrigada pela preferência!',example:['1234','05/12/2026 às 15h']}});
const reply=(res,status,data)=>res.status(status).json(data);
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return reply(res,405,{error:'Método não permitido.'})}
  if(req.headers.origin!==SITE||!String(req.headers['content-type']||'').startsWith('application/json'))return reply(res,403,{error:'Origem não permitida.'});
  const key=process.env.WA_TEST_ACCESS_KEY||'';
  if(key.length<32)return reply(res,503,{error:'Área desativada. Configure a chave de acesso de teste na Vercel.'});
  const supplied=String(req.headers.authorization||'');
  if(!timingSafeEqual(digest(supplied),digest('Bearer '+key)))return reply(res,401,{error:'Chave de acesso incorreta.'});
  let body=req.body;
  if(typeof body==='string'){try{body=JSON.parse(body)}catch{return reply(res,400,{error:'JSON inválido.'})}}
  if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'Requisição inválida.'});
  const token=process.env.WA_TEST_TOKEN||'', phone=process.env.WA_TEST_PHONE_ID||'', waba=process.env.WA_TEST_WABA_ID||'', to=process.env.WA_TEST_RECIPIENT||'', version=process.env.WA_GRAPH_VERSION||'v27.0';
  const checks={token:!!token,phoneId:/^\d{5,25}$/.test(phone),wabaId:/^\d{5,25}$/.test(waba),recipient:/^[1-9]\d{7,14}$/.test(to),version:/^v\d{1,2}\.0$/.test(version)};
  if(body.action==='status')return reply(res,200,{configured:Object.values(checks).every(Boolean),checks,mode:'teste manual',automatic:false});
  if(!Object.values(checks).every(Boolean))return reply(res,503,{error:'Complete as variáveis de teste na Vercel.'});
  if(process.env.WA_TEST_ENABLED!=='true')return reply(res,403,{error:'Envio e criação desativados. Revise a conta de teste e configure WA_TEST_ENABLED=true.'});
  const base='https://graph.facebook.com/'+version+'/';
  async function graph(path,payload){
    const response=await fetch(base+path,{method:payload?'POST':'GET',headers:{Authorization:'Bearer '+token,...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(12000),redirect:'error'});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.error){const error=new Error('Meta recusou a operação.');error.meta={code:data.error?.code??null,subcode:data.error?.error_subcode??null,trace:data.error?.fbtrace_id??null,httpStatus:response.status};throw error}
    return data;
  }
  try{
    if(body.action==='send'){
      if(body.confirm!==true)return reply(res,400,{error:'Confirme o envio ao destinatário autorizado.'});
      const data=await graph(phone+'/messages',{messaging_product:'whatsapp',recipient_type:'individual',to,type:'template',template:{name:'hello_world',language:{code:'en_US'}}});
      return reply(res,200,{accepted:!!data.messages?.[0]?.id,id:data.messages?.[0]?.id||null,status:data.messages?.[0]?.message_status||'recebido pela API',note:'Aceitação pela API não comprova entrega. Confira no WhatsApp do destinatário.'});
    }
    if(body.action==='template'){
      const kind=body.templateVariant??'retirada';
      if(kind!=='retirada'&&kind!=='encomenda')return reply(res,400,{error:'Modelo inválido.'});
      const {name,text,example}=templates[kind];
      if(body.confirm!==true)return reply(res,400,{error:'Confirme a criação na conta de teste.'});
      const existing=await graph(waba+'/message_templates?name='+name+'&fields=id,name,status,category&limit=20');
      const found=existing.data?.find(x=>x.name===name);
      if(found)return reply(res,200,{name,created:false,existing:true,id:found.id,status:found.status,category:found.category});
      const data=await graph(waba+'/message_templates',{name,language:'pt_BR',category:'UTILITY',components:[{type:'BODY',text,example:{body_text:[example]}}]});
      return reply(res,200,{name,created:!!data.id,id:data.id||null,status:data.status||'solicitado',category:data.category||'UTILITY',note:'A aprovação do modelo depende da Meta.'});
    }
    return reply(res,400,{error:'Ação inválida.'});
  }catch(e){return reply(res,502,{error:e.meta?'A Meta recusou a operação. Confira o código de erro.':'Não foi possível consultar a Meta.',...(e.meta?{meta:e.meta}:{})})}
}
