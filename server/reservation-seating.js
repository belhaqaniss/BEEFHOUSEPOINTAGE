import {inventorySnapshot} from './reservation-queries.js';
import {validDate,scheduleForDate,chooseTable} from './reservation-inventory.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const saveTableNumbers="UPDATE bookings SET table_numbers=? WHERE id=?";
export async function reservationSeating(b,run){
 if(b.action==='setReservationTables'){
  if(typeof b.id!=='string'||!b.id||b.id.length>200||typeof b.tableNumbers!=='string'||b.tableNumbers.length>120||!/^[-\p{L}\p{N}\s,./]*$/u.test(b.tableNumbers))fail(400,'Vérifiez les numéros de table (120 caractères maximum).');
  const result=await run(saveTableNumbers,[b.tableNumbers.split(/[,/]+/).map(value=>value.trim()).filter(Boolean).map(value=>/^\d+$/.test(value)?String(Number(value)):value).filter((value,index,all)=>all.indexOf(value)===index).join(', '),b.id],'run');if(!result.meta?.changes)fail(404,'Réservation introuvable.');return {success:true};
 }
 if(!validDate(b.date))fail(400,'Date de visite invalide.');
 const {row:config}=await run('SELECT value FROM settings WHERE id=1');if(!config)fail(409,'Enregistrez d’abord les réglages des réservations.');
 const settings=JSON.parse(config.value),schedule=scheduleForDate(settings,b.date);
 const {row:snapshot}=await run(inventorySnapshot,[b.date,b.date]);const bookings=JSON.parse(snapshot.bookings);
 const slots=schedule.slots.map(time=>{
  if(!schedule.tables.length){const reserved=bookings.filter(row=>row.date===b.date&&row.time===time).reduce((sum,row)=>sum+row.guests,0);return {time,remainingSeats:Math.max(0,settings.capacity-reserved),remainingTables:null};}
  const occupied=[...bookings];let remainingSeats=0,remainingTables=0;
  for(let i=0;i<200;i++){const table=chooseTable(schedule,b.date,time,1,occupied);if(!table)break;remainingSeats+=table.seats;remainingTables++;occupied.push({id:'availability-'+i,date:b.date,time,guests:table.seats,tableKey:table.key,duration:schedule.durationMinutes});}
  return {time,remainingSeats,remainingTables};
 });
 return {success:true,date:b.date,slots,mode:schedule.tables.length?'tables':'capacity',event:schedule.event?.name||null};
}
