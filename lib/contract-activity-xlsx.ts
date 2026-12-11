import { strToU8, zipSync } from "fflate"
import type { ActivityLogRecord } from "@/lib/auth/model"
import { contractActivityDisplay } from "./daily-activity"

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

export function buildContractActivityWorkbook(rows: ActivityLogRecord[]) {
  const values = [["처리시간 (KST)", "작업", "고객번호", "고객사", "처리자", "결과", "실패 사유"]]
  for (const row of rows) {
    const activity = contractActivityDisplay(row)
    if (!activity) continue
    const date = new Date(row.createdAt)
    values.push([
      Number.isFinite(date.getTime()) ? timeFormat.format(date) : "",
      activity.operation, activity.idCode, activity.companyName, row.actorName, activity.outcome, activity.reason,
    ])
  }
  return buildWorksheetsXlsx([{ name: "계약 활동로그", values, widths: [23, 18, 18, 30, 14, 22, 55] }])
}

export function buildWorksheetsXlsx(sheets: { name: string; values: string[][]; widths: number[] }[]) {
  const worksheetParts = Object.fromEntries(sheets.map(({ values, widths }, index) => {
  // Inline strings preserve leading zeroes and keep user-entered text from becoming Excel formulas.
  const sheetRows = values.map((cells, index) => {
    const n = index + 1
    return `<row r="${n}">${cells.map((value, column) =>
      `<c r="${String.fromCharCode(65 + column)}${n}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value || "")}</t></is></c>`,
    ).join("")}</row>`
  }).join("")
    const xml = `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${String.fromCharCode(64 + widths.length)}${values.length}"/></worksheet>`
    return [`xl/worksheets/sheet${index + 1}.xml`, xml]
  }))
  const parts = Object.keys(worksheetParts)
  const files = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${parts.map(part => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${officeRels}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${escapeXml(name).replace(/"/g, "&quot;")}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRels}">${parts.map((part, i) => `<Relationship Id="rId${i + 1}" Type="${officeRels}/worksheet" Target="${part.slice(3)}"/>`).join("")}</Relationships>`,
    ...worksheetParts,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))
}
