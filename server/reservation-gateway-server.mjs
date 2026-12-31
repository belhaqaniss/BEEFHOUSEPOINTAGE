import {createServer} from 'node:http';
import {timingSafeEqual,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const token=process.env.DB_TOKEN;if(!token||token.length<32)throw Error('Missing DB_TOKEN');
const db=new DatabaseSync(process.env.DB_FILE||'/var/lib/beef-reservations/reservations.sqlite');
db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
const norm=s=>s.replace(/\s+/g,' ').trim();
const queries=new Set(JSON.parse(readFileSync(new URL('./queries.json',import.meta.url),'utf8')).map(norm));
const send=(res,code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
const auth=req=>{const supplied=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+token);return supplied.length===expected.length&&timingSafeEqual(supplied,expected);};
createServer(async(req,res)=>{
 if(!auth(req))return send(res,401,{error:'Unauthorized'});
 if(req.method==='GET'&&req.url==='/health')return send(res,200,{ok:true,storage:'vps-sqlite',bookings:db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,settings:db.prepare('SELECT COUNT(*) AS n FROM settings').get().n});
 if(req.method!=='POST'||req.url!=='/query')return send(res,404,{error:'Not found'});
 try{let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>65536)return send(res,413,{error:'Too large'});}
 const {sql,params,mode}=JSON.parse(raw);
 if(typeof sql!=='string'||!queries.has(norm(sql))||!Array.isArray(params)||params.length>30||params.some(p=>!(p===null||typeof p==='string'||typeof p==='number'))||!['first','all','run'].includes(mode))return send(res,400,{error:'Invalid query'});
 const stmt=db.prepare(sql);if(mode==='first')return send(res,200,{row:stmt.get(...params)||null});
 if(mode==='all')return send(res,200,{results:stmt.all(...params)});
 const result=stmt.run(...params);return send(res,200,{meta:{changes:Number(result.changes)}});
 }catch(error){const code=String(error.message).includes('RESERVATION_TABLE_CAPACITY_FULL')?'RESERVATION_TABLE_CAPACITY_FULL':String(error.message).includes('RESERVATION_TABLE_TAKEN')?'RESERVATION_TABLE_TAKEN':String(error.message).includes('RESERVATION_DUPLICATE')?'RESERVATION_DUPLICATE':null;if(code)return send(res,409,{code,error:code});send(res,503,{error:'Database operation failed'});}
}).listen(Number(process.env.PORT||3097),'127.0.0.1',()=>console.log('Reservation storage ready on loopback'));
