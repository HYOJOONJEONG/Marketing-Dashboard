import { Unzip, UnzipInflate } from "fflate"

export const archiveKinds = ["contracts", "termination", "hold"] as const
export type ArchiveKind = typeof archiveKinds[number]
export type ArchiveRow = {
  code: string; company: string; department: string; industry: string; month: string
  owner: string; status: string; replacement: string; note: string
  receivedDate?: string; endDate?: string; penalty?: string
}
export type ImportSheets = Partial<Record<ArchiveKind, ArchiveRow[]>>
export type ContractSnapshot = {
  id: string; at: string; filename: string; actor: string
  updatedAt?: string; updatedBy?: string; deletedAt?: string; deletedBy?: string
  counts: Record<ArchiveKind, number>; sources: Record<ArchiveKind, "excel" | "dashboard">
  sheets: Record<ArchiveKind, ArchiveRow[]>
}
export type SnapshotSummary = Omit<ContractSnapshot, "sheets">
export const snapshotSummary = ({ sheets: _sheets, ...summary }: ContractSnapshot): SnapshotSummary => summary

const text = (value: unknown) => String(value ?? "").trim()
export const contractCode = (value: unknown) => text(value).replace(/\s/g, "").toUpperCase()
const normalize = (value: unknown) => text(value).replace(/\s/g, "").toLowerCase()
const invalid = (message: string): never => { throw new Error(message) }

function readParts(bytes: Uint8Array, wanted: Set<string>) {
  const parts = new Map<string, string>()
  let size = 0
  const stream = new Unzip(file => {
    if (!wanted.has(file.name)) return
    const decoder = new TextDecoder()
    let content = ""
    file.ondata = (error, chunk, final) => {
      if (error) throw error
      size += chunk.length
      if (size > 12 * 1024 * 1024) invalid("엑셀 데이터가 너무 큽니다.")
      content += decoder.decode(chunk, { stream: !final })
      if (final) parts.set(file.name, content)
    }
    file.start()
  })
  stream.register(UnzipInflate)
  stream.push(bytes, true)
  return parts
}

function xmlText(s: string) {
  return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key: string) => {
    if (key[0] !== "#") return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[key] || entity
    const n = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    return n <= 0x10ffff ? String.fromCodePoint(n) : entity
  })
}
const attr = (s: string, key: string) => s.match(new RegExp(`(?:^|\\s)${key}="([^"]*)"`))?.[1] ?? ""
const rich = (s: string) => Array.from(s.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g), m => xmlText(m[1])).join("")

function cellRows(xml: string, shared: string[]) {
  return Array.from(xml.matchAll(/<row\b([^>]*?)(?<!\/)>([\s\S]*?)<\/row>/g), row => {
    const cells = new Map<string, string>()
    for (const cell of row[2].matchAll(/<c\b([^>]*?)(?<!\/)>([\s\S]*?)<\/c>/g)) {
      const column = attr(cell[1], "r").match(/^[A-Z]+/)?.[0]
      if (!column) continue
      const type = attr(cell[1], "t")
      const raw = cell[2].match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? ""
      if (type === "e") continue
      const value = (type === "inlineStr" ? rich(cell[2]) : type === "s" && raw ? shared[Number(raw)] ?? "" : xmlText(raw)).trim()
      if (value) cells.set(column, value)
    }
    return { number: Number(attr(row[1], "r")), cells }
  })
}

export function parseContractWorkbook(bytes: Uint8Array): ImportSheets {
  const metadata = readParts(bytes, new Set(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"]))
  const workbook = metadata.get("xl/workbook.xml") ?? ""
  const rels = metadata.get("xl/_rels/workbook.xml.rels") ?? ""
  if (!workbook || !rels) invalid("Excel 통합문서(.xlsx 또는 .xlsm)를 확인해주세요.")
  const targets = new Map(Array.from(rels.matchAll(/<Relationship\b([^>]*)>/g), m => [attr(m[1], "Id"), attr(m[1], "Target")]))
  const sheetPaths = new Map<ArchiveKind, string>()
  for (const sheet of workbook.matchAll(/<sheet\b([^>]*)>/g)) {
    const name = normalize(xmlText(attr(sheet[1], "name")))
    const kind = ["신규계약", "신규계약리스트"].includes(name) ? "contracts" : ["해지", "해지리스트"].includes(name) ? "termination" : ["청구보류", "청구보류리스트"].includes(name) ? "hold" : null
    if (!kind || ["hidden", "veryHidden"].includes(attr(sheet[1], "state"))) continue
    const target = targets.get(attr(sheet[1], "r:id")) ?? ""
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path) || sheetPaths.has(kind)) invalid("시트 이름이나 경로가 중복되었거나 올바르지 않습니다.")
    sheetPaths.set(kind, path)
  }
  if (!sheetPaths.size) invalid("신규계약리스트, 해지리스트 또는 청구보류리스트 시트를 찾을 수 없습니다.")
  const sheets = readParts(bytes, new Set(sheetPaths.values()))
  const shared = Array.from((metadata.get("xl/sharedStrings.xml") ?? "").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g), m => rich(m[1]))
  const output: ImportSheets = {}
  for (const [kind, path] of sheetPaths) {
    const xml = sheets.get(path)
    if (!xml) return invalid("엑셀 시트를 읽을 수 없습니다.")
    const rows = cellRows(xml, shared)
    const headerIndex = rows.findIndex(({ cells }) => [...cells.values()].some(v => /^(회사명|고객사)$/.test(normalize(v))) && [...cells.values()].some(v => /^(id|아이디|고객번호)$/.test(normalize(v))))
    if (headerIndex < 0) invalid(`${kind === "contracts" ? "신규계약" : kind === "termination" ? "해지" : "청구보류"} 시트에서 회사명과 ID 열을 찾을 수 없습니다.`)
    const header = rows[headerIndex]
    const column = (names: string[], cells = header.cells) => [...cells].find(([, value]) => names.includes(normalize(value)))?.[0] ?? ""
    const sub = rows[headerIndex + 1]
    const subHeader = sub && (column(["회수", "미회수"], sub.cells) && !sub.cells.get(column(["id", "아이디", "고객번호"]))) ? sub : undefined
    const received = column(["계약서회수"]) || (subHeader ? column(["회수"], subHeader.cells) : "")
    const missing = column(["계약서미회수"]) || (subHeader ? column(["미회수"], subHeader.cells) : "")
    const seen = new Set<string>()
    const imported: ArchiveRow[] = []
    for (const { number, cells } of rows.slice(headerIndex + (subHeader ? 2 : 1))) {
      const val = (...headers: string[]) => (cells.get(column(headers)) ?? "").slice(0, 300)
      const company = val("회사명", "고객사")
      const code = contractCode(val("id", "아이디", "고객번호"))
      if (!code && !company) continue
      if (!code || !company || !/^[A-Z0-9-]{1,40}$/.test(code)) invalid(`${kind} 시트 ${number}행의 회사명과 고객번호를 확인해주세요.`)
      if (seen.has(code)) invalid(`${number}행: 같은 시트에 고객번호 ${code}가 두 번 있습니다.`)
      seen.add(code)
      const marked = (key: string) => /^(o|○|ㅇ|✓|✔|1|true|예|회수|미회수)$/i.test(cells.get(key) ?? "")
      if (marked(received) && marked(missing)) invalid(`${number}행: ${code}의 회수·미회수가 모두 표시되어 있습니다.`)
      imported.push({
        code, company, department: val("부서", "고객부서"), industry: val("업종"),
        month: val("계약월", "해지월", "해지일", "보류시작월", "시작월", "시작일", "계약월·일자"),
        owner: val("권유자", "담당자"), status: marked(received) ? "회수" : marked(missing) ? "미회수" : val("계약서상태", "상태"),
        replacement: val("대체여부"), note: val("비고", "해지사유", "보류사유"),
        receivedDate: val("접수일"), endDate: val("종료일", "종료월"), penalty: val("위약금"),
      })
    }
    output[kind] = imported
  }
  return output
}
