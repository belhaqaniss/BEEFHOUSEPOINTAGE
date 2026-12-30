export type ReservationPdfRow={date:string;time:string;name:string;guests:number;phone:string;status:string;table_numbers?:string};
const labels:Record<string,string>={pending:'En attente',confirmed:'Confirmée',declined:'Refusée',cancelled:'Annulée'};
const hex=(text:string)=>Array.from(text.replace(/[–—]/g,'-').replace(/[‘’]/g,"'")).map(ch=>{const code=ch.charCodeAt(0);return (code>=32&&code<=255?code:63).toString(16).padStart(2,'0');}).join('');
const text=(x:number,y:number,size:number,value:string,bold=false,color='0.08 0.08 0.08')=>`${color} rg BT /${bold?'F2':'F1'} ${size} Tf ${x} ${y} Td <${hex(value)}> Tj ET\n`;
const rect=(x:number,y:number,w:number,h:number,color:string)=>`${color} rg ${x} ${y} ${w} ${h} re f\n`;
const dateLabel=(date:string)=>date?date.split('-').reverse().join('/'):'Toutes les dates';
const wrap=(value:string,length:number)=>{const lines:string[]=[];let rest=String(value||'-').replace(/[\r\n\t]/g,' ');while(rest.length>length){let end=rest.lastIndexOf(' ',length);if(end<length/2)end=length;lines.push(rest.slice(0,end));rest=rest.slice(end).trimStart();}lines.push(rest);return lines;};
export function buildReservationsPdf(rows:ReservationPdfRow[],date:string,filterLabel:string){
 const pages:string[]=[],widths=[74,50,210,44,106,140,146],limits=[12,7,38,5,20,25,24],headers=['Date','Heure','Nom du client','Pers.','Tables','Téléphone','Statut'];
 const active=rows.filter(row=>['confirmed','pending'].includes(row.status)),people=active.reduce((sum,row)=>sum+Number(row.guests||0),0);
 let stream='',y=0;
 const begin=()=>{stream=text(36,557,20,'BEEF HOUSE',true,'0.8 0.08 0.08')+text(36,530,15,'Liste des réservations - '+dateLabel(date),true)+text(36,509,10,`${rows.length} réservation(s) affichée(s) - ${people} personne(s) confirmées ou en attente`)+text(36,492,9,filterLabel.slice(0,145));let x=36;headers.forEach((head,i)=>{stream+=rect(x,459,widths[i],23,'0.12 0.12 0.12')+text(x+5,467,9,head,true,'1 1 1');x+=widths[i];});y=459;};
 const finish=()=>{stream+=text(36,23,9,'BEEF HOUSE - Liste interne')+text(738,23,9,`Page ${pages.length+1}`);pages.push(stream);};
 begin();for(const [index,row] of rows.entries()){
  const cells=[dateLabel(row.date),row.time,row.name,String(row.guests),row.table_numbers||'-',row.phone||'-',labels[row.status]||row.status].map((cell,i)=>wrap(cell,limits[i]));const height=Math.max(26,Math.max(...cells.map(lines=>lines.length))*12+12);
  if(y-height<42){finish();begin();}y-=height;let x=36;cells.forEach((lines,i)=>{stream+=rect(x,y,widths[i],height,index%2?'0.97 0.96 0.94':'1 1 1');lines.forEach((line,n)=>{stream+=text(x+5,y+height-16-n*12,9,line,i===2);});x+=widths[i];});stream+=`0.86 0.85 0.83 RG 0.4 w 36 ${y} m 806 ${y} l S\n`;
 }finish();
 const objects:string[]=['','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];const kids:number[]=[];
 for(const content of pages){const page=objects.length+1,body=page+1;kids.push(page);objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${body} 0 R >>`,`<< /Length ${content.length} >>\nstream\n${content}endstream`);}
 objects[0]='<< /Type /Catalog /Pages 2 0 R >>';objects[1]=`<< /Type /Pages /Kids [${kids.map(id=>`${id} 0 R`).join(' ')}] /Count ${kids.length} >>`;
 let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((object,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;});const xref=pdf.length;pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 return new TextEncoder().encode(pdf);
}
export function viewReservationsPdf(rows:ReservationPdfRow[],date:string,label:string){const url=URL.createObjectURL(new Blob([buildReservationsPdf(rows,date,label)],{type:'application/pdf'}));const opened=window.open(url,'_blank');if(!opened){const link=document.createElement('a');link.href=url;link.download=`reservations-${date||'toutes-dates'}.pdf`;link.click();}else opened.opener=null;setTimeout(()=>URL.revokeObjectURL(url),120000);}
