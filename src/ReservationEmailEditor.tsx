import {useState} from 'react';
type Template={subject:string;body:string};
type Templates=Record<string,Template>;
const types:Record<string,string>={pending:'Demande reçue (en attente)',confirmed:'Confirmation',declined:'Refus',cancelled:'Annulation'};
const sample:Record<string,string>={nom:'Camille Dupont',date:'15 janvier 2027',heure:'19:30',personnes:'2',reference:'EXEMPLE-123'};
const preview=(text:string)=>text.replace(/\{(nom|date|heure|personnes|reference)\}/g,(_,key)=>sample[key]);
export default function ReservationEmailEditor({value,defaults,onChange}:{value:Templates;defaults:Templates;onChange:(value:Templates)=>void}){
 const [status,setStatus]=useState('pending');const t=value[status]||defaults[status];
 if(!t)return null;
 const update=(patch:Partial<Template>)=>onChange({...value,[status]:{...t,...patch}});
 return <section className="reservation-email-editor"><h3>Contenu des e-mails clients</h3><p className="muted">Personnalisez chaque message. Les modifications s’appliquent aux prochains envois après « Enregistrer les réglages ».</p><label>Message à modifier<select value={status} onChange={e=>setStatus(e.target.value)}>{Object.entries(types).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><p className="muted">Variables à copier dans le texte ou l’objet : <code>{'{nom} · {date} · {heure} · {personnes} · {reference}'}</code></p>{status==='pending'&&<p className="alert">Précisez que la demande est en attente : elle ne confirme pas encore la réservation.</p>}<label>Objet de l’e-mail<input required maxLength={160} value={t.subject} onChange={e=>update({subject:e.target.value})}/></label><label>Texte de l’e-mail<textarea required rows={15} maxLength={6000} value={t.body} onChange={e=>update({body:e.target.value})}/></label><button type="button" className="secondary" onClick={()=>{if(window.confirm('Rétablir le texte par défaut de ce message ?'))onChange({...value,[status]:{...defaults[status]}})}}>Rétablir ce message</button><details><summary>Aperçu avec un client fictif</summary><p><strong>{preview(t.subject)}</strong></p><pre>{preview(t.body)}</pre></details><p className="muted">Expéditeur : reservation@beefhouse-marseille.fr. Cette adresse ne reçoit pas les réponses. Les messages sont envoyés en texte simple.</p></section>;
}
