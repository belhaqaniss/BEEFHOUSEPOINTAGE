import {validDate,scheduleForDate,chooseTable} from './reservation-inventory.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const range="FROM bookings WHERE date BETWEEN date(?,'-1 day') AND date(?,'+1 day') AND status IN ('pending','confirmed')";
export const editInventorySnapshot=`SELECT json_group_array(json_object('id',id,'date',date,'time',time,'guests',guests,'tableKey',table_key,'duration',duration_minutes)) AS bookings FROM (SELECT * ${range} ORDER BY id)`;
const fingerprint="json_object('date',date,'time',time,'guests',guests,'name',name,'email',email,'phone',phone,'note',note,'status',status,'table_numbers',COALESCE(table_numbers,''),'table_key',COALESCE(table_key,''),'duration_minutes',COALESCE(duration_minutes,120),'event_name',COALESCE(event_name,''))";
export const editBookingSql=`UPDATE bookings SET date=?,time=?,guests=?,name=?,email=?,phone=?,note=?,table_numbers=?,table_key=?,duration_minutes=?,event_name=? WHERE id=? AND ${fingerprint}=? AND EXISTS(SELECT 1 FROM settings WHERE id=1 AND value=?) AND (${editInventorySnapshot})=? AND (?=1 OR (SELECT COALESCE(SUM(guests),0) FROM bookings WHERE date=? AND time=? AND id<>? AND status IN('pending','confirmed'))+?<=?)`;
export const bookingFingerprint=row=>JSON.stringify({date:row.date,time:row.time,guests:row.guests,name:row.name,email:row.email,phone:row.phone,note:row.note,status:row.status,table_numbers:row.table_numbers||'',table_key:row.table_key||'',duration_minutes:row.duration_minutes??120,event_name:row.event_name||''});
export async function editReservation(b,run){
 const name=typeof b.name==='string'?b.name.trim():'',email=typeof b.email==='string'?b.email.trim().toLowerCase():'',phone=typeof b.phone==='string'?b.phone.trim():'',note=typeof b.note==='string'?b.note.trim():'',tables=typeof b.tableNumbers==='string'?b.tableNumbers.trim():'';
 if(typeof b.id!=='string'||!b.id||b.id.length>200||!validDate(b.date)||typeof b.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)||!Number.isInteger(b.guests)||b.guests<1||b.guests>100||name.length<2||name.length>100||!/^\+?[\d\s().-]{6,25}$/.test(phone)||note.length>1000||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||tables.length>120||!/^[-\p{L}\p{N}\s,./]*$/u.test(tables))fail(400,'Vérifiez les coordonnées, la date, les heures, les tables et le nombre de personnes.');
 const {row:old}=await run('SELECT * FROM bookings WHERE id=?',[b.id]);if(!old)fail(404,'Réservation introuvable.');
 const expected=bookingFingerprint(old);if(typeof b.expected!=='string'||b.expected!==expected)fail(409,'Cette réservation a changé. Actualisez le carnet avant de la modifier.');
 const {row:config}=await run('SELECT value FROM settings WHERE id=1');if(!config)fail(409,'Réglages indisponibles.');const schedule=scheduleForDate(JSON.parse(config.value),b.date),active=['pending','confirmed'].includes(old.status);
 const {row:snapshot}=await run(editInventorySnapshot,[b.date,b.date]);const bookings=JSON.parse(snapshot.bookings).filter(row=>row.id!==b.id);
 const table=active&&schedule.tables.length&&!schedule.independentSlots?chooseTable(schedule,b.date,b.time,b.guests,bookings):null;
 if(active&&schedule.tables.length&&!schedule.independentSlots&&!table)fail(409,'Aucune table adaptée n’est disponible à cet horaire.');
 const tableNumbers=tables.split(/[,/]+/).map(v=>v.trim()).filter(Boolean).map(v=>/^\d+$/.test(v)?String(Number(v)):v).filter((v,i,a)=>a.indexOf(v)===i).join(', ');
 const result=await run(editBookingSql,[b.date,b.time,b.guests,name,email,phone,note,tableNumbers,table?.key??null,schedule.durationMinutes,schedule.event?.name||'',b.id,expected,config.value,b.date,b.date,snapshot.bookings,!active||table?1:0,b.date,b.time,b.id,b.guests,schedule.capacity],'run');
 if(!result.meta?.changes)fail(409,'La réservation ou les disponibilités ont changé. Actualisez le carnet et réessayez.');
 return {success:true,id:b.id,date:b.date};
}
