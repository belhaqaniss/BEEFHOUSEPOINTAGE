import {createHmac,timingSafeEqual} from 'node:crypto';
const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function bookingStart(booking){
 const wall=Date.parse(`${booking.date}T${booking.time}:00Z`);if(!Number.isFinite(wall))return NaN;let guess=wall;
 for(let i=0;i<3;i++){const p=Object.fromEntries(parts.formatToParts(new Date(guess)).map(v=>[v.type,v.value]));guess=wall-(Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-guess);}return guess;
}
const sign=(payload,secret)=>createHmac('sha256',secret).update('reservation-cancel:v1:'+payload).digest('hex');
export function cancellationLink(booking,{secret=process.env.RESERVATION_CANCEL_SECRET,now=Date.now()}={}){
 if(!secret||!booking?.id||!['pending','confirmed'].includes(booking.status)||bookingStart(booking)<=now)return null;
 const exp=bookingStart(booking);if(!Number.isFinite(exp))return null;
 const payload=Buffer.from(JSON.stringify({v:1,id:booking.id,exp})).toString('base64url');
 return 'https://51-255-37-57.nip.io/api/reservations/cancel#'+payload+'.'+sign(payload,secret);
}
export function verifyCancellation(token,{secret=process.env.RESERVATION_CANCEL_SECRET,now=Date.now()}={}){
 const invalid=()=>{throw Object.assign(Error('Ce lien d’annulation est invalide ou a expiré.'),{status:410});};
 if(!secret)throw Object.assign(Error('Annulation momentanément indisponible.'),{status:503});
 if(typeof token!=='string'||token.length>1200)invalid();const [payload,signature,...extra]=token.split('.');
 if(extra.length||!payload||!/^[a-f0-9]{64}$/.test(signature||''))invalid();
 if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(payload,secret),'hex')))invalid();
 let data;try{data=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));}catch{invalid();}
 if(data.v!==1||typeof data.id!=='string'||!data.id||data.id.length>200||!Number.isSafeInteger(data.exp)||data.exp<=now)invalid();return data;
}
