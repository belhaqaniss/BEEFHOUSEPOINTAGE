import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createDailyServices} from './daily-services.js';
function fixture(){const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));db.prepare('INSERT INTO admins(id,username,password_hash,password_salt,role) VALUES(1,?,?,?,?)').run('test','hash','salt','admin');return {db,store:createDailyServices(db)}}
const day='2026-12-01',detail={cashier:'Matin',fdcInitial:'100',fdcFinal:'110',cbAmount:'10,10',cashAmount:'2,20',totalAmount:'12,30'};
const entry={kind:'depense',label:'Achat',amount:3.50,note:'[Achat]'};
test('services update global amounts and do not duplicate financial entries',()=>{
  const {db,store}=fixture();const first=store.save({id:1},{workDate:day,service:'matin',revision:0,detail,entries:[entry]});
  assert.equal(first.detail.totalAmount,'12.30');assert.equal(first.entries.length,1);
  const second=store.save({id:1},{workDate:day,service:'soir',revision:0,detail:{...detail,cashier:'Soir',fdcInitial:'110',fdcFinal:'130',cbAmount:'20',cashAmount:'1',totalAmount:'21'},entries:[{...entry,label:'Offert',kind:'offert',note:'[Table influenceur]'}]});
  assert.equal(second.detail.cbAmount,'30.10');assert.equal(second.detail.cashAmount,'3.20');assert.equal(second.detail.totalAmount,'33.30');assert.equal(second.detail.fdcFinal,'130');assert.equal(second.detail.cashierMorning,'Matin');assert.equal(second.detail.cashierEvening,'Soir');
  assert.equal(second.entries.length,2);
  const third=store.save({id:1},{workDate:day,service:'matin',revision:1,detail,entries:[entry]});assert.equal(third.entries.length,2);
  assert.equal(db.prepare('SELECT SUM(amount_cents) AS n FROM financial_entries').get().n,700);db.close();
});
test('blank fields allowed; stale saves rejected atomically; legacy global entries preserved',()=>{
  const {db,store}=fixture();db.prepare('INSERT INTO financial_entries(entry_date,kind,label,amount_cents,source_detail,created_by) VALUES(?,?,?,?,1,1)').run(day,'depense','Historique',123);
  const saved=store.save({id:1},{workDate:day,service:'soir',revision:0,detail:{},entries:[]});assert.equal(saved.detail.cbAmount,'');assert.equal(saved.entries.length,1);
  assert.throws(()=>store.save({id:1},{workDate:day,service:'soir',revision:0,detail,entries:[entry]}),{status:409});
  assert.equal(store.get(day).soir.cashier,'');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM financial_entries').get().n,1);
  for(const payload of [{service:'autre'},{workDate:'2026-99-99'},{detail:{cbAmount:'oops'}},{entries:[{...entry,amount:-1}]}])assert.throws(()=>store.save({id:1},{workDate:day,service:'matin',revision:0,detail,entries:[],...payload}),{status:400});
  db.close();
});
test('reading service entries reflects financial edits and keeps days independent',()=>{
  const {db,store}=fixture();store.save({id:1},{workDate:day,service:'matin',revision:0,detail,entries:[entry]});db.exec('UPDATE financial_entries SET amount_cents=900');
  assert.equal(store.get(day).matin.entries[0].amount,9);assert.equal(store.get('2026-12-02').matin,null);db.close();
});
