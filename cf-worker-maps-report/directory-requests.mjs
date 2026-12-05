// Additive directory intake. A request NEVER grants ownership or publishes a listing.
// Source identities come from our catalog, never from an applicant's claimed name.
import catalog from './directory-catalog.json' with { type: 'json' };
const byId=new Map(catalog.map(c=>[c.id,c]));
const areas=new Set(catalog.map(c=>c.area));
const types=new Set(['aesthetic','dental','medical','physio','surgery','hair']);
const clean=(s,n=160)=>String(s??'').trim().slice(0,n);
const norm=s=>clean(s).normalize('NFKC').toLowerCase().replace(/[^a-z0-9\u0e00-\u0e7f]/g,'');
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,'0')).join('');
const token=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const result=(status,body)=>({status,body});
const phone=s=>{const d=clean(s).replace(/[^\d+]/g,'');return /^0\d{8,9}$/.test(d)?'+66'+d.slice(1):/^\+\d{9,15}$/.test(d)?d:null;};

export async function cleanupDirectoryRequests(env,now=Date.now()) {
 if(env.DIRECTORY_REQUESTS_ENABLED!=='on'||!env.GROWTH_DB)return;
 await env.GROWTH_DB.prepare('DELETE FROM directory_requests WHERE expires_at<=?').bind(now).run();
 await env.GROWTH_DB.prepare('DELETE FROM directory_request_limits WHERE expires_at<=?').bind(now).run();
 console.log('[directory] retention sweep completed',new Date(now).toISOString());
}

export async function directoryRequests(env,request,{now=Date.now(),forward=fetch}={}) {
 if(env.DIRECTORY_REQUESTS_ENABLED!=='on'||!env.GROWTH_DB)return result(503,{error:'not_configured'});
 const db=env.GROWTH_DB,url=new URL(request.url);
 if(request.method==='GET') {
  const id=url.searchParams.get('id')||'';
  const auth=request.headers.get('Authorization')||'';
  if(!/^Bearer [a-f0-9]{64}$/.test(auth))return result(401,{error:'unauthorized'});
  const row=await db.prepare('SELECT id,kind,clinic_id,status,created_at,expires_at,lead_status FROM directory_requests WHERE id=? AND token_hash=? AND expires_at>?').bind(id,await hash(auth.slice(7)),now).first();
  return row?result(200,{ok:true,request:row}):result(404,{error:'not_found'});
 }
 if(request.method!=='POST')return result(405,{error:'method_not_allowed'});
 if(Number(request.headers.get('content-length')||0)>8192)return result(413,{error:'too_large'});
 const raw=await request.text();if(raw.length>8192)return result(413,{error:'too_large'});
 let b;try{b=JSON.parse(raw);}catch{return result(400,{error:'invalid_json'});}
 if(!b||Array.isArray(b)||typeof b!=='object')return result(400,{error:'invalid_fields'});
 if(b.website)return result(400,{error:'invalid_fields'}); // honeypot, no false success receipt
 if(!['claim','new'].includes(b.kind)||b.consent!==true)return result(400,{error:'consent_required'});
 const contactName=clean(b.contactName,80),contactPhone=phone(b.phone);
 if(!contactName||!contactPhone||!['owner','manager','staff'].includes(b.role))return result(400,{error:'invalid_contact'});
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 const rateKey=await hash(ip+':'+Math.floor(now/86400000));
 const limit=await db.prepare('INSERT INTO directory_request_limits(key,used,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET used=used+1 WHERE used<5 RETURNING used').bind(rateKey,now+2*86400000).first();
 if(!limit)return result(429,{error:'too_many'});
 let clinic=b.kind==='claim'?byId.get(b.clinicId):undefined,detail;
 if(b.kind==='claim'){
  if(!clinic)return result(404,{error:'clinic_not_found'});
  detail={clinicName:clinic.name,area:clinic.area,category:clinic.category};
 }else{
  const clinicName=clean(b.clinicName),area=clean(b.area),category=clean(b.category),address=clean(b.address,400);
  if(!clinicName||!areas.has(area)||!types.has(category)||address.length<5)return result(400,{error:'invalid_clinic'});
  const duplicates=catalog.filter(c=>c.area===area&&[c.name,c.nameTh].some(n=>n&&norm(n)===norm(clinicName))).slice(0,5);
  if(duplicates.length)return result(409,{error:'existing_clinic',candidates:duplicates});
  detail={clinicName,area,category,address};
 }
 let officialUrl='';if(b.officialUrl){try{const u=new URL(b.officialUrl);if(u.protocol!=='https:'||u.username||u.password)throw Error();officialUrl=u.href.slice(0,500);}catch{return result(400,{error:'invalid_url'});}}
 const id=crypto.randomUUID(),receiptToken=token();
 const payload={...detail,contactName,phone:contactPhone,role:b.role,officialUrl,consentAt:now,consentVersion:'directory-owner-2026-12-05'};
 await db.prepare('INSERT INTO directory_requests(id,token_hash,kind,clinic_id,payload,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,await hash(receiptToken),b.kind,clinic?.id||null,JSON.stringify(payload),'pending_verification',now,now+90*86400000).run();
 // A failed CRM forward does not lose the durable intake. No contact is sent to clinics here.
 if(env.ATIZ_ONE_CAPTURE_SECRET){
  let leadStatus='retry_required';
  try{
   const res=await forward('https://one.atiz.com/api/leads/capture',{method:'POST',headers:{'content-type':'application/json','x-capture-secret':env.ATIZ_ONE_CAPTURE_SECRET},body:JSON.stringify({source:'website',product:'Dr.Ease',businessType:'clinic',channelDetail:'bookease-directory-'+b.kind,customerName:contactName,phone:contactPhone,text:`คำขอ ${id}: ${detail.clinicName} (${detail.area}) · รอยืนยันสิทธิ์ · ห้ามถือว่า claim แล้ว`})});
   if(res.ok)leadStatus='forwarded';
  }catch{/* Status is persisted below; do not log applicant details. */}
  await db.prepare('UPDATE directory_requests SET lead_status=? WHERE id=?').bind(leadStatus,id).run();
 }
 await db.prepare('DELETE FROM directory_requests WHERE expires_at<=?').bind(now).run();
 await db.prepare('DELETE FROM directory_request_limits WHERE expires_at<=?').bind(now).run();
 return result(201,{ok:true,id,receiptToken,status:'pending_verification',ownerVerified:false,published:false});
}
