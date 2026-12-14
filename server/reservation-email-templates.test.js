import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultEmailTemplates,validateEmailTemplates} from './reservation-email-templates.js';
import {bookingMessage} from './reservation-mail.js';
import {handleReservations} from './reservation-admin.js';
import {initialSettings} from './reservation-defaults.js';
const custom=()=>({...structuredClone(defaultEmailTemplates),confirmed:{subject:'Bienvenue {nom}',body:'Votre table : {date} à {heure}, {personnes} personnes. Réf. {reference}'}});
test('templates persist, survive old settings clients and reach status notifications',async()=>{
 let stored=null,received;
 const run=async(sql,params)=>{
  if(sql.startsWith('SELECT value'))return {row:stored?{value:stored}:null};
  if(sql.startsWith('INSERT INTO settings')){stored=params[0];return {};}
  if(sql.startsWith('SELECT * FROM bookings'))return {row:{id:'test',email:'client@example.invalid'}};
  if(sql.startsWith('UPDATE bookings'))return {meta:{changes:1}};
  throw Error('Unexpected query');
 };
 const admin={role:'superadmin',restaurantId:1};
 await handleReservations(admin,1,{action:'saveReservationSettings',settings:{...initialSettings,emailTemplates:custom()}},run);
 assert.deepEqual(JSON.parse(stored).emailTemplates,custom());
 await handleReservations(admin,1,{action:'saveReservationSettings',settings:initialSettings},run);
 assert.deepEqual(JSON.parse(stored).emailTemplates,custom());
 await handleReservations(admin,1,{action:'setReservationStatus',id:'test',status:'confirmed'},run,async(_b,_s,templates)=>{received=templates;return 'queued'});
 assert.deepEqual(received,custom());
});
test('custom messages replace variables once without interpreting HTML or injecting headers',()=>{
 const m=bookingMessage({id:'R-42',date:'2027-01-15',time:'19:30',guests:2,name:'Camille\r\nBcc: other@example.invalid {heure}',email:'client@example.invalid'},'confirmed',custom());
 assert.ok(!/[\r\n]/.test(m.subject));assert.ok(m.subject.includes('{heure}'));assert.match(m.text,/19:30, 2 personnes/);assert.match(m.text,/R-42/);assert.match(m.html,/19:30, 2 personnes/);assert.ok(!m.html.includes("<script>"));
});
test('invalid templates are rejected before saving',()=>{
 for(const value of [null,{},[],{...custom(),confirmed:{subject:'bad\nBcc: x',body:'texte'}},{...custom(),confirmed:{subject:'Bonjour',body:'{inconnu}'}},{...custom(),confirmed:{subject:'Bonjour',body:'x'.repeat(6001)}}])assert.throws(()=>validateEmailTemplates(value),{status:400});
 assert.deepEqual(validateEmailTemplates(custom()),custom());
});
