import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createDailyServices} from './daily-services.js';
import {createReceipts} from './receipts.js';

function fixture(){const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));db.prepare('INSERT INTO admins(id,username,password_hash,password_salt,role) VALUES(1,?,?,?,?)').run('test','hash','salt','admin');return {db,store:createDailyServices(db),receipts:createReceipts(db)}}
const jpeg=()=>'data:image/jpeg;base64,'+Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.alloc(2000,7)]).toString('base64');
const day='2026-12-01';

test('a scanned receipt is stored and stays linked to its purchase after each save',()=>{
  const {db,store,receipts}=fixture();
  const {id}=receipts.upload({id:1},{workDate:day,service:'matin',image:jpeg()});
  assert.match(id,/^[a-f0-9]{32}$/);
  const entry={kind:'depense',label:'Metro',amount:42.5,note:'[Achat]',receiptId:id};
  const first=store.save({id:1},{workDate:day,service:'matin',revision:0,detail:{},entries:[entry]});
  assert.equal(first.entries[0].receiptId,id);
  const again=store.save({id:1},{workDate:day,service:'matin',revision:1,detail:{},entries:first.services.matin.entries});
  assert.equal(again.services.matin.entries[0].receiptId,id);
  const image=receipts.image(id);assert.ok(image.image.startsWith('data:image/jpeg;base64,/9j/'));assert.equal(image.workDate,day);
  db.close();
});

test('receipts are checked: format, size, date and existence',()=>{
  const {db,store,receipts}=fixture();
  assert.throws(()=>receipts.upload({id:1},{workDate:day,image:'data:image/png;base64,AAAA'}),{status:400});
  assert.throws(()=>receipts.upload({id:1},{workDate:day,image:'data:image/jpeg;base64,'+Buffer.alloc(2000,1).toString('base64')}),{status:400});
  assert.throws(()=>receipts.upload({id:1},{workDate:'hier',image:jpeg()}),{status:400});
  const {id}=receipts.upload({id:1},{workDate:'2026-12-02',image:jpeg()});
  const base={kind:'depense',label:'Metro',amount:1,note:'[Achat]'};
  assert.throws(()=>store.save({id:1},{workDate:day,service:'matin',revision:0,detail:{},entries:[{...base,receiptId:id}]}),{status:400});
  assert.throws(()=>store.save({id:1},{workDate:day,service:'matin',revision:0,detail:{},entries:[{...base,receiptId:'f'.repeat(32)}]}),{status:400});
  assert.throws(()=>receipts.image('../etc'),{status:400});
  assert.throws(()=>receipts.image('a'.repeat(32)),{status:404});
  const saved=store.save({id:1},{workDate:day,service:'matin',revision:0,detail:{},entries:[{...base,kind:'offert',receiptId:id}]});
  assert.equal(saved.entries[0].receiptId,'');
  db.close();
});
