import {initial,reduce,view,UUID,DemoError} from './state.mjs';
export function createWorker(assets={}){
 const json=(body,status=200,origin='')=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','X-Robots-Tag':'noindex,nofollow','Access-Control-Allow-Origin':origin||'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
 const load=async(db,id)=>{const row=await db.prepare('SELECT state_json FROM demo_scenarios WHERE id=?').bind(id).first();return row?JSON.parse(row.state_json):null;};
 return{async fetch(request,env){
  const url=new URL(request.url),origin=request.headers.get('Origin')||'';
  const validOrigin=!origin||origin===url.origin||/^https:\/\/[a-z0-9-]+\.atizinno\.chatgpt\.site$/.test(origin)||origin==='https://bookease.co'||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if(!validOrigin)return json({error:'origin_forbidden'},403);
  if(request.method==='OPTIONS')return json({ok:true},200,origin);
  if(url.pathname==='/healthz')return json({preview:true,synthetic:true,db:!!env.DB,apiVersion:1});
  if(url.pathname==='/api/demo')try{
   if(!env.DB)return json({error:'db_unavailable',message:'พื้นที่ตัวอย่างยังไม่พร้อม'},503,origin);
   if(request.method==='GET'){
    const id=url.searchParams.get('scenario')||crypto.randomUUID();if(!UUID.test(id))return json({error:'bad_scenario',message:'ลิงก์ตัวอย่างไม่ถูกต้อง'},400,origin);
    let s=await load(env.DB,id);if(!s){s=initial(id);await env.DB.prepare('INSERT OR IGNORE INTO demo_scenarios(id,state_json,version,updated_at) VALUES(?,?,0,?)').bind(id,JSON.stringify(s),Date.now()).run();s=await load(env.DB,id);}
    return json(view(s),200,origin);
   }
   if(request.method!=='POST')return json({error:'method'},405,origin);
   const raw=await request.text();if(raw.length>4096)return json({error:'too_large'},413,origin);
   let a;try{a=JSON.parse(raw);}catch{return json({error:'bad_json'},400,origin);}
   if(!a||!UUID.test(a.scenario)||!UUID.test(a.actionId))return json({error:'bad_id',message:'รหัสตัวอย่างไม่ถูกต้อง'},400,origin);
   for(let attempt=0;attempt<5;attempt++){
    const old=await load(env.DB,a.scenario);if(!old)return json({error:'not_found',message:'ไม่พบชุดตัวอย่าง'},404,origin);
    const done=await env.DB.prepare('SELECT result_version FROM demo_actions WHERE scenario=? AND action_id=?').bind(a.scenario,a.actionId).first();
    if(done)return json(view(old),200,origin);
    const next=reduce(old,a);
    try{
     const results=await env.DB.batch([
      env.DB.prepare('UPDATE demo_scenarios SET state_json=?,version=?,updated_at=? WHERE id=? AND version=?').bind(JSON.stringify(next),next.version,Date.now(),old.scenario,old.version),
      env.DB.prepare('INSERT INTO demo_actions(scenario,action_id,result_version) SELECT ?,?,? WHERE changes()=1').bind(old.scenario,a.actionId,next.version)
     ]);
     if(results[0].meta?.changes)return json(view(next),200,origin);
    }catch(e){if(!/UNIQUE constraint/.test(String(e)))throw e;}
   }return json({error:'conflict',message:'มีข้อมูลใหม่ กรุณาลองอีกครั้ง'},409,origin);
  }catch(e){if(e instanceof DemoError)return json({error:e.code,message:e.message},e.status,origin);console.error('[merchant-demo] storage error');return json({error:'storage',message:'บันทึกไม่สำเร็จ กรุณาลองใหม่'},503,origin);}
  const pathname=url.pathname==='/'?'/index.html':url.pathname;
  const asset=assets[pathname];if(!asset)return new Response('Not found',{status:404});
  return new Response(asset.body,{headers:{'content-type':asset.type,'X-Robots-Tag':'noindex,nofollow,noarchive','cache-control':'no-cache','Referrer-Policy':'no-referrer'}});
 }};
}
export default createWorker();
