import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {isSharedHoursEmployee,loadSharedEmployeeHours,signSharedHours,createSharedHoursHandler} from './shared-employee-hours.js';
const shama={id:960,first:'Shama',last:'Lambarki'},report={month:'2026-11',totalMinutes:4469},secret='test-secret-32-characters-minimum';
test('only the authenticated linked identity receives the second restaurant',async()=>{
 let requests=0;const options={secret,fetchImpl:async()=>{requests++;return {ok:true,json:async()=>({month:'2026-11',totalMinutes:500})}}};
 assert.equal(isSharedHoursEmployee({...shama,id:2}),false);assert.equal(isSharedHoursEmployee({...shama,last:'Other'}),false);
 assert.equal(await loadSharedEmployeeHours({id:7,first:'Aniss',last:'Belhaq'},report,options),null);assert.equal(requests,0);
 const result=await loadSharedEmployeeHours(shama,report,options);assert.equal(result.totalMinutes,4969);assert.equal(result.crabsMinutes,500);assert.equal(requests,1);
});
test('failed or wrong-month Crabs data never becomes zero or logs an employee out',async()=>{
 for(const fetchImpl of [async()=>{throw Error('offline')},async()=>({ok:true,json:async()=>({month:'2026-12',totalMinutes:999})}),async()=>({ok:true,json:async()=>({month:'2026-11',totalMinutes:NaN})})]){
  const result=await loadSharedEmployeeHours(shama,report,{secret,fetchImpl});assert.equal(result.status,'unavailable');assert.equal(result.totalMinutes,null);assert.equal(result.beefMinutes,4469);
 }
});
test('internal endpoint rejects unsigned, remote, stale and altered requests and fixes the employee identity',()=>{
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE employees(id INTEGER,first_name TEXT,last_name TEXT,role TEXT,active INTEGER);CREATE TABLE attendance(id INTEGER,employee_id INTEGER,type TEXT,timestamp TEXT,work_date TEXT);INSERT INTO employees VALUES(2,'Shama','lambarki','salle',1);INSERT INTO attendance VALUES(1,2,'Arrivée','2026-11-02T10:00:00Z','2026-11-02');INSERT INTO attendance VALUES(2,9,'Arrivée','2026-11-02T10:00:00Z','2026-11-02');");
 const now=1796468400000,timestamp=String(now);let received;
 const handler=createSharedHoursHandler(db,(events,month,today,employee)=>{received={events,month,employee};return {totalMinutes:125};},{secret,now:()=>now});
 function call(headers={},address='127.0.0.1'){let result;handler({method:'GET',headers,socket:{remoteAddress:address}},{writeHead:status=>result={status},end:body=>result.body=JSON.parse(body)},new URL('http://localhost/internal/shama-monthly-hours?month=2026-11&employeeId=9'));return result;}
 const headers={'x-shared-timestamp':timestamp,'x-shared-signature':signSharedHours('2026-11',timestamp,secret)};
 assert.equal(call().status,403);assert.equal(call(headers,'203.0.113.1').status,403);assert.equal(call({...headers,'x-shared-timestamp':String(now-60000)}).status,403);assert.equal(call({...headers,'x-shared-signature':'0'.repeat(64)}).status,403);
 assert.equal(call(headers).body.totalMinutes,125);assert.equal(received.employee.id,2);assert.equal(received.events.length,1);assert.equal(received.month,'2026-11');db.close();
});
