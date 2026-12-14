import {cancellationLink} from './reservation-cancel-token.js';
import {defaultEmailTemplates,renderEmailTemplate} from './reservation-email-templates.js';
import {readFileSync,accessSync,constants} from 'node:fs';
const sender='reservation@beefhouse-marseille.fr';
const logo=readFileSync(new URL('./reservation-logo.png',import.meta.url));
export function mailReady(){if(process.env.RESERVATION_MAIL_ENABLED!=='1')return false;try{accessSync(process.env.RESERVATION_DKIM_KEY,constants.R_OK);return true;}catch{return false;}}
export function bookingMessage(booking,status,templates){
 const template=(templates||defaultEmailTemplates)[status]||defaultEmailTemplates[status];
 if(!template)throw Error('Invalid notification status');
 const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'Europe/Paris'}).format(new Date(booking.date+'T12:00:00Z'));
 const values={nom:booking.name,date,heure:booking.time,personnes:booking.guests,reference:booking.id};
 const cancelUrl=cancellationLink({...booking,status});
 const body=renderEmailTemplate(template.body,values);
 const text=body+(cancelUrl?'\n\nPour annuler votre réservation :\n'+cancelUrl:'');
 const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const html='<div style="font-family:Poppins,Arial,sans-serif;color:#141413;max-width:620px;margin:auto;padding:24px;background:#f8f7f4"><div style="padding:8px 0 24px;border-bottom:1px solid #dedbd3;margin-bottom:24px"><img src="cid:beef-house-logo" alt="BEEF HOUSE Marseille" width="280" height="45" style="display:block;max-width:100%;height:auto"><p style="font-size:12px;color:#68665e;margin:12px 0 0">Réservations · Marseille</p></div><div style="white-space:pre-wrap;line-height:1.7">'+escape(body)+'</div>'+(cancelUrl?'<p style="margin:28px 0"><a href="'+escape(cancelUrl)+'" style="display:inline-block;background:#d62323;color:#fff;padding:14px 20px;text-decoration:none;border-radius:4px;font-weight:bold">Annuler ma réservation</a></p><p style="font-size:12px;color:#68665e">Une page vous demandera de confirmer l’annulation.</p>':'')+'<div style="border-top:1px solid #dedbd3;margin-top:28px;padding-top:22px;font-size:12px;line-height:1.8"><p style="margin:0 0 10px">À bientôt,<br><strong>L’équipe BEEF HOUSE</strong></p><img src="cid:beef-house-logo" alt="BEEF HOUSE" width="160" height="26" style="display:block;max-width:100%;height:auto;margin:12px 0"><p style="color:#68665e">33 Quai des Belges, 13001 Marseille<br><a href="https://menu.beefhouse-marseille.fr/" style="color:#141413">Consulter le menu</a></p><p style="color:#68665e;font-size:11px">Message automatique : cette adresse ne reçoit pas les réponses.</p></div></div>';
 return {from:{name:'Beef House Marseille',address:sender},to:booking.email,subject:renderEmailTemplate(template.subject,values).replace(/[\r\n\x00-\x1f\x7f]/g,' '),text,html,attachments:[{filename:'beef-house.png',content:logo,contentType:'image/png',cid:'beef-house-logo',contentDisposition:'inline'}],headers:{'Auto-Submitted':'auto-generated'},envelope:{from:sender,to:[booking.email]},disableFileAccess:true,disableUrlAccess:true};
}
let transport;
export async function notifyBooking(booking,status,templates){
 if(!mailReady())return 'not_configured';
 if(typeof booking.email!=='string'||booking.email.length>254||!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(booking.email))return 'failed';
 try{
  if(!transport){const {default:nodemailer}=await import(process.env.RESERVATION_NODEMAILER_MODULE||'nodemailer');transport=nodemailer.createTransport({host:'127.0.0.1',port:25,secure:false,ignoreTLS:true,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,dkim:{domainName:'beefhouse-marseille.fr',keySelector:'reservation2026',privateKey:readFileSync(process.env.RESERVATION_DKIM_KEY,'utf8')}});}
  await transport.sendMail(bookingMessage(booking,status,templates));return 'queued';
 }catch(error){console.error('Reservation mail failed',{bookingId:booking.id,status,code:error.code||'MAIL_ERROR'});return 'failed';}
}
