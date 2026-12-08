import Icon from "./Icon";
import {useEffect,useRef,useState} from 'react';
import type {DailyDetail,DailyEntry} from './dailyDetailsPdf';
import {downloadDailyServicePdf,type ServiceDetail} from './dailyServicePdf';
import {readExpenseNote,writeExpenseNote,expenseLabel,type ExpenseCategory} from './expenseCategory';
import {readOfferedNote,writeOfferedNote,offeredLabel,type OfferedCategory} from './offeredCategory';
import './daily-services.css';
type Service='matin'|'soir';
type Snapshot=ServiceDetail&{revision:number;entries:DailyEntry[]};
const empty=():Snapshot=>({cashier:'',fdcInitial:'',fdcFinal:'',cbAmount:'',cashAmount:'',totalAmount:'',revision:0,entries:[]});
type Saved={services:Record<Service,Snapshot|null>;detail:DailyDetail;entries:DailyEntry[]};
export default function DailyServiceDetails({date,request,onSaved}:{date:string;request:(payload:object)=>Promise<any>;onSaved:(data:Saved)=>void}){
  const [forms,setForms]=useState<Record<Service,Snapshot>>({matin:empty(),soir:empty()}),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState<Service|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState<Record<Service,DailyEntry>>({matin:{kind:'depense',label:'',amount:0,note:''},soir:{kind:'depense',label:'',amount:0,note:''}});
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;request({action:'dailyServices',workDate:date}).then(result=>{if(mounted.current){setForms({matin:result.services.matin||empty(),soir:result.services.soir||empty()});setLoaded(true)}}).catch(err=>{if(mounted.current)setError(err.message)});return()=>{mounted.current=false}},[date,request]);
  const update=(service:Service,field:keyof ServiceDetail,value:string)=>setForms(previous=>({...previous,[service]:{...previous[service],[field]:value}}));
  const save=async(service:Service,event:React.FormEvent)=>{event.preventDefault();setBusy(service);setError('');setNotice('');try{const form=forms[service];const result:Saved=await request({action:'saveDailyService',workDate:date,service,detail:form,entries:form.entries,revision:form.revision});if(!mounted.current)return;setForms(previous=>({...previous,[service]:result.services[service]||empty()}));onSaved(result);setNotice(`Service ${service} enregistré et global mis à jour.`)}catch(err){if(mounted.current)setError(err instanceof Error?err.message:'Enregistrement impossible')}finally{if(mounted.current)setBusy(null)}};
  return <section className="daily-services-area"><p>Les services enregistrés alimentent le global : CB, espèces et total additionnés ; FDC final du soir en priorité.</p>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}<div className="daily-services-grid">{(['matin','soir'] as Service[]).map(service=>{
    const form=forms[service],draft=drafts[service],category=draft.kind==='offert'?readOfferedNote(draft.note).category:readExpenseNote(draft.note).category;
    return <form className={`card daily-service-card ${service}`} key={service} onSubmit={event=>void save(service,event)}><h3>FDC du {service}</h3><small>{date.split('-').reverse().join('/')}</small><fieldset disabled={!loaded||busy!==null}>
      <label>Caissier<input maxLength={120} value={form.cashier} onChange={e=>update(service,'cashier',e.target.value)}/></label>
      <div className="service-money-fields">{([['fdcInitial','FDC initial'],['fdcFinal','FDC final'],['cbAmount','CB (€)'],['cashAmount','ESP (€)'],['totalAmount','Total (€)']] as [keyof ServiceDetail,string][]).map(([field,label])=><label key={field}>{label}<input inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" placeholder="Facultatif" value={form[field]} onChange={e=>update(service,field,e.target.value)}/></label>)}</div>
      <h4>Dépenses, offerts et erreurs du {service}</h4><div className="service-entry-fields"><select aria-label={`Type d’écriture ${service}`} value={draft.kind} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,kind:e.target.value as DailyEntry['kind'],note:''}}))}><option value="depense">Dépense</option><option value="offert">Offert</option><option value="erreur">Erreur</option></select>
      {draft.kind!=='erreur'&&<select aria-label={`Catégorie ${service}`} value={category} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,note:draft.kind==='offert'?writeOfferedNote(e.target.value as OfferedCategory):writeExpenseNote(e.target.value as ExpenseCategory)}}))}><option value="">Catégorie…</option>{draft.kind==='offert'?<><option value="professional">Repas professionnel</option><option value="influencer">Table influenceur</option></>:<><option value="purchase">Achat</option><option value="payroll">Paie</option></>}</select>}
      <input aria-label={`Libellé ${service}`} maxLength={300} placeholder="Libellé" value={draft.label} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,label:e.target.value}}))}/><input aria-label={`Montant ${service}`} type="number" min="0" step="0.01" value={draft.amount||''} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,amount:Number(e.target.value)}}))}/>
      <button type="button" onClick={()=>{if(!draft.label.trim()||!Number.isFinite(draft.amount)||draft.amount<0||draft.kind!=='erreur'&&!category){setError('Renseignez le libellé, le montant et la catégorie.');return}setForms(p=>({...p,[service]:{...p[service],entries:[...p[service].entries,{...draft,label:draft.label.trim(),service}]}}));setDrafts(p=>({...p,[service]:{kind:'depense',label:'',amount:0,note:''}}));setError('')}}>+ Ajouter</button></div>
      <ul className="service-entry-list">{form.entries.map((entry,i)=><li key={i}><span>{entry.label}<small>{entry.kind==='offert'?offeredLabel(entry.note):entry.kind==='depense'?expenseLabel(entry.note):'Erreur'}</small></span><b>{entry.amount.toFixed(2)} €</b><button type="button" aria-label={`Retirer ${entry.label}`} onClick={()=>setForms(p=>({...p,[service]:{...p[service],entries:p[service].entries.filter((_,index)=>index!==i)}}))}>×</button></li>)}</ul>
      <div className="service-actions"><button type="submit">{busy===service?'Enregistrement…':`Enregistrer le ${service}`}</button><button type="button" onClick={()=>downloadDailyServicePdf(service,date,form,form.entries)}><Icon name="download"/>PDF {service}</button></div>
    </fieldset></form>;
  })}</div></section>;
}
