import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {handleReservations} from './reservation-admin.js';
import {initialSettings} from './reservation-defaults.js';
import {submitBooking} from './reservation-public.js';
const admin={role:'superadmin',restaurantId:1},date='2027-01-15';
function fixture(extra={}){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE settings(id INTEGER PRIMARY KEY,value TEXT);CREATE TABLE bookings(id TEXT PRIMARY KEY,date TEXT,time TEXT,guests INTEGER,name TEXT,email TEXT,phone TEXT,note TEXT,status TEXT,created_at TEXT,ip_hash TEXT,notification TEXT,table_key TEXT,duration_minutes INTEGER,event_name TEXT);`);
 db.exec("ALTER TABLE bookings ADD COLUMN table_numbers TEXT NOT NULL DEFAULT ''");
 const settings={...initialSettings,capacity:4,tables:[],events:[],durationMinutes:120,...extra};
 db.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify(settings));
 const run=async(sql,params=[],mode='first')=>{const stmt=db.prepare(sql);return mode==='first'?{row:stmt.get(...params)||null}:mode==='all'?{results:stmt.all(...params)}:{meta:{changes:stmt.run(...params).changes}}};
 const b={action:'createManualReservation',requestId:randomUUID(),date,time:'19:15',guests:2,name:'Nadia Benali',phone:'0612345678',email:'',note:'Près de la fenêtre',notifyEmail:false};
 return {db,run,b,settings};
}
const noMail=async()=>{throw Error('Mail should not be sent');};
test('only Beef House admins and superadmins can create a manual booking',async()=>{
 for(const user of [null,{role:'admin',restaurantId:2},{role:'superadmin',restaurantId:2},{role:'responsable',restaurantId:1}])await assert.rejects(handleReservations(user,1,{action:'createManualReservation'},()=>{throw Error('No storage access');}),{status:403});
});
test('manual phone booking confirms outside public schedule without email; retry is idempotent',async()=>{
 const {db,run,b}=fixture();try{
  const first=await handleReservations(admin,1,b,run,noMail);assert.equal(first.status,'confirmed');assert.equal(first.notification,'not_requested');
  const row=db.prepare('SELECT * FROM bookings').get();assert.equal(row.name,b.name);assert.equal(row.time,'19:15');assert.equal(row.email,'');assert.equal(row.ip_hash,'manual');
  assert.equal((await handleReservations(admin,1,b,run,noMail)).replayed,true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,1);
  await assert.rejects(handleReservations(admin,1,{...b,time:'20:00'},run,noMail),{status:409});
  await assert.rejects(handleReservations(admin,1,{...b,requestId:randomUUID()},run,noMail),{status:409});
 }finally{db.close();}
});
test('manual fields are validated before writes',async()=>{
 const {db,run,b}=fixture();try{
  for(const changes of [{date:'2027-02-30'},{time:'25:00'},{guests:0},{guests:1.5},{name:'A'},{phone:'x'},{email:'bad'},{note:'x'.repeat(1001)},{requestId:'bad'},{notifyEmail:true},{notifyEmail:'yes'}])await assert.rejects(handleReservations(admin,1,{...b,...changes},run,noMail),{status:400});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,0);
 }finally{db.close();}
});
test('optional confirmation mail is sent once; failure preserves the booking',async()=>{
 for(const fail of [false,true]){const {db,run,b}=fixture();try{
  let sent=0;const send=async(row,status)=>{sent++;assert.equal(row.email,'nadia@example.invalid');assert.equal(status,'confirmed');if(fail)throw Error('SMTP failed');return 'queued';};
  const body={...b,email:'Nadia@Example.invalid',notifyEmail:true};
  const result=await handleReservations(admin,1,body,run,send);assert.equal(result.notification,fail?'failed':'queued');await handleReservations(admin,1,body,run,send);assert.equal(sent,1);assert.equal(db.prepare('SELECT status FROM bookings').get().status,'confirmed');
 }finally{db.close();}}
});
test('concurrent manual bookings cannot exceed capacity or claim the same last table',async()=>{
 for(const tables of [[],[{seats:2,count:1}]]){const {db,run,b}=fixture({capacity:2,tables});try{
  const results=await Promise.allSettled(Array.from({length:6},(_,i)=>handleReservations(admin,1,{...b,requestId:randomUUID(),name:'Client '+i,phone:'061234560'+i},run,noMail)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,1);
 }finally{db.close();}}
});
test('active event inventory and crossing-midnight occupancy apply to manual entries',async()=>{
 const {db,run,b}=fixture({tables:[{seats:2,count:10}],events:[{id:'dinner',name:'Dîner du port',enabled:true,date,slots:['19:00'],durationMinutes:180,tables:[{seats:4,count:1}]}]});try{
  await handleReservations(admin,1,{...b,time:'23:30',guests:4},run,noMail);
  const saved=db.prepare('SELECT * FROM bookings').get();assert.equal(saved.event_name,'Dîner du port');assert.equal(saved.table_key,'4-1');assert.equal(saved.duration_minutes,180);
  await assert.rejects(handleReservations(admin,1,{...b,requestId:randomUUID(),name:'Autre client',time:'23:45'},run,noMail),{status:409});
  // A table with the same physical key remains occupied after midnight.
  const settings=JSON.parse(db.prepare('SELECT value FROM settings').get().value);settings.tables=[{seats:4,count:1}];db.prepare('UPDATE settings SET value=?').run(JSON.stringify(settings));
  await assert.rejects(handleReservations(admin,1,{...b,requestId:randomUUID(),date:'2027-01-16',time:'00:30',name:'Autre client'},run,noMail),{status:409});
 }finally{db.close();}
});
test('manual reservations share occupancy with public bookings',async()=>{
 const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
 const {db,run,b}=fixture({enabled:true,leadHours:0,tables:[{seats:2,count:1}],slotsByDay:Array.from({length:7},()=>['19:15'])});try{
  await handleReservations(admin,1,{...b,date:day},run,noMail);
  await assert.rejects(submitBooking({date:day,time:'19:15',guests:2,name:'Client en ligne',email:'public@example.invalid',phone:'0611223344',consent:true},'public-ip',run,noMail),{status:409});
 }finally{db.close();}
});
test('day dashboard filters in SQL beyond the latest thousand and sorts chronologically',async()=>{
 const {db,run,b}=fixture({capacity:100});try{
  await handleReservations(admin,1,b,run,noMail);
  await handleReservations(admin,1,{...b,time:'12:00',requestId:randomUUID()},run,noMail);
  const copy=db.prepare("INSERT INTO bookings SELECT ?, '2027-12-01',time,guests,name,email,phone,note,status,created_at,ip_hash,notification,table_key,duration_minutes,event_name,table_numbers FROM bookings LIMIT 1");
  for(let i=0;i<1001;i++)copy.run('later-'+i);
  const all=await handleReservations(admin,1,{action:'reservationDashboard'},run);assert.equal(all.bookings.length,1000);assert.ok(all.bookings.every(b=>b.date==='2027-12-01'));
  const day=await handleReservations(admin,1,{action:'reservationDashboard',date},run);assert.deepEqual(day.bookings.map(b=>b.time),['12:00','19:15']);
  assert.equal((await handleReservations(admin,1,{action:'reservationDashboard',date:'2027-01-14'},run)).bookings.length,0);
  await assert.rejects(handleReservations(admin,1,{action:'reservationDashboard',date:'invalid'},run),{status:400});
 }finally{db.close();}
});

test('Beef House admin creates a manual reservation and receives its cancellation link',async()=>{
 const {db,run,b}=fixture();const viewer={role:'admin',restaurantId:1},secret=process.env.RESERVATION_CANCEL_SECRET;process.env.RESERVATION_CANCEL_SECRET='admin-permission-test-only-32-characters';
 try{const date=new Date(Date.now()+86400000).toISOString().slice(0,10);const created=await handleReservations(viewer,1,{...b,date},run,noMail);assert.equal(created.status,'confirmed');const dashboard=await handleReservations(viewer,1,{action:'reservationDashboard',date},run,noMail);assert.equal(dashboard.bookings.length,1);assert.ok(dashboard.bookings[0].cancellationUrl.includes('/api/reservations/cancel#'));assert.equal(dashboard.bookings[0].name,b.name);}
 finally{db.close();if(secret===undefined)delete process.env.RESERVATION_CANCEL_SECRET;else process.env.RESERVATION_CANCEL_SECRET=secret;}
});
