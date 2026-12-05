// LOCAL QA ONLY. Can approve/clean ONLY the explicitly named synthetic new clinic.
// Does not authenticate against or write to a production service.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {directoryRequests} from './directory-requests.mjs';
const database=new DatabaseSync('.directory-preview.sqlite');
database.exec(readFileSync(new URL('./directory-requests.sql',import.meta.url),'utf8'));
const row=database.prepare("SELECT id,status FROM directory_requests WHERE kind='new' AND json_extract(payload,'$.clinicName')='QA Preview Clinic Asoke' AND json_extract(payload,'$.phone')='+12025550123'").get();
if(!row)throw Error('Expected local synthetic request not found; refusing any other operation');
if(process.argv[2]==='cleanup'){
 database.exec('BEGIN');try{
  database.prepare('DELETE FROM directory_registry WHERE clinic_id=?').run('owner-'+row.id);
  database.prepare('DELETE FROM directory_reviews WHERE request_id=?').run(row.id);
  database.prepare('DELETE FROM directory_requests WHERE id=?').run(row.id);
  database.exec('COMMIT');console.log('Removed only the synthetic local QA fixture');
 }catch(e){database.exec('ROLLBACK');throw e;}
}else{
 const db={prepare(sql){return{bind(...args){return{async first(){return database.prepare(sql).get(...args)||null;},async all(){return{results:database.prepare(sql).all(...args)};},async run(){return database.prepare(sql).run(...args);}};}};},async batch(statements){database.exec('BEGIN');try{for(const s of statements)await s.run();database.exec('COMMIT');}catch(e){database.exec('ROLLBACK');throw e;}}};
 const result=await directoryRequests({DIRECTORY_REQUESTS_ENABLED:'on',GROWTH_DB:db},new Request('http://localhost/directory/review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:row.id,decision:'approve',proofMethod:'official_channel_confirmed',evidenceRef:'LOCAL-QA-SYNTHETIC-NOT-REAL-IDENTITY'})}),{authorize:async()=>true});
 if(result.status!==200)throw Error('Synthetic verification failed: '+result.status);
 console.log('Synthetic request verified using real SQL; staff authentication boundary is simulated for QA only');
}
