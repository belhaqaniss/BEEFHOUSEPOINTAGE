import {defaultEmailTemplates,renderEmailTemplate} from './reservation-email-templates.js';
import {readFileSync,accessSync,constants} from 'node:fs';
const sender='reservation@beefhouse-marseille.fr';
export function mailReady(){if(process.env.RESERVATION_MAIL_ENABLED!=='1')return false;try{accessSync(process.env.RESERVATION_DKIM_KEY,constants.R_OK);return true;}catch{return false;}}
export function bookingMessage(booking,status,templates){
 const template=(templates||defaultEmailTemplates)[status]||defaultEmailTemplates[status];
 if(!template)throw Error('Invalid notification status');
 const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'Europe/Paris'}).format(new Date(booking.date+'T12:00:00Z'));
 const values={nom:booking.name,date,heure:booking.time,personnes:booking.guests,reference:booking.id};
 return {from:{name:'Beef House Marseille',address:sender},to:booking.email,subject:renderEmailTemplate(template.subject,values).replace(/[\r\n\x00-\x1f\x7f]/g,' '),text:renderEmailTemplate(template.body,values),headers:{'Auto-Submitted':'auto-generated'},envelope:{from:sender,to:[booking.email]},disableFileAccess:true,disableUrlAccess:true};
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
