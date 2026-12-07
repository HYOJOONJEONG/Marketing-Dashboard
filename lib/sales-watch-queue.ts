import {createHash,randomUUID} from "node:crypto"
import {salesWatchQueueEval as run} from "./shared-db-store"
export async function enqueue(kind:string,url:string,title:string){
  const id=createHash("sha256").update((kind==="job"?"job-v2":kind)+"|"+url).digest("hex")
  const v=await run("local j=redis.call('HGET',KEYS[1],ARGV[1]); if j then return j end; redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); redis.call('ZADD',KEYS[2],ARGV[3],ARGV[1]); return ARGV[2]",[id,JSON.stringify({id,payload:{url,title:title.slice(0,8000)}}),String(Date.now())])
  return v?JSON.parse(v).result:null
}
export async function claim(){
  const v=await run("local id=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',ARGV[1],'LIMIT',0,1)[1]; if not id then return nil end; local j=cjson.decode(redis.call('HGET',KEYS[1],id)); j.token=ARGV[2]; local s=cjson.encode(j); redis.call('HSET',KEYS[1],id,s); redis.call('ZADD',KEYS[2],ARGV[3],id); return s",[String(Date.now()),randomUUID(),String(Date.now()+180000)])
  return v?JSON.parse(v):null
}
export async function finish(id:string,token:string,result:object){
  return run("local s=redis.call('HGET',KEYS[1],ARGV[1]); if not s then return nil end; local j=cjson.decode(s); if j.token~=ARGV[2] then return nil end; if not j.result then j.result=cjson.decode(ARGV[3]); redis.call('HSET',KEYS[1],ARGV[1],cjson.encode(j)); redis.call('ZREM',KEYS[2],ARGV[1]); end; return 'ok'",[id,token,JSON.stringify(result)])
}
