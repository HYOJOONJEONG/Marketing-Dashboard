import {createHash,randomUUID} from "node:crypto"
import {salesWatchQueueEval as run} from "./shared-db-store"
// One queue round trip per page. Preserve existing job IDs, leases and results.
export async function enqueueBatch(kind:string, items:{url:string;naverUrl?:string;title:string;company?:string;description?:string}[], readOnly=false) {
  if (!items.length) return []
  const args = [String(Date.now()), readOnly ? "1" : "0"]
  for (const item of items) {
    const id = createHash("sha256").update((kind === "job" ? "job-v3" : kind) + "|" + item.url).digest("hex")
    const title = [item.company,item.title,item.description].filter(Boolean).join(" ").slice(0,8000)
    args.push(id, JSON.stringify({id,payload:{kind,url:item.url,naverUrl:item.naverUrl,headline:item.title,title}}))
  }
  const result = await run(`
    local results = {}
    for i = 3, #ARGV, 2 do
      local stored = redis.call('HGET',KEYS[1],ARGV[i])
      if stored then
        results[#results+1] = cjson.decode(stored).result or cjson.null
      elseif ARGV[2] == '1' then
        results[#results+1] = cjson.null
      else
        redis.call('HSET',KEYS[1],ARGV[i],ARGV[i+1])
        local job = cjson.decode(ARGV[i+1])
        local when = tonumber(ARGV[1])
        local priority = job.payload.kind == 'news-v5'
        redis.call('ZADD',KEYS[2],priority and when - 5000000000000 or when,ARGV[i])
        results[#results+1] = cjson.null
      end
    end
    return cjson.encode(results)
  `, args)
  return JSON.parse(result || "[]")
}
export async function claim(){
  const v=await run("local id=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',ARGV[1],'LIMIT',0,1)[1]; if not id then return nil end; local j=cjson.decode(redis.call('HGET',KEYS[1],id)); j.token=ARGV[2]; local s=cjson.encode(j); redis.call('HSET',KEYS[1],id,s); redis.call('ZADD',KEYS[2],ARGV[3],id); return s",[String(Date.now()),randomUUID(),String(Date.now()+480000)])
  return v?JSON.parse(v):null
}
export async function readNewsAuditResult(url: string) {
  const id = createHash("sha256").update("news-v5|" + url).digest("hex")
  const raw = await run("return redis.call('HGET',KEYS[1],ARGV[1])", [id])
  return raw ? JSON.parse(raw) : null
}
export async function finish(id:string,token:string,result:object){
  return run("local s=redis.call('HGET',KEYS[1],ARGV[1]); if not s then return nil end; local j=cjson.decode(s); if j.token~=ARGV[2] then return nil end; if not j.result then j.result=cjson.decode(ARGV[3]); redis.call('HSET',KEYS[1],ARGV[1],cjson.encode(j)); redis.call('ZREM',KEYS[2],ARGV[1]); end; return 'ok'",[id,token,JSON.stringify(result)])
}
