import Icon from "./Icon";
import {useEffect,useRef,useState} from 'react';
import type {DailyDetail,DailyEntry} from './dailyDetailsPdf';
import {downloadDailyServicePdf,type ServiceDetail} from './dailyServicePdf';
import {readExpenseNote,writeExpenseNote,expenseLabel,type ExpenseCategory} from './expenseCategory';
import {readOfferedNote,writeOfferedNote,offeredLabel,type OfferedCategory} from './offeredCategory';
import {ReceiptAttach,ReceiptViewer} from './ReceiptScanner';
import './daily-services.css';
type Service='matin'|'soir';
type Snapshot=ServiceDetail&{revision:number;entries:DailyEntry[]};
const empty=():Snapshot=>({cashier:'',fdcInitial:'',fdcFinal:'',cbAmount:'',cashAmount:'',totalAmount:'',revision:0,entries:[]});
type Saved={services:Record<Service,Snapshot|null>;detail:DailyDetail;entries:DailyEntry[]};
type SaveState={state:'saved'|'pending'|'saving'|'invalid'|'error'|'idle';at?:string};
const services:Service[]=['matin','soir'];
const moneyFields=['fdcInitial','fdcFinal','cbAmount','cashAmount','totalAmount'] as const;
const validForm=(form:Snapshot)=>moneyFields.every(field=>!form[field].trim()||/^\d+(?:[.,]\d{1,2})?$/.test(form[field].trim()));
const contentOf=(form:Snapshot)=>JSON.stringify({cashier:form.cashier,money:moneyFields.map(field=>form[field]),entries:form.entries.map(e=>[e.kind,e.label,e.amount,e.note||'',e.receiptId||''])});
const AUTOSAVE_DELAY=1200;
export default function DailyServiceDetails({date,request,onSaved}:{date:string;request:(payload:object)=>Promise<any>;onSaved:(data:Saved,auto:boolean)=>void}){
  const [forms,setForms]=useState<Record<Service,Snapshot>>({matin:empty(),soir:empty()}),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState<Service|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState<Record<Service,DailyEntry>>({matin:{kind:'depense',label:'',amount:0,note:''},soir:{kind:'depense',label:'',amount:0,note:''}});
  const [viewing,setViewing]=useState('');
  const [saveState,setSaveState]=useState<Record<Service,SaveState>>({matin:{state:'idle'},soir:{state:'idle'}});
  const mounted=useRef(true),formsRef=useRef(forms),savedRef=useRef<Record<Service,string>>({matin:'',soir:''}),revisionRef=useRef<Record<Service,number>>({matin:0,soir:0}),loadedRef=useRef(false);
  const inFlight=useRef<Record<Service,boolean>>({matin:false,soir:false}),queued=useRef<Record<Service,boolean>>({matin:false,soir:false}),blocked=useRef<Record<Service,boolean>>({matin:false,soir:false}),timers=useRef<Partial<Record<Service,number>>>({});
  const mark=(service:Service,state:SaveState)=>{if(mounted.current)setSaveState(previous=>({...previous,[service]:state}))};
  useEffect(()=>{mounted.current=true;request({action:'dailyServices',workDate:date}).then(result=>{if(mounted.current){const next={matin:result.services.matin||empty(),soir:result.services.soir||empty()};for(const service of services){savedRef.current[service]=contentOf(next[service]);revisionRef.current[service]=next[service].revision}formsRef.current=next;loadedRef.current=true;setForms(next);setSaveState({matin:{state:result.services.matin?'saved':'idle'},soir:{state:result.services.soir?'saved':'idle'}});setLoaded(true)}}).catch(err=>{if(mounted.current)setError(err.message)});return()=>{mounted.current=false}},[date,request]);
  const persist=async(service:Service,manual=false)=>{
    window.clearTimeout(timers.current[service]);
    const form=formsRef.current[service],body=contentOf(form);
    if(blocked.current[service]&&!manual)return;
    if(inFlight.current[service]){queued.current[service]=true;return}
    if(!validForm(form)){mark(service,{state:'invalid'});if(manual)setError('Montant invalide : utilisez des chiffres, par exemple 12,50.');return}
    if(!manual&&body===savedRef.current[service])return;
    inFlight.current[service]=true;mark(service,{state:'saving'});if(manual){setBusy(service);setError('');setNotice('')}
    try{
      const result:Saved=await request({action:'saveDailyService',workDate:date,service,detail:form,entries:form.entries,revision:revisionRef.current[service]});
      savedRef.current[service]=body;revisionRef.current[service]=result.services[service]?.revision??revisionRef.current[service]+1;blocked.current[service]=false;
      if(!mounted.current)return;
      setForms(previous=>({...previous,[service]:{...previous[service],revision:revisionRef.current[service]}}));
      onSaved(result,!manual);
      mark(service,{state:contentOf(formsRef.current[service])===body?'saved':'pending',at:new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})});
      if(manual)setNotice(`Service ${service} enregistré et global mis à jour.`);
    }catch(err){
      const message=err instanceof Error?err.message:'Enregistrement impossible';
      if(/modifié|Rechargez/.test(message))blocked.current[service]=true;
      mark(service,{state:'error'});if(mounted.current)setError(`${service==='matin'?'Matin':'Soir'} non enregistré : ${message}`);
    }finally{
      inFlight.current[service]=false;if(mounted.current)setBusy(current=>current===service?null:current);
      if(queued.current[service]&&mounted.current){queued.current[service]=false;timers.current[service]=window.setTimeout(()=>void persist(service),AUTOSAVE_DELAY)}
    }
  };
  const persistRef=useRef(persist);persistRef.current=persist;
  useEffect(()=>{
    formsRef.current=forms;if(!loaded)return;
    for(const service of services){
      if(contentOf(forms[service])===savedRef.current[service]||blocked.current[service])continue;
      window.clearTimeout(timers.current[service]);
      mark(service,{state:validForm(forms[service])?'pending':'invalid'});
      timers.current[service]=window.setTimeout(()=>void persistRef.current(service),AUTOSAVE_DELAY);
    }
  },[forms,loaded]);
  useEffect(()=>{
    const flush=()=>{if(!loadedRef.current)return;for(const service of services)if(contentOf(formsRef.current[service])!==savedRef.current[service])void persistRef.current(service)};
    const onHide=()=>{if(document.visibilityState==='hidden')flush()};
    document.addEventListener('visibilitychange',onHide);window.addEventListener('pagehide',flush);
    return()=>{document.removeEventListener('visibilitychange',onHide);window.removeEventListener('pagehide',flush);for(const service of services)window.clearTimeout(timers.current[service]);flush()};
  },[]);
  const update=(service:Service,field:keyof ServiceDetail,value:string)=>setForms(previous=>({...previous,[service]:{...previous[service],[field]:value}}));
  const save=(service:Service,event:React.FormEvent)=>{event.preventDefault();void persist(service,true)};
  const stateText=(state:SaveState)=>state.state==='saving'?'Enregistrement…':state.state==='pending'?'Modifications en cours…':state.state==='invalid'?'Montant invalide : non enregistré':state.state==='error'?'Non enregistré':state.state==='saved'?(state.at?`Enregistré automatiquement à ${state.at}`:'Enregistré'):'Rien de saisi pour l’instant';
  return <section className="daily-services-area"><p>Chaque modification est enregistrée automatiquement. Les services alimentent le global : CB, espèces et total additionnés ; FDC final du soir en priorité.</p>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}<div className="daily-services-grid">{services.map(service=>{
    const form=forms[service],draft=drafts[service],category=draft.kind==='offert'?readOfferedNote(draft.note).category:readExpenseNote(draft.note).category;
    return <form className={`card daily-service-card ${service}`} key={service} onSubmit={event=>void save(service,event)}><h3>FDC du {service}</h3><small>{date.split('-').reverse().join('/')}</small><p className={`service-save-state ${saveState[service].state}`} role="status" aria-live="polite">{stateText(saveState[service])}</p><fieldset disabled={!loaded}>
      <label>Caissier<input maxLength={120} value={form.cashier} onChange={e=>update(service,'cashier',e.target.value)}/></label>
      <div className="service-money-fields">{([['fdcInitial','FDC initial'],['fdcFinal','FDC final'],['cbAmount','CB (€)'],['cashAmount','ESP (€)'],['totalAmount','Total (€)']] as [keyof ServiceDetail,string][]).map(([field,label])=><label key={field}>{label}<input inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" placeholder="Facultatif" value={form[field]} onChange={e=>update(service,field,e.target.value)}/></label>)}</div>
      <h4>Dépenses, offerts et erreurs du {service}</h4><div className="service-entry-fields"><select aria-label={`Type d’écriture ${service}`} value={draft.kind} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,kind:e.target.value as DailyEntry['kind'],note:'',receiptId:''}}))}><option value="depense">Dépense</option><option value="offert">Offert</option><option value="erreur">Erreur</option></select>
      {draft.kind!=='erreur'&&<select aria-label={`Catégorie ${service}`} value={category} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,note:draft.kind==='offert'?writeOfferedNote(e.target.value as OfferedCategory):writeExpenseNote(e.target.value as ExpenseCategory)}}))}><option value="">Catégorie…</option>{draft.kind==='offert'?<><option value="professional">Repas professionnel</option><option value="influencer">Table influenceur</option></>:<><option value="purchase">Achat</option><option value="payroll">Paie</option></>}</select>}
      <input aria-label={`Libellé ${service}`} maxLength={300} placeholder="Libellé" value={draft.label} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,label:e.target.value}}))}/><input aria-label={`Montant ${service}`} type="number" min="0" step="0.01" value={draft.amount||''} onChange={e=>setDrafts(p=>({...p,[service]:{...draft,amount:Number(e.target.value)}}))}/>
      {draft.kind==='depense'&&<ReceiptAttach workDate={date} service={service} request={request} receiptId={draft.receiptId} onChange={receiptId=>setDrafts(p=>({...p,[service]:{...p[service],receiptId,note:receiptId&&!readExpenseNote(p[service].note).category?writeExpenseNote('purchase'):p[service].note}}))}/>}
      <button type="button" onClick={()=>{if(!draft.label.trim()||!Number.isFinite(draft.amount)||draft.amount<0||draft.kind!=='erreur'&&!category){setError('Renseignez le libellé, le montant et la catégorie.');return}setForms(p=>({...p,[service]:{...p[service],entries:[...p[service].entries,{...draft,label:draft.label.trim(),service}]}}));setDrafts(p=>({...p,[service]:{kind:'depense',label:'',amount:0,note:''}}));setError('')}}>+ Ajouter</button></div>
      <ul className="service-entry-list">{form.entries.map((entry,i)=><li key={i}><span>{entry.label}<small>{entry.kind==='offert'?offeredLabel(entry.note):entry.kind==='depense'?expenseLabel(entry.note):'Erreur'}</small></span><b>{entry.amount.toFixed(2)} €</b>{entry.receiptId&&<button type="button" className="receipt-open" aria-label={`Voir le reçu de ${entry.label}`} title="Voir le reçu" onClick={()=>setViewing(entry.receiptId!)}><Icon name="receipt"/></button>}<button type="button" aria-label={`Retirer ${entry.label}`} onClick={()=>setForms(p=>({...p,[service]:{...p[service],entries:p[service].entries.filter((_,index)=>index!==i)}}))}>×</button></li>)}</ul>
      <div className="service-actions"><button type="submit" disabled={busy===service}>{busy===service?'Enregistrement…':`Enregistrer le ${service}`}</button><button type="button" onClick={()=>downloadDailyServicePdf(service,date,form,form.entries)}><Icon name="download"/>PDF {service}</button></div>
    </fieldset></form>;
  })}</div>{viewing&&<ReceiptViewer id={viewing} request={request} close={()=>setViewing('')}/>}</section>;
}
