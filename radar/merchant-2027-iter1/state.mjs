export class DemoError extends Error{constructor(code,message,status=400){super(message);this.code=code;this.status=status;}}
export const CHANNELS=['bookease','merchant','unknown'];
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const clean=(s,n=120)=>String(s??'').trim().slice(0,n);
export function initial(scenario){return{scenario,version:0,synthetic:true,provider:{id:'demo-asoke',name:'บ้านนวดลมเย็น (ร้านตัวอย่าง)',area:'อโศก',confirmed:false},service:{id:'demo-massage-60',name:'นวดผ่อนคลาย',price:500,duration:60,includes:'นวด 60 นาที · ไม่มีค่าบริการเพิ่มในตัวอย่าง',published:false},slots:['10:00','11:30','14:00','15:30'].map((time,i)=>({id:'slot-'+(i+1),date:'2027-01-07',time,capacity:1,open:false})),requests:[],events:[]};}
export const reserved=(s,slotId)=>s.requests.filter(r=>r.slotId===slotId&&['offered','confirmed','attended','no_show'].includes(r.status)).length;
export function summary(s){
 const served=s.requests.filter(r=>r.status==='attended');
 const matched=(channel,visit)=>served.filter(r=>r.channel===channel&&(visit===undefined||r.firstVisit===visit));
 return{contacts:s.requests.length,offered:s.requests.filter(r=>['offered','confirmed','attended','no_show'].includes(r.status)||s.events.some(e=>e.requestId===r.id&&['confirm','offer'].includes(e.type))).length,confirmed:s.requests.filter(r=>['confirmed','attended','no_show'].includes(r.status)||s.events.some(e=>e.requestId===r.id&&e.type==='customer_confirm')).length,attended:served.length,
  newBookeaseServed:new Set(matched('bookease',true).map(r=>r.alias)).size,returningBookeaseServed:matched('bookease',false).length,unknownVisitBookeaseServed:matched('bookease',null).length,merchantServed:matched('merchant').length,unknownSourceServed:matched('unknown').length,
  servedValue:served.reduce((n,r)=>n+r.priceSnapshot,0),pending:s.requests.filter(r=>r.status==='requested').length};
}
export function view(s){return{...s,summary:summary(s),slots:s.slots.map(slot=>({...slot,reserved:reserved(s,slot.id),available:s.service.published&&slot.open&&reserved(s,slot.id)<slot.capacity}))};}
export function reduce(state,a,now=new Date().toISOString()){
 const s=structuredClone(state);let request;
 if(!a||typeof a!=='object')throw new DemoError('invalid','ข้อมูลไม่ครบ');
 const requestById=()=>{const r=s.requests.find(r=>r.id===a.requestId);if(!r)throw new DemoError('not_found','ไม่พบคำขอนี้',404);return r;};
 if(a.type==='profile'){
  const name=clean(a.name),area=clean(a.area,60);if(!name||!area)throw new DemoError('profile','กรอกชื่อร้านและย่าน');
  s.provider={...s.provider,name,area,confirmed:true};
 }else if(a.type==='publish'){
  if(a.enabled===false)s.service.published=false;
  else{if(!s.provider.confirmed)throw new DemoError('verify_first','บันทึกข้อมูลร้านตัวอย่างก่อน');
   const price=Number(a.price),duration=Number(a.duration),name=clean(a.name),includes=clean(a.includes,300);
   if(!name||!Number.isFinite(price)||price<=0||price>100000||!Number.isInteger(duration)||duration<5||duration>240)throw new DemoError('service','ตรวจชื่อ ราคา และระยะเวลาบริการ');
   s.service={...s.service,name,price,duration,includes,published:true};}
 }else if(a.type==='slots'){
  if(!Array.isArray(a.open)||a.open.some(id=>!s.slots.some(sl=>sl.id===id)))throw new DemoError('slots','เลือกคิวจากตัวอย่าง');
  s.slots=s.slots.map(slot=>({...slot,open:a.open.includes(slot.id)}));
 }else if(a.type==='request'){
  if(s.requests.length>=50)throw new DemoError('demo_limit','ชุดนี้มีคำขอมากแล้ว เริ่มชุดตัวอย่างใหม่',429);
  if(!s.service.published)throw new DemoError('not_published','ร้านยังไม่เปิดรับคำขอ',409);
  const slot=s.slots.find(sl=>sl.id===a.slotId);if(!slot||!slot.open||reserved(s,slot.id)>=slot.capacity)throw new DemoError('full','คิวนี้ไม่ว่างแล้ว เลือกเวลาอื่น',409);
  if(!CHANNELS.includes(a.channel)||!['A','B','C','D'].includes(a.alias))throw new DemoError('source','เลือกที่มาและชื่อผู้ใช้ตัวอย่าง');
  if(a.expectedPrice!=null&&Number(a.expectedPrice)!==s.service.price)throw new DemoError('price_changed','ราคาเปลี่ยนแล้ว กรุณาตรวจอีกครั้ง',409);
  request={id:'req-'+a.actionId,alias:a.alias,slotId:slot.id,channel:a.channel,firstVisit:null,status:'requested',priceSnapshot:s.service.price,serviceName:s.service.name,durationSnapshot:s.service.duration,createdAt:now};
  s.requests.push(request);
 }else if(['confirm','offer','customer_confirm','expire','cancel','attend','no_show'].includes(a.type)){
  request=requestById();
  if(['confirm','offer'].includes(a.type)){
   if(request.status!=='requested')throw new DemoError('transition','คำขอนี้ตอบแล้ว',409);
   const slot=s.slots.find(sl=>sl.id===request.slotId);if(!slot?.open||reserved(s,slot.id)>=slot.capacity)throw new DemoError('full','คิวนี้เต็มแล้ว เลือกเวลาอื่น',409);
   request.status='offered';request.offeredAt=now;
  }else if(a.type==='customer_confirm'){
   if(request.status!=='offered')throw new DemoError('offer_first','ต้องรอร้านเสนอคิวก่อน',409);
   request.status='confirmed';request.confirmedAt=now;
  }else if(a.type==='expire'){
   if(request.status!=='offered')throw new DemoError('transition','รายการนี้ไม่ได้รอลูกค้าตอบ',409);request.status='expired';
  }else if(a.type==='cancel'){
   if(!['requested','offered','confirmed'].includes(request.status))throw new DemoError('transition','ยกเลิกขั้นตอนนี้ไม่ได้แล้ว',409);request.status='cancelled';
  }else{
   if(request.status!=='confirmed')throw new DemoError('confirm_first','ต้องยืนยันนัดก่อนบันทึกผล',409);
   if(a.type==='attend'){
    if(![true,false,null].includes(a.firstVisit))throw new DemoError('visit','ระบุว่ามาร้านครั้งแรกหรือยังไม่ทราบ');
    if(a.firstVisit===true&&s.requests.some(r=>r.id!==request.id&&r.alias===request.alias&&r.status==='attended'))throw new DemoError('already_visited','ผู้ใช้ตัวอย่างนี้เคยมาแล้ว เลือกเคยมาแล้วหรือยังไม่ทราบ',409);
    request.firstVisit=a.firstVisit;request.status='attended';request.attendedAt=now;
   }else request.status='no_show';
  }
 }else throw new DemoError('action','ไม่รองรับการเปลี่ยนแปลงนี้');
 s.events.push({type:a.type,requestId:request?.id||null,at:now});s.version++;return s;
}
