// Scan de reçu sans bibliothèque externe : repère la feuille claire sur la photo,
// la redresse en perspective puis la rend lisible comme un scan.
export type Point={x:number;y:number};
export type Quad=[Point,Point,Point,Point]; // haut-gauche, haut-droit, bas-droit, bas-gauche
type Pixels={data:Uint8ClampedArray;width:number;height:number};

const DETECT_SIZE=360;

function grayDownscaled(img:Pixels,max:number){
  const scale=Math.min(1,max/Math.max(img.width,img.height));
  const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
  const out=new Float32Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    // moyenne d'un petit bloc pour éviter le bruit
    const x0=Math.floor(x/scale),x1=Math.max(x0+1,Math.floor((x+1)/scale)),y0=Math.floor(y/scale),y1=Math.max(y0+1,Math.floor((y+1)/scale));
    let sum=0,n=0;
    for(let yy=y0;yy<y1&&yy<img.height;yy+=Math.max(1,(y1-y0)>>1))for(let xx=x0;xx<x1&&xx<img.width;xx+=Math.max(1,(x1-x0)>>1)){const i=(yy*img.width+xx)*4;sum+=img.data[i]*.299+img.data[i+1]*.587+img.data[i+2]*.114;n++}
    out[y*w+x]=n?sum/n:0;
  }
  return {gray:out,w,h,scale};
}

function boxBlur(src:Float32Array,w:number,h:number,r:number){
  // flou moyen séparable, rayon r
  const tmp=new Float32Array(w*h),out=new Float32Array(w*h);
  for(let y=0;y<h;y++){let acc=0;for(let x=-r;x<=r;x++)acc+=src[y*w+Math.min(w-1,Math.max(0,x))];for(let x=0;x<w;x++){tmp[y*w+x]=acc/(2*r+1);acc+=src[y*w+Math.min(w-1,x+r+1)]-src[y*w+Math.max(0,x-r)]}}
  for(let x=0;x<w;x++){let acc=0;for(let y=-r;y<=r;y++)acc+=tmp[Math.min(h-1,Math.max(0,y))*w+x];for(let y=0;y<h;y++){out[y*w+x]=acc/(2*r+1);acc+=tmp[Math.min(h-1,y+r+1)*w+x]-tmp[Math.max(0,y-r)*w+x]}}
  return out;
}

function otsu(gray:Float32Array){
  const hist=new Array(256).fill(0);for(const v of gray)hist[Math.max(0,Math.min(255,v|0))]++;
  const total=gray.length;let sum=0;for(let i=0;i<256;i++)sum+=i*hist[i];
  let sumB=0,wB=0,best=0,threshold=128;
  for(let t=0;t<256;t++){wB+=hist[t];if(!wB)continue;const wF=total-wB;if(!wF)break;sumB+=t*hist[t];const mB=sumB/wB,mF=(sum-sumB)/wF,between=wB*wF*(mB-mF)**2;if(between>best){best=between;threshold=t}}
  return threshold;
}

const cross=(o:Point,a:Point,b:Point)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
function convexHull(points:Point[]){
  const p=[...points].sort((a,b)=>a.x-b.x||a.y-b.y);if(p.length<3)return p;
  const lower:Point[]=[],upper:Point[]=[];
  for(const q of p){while(lower.length>=2&&cross(lower[lower.length-2],lower[lower.length-1],q)<=0)lower.pop();lower.push(q)}
  for(let i=p.length-1;i>=0;i--){const q=p[i];while(upper.length>=2&&cross(upper[upper.length-2],upper[upper.length-1],q)<=0)upper.pop();upper.push(q)}
  return lower.slice(0,-1).concat(upper.slice(0,-1));
}
const triangle=(a:Point,b:Point,c:Point)=>Math.abs(cross(a,b,c))/2;
export const quadArea=(q:Quad)=>triangle(q[0],q[1],q[2])+triangle(q[0],q[2],q[3]);

// Plus grand quadrilatère inscrit dans l'enveloppe convexe : ses sommets sont les coins de la feuille.
function largestQuad(hull:Point[]):Quad|null{
  let pts=hull;if(pts.length<4)return null;
  if(pts.length>90){const step=pts.length/90;pts=Array.from({length:90},(_,i)=>hull[Math.floor(i*step)])}
  const n=pts.length;let best=-1,result:Point[]|null=null;
  for(let i=0;i<n;i++)for(let j=i+2;j<n;j++){
    let a1=-1,k1=-1;for(let k=i+1;k<j;k++){const a=triangle(pts[i],pts[k],pts[j]);if(a>a1){a1=a;k1=k}}
    let a2=-1,k2=-1;for(let k=j+1;k<n+i;k++){const kk=k%n;if(kk===i)continue;const a=triangle(pts[j],pts[kk],pts[i]);if(a>a2){a2=a;k2=kk}}
    if(k1<0||k2<0)continue;if(a1+a2>best){best=a1+a2;result=[pts[i],pts[k1],pts[j],pts[k2]]}
  }
  return result?orderQuad(result):null;
}

export function orderQuad(points:Point[]):Quad{
  const c={x:points.reduce((s,p)=>s+p.x,0)/points.length,y:points.reduce((s,p)=>s+p.y,0)/points.length};
  const sorted=[...points].sort((a,b)=>Math.atan2(a.y-c.y,a.x-c.x)-Math.atan2(b.y-c.y,b.x-c.x));
  let start=0;sorted.forEach((p,i)=>{if(p.x+p.y<sorted[start].x+sorted[start].y)start=i});
  return [0,1,2,3].map(i=>sorted[(start+i)%4]) as Quad;
}

// Repère la feuille (la plus grande zone claire qui ne remplit pas toute la photo). Renvoie null si rien de net.
export function detectReceipt(img:Pixels):Quad|null{
  const {gray,w,h,scale}=grayDownscaled(img,DETECT_SIZE);
  const blurred=boxBlur(boxBlur(gray,w,h,1),w,h,1);
  const t=otsu(blurred);
  const mask=new Uint8Array(w*h);for(let i=0;i<mask.length;i++)mask[i]=blurred[i]>t?1:0;
  const labels=new Int32Array(w*h).fill(-1),stack=new Int32Array(w*h);
  let bestScore=0,bestLabel=-1,label=0;
  for(let s=0;s<mask.length;s++){
    if(!mask[s]||labels[s]>=0)continue;
    let top=0,area=0,sides=0;stack[top++]=s;labels[s]=label;
    while(top){const p=stack[--top];area++;const x=p%w,y=(p-x)/w;
      if(x===0)sides|=1;if(x===w-1)sides|=2;if(y===0)sides|=4;if(y===h-1)sides|=8;
      if(x>0&&mask[p-1]&&labels[p-1]<0){labels[p-1]=label;stack[top++]=p-1}
      if(x<w-1&&mask[p+1]&&labels[p+1]<0){labels[p+1]=label;stack[top++]=p+1}
      if(y>0&&mask[p-w]&&labels[p-w]<0){labels[p-w]=label;stack[top++]=p-w}
      if(y<h-1&&mask[p+w]&&labels[p+w]<0){labels[p+w]=label;stack[top++]=p+w}}
    const touched=(sides&1)+(sides>>1&1)+(sides>>2&1)+(sides>>3&1);
    // une zone qui touche 3 ou 4 bords est le plus souvent le fond, pas la feuille
    const score=touched>=3?area*.2:area;
    if(score>bestScore){bestScore=score;bestLabel=label}
    label++;
  }
  if(bestLabel<0)return null;
  const edge:Point[]=[];
  for(let y=0;y<h;y++){let min=-1,max=-1;for(let x=0;x<w;x++)if(labels[y*w+x]===bestLabel){if(min<0)min=x;max=x}if(min>=0){edge.push({x:min,y},{x:max+1,y})}}
  const quad=largestQuad(convexHull(edge));
  if(!quad)return null;
  const area=quadArea(quad);
  if(area<w*h*.06||area>w*h*.985)return null;
  return quad.map(p=>({x:Math.min(img.width,Math.max(0,p.x/scale)),y:Math.min(img.height,Math.max(0,p.y/scale))})) as Quad;
}

// Caméra en direct : lisse le cadre d'une image à l'autre pour qu'il ne tremble pas.
export const smoothQuad=(previous:Quad|null,next:Quad,keep=.6):Quad=>previous?previous.map((p,i)=>({x:p.x*keep+next[i].x*(1-keep),y:p.y*keep+next[i].y*(1-keep)})) as Quad:next;
// Plus grand déplacement d'un coin, rapporté à la diagonale de l'image (0 = immobile).
export const quadShift=(a:Quad,b:Quad,width:number,height:number)=>Math.max(...a.map((p,i)=>Math.hypot(p.x-b[i].x,p.y-b[i].y)))/Math.hypot(width,height);
export const scaleQuad=(q:Quad,sx:number,sy:number):Quad=>q.map(p=>({x:p.x*sx,y:p.y*sy})) as Quad;

export const defaultQuad=(width:number,height:number):Quad=>{const mx=width*.08,my=height*.08;return [{x:mx,y:my},{x:width-mx,y:my},{x:width-mx,y:height-my},{x:mx,y:height-my}]};

// Matrice qui envoie le rectangle de sortie (0..w, 0..h) sur le quadrilatère de la photo.
function homography(w:number,h:number,q:Quad){
  const from=[[0,0],[w,0],[w,h],[0,h]],A:number[][]=[];
  for(let i=0;i<4;i++){const [u,v]=from[i],{x,y}=q[i];A.push([u,v,1,0,0,0,-u*x,-v*x,x]);A.push([0,0,0,u,v,1,-u*y,-v*y,y])}
  for(let c=0;c<8;c++){let p=c;for(let r=c+1;r<8;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;[A[c],A[p]]=[A[p],A[c]];const d=A[c][c]||1e-12;for(let k=c;k<9;k++)A[c][k]/=d;for(let r=0;r<8;r++)if(r!==c){const f=A[r][c];for(let k=c;k<9;k++)A[r][k]-=f*A[c][k]}}
  return [...A.map(r=>r[8]),1];
}

export function outputSize(q:Quad,max=1600){
  const d=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
  let w=Math.max(d(q[0],q[1]),d(q[3],q[2])),h=Math.max(d(q[0],q[3]),d(q[1],q[2]));
  const s=Math.min(1,max/Math.max(w,h));w=Math.max(1,Math.round(w*s));h=Math.max(1,Math.round(h*s));return {width:w,height:h};
}

export function warpReceipt(img:Pixels,q:Quad,width:number,height:number){
  const H=homography(width,height,q),out=new Uint8ClampedArray(width*height*4),W=img.width,Hh=img.height,src=img.data;
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const z=H[6]*(u+.5)+H[7]*(v+.5)+1,x=(H[0]*(u+.5)+H[1]*(v+.5)+H[2])/z-.5,y=(H[3]*(u+.5)+H[4]*(v+.5)+H[5])/z-.5;
    const x0=Math.max(0,Math.min(W-1,Math.floor(x))),y0=Math.max(0,Math.min(Hh-1,Math.floor(y))),x1=Math.min(W-1,x0+1),y1=Math.min(Hh-1,y0+1),fx=Math.min(1,Math.max(0,x-x0)),fy=Math.min(1,Math.max(0,y-y0));
    const o=(v*width+u)*4,a=(y0*W+x0)*4,b=(y0*W+x1)*4,c=(y1*W+x0)*4,e=(y1*W+x1)*4;
    for(let k=0;k<3;k++)out[o+k]=(src[a+k]*(1-fx)+src[b+k]*fx)*(1-fy)+(src[c+k]*(1-fx)+src[e+k]*fx)*fy;
    out[o+3]=255;
  }
  return {data:out,width,height};
}

// Effet « scan » : fond blanc uniforme malgré les ombres, texte noir bien net.
export function enhanceReceipt(img:Pixels){
  const {data,width:w,height:h}=img,n=w*h,gray=new Float32Array(n);
  for(let i=0;i<n;i++)gray[i]=data[i*4]*.299+data[i*4+1]*.587+data[i*4+2]*.114;
  const background=boxBlur(gray,w,h,Math.max(8,Math.round(Math.max(w,h)/28)));
  const out=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){
    let v=gray[i]/Math.max(1,background[i])*255;      // divise par l'éclairage local
    v=(v-70)*255/(235-70);                            // contraste
    v=Math.max(0,Math.min(255,v));
    out[i*4]=out[i*4+1]=out[i*4+2]=v;out[i*4+3]=255;
  }
  return {data:out,width:w,height:h};
}
