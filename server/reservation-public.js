import {notifyBooking} from './reservation-mail.js';
import {createHash,randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {query} from './reservation-admin.js';
import {initialSettings,validSlot} from './reservation-rules.js';
import {eventLimits,scheduleForDate,chooseTable,usesTableInventory,validDate} from './reservation-inventory.js';
import {insertBooking,insertTableBooking,inventorySnapshot} from './reservation-queries.js';
const allowedOrigins=new Set(['https://menu.beefhouse-marseille.fr','https://reservation.beefhouse-marseille.fr','https://menubeefhouse.vercel.app',...(process.env.RESERVATIONS_PUBLIC_ORIGINS||'').split(',').filter(Boolean)]);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export async function publicSettings(run=query){const {row}=await run('SELECT value FROM settings WHERE id=1');const s=row?JSON.parse(row.value):initialSettings;return {instantBooking:s.instantBooking===true,enabled:s.enabled,maxGuests:s.maxGuests,daysAhead:s.daysAhead,leadHours:s.leadHours,slotsByDay:s.slotsByDay,privacyContact:s.privacyContact,events:(s.events||[]).filter(e=>e.enabled).map(e=>({...eventLimits(s,e),id:e.id,name:e.name,date:e.date}))};}
const calculateSlots=(s,date,guests,bookings)=>{const schedule=scheduleForDate(s,date);return schedule.slots.map(time=>({time,available:validSlot(s,date,time,guests)&&(usesTableInventory(schedule,time)?Boolean(chooseTable(schedule,date,time,guests,bookings)):bookings.filter(b=>b.date===date&&b.time===time).reduce((n,b)=>n+b.guests,0)+guests<=schedule.capacity)}));};
export async function availability(date,guests,run=query,allGuests=false){
 if(!validDate(date)||(!allGuests&&(!Number.isInteger(guests)||guests<1||guests>100)))fail(400,'Date ou nombre de personnes invalide.');
 const {row}=await run('SELECT value FROM settings WHERE id=1');const s=row?JSON.parse(row.value):initialSettings,schedule=scheduleForDate(s,date);
 const {row:snapshot}=await run(inventorySnapshot,[date,date]);const bookings=JSON.parse(snapshot.bookings);
 if(allGuests){const byGuests={};for(let count=schedule.event?.minGuests??1;count<=(schedule.event?.maxGuests??s.maxGuests);count++)byGuests[count]=calculateSlots(s,date,count,bookings);return {date,byGuests,event:schedule.event};}
 return {slots:calculateSlots(s,date,guests,bookings),event:schedule.event};
}
export async function submitBooking(b,ip,run=query,send=notifyBooking){
 if(!b||b.website)fail(400,'Demande non valide.');
 const {row}=await run('SELECT value FROM settings WHERE id=1');const s=row?JSON.parse(row.value):initialSettings;
 const name=String(b.name||'').trim(),email=String(b.email||'').trim().toLowerCase(),phone=String(b.phone||'').trim(),note=String(b.note||'').trim();
 if(!validSlot(s,b.date,b.time,b.guests)||name.length<2||name.length>100||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\+?[\d\s().-]{6,25}$/.test(phone)||note.length>1000||b.consent!==true)fail(400,'Vérifiez les coordonnées, le créneau et le nombre de personnes.');
 const ipHash=createHash('sha256').update(ip).digest('hex'),since=new Date(Date.now()-3600000).toISOString(),id=randomUUID(),created=new Date().toISOString();
 let result;const schedule=scheduleForDate(s,b.date);
 if(usesTableInventory(schedule,b.time)){
  for(let attempt=0;attempt<3;attempt++){
   const {row:snapshot}=await run(inventorySnapshot,[b.date,b.date]);const table=chooseTable(schedule,b.date,b.time,b.guests,JSON.parse(snapshot.bookings));
   if(!table)fail(409,'Aucune table adaptée n’est disponible à cet horaire. Choisissez un autre créneau.');
   result=await run(insertTableBooking,[id,b.date,b.time,b.guests,name,email,phone,note,created,ipHash,table.key,schedule.durationMinutes,schedule.event?.name||'',b.date,b.date,snapshot.snapshot,ipHash,since,email,b.date,b.time,row.value],'run');
   if(result.meta?.changes)break;
  }
 }else result=await run(insertBooking,[id,b.date,b.time,b.guests,name,email,phone,note,created,ipHash,b.date,b.time,b.guests,schedule.capacity,ipHash,since,email,b.date,b.time,row.value],'run');
 if(!result.meta?.changes)fail(409,'Ce créneau ne peut plus recevoir cette demande, ou une demande identique existe déjà. Choisissez un autre horaire ou contactez le restaurant.');
 const status=s.instantBooking===true?'confirmed':'pending';
 const notification=await send({id,date:b.date,time:b.time,guests:b.guests,name,email,phone},status,s.emailTemplates).catch(()=>'failed');
 try{await run('UPDATE bookings SET notification=? WHERE id=?',[notification,id],'run');}catch{console.error('Reservation mail status could not be stored');}
 return {id,status};
}
export async function handlePublicReservations(req,res,url){
 const origin=req.headers.origin||'',allowed=allowedOrigins.has(origin);
 const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',...(allowed?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}:{})});res.end(status===204?'':JSON.stringify(value));};
 if(origin&&!allowed)return send(403,{error:'Origine non autorisée.'});
 if(req.method==='OPTIONS')return send(allowed?204:403,{error:'Origine non autorisée.'});
 try{
  if(req.method==='GET'&&url.pathname==='/api/reservations/availability')return send(200,await availability(url.searchParams.get('date'),Number(url.searchParams.get('guests')),query,url.searchParams.get('allGuests')==='1'));
  if(req.method==='GET'&&url.pathname==='/api/reservations/settings')return send(200,await publicSettings());
  if(req.method!=='POST'||url.pathname!=='/api/reservations')return send(405,{error:'Méthode refusée.'});
  if(!allowed)return send(403,{error:'Origine non autorisée.'});
  if(!String(req.headers['content-type']||'').startsWith('application/json'))return send(415,{error:'Format JSON requis.'});
  let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>6000)return send(413,{error:'Demande trop longue.'});}
  let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'JSON invalide.'});}
  const peer=req.socket.remoteAddress||'',real=String(req.headers['x-real-ip']||'');
  const ip=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer)&&isIP(real)?real:peer;
  return send(201,await submitBooking(b,ip));
 }catch(e){return send(e.status||503,{error:e.status?e.message:'Impossible de joindre le serveur des réservations. Réessayez plus tard.'});}
}
