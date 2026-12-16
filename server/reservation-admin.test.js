import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {handleReservations} from './reservation-admin.js';
import {initialSettings} from './reservation-defaults.js';
const admin={role:'superadmin',restaurantId:1};
function fixture(){const db=new DatabaseSync(':memory:');db.exec(`CREATE TABLE settings(id INTEGER PRIMARY KEY,value TEXT);CREATE TABLE bookings(id TEXT PRIMARY KEY,date TEXT,time TEXT,guests INTEGER,name TEXT,email TEXT,phone TEXT,note TEXT,status TEXT,created_at TEXT,notification TEXT,table_key TEXT,duration_minutes INTEGER,event_name TEXT);INSERT INTO bookings VALUES('test','2026-12-20','12:00',2,'Test','test@example.invalid','','','pending','','',NULL,NULL,NULL);`);db.exec("ALTER TABLE bookings ADD COLUMN table_numbers TEXT NOT NULL DEFAULT ''");return {db,run:async(sql,params=[],mode='first')=>{const s=db.prepare(sql);return mode==='first'?{row:s.get(...params)||null}:mode==='all'?{results:s.all(...params)}:{meta:{changes:s.run(...params).changes}}}};}
test('other roles and restaurants cannot access reservations',async()=>{for(const user of [null,{role:'admin',restaurantId:2},{role:'responsable',restaurantId:1},{role:'superadmin',restaurantId:2},{role:'hyperadmin',restaurantId:null}])for(const action of ['reservationDashboard','saveReservationSettings','setReservationStatus'])await assert.rejects(handleReservations(user,1,{action},()=>{throw Error('Storage must not be accessed');}),{status:403});});
test('settings validation and persistence',async()=>{const {db,run}=fixture();try{const call=settings=>handleReservations(admin,1,{action:'saveReservationSettings',settings},run);for(const settings of [null,{}, {...initialSettings,enabled:true},{...initialSettings,maxGuests:200},{...initialSettings,slotsByDay:[['25:00'],[],[],[],[],[],[]]},{...initialSettings,privacyContact:'bad'}])await assert.rejects(call(settings),{status:400});const settings={...initialSettings,enabled:true,privacyContact:'restaurant@example.invalid',slotsByDay:[[],['12:00'],[],[],[],[],[]]};await call(settings);const result=await handleReservations(admin,1,{action:'reservationDashboard'},run);assert.deepEqual(result.settings,{...settings,tables:[],events:[],durationMinutes:120});assert.equal(result.bookings.length,1);assert.equal(result.mailReady,false);}finally{db.close();}});
test('status transitions are conditional and reject stale double confirmation',async()=>{const {db,run}=fixture();try{const call=status=>handleReservations(admin,1,{action:'setReservationStatus',id:'test',status},run);assert.equal((await call('confirmed')).notification,'not_configured');await assert.rejects(call('confirmed'),{status:409});await assert.rejects(call('declined'),{status:409});await call('cancelled');assert.equal(db.prepare('SELECT status FROM bookings').get().status,'cancelled');await assert.rejects(call('pending'),{status:400});}finally{db.close();}});

test('Beef House admin has the same reservation actions as superadmin',async()=>{const {db,run}=fixture();const viewer={role:'admin',restaurantId:1};try{
 const result=await handleReservations(viewer,1,{action:'reservationDashboard'},run);assert.equal(result.bookings.length,1);
 const settings={...initialSettings,enabled:true,privacyContact:'contact@example.invalid',slotsByDay:Array.from({length:7},()=>['12:00'])};
 await handleReservations(viewer,1,{action:'saveReservationSettings',settings},run);
 assert.equal(JSON.parse(db.prepare('SELECT value FROM settings').get().value).enabled,true);
 const noMail=async()=> 'not_configured';await handleReservations(viewer,1,{action:'setReservationStatus',status:'confirmed',id:'test'},run,noMail);
 assert.equal(db.prepare('SELECT status FROM bookings').get().status,'confirmed');
 await handleReservations(viewer,1,{action:'setReservationStatus',status:'cancelled',id:'test'},run,noMail);
 assert.equal(db.prepare('SELECT status FROM bookings').get().status,'cancelled');
 await handleReservations(viewer,1,{action:'deleteReservation',id:'test'},run,noMail);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,0);
}finally{db.close();}});

test('superadmin can permanently delete a test booking, without sending mail',async()=>{const {db,run}=fixture();try{const send=()=>{throw Error('No mail on delete')};assert.deepEqual(await handleReservations(admin,1,{action:'deleteReservation',id:'test'},run,send),{success:true});assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,0);await assert.rejects(handleReservations(admin,1,{action:'deleteReservation',id:'test'},run,send),{status:404});await assert.rejects(handleReservations(admin,1,{action:'deleteReservation',id:''},run,send),{status:400});}finally{db.close();}});
