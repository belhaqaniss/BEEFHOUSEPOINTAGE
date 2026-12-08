import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import Icon from './Icon';
import {detectReceipt,defaultQuad,enhanceReceipt,outputSize,warpReceipt,type Point,type Quad} from './receiptScan';
import './receipt-scanner.css';

type Request=(payload:object)=>Promise<any>;
const MAX_SOURCE=2200;

async function loadPhoto(file:File){
  const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'} as ImageBitmapOptions);
  const scale=Math.min(1,MAX_SOURCE/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
  return {url:canvas.toDataURL('image/jpeg',.85),pixels:ctx.getImageData(0,0,canvas.width,canvas.height)};
}
function toJpeg(img:{data:Uint8ClampedArray;width:number;height:number},quality:number){
  const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data),img.width,img.height),0,0);
  return canvas.toDataURL('image/jpeg',quality);
}

// Fenêtre plein écran : photo → cadrage automatique (coins ajustables) → reçu redressé.
export function ReceiptScanner({onDone,close}:{onDone:(jpeg:string)=>void|Promise<void>;close:()=>void}){
  const [step,setStep]=useState<'pick'|'crop'|'result'>('pick'),[photo,setPhoto]=useState<{url:string;pixels:ImageData}|null>(null),[quad,setQuad]=useState<Quad|null>(null),[found,setFound]=useState(false);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[mode,setMode]=useState<'scan'|'color'>('scan'),[results,setResults]=useState<{scan:string;color:string}|null>(null);
  const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),svg=useRef<SVGSVGElement>(null),drag=useRef<number|null>(null);
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)close()};document.addEventListener('keydown',onKey);document.body.style.overflow='hidden';return()=>{document.removeEventListener('keydown',onKey);document.body.style.overflow=''}},[close,busy]);

  const pick=async(file?:File)=>{
    if(!file)return;setError('');setBusy('Recherche de la feuille…');
    try{const loaded=await loadPhoto(file);await new Promise(r=>setTimeout(r,30));const detected=detectReceipt(loaded.pixels);
      setPhoto(loaded);setQuad(detected||defaultQuad(loaded.pixels.width,loaded.pixels.height));setFound(!!detected);setStep('crop')}
    catch{setError('Impossible de lire cette photo. Réessayez avec une autre image.')}
    finally{setBusy('')}
  };
  const flatten=async()=>{
    if(!photo||!quad)return;setBusy('Redressement du reçu…');await new Promise(r=>setTimeout(r,30));
    try{const size=outputSize(quad),flat=warpReceipt(photo.pixels,quad,size.width,size.height);setResults({scan:toJpeg(enhanceReceipt(flat),.72),color:toJpeg(flat,.8)});setStep('result')}
    catch{setError('Le redressement a échoué. Ajustez les coins et réessayez.')}
    finally{setBusy('')}
  };
  const finish=async()=>{if(!results)return;setBusy('Envoi du reçu…');setError('');try{await onDone(results[mode])}catch(e){setError(e instanceof Error?e.message:'Envoi impossible');setBusy('')}};

  const toImage=(e:React.PointerEvent):Point=>{const r=svg.current!.getBoundingClientRect(),w=photo!.pixels.width,h=photo!.pixels.height;return {x:Math.min(w,Math.max(0,(e.clientX-r.left)/r.width*w)),y:Math.min(h,Math.max(0,(e.clientY-r.top)/r.height*h))}};
  const move=(e:React.PointerEvent)=>{if(drag.current===null||!quad)return;const p=toImage(e);setQuad(quad.map((q,i)=>i===drag.current?p:q) as Quad)};
  const handle=photo?Math.max(photo.pixels.width,photo.pixels.height)*.028:0;

  return createPortal(<div className="receipt-scanner" role="dialog" aria-modal="true" aria-label="Scanner un reçu">
    <header><strong><Icon name="camera"/>Scanner le reçu</strong><button type="button" className="ghost" onClick={close} disabled={!!busy} aria-label="Fermer"><Icon name="close"/></button></header>
    <div className="receipt-stage">
      {step==='pick'&&<div className="receipt-pick">
        <span className="receipt-pick-icon"><Icon name="receipt"/></span>
        <h3>Photographiez le reçu</h3>
        <p>Posez-le à plat sur une surface plus sombre que le papier, avec un bon éclairage. La feuille est repérée automatiquement.</p>
        <button type="button" className="primary-action" onClick={()=>camera.current?.click()} disabled={!!busy}><Icon name="camera"/>Prendre la photo</button>
        <button type="button" className="ghost" onClick={()=>gallery.current?.click()} disabled={!!busy}><Icon name="download"/>Choisir une image</button>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e=>{void pick(e.target.files?.[0]);e.target.value=''}}/>
        <input ref={gallery} type="file" accept="image/*" hidden onChange={e=>{void pick(e.target.files?.[0]);e.target.value=''}}/>
      </div>}
      {step==='crop'&&photo&&quad&&<>
        <p className={'receipt-hint '+(found?'ok':'warn')}>{found?'Feuille détectée. Faites glisser les coins si le cadre déborde.':'Feuille non détectée : placez les quatre coins sur les bords du reçu.'}</p>
        <div className="receipt-crop" style={{aspectRatio:`${photo.pixels.width}/${photo.pixels.height}`,width:`min(100%, calc((100dvh - 210px) * ${(photo.pixels.width/photo.pixels.height).toFixed(4)}))`}}>
          <img src={photo.url} alt="Photo du reçu"/>
          <svg ref={svg} preserveAspectRatio="none" viewBox={`0 0 ${photo.pixels.width} ${photo.pixels.height}`} onPointerMove={move} onPointerUp={()=>{drag.current=null}} onPointerLeave={()=>{drag.current=null}}>
            <path className="shade" fillRule="evenodd" d={`M0 0H${photo.pixels.width}V${photo.pixels.height}H0Z M${quad.map(p=>`${p.x} ${p.y}`).join(' L')}Z`}/>
            <polygon points={quad.map(p=>`${p.x},${p.y}`).join(' ')}/>
            {quad.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={handle} onPointerDown={e=>{drag.current=i;(e.target as Element).setPointerCapture?.(e.pointerId)}}/>)}
          </svg>
        </div>
      </>}
      {step==='result'&&results&&<>
        <div className="receipt-mode" role="group" aria-label="Rendu du reçu"><button type="button" aria-pressed={mode==='scan'} onClick={()=>setMode('scan')}>Noir et blanc</button><button type="button" aria-pressed={mode==='color'} onClick={()=>setMode('color')}>Couleur</button></div>
        <div className="receipt-result"><img src={results[mode]} alt="Reçu redressé"/></div>
      </>}
      {busy&&<p className="receipt-busy" role="status">{busy}</p>}
      {error&&<p className="receipt-error" role="alert">{error}</p>}
    </div>
    {step!=='pick'&&<footer>
      {step==='crop'?<><button type="button" className="ghost" onClick={()=>setStep('pick')} disabled={!!busy}><Icon name="refresh"/>Reprendre</button><button type="button" className="primary-action" onClick={()=>void flatten()} disabled={!!busy}><Icon name="check"/>Valider</button></>
      :<><button type="button" className="ghost" onClick={()=>setStep('crop')} disabled={!!busy}><Icon name="arrowLeft"/>Recadrer</button><button type="button" className="primary-action" onClick={()=>void finish()} disabled={!!busy}><Icon name="check"/>Joindre le reçu</button></>}
    </footer>}
  </div>,document.body);
}

// Aperçu d'un reçu enregistré (caissier et superadmin).
export function ReceiptViewer({id,request,close,title}:{id:string;request:Request;close:()=>void;title?:string}){
  const [image,setImage]=useState(''),[error,setError]=useState('');
  useEffect(()=>{let active=true;request({action:'receiptImage',id}).then(d=>{if(active)setImage(d.image)}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Reçu indisponible')});return()=>{active=false}},[id,request]);
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};document.addEventListener('keydown',onKey);return()=>document.removeEventListener('keydown',onKey)},[close]);
  return createPortal(<div className="receipt-scanner viewer" role="dialog" aria-modal="true" aria-label="Reçu d’achat" onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <header><strong title={title||'Reçu d’achat'}><Icon name="receipt"/><span>{title||'Reçu d’achat'}</span></strong><span>{image&&<a className="ghost" href={image} download={`recu-${id.slice(0,8)}.jpg`}><Icon name="download"/><span className="receipt-label">Télécharger</span></a>}<button type="button" className="ghost" onClick={close} aria-label="Fermer"><Icon name="close"/></button></span></header>
    <div className="receipt-stage"><div className="receipt-result">{image?<img src={image} alt="Reçu d’achat"/>:error?<p className="receipt-error" role="alert">{error}</p>:<p className="receipt-busy">Chargement du reçu…</p>}</div></div>
  </div>,document.body);
}

// Bouton « Scanner le reçu » + reçu joint, utilisé dans le détail journalier.
export function ReceiptAttach({workDate,service,request,receiptId,onChange}:{workDate:string;service:''|'matin'|'soir';request:Request;receiptId?:string;onChange:(id:string)=>void}){
  const [scanning,setScanning]=useState(false),[viewing,setViewing]=useState(false);
  return <div className="receipt-attach">
    {receiptId?<span className="receipt-chip"><button type="button" onClick={()=>setViewing(true)}><Icon name="receipt"/>Reçu joint</button><button type="button" aria-label="Retirer le reçu" onClick={()=>onChange('')}><Icon name="close"/></button></span>
    :<button type="button" className="receipt-scan-button" onClick={()=>setScanning(true)}><Icon name="camera"/>Scanner le reçu</button>}
    {scanning&&<ReceiptScanner close={()=>setScanning(false)} onDone={async jpeg=>{const d=await request({action:'uploadReceipt',workDate,service,image:jpeg});onChange(d.id);setScanning(false)}}/>}
    {viewing&&receiptId&&<ReceiptViewer id={receiptId} request={request} close={()=>setViewing(false)}/>}
  </div>;
}
