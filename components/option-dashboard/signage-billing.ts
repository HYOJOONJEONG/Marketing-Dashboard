// Legacy signage rows share one free-text field. Never write this projection back.
const monthPrefix = /^(?:청구월\s*[:：]?\s*)?((?:20\d{2}|\d{2})\s*(?:년|[-./])\s*(?:0?[1-9]|1[0-2])(?:\s*월|(?![\d,.원만])))(?=$|[\s(/,·:：-]|부터)/
const compactMonth = /^(20\d{2})(0[1-9]|1[0-2])$/
const price = /(?<![\d,.])([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(만원|원|(?=\/\s*(?:월|년|연|분기)))(?:\s*\/\s*(?:월|년|연|분기))?/
const standalonePrice = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d{4,}))(?=$|\s*\(|\s+[가-힣a-zA-Z])/

function parseCharge(text: string) {
  const match = price.exec(text) ?? standalonePrice.exec(text)
  if (!match) return { before: text, amount: "", after: "", value: null }
  const value = Number(match[1].replaceAll(",", "")) * (match[2] === "만원" ? 10000 : 1)
  return {
    before: text.slice(0, match.index).trim().replace(/[:：]$/, "").trim(),
    amount: match[0].trim(),
    after: text.slice(match.index + match[0].length).trim(),
    value: Number.isFinite(value) ? value : null,
  }
}

export function parseSignageBilling(raw: string | undefined) {
  const text = String(raw ?? "").trim()
  const prefix = monthPrefix.exec(text)
  const date = prefix?.[1].match(/^(\d+)\D+(\d+)/) ?? compactMonth.exec(text)
  const year = date ? Number(date[1]) + (date[1].length === 2 ? 2000 : 0) : 0
  const month = date ? Number(date[2]) : 0
  const rest = prefix ? text.slice(prefix[0].length).replace(/^\s*[/,·:：]?\s*/, "") : date ? "" : text

  // Keep each unit price and multi-unit quote with its own label, not a computed total.
  const charges = rest.split(/\r?\n|\s+(?=(?:\d+\s*대|[\w가-힣]+)\s*[:：])/)
    .map(part => part.trim()).filter(Boolean).map(parseCharge)
  return {
    monthKey: date ? year * 100 + month : null,
    monthLabel: date ? String(year).slice(-2) + "년 " + month + "월" : "",
    charges,
    firstPrice: charges.find(item => item.value !== null)?.value ?? null,
  }
}
