import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import Icon from './Icon';
import {detectReceipt,defaultQuad,enhanceReceipt,outputSize,quadArea,quadShift,scaleQuad,smoothQuad,warpReceipt,type Point,type Quad} from './receiptScan';
import './receipt-scanner.css';

type Request=(payload:object)=>Promise<any>;
type Photo={url:string;pixels:ImageData};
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

const cameraAvailable=()=>typeof navigator!=='undefined'&&!!navigator.mediaDevices?.getUserMedia&&window.isSecureContext;
const LIVE_SIZE=320,LIVE_EVERY_MS=140,STEADY_MS=1100,STEADY_SHIFT=.015;

// Caméra en direct : le reçu est entouré dès qu'il est repéré, et la photo part seule quand le cadre ne bouge plus.
function LiveCamera({onCapture,onUnavailable,onImport}:{onCapture:(photo:Photo,quad:Quad|null)=>void;onUnavailable:(message:string)=>void;onImport:()=>void}){
  const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null);
  const [size,setSize]=useState<{w:number;h:number}|null>(null),[quad,setQuad]=useState<Quad|null>(null),[progress,setProgress]=useState(0),[auto,setAuto]=useState(true),[torch,setTorch]=useState<boolean|null>(null),[flash,setFlash]=useState(false);
  const smooth=useRef<Quad|null>(null),lastRaw=useRef<Quad|null>(null),steadySince=useRef(0),misses=useRef(0),done=useRef(false),autoRef=useRef(auto);autoRef.current=auto;
  const callbacks=useRef({onCapture,onUnavailable});callbacks.current={onCapture,onUnavailable};
  const stop=()=>{stream.current?.getTracks().forEach(t=>t.stop());stream.current=null};

  const capture=()=>{
    const v=video.current;if(!v||done.current||!v.videoWidth)return;done.current=true;setFlash(true);
    const scale=Math.min(1,MAX_SOURCE/Math.max(v.videoWidth,v.videoHeight)),canvas=document.createElement('canvas');
    canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(v,0,0,canvas.width,canvas.height);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),live=smooth.current?scaleQuad(smooth.current,scale,scale):null;
    const url=canvas.toDataURL('image/jpeg',.85);stop();
    setTimeout(()=>callbacks.current.onCapture({url,pixels},detectReceipt(pixels)||live),120);
  };
  const captureRef=useRef(capture);captureRef.current=capture;

  useEffect(()=>{
    let active=true;
    (async()=>{
      try{
        const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
        if(!active){s.getTracks().forEach(t=>t.stop());return}
        stream.current=s;const v=video.current!;v.srcObject=s;await v.play().catch(()=>{});
        const caps=(s.getVideoTracks()[0]?.getCapabilities?.()||{}) as {torch?:boolean};if(caps.torch)setTorch(false);
      }catch(e){
        if(!active)return;const denied=e instanceof DOMException&&e.name==='NotAllowedError';
        callbacks.current.onUnavailable(denied?'Accès à la caméra refusé : autorisez-le dans le navigateur, ou prenez une photo.':'Caméra indisponible sur cet appareil : prenez une photo à la place.');
      }
    })();
    return()=>{active=false;stop()};
  },[]);

  useEffect(()=>{
    let raf=0,last=0;const small=document.createElement('canvas'),sctx=small.getContext('2d',{willReadFrequently:true})!;
    const tick=(t:number)=>{
      raf=requestAnimationFrame(tick);const v=video.current;
      if(!v||done.current||v.readyState<2||!v.videoWidth||t-last<LIVE_EVERY_MS)return;last=t;
      const s=Math.min(1,LIVE_SIZE/Math.max(v.videoWidth,v.videoHeight));small.width=Math.round(v.videoWidth*s);small.height=Math.round(v.videoHeight*s);
      sctx.drawImage(v,0,0,small.width,small.height);const found=detectReceipt(sctx.getImageData(0,0,small.width,small.height));
      if(!found){if(++misses.current>3){smooth.current=null;lastRaw.current=null;setQuad(null)}steadySince.current=0;setProgress(0);return}
      misses.current=0;const raw=scaleQuad(found,1/s,1/s);
      const moving=lastRaw.current?quadShift(raw,lastRaw.current,v.videoWidth,v.videoHeight):1;lastRaw.current=raw;
      smooth.current=smoothQuad(smooth.current,raw,.45);setQuad(smooth.current);
      if(moving<STEADY_SHIFT&&quadArea(raw)>v.videoWidth*v.videoHeight*.12){
        if(!steadySince.current)steadySince.current=t;const p=Math.min(1,(t-steadySince.current)/STEADY_MS);setProgress(p);
        if(p>=1&&autoRef.current)captureRef.current();
      }else{steadySince.current=0;setProgress(0)}
    };
    raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);
  },[]);

  const toggleTorch=async()=>{const track=stream.current?.getVideoTracks()[0];if(!track||torch===null)return;try{await track.applyConstraints({advanced:[{torch:!torch} as MediaTrackConstraintSet]});setTorch(!torch)}catch{setTorch(null)}};
  const readSize=()=>{const v=video.current;if(v?.videoWidth)setSize({w:v.videoWidth,h:v.videoHeight})};
  const hint=!size?'Ouverture de la caméra…':!quad?'Cadrez tout le reçu, posé à plat sur une surface plus sombre.':progress>0?(auto?'Ne bougez plus…':'Reçu détecté : appuyez sur le déclencheur.'):'Reçu détecté : tenez le téléphone immobile.';
  const ring=2*Math.PI*28;
  return <>
    <div className="receipt-stage">
      <p className={'receipt-hint '+(!quad?'live':progress>0?'ok':'live')} role="status">{hint}</p>
      <div className="receipt-crop receipt-live" style={size?{aspectRatio:`${size.w}/${size.h}`,width:`min(100%, calc((100dvh - 250px) * ${(size.w/size.h).toFixed(4)}))`}:{aspectRatio:'3/4',width:'min(100%, calc((100dvh - 250px) * .75))'}}>
        <video ref={video} muted playsInline autoPlay onLoadedMetadata={readSize} onResize={readSize}/>
        {size&&quad&&<svg preserveAspectRatio="none" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <path className="shade" fillRule="evenodd" d={`M0 0H${size.w}V${size.h}H0Z M${quad.map(p=>`${p.x} ${p.y}`).join(' L')}Z`}/>
          <polygon className={progress>0?'steady':''} points={quad.map(p=>`${p.x},${p.y}`).join(' ')}/>
        </svg>}
        {flash&&<span className="receipt-flash"/>}
      </div>
    </div>
    <footer className="receipt-camera-controls">
      <button type="button" className="ghost" onClick={onImport}><Icon name="download"/><span className="receipt-label">Importer</span></button>
      <button type="button" className="receipt-shutter" onClick={capture} aria-label="Prendre la photo du reçu" disabled={!size}>
        <svg viewBox="0 0 64 64" aria-hidden="true"><circle className="track" cx="32" cy="32" r="28"/><circle className="ring" cx="32" cy="32" r="28" style={{strokeDasharray:ring,strokeDashoffset:ring*(1-progress)}}/></svg><span/>
      </button>
      <span className="receipt-camera-options">
        {torch!==null&&<button type="button" className="ghost" aria-pressed={torch} onClick={()=>void toggleTorch()} aria-label="Lampe"><Icon name="sun"/></button>}
        <button type="button" className="ghost receipt-auto" aria-pressed={auto} onClick={()=>setAuto(!auto)} title="Photo automatique quand le reçu est stable">Auto</button>
      </span>
    </footer>
  </>;
}

// Fenêtre plein écran : caméra avec détection en direct (ou photo) → coins ajustables → reçu redressé.
export function ReceiptScanner({onDone,close}:{onDone:(jpeg:string)=>void|Promise<void>;close:()=>void}){
  const cameraOk=useRef(cameraAvailable());
  const [step,setStep]=useState<'camera'|'pick'|'crop'|'result'>(cameraOk.current?'camera':'pick'),[photo,setPhoto]=useState<Photo|null>(null),[quad,setQuad]=useState<Quad|null>(null),[found,setFound]=useState(false);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[mode,setMode]=useState<'scan'|'color'>('scan'),[results,setResults]=useState<{scan:string;color:string}|null>(null);
  const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),svg=useRef<SVGSVGElement>(null),drag=useRef<number|null>(null);
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)close()};document.addEventListener('keydown',onKey);document.body.style.overflow='hidden';return()=>{document.removeEventListener('keydown',onKey);document.body.style.overflow=''}},[close,busy]);

  const toCrop=(loaded:Photo,detected:Quad|null)=>{setPhoto(loaded);setQuad(detected||defaultQuad(loaded.pixels.width,loaded.pixels.height));setFound(!!detected);setError('');setStep('crop')};
  const pick=async(file?:File)=>{
    if(!file)return;setError('');setBusy('Recherche de la feuille…');
    try{const loaded=await loadPhoto(file);await new Promise(r=>setTimeout(r,30));toCrop(loaded,detectReceipt(loaded.pixels))}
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
    <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e=>{void pick(e.target.files?.[0]);e.target.value=''}}/>
    <input ref={gallery} type="file" accept="image/*" hidden onChange={e=>{void pick(e.target.files?.[0]);e.target.value=''}}/>
    {step==='camera'?<LiveCamera onCapture={toCrop} onImport={()=>gallery.current?.click()} onUnavailable={message=>{cameraOk.current=false;setNotice(message);setStep('pick')}}/>:<>
    <div className="receipt-stage">
      {step==='pick'&&<div className="receipt-pick">
        <span className="receipt-pick-icon"><Icon name="receipt"/></span>
        <h3>Photographiez le reçu</h3>
        {notice&&<p className="receipt-hint warn">{notice}</p>}
        <p>Posez-le à plat sur une surface plus sombre que le papier, avec un bon éclairage. La feuille est repérée automatiquement.</p>
        <button type="button" className="primary-action" onClick={()=>camera.current?.click()} disabled={!!busy}><Icon name="camera"/>Prendre la photo</button>
        <button type="button" className="ghost" onClick={()=>gallery.current?.click()} disabled={!!busy}><Icon name="download"/>Choisir une image</button>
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
      {step==='crop'?<><button type="button" className="ghost" onClick={()=>setStep(cameraOk.current?'camera':'pick')} disabled={!!busy}><Icon name="refresh"/>Reprendre</button><button type="button" className="primary-action" onClick={()=>void flatten()} disabled={!!busy}><Icon name="check"/>Valider</button></>
      :<><button type="button" className="ghost" onClick={()=>setStep('crop')} disabled={!!busy}><Icon name="arrowLeft"/>Recadrer</button><button type="button" className="primary-action" onClick={()=>void finish()} disabled={!!busy}><Icon name="check"/>Joindre le reçu</button></>}
    </footer>}
    </>}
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
