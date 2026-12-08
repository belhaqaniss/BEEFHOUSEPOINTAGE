import {ensureReceiptTables,checkReceiptId} from './receipts.js';
export const DAILY_SERVICES=['matin','soir'];

const fields=['cashier','fdcInitial','fdcFinal','cbAmount','cashAmount','totalAmount'];
const money=value=>{
  const text=String(value??'').trim();if(!text)return null;
  if(!/^\d+(?:[.,]\d{1,2})?$/.test(text))throw Object.assign(Error('Montant invalide'),{status:400});
  const cents=Math.round(Number(text.replace(',','.'))*100);
  if(!Number.isSafeInteger(cents))throw Object.assign(Error('Montant trop élevé'),{status:400});
  return cents;
};
const validateDate=date=>{const parsed=new Date(date+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)throw Object.assign(Error('Date invalide'),{status:400})};
export function createDailyServices(db){
  db.exec(`CREATE TABLE IF NOT EXISTS daily_service_details(work_date TEXT NOT NULL,service TEXT NOT NULL CHECK(service IN ('matin','soir')),payload TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_by INTEGER,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(work_date,service))`);
  if(!db.prepare('PRAGMA table_info(financial_entries)').all().some(c=>c.name==='detail_service'))db.exec("ALTER TABLE financial_entries ADD COLUMN detail_service TEXT NOT NULL DEFAULT ''");
  ensureReceiptTables(db);
  const entries=(date,service)=>db.prepare("SELECT id,kind,label,amount_cents/100.0 AS amount,note,detail_service AS service,receipt_id AS receiptId FROM financial_entries WHERE entry_date=? AND source_detail=1 AND detail_service=? ORDER BY id").all(date,service);
  const get=workDate=>{
    validateDate(workDate);
    const result={};for(const service of DAILY_SERVICES){const row=db.prepare('SELECT payload,revision,updated_at AS updatedAt FROM daily_service_details WHERE work_date=? AND service=?').get(workDate,service);result[service]=row?{...JSON.parse(row.payload),revision:row.revision,updatedAt:row.updatedAt,entries:entries(workDate,service)}:null}
    return result;
  };
  const latest=date=>db.prepare('SELECT work_date AS workDate,cashier_morning AS cashierMorning,cashier_evening AS cashierEvening,fdc_morning AS fdcMorning,fdc_evening AS fdcEvening,fdc_final AS fdcFinal,cb_amount AS cbAmount,cash_amount AS cashAmount,total_amount AS totalAmount FROM daily_details WHERE work_date=? ORDER BY id DESC LIMIT 1').get(date)||{};
  return {get,save(admin,data){
    const workDate=String(data.workDate||''),service=String(data.service||''),revision=Number(data.revision);
    validateDate(workDate);if(!DAILY_SERVICES.includes(service)||!Number.isInteger(revision)||revision<0)throw Object.assign(Error('Service ou version invalide'),{status:400});
    const payload={};for(const field of fields){payload[field]=String(data.detail?.[field]??'').trim();if(payload[field].length>120)throw Object.assign(Error('Champ trop long'),{status:400});if(field!=='cashier')money(payload[field])}
    if(!Array.isArray(data.entries)||data.entries.length>200)throw Object.assign(Error('Liste des écritures invalide'),{status:400});
    const clean=data.entries.map(entry=>{const amount=Number(entry.amount),kind=String(entry.kind),label=String(entry.label||'').trim(),note=String(entry.note||'').trim();if(!['depense','offert','erreur'].includes(kind)||!label||label.length>300||!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(Math.round(amount*100))||note.length>2100)throw Object.assign(Error('Écriture invalide'),{status:400});return {amount,kind,label,note,receiptId:kind==='depense'?checkReceiptId(db,entry.receiptId,workDate):''}});
    db.exec('BEGIN IMMEDIATE');
    try{
      const current=db.prepare('SELECT revision FROM daily_service_details WHERE work_date=? AND service=?').get(workDate,service);
      if((current?.revision??0)!==revision)throw Object.assign(Error('Ce service a été modifié. Rechargez la date avant de réessayer.'),{status:409});
      db.prepare('INSERT INTO daily_service_details(work_date,service,payload,revision,updated_by) VALUES(?,?,?,?,?) ON CONFLICT(work_date,service) DO UPDATE SET payload=excluded.payload,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP').run(workDate,service,JSON.stringify(payload),revision+1,admin.id);
      db.prepare('DELETE FROM financial_entries WHERE entry_date=? AND source_detail=1 AND detail_service=?').run(workDate,service);
      const insert=db.prepare('INSERT INTO financial_entries(entry_date,kind,label,amount_cents,note,source_detail,detail_service,created_by,receipt_id) VALUES(?,?,?,?,?,1,?,?,?)');
      for(const entry of clean)insert.run(workDate,entry.kind,entry.label,Math.round(entry.amount*100),entry.note,service,admin.id,entry.receiptId);
      const services=get(workDate),old=latest(workDate),morning=services.matin,evening=services.soir;
      const sum=field=>{const values=[morning,evening].filter(Boolean).map(s=>money(s[field])).filter(v=>v!==null);return values.length?(values.reduce((a,b)=>a+b,0)/100).toFixed(2):''};
      const detail={workDate,cashierMorning:morning?.cashier??old.cashierMorning??'',cashierEvening:evening?.cashier??old.cashierEvening??'',fdcMorning:morning?.fdcInitial??old.fdcMorning??'',fdcEvening:evening?.fdcInitial??old.fdcEvening??'',fdcFinal:evening?.fdcFinal??morning?.fdcFinal??old.fdcFinal??'',cbAmount:sum('cbAmount'),cashAmount:sum('cashAmount'),totalAmount:sum('totalAmount')};
      db.prepare('INSERT INTO daily_details(work_date,cashier_morning,cashier_evening,fdc_morning,fdc_evening,fdc_final,cb_amount,cash_amount,total_amount,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)').run(workDate,detail.cashierMorning,detail.cashierEvening,detail.fdcMorning,detail.fdcEvening,detail.fdcFinal,detail.cbAmount,detail.cashAmount,detail.totalAmount,admin.id);
      const allEntries=db.prepare('SELECT id,kind,label,amount_cents/100.0 AS amount,note,detail_service AS service,receipt_id AS receiptId FROM financial_entries WHERE entry_date=? AND source_detail=1 ORDER BY kind,id').all(workDate);
      db.exec('COMMIT');return {services,detail,entries:allEntries};
    }catch(error){db.exec('ROLLBACK');throw error}
  }};
}
