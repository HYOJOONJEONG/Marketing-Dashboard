import { Unzip, UnzipInflate } from "fflate"
import type { SalesWatchCrmRecord } from "@/lib/shared-db-store"

type CRMResult = { sourceRowCount: number; quantitySource: "explicit" | "row-count"; records: SalesWatchCrmRecord[] }
type WorkerReply = { ok?: boolean; result?: CRMResult; rows?: number; error?: string }

function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
    if (code[0] === "#") {
      const number = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return Number.isFinite(number) ? String.fromCodePoint(number) : entity
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[code.toLowerCase()] || entity
  })
}

function getAttribute(attributes: string, name: string) {
  return attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] || ""
}

function streamFiles(bytes: Uint8Array, wanted: Set<string>, onChunk: (name: string, chunk: Uint8Array, final: boolean) => void) {
  const unzip = new Unzip((file) => {
    if (!wanted.has(file.name)) { void file.terminate(); return }
    file.ondata = (error, chunk, final) => {
      if (error) throw error
      onChunk(file.name, chunk, final)
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  unzip.push(bytes, true)
}

function collectSmallFiles(bytes: Uint8Array, wanted: Set<string>) {
  const outputs = new Map<string, string>()
  const decoders = new Map<string, TextDecoder>()
  for (const name of wanted) { outputs.set(name, ""); decoders.set(name, new TextDecoder("utf-8")) }
  streamFiles(bytes, wanted, (name, chunk, final) => {
    const decoder = decoders.get(name)!
    outputs.set(name, outputs.get(name)! + decoder.decode(chunk, { stream: !final }))
  })
  return outputs
}

function getSheetPath(workbook: string, relationships: string) {
  const relationId = workbook.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1]
  if (!relationId) throw new Error("엑셀 시트를 찾지 못했습니다.")
  const relation = Array.from(relationships.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)).find((match) => getAttribute(match[1], "Id") === relationId)
  const target = relation ? getAttribute(relation[1], "Target") : ""
  if (!target) throw new Error("엑셀 시트 경로를 확인하지 못했습니다.")
  return target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`
}

function readSharedStrings(xml: string) {
  const output: string[] = []
  for (const match of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const text = Array.from(match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((part) => decodeEntities(part[1])).join("")
    output.push(text)
  }
  return output
}

function columnIndex(reference: string) {
  const letters = reference.match(/^[A-Z]+/)?.[0] || "A"
  return [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1
}

function rowValues(xml: string, sharedStrings: string[]) {
  const values: string[] = []
  for (const cell of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\s*\/>/g)) {
    const attributes = cell[1] || cell[3] || ""
    const content = cell[2] || ""
    const type = getAttribute(attributes, "t")
    const index = columnIndex(getAttribute(attributes, "r"))
    const raw = content.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] || ""
    const value = type === "s"
      ? sharedStrings[Number(raw)] || ""
      : type === "inlineStr"
        ? Array.from(content.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((part) => decodeEntities(part[1])).join("")
        : decodeEntities(raw)
    values[index] = value.trim()
  }
  return values
}

function normalized(value: string) {
  return value.toLocaleLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
}

function parseSheet(bytes: Uint8Array, sheetPath: string, sharedStrings: string[]) {
  const grouped = new Map<string, SalesWatchCrmRecord>()
  const decoder = new TextDecoder("utf-8")
  let carry = ""
  let headerColumns: { product: number; customerCategory: number; industry: number; company: number; department: number; quantity: number } | null = null
  let sourceRowCount = 0
  let rowsRead = 0
  let errorMessage = ""

  streamFiles(bytes, new Set([sheetPath]), (_name, chunk, final) => {
    carry += decoder.decode(chunk, { stream: !final })
    let end = carry.indexOf("</row>")
    while (end >= 0) {
      const start = carry.lastIndexOf("<row", end)
      if (start < 0) { carry = carry.slice(end + 6); end = carry.indexOf("</row>"); continue }
      const rowXml = carry.slice(start, end + 6)
      carry = carry.slice(end + 6)
      rowsRead++
      if (rowsRead % 100_000 === 0) (self as unknown as Worker).postMessage({ rows: rowsRead } satisfies WorkerReply)
      const values = rowValues(rowXml, sharedStrings)
      if (!headerColumns) {
        if (values.filter(Boolean).length < 3) { end = carry.indexOf("</row>"); continue }
        const headers = values.map((value) => value.replace(/\s+/g, "").toLocaleLowerCase())
        const find = (pattern: RegExp) => headers.findIndex((value) => pattern.test(value))
        headerColumns = { product: find(/상품명/), customerCategory: find(/고객구분/), industry: find(/업종/), company: find(/고객명|회사명|고객사/), department: find(/사용자부서|부서명|부서/), quantity: find(/수량|대수|단말기수|개수/) }
        if ([headerColumns.industry, headerColumns.company, headerColumns.department].some((index) => index < 0)) errorMessage = "필수 컬럼(업종, 고객명, 사용자부서)을 확인해주세요."
        end = carry.indexOf("</row>")
        continue
      }
      if (errorMessage) { end = carry.indexOf("</row>"); continue }
      const columns = headerColumns as NonNullable<typeof headerColumns>
      const { product, customerCategory, industry, company, department, quantity } = columns
      const companyName = String(values[company] || "").trim()
      if (companyName) {
        const quantityValue = quantity >= 0 ? Number(String(values[quantity] || "").replace(/,/g, "")) : NaN
        const recordCount = Number.isFinite(quantityValue) && quantityValue > 0 ? Math.floor(quantityValue) : 1
        const row: SalesWatchCrmRecord = {
          company: companyName,
          department: String(values[department] || "").trim(),
          industry: String(values[industry] || "").trim(),
          customerCategory: String(values[customerCategory] || "").trim(),
          product: String(values[product] || "").trim(),
          recordCount,
        }
        sourceRowCount += recordCount
        const key = [row.company, row.department, row.industry, row.customerCategory, row.product].map(normalized).join("|")
        const prior = grouped.get(key)
        if (prior) prior.recordCount += recordCount
        else grouped.set(key, row)
      }
      end = carry.indexOf("</row>")
    }
  })

  if (errorMessage) throw new Error(errorMessage)
  const finalColumns = headerColumns as { product: number; customerCategory: number; industry: number; company: number; department: number; quantity: number } | null
  if (!finalColumns) throw new Error("컬럼 제목 행을 찾지 못했습니다.")
  if (!sourceRowCount) throw new Error("저장할 CRM 행을 찾지 못했습니다.")
  return { sourceRowCount, quantitySource: finalColumns.quantity >= 0 ? "explicit" as const : "row-count" as const, records: [...grouped.values()] }
}

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const bytes = new Uint8Array(event.data)
    const metadata = collectSmallFiles(bytes, new Set(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"]))
    const workbook = metadata.get("xl/workbook.xml") || ""
    const relationships = metadata.get("xl/_rels/workbook.xml.rels") || ""
    if (!workbook || !relationships) throw new Error(".xlsx 파일이 아니거나 통합문서를 읽지 못했습니다.")
    const sheetPath = getSheetPath(workbook, relationships)
    const sharedStrings = readSharedStrings(metadata.get("xl/sharedStrings.xml") || "")
    const result = parseSheet(bytes, sheetPath, sharedStrings)
    ;(self as unknown as Worker).postMessage({ ok: true, result } satisfies WorkerReply)
  } catch (error) {
    ;(self as unknown as Worker).postMessage({ ok: false, error: error instanceof Error ? error.message : "CRM 엑셀을 읽지 못했습니다." } satisfies WorkerReply)
  }
}
