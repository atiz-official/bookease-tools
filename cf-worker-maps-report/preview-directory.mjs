// Local preview only: same request handler + real SQLite, no remote CRM/messaging.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,existsSync,statSync} from 'node:fs';
import path from 'node:path';
import {directoryRequests} from './directory-requests.mjs';
const root=path.resolve(process.argv[2]);
const database=new DatabaseSync('.directory-preview.sqlite');
database.exec(readFileSync(new URL('./directory-requests.sql',import.meta.url),'utf8'));
const db={prepare(sql){return{bind(...args){return{async first(){return database.prepare(sql).get(...args)||null;},async all(){return {results:database.prepare(sql).all(...args)};},async run(){return database.prepare(sql).run(...args);}};}};},async batch(statements){database.exec('BEGIN');try{for(const s of statements)await s.run();database.exec('COMMIT');}catch(e){database.exec('ROLLBACK');throw e;}}};
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1:8863');
  if(['/__directory/requests','/__directory/registry','/__directory/changes'].includes(url.pathname)){
   const chunks=[];for await(const c of req){chunks.push(c);if(chunks.reduce((n,b)=>n+b.length,0)>8192){res.writeHead(413).end();return;}}
   const method=req.method;const request=new Request('http://localhost'+url.pathname.replace('/__directory','/directory')+url.search,{method,headers:{...req.headers,'CF-Connecting-IP':'local-preview'},...(method==='POST'?{body:Buffer.concat(chunks)}:{})});
   const out=await directoryRequests({DIRECTORY_REQUESTS_ENABLED:'on',GROWTH_DB:db},request);
   res.writeHead(out.status,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(out.body));return;
  }
  if(url.pathname==='/__directory/preview'){res.writeHead(200,{'content-type':'application/json'}).end('{"local":true}');return;}
  // Preview never calls production APIs or fabricates bookable shops.
  if(url.pathname.startsWith('/api/')){res.writeHead(200,{'content-type':'application/json'}).end('{"success":true,"data":[]}');return;}
  let f=path.resolve(root,'.'+decodeURIComponent(url.pathname));
  if(f!==root&&!f.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  if(existsSync(f)&&statSync(f).isDirectory())f=path.join(f,'index.html');
  if(!existsSync(f))f=path.join(root,'index.html');
  const mime={'.js':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp'};
  res.writeHead(200,{'content-type':mime[path.extname(f)]||'text/html','X-Robots-Tag':'noindex'}).end(readFileSync(f));
 }catch(err){console.error('Local preview error:',err.message);res.writeHead(500).end('preview_error');}
}).listen(8863,'127.0.0.1',()=>console.log('Preview http://127.0.0.1:8863/directory/clinic/'));
