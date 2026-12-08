import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectReceipt,warpReceipt,enhanceReceipt,outputSize,quadArea,smoothQuad,quadShift,scaleQuad} from './receiptScan.ts';

// Photo de synthèse : fond sombre irrégulier, feuille blanche inclinée avec des lignes de texte.
function photo(width,height,corners,{bg=70,paper=225}={}){
  const data=new Uint8ClampedArray(width*height*4);
  const inside=(x,y)=>{let s=0;for(let i=0;i<4;i++){const a=corners[i],b=corners[(i+1)%4];const c=(b.x-a.x)*(y-a.y)-(b.y-a.y)*(x-a.x);if(c<0)return false}return true};
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;let v=bg+((x*7+y*13)%23)-11;
    if(inside(x,y)){v=paper-x/width*25;if(y%40<6&&(x%90)<70)v=40}
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
  }
  return {data,width,height};
}
const near=(a,b,tol)=>Math.hypot(a.x-b.x,a.y-b.y)<=tol;

test('finds the four corners of a tilted receipt on a dark table',()=>{
  const corners=[{x:260,y:120},{x:640,y:170},{x:560,y:880},{x:170,y:820}];
  const quad=detectReceipt(photo(800,1000,corners));
  assert.ok(quad,'aucune feuille trouvée');
  quad.forEach((p,i)=>assert.ok(near(p,corners[i],18),`coin ${i} : ${JSON.stringify(p)} au lieu de ${JSON.stringify(corners[i])}`));
});

test('returns null when the photo has no distinct sheet',()=>{
  const width=300,height=300,data=new Uint8ClampedArray(width*height*4).fill(128);
  assert.equal(detectReceipt({data,width,height}),null);
});

test('straightens and cleans the receipt',()=>{
  const corners=[{x:260,y:120},{x:640,y:170},{x:560,y:880},{x:170,y:820}];
  const img=photo(800,1000,corners),size=outputSize(corners,600);
  assert.ok(size.height>size.width);
  const flat=enhanceReceipt(warpReceipt(img,corners,size.width,size.height));
  assert.equal(flat.data.length,size.width*size.height*4);
  let white=0;for(let i=0;i<flat.data.length;i+=4)if(flat.data[i]>235)white++;
  assert.ok(white/(size.width*size.height)>.6,'le fond du reçu doit ressortir blanc');
  assert.ok(quadArea(corners)>0);
});

test('live camera frame: steadies the frame and measures movement',()=>{
  const a=[{x:0,y:0},{x:100,y:0},{x:100,y:200},{x:0,y:200}],b=a.map(p=>({x:p.x+10,y:p.y}));
  assert.deepEqual(smoothQuad(null,a),a);
  assert.equal(smoothQuad(a,b,.6)[0].x,4);
  assert.equal(quadShift(a,a,300,400),0);
  assert.ok(Math.abs(quadShift(a,b,300,400)-10/500)<1e-9);
  assert.deepEqual(scaleQuad(a,2,.5)[2],{x:200,y:100});
});

test('detection is fast enough for a live preview frame',()=>{
  const corners=[{x:90,y:40},{x:230,y:55},{x:215,y:300},{x:70,y:285}];
  const frame=photo(240,320,corners);const t=performance.now();for(let i=0;i<10;i++)detectReceipt(frame);
  const each=(performance.now()-t)/10;assert.ok(each<60,`${each.toFixed(1)} ms par image`);
  assert.ok(detectReceipt(frame));
});
