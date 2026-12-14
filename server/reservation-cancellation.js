import {readFileSync} from 'node:fs';import {randomBytes} from 'node:crypto';
import {verifyCancellation,bookingStart} from './reservation-cancel-token.js';import {query} from './reservation-admin.js';import {notifyBooking} from './reservation-mail.js';
export const clientCancellationUpdate="UPDATE bookings SET status='cancelled' WHERE id=? AND status IN ('pending','confirmed')";
export async function customerCancellation(body,{run=query,send=notifyBooking,...options}={}){
 if(!['preview','cancel'].includes(body?.action))throw Object.assign(Error('Action invalide.'),{status:400});
 const data=verifyCancellation(body.token,options);const {row}=await run('SELECT * FROM bookings WHERE id=?',[data.id]);
 if(!row||bookingStart(row)!==data.exp)throw Object.assign(Error('Ce lien d’annulation est invalide ou a expiré.'),{status:410});
 const details={date:row.date,time:row.time,guests:row.guests,status:row.status};
 if(row.status==='cancelled')return {...details,cancelled:true};
 if(!['pending','confirmed'].includes(row.status))throw Object.assign(Error('Cette réservation ne peut plus être annulée.'),{status:409});
 if(body.action==='preview')return {...details,cancelled:false};
 const result=await run(clientCancellationUpdate,[data.id],'run');
 if(!result.meta?.changes){const latest=await run('SELECT * FROM bookings WHERE id=?',[data.id]);if(latest.row?.status==='cancelled')return {...details,status:'cancelled',cancelled:true};throw Object.assign(Error('La réservation a changé. Rechargez la page.'),{status:409});}
 let notification='failed';try{const config=await run('SELECT value FROM settings WHERE id=1');notification=await send(row,'cancelled',config.row?JSON.parse(config.row.value).emailTemplates:undefined);}catch{}
 try{await run('UPDATE bookings SET notification=? WHERE id=?',[notification,data.id],'run');}catch{console.error('Customer cancellation mail status not stored');}
 return {...details,status:'cancelled',cancelled:true};
}
export async function handleCustomerCancellation(req,res,url){
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
 const json=(status,value)=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
 if(req.method==='GET'){
  const nonce=randomBytes(16).toString('base64');res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`});res.end(readFileSync(new URL('./reservation-cancel.html',import.meta.url),'utf8').replaceAll('__NONCE__',nonce));return;
 }
 if(req.method!=='POST')return json(405,{error:'Méthode refusée.'});
 const origin=req.headers.origin;if(origin&&origin!=='https://51-255-37-57.nip.io')return json(403,{error:'Origine non autorisée.'});
 if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(415,{error:'Format JSON requis.'});
 try{let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>3000)return json(413,{error:'Demande trop longue.'});}let body;try{body=JSON.parse(raw);}catch{return json(400,{error:'Demande invalide.'});}return json(200,await customerCancellation(body));}
 catch(error){return json(error.status||503,{error:error.status?error.message:'Impossible de joindre le restaurant. Réessayez plus tard.'});}
}
