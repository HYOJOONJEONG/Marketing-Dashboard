import {claim,finish} from "@/lib/sales-watch-queue"
import { claimReview, finishReview, renewReview } from "@/lib/workbook-review-queue"
import {createHash,timingSafeEqual} from "node:crypto"
export async function POST(req:Request){
  const key=process.env.SW_WORKER_KEY
  const hash=(v:string)=>createHash("sha256").update(v).digest()
  if(!key || key.length<32 || !timingSafeEqual(hash(req.headers.get("authorization")||""),hash("Bearer "+key)))return new Response(null,{status:403})
  try {
    const b=await req.json()
    if (b.op === "review-claim") return Response.json(await claimReview())
    if (b.op === "review-renew") {
      return Response.json(null, { status: await renewReview(b.id, b.token) ? 200 : 409 })
    }
    if (b.op === "claim") {
      const review = b.workbookReview === true ? await claimReview().catch(() => null) : null
      return Response.json(review ?? await claim())
    }
    if (b.op === "review-finish") {
      return Response.json(null, { status: await finishReview(b.id, b.token, b.result) ? 200 : 409 })
    }
    if(b.op!=="finish" || typeof b.id!=="string" || typeof b.token!=="string" || typeof b.result?.reason!=="string" || JSON.stringify(b.result).length>10000)return new Response(null,{status:400})
    return Response.json(null,{status:(await finish(b.id,b.token,b.result))?200:409})
  }catch{return new Response(null,{status:503})}
}
