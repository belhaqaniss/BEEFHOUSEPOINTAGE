const parisParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export const CLOSING_POLICY_START='2026-11-01';
export const CLOSING_POLICY_END='2026-12-31';
export const KITCHEN_CLOSING_POLICY_START='2026-11-01';
const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const exceptionalEmployees=[{id:433,name:'walid belhaniche'},{id:441,name:'houssem soumar'}];
const isExceptional=(workDate,employee)=>workDate==='2026-12-01'&&exceptionalEmployees.some(person=>{
  const id=employee.id??employee.employeeId;
  return id!=null?Number(id)===person.id:normalize(employee.name||`${employee.first||''} ${employee.last||''}`)===person.name;
});
export function closingLimit(workDate,employee={}){
  if(workDate<CLOSING_POLICY_START)return Infinity;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(workDate))throw Error('Date de service invalide');
  const day=new Date(`${workDate}T12:00:00Z`);
  if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==workDate)throw Error('Date de service invalide');
  if(workDate>=CLOSING_POLICY_END)return Infinity;
  const weekday=day.getUTCDay(),saturday=weekday===6,halfHour=weekday===5||weekday===0;
  const kitchenLate=workDate>=KITCHEN_CLOSING_POLICY_START&&normalize(employee.role).includes('cuisine')&&(weekday===2||weekday===3);
  const exceptional=isExceptional(workDate,employee);
  day.setUTCDate(day.getUTCDate()+1);
  const wall=Date.parse(`${day.toISOString().slice(0,10)}T${saturday||kitchenLate||exceptional?'01':'00'}:${halfHour||exceptional?'30':'00'}:00Z`);
  let guess=wall;
  for(let i=0;i<3;i++){
    const p=Object.fromEntries(parisParts.formatToParts(new Date(guess)).map(v=>[v.type,v.value]));
    const represented=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
    guess=wall-(represented-guess);
  }
  return guess;
}
export function countedShiftMilliseconds(start,end,workDate,employee={}){
  const a=new Date(start).getTime(),b=new Date(end).getTime(),raw=b-a;
  if(!Number.isFinite(raw)||raw<=0||raw>=86400000)return 0;
  return Math.max(0,Math.min(b,closingLimit(workDate,employee))-a);
}
// Presentation only: the stored timestamp is never modified.
export function countedDeparture(timestamp,workDate,employee={}){
  const actual=Date.parse(timestamp);
  if(!Number.isFinite(actual))throw Error('Horodatage de départ invalide');
  return new Date(Math.min(actual,closingLimit(workDate,employee))).toISOString();
}
