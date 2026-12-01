import type {DailyEntry} from './dailyDetailsPdf';
export type ServiceDetail={cashier:string;fdcInitial:string;fdcFinal:string;cbAmount:string;cashAmount:string;totalAmount:string};
const ascii=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7E]/g,'-');
const escape=(value:string)=>ascii(value).replace(/([\\()])/g,'\\$1');
export function buildDailyServicePdf(service:'matin'|'soir',date:string,detail:ServiceDetail,entries:DailyEntry[]){
  const pages:string[]=[];let stream='',y=0;
  const text=(x:number,line:number,value:string,size=10,bold=false)=>`BT /${bold?'F2':'F1'} ${size} Tf ${x} ${line} Td (${escape(value)}) Tj ET\n`;
  const page=()=>{if(stream)pages.push(stream);stream=`0.15 0.13 0.15 rg\n`+text(42,794,'BEEF HOUSE',19,true)+text(42,766,`DETAIL JOURNALIER - ${service.toUpperCase()}`,15,true)+text(42,743,`Date : ${date.split('-').reverse().join('/')}`,10);y=708};
  const row=(value:string,bold=false)=>{const source=ascii(value);const pieces=source.match(/.{1,50}(?:\s|$)|.{1,50}/g)||[''];for(const piece of pieces){if(y<65)page();stream+=text(42,y,piece.trim(),10,bold);y-=17}};
  page();row(`Caissier : ${detail.cashier||'-'}`);row(`FDC initial : ${detail.fdcInitial||'-'}`);y-=10;
  for(const kind of ['depense','offert','erreur'] as const){row(kind==='depense'?'DEPENSES':kind==='offert'?'OFFERTS':'ERREURS',true);const own=entries.filter(e=>e.kind===kind);if(!own.length)row('Aucune ecriture');for(const entry of own)row(`${entry.label} : ${entry.amount.toFixed(2)} EUR${entry.note?' - '+entry.note:''}`);y-=12}
  for(const [label,value] of [['FDC final',detail.fdcFinal],['CB',detail.cbAmount],['ESP',detail.cashAmount],['TOTAL',detail.totalAmount]])row(`${label} : ${value||'-'}`,true);
  pages.push(stream);
  const regular=3+pages.length*2,bold=regular+1;
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',`<< /Type /Pages /Kids [${pages.map((_,i)=>`${3+i*2} 0 R`).join(' ')}] /Count ${pages.length} >>`];
  pages.forEach((s,i)=>{const content=s+text(480,35,`${i+1} / ${pages.length}`,8);objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${content.length} >>\nstream\n${content}endstream`)});
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((o,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${o}\nendobj\n`});const xref=pdf.length;
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}
export function downloadDailyServicePdf(service:'matin'|'soir',date:string,detail:ServiceDetail,entries:DailyEntry[]){const bytes=buildDailyServicePdf(service,date,detail,entries),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));const a=document.createElement('a');a.href=url;a.download=`detail-${service}-${date}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
