import {handleCustomerCancellation} from './reservation-cancellation.js';
import {handlePublicReservations} from './reservation-public.js';
import {canManageReservations,canViewReservations,handleReservations} from './reservation-admin.js';
import {monthlySnapshot} from './monthly-snapshot.js';
import {setEmployeeArchived} from './employee-archive.js';
import { createServer } from "node:http";
import {createDailyServices} from './daily-services.js';
import {createReceipts,checkReceiptId} from './receipts.js';
import {loadSharedEmployeeHours} from './shared-employee-hours.js';
import { canEditBrunch, createBrunchStore } from "./brunch.js";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile } from "node:process";
import { createWhatsAppHandler } from "./whatsapp.js";
import { createTelegramHandler } from "./telegram.js";
import { buildEmployeeMonthReport, buildEmployeeRangeReport } from "./employee-hours.js";
import { assertPunchAllowed, businessWorkDate, punchAvailability, punchService } from "./attendance-rules.js";
import { adjacentWorkDates, assertManualAttendanceAvailable, buildManualAttendance, attendanceClock, correctedAttendanceTimestamp } from "./manual-attendance.js";

const root = dirname(fileURLToPath(import.meta.url));
const envFile = join(root, "..", ".env");
if (existsSync(envFile)) loadEnvFile(envFile);
const dataDir = join(root, "data");
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, "presence.sqlite"));
db.exec(readFileSync(join(root, "schema.sql"), "utf8"));
const brunchStore = createBrunchStore(db);
const adminsTableSql=String(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='admins'").get()?.sql||"");
if(!adminsTableSql.includes("'responsable'")){
  db.exec("PRAGMA foreign_keys=OFF");
  try{
    db.exec(`BEGIN;
      CREATE TABLE admins_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'superadmin', 'responsable')),
        restaurant_id INTEGER REFERENCES restaurants(id),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO admins_new(id,username,password_hash,password_salt,role,restaurant_id,created_at)
      SELECT id,username,password_hash,password_salt,role,restaurant_id,created_at FROM admins;
      DROP TABLE admins;
      ALTER TABLE admins_new RENAME TO admins;
      COMMIT;`);
  }catch(error){try{db.exec("ROLLBACK")}catch{}throw error}
  finally{db.exec("PRAGMA foreign_keys=ON")}
}
const adminColumns = db.prepare("PRAGMA table_info(admins)").all();
if (!adminColumns.some(column => column.name === "role")) {
  db.exec("ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'");
}
if (!adminColumns.some(column => column.name === "restaurant_id")) db.exec("ALTER TABLE admins ADD COLUMN restaurant_id INTEGER REFERENCES restaurants(id)");
const detailColumns = db.prepare("PRAGMA table_info(daily_details)").all();
for (const [name, definition] of [
  ["fdc_final", "TEXT NOT NULL DEFAULT ''"], ["cb_amount", "TEXT NOT NULL DEFAULT ''"],
  ["cash_amount", "TEXT NOT NULL DEFAULT ''"], ["total_amount", "TEXT NOT NULL DEFAULT ''"],
  ["created_by", "INTEGER REFERENCES admins(id)"]
]) if (!detailColumns.some(column => column.name === name)) db.exec(`ALTER TABLE daily_details ADD COLUMN ${name} ${definition}`);
const initialFinancialColumns=db.prepare("PRAGMA table_info(financial_entries)").all();
if(!initialFinancialColumns.some(column=>column.name==="source_detail"))db.exec("ALTER TABLE financial_entries ADD COLUMN source_detail INTEGER NOT NULL DEFAULT 0");
const financialTableSql=String(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='financial_entries'").get()?.sql||"");
if(!financialTableSql.includes("'erreur'")){
  db.exec("PRAGMA foreign_keys=OFF");
  try{
    db.exec(`BEGIN;
      CREATE TABLE financial_entries_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_date TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('depense', 'offert', 'erreur')),
        label TEXT NOT NULL,
        amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
        note TEXT,
        source_detail INTEGER NOT NULL DEFAULT 0 CHECK (source_detail IN (0, 1)),
        created_by INTEGER REFERENCES admins(id),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO financial_entries_new(id,entry_date,kind,label,amount_cents,note,source_detail,created_by,created_at)
      SELECT id,entry_date,kind,label,amount_cents,note,source_detail,created_by,created_at FROM financial_entries;
      DROP TABLE financial_entries;
      ALTER TABLE financial_entries_new RENAME TO financial_entries;
      COMMIT;`);
  }catch(error){try{db.exec("ROLLBACK")}catch{}throw error}
  finally{db.exec("PRAGMA foreign_keys=ON")}
}
db.exec("CREATE INDEX IF NOT EXISTS idx_financial_entries_date ON financial_entries(entry_date,kind)");
const financialColumns=db.prepare("PRAGMA table_info(financial_entries)").all();
if(!financialColumns.some(column=>column.name==="source_detail"))db.exec("ALTER TABLE financial_entries ADD COLUMN source_detail INTEGER NOT NULL DEFAULT 0");
const scheduleColumns=db.prepare("PRAGMA table_info(schedule_blocks)").all();
const dailyServices=createDailyServices(db);
const receipts=createReceipts(db);
if(!scheduleColumns.some(column=>column.name==="service")){db.exec("ALTER TABLE schedule_blocks ADD COLUMN service TEXT NOT NULL DEFAULT 'matin'");db.exec("UPDATE schedule_blocks SET service=CASE WHEN start_minutes>=1020 THEN 'soir' ELSE 'matin' END");}
const attendanceColumns=db.prepare("PRAGMA table_info(attendance)").all();
if(!attendanceColumns.some(column=>column.name==="service")){
  db.exec("ALTER TABLE attendance ADD COLUMN service TEXT NOT NULL DEFAULT 'matin'");
  const historical=db.prepare("SELECT id,employee_id AS employeeId,work_date AS workDate,type FROM attendance ORDER BY employee_id,work_date,timestamp,id").all(),counts=new Map(),open=new Map(),update=db.prepare("UPDATE attendance SET service=? WHERE id=?");
  for(const event of historical){const key=`${event.employeeId}:${event.workDate}`;if(event.type==="Arrivée"){const service=(counts.get(key)||0)>=1?"soir":"matin";counts.set(key,(counts.get(key)||0)+1);open.set(key,service);update.run(service,event.id);}else update.run(open.get(key)||"matin",event.id);}
}

const hashPassword = (password, salt) => scryptSync(password, salt, 64).toString("hex");
const hashToken = token => createHash("sha256").update(String(token)).digest("hex");
const usernamePart=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"").trim();
const employeeUsername=employee=>{
  const base=usernamePart(employee.last_name)||usernamePart(employee.first_name)||`employe${employee.id}`;
  const duplicate=db.prepare("SELECT COUNT(*) AS value FROM employees WHERE active=1 AND lower(last_name)=lower(?)").get(employee.last_name).value>1;
  const preferred=duplicate?`${base}.${usernamePart(employee.first_name)||employee.id}`:base;
  let candidate=preferred,index=2;
  while(db.prepare("SELECT employee_id FROM employee_accounts WHERE username=? COLLATE NOCASE AND employee_id<>?").get(candidate,employee.id))candidate=`${preferred}${index++}`;
  return candidate;
};
const ensureEmployeeAccount=employeeId=>{
  const employee=db.prepare("SELECT id,first_name,last_name FROM employees WHERE id=? AND active=1").get(employeeId);
  if(!employee)return null;
  const existing=db.prepare("SELECT username FROM employee_accounts WHERE employee_id=?").get(employee.id);
  if(existing)return existing.username;
  const username=employeeUsername(employee),salt=randomBytes(16).toString("hex");
  db.prepare("INSERT INTO employee_accounts(employee_id,username,password_hash,password_salt) VALUES(?,?,?,?)").run(employee.id,username,hashPassword("1234",salt),salt);
  return username;
};
const syncEmployeeAccounts=()=>db.prepare("SELECT id FROM employees WHERE active=1 ORDER BY id").all().forEach(employee=>ensureEmployeeAccount(employee.id));
db.prepare("INSERT OR IGNORE INTO restaurants(name,slug,address) VALUES(?,?,?)").run("BEEF HOUSE","beef-house","");
const mainRestaurant=db.prepare("SELECT id FROM restaurants WHERE slug='beef-house'").get();
// Mot de passe initial : variable d'environnement, sinon mot de passe aléatoire affiché une seule fois dans les logs.
const initialPassword = (envName, username) => {
  const fromEnv = String(process.env[envName] || "").trim();
  if (fromEnv) return fromEnv;
  const generated = randomBytes(9).toString("base64url");
  console.warn(`[sécurité] Compte « ${username} » créé avec le mot de passe : ${generated} (définissez ${envName} pour le choisir).`);
  return generated;
};
const seedAdminAccount = (username, envName, role) => {
  const existing = db.prepare("SELECT id FROM admins WHERE username = ?").get(username);
  if (existing) { db.prepare("UPDATE admins SET role=? WHERE id=?").run(role, existing.id); return; }
  const password = initialPassword(envName, username), salt = randomBytes(16).toString("hex");
  db.prepare("INSERT INTO admins(username,password_hash,password_salt,role) VALUES(?,?,?,?)").run(username, hashPassword(password, salt), salt, role);
};
const seedEmployees = () => {
  const insert = db.prepare("INSERT OR IGNORE INTO employees(first_name,last_name,role,color) VALUES(?,?,?,?)");
  [["Sarah","Petit","Accueil","pink"],["Aniss","Belhaq","Salle","blue"]].forEach(row => insert.run(...row));
};
seedAdminAccount("admin", "ADMIN_INITIAL_PASSWORD", "admin");
seedAdminAccount("superadmin", "SUPERADMIN_INITIAL_PASSWORD", "superadmin");
db.prepare("UPDATE admins SET restaurant_id=? WHERE restaurant_id IS NULL").run(mainRestaurant.id);
const seedHyperAdmin=()=>{if(db.prepare("SELECT id FROM hyper_admins WHERE username='hyperadmin'").get())return;const salt=randomBytes(16).toString("hex");db.prepare("INSERT INTO hyper_admins(username,password_hash,password_salt) VALUES(?,?,?)").run("hyperadmin",hashPassword(initialPassword("HYPERADMIN_INITIAL_PASSWORD","hyperadmin"),salt),salt)};
seedHyperAdmin();
seedEmployees();
syncEmployeeAccounts();

const json = (res, status, body, origin = process.env.ALLOWED_ORIGIN || "*") => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" }); res.end(JSON.stringify(body)); };
const body = async req => { const chunks=[]; let size=0; for await (const chunk of req){size+=chunk.length;if(size>3_000_000)throw new Error("Requête trop volumineuse");chunks.push(chunk);} return chunks.length?JSON.parse(Buffer.concat(chunks).toString("utf8")):{}; };
const adminFromRequest = req => {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const admin=db.prepare("SELECT admins.id,admins.username,admins.role,admins.restaurant_id AS restaurantId FROM sessions JOIN admins ON admins.id=sessions.admin_id WHERE token=?").get(token);
  if(admin){db.prepare("UPDATE sessions SET expires_at=? WHERE token=?").run(new Date(Date.now()+365*24*60*60*1000).toISOString(),token);return admin;}
  const hyper=db.prepare("SELECT hyper_admins.id,hyper_admins.username FROM hyper_sessions JOIN hyper_admins ON hyper_admins.id=hyper_sessions.hyper_admin_id WHERE token=?").get(token);
  if(hyper)db.prepare("UPDATE hyper_sessions SET expires_at=? WHERE token=?").run(new Date(Date.now()+365*24*60*60*1000).toISOString(),token);
  return hyper?{...hyper,role:"hyperadmin",restaurantId:null}:null;
};
const requireAdmin = req => { const admin=adminFromRequest(req); if(!admin) throw Object.assign(new Error("Session administrateur requise"),{status:401}); return admin; };
const requireSuperAdmin = req => { const admin=requireAdmin(req); if(!["superadmin","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Accès super administrateur requis"),{status:403}); return admin; };
const requireHyperAdmin = req => { const admin=requireAdmin(req); if(admin.role!=="hyperadmin") throw Object.assign(new Error("Accès Hyper Admin requis"),{status:403}); return admin; };
const requireOperationalAdmin = req => { const admin=requireAdmin(req); if(!["admin","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Le Super Admin ne peut pas effectuer les opérations de pointage"),{status:403}); return admin; };
const requireNonResponsableAdmin = req => { const admin=requireAdmin(req); if(!["admin","superadmin","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Cette fonction n’est pas disponible pour le responsable"),{status:403}); return admin; };
const requirePointageAdmin = req => { const admin=requireAdmin(req); if(!["admin","responsable","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Accès au pointage requis"),{status:403}); return admin; };
const requirePlanningAdmin = req => { const admin=requireAdmin(req); if(!["responsable","superadmin","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Accès au planning requis"),{status:403}); return admin; };
const requireTeamManager = req => { const admin=requireAdmin(req); if(!["responsable","superadmin","hyperadmin"].includes(admin.role)) throw Object.assign(new Error("Accès à la gestion de l’équipe requis"),{status:403}); return admin; };
const manualPointageGrants=new Map(),manualPointageAttempts=new Map();
const adminTokenFromRequest=req=>String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
const manualPointagePin=String(process.env.MANUAL_POINTAGE_PIN||"159159");
const requireManualPointageAccess=(req,data)=>{
  const admin=requirePointageAdmin(req),sessionToken=adminTokenFromRequest(req),accessToken=String(data.manualAccessToken||""),grant=manualPointageGrants.get(accessToken);
  if(!grant||grant.sessionToken!==sessionToken||grant.expiresAt<=Date.now()){
    if(grant)manualPointageGrants.delete(accessToken);
    throw Object.assign(new Error("Mot de passe du pointage manuel requis"),{status:403});
  }
  return admin;
};
const employeeFromRequest=req=>{
  const token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
  if(!token)return null;
  return db.prepare("SELECT e.id,e.first_name AS first,e.last_name AS last,e.role,a.username FROM employee_sessions s JOIN employees e ON e.id=s.employee_id JOIN employee_accounts a ON a.employee_id=e.id WHERE s.token=? AND s.expires_at>? AND e.active=1").get(token,new Date().toISOString())||null;
};
const requireEmployee=req=>{const employee=employeeFromRequest(req);if(!employee)throw Object.assign(new Error("Session employé requise"),{status:401});return employee};
const employees = () => db.prepare("SELECT id,first_name AS first,last_name AS last,role,color FROM employees WHERE active=1 ORDER BY first_name,last_name").all();
const parisDate=timestamp=>{const parts=new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(timestamp)),part=type=>parts.find(item=>item.type===type)?.value;return `${part("year")}-${part("month")}-${part("day")}`};
const parisMinutes=timestamp=>{const parts=new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(timestamp)),hour=Number(parts.find(part=>part.type==="hour")?.value||0),minute=Number(parts.find(part=>part.type==="minute")?.value||0);return (hour<7?hour+24:hour)*60+minute};
const pointageService=punchService;
const nextPointageService=timestamp=>({service:pointageService(timestamp),scheduledStartMinutes:null});
const tipOverview = workDate => {
  const day=db.prepare("SELECT work_date AS workDate,morning_cents/100.0 AS morningAmount,evening_cents/100.0 AS eveningAmount FROM tip_days WHERE work_date=?").get(workDate)||{workDate,morningAmount:0,eveningAmount:0};
  const allocations=db.prepare("SELECT id,work_date AS workDate,service,recipient_key AS recipientKey,recipient_name AS recipientName,amount_cents/100.0 AS amount,claimed,claimed_at AS claimedAt,(SELECT COALESCE(SUM(other.amount_cents),0)/100.0 FROM tip_allocations other WHERE other.recipient_key=tip_allocations.recipient_key AND other.claimed=0) AS accumulated FROM tip_allocations WHERE work_date=? ORDER BY service,recipient_name").all(workDate).map(row=>({...row,claimed:Boolean(row.claimed)}));
  return {day,allocations};
};
const whatsapp = createWhatsAppHandler({ db, json });
const telegram = createTelegramHandler({ db, json });

const server = createServer(async (req, res) => {
  const reservationUrl=new URL(req.url,'http://server.internal');
  if(reservationUrl.pathname==='/api/reservations/cancel')return handleCustomerCancellation(req,res,reservationUrl);
  if(reservationUrl.pathname==='/api/reservations'||reservationUrl.pathname==='/api/reservations/settings'||reservationUrl.pathname==='/api/reservations/availability')return handlePublicReservations(req,res,reservationUrl);
  if (req.method === "OPTIONS") return json(res, 204, {});
  const url = new URL(req.url, "http://server.internal");
  if (url.pathname === "/api/health") return json(res, 200, { success:true, database:"sqlite" });
  if (url.pathname === "/api/whatsapp/webhook") return whatsapp(req,res,url);
  if (url.pathname === "/api/telegram/webhook") return telegram(req,res,url);
  if (url.pathname !== "/api" && url.pathname !== "/") return json(res, 404, { success:false, message:"Route introuvable" });
  try {
    if (req.method === "GET" && url.searchParams.get("action") === "publicBrunch") {
      res.setHeader("Cache-Control", "no-store");
      return json(res, 200, {success:true,...brunchStore.read()}, "*");
    }
    if (req.method === "GET" && (url.searchParams.get("action") || "employees") === "employees") return json(res, 200, employees());
    if (req.method !== "POST") return json(res, 405, { success:false, message:"Méthode refusée" });
    const data = await body(req);
    if(['reservationDashboard','saveReservationSettings','setReservationStatus','deleteReservation','createManualReservation','setReservationTables','reservationSeating','editReservation'].includes(data.action))return json(res,200,await handleReservations(requireAdmin(req),mainRestaurant.id,data));
    if(data.action==='dailyServices'){
      requireNonResponsableAdmin(req);return json(res,200,{success:true,services:dailyServices.get(String(data.workDate||''))});
    }
    if(data.action==='uploadReceipt'){
      const current=requireOperationalAdmin(req);return json(res,200,{success:true,...receipts.upload(current,data)});
    }
    if(data.action==='receiptImage'){
      requireNonResponsableAdmin(req);return json(res,200,{success:true,...receipts.image(data.id)});
    }
    if(data.action==='saveDailyService'){
      const current=requireOperationalAdmin(req);return json(res,200,{success:true,...dailyServices.save(current,data)});
    }
    if (data.action === "getBrunch" || data.action === "saveBrunch") {
      const admin = requireSuperAdmin(req);
      if (!canEditBrunch(admin)) throw Object.assign(new Error("Accès au brunch refusé"), {status:403});
      return json(res,200,{success:true,...(data.action === "saveBrunch" ? brunchStore.save(admin,data.brunch,data.revision) : brunchStore.read())});
    }
    if(data.action==="beginEmployeeScan"){
      const challenge=db.prepare("SELECT id,expires_at AS expiresAt FROM attendance_qr_challenges WHERE token_hash=? AND expires_at>?").get(hashToken(data.qrToken),new Date().toISOString());
      if(!challenge)throw Object.assign(new Error("Ce QR code a expiré. Scannez le nouveau code affiché."),{status:410});
      const scanToken=randomBytes(32).toString("hex"),expiresAt=new Date(Date.now()+2*60*1000).toISOString();
      db.prepare("INSERT INTO attendance_scan_sessions(token_hash,challenge_id,expires_at) VALUES(?,?,?)").run(hashToken(scanToken),challenge.id,expiresAt);
      return json(res,200,{success:true,scanToken,expiresAt});
    }
    if(data.action==="employeeLogin"){
      const account=db.prepare("SELECT a.*,e.active FROM employee_accounts a JOIN employees e ON e.id=a.employee_id WHERE a.username=? COLLATE NOCASE").get(String(data.username||"").trim());
      if(!account||!account.active)throw Object.assign(new Error("Identifiants employés incorrects"),{status:401});
      const given=Buffer.from(hashPassword(String(data.password||""),account.password_salt),"hex"),expected=Buffer.from(account.password_hash,"hex");
      if(given.length!==expected.length||!timingSafeEqual(given,expected))throw Object.assign(new Error("Identifiants employés incorrects"),{status:401});
      const token=randomBytes(32).toString("hex"),expiresAt=new Date(Date.now()+30*24*60*60*1000).toISOString();
      db.prepare("INSERT INTO employee_sessions(token,employee_id,expires_at) VALUES(?,?,?)").run(token,account.employee_id,expiresAt);
      return json(res,200,{success:true,token,expiresAt,role:"employee"});
    }
    if(data.action==="employeeLogout"){
      const token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");if(token)db.prepare("DELETE FROM employee_sessions WHERE token=?").run(token);return json(res,200,{success:true});
    }
    if(data.action==="employeeChangePassword"){
      const employee=requireEmployee(req),currentPassword=String(data.currentPassword||""),newPassword=String(data.newPassword||""),token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,""),account=db.prepare("SELECT password_hash AS passwordHash,password_salt AS passwordSalt FROM employee_accounts WHERE employee_id=?").get(employee.id);
      if(!account)throw Object.assign(new Error("Compte employé introuvable"),{status:404});
      if(newPassword.length<4||newPassword.length>128)throw new Error("Le nouveau mot de passe doit contenir entre 4 et 128 caractères");
      if(currentPassword===newPassword)throw new Error("Choisissez un mot de passe différent de l’ancien");
      const given=Buffer.from(hashPassword(currentPassword,account.passwordSalt),"hex"),expected=Buffer.from(account.passwordHash,"hex");
      if(given.length!==expected.length||!timingSafeEqual(given,expected))throw Object.assign(new Error("L’ancien mot de passe est incorrect"),{status:401});
      const salt=randomBytes(16).toString("hex");
      db.exec("BEGIN");try{db.prepare("UPDATE employee_accounts SET password_hash=?,password_salt=? WHERE employee_id=?").run(hashPassword(newPassword,salt),salt,employee.id);db.prepare("DELETE FROM employee_sessions WHERE employee_id=? AND token<>?").run(employee.id,token);db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true});
    }
    if(data.action==="employeeDashboard"){
      const employee=requireEmployee(req),now=new Date().toISOString(),today=parisDate(now),lastEvent=db.prepare("SELECT type,timestamp,work_date AS workDate,service FROM attendance WHERE employee_id=? ORDER BY timestamp DESC,id DESC LIMIT 1").get(employee.id)||null,availability=punchAvailability(lastEvent,now);
      const selectedMonth=String(data.month||today.slice(0,7));
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth))throw new Error("Mois invalide");
      const history=db.prepare("SELECT type,timestamp,work_date AS workDate,service FROM attendance WHERE employee_id=? ORDER BY timestamp DESC,id DESC LIMIT 20").all(employee.id);
      const endDate=new Date(`${today}T12:00:00Z`);endDate.setUTCDate(endDate.getUTCDate()+7);const schedule=db.prepare("SELECT work_date AS workDate,service,MIN(start_minutes) AS startMinutes,MAX(start_minutes)+30 AS endMinutes FROM schedule_blocks WHERE employee_id=? AND work_date BETWEEN ? AND ? GROUP BY work_date,service ORDER BY work_date,startMinutes").all(employee.id,today,endDate.toISOString().slice(0,10)).map(row=>({...row,closing:Boolean(db.prepare("SELECT id FROM schedule_closings WHERE employee_id=? AND work_date=? AND service=?").get(employee.id,row.workDate,row.service))}));
      const monthEvents=db.prepare("SELECT id,type,timestamp,work_date AS workDate FROM attendance WHERE employee_id=? AND substr(work_date,1,7)=? ORDER BY work_date,timestamp,id").all(employee.id,selectedMonth);
      const monthlyHours=buildEmployeeMonthReport(monthEvents,selectedMonth,today,employee);
      const sharedHours=await loadSharedEmployeeHours(employee,monthlyHours);
      const accumulatedMinutes=monthlyHours.totalMinutes;
      const leaveRequests=db.prepare("SELECT id,start_date AS startDate,end_date AS endDate,reason,status,reviewed_at AS reviewedAt,created_at AS createdAt FROM leave_requests WHERE employee_id=? ORDER BY created_at DESC,id DESC LIMIT 20").all(employee.id);
      return json(res,200,{success:true,employee,hasOpenArrival:lastEvent?.type==="Arrivée"&&lastEvent.workDate===businessWorkDate(now),lastEvent,punchBlockedReason:availability.blockedReason,history,schedule,accumulatedMinutes,accumulatedMonth:selectedMonth,monthlyHours,leaveRequests,...(sharedHours?{sharedHours}:{})});
    }
    if(data.action==="employeeRequestLeave"){
      const employee=requireEmployee(req),startDate=String(data.startDate||""),endDate=String(data.endDate||""),reason=String(data.reason||"").trim(),today=parisDate(new Date());
      if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate))throw new Error("Dates de congé invalides");
      if(startDate<today)throw new Error("La date de début ne peut pas être passée");
      if(endDate<startDate)throw new Error("La date de fin doit être postérieure au début");
      if(reason.length>500)throw new Error("Le motif ne peut pas dépasser 500 caractères");
      const start=new Date(`${startDate}T12:00:00Z`),end=new Date(`${endDate}T12:00:00Z`),duration=Math.round((end.getTime()-start.getTime())/86400000)+1;
      if(!Number.isFinite(duration)||duration<1||duration>365)throw new Error("Une demande ne peut pas dépasser 365 jours");
      const overlap=db.prepare("SELECT id FROM leave_requests WHERE employee_id=? AND status IN ('pending','approved') AND NOT(end_date<? OR start_date>?) LIMIT 1").get(employee.id,startDate,endDate);
      if(overlap)throw Object.assign(new Error("Une demande en attente ou validée existe déjà sur ces dates"),{status:409});
      const result=db.prepare("INSERT INTO leave_requests(employee_id,start_date,end_date,reason) VALUES(?,?,?,?)").run(employee.id,startDate,endDate,reason);
      return json(res,200,{success:true,id:Number(result.lastInsertRowid)});
    }
    if(data.action==="employeeCancelLeave"){
      const employee=requireEmployee(req),id=Number(data.id);
      if(!Number.isInteger(id))throw new Error("Demande de congé invalide");
      const result=db.prepare("UPDATE leave_requests SET status='cancelled' WHERE id=? AND employee_id=? AND status='pending'").run(id,employee.id);
      if(!result.changes)throw Object.assign(new Error("Seule une demande en attente peut être annulée"),{status:409});
      return json(res,200,{success:true});
    }
    if(data.action==="customerFeedback"){
      requireNonResponsableAdmin(req);
      const feedbackDate=String(data.feedbackDate||parisDate(new Date()));
      if(!/^\d{4}-\d{2}-\d{2}$/.test(feedbackDate)||Number.isNaN(new Date(`${feedbackDate}T12:00:00Z`).getTime()))throw new Error("Date de retour client invalide");
      const items=db.prepare("SELECT f.id,f.feedback_date AS feedbackDate,f.feedback_time AS feedbackTime,f.table_number AS tableNumber,f.feedback,f.created_at AS createdAt,COALESCE(a.username,'Compte supprimé') AS createdBy FROM customer_feedback f LEFT JOIN admins a ON a.id=f.created_by WHERE f.feedback_date=? ORDER BY f.feedback_time DESC,f.id DESC").all(feedbackDate);
      return json(res,200,{success:true,feedbackDate,items});
    }
    if(data.action==="allCustomerFeedback"){
      requireSuperAdmin(req);
      const items=db.prepare("SELECT f.id,f.feedback_date AS feedbackDate,f.feedback_time AS feedbackTime,f.table_number AS tableNumber,f.feedback,f.created_at AS createdAt,COALESCE(a.username,'Compte supprimé') AS createdBy FROM customer_feedback f LEFT JOIN admins a ON a.id=f.created_by ORDER BY f.feedback_date DESC,f.feedback_time DESC,f.id DESC").all();
      return json(res,200,{success:true,total:items.length,items});
    }
    if(data.action==="createCustomerFeedback"){
      const current=requireOperationalAdmin(req),feedbackDate=String(data.feedbackDate||""),feedbackTime=String(data.feedbackTime||""),tableNumber=String(data.tableNumber||"").trim(),feedback=String(data.feedback||"").trim();
      if(!/^\d{4}-\d{2}-\d{2}$/.test(feedbackDate)||Number.isNaN(new Date(`${feedbackDate}T12:00:00Z`).getTime()))throw new Error("Date invalide");
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(feedbackTime))throw new Error("Heure invalide");
      if(!tableNumber||tableNumber.length>30)throw new Error("Le numéro de table est obligatoire et limité à 30 caractères");
      if(!feedback||feedback.length>1500)throw new Error("Le retour client est obligatoire et limité à 1 500 caractères");
      const result=db.prepare("INSERT INTO customer_feedback(feedback_date,feedback_time,table_number,feedback,created_by) VALUES(?,?,?,?,?)").run(feedbackDate,feedbackTime,tableNumber,feedback,current.id);
      return json(res,200,{success:true,id:Number(result.lastInsertRowid)});
    }
    if(data.action==="employeePointage"){
      const employee=requireEmployee(req),signature=String(data.signature||""),scanHash=hashToken(data.scanToken),now=new Date().toISOString();
      if(!signature.startsWith("data:image/")||signature.length<200||signature.length>1_000_000)throw new Error("Signature invalide");
      db.exec("BEGIN IMMEDIATE");
      try{
        const scan=db.prepare("SELECT token_hash AS tokenHash FROM attendance_scan_sessions WHERE token_hash=? AND expires_at>? AND used_at IS NULL").get(scanHash,now);
        if(!scan)throw Object.assign(new Error("Cette autorisation de pointage a expiré ou a déjà été utilisée."),{status:410});
        const lastEvent=db.prepare("SELECT type,service,work_date AS workDate,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC,id DESC LIMIT 1").get(employee.id);
        assertPunchAllowed(lastEvent,now);
        const mode=lastEvent?.type==="Arrivée"?"Départ":"Arrivée",workDate=mode==="Départ"?lastEvent.workDate:businessWorkDate(now),planned=mode==="Arrivée"?nextPointageService(now):{service:pointageService(lastEvent.timestamp),scheduledStartMinutes:null};
        db.prepare("UPDATE attendance_scan_sessions SET employee_id=?,used_at=? WHERE token_hash=? AND used_at IS NULL").run(employee.id,now,scanHash);
        db.prepare("INSERT INTO attendance(employee_id,type,timestamp,work_date,service,signature) VALUES(?,?,?,?,?,?)").run(employee.id,mode,now,workDate,planned.service,signature);
        db.exec("COMMIT");
        return json(res,200,{success:true,mode,service:planned.service,workDate});
      }catch(error){db.exec("ROLLBACK");throw error}
    }
    if (data.action === "login") {
      const admin=db.prepare("SELECT * FROM admins WHERE username=?").get(String(data.username||""));
      if(!admin){const hyper=db.prepare("SELECT * FROM hyper_admins WHERE username=?").get(String(data.username||""));if(!hyper)throw Object.assign(new Error("Identifiants incorrects"),{status:401});const given=Buffer.from(hashPassword(String(data.password||""),hyper.password_salt),"hex"),expected=Buffer.from(hyper.password_hash,"hex");if(given.length!==expected.length||!timingSafeEqual(given,expected))throw Object.assign(new Error("Identifiants incorrects"),{status:401});const token=randomBytes(32).toString("hex"),expires=new Date(Date.now()+365*24*60*60*1000).toISOString();db.prepare("INSERT INTO hyper_sessions(token,hyper_admin_id,expires_at) VALUES(?,?,?)").run(token,hyper.id,expires);return json(res,200,{success:true,token,expiresAt:expires,username:hyper.username,role:"hyperadmin"});}
      const given=Buffer.from(hashPassword(String(data.password||""),admin.password_salt),"hex"),expected=Buffer.from(admin.password_hash,"hex");
      if(given.length!==expected.length||!timingSafeEqual(given,expected)) throw Object.assign(new Error("Identifiants incorrects"),{status:401});
      const token=randomBytes(32).toString("hex"),expires=new Date(Date.now()+365*24*60*60*1000).toISOString();
      db.prepare("INSERT INTO sessions(token,admin_id,expires_at) VALUES(?,?,?)").run(token,admin.id,expires);
      return json(res,200,{success:true,token,expiresAt:expires,username:admin.username,role:admin.role});
    }
    if (data.action === "logout") { const token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,""); if(token){db.prepare("DELETE FROM sessions WHERE token=?").run(token);db.prepare("DELETE FROM hyper_sessions WHERE token=?").run(token);} return json(res,200,{success:true}); }
    if (data.action === "session") { const current=requireAdmin(req); return json(res,200,{success:true,username:current.username,role:current.role,restaurantId:current.restaurantId,canViewReservations:canViewReservations(current,mainRestaurant.id)}); }
    if(data.action==="unlockManualPointage"){
      requirePointageAdmin(req);
      const sessionToken=adminTokenFromRequest(req),now=Date.now(),attempt=manualPointageAttempts.get(sessionToken);
      if(attempt?.blockedUntil>now)throw Object.assign(new Error("Trop de tentatives. Réessayez dans 15 minutes."),{status:429});
      const supplied=String(data.pin||""),validFormat=/^\d{6}$/.test(supplied),suppliedHash=createHash("sha256").update(supplied).digest(),expectedHash=createHash("sha256").update(manualPointagePin).digest(),valid=validFormat&&timingSafeEqual(suppliedHash,expectedHash);
      if(!valid){const failures=(attempt?.failures||0)+1;manualPointageAttempts.set(sessionToken,failures>=5?{failures:0,blockedUntil:now+15*60*1000}:{failures,blockedUntil:0});throw Object.assign(new Error(failures>=5?"Trop de tentatives. Réessayez dans 15 minutes.":"Code incorrect"),{status:failures>=5?429:401});}
      manualPointageAttempts.delete(sessionToken);
      const manualAccessToken=randomBytes(32).toString("hex"),expiresAt=now+8*60*60*1000;
      for(const[token,grant]of manualPointageGrants)if(grant.expiresAt<=now||grant.sessionToken===sessionToken)manualPointageGrants.delete(token);
      manualPointageGrants.set(manualAccessToken,{sessionToken,expiresAt});
      return json(res,200,{success:true,manualAccessToken,expiresAt:new Date(expiresAt).toISOString()});
    }
    if(data.action==="createAttendanceQr"){
      const current=requireOperationalAdmin(req),token=randomBytes(32).toString("hex"),expiresAt=new Date(Date.now()+20_000).toISOString();
      db.prepare("DELETE FROM attendance_qr_challenges WHERE expires_at<?").run(new Date(Date.now()-5*60*1000).toISOString());
      db.prepare("DELETE FROM employee_sessions WHERE expires_at<?").run(new Date().toISOString());
      db.prepare("INSERT INTO attendance_qr_challenges(token_hash,expires_at,created_by) VALUES(?,?,?)").run(hashToken(token),expiresAt,current.id);
      return json(res,200,{success:true,qrToken:token,expiresAt,refreshAfterMs:10_000});
    }
    if (data.action === "hyperDashboard") {
      requireHyperAdmin(req);
      const restaurants=db.prepare("SELECT r.id,r.name,r.slug,r.address,r.active,r.created_at AS createdAt,COUNT(DISTINCT a.id) AS administrators FROM restaurants r LEFT JOIN admins a ON a.restaurant_id=r.id GROUP BY r.id ORDER BY r.active DESC,r.name").all();
      const stats={restaurants:restaurants.length,activeRestaurants:restaurants.filter(item=>item.active).length,administrators:db.prepare("SELECT COUNT(*) AS value FROM admins").get().value,employees:db.prepare("SELECT COUNT(*) AS value FROM employees WHERE active=1").get().value};
      return json(res,200,{success:true,restaurants,stats});
    }
    if (data.action === "createRestaurant") {
      requireHyperAdmin(req);const name=String(data.name||"").trim(),address=String(data.address||"").trim(),username=String(data.username||"").trim(),password=String(data.password||"");const slug=String(data.slug||name).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
      if(name.length<2||!slug||username.length<3||password.length<8)throw new Error("Nom, identifiant (3 caractères) et mot de passe (8 caractères) obligatoires");
      const salt=randomBytes(16).toString("hex");db.exec("BEGIN");try{const restaurant=db.prepare("INSERT INTO restaurants(name,slug,address) VALUES(?,?,?)").run(name,slug,address);db.prepare("INSERT INTO admins(username,password_hash,password_salt,role,restaurant_id) VALUES(?,?,?,?,?)").run(username,hashPassword(password,salt),salt,"superadmin",restaurant.lastInsertRowid);db.exec("COMMIT");}catch(error){db.exec("ROLLBACK");throw error;}return json(res,200,{success:true});
    }
    if (data.action === "toggleRestaurant") { requireHyperAdmin(req);const id=Number(data.id);db.prepare("UPDATE restaurants SET active=CASE active WHEN 1 THEN 0 ELSE 1 END WHERE id=?").run(id);return json(res,200,{success:true}); }
    if (data.action === "addEmployee") { requireAdmin(req); const first=String(data.first||"").trim(),last=String(data.last||"").trim(),role=String(data.role||"").trim();if(!first||!last||!role)throw new Error("Prénom, nom et poste obligatoires");db.prepare("INSERT INTO employees(first_name,last_name,role,color) VALUES(?,?,?,?) ON CONFLICT(first_name,last_name) DO UPDATE SET role=excluded.role,color=excluded.color,active=1").run(first,last,role,String(data.color||"blue"));const employee=db.prepare("SELECT id FROM employees WHERE lower(first_name)=lower(?) AND lower(last_name)=lower(?)").get(first,last);const username=ensureEmployeeAccount(employee.id); return json(res,200,{success:true,username,employees:employees()}); }
    if (data.action === "deleteEmployee") {
      requireTeamManager(req);
      const id=Number(data.id),employee=Number.isInteger(id)?db.prepare("SELECT id,first_name AS first,last_name AS last FROM employees WHERE id=? AND active=1").get(id):db.prepare("SELECT id,first_name AS first,last_name AS last FROM employees WHERE lower(first_name)=lower(?) AND lower(last_name)=lower(?) AND active=1").get(String(data.first||""),String(data.last||""));
      if(!employee)throw Object.assign(new Error("Employé introuvable ou déjà supprimé"),{status:404});
      db.exec("BEGIN");
      try{db.prepare("UPDATE employees SET active=0 WHERE id=?").run(employee.id);db.prepare("DELETE FROM employee_sessions WHERE employee_id=?").run(employee.id);db.exec("COMMIT")}
      catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true,employee,employees:employees()});
    }
    if (data.action === "pointage") {
      requireManualPointageAccess(req,data);
      const employee=db.prepare("SELECT id FROM employees WHERE active=1 AND lower(first_name||' '||last_name)=lower(?)").get(String(data.name));
      if(!employee) throw Object.assign(new Error("Employé introuvable"),{status:404});
      const now=new Date().toISOString(),mode=String(data.mode);
      if(!["Arrivée","Départ"].includes(mode))throw new Error("Type de pointage invalide");
      db.exec("BEGIN IMMEDIATE");
      try{
        const lastEvent=db.prepare("SELECT type,service,work_date AS workDate,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC,id DESC LIMIT 1").get(employee.id);
        assertPunchAllowed(lastEvent,now);
        if(mode==="Arrivée"&&lastEvent?.type==="Arrivée") throw Object.assign(new Error("Cette personne a déjà pointé son arrivée. Enregistrez d’abord son départ."),{status:409});
        if(mode==="Départ"&&lastEvent?.type!=="Arrivée") throw Object.assign(new Error("Aucune arrivée ouverte pour cette personne."),{status:409});
        const workDate=mode==="Départ"?lastEvent.workDate:businessWorkDate(now),planned=mode==="Arrivée"?nextPointageService(now):{service:pointageService(lastEvent.timestamp),scheduledStartMinutes:null};
        db.prepare("INSERT INTO attendance(employee_id,type,timestamp,work_date,service,signature) VALUES(?,?,?,?,?,?)").run(employee.id,mode,now,workDate,planned.service,String(data.signature||""));
        db.exec("COMMIT");
        return json(res,200,{success:true,workDate,shift:planned.service,scheduledStartMinutes:planned.scheduledStartMinutes});
      }catch(error){db.exec("ROLLBACK");throw error}
    }
    if (data.action === "attendanceStatus") {
      requireManualPointageAccess(req,data);
      const employee=db.prepare("SELECT id FROM employees WHERE active=1 AND lower(first_name||' '||last_name)=lower(?)").get(String(data.name||""));
      if(!employee) throw Object.assign(new Error("Employé introuvable"),{status:404});
      const now=new Date().toISOString(),lastEvent=db.prepare("SELECT type,service,work_date AS workDate,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC,id DESC LIMIT 1").get(employee.id)||null,availability=punchAvailability(lastEvent,now),workDate=businessWorkDate(now),planned=lastEvent?.type==="Arrivée"?{service:pointageService(lastEvent.timestamp),scheduledStartMinutes:null}:nextPointageService(now);
      return json(res,200,{success:true,hasOpenArrival:lastEvent?.type==="Arrivée",nextShift:planned.service,scheduledStartMinutes:planned.scheduledStartMinutes,lastEvent,punchBlockedReason:availability.blockedReason});
    }
    if (data.action === "tipOverview") {
      requireOperationalAdmin(req);
      return json(res,200,{success:true,...tipOverview(String(data.workDate||new Date().toISOString().slice(0,10)))});
    }
    if (data.action === "saveTips") {
      const current=requireOperationalAdmin(req),workDate=String(data.workDate||""),morningCents=Math.max(0,Math.round(Number(data.morningAmount||0)*100)),eveningCents=Math.max(0,Math.round(Number(data.eveningAmount||0)*100));
      if(!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||!Number.isFinite(morningCents)||!Number.isFinite(eveningCents))throw new Error("Date ou montant de pourboire invalide");
      const planned=db.prepare("SELECT DISTINCT e.id,e.first_name||' '||e.last_name AS name,e.role,s.service FROM schedule_blocks s JOIN employees e ON e.id=s.employee_id WHERE s.work_date=? AND e.active=1 ORDER BY s.service,e.first_name,e.last_name").all(workDate);
      const recipients={matin:new Map(),soir:new Map()};
      for(const person of planned){const service=person.service==="soir"?"soir":"matin",isKitchen=String(person.role).toLowerCase().includes("cuisine"),key=isKitchen?"cuisine":`employee:${person.id}`;recipients[service].set(key,isKitchen?"Cuisine":person.name);}
      const previous=db.prepare("SELECT service,recipient_key AS recipientKey,claimed,claimed_at AS claimedAt FROM tip_allocations WHERE work_date=?").all(workDate),status=new Map(previous.map(row=>[`${row.service}:${row.recipientKey}`,row]));
      db.exec("BEGIN");
      try{
        db.prepare("INSERT INTO tip_days(work_date,morning_cents,evening_cents,created_by,updated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(work_date) DO UPDATE SET morning_cents=excluded.morning_cents,evening_cents=excluded.evening_cents,created_by=excluded.created_by,updated_at=CURRENT_TIMESTAMP").run(workDate,morningCents,eveningCents,current.id);
        db.prepare("DELETE FROM tip_allocations WHERE work_date=?").run(workDate);
        const insert=db.prepare("INSERT INTO tip_allocations(work_date,service,recipient_key,recipient_name,amount_cents,claimed,claimed_at) VALUES(?,?,?,?,?,?,?)");
        for(const service of ["matin","soir"]){const members=[...recipients[service].entries()],total=service==="matin"?morningCents:eveningCents;if(!members.length)continue;const base=Math.floor(total/members.length),remainder=total%members.length;members.forEach(([key,name],index)=>{const old=status.get(`${service}:${key}`);insert.run(workDate,service,key,name,base+(index<remainder?1:0),old?.claimed||0,old?.claimedAt||null);});}
        db.exec("COMMIT");
      }catch(error){db.exec("ROLLBACK");throw error;}
      return json(res,200,{success:true,...tipOverview(workDate)});
    }
    if (data.action === "toggleTipClaimed") {
      requireOperationalAdmin(req);const id=Number(data.id),allocation=db.prepare("SELECT work_date AS workDate,claimed FROM tip_allocations WHERE id=?").get(id);if(!allocation)throw Object.assign(new Error("Part de pourboire introuvable"),{status:404});
      db.prepare("UPDATE tip_allocations SET claimed=?,claimed_at=? WHERE id=?").run(allocation.claimed?0:1,allocation.claimed?null:new Date().toISOString(),id);
      return json(res,200,{success:true,...tipOverview(allocation.workDate)});
    }
    if (data.action === "details") {
      const current=requireOperationalAdmin(req),workDate=String(data.workDate||String(data.date).slice(0,10));
      const entries=Array.isArray(data.entries)?data.entries:[];
      db.exec("BEGIN");
      try {
        db.prepare("INSERT INTO daily_details(work_date,cashier_morning,cashier_evening,fdc_morning,fdc_evening,fdc_final,cb_amount,cash_amount,total_amount,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)").run(workDate,String(data.cashierMorning||""),String(data.cashierEvening||""),String(data.fdcMorning||""),String(data.fdcEvening||""),String(data.fdcFinal||""),String(data.cbAmount||""),String(data.cashAmount||""),String(data.totalAmount||""),current.id);
        db.prepare("DELETE FROM financial_entries WHERE entry_date=? AND source_detail=1").run(workDate);
        const insert=db.prepare("INSERT INTO financial_entries(entry_date,kind,label,amount_cents,note,source_detail,created_by,detail_service,receipt_id) VALUES(?,?,?,?,?,1,?,?,?)");
        for(const entry of entries){const label=String(entry.label||"").trim(),amount=Number(entry.amount),kind=["depense","offert","erreur"].includes(entry.kind)?entry.kind:"depense";if(label&&Number.isFinite(amount)&&amount>=0)insert.run(workDate,kind,label,Math.round(amount*100),String(entry.note||"").trim(),current.id,['matin','soir'].includes(entry.service)?entry.service:'',kind==="depense"?checkReceiptId(db,entry.receiptId,workDate):'');}
        db.exec("COMMIT");
      } catch(error){db.exec("ROLLBACK");throw error;}
      return json(res,200,{success:true});
    }
    if (data.action === "dailyDetails") {
      requireNonResponsableAdmin(req);const workDate=String(data.workDate||"");
      const detail=db.prepare("SELECT id,work_date AS workDate,cashier_morning AS cashierMorning,cashier_evening AS cashierEvening,fdc_morning AS fdcMorning,fdc_evening AS fdcEvening,fdc_final AS fdcFinal,cb_amount AS cbAmount,cash_amount AS cashAmount,total_amount AS totalAmount,created_at AS createdAt FROM daily_details WHERE work_date=? ORDER BY id DESC LIMIT 1").get(workDate)||null;
      const entries=db.prepare("SELECT id,kind,label,amount_cents/100.0 AS amount,note,detail_service AS service,receipt_id AS receiptId FROM financial_entries WHERE entry_date=? AND source_detail=1 ORDER BY kind,id").all(workDate);
      return json(res,200,{success:true,detail,entries});
    }
    if (data.action === "orderSplits") {
      requireOperationalAdmin(req);const workDate=String(data.workDate||"");
      const orders=db.prepare("SELECT id,work_date AS workDate,table_label AS tableLabel,total_cents/100.0 AS total,payload,created_at AS createdAt,updated_at AS updatedAt FROM order_splits WHERE work_date=? ORDER BY updated_at DESC,id DESC").all(workDate).map(row=>({...row,people:JSON.parse(row.payload||"[]")}));
      return json(res,200,{success:true,orders});
    }
    if (data.action === "saveOrderSplit") {
      const current=requireOperationalAdmin(req),id=Number(data.id||0),workDate=String(data.workDate||""),tableLabel=String(data.tableLabel||"").trim(),total=Number(data.total),people=Array.isArray(data.people)?data.people:[];
      if(!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||!Number.isFinite(total)||total<0)throw new Error("Date ou total de commande invalide");
      const cleaned=people.map(person=>({id:String(person.id||randomBytes(6).toString("hex")),name:String(person.name||"").trim()||"Client",paymentMethod:person.paymentMethod==="CB"?"CB":"ESP",paid:Boolean(person.paid),items:(Array.isArray(person.items)?person.items:[]).map(item=>({name:String(item.name||"").trim(),price:Math.max(0,Number(item.price)||0),quantity:Math.max(1,Math.floor(Number(item.quantity)||1))})).filter(item=>item.name)}));
      const payload=JSON.stringify(cleaned),totalCents=Math.round(total*100);
      if(id){const result=db.prepare("UPDATE order_splits SET work_date=?,table_label=?,total_cents=?,payload=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(workDate,tableLabel,totalCents,payload,id);if(!result.changes)throw Object.assign(new Error("Séparation introuvable"),{status:404});return json(res,200,{success:true,id});}
      const result=db.prepare("INSERT INTO order_splits(work_date,table_label,total_cents,payload,created_by) VALUES(?,?,?,?,?)").run(workDate,tableLabel,totalCents,payload,current.id);return json(res,200,{success:true,id:Number(result.lastInsertRowid)});
    }
    if (data.action === "deleteOrderSplit") {
      requireOperationalAdmin(req);db.prepare("DELETE FROM order_splits WHERE id=?").run(Number(data.id));return json(res,200,{success:true});
    }
    if (data.action === "report") { requirePointageAdmin(req); const rows=db.prepare("SELECT a.id,e.first_name||' '||e.last_name AS name,a.type,a.timestamp,a.work_date AS workDate,a.service,NULL AS scheduledStartMinutes,NULL AS scheduledMorningStartMinutes,NULL AS scheduledEveningStartMinutes FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=? ORDER BY e.first_name,a.timestamp").all(String(data.workDate)); return json(res,200,{success:true,records:rows}); }
    if (data.action === "exportAttendance") { requireNonResponsableAdmin(req); const rows=db.prepare("SELECT e.first_name||' '||e.last_name AS name,a.type,a.timestamp,a.work_date AS workDate,a.service,NULL AS scheduledStartMinutes,NULL AS scheduledMorningStartMinutes,NULL AS scheduledEveningStartMinutes FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=? ORDER BY e.first_name,a.timestamp").all(String(data.workDate)); return json(res,200,{success:true,records:rows}); }
    if(data.action==='monthlyHours'||data.action==='monthlyGrid'){
      requireSuperAdmin(req);
      const snapshot=monthlySnapshot(db,String(data.month||''),parisDate(new Date()));
      return json(res,200,{success:true,...(data.action==='monthlyGrid'?snapshot:snapshot.report)});
    }
    if(data.action==='setEmployeeArchived'){
      requireSuperAdmin(req);
      if(typeof data.archived!=='boolean')throw Object.assign(new Error('Statut invalide'),{status:400});
      const employee=setEmployeeArchived(db,Number(data.id),data.archived);
      if(!data.archived)ensureEmployeeAccount(employee.id);
      return json(res,200,{success:true,employee,employees:employees()});
    }
    if (data.action === "weeklyHours") {
      requireSuperAdmin(req);
      const weekStart=String(data.weekStart||"");
      if(!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new Error("Semaine invalide");
      const start=new Date(`${weekStart}T12:00:00Z`);
      if(Number.isNaN(start.getTime()))throw new Error("Semaine invalide");
      const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);const weekEnd=end.toISOString().slice(0,10);
      const staff=db.prepare("SELECT id,first_name AS first,last_name AS last,role,color FROM employees WHERE active=1 ORDER BY first_name,last_name").all();
      const events=db.prepare("SELECT a.id,a.employee_id AS employeeId,a.type,a.timestamp,a.work_date AS workDate,a.service FROM attendance a WHERE a.work_date BETWEEN ? AND ? ORDER BY a.employee_id,a.work_date,a.timestamp,a.id").all(weekStart,weekEnd);
      const employees=staff.map(employee=>{
        const own=events.filter(event=>event.employeeId===employee.id),report=buildEmployeeRangeReport(own,weekStart,weekEnd,employee);
        return {...employee,morningMinutes:report.morningMinutes,eveningMinutes:report.eveningMinutes,totalMinutes:report.totalMinutes,shifts:report.completedShifts,days:report.completedDays};
      });
      const morningMinutes=employees.reduce((sum,employee)=>sum+employee.morningMinutes,0),eveningMinutes=employees.reduce((sum,employee)=>sum+employee.eveningMinutes,0);
      return json(res,200,{success:true,weekStart,weekEnd,employees,morningMinutes,eveningMinutes,totalMinutes:morningMinutes+eveningMinutes});
    }
    if (data.action === "addManualAttendance") {
      const current=requireManualPointageAccess(req,data),employeeId=Number(data.employeeId);
      if(!Number.isInteger(employeeId)||employeeId<=0)throw new Error("Sélectionnez un employé");
      const employee=db.prepare("SELECT id,first_name AS first,last_name AS last FROM employees WHERE id=? AND active=1").get(employeeId);
      if(!employee)throw Object.assign(new Error("Employé introuvable ou inactif"),{status:404});
      const manual=buildManualAttendance({workDate:String(data.workDate||""),arrival:String(data.arrival||""),departure:String(data.departure||"")});
      const [previousDate,nextDate]=adjacentWorkDates(manual.workDate);
      db.exec("BEGIN IMMEDIATE");
      try{
        const existing=db.prepare("SELECT id,type,timestamp,work_date AS workDate FROM attendance WHERE employee_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,timestamp,id").all(employeeId,previousDate,nextDate);
        assertManualAttendanceAvailable(existing,manual);
        const insert=db.prepare("INSERT INTO attendance(employee_id,type,timestamp,work_date,service,signature) VALUES(?,?,?,?,?,?)");
        const note=`Saisie manuelle par ${current.username}`;
        const arrivalResult=insert.run(employeeId,"Arrivée",manual.arrivalTimestamp,manual.workDate,manual.service,note);
        const departureResult=insert.run(employeeId,"Départ",manual.departureTimestamp,manual.workDate,manual.service,note);
        db.exec("COMMIT");
        return json(res,200,{success:true,employee,workDate:manual.workDate,service:manual.service,arrivalId:Number(arrivalResult.lastInsertRowid),departureId:Number(departureResult.lastInsertRowid)});
      }catch(error){db.exec("ROLLBACK");throw error}
    }
    if (data.action === "updateAttendance") {
      requireManualPointageAccess(req,data);
      const id=Number(data.id);
      if(!Number.isInteger(id)) throw new Error("Heure de pointage invalide");
      const record=db.prepare("SELECT id,employee_id AS employeeId,work_date AS workDate,type,timestamp,service FROM attendance WHERE id=?").get(id);
      if(!record) throw Object.assign(new Error("Pointage introuvable"),{status:404});
      const arrival=record.type==="Départ"?db.prepare("SELECT timestamp,type FROM attendance WHERE employee_id=? AND work_date=? AND (timestamp<? OR (timestamp=? AND id<?)) ORDER BY timestamp DESC,id DESC LIMIT 1").get(record.employeeId,record.workDate,record.timestamp,record.timestamp,id):null;
      const parsed=new Date(correctedAttendanceTimestamp({workDate:record.workDate,type:record.type,time:data.time||attendanceClock(data.timestamp),arrivalTimestamp:arrival?.type==="Arrivée"?arrival.timestamp:undefined}));
      if(record.type==="Arrivée"){
        const departure=db.prepare("SELECT id,timestamp FROM attendance WHERE employee_id=? AND work_date=? AND service=? AND type='Départ' AND (timestamp>? OR (timestamp=? AND id>?)) ORDER BY timestamp,id LIMIT 1").get(record.employeeId,record.workDate,record.service,record.timestamp,record.timestamp,record.id),service=pointageService(parsed.toISOString());
        if(departure&&(new Date(departure.timestamp).getTime()-parsed.getTime()<300000||new Date(departure.timestamp).getTime()-parsed.getTime()>20*3600000))throw new Error("La durée doit être comprise entre 5 minutes et 20 heures");
        db.exec("BEGIN");try{db.prepare("UPDATE attendance SET timestamp=?,service=? WHERE id=?").run(parsed.toISOString(),service,id);if(departure)db.prepare("UPDATE attendance SET service=? WHERE id=?").run(service,departure.id);db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      }else db.prepare("UPDATE attendance SET timestamp=? WHERE id=?").run(parsed.toISOString(),id);
      return json(res,200,{success:true});
    }
    if (data.action === "addManualDeparture") {
      const current=requireManualPointageAccess(req,data),arrivalId=Number(data.arrivalId);
      if(!Number.isInteger(arrivalId)) throw new Error("Heure de départ invalide");
      const arrival=db.prepare("SELECT employee_id AS employeeId,work_date AS workDate,service,timestamp FROM attendance WHERE id=? AND type='Arrivée'").get(arrivalId);
      if(!arrival) throw Object.assign(new Error("Arrivée introuvable"),{status:404});
      const parsed=new Date(correctedAttendanceTimestamp({workDate:arrival.workDate,type:"Départ",time:data.time||attendanceClock(data.timestamp),arrivalTimestamp:arrival.timestamp}));
      if(parsed.getTime()<=new Date(arrival.timestamp).getTime()) throw new Error("Le départ doit être postérieur à l’arrivée");
      const existing=db.prepare("SELECT id FROM attendance WHERE employee_id=? AND work_date=? AND service=? AND type='Départ' AND timestamp>=? ORDER BY timestamp LIMIT 1").get(arrival.employeeId,arrival.workDate,arrival.service,arrival.timestamp);
      if(existing) throw Object.assign(new Error("Un départ existe déjà pour ce service"),{status:409});
      const result=db.prepare("INSERT INTO attendance(employee_id,type,timestamp,work_date,service,signature) VALUES(?,'Départ',?,?,?,?)").run(arrival.employeeId,parsed.toISOString(),arrival.workDate,arrival.service,`Saisie manuelle par ${current.username}`);
      return json(res,200,{success:true,id:Number(result.lastInsertRowid)});
    }
    if (data.action === "deleteAttendancePair") {
      requireManualPointageAccess(req,data);
      const ids=Array.isArray(data.ids)?data.ids.map(Number).filter(Number.isInteger):[];
      if(!ids.length||ids.length>2) throw new Error("Horaire invalide");
      const remove=db.prepare("DELETE FROM attendance WHERE id=?");
      db.exec("BEGIN");
      try { for(const id of ids)remove.run(id);db.exec("COMMIT"); }
      catch(error){db.exec("ROLLBACK");throw error;}
      return json(res,200,{success:true});
    }
    if (data.action === "responsableDashboard") {
      requirePlanningAdmin(req);
      const allEmployees=db.prepare("SELECT e.id,e.first_name AS first,e.last_name AS last,e.role,e.color,e.active,e.created_at AS createdAt,a.username AS employeeUsername FROM employees e LEFT JOIN employee_accounts a ON a.employee_id=e.id ORDER BY e.active DESC,e.first_name,e.last_name").all();
      return json(res,200,{success:true,employees:allEmployees});
    }
    if (data.action === "superDashboard") {
      const brunchAccess = canEditBrunch(requireSuperAdmin(req));
      const today=String(data.workDate||parisDate(new Date()));
      const stats={
        activeEmployees:db.prepare("SELECT COUNT(*) AS value FROM employees WHERE active=1").get().value,
        inactiveEmployees:db.prepare("SELECT COUNT(*) AS value FROM employees WHERE active=0").get().value,
        todayEvents:db.prepare("SELECT COUNT(*) AS value FROM attendance WHERE work_date=?").get(today).value,
        activeSessions:db.prepare("SELECT COUNT(*) AS value FROM sessions WHERE expires_at>?").get(new Date().toISOString()).value,
        administrators:db.prepare("SELECT COUNT(*) AS value FROM admins").get().value,
        customerFeedbackToday:db.prepare("SELECT COUNT(*) AS value FROM customer_feedback WHERE feedback_date=?").get(today).value
      };
      const recent=db.prepare("SELECT e.first_name||' '||e.last_name AS name,a.type,a.timestamp,a.work_date AS workDate FROM attendance a JOIN employees e ON e.id=a.employee_id ORDER BY a.timestamp DESC LIMIT 12").all();
      const admins=db.prepare("SELECT id,username,role,created_at AS createdAt FROM admins ORDER BY role DESC,username").all();
      const allEmployees=db.prepare("SELECT e.id,e.first_name AS first,e.last_name AS last,e.role,e.color,e.active,e.created_at AS createdAt,a.username AS employeeUsername FROM employees e LEFT JOIN employee_accounts a ON a.employee_id=e.id ORDER BY e.active DESC,e.first_name,e.last_name").all();
      const leaveRequests=db.prepare("SELECT l.id,l.start_date AS startDate,l.end_date AS endDate,l.reason,l.status,l.reviewed_at AS reviewedAt,l.created_at AS createdAt,e.id AS employeeId,e.first_name AS first,e.last_name AS last,e.role,a.username AS reviewedBy FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN admins a ON a.id=l.reviewed_by ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END,l.start_date,l.created_at DESC LIMIT 100").all();
      const month=today.slice(0,7);
      const financialTotals=db.prepare("SELECT kind,COALESCE(SUM(amount_cents),0) AS cents FROM financial_entries WHERE substr(entry_date,1,7)=? GROUP BY kind").all(month);
      const expenseCents=financialTotals.find(row=>row.kind==="depense")?.cents||0,offeredCents=financialTotals.find(row=>row.kind==="offert")?.cents||0,errorCents=financialTotals.find(row=>row.kind==="erreur")?.cents||0;
      const financialDays=[];
      for(let offset=6;offset>=0;offset--){const date=new Date(`${today}T12:00:00`);date.setDate(date.getDate()-offset);const key=date.toISOString().slice(0,10);const totals=db.prepare("SELECT kind,COALESCE(SUM(amount_cents),0) AS cents FROM financial_entries WHERE entry_date=? GROUP BY kind").all(key);financialDays.push({date:key,depense:(totals.find(row=>row.kind==="depense")?.cents||0)/100,offert:(totals.find(row=>row.kind==="offert")?.cents||0)/100});}
      const financialRecent=db.prepare("SELECT f.id,f.entry_date AS date,f.kind,f.label,f.amount_cents/100.0 AS amount,f.note,f.receipt_id AS receiptId,COALESCE(a.username,'Compte supprimé') AS createdBy FROM financial_entries f LEFT JOIN admins a ON a.id=f.created_by ORDER BY f.entry_date DESC,f.id DESC").all();
      return json(res,200,{success:true,canEditBrunch:brunchAccess,canManageReservations:canManageReservations(requireSuperAdmin(req),mainRestaurant.id),stats,recent,admins,employees:allEmployees,leaveRequests,financial:{month,expenseTotal:expenseCents/100,offeredTotal:offeredCents/100,errorTotal:errorCents/100,days:financialDays,recent:financialRecent}});
    }
    if(data.action==="reviewLeaveRequest"){
      const current=requireSuperAdmin(req),id=Number(data.id),status=String(data.status||"");
      if(!Number.isInteger(id)||!["approved","rejected"].includes(status))throw new Error("Décision de congé invalide");
      const reviewedBy=current.role==="hyperadmin"?null:current.id,result=db.prepare("UPDATE leave_requests SET status=?,reviewed_by=?,reviewed_at=? WHERE id=? AND status='pending'").run(status,reviewedBy,new Date().toISOString(),id);
      if(!result.changes)throw Object.assign(new Error("Cette demande a déjà été traitée ou n’existe plus"),{status:409});
      return json(res,200,{success:true});
    }
    if (data.action === "createAdmin") {
      requireSuperAdmin(req);
      const username=String(data.username||"").trim(),password=String(data.password||"");
      if(username.length<3||password.length<8) throw new Error("3 caractères minimum pour le nom et 8 pour le mot de passe");
      const salt=randomBytes(16).toString("hex");
      db.prepare("INSERT INTO admins(username,password_hash,password_salt,role) VALUES(?,?,?,?)").run(username,hashPassword(password,salt),salt,data.role==="superadmin"?"superadmin":"admin");
      return json(res,200,{success:true});
    }
    if (data.action === "updateEmployeeIdentity") {
      requireTeamManager(req);
      const id=Number(data.id),first=String(data.first||"").trim(),last=String(data.last||"").trim(),currentEmployee=Number.isInteger(id)?db.prepare("SELECT role FROM employees WHERE id=?").get(id):null,role=String(data.role||currentEmployee?.role||"").trim();
      if(!Number.isInteger(id)||!first||!last||!role)throw new Error("Prénom, nom et poste obligatoires");
      const existing=db.prepare("SELECT id FROM employees WHERE lower(first_name)=lower(?) AND lower(last_name)=lower(?) AND id<>?").get(first,last,id);
      if(existing)throw Object.assign(new Error("Un employé porte déjà ce prénom et ce nom"),{status:409});
      const result=db.prepare("UPDATE employees SET first_name=?,last_name=?,role=? WHERE id=?").run(first,last,role,id);
      if(!result.changes)throw Object.assign(new Error("Employé introuvable"),{status:404});
      ensureEmployeeAccount(id);const updated=db.prepare("SELECT id,first_name,last_name FROM employees WHERE id=?").get(id),username=employeeUsername(updated);db.prepare("UPDATE employee_accounts SET username=? WHERE employee_id=?").run(username,id);
      return json(res,200,{success:true,username});
    }
    if (data.action === "deleteAdmin") {
      const current=requireSuperAdmin(req),target=Number(data.id);
      if(current.id===target) throw new Error("Vous ne pouvez pas supprimer votre propre compte");
      db.prepare("DELETE FROM admins WHERE id=?").run(target);
      return json(res,200,{success:true});
    }
    if (data.action === "addFinancialEntry") {
      const current=requireSuperAdmin(req),kind=["depense","offert","erreur"].includes(data.kind)?data.kind:"depense",label=String(data.label||"").trim(),amount=Number(data.amount),date=String(data.date||new Date().toISOString().slice(0,10));
      if(!label||!Number.isFinite(amount)||amount<=0) throw new Error("Libellé et montant positif obligatoires");
      db.prepare("INSERT INTO financial_entries(entry_date,kind,label,amount_cents,note,created_by) VALUES(?,?,?,?,?,?)").run(date,kind,label,Math.round(amount*100),String(data.note||"").trim(),current.id);
      return json(res,200,{success:true});
    }
    if (data.action === "deleteFinancialEntry") {
      requireSuperAdmin(req);
      db.prepare("DELETE FROM financial_entries WHERE id=?").run(Number(data.id));
      return json(res,200,{success:true});
    }
    if (data.action === "updateFinancialEntry") {
      requireSuperAdmin(req);
      const id=Number(data.id),kind=String(data.kind||""),label=String(data.label||"").trim(),amount=Number(data.amount),note=String(data.note||"").trim();
      if(!Number.isInteger(id)||id<=0||!["depense","offert","erreur"].includes(kind)||!label||label.length>300||!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(Math.round(amount*100))||note.length>2100)throw Object.assign(new Error("Écriture financière invalide"),{status:400});
      const result=db.prepare("UPDATE financial_entries SET kind=?,label=?,amount_cents=?,note=? WHERE id=?").run(kind,label,Math.round(amount*100),note,id);
      if(!result.changes)throw Object.assign(new Error("Écriture introuvable"),{status:404});
      return json(res,200,{success:true});
    }
    if (data.action === "getSchedule") {
      requirePlanningAdmin(req);
      const start=String(data.weekStart||""),endDate=new Date(`${start}T12:00:00`);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||Number.isNaN(endDate.getTime())) throw new Error("Semaine invalide");
      endDate.setDate(endDate.getDate()+6);const end=endDate.toISOString().slice(0,10);
      const blocks=db.prepare("SELECT employee_id AS employeeId,work_date AS workDate,start_minutes AS startMinutes,service FROM schedule_blocks WHERE work_date BETWEEN ? AND ? ORDER BY work_date,employee_id,start_minutes").all(start,end);
      blocks.push(...db.prepare("SELECT employee_id AS employeeId,work_date AS workDate,1560 AS startMinutes,service,1 AS closing FROM schedule_closings WHERE work_date BETWEEN ? AND ? ORDER BY work_date,employee_id").all(start,end));
      return json(res,200,{success:true,blocks});
    }
    if (data.action === "ensureSalleWeek") {
      const current=requirePlanningAdmin(req),start=String(data.weekStart||""),startDate=new Date(`${start}T12:00:00Z`);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||Number.isNaN(startDate.getTime()))throw new Error("Semaine invalide");
      const endDate=new Date(startDate);endDate.setUTCDate(endDate.getUTCDate()+6);const end=endDate.toISOString().slice(0,10),previousStartDate=new Date(startDate);previousStartDate.setUTCDate(previousStartDate.getUTCDate()-7);const previousStart=previousStartDate.toISOString().slice(0,10),previousEndDate=new Date(previousStartDate);previousEndDate.setUTCDate(previousEndDate.getUTCDate()+6);const previousEnd=previousEndDate.toISOString().slice(0,10);
      const existing=db.prepare("SELECT COUNT(*) AS value FROM schedule_blocks s JOIN employees e ON e.id=s.employee_id WHERE s.work_date BETWEEN ? AND ? AND lower(e.role) NOT LIKE '%cuisine%'").get(start,end).value;
      if(existing)return json(res,200,{success:true,copied:false});
      db.exec("BEGIN");try{db.prepare("INSERT OR IGNORE INTO schedule_blocks(employee_id,work_date,start_minutes,service,created_by) SELECT s.employee_id,date(s.work_date,'+7 day'),s.start_minutes,s.service,? FROM schedule_blocks s JOIN employees e ON e.id=s.employee_id WHERE s.work_date BETWEEN ? AND ? AND e.active=1 AND lower(e.role) NOT LIKE '%cuisine%'").run(current.id,previousStart,previousEnd);db.prepare("INSERT OR IGNORE INTO schedule_closings(employee_id,work_date,service,created_by) SELECT s.employee_id,date(s.work_date,'+7 day'),s.service,? FROM schedule_closings s JOIN employees e ON e.id=s.employee_id WHERE s.work_date BETWEEN ? AND ? AND e.active=1 AND lower(e.role) NOT LIKE '%cuisine%'").run(current.id,previousStart,previousEnd);db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true,copied:true});
    }
    if (data.action === "toggleScheduleBlock") {
      const current=requirePlanningAdmin(req),employeeId=Number(data.employeeId),workDate=String(data.workDate||""),startMinutes=Number(data.startMinutes);
      if(!Number.isInteger(employeeId)||!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||!Number.isInteger(startMinutes)||startMinutes<420||startMinutes>1560||startMinutes%30) throw new Error("Créneau invalide");
      if(startMinutes===1560){const service=String(data.service||"soir"),existing=db.prepare("SELECT id FROM schedule_closings WHERE employee_id=? AND work_date=? AND service=?").get(employeeId,workDate,service);if(existing)db.prepare("DELETE FROM schedule_closings WHERE id=?").run(existing.id);else db.prepare("INSERT INTO schedule_closings(employee_id,work_date,service,created_by) VALUES(?,?,?,?)").run(employeeId,workDate,service,current.id);return json(res,200,{success:true,selected:!existing});}
      const existing=db.prepare("SELECT id FROM schedule_blocks WHERE employee_id=? AND work_date=? AND start_minutes=?").get(employeeId,workDate,startMinutes);
      if(existing) db.prepare("DELETE FROM schedule_blocks WHERE id=?").run(existing.id);
      else db.prepare("INSERT INTO schedule_blocks(employee_id,work_date,start_minutes,service,created_by) VALUES(?,?,?,?,?)").run(employeeId,workDate,startMinutes,startMinutes>=1020?"soir":"matin",current.id);
      return json(res,200,{success:true,selected:!existing});
    }
    if (data.action === "setScheduleRange") {
      const current=requirePlanningAdmin(req),employeeId=Number(data.employeeId),workDate=String(data.workDate||""),startMinutes=Number(data.startMinutes),endMinutes=Number(data.endMinutes),service=String(data.service||"matin"),closing=Boolean(data.closing);
      if(!Number.isInteger(employeeId)||!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||!Number.isInteger(startMinutes)||!Number.isInteger(endMinutes)||startMinutes<420||startMinutes>=1560||endMinutes<=startMinutes||endMinutes>1560||startMinutes%30||endMinutes%30) throw new Error("La plage doit utiliser des créneaux de 30 minutes entre 07:00 et 02:00");
      if(!["matin","soir"].includes(service))throw new Error("Service de planning invalide");
      if(!db.prepare("SELECT id FROM employees WHERE id=? AND active=1").get(employeeId)) throw Object.assign(new Error("Employé introuvable"),{status:404});
      db.exec("BEGIN");
      try {
        db.prepare("DELETE FROM schedule_blocks WHERE employee_id=? AND work_date=? AND service=?").run(employeeId,workDate,service);
        db.prepare("DELETE FROM schedule_closings WHERE employee_id=? AND work_date=? AND service=?").run(employeeId,workDate,service);
        const insert=db.prepare("INSERT INTO schedule_blocks(employee_id,work_date,start_minutes,service,created_by) VALUES(?,?,?,?,?) ON CONFLICT(employee_id,work_date,start_minutes) DO UPDATE SET service=excluded.service,created_by=excluded.created_by");
        for(let minutes=startMinutes;minutes<endMinutes;minutes+=30) insert.run(employeeId,workDate,minutes,service,current.id);
        if(closing)db.prepare("INSERT INTO schedule_closings(employee_id,work_date,service,created_by) VALUES(?,?,?,?)").run(employeeId,workDate,service,current.id);
        db.exec("COMMIT");
      } catch(error) { db.exec("ROLLBACK"); throw error; }
      return json(res,200,{success:true});
    }
    if (data.action === "setScheduleBlockRange") {
      const current=requirePlanningAdmin(req),employeeId=Number(data.employeeId),workDate=String(data.workDate||""),first=Number(data.startMinutes),last=Number(data.endMinutes),startMinutes=Math.min(first,last),endMinutes=Math.max(first,last),requestedService=String(data.service||""),service=["matin","soir"].includes(requestedService)?requestedService:null;
      if(!Number.isInteger(employeeId)||!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||startMinutes<420||endMinutes>1560||startMinutes%30||endMinutes%30)throw new Error("Plage de planning invalide");
      if(endMinutes===1560&&service&&service!=="soir")throw new Error("La fermeture peut uniquement être utilisée pour le service du soir");
      const includesClosing=endMinutes===1560,blockEnd=includesClosing?1530:endMinutes,values=[];for(let minutes=startMinutes;minutes<=blockEnd;minutes+=30)values.push(minutes);
      const existing=new Set(db.prepare("SELECT start_minutes AS startMinutes FROM schedule_blocks WHERE employee_id=? AND work_date=? AND start_minutes BETWEEN ? AND ?").all(employeeId,workDate,startMinutes,blockEnd).map(row=>row.startMinutes)),closingExists=includesClosing&&Boolean(db.prepare("SELECT id FROM schedule_closings WHERE employee_id=? AND work_date=? AND service='soir'").get(employeeId,workDate)),remove=values.every(minutes=>existing.has(minutes))&&(!includesClosing||closingExists);
      db.exec("BEGIN");try{if(remove){if(values.length)db.prepare("DELETE FROM schedule_blocks WHERE employee_id=? AND work_date=? AND start_minutes BETWEEN ? AND ?").run(employeeId,workDate,startMinutes,blockEnd);if(includesClosing)db.prepare("DELETE FROM schedule_closings WHERE employee_id=? AND work_date=? AND service='soir'").run(employeeId,workDate)}else{const insert=db.prepare("INSERT INTO schedule_blocks(employee_id,work_date,start_minutes,service,created_by) VALUES(?,?,?,?,?) ON CONFLICT(employee_id,work_date,start_minutes) DO UPDATE SET service=excluded.service,created_by=excluded.created_by");for(const minutes of values)insert.run(employeeId,workDate,minutes,service||(minutes>=1020?"soir":"matin"),current.id);if(includesClosing)db.prepare("INSERT INTO schedule_closings(employee_id,work_date,service,created_by) VALUES(?,?,?,?) ON CONFLICT(employee_id,work_date,service) DO UPDATE SET created_by=excluded.created_by").run(employeeId,workDate,"soir",current.id)}db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true,removed:remove});
    }
    if (data.action === "setWeeklySchedule") {
      const current=requirePlanningAdmin(req),employeeId=Number(data.employeeId),weekStart=String(data.weekStart||""),entries=Array.isArray(data.entries)?data.entries:[];
      if(!Number.isInteger(employeeId)||!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)||!db.prepare("SELECT id FROM employees WHERE id=? AND active=1").get(employeeId))throw new Error("Employé ou semaine invalide");
      const startDate=new Date(`${weekStart}T12:00:00Z`),dates=Array.from({length:7},(_,index)=>{const date=new Date(startDate);date.setUTCDate(date.getUTCDate()+index);return date.toISOString().slice(0,10)}),allowedDates=new Set(dates);
      const cleaned=entries.map(entry=>({workDate:String(entry.workDate||""),service:String(entry.service||""),startMinutes:Number(entry.startMinutes),endMinutes:Number(entry.endMinutes),closing:Boolean(entry.closing)})).filter(entry=>allowedDates.has(entry.workDate)&&["matin","soir"].includes(entry.service));
      for(const entry of cleaned)if(!Number.isInteger(entry.startMinutes)||!Number.isInteger(entry.endMinutes)||entry.startMinutes<420||entry.startMinutes>=1560||entry.endMinutes<=entry.startMinutes||entry.endMinutes>1560||entry.startMinutes%30||entry.endMinutes%30||entry.closing&&entry.service!=="soir")throw new Error("Un horaire hebdomadaire est invalide");
      db.exec("BEGIN");try{const removeBlocks=db.prepare("DELETE FROM schedule_blocks WHERE employee_id=? AND work_date=?"),removeClosings=db.prepare("DELETE FROM schedule_closings WHERE employee_id=? AND work_date=?"),insert=db.prepare("INSERT INTO schedule_blocks(employee_id,work_date,start_minutes,service,created_by) VALUES(?,?,?,?,?) ON CONFLICT(employee_id,work_date,start_minutes) DO UPDATE SET service=excluded.service,created_by=excluded.created_by"),insertClosing=db.prepare("INSERT INTO schedule_closings(employee_id,work_date,service,created_by) VALUES(?,?,?,?)");for(const date of dates){removeBlocks.run(employeeId,date);removeClosings.run(employeeId,date)}for(const entry of cleaned){for(let minutes=entry.startMinutes;minutes<entry.endMinutes;minutes+=30)insert.run(employeeId,entry.workDate,minutes,entry.service,current.id);if(entry.closing)insertClosing.run(employeeId,entry.workDate,entry.service,current.id)}db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true});
    }
    if (data.action === "deleteScheduleService") {
      requirePlanningAdmin(req);const employeeId=Number(data.employeeId),workDate=String(data.workDate||""),service=String(data.service||"");
      if(!Number.isInteger(employeeId)||!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||!["matin","soir"].includes(service))throw new Error("Service de planning invalide");
      db.exec("BEGIN");try{db.prepare("DELETE FROM schedule_blocks WHERE employee_id=? AND work_date=? AND service=?").run(employeeId,workDate,service);db.prepare("DELETE FROM schedule_closings WHERE employee_id=? AND work_date=? AND service=?").run(employeeId,workDate,service);db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}
      return json(res,200,{success:true});
    }
    return json(res,400,{success:false,message:"Action inconnue"});
  } catch (error) { return json(res,error.status||400,{success:false,message:error.message||"Erreur serveur"}); }
});

const port = Number(process.env.PORT || 3001);
server.listen(port, "0.0.0.0", () => console.log(`API SQLite disponible sur le port ${port}`));
