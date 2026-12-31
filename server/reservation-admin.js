import {editReservation,bookingFingerprint} from './reservation-edit.js';
import {reservationSeating} from './reservation-seating.js';
import {cancellationLink} from './reservation-cancel-token.js';
import {validateInventorySettings,validDate} from './reservation-inventory.js';
import {dashboardBookings,dashboardBookingsForDay} from './reservation-queries.js';
import {createManualReservation} from './reservation-manual.js';
import {notifyBooking,mailReady} from './reservation-mail.js';
import {defaultEmailTemplates,validateEmailTemplates} from './reservation-email-templates.js';
import {initialSettings} from './reservation-defaults.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export const canManageReservations=(admin,restaurantId)=>Boolean(['admin','superadmin'].includes(admin?.role)&&restaurantId!=null&&admin.restaurantId===restaurantId);
export const canViewReservations=(admin,restaurantId)=>Boolean(['admin','superadmin'].includes(admin?.role)&&restaurantId!=null&&admin.restaurantId===restaurantId);
export async function query(sql,params=[],mode='first'){
 if(!process.env.RESERVATIONS_DB_TOKEN)fail(503,'La connexion aux réservations est indisponible.');
 try{const r=await fetch(process.env.RESERVATIONS_DB_URL||'http://127.0.0.1:3097/query',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${process.env.RESERVATIONS_DB_TOKEN}`},body:JSON.stringify({sql,params,mode}),signal:AbortSignal.timeout(10000)});const data=await r.json();if(r.status===409&&['RESERVATION_DUPLICATE','RESERVATION_TABLE_TAKEN','RESERVATION_TABLE_CAPACITY_FULL'].includes(data.code))fail(409,data.code==='RESERVATION_DUPLICATE'?'Une réservation existe déjà à cette date avec ce téléphone ou cet e-mail.':data.code==='RESERVATION_TABLE_CAPACITY_FULL'?'Le plafond de tables est atteint pour cet horaire. Choisissez un autre créneau.':'Cette table est déjà prise à cet horaire.');if(!r.ok)throw Error();return data;}catch(error){if(error.status===409)throw error;fail(503,'La base de réservations est indisponible.');}
}
export async function handleReservations(admin,restaurantId,b,run=query,send=notifyBooking){
 if(!(b.action==='reservationDashboard'?canViewReservations(admin,restaurantId):canManageReservations(admin,restaurantId)))fail(403,'Réservé aux administrateurs de Beef House.');
 if(b.action==='reservationDashboard'){
  if(b.date!==undefined&&b.date!==''&&!validDate(b.date))fail(400,'Date de visite invalide.');
  const [config,list]=await Promise.all([run('SELECT value FROM settings WHERE id=1'),run(b.date?dashboardBookingsForDay:dashboardBookings,b.date?[b.date]:[],'all')]);
  return {success:true,settings:config.row?JSON.parse(config.row.value):initialSettings,bookings:list.results.map(booking=>({...booking,editVersion:bookingFingerprint(booking),...(canManageReservations(admin,restaurantId)?{cancellationUrl:cancellationLink(booking)}:{})})),emailTemplateDefaults:defaultEmailTemplates,mailReady:mailReady()};
 }
 if(['setReservationTables','reservationSeating'].includes(b.action))return reservationSeating(b,run);
 if(b.action==='editReservation')return editReservation(b,run);
 if(b.action==='createManualReservation')return createManualReservation(b,run,send);
 if(b.action==='saveReservationSettings'){
  const s=b.settings;
   if(!s||typeof s.enabled!=='boolean'||!Number.isInteger(s.maxGuests)||s.maxGuests<1||s.maxGuests>100||!Number.isInteger(s.capacity)||s.capacity<s.maxGuests||s.capacity>1000||!Number.isInteger(s.daysAhead)||s.daysAhead<1||s.daysAhead>365||!Number.isInteger(s.leadHours)||s.leadHours<0||s.leadHours>168||!Array.isArray(s.slotsByDay)||s.slotsByDay.length!==7||s.slotsByDay.some((d)=>!Array.isArray(d)||d.length>48||new Set(d).size!==d.length||d.some((t)=>typeof t!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))))fail(400,'Vérifiez les limites et les horaires (HH:MM séparés par des virgules).');
   for(const k of ['notificationEmail','privacyContact'])if(typeof s[k]!=='string'||s[k].length>254||(s[k]&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s[k])))fail(400,'Adresse e-mail invalide.');
   const {row:oldConfig}=await run('SELECT value FROM settings WHERE id=1');
   const previous=oldConfig?JSON.parse(oldConfig.value):{};
   const inventory=validateInventorySettings({durationMinutes:s.durationMinutes??previous.durationMinutes,tables:s.tables??previous.tables,events:s.events??previous.events});
   if(s.enabled&&(!s.privacyContact||(!s.slotsByDay.some((d)=>d.length)&&!inventory.events.some(e=>e.enabled))))fail(400,'Renseignez au moins un créneau et un e-mail de contact avant d’ouvrir les réservations.');
   if(s.instantBooking!==undefined&&typeof s.instantBooking!=='boolean')fail(400,'Mode de confirmation invalide.');
   const clean={...inventory,instantBooking:s.instantBooking??(previous.instantBooking===true),enabled:s.enabled,maxGuests:s.maxGuests,capacity:s.capacity,daysAhead:s.daysAhead,leadHours:s.leadHours,notificationEmail:s.notificationEmail,privacyContact:s.privacyContact,slotsByDay:s.slotsByDay};

  if(s.emailTemplates!==undefined)clean.emailTemplates=validateEmailTemplates(s.emailTemplates);
  else {const {row}=await run('SELECT value FROM settings WHERE id=1');if(row){const previous=JSON.parse(row.value);if(previous.emailTemplates)clean.emailTemplates=previous.emailTemplates;}}
  await run('INSERT INTO settings(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',[JSON.stringify(clean)],'run');return {success:true};
 }
 if(b.action==='setReservationStatus'&&['confirmed','declined','cancelled'].includes(b.status)){
  if(typeof b.id!=='string'||b.id.length>200)fail(400,'Référence invalide.');
  const {row}=await run('SELECT * FROM bookings WHERE id=?',[b.id]);if(!row)fail(404,'Demande introuvable.');
  const {row:config}=await run('SELECT value FROM settings WHERE id=1');
  const templates=config?JSON.parse(config.value).emailTemplates:undefined;
  const from=b.status==='cancelled'?'confirmed':'pending';
  const result=await run('UPDATE bookings SET status=? WHERE id=? AND status=?',[b.status,b.id,from],'run');
  if(!result.meta?.changes)fail(409,'Cette demande a déjà été traitée. Actualisez la liste.');
  const notification=await send(row,b.status,templates).catch(()=>'failed');
  try{await run('UPDATE bookings SET notification=? WHERE id=?',[notification,b.id],'run');}catch{console.error('Reservation mail status could not be stored');}
  // Legacy UI uses sent for SMTP acceptance; mailStatus retains the precise queue state.
  return {success:true,notification:notification==='queued'?'sent':notification,mailStatus:notification};
 }
 if(b.action==='deleteReservation'){
  // Suppression définitive (réservations de test, doublons) : aucun e-mail n'est envoyé au client.
  if(typeof b.id!=='string'||!b.id||b.id.length>200)fail(400,'Référence invalide.');
  const result=await run('DELETE FROM bookings WHERE id=?',[b.id],'run');
  if(!result.meta?.changes)fail(404,'Demande introuvable. Actualisez la liste.');
  return {success:true};
 }
 fail(400,'Action invalide.');
}
