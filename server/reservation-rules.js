import {scheduleForDate} from './reservation-inventory.js';
export const initialSettings = { enabled:false, maxGuests:8, capacity:40, daysAhead:60, leadHours:2, notificationEmail:'', privacyContact:'', slotsByDay:[[],[],[],[],[],[],[]] };

export function parisNow(){ return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()); }
export function validSlot(s,date,time,guests){
  if(!s.enabled || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || !Number.isInteger(guests) || guests<1 || guests>100)return false;
  const d=new Date(date+'T12:00:00Z'); if(!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==date)return false;
  const schedule=scheduleForDate(s,date);
  if(guests<(schedule.event?.minGuests??1)||guests>(schedule.event?.maxGuests??s.maxGuests))return false;
  const now=parisNow(); const delta=(Date.parse(date+'T'+time+':00Z')-Date.parse(now.replace(' ','T')+':00Z'))/3600000;
  return delta>=s.leadHours && delta<=s.daysAhead*24 && schedule.slots.includes(time);
}
