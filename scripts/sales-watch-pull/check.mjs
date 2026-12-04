import {serve} from './server.mjs'
import {fork} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const path=join(mkdtempSync(join(tmpdir(),'sw-pull-')),'queue.sqlite'),key=randomUUID()
let server,endpoint
async function start(){server=serve(path,key,0,1000);await once(server,'listening');endpoint='http://127.0.0.1:'+server.address().port}
const post=async b=>(await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+key},body:JSON.stringify(b)})).json()
const worker=()=>fork(new URL('./worker.mjs',import.meta.url),['--once'],{env:{...process.env,SW_LOCAL_ENDPOINT:endpoint,SW_WORKER_KEY:key}})
const fixtures=[
 {op:'add',kind:'news',url:'https://example.invalid/news/1',title:'신한은행 S&T센터 조직 개편',owner:'정효준',rows:25},
 {op:'add',kind:'job',url:'https://example.invalid/jobs/1',title:'한양증권 채권부 경력직 채용',owner:'신무길',rows:11}]
await start()
try{
  for(const f of fixtures)await post(f)
  const child=worker(),exit=once(child,'exit')
  await once(child,'message');child.kill();await exit
  await new Promise(r=>server.close(r));await wait(1100);await start()
  for(const f of fixtures){assert.equal((await once(worker(),'exit'))[0],0);const {result}=await post(f);console.log(f.kind,result);assert.equal(result.registeredRows,f.rows);assert.equal(result.terminalCount,null);if(f.owner)assert.equal(result.owner,f.owner);else assert.ok(result.owner)}
  assert.equal(await post({op:'claim'}),null)
  console.log('Restart and duplicate ingestion passed')
}finally{server.close()}
