const fail=message=>{throw Object.assign(new Error(message),{status:400});};
export const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
export const validTimes=times=>Array.isArray(times)&&times.length<=48&&new Set(times).size===times.length&&times.every(t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t));
function inventory(tables){
 if(!Array.isArray(tables)||tables.length>20)fail('Vérifiez les tailles et le nombre de tables.');
 const sizes=new Set();let total=0;
 const result=tables.map(t=>{if(!t||!Number.isInteger(t.seats)||t.seats<1||t.seats>100||!Number.isInteger(t.count)||t.count<1||t.count>200||sizes.has(t.seats))fail('Chaque taille de table doit être unique, avec 1 à 200 tables.');sizes.add(t.seats);total+=t.count;return {seats:t.seats,count:t.count};});
 if(total>200)fail('Maximum 200 tables.');return result.sort((a,b)=>a.seats-b.seats);
}
export function validateInventorySettings(s){
 const duration=s.durationMinutes??120;if(!Number.isInteger(duration)||duration<15||duration>720)fail('La durée doit être comprise entre 15 et 720 minutes.');
 const tables=inventory(s.tables??[]),events=s.events??[];
 if(!Array.isArray(events)||events.length>60)fail('Maximum 60 événements.');const dates=new Set(),ids=new Set();
 return {durationMinutes:duration,tables,events:events.map(e=>{if(!e||typeof e.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(e.id)||ids.has(e.id)||typeof e.name!=='string'||!e.name.trim()||e.name.length>100||!validDate(e.date)||dates.has(e.date)||typeof e.enabled!=='boolean'||!validTimes(e.slots)||!Number.isInteger(e.durationMinutes)||e.durationMinutes<15||e.durationMinutes>720)fail('Vérifiez le nom, la date unique, les horaires et la durée de chaque événement.');dates.add(e.date);ids.add(e.id);const tables=inventory(e.tables);if(e.enabled&&(!tables.length||!e.slots.length))fail('Un événement actif doit avoir des horaires et des tables.');if(e.independentSlots!==undefined&&typeof e.independentSlots!=='boolean')fail('Mode de créneau invalide.');if(e.independentSlots&&(!Number.isInteger(e.capacity)||e.capacity<1||e.capacity>1000))fail('Capacité par créneau invalide.');const limited=e.tableLimitedSlots??[];if(!validTimes(limited)||limited.some(time=>!e.slots.includes(time))||(!e.independentSlots&&limited.length))fail('Créneaux plafonnés invalides.');const min=e.minGuests??1,max=e.maxGuests;
 if(!Number.isInteger(min)||min<1||min>100||(max!=null&&(!Number.isInteger(max)||max<min||max>100)))fail('Vérifiez les limites de personnes pour '+e.name+'.');
 if(tables.length&&Math.max(min,max??1)>Math.max(...tables.map(t=>t.seats)))fail('Pour '+e.name+', les limites dépassent la plus grande table.');
 return {...(e.independentSlots?{independentSlots:true,capacity:e.capacity,...(limited.length?{tableLimitedSlots:limited}:{})}:{}),minGuests:min,...(max==null?{}:{maxGuests:max}),id:e.id,name:e.name.trim(),date:e.date,enabled:e.enabled,slots:[...e.slots].sort(),durationMinutes:e.durationMinutes,tables};})};
}
export function eventLimits(s,e){
 const minGuests=e.minGuests??1;
 const largest=Math.max(0,...e.tables.map(t=>t.seats));
 return {minGuests,maxGuests:Math.min(largest,e.maxGuests??Math.max(minGuests,s.maxGuests))};
}
export function scheduleForDate(s,date){
 const event=(s.events||[]).find(e=>e.enabled&&e.date===date);
 return {tableLimitedSlots:event?.tableLimitedSlots||[],independentSlots:event?.independentSlots===true,capacity:event?.independentSlots?event.capacity:s.capacity,slots:event?event.slots:(s.slotsByDay[new Date(date+'T12:00:00Z').getUTCDay()]||[]),tables:event?event.tables:(s.tables||[]),durationMinutes:event?event.durationMinutes:(s.durationMinutes||120),event:event?{...eventLimits(s,event),id:event.id,name:event.name,date:event.date}:null};
}
export const usesTableInventory=(schedule,time)=>schedule.tables.length>0&&(!schedule.independentSlots||(schedule.tableLimitedSlots||[]).includes(time));
export function slotTablePlan(schedule,date,time,bookings){
 const free=schedule.tables.flatMap(table=>Array.from({length:table.count},(_,i)=>({key:table.seats+'-'+(i+1),seats:table.seats}))).sort((a,b)=>a.seats-b.seats||a.key.localeCompare(b.key));
 const counts=new Map(schedule.tables.map(table=>[table.seats,0])),unassigned=[];
 for(const booking of bookings.filter(b=>b.date===date&&b.time===time).sort((a,b)=>b.guests-a.guests||a.id.localeCompare(b.id))){const size=schedule.tables.map(t=>t.seats).sort((a,b)=>a-b).find(seats=>seats>=booking.guests);const index=free.findIndex(table=>table.seats===size);if(index<0){unassigned.push(booking);continue;}const [table]=free.splice(index,1);counts.set(table.seats,counts.get(table.seats)+1);}
 return {free,tables:[...counts].sort((a,b)=>a[0]-b[0]).map(([seats,count])=>({seats,count})),unassigned};
}
const start=(date,time)=>Date.parse(date+'T'+time+':00Z')/60000;
export function chooseTable(schedule,date,time,guests,bookings){
 if(schedule.independentSlots&&(schedule.tableLimitedSlots||[]).includes(time)){const plan=slotTablePlan(schedule,date,time,bookings);const size=schedule.tables.map(t=>t.seats).sort((a,b)=>a-b).find(seats=>seats>=guests);const reserved=bookings.filter(b=>b.date===date&&b.time===time).reduce((sum,b)=>sum+b.guests,0);return reserved+guests>schedule.capacity?null:plan.free.find(table=>table.seats===size)||null;}
 const tables=schedule.tables.flatMap(t=>Array.from({length:t.count},(_,i)=>({key:t.seats+'-'+(i+1),seats:t.seats}))).sort((a,b)=>a.seats-b.seats||a.key.localeCompare(b.key));
 const candidateStart=start(date,time),candidateEnd=candidateStart+schedule.durationMinutes;
 bookings=bookings.filter(b=>start(b.date,b.time)<candidateEnd&&start(b.date,b.time)+(b.duration||120)>candidateStart).map(b=>({...b,tableKey:tables.some(t=>t.key===b.tableKey)?b.tableKey:null}));
 const occupied=[];const overlaps=(key,from,to)=>occupied.some(b=>b.key===key&&from<b.to&&to>b.from);
 // Honor fixed assignments before fitting older bookings without table assignments.
 for(const b of bookings.filter(b=>b.tableKey)){occupied.push({key:b.tableKey,from:start(b.date,b.time),to:start(b.date,b.time)+(b.duration||120)});}
 for(const b of bookings.filter(b=>!b.tableKey).sort((a,b)=>b.guests-a.guests||a.id.localeCompare(b.id))){const from=start(b.date,b.time),to=from+(b.duration||120);const t=tables.find(t=>t.seats>=b.guests&&!overlaps(t.key,from,to));if(!t)return null;occupied.push({key:t.key,from,to});}
 const from=start(date,time),to=from+schedule.durationMinutes;
 return tables.find(t=>t.seats>=guests&&!overlaps(t.key,from,to))||null;
}
