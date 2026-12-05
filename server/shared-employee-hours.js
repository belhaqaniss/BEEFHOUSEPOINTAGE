import {createHmac,timingSafeEqual} from 'node:crypto';

const normalized=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const validMonth=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const isSharedHoursEmployee=employee=>Number(employee?.id)===960&&normalized(employee.first)==='shama'&&normalized(employee.last)==='lambarki';
export const signSharedHours=(month,timestamp,secret)=>createHmac('sha256',secret).update(`shama-monthly-hours:v1:${month}:${timestamp}`).digest('hex');

// Used by BEEF HOUSE after authenticating the employee. No client-supplied ID is accepted.
export async function loadSharedEmployeeHours(employee,beefReport,{secret=process.env.SHAMA_SHARED_HOURS_SECRET,endpoint=process.env.SHAMA_CRABS_HOURS_URL||'http://127.0.0.1:3002/internal/shama-monthly-hours',fetchImpl=fetch}={}){
  if(!isSharedHoursEmployee(employee))return null;
  const result={month:beefReport.month,beefMinutes:beefReport.totalMinutes,crabsMinutes:null,totalMinutes:null,status:'unavailable'};
  if(!secret)return result;
  try{
    const url=new URL(endpoint);
    if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Local endpoint required');
    const timestamp=String(Date.now());url.searchParams.set('month',beefReport.month);
    const response=await fetchImpl(url,{headers:{'X-Shared-Timestamp':timestamp,'X-Shared-Signature':signSharedHours(beefReport.month,timestamp,secret)},signal:AbortSignal.timeout(2500)});
    if(!response.ok)throw Error('Source unavailable');
    const source=await response.json();
    if(source.month!==beefReport.month||!Number.isSafeInteger(source.totalMinutes)||source.totalMinutes<0)throw Error('Invalid source');
    return {...result,crabsMinutes:source.totalMinutes,totalMinutes:beefReport.totalMinutes+source.totalMinutes,status:'ok'};
  }catch{return result;}
}

// Installed in CRAB'S; uses its own database and its own calculation rules.
export function createSharedHoursHandler(db,buildReport,{secret=process.env.SHAMA_SHARED_HOURS_SECRET,now=()=>Date.now()}={}){
  return (req,res,url)=>{
    if(url.pathname!=='/internal/shama-monthly-hours')return false;
    const reply=(status,payload)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(payload));return true;};
    const month=url.searchParams.get('month')||'',timestamp=String(req.headers['x-shared-timestamp']||''),signature=String(req.headers['x-shared-signature']||'');
    const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    if(req.method!=='GET'||!local||!secret||!validMonth(month)||!/^\d{13}$/.test(timestamp)||Math.abs(now()-Number(timestamp))>30000||!/^[a-f0-9]{64}$/.test(signature))return reply(403,{success:false});
    const expected=signSharedHours(month,timestamp,secret);
    if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))return reply(403,{success:false});
    try{
      const employee=db.prepare('SELECT id,first_name AS first,last_name AS last,role FROM employees WHERE id=2 AND active=1').get();
      if(!employee||normalized(employee.first)!=='shama'||normalized(employee.last)!=='lambarki')return reply(404,{success:false});
      const events=db.prepare('SELECT id,type,timestamp,work_date AS workDate FROM attendance WHERE employee_id=? AND substr(work_date,1,7)=? ORDER BY work_date,timestamp,id').all(employee.id,month);
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
      const report=buildReport(events,month,today,employee);
      return reply(200,{success:true,month,totalMinutes:report.totalMinutes});
    }catch{return reply(503,{success:false});}
  };
}
