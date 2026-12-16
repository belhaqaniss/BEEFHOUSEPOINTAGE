import {useEffect,useState} from 'react';
export default function TableNumbersEditor({booking,save,onSaved}:{booking:any;save:(body:any)=>Promise<any>;onSaved:()=>void}){
 const [value,setValue]=useState(booking.table_numbers||''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{setValue(booking.table_numbers||'');},[booking.table_numbers]);
 return <form className="reservation-table-editor" onSubmit={async e=>{e.preventDefault();setBusy(true);setMessage('');try{await save({action:'setReservationTables',id:booking.id,tableNumbers:value});setMessage('Tables enregistrées.');onSaved();}catch(e:any){setMessage(e.message);}finally{setBusy(false);}}}><label>Numéros de table<input aria-label={'Numéros de table pour '+booking.name} placeholder="Ex. 12, 14 ou Terrasse 3" maxLength={120} value={value} onChange={e=>setValue(e.target.value)} disabled={busy}/></label><button className="button secondary" disabled={busy}>Enregistrer les tables</button>{message&&<p role="status">{message}</p>}</form>;
}
