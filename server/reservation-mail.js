import {readFileSync,accessSync,constants} from 'node:fs';
const sender='reservation@beefhouse-marseille.fr';
export function mailReady(){if(process.env.RESERVATION_MAIL_ENABLED!=='1')return false;try{accessSync(process.env.RESERVATION_DKIM_KEY,constants.R_OK);return true;}catch{return false;}}
export function bookingMessage(booking,status){
 const labels={pending:'Demande de réservation reçue',confirmed:'Réservation confirmée',declined:'Demande de réservation refusée',cancelled:'Réservation annulée'};
 if(!Object.hasOwn(labels,status))throw Error('Invalid notification status');
 const detail={pending:'Nous avons bien reçu votre demande. Elle est en attente de confirmation par notre équipe : votre table n’est pas encore réservée.',confirmed:'Notre équipe a confirmé votre réservation. Nous serons heureux de vous accueillir.',declined:'Nous ne pouvons malheureusement pas donner suite à votre demande pour ce créneau.',cancelled:'Votre réservation a été annulée.'}[status];
 const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'Europe/Paris'}).format(new Date(booking.date+'T12:00:00Z'));
 return {from:{name:'Beef House Marseille',address:sender},to:booking.email,subject:'Beef House · '+labels[status],text:`Bonjour ${booking.name},\n\n${detail}\n\nDate : ${date}\nHeure : ${booking.time} (heure de Paris)\nPersonnes : ${booking.guests}\nRéférence : ${booking.id}\n\nBeef House Marseille\n33 Quai des Belges, 13001 Marseille\nhttps://reservation.beefhouse-marseille.fr/\n\nMessage automatique : cette adresse ne reçoit pas les réponses. Pour toute question, contactez directement le restaurant.`,headers:{'Auto-Submitted':'auto-generated'},envelope:{from:sender,to:[booking.email]},disableFileAccess:true,disableUrlAccess:true};
}
let transport;
export async function notifyBooking(booking,status){
 if(!mailReady())return 'not_configured';
 if(typeof booking.email!=='string'||booking.email.length>254||!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(booking.email))return 'failed';
 try{
  if(!transport){const {default:nodemailer}=await import(process.env.RESERVATION_NODEMAILER_MODULE||'nodemailer');transport=nodemailer.createTransport({host:'127.0.0.1',port:25,secure:false,ignoreTLS:true,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,dkim:{domainName:'beefhouse-marseille.fr',keySelector:'reservation2026',privateKey:readFileSync(process.env.RESERVATION_DKIM_KEY,'utf8')}});}
  await transport.sendMail(bookingMessage(booking,status));return 'queued';
 }catch(error){console.error('Reservation mail failed',{bookingId:booking.id,status,code:error.code||'MAIL_ERROR'});return 'failed';}
}
