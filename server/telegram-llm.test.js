import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {interpretTelegramText,validateLlmCommands} from './telegram-llm.js';
import {parseBotCommand,applyActions} from './whatsapp.js';
const db=new DatabaseSync(':memory:');
db.exec(`CREATE TABLE employees(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,role TEXT,active INTEGER);
INSERT INTO employees VALUES(1,'Aniss','Belhaq','Salle',1),(2,'Abdel','Mansri','Cuisine',1);`);
test('translation request excludes secrets from input and validates structured response',async()=>{
  process.env.OPENAI_API_KEY='test-secret';process.env.TELEGRAM_LLM_MODEL='configured-model';
  const result=await interpretTelegramText(db,'Mets Aniss vendredi matin de 9h30 à 15h',{fetchImpl:async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');const body=JSON.parse(options.body);
    assert.equal(body.store,false);assert.equal(body.text.format.strict,true);assert.ok(!JSON.stringify(body).includes('test-secret'));
    return {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({message:'',commands:['ajouter Aniss Belhaq 2026-11-27 matin 09h30 15h00']})}]}]})};
  }});
  const command=validateLlmCommands(db,result.commands,parseBotCommand);
  assert.equal(command.actions[0].employeeId,1);assert.equal(command.actions[0].startMinutes,570);
});
test('reject model generated confirmations, unknown people and unsupported minutes',()=>{
  for(const commands of [['confirmer'],['DELETE FROM employees'],['ajouter Inconnu Total 2026-11-27 matin 09h30 15h00'],['ajouter Aniss Belhaq 2026-11-27 matin 09h17 15h00']])assert.throws(()=>validateLlmCommands(db,commands,parseBotCommand));
  assert.throws(()=>validateLlmCommands(db,['planning cuisine','supprimer Aniss Belhaq 2026-11-27 soir'],parseBotCommand));
});
test('clarification creates no actions and incomplete/API errors fail closed',async()=>{
  const result=await interpretTelegramText(db,'Mets Aniss demain',{fetchImpl:async()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({message:'Quel service et quelles heures ?',commands:[]})}]}]})})});
  assert.equal(result.type,'error');assert.match(result.message,/service/);
  await assert.rejects(interpretTelegramText(db,'texte',{fetchImpl:async()=>({ok:false,status:401})}));
  await assert.rejects(interpretTelegramText(db,'texte',{fetchImpl:async()=>({ok:true,json:async()=>({status:'incomplete'})})}));
});
test('confirmed batch rolls back all shifts if a later action fails',()=>{
  db.exec(`CREATE TABLE admins(id INTEGER PRIMARY KEY,role TEXT); INSERT INTO admins VALUES(1,'superadmin');
CREATE TABLE schedule_blocks(employee_id INTEGER,work_date TEXT,start_minutes INTEGER,service TEXT,created_by INTEGER,UNIQUE(employee_id,work_date,start_minutes));
CREATE TABLE schedule_closings(id INTEGER PRIMARY KEY,employee_id INTEGER,work_date TEXT,service TEXT,created_by INTEGER);
CREATE TABLE whatsapp_pending_actions(phone_number TEXT); INSERT INTO whatsapp_pending_actions VALUES('owner');
CREATE TABLE whatsapp_audit_log(phone_number TEXT,action TEXT,employee_id INTEGER CHECK(employee_id<3),work_date TEXT,service TEXT,details TEXT);`);
  const action={action:'set',employeeId:1,workDate:'2026-11-27',service:'matin',startMinutes:600,endMinutes:660};
  assert.throws(()=>applyActions(db,'owner',[action,{...action,employeeId:3}]));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedule_blocks').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM whatsapp_pending_actions').get().n,1);
  applyActions(db,'owner',[action]);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedule_blocks').get().n,2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM whatsapp_pending_actions').get().n,0);
});
test('local Python provider does not send requests or secrets to OpenAI',async()=>{
  process.env.TELEGRAM_LLM_URL='http://127.0.0.1:8010/interpret';process.env.TELEGRAM_LLM_LOCAL_TOKEN='local-secret';
  try{
    const result=await interpretTelegramText(db,'Montre le planning cuisine',{fetchImpl:async(url,options)=>{
      assert.equal(url,process.env.TELEGRAM_LLM_URL);assert.equal(options.headers.Authorization,'Bearer local-secret');
      const body=JSON.parse(options.body);assert.equal(body.model,undefined);assert.equal(body.input,'Montre le planning cuisine');
      return {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"message":"","commands":["planning cuisine"]}'}]}]})};
    }});
    assert.deepEqual(result.commands,['planning cuisine']);
  }finally{delete process.env.TELEGRAM_LLM_URL;delete process.env.TELEGRAM_LLM_LOCAL_TOKEN}
});
