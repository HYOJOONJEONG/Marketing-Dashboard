import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export function queue(path, leaseMs = 480000) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, payload TEXT NOT NULL, token TEXT, until INTEGER DEFAULT 0, result TEXT)')
  return {
    add(kind,url,title) {
      if (!['news','job'].includes(kind) || typeof title !== 'string' || !title.trim() || title.length > 8000 || !/^https?:$/.test(new URL(url).protocol)) throw Error('invalid signal')
      const id = createHash('sha256').update((kind==='job'?'job-v3':kind)+'|'+url).digest('hex')
      db.prepare('INSERT OR IGNORE INTO jobs(id,payload) VALUES (?,?)').run(id,JSON.stringify({kind,url,title}))
      return id
    },
    title(id){const row=db.prepare('SELECT payload FROM jobs WHERE id=?').get(id);return row && JSON.parse(row.payload).title},
    claim() {
      const now=Date.now()
      const row=db.prepare('UPDATE jobs SET token=?,until=? WHERE id=(SELECT id FROM jobs WHERE result IS NULL AND until<=? ORDER BY rowid LIMIT 1) RETURNING id,token,payload').get(randomUUID(),now+leaseMs,now)
      return row && {...row,payload:JSON.parse(row.payload)}
    },
    finish(id,token,result) {
      return !!db.prepare('UPDATE jobs SET result=COALESCE(result,?) WHERE id=? AND token=?').run(JSON.stringify(result),id,token).changes
    },
    result(id) { return JSON.parse(db.prepare('SELECT result FROM jobs WHERE id=?').get(id)?.result ?? 'null') },
    close(){db.close()}
  }
}
const read = name => JSON.parse(readFileSync(new URL('../../data/'+name,import.meta.url),'utf8'))
export function matcher() {
  let crm = {records:[]}
  try { crm=JSON.parse(read('.sales-watch-local-store.json').kv_store.sales_watch_crm_snapshot.value) }
  catch { console.warn('Local CRM snapshot unavailable; CRM matches will be omitted.') }
  const a=read('type-analysis-source.json')
  const owners=new Map()
  for(const r of [...a.newReplacement.records,...a.terminationType.records]){
    const owner=r.recommender || r.manager, date=r.date || r.receiptDate || ''
    if(owner && (!owners.has(r.companyName)||date>owners.get(r.companyName).date)) owners.set(r.companyName,{owner,date})
  }
  return (title,{company,department,owner:suggestedOwner,industry:suggestedIndustry,reason})=>{
    const digitalAssetSignal=/디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(title)
    const allowedOwners=['이상철','신무길','이홍민','정효준','조홍희','정진영','박혜리']
    if(!company || !title.includes(company)) return {owner:suggestedIndustry==='일반기업'?'이홍민':digitalAssetSignal?'정효준':allowedOwners.includes(suggestedOwner)?suggestedOwner:null,industry:suggestedIndustry==='일반기업'?'일반기업':digitalAssetSignal?'디지털자산':suggestedIndustry||null,terminalCount:null,reason}
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    const rows=crm.records.filter(r=>normalize(r.company)===normalize(company) && normalize(r.department)===normalize(department) && department && normalize(title).includes(normalize(department)) && r.product==='단말기' && r.customerCategory==='계약')
    return {company,department:rows.length?department:null,owner:suggestedIndustry==='일반기업'?'이홍민':digitalAssetSignal?'정효준':owners.get(company)?.owner??(allowedOwners.includes(suggestedOwner)?suggestedOwner:null),industry:suggestedIndustry==='일반기업'?'일반기업':digitalAssetSignal?'디지털자산':suggestedIndustry||null,registeredRows:rows.length?rows.reduce((n,r)=>n+r.recordCount,0):null,terminalCount:null,reason}
  }
}
