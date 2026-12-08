import {randomBytes} from 'node:crypto';

// Reçus d'achat scannés depuis le détail journalier : l'image JPEG est gardée en base,
// et chaque dépense peut y faire référence par receipt_id.
const MAX_BYTES=2_000_000;
const ID=/^[a-f0-9]{32}$/;
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};

export function ensureReceiptTables(db){
  db.exec(`CREATE TABLE IF NOT EXISTS expense_receipts(id TEXT PRIMARY KEY,work_date TEXT NOT NULL,service TEXT NOT NULL DEFAULT '',mime TEXT NOT NULL,image BLOB NOT NULL,size INTEGER NOT NULL,created_by INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_expense_receipts_date ON expense_receipts(work_date)');
  if(!db.prepare('PRAGMA table_info(financial_entries)').all().some(c=>c.name==='receipt_id'))db.exec("ALTER TABLE financial_entries ADD COLUMN receipt_id TEXT NOT NULL DEFAULT ''");
}

// Renvoie l'identifiant à enregistrer avec la dépense, ou '' s'il n'y a pas de reçu.
export function checkReceiptId(db,value,workDate){
  const id=String(value??'').trim();
  if(!id)return '';
  if(!ID.test(id))fail(400,'Reçu invalide');
  const row=db.prepare('SELECT work_date AS workDate FROM expense_receipts WHERE id=?').get(id);
  if(!row)fail(400,'Reçu introuvable. Scannez-le à nouveau.');
  if(row.workDate!==workDate)fail(400,'Ce reçu appartient à une autre date.');
  return id;
}

export function createReceipts(db){
  ensureReceiptTables(db);
  return {
    upload(admin,data){
      const workDate=String(data.workDate||''),service=String(data.service||'');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(workDate))fail(400,'Date invalide');
      if(!['','matin','soir'].includes(service))fail(400,'Service invalide');
      const match=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data.image||''));
      if(!match)fail(400,'Image du reçu invalide');
      const image=Buffer.from(match[1],'base64');
      if(image.length<1000||image.length>MAX_BYTES)fail(400,'Image du reçu trop petite ou trop lourde');
      if(image[0]!==0xff||image[1]!==0xd8||image[2]!==0xff)fail(400,'Image du reçu invalide');
      const id=randomBytes(16).toString('hex');
      db.prepare('INSERT INTO expense_receipts(id,work_date,service,mime,image,size,created_by) VALUES(?,?,?,?,?,?,?)').run(id,workDate,service,'image/jpeg',image,image.length,admin.id??null);
      return {id};
    },
    image(id){
      if(!ID.test(String(id||'')))fail(400,'Reçu invalide');
      const row=db.prepare('SELECT mime,image,work_date AS workDate,created_at AS createdAt FROM expense_receipts WHERE id=?').get(String(id));
      if(!row)fail(404,'Reçu introuvable');
      return {image:`data:${row.mime};base64,${Buffer.from(row.image).toString('base64')}`,workDate:row.workDate,createdAt:row.createdAt};
    },
  };
}
