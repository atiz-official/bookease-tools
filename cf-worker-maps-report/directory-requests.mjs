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

export async function directoryRequests(env,request,{now=Date.now(),forward=fetch,authorize=async()=>false}={}) {
 if(env.DIRECTORY_REQUESTS_ENABLED!=='on'||!env.GROWTH_DB)return result(503,{error:'not_configured'});
 const db=env.GROWTH_DB,url=new URL(request.url);
 if(url.pathname.endsWith('/registry')&&request.method==='GET'){
  const rows=await db.prepare('SELECT record_json FROM directory_registry').bind().all();
  return result(200,{ok:true,clinics:rows.results.map(r=>JSON.parse(r.record_json))});
 }
 if(url.pathname.endsWith('/review')&&request.method==='POST'){
  if(!await authorize(request.headers.get('Authorization')?.replace(/^Bearer /,'')||''))return result(403,{error:'admin_required'});
  let b;try{b=await request.json();}catch{return result(400,{error:'invalid_json'});}
  if(!['approve','reject'].includes(b.decision)||!['official_channel_confirmed','drease_authorized_admin'].includes(b.proofMethod)||clean(b.evidenceRef,200).length<8)return result(400,{error:'verification_evidence_required'});
  const row=await db.prepare('SELECT * FROM directory_requests WHERE id=? AND expires_at>?').bind(clean(b.id),now).first();
  if(!row)return result(404,{error:'not_found'});
  if(row.status!=='pending_verification')return result(409,{error:'already_reviewed'});
  const payload=JSON.parse(row.payload);
  const clinicId=row.clinic_id||'owner-'+row.id;
  const writes=[];
  if(b.decision==='approve'){
   const known=byId.get(row.clinic_id);
   const record=known?{id:known.id,name:known.name,nameTh:known.nameTh,category:known.category,areaKey:known.area,ownerVerified:true}
    :{id:clinicId,name:payload.clinicName,nameTh:null,category:payload.category,areaKey:payload.area,address:payload.address,treatments:[],lat:null,lng:null,ownerVerified:true,isNew:true};
   record._identityKey=record.areaKey+'|'+norm(record.name);
   // Do not overwrite a previously verified listing during a competing claim.
   const claimed=await db.prepare('SELECT clinic_id FROM directory_registry WHERE clinic_id=?').bind(clinicId).first();
   if(claimed)return result(409,{error:'already_claimed'});
   writes.push(db.prepare('INSERT INTO directory_registry(clinic_id,record_json,updated_at) VALUES(?,?,?)').bind(clinicId,JSON.stringify(record),now));
  }
  writes.push(db.prepare('INSERT INTO directory_reviews(request_id,decision,proof_method,evidence_ref,reviewed_at) VALUES(?,?,?,?,?)').bind(row.id,b.decision,b.proofMethod,clean(b.evidenceRef,200),now));
  writes.push(db.prepare('UPDATE directory_requests SET status=?,clinic_id=? WHERE id=? AND status=?').bind(b.decision==='approve'?'verified':'rejected',clinicId,row.id,'pending_verification'));
  try{await db.batch(writes);}catch(e){if(/UNIQUE constraint failed/.test(String(e)))return result(409,{error:'identity_conflict'});throw e;}
  return result(200,{ok:true,status:b.decision==='approve'?'verified':'rejected'});
 }
 if(url.pathname.endsWith('/changes')&&request.method==='POST'){
  let b;try{b=await request.json();}catch{return result(400,{error:'invalid_json'});}
  const secret=request.headers.get('Authorization')?.replace(/^Bearer /,'')||'';
  const row=await db.prepare('SELECT clinic_id FROM directory_requests WHERE id=? AND token_hash=? AND status=? AND expires_at>?').bind(clean(b.id),await hash(secret),'verified',now).first();
  if(!row)return result(403,{error:'verified_owner_required'});
  const prior=await db.prepare('SELECT record_json FROM directory_registry WHERE clinic_id=?').bind(row.clinic_id).first();
  if(!prior)return result(409,{error:'listing_not_ready'});
  const name=clean(b.name),address=clean(b.address,400),hours=clean(b.hours,240);
  if(!name||address.length<5)return result(400,{error:'invalid_fields'});
  let officialUrl='';if(b.officialUrl){try{const u=new URL(b.officialUrl);if(u.protocol!=='https:'||u.username||u.password)throw Error();officialUrl=u.href.slice(0,500);}catch{return result(400,{error:'invalid_url'});}}
  const record={...JSON.parse(prior.record_json),name,nameTh:null,address,hours,officialUrl};
  record._identityKey=record.areaKey+'|'+norm(name);
  // No ownership, branch, tenant or booking-link changes accepted from this form.
  await db.prepare('UPDATE directory_registry SET record_json=?,updated_at=? WHERE clinic_id=?').bind(JSON.stringify(record),now,row.clinic_id).run();
  return result(200,{ok:true,clinic:record});
 }
 if(request.method==='GET') {
  const id=url.searchParams.get('id')||'';
  const auth=request.headers.get('Authorization')||'';
  if(!/^Bearer [a-f0-9]{64}$/.test(auth))return result(401,{error:'unauthorized'});
  const row=await db.prepare('SELECT id,kind,clinic_id,status,created_at,expires_at,lead_status FROM directory_requests WHERE id=? AND token_hash=? AND expires_at>?').bind(id,await hash(auth.slice(7)),now).first();
  if(!row)return result(404,{error:'not_found'});
  const listing=row.status==='verified'?await db.prepare('SELECT record_json FROM directory_registry WHERE clinic_id=?').bind(row.clinic_id).first():null;
  return result(200,{ok:true,request:row,ownerVerified:row.status==='verified',listing:listing?JSON.parse(listing.record_json):null});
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
  const published=await db.prepare('SELECT record_json FROM directory_registry').bind().all();
  const additional=published.results.map(r=>{const c=JSON.parse(r.record_json);return{id:c.id,name:c.name,nameTh:c.nameTh,area:c.areaKey};});
  const duplicates=[...new Map([...catalog,...additional].filter(c=>c.area===area&&[c.name,c.nameTh].some(n=>n&&norm(n)===norm(clinicName))).map(c=>[c.id,c])).values()].slice(0,5);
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
