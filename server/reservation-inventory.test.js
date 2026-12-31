import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {validateInventorySettings,scheduleForDate,chooseTable} from './reservation-inventory.js';
import {submitBooking,availability,publicSettings} from './reservation-public.js';
import {initialSettings} from './reservation-defaults.js';
const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
function fixture(extra={}){const db=new DatabaseSync(':memory:');db.exec(`CREATE TABLE settings(id INTEGER PRIMARY KEY,value TEXT);CREATE TABLE bookings(id TEXT PRIMARY KEY,date TEXT,time TEXT,guests INTEGER,name TEXT,email TEXT,phone TEXT,note TEXT,status TEXT,created_at TEXT,ip_hash TEXT,notification TEXT,table_key TEXT,duration_minutes INTEGER,event_name TEXT);`);db.exec("ALTER TABLE bookings ADD COLUMN table_numbers TEXT NOT NULL DEFAULT ''");const s={...initialSettings,enabled:true,leadHours:0,tables:[{seats:2,count:1},{seats:4,count:1}],durationMinutes:120,events:[],slotsByDay:Array.from({length:7},()=>['18:00','19:00','20:00']),...extra};db.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify(s));const run=async(sql,params=[],mode='first')=>{const stmt=db.prepare(sql);return mode==='first'?{row:stmt.get(...params)}:mode==='all'?{results:stmt.all(...params)}:{meta:{changes:stmt.run(...params).changes}}};const b={date:tomorrow,time:'18:00',guests:2,name:'Client Test',email:'test@example.invalid',phone:'0612345678',consent:true};return {db,s,run,b};}
const noMail=async()=> 'not_configured';
test('tables use smallest fit, block overlaps and become available at end time',async()=>{const {db,run,b}=fixture();try{await submitBooking(b,'1',run,noMail);assert.equal(db.prepare('SELECT table_key FROM bookings').get().table_key,'2-1');await submitBooking({...b,time:'19:00',guests:4,email:'second@example.invalid'},'2',run,noMail);await assert.rejects(submitBooking({...b,time:'19:00',email:'third@example.invalid'},'3',run,noMail),{status:409});const a=await availability(tomorrow,2,run);assert.deepEqual(a.slots.map(s=>s.available),[false,false,true]);await submitBooking({...b,time:'20:00',email:'later@example.invalid'},'4',run,noMail);}finally{db.close();}});
test('concurrent submissions cannot overbook the last table',async()=>{const {db,run,b}=fixture({tables:[{seats:2,count:1}]});try{const results=await Promise.allSettled(Array.from({length:8},(_,i)=>submitBooking({...b,email:`client${i}@example.invalid`},'ip'+i,run,noMail)));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,1);}finally{db.close();}});
test('active event replaces usual schedule and tables, draft event does not',async()=>{const event={id:'nye',name:'Réveillon',date:tomorrow,enabled:true,slots:['21:00'],durationMinutes:180,tables:[{seats:6,count:1}]};const {db,s,run,b}=fixture({events:[event]});try{await assert.rejects(submitBooking(b,'1',run,noMail),{status:400});await submitBooking({...b,time:'21:00',guests:5},'1',run,noMail);const row=db.prepare('SELECT * FROM bookings').get();assert.equal(row.table_key,'6-1');assert.equal(row.duration_minutes,180);assert.equal(row.event_name,'Réveillon');assert.equal((await availability(tomorrow,5,run)).slots[0].available,false);const pub=await publicSettings(run);assert.equal(pub.events[0].name,'Réveillon');assert.equal(pub.events[0].tables,undefined);assert.deepEqual(scheduleForDate({...s,events:[{...event,enabled:false}]},tomorrow).slots,['18:00','19:00','20:00']);}finally{db.close();}});
test('decline releases table; old unassigned bookings still consume a fitting table',async()=>{const {db,run,b}=fixture({tables:[{seats:2,count:1}]});try{const r=await submitBooking(b,'1',run,noMail);db.prepare('UPDATE bookings SET table_key=NULL WHERE id=?').run(r.id);assert.equal((await availability(tomorrow,2,run)).slots[1].available,false);db.prepare("UPDATE bookings SET status='declined' WHERE id=?").run(r.id);assert.equal((await availability(tomorrow,2,run)).slots[1].available,true);}finally{db.close();}});
test('tables are separate and occupancy crossing midnight is respected',()=>{const s={tables:[{seats:4,count:2}],durationMinutes:120};assert.equal(chooseTable(s,tomorrow,'19:00',6,[]),null);const previous=new Date(Date.parse(tomorrow+'T12:00:00Z')-86400000).toISOString().slice(0,10);assert.equal(chooseTable({tables:[{seats:4,count:1}],durationMinutes:120},tomorrow,'00:30',2,[{id:'old',date:previous,time:'23:30',guests:2,tableKey:'4-1',duration:120}]),null);});
test('inventory rejects duplicate table sizes, invalid events and excessive counts',()=>{const event={id:'nye',name:'Réveillon',date:tomorrow,enabled:true,slots:['21:00'],durationMinutes:180,tables:[{seats:6,count:1}]};for(const s of [{tables:[{seats:2,count:0}]},{tables:[{seats:2,count:1},{seats:2,count:2}]},{durationMinutes:0},{events:[{...event,date:'2027-02-30'}]},{events:[event,{...event,id:'other'}]},{events:[{...event,slots:['25:00']}]},{events:[{...event,tables:[]}]}])assert.throws(()=>validateInventorySettings(s),{status:400});assert.equal(validateInventorySettings({events:[event]}).events[0].name,'Réveillon');});
test('event party limits override regular maximum on event date only',async()=>{
 const event={id:'party',name:'Dîner',date:tomorrow,enabled:true,slots:['19:00'],durationMinutes:120,tables:[{seats:6,count:2}],minGuests:3,maxGuests:5};
 const {db,b,run}=fixture({maxGuests:2,events:[event]});
 try{
  const pub=await publicSettings(run);assert.equal(pub.events[0].minGuests,3);assert.equal(pub.events[0].maxGuests,5);
  for(const guests of [2,6]){
   assert.equal((await availability(tomorrow,guests,run)).slots[0].available,false);
   await assert.rejects(submitBooking({...b,time:'19:00',guests},'1',run,noMail),{status:400});
  }
  for(const guests of [3,5])await submitBooking({...b,time:'19:00',guests,email:guests+'@example.invalid'},'1',run,noMail);
  for(const maxGuests of [2,7,3.5])assert.throws(()=>validateInventorySettings({events:[{...event,maxGuests}]}),{status:400});
  const day=new Date(Date.now()+172800000).toISOString().slice(0,10);
  assert.equal((await availability(day,3,run)).slots[0].available,false);
 }finally{db.close();}
});
test('instant mode is server-controlled and sends only the stored status, with or without tables',async()=>{
 for(const tables of [[],[{seats:2,count:1}]])for(const instantBooking of [false,true]){
  const {db,b,run}=fixture({tables,instantBooking,capacity:2});
  try{
   const sent=[],send=async(_,status)=>{sent.push(status);return 'queued'};
   const result=await submitBooking({...b,instantBooking:!instantBooking,status:'confirmed'},'ip',run,send);
   const expected=instantBooking?'confirmed':'pending';
   assert.equal(result.status,expected);
   assert.equal(db.prepare('SELECT status FROM bookings').get().status,expected);
   assert.equal((await publicSettings(run)).instantBooking,instantBooking);
   await assert.rejects(submitBooking({...b,email:'second@example.invalid'},'other',run,send),{status:409});
   assert.deepEqual(sent,[expected]);
  }finally{db.close();}
 }
});
test('switching instant mode preserves pending bookings and confirms new event bookings',async()=>{
 const {handleReservations}=await import('./reservation-admin.js');
 const {db,b,s,run}=fixture({privacyContact:'contact@example.invalid',events:[{id:'dinner',date:tomorrow,name:'Dîner',enabled:true,slots:['18:00'],durationMinutes:120,tables:[{seats:4,count:2}]}]});
 try{
  await submitBooking(b,'1',run,noMail);
  const save=instantBooking=>handleReservations({role:'superadmin',restaurantId:1},1,{action:'saveReservationSettings',settings:{...s,instantBooking}},run);
  await assert.rejects(save('false'),{status:400});
  await save(true);
  await submitBooking({...b,email:'next@example.invalid'},'2',run,noMail);
  await save(false);
  assert.deepEqual(db.prepare('SELECT status FROM bookings ORDER BY rowid').all().map(b=>b.status),['pending','confirmed']);
  assert.equal((await publicSettings(run)).instantBooking,false);
 }finally{db.close();}
});

test('independent event slots have 150 seats each and public/manual submissions share the slot cap',async()=>{const {handleReservations}=await import('./reservation-admin.js');const event={id:'independent',name:'Réveillon',date:tomorrow,enabled:true,slots:['18:00','19:00'],durationMinutes:100,tables:[{seats:6,count:25}],independentSlots:true,capacity:150};const {db,run,b,s}=fixture({events:[event],privacyContact:'contact@example.invalid'});try{const admin={role:'superadmin',restaurantId:1};await handleReservations(admin,1,{action:'saveReservationSettings',settings:s},run,noMail);assert.equal(JSON.parse(db.prepare('SELECT value FROM settings').get().value).events[0].capacity,150);for(let i=0;i<25;i++)await submitBooking({...b,guests:6,email:i+'@example.invalid'},'ip'+i,run,noMail);await assert.rejects(submitBooking({...b,email:'full@example.invalid'},'full',run,noMail),{status:409});await submitBooking({...b,time:'19:00',guests:6,email:'next@example.invalid'},'next',run,noMail);const seats=await handleReservations(admin,1,{action:'reservationSeating',date:tomorrow},run,noMail);assert.deepEqual(seats.slots.map(slot=>slot.remainingSeats),[0,144]);await assert.rejects(handleReservations(admin,1,{action:'createManualReservation',requestId:'00000000-0000-4000-8000-000000000001',date:tomorrow,time:'18:00',guests:2,name:'Client manuel',phone:'0612345600'},run,noMail),{status:409});}finally{db.close();}});

test('limited slots stop at 15 parties of two even with larger tables free, while other slots retain the seat cap',async()=>{const {handleReservations}=await import('./reservation-admin.js');const event={id:'limited',name:'Réveillon',date:tomorrow,enabled:true,slots:['18:00','19:00','20:00'],durationMinutes:100,tables:[{seats:2,count:15},{seats:4,count:15},{seats:6,count:10}],independentSlots:true,capacity:150,tableLimitedSlots:['18:00','20:00']};const {db,run,b,s}=fixture({events:[event],privacyContact:'contact@example.invalid'});try{const admin={role:'admin',restaurantId:1};await handleReservations(admin,1,{action:'saveReservationSettings',settings:s},run,noMail);assert.deepEqual(JSON.parse(db.prepare('SELECT value FROM settings').get().value).events[0].tableLimitedSlots,['18:00','20:00']);for(let i=0;i<15;i++)await submitBooking({...b,email:i+'@example.invalid'},'ip'+i,run,noMail);await assert.rejects(submitBooking({...b,email:'full@example.invalid'},'full',run,noMail),{status:409});await assert.rejects(handleReservations(admin,1,{action:'createManualReservation',requestId:'00000000-0000-4000-8000-000000000001',date:tomorrow,time:'18:00',guests:2,name:'Manuel',phone:'0612345600'},run,noMail),{status:409});for(let i=0;i<16;i++)await submitBooking({...b,time:'19:00',email:'other'+i+'@example.invalid'},'other'+i,run,noMail);const result=await handleReservations(admin,1,{action:'reservationSeating',date:tomorrow},run);const limited=result.slots.find(s=>s.time==='18:00');assert.deepEqual(limited.tableBreakdown.tables.map(({seats,count})=>({seats,count})),[{seats:2,count:15},{seats:4,count:0},{seats:6,count:0}]);assert.equal(limited.remainingSeats,120);assert.equal(limited.tableLimitsEnforced,true);const unlimited=result.slots.find(s=>s.time==='19:00');assert.equal(unlimited.remainingSeats,118);assert.equal(unlimited.tableLimitsEnforced,false);assert.equal(result.slots.find(s=>s.time==='20:00').remainingSeats,150);}finally{db.close();}});

test('all guest sizes preload from one settings and inventory snapshot and match individual availability',async()=>{const {db,run,b}=fixture({events:[{id:'batch',name:'Dîner',date:tomorrow,enabled:true,slots:['18:00','19:00'],durationMinutes:100,tables:[{seats:2,count:1},{seats:4,count:1}],minGuests:2,maxGuests:4,independentSlots:true,capacity:6,tableLimitedSlots:['18:00']}]});try{await submitBooking(b,'1',run,noMail);let reads=0;const batch=await availability(tomorrow,0,async(...args)=>{reads++;return run(...args);},true);assert.equal(reads,2);assert.deepEqual(Object.keys(batch.byGuests),['2','3','4']);for(const guests of [2,3,4])assert.deepEqual(batch.byGuests[guests],(await availability(tomorrow,guests,run)).slots);}finally{db.close();}});
