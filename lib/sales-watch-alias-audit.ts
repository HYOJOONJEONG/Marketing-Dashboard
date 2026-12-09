
import {buildSalesWatchCrmIndex,createCrmCompanyLookup,crmCompanyKey,crmKey} from "./sales-watch-crm-index"
import {companyAliasCandidates} from "./sales-watch-company-aliases"
import type {SalesWatchCrmRecord} from "./shared-db-store"

export function auditCompanyAliases(records: SalesWatchCrmRecord[]) {
  const index=buildSalesWatchCrmIndex(records)
  const lookup=createCrmCompanyLookup(index)
  const names=[...new Set(records.map(row=>row.company))]
  const missingOriginalNames=names.filter(name=>crmCompanyKey(name).length>=2 && !lookup(name))
  const changed = names.map(name=>{
    const company=lookup(name)
    const variants=companyAliasCandidates(name)
    const accepted=variants.filter(alias=>lookup(alias)===company)
    const withheld=variants.filter(alias=>company && lookup(alias)!==company)
    return {source:name,company:company?.name ?? null,aliases:[...new Set(accepted)].filter(alias=>crmKey(alias)!==crmKey(name)),withheld}
  })
  const uniqueKeys=new Set(index.companies.flatMap(company=>company.keys))
  const excluded=names.filter(name=>crmCompanyKey(name).length<2)
  const sourceTotal=records.filter(row=>crmKey(row.product)==="단말기" && crmKey(row.customerCategory)==="계약" && crmCompanyKey(row.company).length>=2).reduce((sum,row)=>sum+row.recordCount,0)
  const indexTotal=index.companies.reduce((sum,company)=>sum+company.total,0)
  return {
    version:index.version,sourceCompanyCount:names.length,indexCompanyCount:index.companies.length,
    aliasKeyCount:uniqueKeys.size,changedCompanyCount:changed.filter(row=>row.aliases.length>0).length,
    missingOriginalNames,excluded,sourceTotal,indexTotal,totalsPreserved:sourceTotal===indexTotal,
    changed:changed.filter(row=>row.aliases.length>0 || row.withheld.length>0),
  }
}
