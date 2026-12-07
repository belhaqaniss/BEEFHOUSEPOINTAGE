export const defaultEmailTemplates = {
  "pending": {
    "subject": "Beef House · Demande de réservation reçue",
    "body": "Bonjour {nom},\n\nNous avons bien reçu votre demande. Elle est en attente de confirmation par notre équipe : votre table n’est pas encore réservée.\n\nDate : {date}\nHeure : {heure} (heure de Paris)\nPersonnes : {personnes}\nRéférence : {reference}\n\nBeef House Marseille\n33 Quai des Belges, 13001 Marseille\nhttps://reservation.beefhouse-marseille.fr/\n\nMessage automatique : cette adresse ne reçoit pas les réponses. Pour toute question, contactez directement le restaurant."
  },
  "confirmed": {
    "subject": "Beef House · Réservation confirmée",
    "body": "Bonjour {nom},\n\nNotre équipe a confirmé votre réservation. Nous serons heureux de vous accueillir.\n\nDate : {date}\nHeure : {heure} (heure de Paris)\nPersonnes : {personnes}\nRéférence : {reference}\n\nBeef House Marseille\n33 Quai des Belges, 13001 Marseille\nhttps://reservation.beefhouse-marseille.fr/\n\nMessage automatique : cette adresse ne reçoit pas les réponses. Pour toute question, contactez directement le restaurant."
  },
  "declined": {
    "subject": "Beef House · Demande de réservation refusée",
    "body": "Bonjour {nom},\n\nNous ne pouvons malheureusement pas donner suite à votre demande pour ce créneau.\n\nDate : {date}\nHeure : {heure} (heure de Paris)\nPersonnes : {personnes}\nRéférence : {reference}\n\nBeef House Marseille\n33 Quai des Belges, 13001 Marseille\nhttps://reservation.beefhouse-marseille.fr/\n\nMessage automatique : cette adresse ne reçoit pas les réponses. Pour toute question, contactez directement le restaurant."
  },
  "cancelled": {
    "subject": "Beef House · Réservation annulée",
    "body": "Bonjour {nom},\n\nVotre réservation a été annulée.\n\nDate : {date}\nHeure : {heure} (heure de Paris)\nPersonnes : {personnes}\nRéférence : {reference}\n\nBeef House Marseille\n33 Quai des Belges, 13001 Marseille\nhttps://reservation.beefhouse-marseille.fr/\n\nMessage automatique : cette adresse ne reçoit pas les réponses. Pour toute question, contactez directement le restaurant."
  }
};
const variables=['nom','date','heure','personnes','reference'];
export function validateEmailTemplates(value){
 const bad=()=>{throw Object.assign(new Error('Vérifiez les quatre e-mails : objet de 1 à 160 caractères, texte de 1 à 6 000 caractères et variables autorisées uniquement.'),{status:400});};
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!Object.hasOwn(defaultEmailTemplates,k)))bad();
 const clean={};
 for(const status of Object.keys(defaultEmailTemplates)){
  const t=value[status];if(!t||typeof t.subject!=='string'||typeof t.body!=='string'||!t.subject.trim()||t.subject.length>160||/[\r\n\x00-\x1f\x7f]/.test(t.subject)||!t.body.trim()||t.body.length>6000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t.body))bad();
  for(const text of [t.subject,t.body])for(const match of text.matchAll(/\{([^{}]*)\}/g))if(!variables.includes(match[1]))bad();
  clean[status]={subject:t.subject.trim(),body:t.body.trim()};
 }
 return clean;
}
export function renderEmailTemplate(text,values){return text.replace(/\{(nom|date|heure|personnes|reference)\}/g,(_,key)=>String(values[key]));}
