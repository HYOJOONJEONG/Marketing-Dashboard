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
  const sheets = [{ name: "전체 활동로그", values, widths: [23, 22, 18, 30, 14, 22, 55] }]
  const common = ["처리시간 (KST)", "처리자", "원본 파일", "작업", "목록", "결과"]
  const summary = [[...common, "반영 전", "추가", "수정", "삭제", "제외", "반영 후", "실패 사유", "작업번호"]]
  const details = [[...common, "고객번호", "고객사", "구분", "항목", "변경 전", "변경 후 (실패 시 요청값)", "실패·제외 사유", "작업번호"]]
  rows.forEach((row, index) => {
    const audit = row.workbook
    if (!audit) return
    const base = [values[index + 1][0], row.actorName, audit.filename, audit.task, audit.list, row.outcome]
    const c = audit.counts
    if (c || !audit.list) {
      const counts = c ? [c.before, c.added, c.updated, c.removed, c.skipped, c.after].map(String) : Array(6).fill("")
      summary.push([...base, ...counts, c ? "" : row.reason, audit.batch])
      return
    }
    for (const change of audit.changes?.length ? audit.changes : [["", "", ""]]) {
      details.push([...base, row.idCode, row.companyName, audit.action, ...change, row.reason, audit.batch])
    }
  })
  sheets.push({ name: "엑셀 반영 요약", values: summary, widths: [23,14,40,16,16,20,12,10,10,10,10,12,50,40] },
    { name: "고객별 변경 내역", values: details, widths: [23,14,40,16,16,20,16,25,12,18,32,32,55,40] })
  return buildWorksheetsXlsx(sheets)
}

type Worksheet = { name: string; values: string[][]; widths: number[]; headers?: number[]; changes?: string[] }
export type WorkbookHistoryEntry = {
  list: string
  label: string
  comparison?: { title: string; details: { label: string; code?: string; company?: string; detail?: string }[] }
  cancellations?: { code: string; company: string; department: string }[]
}

export function buildArchiveWorkbook(sheets: Worksheet[], history: WorkbookHistoryEntry[]) {
  if (!history.length) return buildWorksheetsXlsx(sheets)
  const values = [["업로드 시트", "목록", "변경 구분", "고객번호", "고객사", "부서 · 변경 전후"]]
  for (const { list, label, comparison, cancellations } of history) {
    if (!comparison) throw new Error("변경 이력을 불러오지 못했습니다. 새로고침 후 다시 내려받아 주세요.")
    values.push([label, list, "비교 요약", "", "", comparison.title])
    for (const row of comparison.details) {
      values.push([label, list, row.label, row.code ?? "", row.company ?? "", row.detail ?? ""])
    }
    for (const row of cancellations ?? []) {
      values.push([label, list, "대시보드에서 제거", row.code, row.company, row.department])
    }
  }
  const log = { name: "변경 이력", values, widths: [22, 14, 24, 16, 30, 90], headers: [1] }
  return buildWorksheetsXlsx([sheets[0], log, ...sheets.slice(1)])
}

export function buildWorksheetsXlsx(sheets: Worksheet[]) {
  const worksheetParts = Object.fromEntries(sheets.map(({ values, widths, changes = [], headers = [] }, index) => {
    const alertColumn = String.fromCharCode(66 + widths.length)
    const sheetRows = Array.from({ length: Math.max(values.length, changes.length) }, (_, i) => {
      const n = i + 1
      const cell = (col: string, value: string, style: number) =>
        `<c r="${col}${n}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value || "")}</t></is></c>`
      const normal = (values[i] || []).map((value, j) => cell(String.fromCharCode(65 + j), value, headers.includes(n) ? 2 : 0)).join("")
      return `<row r="${n}">${normal}${changes[i] ? cell(alertColumn, changes[i], 1) : ""}</row>`
    }).join("")
    const layout = changes.length ? [...widths, 3, 68] : widths
    const xml = `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${layout.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${sheetRows}</sheetData>${headers.length > 1 ? "" : `<autoFilter ref="A1:${String.fromCharCode(64 + widths.length)}${values.length}"/>`}</worksheet>`
    return [`xl/worksheets/sheet${index + 1}.xml`, xml]
  }))
  const parts = Object.keys(worksheetParts)
  const files = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${parts.map(part => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${officeRels}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${escapeXml(name).replace(/"/g, "&quot;")}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRels}">${parts.map((part, i) => `<Relationship Id="rId${i + 1}" Type="${officeRels}/worksheet" Target="${part.slice(3)}"/>`).join("")}<Relationship Id="styles" Type="${officeRels}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${main}"><fonts count="3"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><color rgb="FFCB1534"/><sz val="11"/><name val="맑은 고딕"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF194968"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...worksheetParts,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))
}
