import ReservationSeats from './ReservationSeats';
import {useRef,useState} from 'react';
import Icon from './Icon';
type Created={date:string;notification:string;replayed?:boolean};
export default function ManualReservationForm({date,save,onCreated,onClose,booking}:{booking?:any;date:string;save:(body:any)=>Promise<any>;onCreated:(result:Created)=>void;onClose:()=>void}){
 const [values,setValues]=useState({name:booking?.name||'',phone:booking?.phone||'',email:booking?.email||'',date:booking?.date||date,time:booking?.time||'19:00',guests:booking?.guests??2,note:booking?.note||'',tableNumbers:booking?.table_numbers||''});
 const [notifyEmail,setNotifyEmail]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const requestId=useRef(crypto.randomUUID()),pending=useRef(false);
 function change(key:string,value:string|number){setValues(previous=>({...previous,[key]:value}));}
 async function submit(event:React.FormEvent){event.preventDefault();if(pending.current)return;pending.current=true;setBusy(true);setError('');try{const result=await save({action:booking?'editReservation':'createManualReservation',id:booking?.id,expected:booking?.editVersion,requestId:requestId.current,...values,notifyEmail:notifyEmail&&Boolean(values.email.trim())});onCreated({...result,date:values.date});}catch(e:any){setError(e.message||'La réservation n’a pas pu être enregistrée.');}finally{pending.current=false;setBusy(false);}}
 return <form className="card manual-reservation" aria-label={booking?'Modifier la réservation':'Réservation manuelle'} onSubmit={submit}>
  <div className="manual-heading"><div><h3>{booking?'Modifier la réservation':'Ajouter une réservation'}</h3><p className="muted">{booking?'Le statut actuel est conservé. Aucun e-mail ne sera envoyé automatiquement.':'Prise par téléphone ou sur place. Elle sera confirmée dès l’enregistrement.'}</p></div><button type="button" className="secondary" disabled={busy} onClick={onClose} aria-label="Fermer le formulaire"><Icon name="close"/></button></div>
  {error&&<p role="alert" className="alert">{error}</p>}
  <fieldset disabled={busy}><div className="form-grid">
   <label>Nom du client<input autoFocus autoComplete="name" required minLength={2} maxLength={100} value={values.name} onChange={e=>change('name',e.target.value)}/></label>
   <label>Téléphone<input type="tel" autoComplete="tel" required minLength={6} maxLength={25} value={values.phone} onChange={e=>change('phone',e.target.value)}/></label>
   <label>Date de visite<input type="date" required value={values.date} onChange={e=>change('date',e.target.value)}/></label>
   <div style={{gridColumn:'1 / -1'}}><ReservationSeats date={values.date} request={save} onTime={time=>change('time',time)}/></div><label>Heure d’arrivée<input type="time" required value={values.time} onChange={e=>change('time',e.target.value)}/></label>
   <label>Nombre de personnes<input type="number" required min={1} max={100} step={1} value={values.guests} onChange={e=>change('guests',Number(e.target.value))}/></label>
   <label>E-mail (facultatif)<input type="email" autoComplete="email" maxLength={254} value={values.email} onChange={e=>change('email',e.target.value)}/></label>
  {booking&&<label>Numéros de table<input maxLength={120} value={values.tableNumbers} onChange={e=>change('tableNumbers',e.target.value)}/></label>}</div><label>Remarque (facultatif)<textarea rows={3} maxLength={1000} value={values.note} onChange={e=>change('note',e.target.value)}/></label>
  {!booking&&<label className="check"><input type="checkbox" checked={notifyEmail&&Boolean(values.email.trim())} disabled={!values.email.trim()} onChange={e=>setNotifyEmail(e.target.checked)}/><span>Envoyer l’e-mail de confirmation au client</span></label>}
  <p className="muted">Vous pouvez saisir un horaire libre. Les disponibilités des tables restent vérifiées.</p></fieldset>
  <div className="actions"><button className="button" disabled={busy}>{busy?'Enregistrement…':'Enregistrer la réservation'}</button><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Fermer</button></div>
 </form>;
}
