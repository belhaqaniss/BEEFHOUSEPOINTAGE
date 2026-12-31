import {inventorySnapshot} from './reservation-queries.js';
import {validDate,scheduleForDate,chooseTable,slotTablePlan} from './reservation-inventory.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const saveTableNumbers="UPDATE bookings SET table_numbers=? WHERE id=?";
export function tableBreakdown(bookings,inventory){
 const sizes=[...new Set(inventory.map(table=>table.seats))].sort((a,b)=>a-b),tables=new Map(sizes.map(seats=>[seats,0])),largeGroups=new Map();
 for(const booking of bookings){const guests=Number(booking.guests);if(!Number.isInteger(guests)||guests<1)continue;const seats=sizes.length?sizes.find(seats=>seats>=guests):guests;if(seats===undefined){largeGroups.set(guests,(largeGroups.get(guests)||0)+1);continue;}tables.set(seats,(tables.get(seats)||0)+1);}
 return {tables:[...tables].sort((a,b)=>a[0]-b[0]).map(([seats,count])=>({seats,count})),largeGroups:[...largeGroups].sort((a,b)=>a[0]-b[0]).map(([guests,count])=>({guests,count})),usesInventory:sizes.length>0};
}
export async function reservationSeating(b,run){
 if(b.action==='setReservationTables'){
  if(typeof b.id!=='string'||!b.id||b.id.length>200||typeof b.tableNumbers!=='string'||b.tableNumbers.length>120||!/^[-\p{L}\p{N}\s,./]*$/u.test(b.tableNumbers))fail(400,'Vérifiez les numéros de table (120 caractères maximum).');
  const result=await run(saveTableNumbers,[b.tableNumbers.split(/[,/]+/).map(value=>value.trim()).filter(Boolean).map(value=>/^\d+$/.test(value)?String(Number(value)):value).filter((value,index,all)=>all.indexOf(value)===index).join(', '),b.id],'run');if(!result.meta?.changes)fail(404,'Réservation introuvable.');return {success:true};
 }
 if(!validDate(b.date))fail(400,'Date de visite invalide.');
 const {row:config}=await run('SELECT value FROM settings WHERE id=1');if(!config)fail(409,'Enregistrez d’abord les réglages des réservations.');
 const settings=JSON.parse(config.value),schedule=scheduleForDate(settings,b.date);
 const {row:snapshot}=await run(inventorySnapshot,[b.date,b.date]);const bookings=JSON.parse(snapshot.bookings);
 const times=[...new Set([...schedule.slots,...bookings.filter(row=>row.date===b.date).map(row=>row.time)])].sort();
 const slots=times.map(time=>{
  const limited=(schedule.tableLimitedSlots||[]).includes(time),plan=limited?slotTablePlan(schedule,b.date,time,bookings):null;
  const reservedPeople=bookings.filter(row=>row.date===b.date&&row.time===time).reduce((sum,row)=>sum+Number(row.guests),0),counts={reservedPeople,tableLimitsEnforced:limited,tableLimitsStrict:limited,tableBreakdown:tableBreakdown(bookings.filter(row=>row.date===b.date&&row.time===time),schedule.tables),configured:schedule.slots.includes(time)};
  if(plan){const extra=new Map();for(const booking of plan.unassigned)extra.set(booking.guests,(extra.get(booking.guests)||0)+1);counts.tableBreakdown={tables:plan.tables.map(table=>({...table,limit:schedule.tables.find(t=>t.seats===table.seats).count})),largeGroups:[...extra].map(([guests,count])=>({guests,count})),usesInventory:true};return {time,...counts,remainingSeats:Math.max(0,Math.min(schedule.capacity-reservedPeople,plan.free.reduce((sum,t)=>sum+t.seats,0))),remainingTables:plan.free.length};}
  if(!schedule.tables.length||schedule.independentSlots){const reserved=bookings.filter(row=>row.date===b.date&&row.time===time).reduce((sum,row)=>sum+row.guests,0);return {time,...counts,remainingSeats:Math.max(0,schedule.capacity-reserved),remainingTables:null};}
  const occupied=[...bookings];let remainingSeats=0,remainingTables=0;
  for(let i=0;i<200;i++){const table=chooseTable(schedule,b.date,time,1,occupied);if(!table)break;remainingSeats+=table.seats;remainingTables++;occupied.push({id:'availability-'+i,date:b.date,time,guests:table.seats,tableKey:table.key,duration:schedule.durationMinutes});}
  return {time,...counts,remainingSeats,remainingTables};
 });
 return {success:true,date:b.date,slots,mode:schedule.independentSlots?'independent':schedule.tables.length?'tables':'capacity',totalSeats:schedule.independentSlots?schedule.capacity:schedule.tables.length?schedule.tables.reduce((sum,table)=>sum+table.seats*table.count,0):settings.capacity,durationMinutes:schedule.durationMinutes,independentSlots:schedule.independentSlots,event:schedule.event?.name||null};
}
