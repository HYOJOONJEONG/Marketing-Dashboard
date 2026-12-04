import {claim,finish} from "@/lib/sales-watch-queue"
import {createHash,timingSafeEqual} from "node:crypto"
export async function POST(req:Request){
  const key=process.env.SW_WORKER_KEY
  const hash=(v:string)=>createHash("sha256").update(v).digest()
  if(!key || key.length<32 || !timingSafeEqual(hash(req.headers.get("authorization")||""),hash("Bearer "+key)))return new Response(null,{status:403})
  try {
    const b=await req.json()
    if(b.op==="claim")return Response.json(await claim())
    if(b.op!=="finish" || typeof b.id!=="string" || typeof b.token!=="string" || typeof b.result?.reason!=="string" || JSON.stringify(b.result).length>10000)return new Response(null,{status:400})
    return Response.json(null,{status:(await finish(b.id,b.token,b.result))?200:409})
  }catch{return new Response(null,{status:503})}
}
