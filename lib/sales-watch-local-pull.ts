import { after } from "next/server"
export async function localPull<T extends {url:string; title:string; company?:string; description?:string}>(kind:string,items:T[],readOnly=false) {
  if(!items.length || !process.env.SW_WORKER_KEY)return items
  if(process.env.NODE_ENV!=="development"){
    if(process.env.VERCEL!=="1")return items
    const {enqueueBatch}=await import("./sales-watch-queue")
    try {
      const valid = items.filter(item => item.url)
      const work = enqueueBatch(kind,valid,readOnly)
      let timer: ReturnType<typeof setTimeout> | undefined
      const results = await Promise.race([work, new Promise<null>(resolve => { timer=setTimeout(()=>resolve(null),250) })]).finally(()=>clearTimeout(timer))
      if (!results) {
        after(async()=>{try { await work } catch { /* Feed remains available if AI storage fails. */ }})
        return items
      }
      const byUrl = new Map(valid.map((item,index) => [item.url, results[index]] as const))
      return items.map(item => {
        const r=byUrl.get(item.url)
        if(!r)return item
        const detail=[r.reason,r.newsDepartment].filter(Boolean).join(" · ")
        const crmMatches = /^news-v\d+$/.test(kind) || r.registeredRows == null ? [] : [{company:r.company, department:r.department, product:"단말기", registeredRows:r.registeredRows}]
        return {...item,aiOwner:r.owner,aiReason:detail,crmMatches,companyEvidence:r.companyEvidence,departmentEvidence:r.departmentEvidence,newsCompany:r.newsCompany,newsDepartment:r.newsDepartment,newsIndustry:r.industry,industry:r.industry || (item as {industry?:string}).industry,assignedOwner:r.owner||(item as {assignedOwner?:string}).assignedOwner||"미배정",ownerReason:r.owner?detail:(item as {ownerReason?:string}).ownerReason||detail}
      })
    } catch { return items }
  }
  if(readOnly)return items
  return Promise.all(items.map(async item=>{
    try {
      const r=await fetch("http://127.0.0.1:3051/",{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(2500),headers:{authorization:"Bearer "+process.env.SW_WORKER_KEY},body:JSON.stringify({op:"add",kind,url:item.url,title:[item.company,item.title,item.description].filter(Boolean).join(" ")})})
      if(!r.ok)return item
      const {result}=await r.json()
      if(!result)return {...item,pullAnalysis:null}
      const evidence = result.registeredRows == null ? "부서 매칭 없음" : result.department+" · 단말기 계약 등록 "+result.registeredRows+"행 (실제 대수 미확인)"
      return kind==="job" ? {...item,pullAnalysis:result,industry:result.industry || (item as {industry?:string}).industry,assignedOwner:result.owner||"미배정",ownerReason:[result.reason,evidence].join(" · ")} :
        {...item,pullAnalysis:result,aiOwner:result.owner,aiOwnerReason:evidence,aiReason:[result.reason,evidence].join(" · "),companyEvidence:result.companyEvidence,departmentEvidence:result.departmentEvidence,newsCompany:result.newsCompany,newsDepartment:result.newsDepartment,newsIndustry:result.industry}
    }catch{return item}
  }))
}
