import {inventorySnapshot,insertManualBooking} from './reservation-queries.js';
import {validDate,scheduleForDate,chooseTable} from './reservation-inventory.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const text=value=>typeof value==='string'?value.trim():'';
export async function createManualReservation(b,run,send){
 const name=text(b.name),email=text(b.email).toLowerCase(),phone=text(b.phone),note=text(b.note),id=b.requestId;
 if(typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))fail(400,'Référence de saisie invalide. Rouvrez le formulaire.');
 if(!validDate(b.date)||typeof b.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)||!Number.isInteger(b.guests)||b.guests<1||b.guests>100||name.length<2||name.length>100||!/^\+?[\d\s().-]{6,25}$/.test(phone)||note.length>1000||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||(b.notifyEmail!==undefined&&typeof b.notifyEmail!=='boolean')||(b.notifyEmail&&!email))fail(400,'Vérifiez la date, l’heure, les coordonnées et le nombre de personnes.');
 const same=row=>row.date===b.date&&row.time===b.time&&row.guests===b.guests&&row.name===name&&row.email===email&&row.phone===phone&&row.note===note&&row.ip_hash==='manual';
 for(let attempt=0;attempt<3;attempt++){
  const {row:existing}=await run('SELECT * FROM bookings WHERE id=?',[id]);
  if(existing){if(!same(existing))fail(409,'Cette saisie a déjà été enregistrée. Actualisez le carnet.');return {success:true,id,status:existing.status,notification:existing.notification,replayed:true};}
  const {row:config}=await run('SELECT value FROM settings WHERE id=1');
  if(!config)fail(409,'Enregistrez d’abord les réglages des réservations.');
  const settings=JSON.parse(config.value),schedule=scheduleForDate(settings,b.date);
  const {row:snapshot}=await run(inventorySnapshot,[b.date,b.date]);
  const table=schedule.tables.length&&!schedule.independentSlots?chooseTable(schedule,b.date,b.time,b.guests,JSON.parse(snapshot.bookings)):null;
  if(schedule.tables.length&&!schedule.independentSlots&&!table)fail(409,'Aucune table adaptée n’est disponible à cet horaire.');
  const created=new Date().toISOString();
  const result=await run(insertManualBooking,[id,b.date,b.time,b.guests,name,email,phone,note,created,table?.key??null,schedule.durationMinutes,schedule.event?.name||'',b.date,b.date,snapshot.snapshot,table?1:0,b.date,b.time,b.guests,schedule.capacity,id,b.date,b.time,name,phone,config.value],'run');
  if(!result.meta?.changes)continue;
  let notification='not_requested';
  if(b.notifyEmail)notification=await send({id,date:b.date,time:b.time,guests:b.guests,name,email,phone,note},'confirmed',settings.emailTemplates).catch(()=>'failed');
  try{await run('UPDATE bookings SET notification=? WHERE id=?',[notification,id],'run');}catch{console.error('Reservation mail status could not be stored');}
  return {success:true,id,status:'confirmed',notification};
 }
 fail(409,'La réservation existe déjà ou les disponibilités ont changé. Actualisez le carnet et vérifiez les réservations.');
}
