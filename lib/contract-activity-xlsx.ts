import { strToU8, zipSync } from "fflate"
import type { ActivityView } from "./daily-activity"

const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const packageRels = "http://schemas.openxmlformats.org/package/2006/relationships"
const officeRels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const timeFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
})

function escapeXml(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function buildContractActivityWorkbook(rows: ActivityView[]) {
  const values = [["처리시간 (KST)", "작업", "고객번호", "고객사", "처리자", "결과", "상세 내용 · 실패 사유"]]
  for (const activity of rows) {
    const date = new Date(activity.createdAt)
    values.push([
      Number.isFinite(date.getTime()) ? timeFormat.format(date) : "",
      activity.operation, activity.idCode, activity.companyName, activity.actorName || "-", activity.outcome, activity.reason,
    ])
  }
  const sheets = [{ name: "전체 활동로그", values, widths: [23, 44, 18, 30, 14, 22, 55] }]
  const common = ["처리시간 (KST)", "처리자", "원본 파일", "작업", "목록", "결과"]
  const summary = [[...common, "반영 전", "추가", "수정", "삭제", "제외", "반영 후", "실패 사유", "작업번호"]]
  const details = [[...common, "고객번호", "고객사", "구분", "항목", "변경 전", "변경 후 (실패 시 요청값)", "실패·제외 사유", "작업번호"]]
  function appendAudit(row: ActivityView, time: string) {
    const audit = row.workbook
    if (!audit) return
    const pair = row.pairedDeletion
    const operation = pair ? row.operation : audit.sheetLabel ? `${audit.task} · ${audit.sheetLabel}` : audit.task
    const list = pair ? `${audit.counts ? "" : "요청 기준: "}해지 ${pair.termination}건 · 청구보류 ${pair.hold}건` : audit.list
    const base = [time, row.actorName, audit.filename, operation, list, row.outcome]
    const c = audit.counts
    if (pair || c || !audit.list) {
      const counts = c ? [c.before, c.added, c.updated, c.removed, c.skipped, c.after].map(String) : Array(6).fill("")
      summary.push([...base, ...counts, c ? "" : row.reason, audit.batch])
      return
    }
    for (const change of audit.changes?.length ? audit.changes : [["", "", ""]]) {
      details.push([...base, row.idCode, row.companyName, audit.action, ...change, row.reason, audit.batch])
    }
  }
  rows.forEach((row, index) => {
    const time = values[index + 1][0]
    appendAudit(row, time)
    row.pairedDeletion?.details.forEach(item => appendAudit(item, time))
  })
  sheets.push({ name: "엑셀 반영 요약", values: summary, widths: [23,14,40,44,38,20,12,10,10,10,10,12,50,40] },
    { name: "고객별 변경 내역", values: details, widths: [23,14,40,44,16,20,16,25,12,18,32,32,55,40] })
  return buildWorksheetsXlsx(sheets)
}

type Worksheet = {
  name: string
  values: string[][]
  widths: number[]
  headers?: number[]
  changes?: string[]
  history?: boolean
  wrap?: boolean
  urlColumns?: number[]
}
export type WorkbookHistoryEntry = {
  list: string
  label: string
  comparison?: {
    title: string
    baseline?: string
    details: {
      label: string; code?: string; company?: string; detail?: string
      edits?: [string, string, string][]
      currentStatus?: string
    }[]
  }
  cancellations?: { code: string; company: string; department: string }[]
}

export function buildArchiveWorkbook(sheets: Worksheet[], history: WorkbookHistoryEntry[]) {
  if (!history.length) return buildWorksheetsXlsx(sheets)
  const values = [["업로드 시트", "목록", "변경 구분", "고객번호", "고객사", "부서 · 변경 전후", "다운로드 시점 대조"]]
  for (const { list, label, comparison, cancellations } of history) {
    if (!comparison) throw new Error("변경 이력을 불러오지 못했습니다. 새로고침 후 다시 내려받아 주세요.")
    values.push([label, list, "비교 요약", "", "", comparison.title, ""])
    for (const row of comparison.details) {
      const detail = row.edits?.length
        ? row.edits.map(([field, from, to]) => `${field}: ${from || "(빈칸)"} → ${to || "(빈칸)"}`).join("\n")
        : row.detail ?? ""
      values.push([label, list, row.label, row.code ?? "", row.company ?? "", detail, row.currentStatus ?? ""])
    }
    for (const row of cancellations ?? []) {
      values.push([label, list, "대시보드에서 제거", row.code, row.company, row.department, ""])
    }
  }
  const log = { name: "변경 이력", values, widths: [22, 14, 23, 16, 28, 76, 24], headers: [1], history: true }
  return buildWorksheetsXlsx([sheets[0], log, ...sheets.slice(1)])
}

// The first three styles are shared by all exports (plain, red annotation, header).
const cellStyles = [
  { text: "", fill: "" },
  { text: "CB1534", fill: "" },
  { text: "FFFFFF", fill: "194968" },
  { text: "194968", fill: "E4EFF6" },
  { text: "065F46", fill: "D1FAE5" },
  { text: "1E40AF", fill: "DBEAFE" },
  { text: "9F1239", fill: "FFE4E6" },
  { text: "92400E", fill: "FEF3C7" },
  { text: "475569", fill: "F1F5F9" },
  { text: "", fill: "FFFFFF" },
  { text: "1D4ED8", fill: "FFFFFF" },
]
function workbookStyles() {
  const fonts = cellStyles.map(({ text }, i) =>
    `<font>${text ? `${i === 10 ? "<u/>" : "<b/>"}<color rgb="FF${text}"/>` : ""}<sz val="11"/><name val="맑은 고딕"/></font>`)
  const fills = cellStyles.map(({ fill }, i) => fill
    ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`
    : `<fill><patternFill patternType="${i ? "gray125" : "none"}"/></fill>`)
  const formats = cellStyles.map((_, i) =>
    `<xf numFmtId="0" fontId="${i}" fillId="${i === 1 ? 0 : i}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"${i === 3 || i >= 9 ? ' wrapText="1"' : i >= 4 ? ' horizontal="center"' : ""}/></xf>`)
  return `<styleSheet xmlns="${main}"><fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length}">${formats.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

function historyStyle(row: string[], column: number) {
  if (row[2] === "비교 요약") return 3
  if (column === 2) {
    if (row[2] === "추가") return 4
    if (row[2] === "수정") return 5
    if (row[2] === "파일에서 빠짐") return 6
    if (row[2] === "대시보드에서 제거") return 8
  }
  if (column === 6 && row[6]) return row[6] === "현재 목록에 있음" ? 7 : 8
  return 9
}

// Estimate wrapped lines using the wider cells occupied by Korean text.
function historyRowHeight(row: string[], widths: number[]) {
  const lines = row.map((value, i) => value.split("\n").reduce((total, line) => {
    const width = line.replace(/[^\x00-\x7F]/g, "xx").length
    return total + Math.max(1, Math.ceil(width / (widths[i] - 3)))
  }, 0))
  return Math.min(400, 8 + 18 * Math.max(1, ...lines))
}

function columnName(index: number) {
  let name = ""
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) name = String.fromCharCode(65 + i % 26) + name
  return name
}

export function buildWorksheetsXlsx(sheets: Worksheet[]) {
  const sheetRelationships: Record<string, string> = {}
  const worksheetParts = Object.fromEntries(sheets.map(({ values, widths, changes = [], headers = [], history, wrap, urlColumns }, index) => {
    const alertColumn = columnName(widths.length + 1)
    const hyperlinks: string[] = []
    const targets: string[] = []
    const sheetRows = Array.from({ length: Math.max(values.length, changes.length) }, (_, i) => {
      const n = i + 1
      const cell = (col: string, value: string, style: number) =>
        `<c r="${col}${n}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value || "")}</t></is></c>`
      const row = values[i] || []
      const normal = row.map((value, j) => {
        const column = columnName(j)
        if (headers.includes(n)) return cell(column, value, 2)
        if (urlColumns?.includes(j) && /^https?:\/\//i.test(value)) {
          const id = "rId" + (targets.length + 1)
          const target = escapeXml(value).replace(/"/g, "&quot;")
          targets.push(`<Relationship Id="${id}" Type="${officeRels}/hyperlink" Target="${target}" TargetMode="External"/>`)
          hyperlinks.push(`<hyperlink ref="${column}${n}" r:id="${id}"/>`)
          return cell(column, value, 10)
        }
        return cell(column, value, history ? historyStyle(row, j) : wrap ? 9 : 0)
      }).join("")
      const height = history || wrap ? ` ht="${historyRowHeight(row, widths)}" customHeight="1"` : ""
      return `<row r="${n}"${height}>${normal}${changes[i] ? cell(alertColumn, changes[i], 1) : ""}</row>`
    }).join("")
    const layout = changes.length ? [...widths, 3, 68] : widths
    if (targets.length) {
      sheetRelationships[`xl/worksheets/_rels/sheet${index + 1}.xml.rels`] =
        `<Relationships xmlns="${packageRels}">${targets.join("")}</Relationships>`
    }
    const links = hyperlinks.length ? `<hyperlinks>${hyperlinks.join("")}</hyperlinks>` : ""
    const filter = headers.length > 1 ? "" : `<autoFilter ref="A1:${columnName(widths.length - 1)}${values.length}"/>`
    const xml = `<worksheet xmlns="${main}" xmlns:r="${officeRels}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${layout.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${sheetRows}</sheetData>${filter}${links}</worksheet>`
    return [`xl/worksheets/sheet${index + 1}.xml`, xml]
  }))
  const parts = Object.keys(worksheetParts)
  const files = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${parts.map(part => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${officeRels}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${escapeXml(name).replace(/"/g, "&quot;")}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRels}">${parts.map((part, i) => `<Relationship Id="rId${i + 1}" Type="${officeRels}/worksheet" Target="${part.slice(3)}"/>`).join("")}<Relationship Id="styles" Type="${officeRels}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": workbookStyles(),
    ...worksheetParts,
    ...sheetRelationships,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))
}
