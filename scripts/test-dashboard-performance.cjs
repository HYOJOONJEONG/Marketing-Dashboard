const assert = require("node:assert/strict")
const test = require("node:test")
const fs = require("node:fs")
const ts = require("typescript")
const Module = require("node:module")
const { JSDOM } = require("jsdom")
const dom = new JSDOM('<main id="root"></main>', { url: "https://example.test/" })
for (const key of ["window", "document", "HTMLElement", "Element", "MutationObserver", "HTMLTableElement"]) global[key] = dom.window[key]
global.IS_REACT_ACT_ENVIRONMENT = true
const React = require("react")
const { createRoot } = require("react-dom/client")

const load = Module._load
const reads = []
const stubs = {
  "@/components/ui/dialog": { Dialog: () => null },
  "@/lib/auth/session": { resolveRequestSession: () => ({ user: { id: "viewer" }, state: {} }) },
  "@/lib/auth/store": { listPresenceUsers: () => [{ userId: "demo", status: "offline", sessionId: "omit" }] },
  "@/lib/auth/permissions": { buildPermissionIndex: () => ({}), hasPermission: () => false },
  "@/lib/daily-activity": { dailyActivityRows: () => [] },
  "@/lib/daily-save": {},
  "@/lib/workbook-audit": {},
  "@/lib/shared-db-store": {
    readDailyJournal: async () => { reads.push("journal"); return [] },
    readWorkbookAudits: async () => { reads.push("audit"); return [] },
  },
}
Module._load = function (name, ...args) { return stubs[name] || load.call(this, name, ...args) }
require.extensions[".ts"] = require.extensions[".tsx"] = (m, filename) =>
  m._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, filename)

const { OptionDashboardPage } = require("../components/option-dashboard/OptionDashboardPage")
const { MobileTableEnhancer } = require("../components/mobile-table-enhancer")
const { GET } = require("../app/api/presence/snapshot/route")
const click = el => React.act(async () => el.click())
const change = (input, value) => React.act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, value)
  input.dispatchEvent(new window.Event("input", { bubbles: true }))
})
const button = text => [...document.querySelectorAll("button")].find(b => b.textContent.startsWith(text))

test("people-only snapshot skips both activity stores; activity tab still reads them", async () => {
  const people = await (await GET({ url: "https://example.test/?list=people" })).json()
  assert.deepEqual(people.presenceUsers, [{ userId: "demo", status: "offline" }])
  const online = await (await GET({ url: "https://example.test/?list=online" })).json()
  assert.deepEqual(online.onlineUsers, [])
  assert.deepEqual(reads, [])
  const all = await (await GET({ url: "https://example.test/" })).json()
  assert.deepEqual(all.dailyActivities, [])
  assert.deepEqual(reads.sort(), ["audit", "journal"])
})

test("one read per option visit, local tabs/search, full duplicate checks, refresh and retry", async () => {
  const categories = ["BOND", "INDEX", "LME", "STOCK", "SOFR", "SIGNAGE", "M365"].map((code,i) =>
    ({ category_code: code, category_name_ko: code, display_order: i, count_value: 100 }))
  const records = categories.flatMap(cat => Array.from({ length: 100 }, (_, i) => ({
    ...cat, record_id: cat.category_code + i, user_id: "E" + (100000 + i), company_name: "Demo", department: "Team-" + i,
  })))
  const calls = []
  let fail = false
  global.fetch = async (url, init) => {
    calls.push(init.method || "GET")
    if (init.method === "POST") return Response.json({ ok: true })
    assert.equal(init.cache, "no-store")
    assert.match(url, /readOnly=1/)
    if (fail) return new Response(null, { status: 503 })
    return Response.json({ cards: categories, categories, records })
  }
  const root = createRoot(document.querySelector("#root"))
  try {
    await React.act(async () => root.render(React.createElement(OptionDashboardPage)))
    for (const cat of categories) {
      await click(button(cat.category_code))
      assert.equal(document.querySelectorAll("tbody tr").length, 60)
    }
    await click(button("전체 보기"))
    assert.equal(document.querySelectorAll("tbody tr").length, 100)
    await change(document.querySelector("input[aria-label*='검색']"), "Team-99")
    assert.equal(document.querySelectorAll("tbody tr").length, 1)
    assert.match(document.querySelector("tbody").textContent, /Team-99/)
    await change(document.querySelector("input[placeholder='회사명']"), "Demo")
    await change(document.querySelector("input[placeholder='사용자ID']"), "E100000")
    await click(button("등록&저장"))
    assert.match(document.body.textContent, /중복된 사용자ID/)
    assert.deepEqual(calls, ["GET"])
    await change(document.querySelector("input[placeholder='사용자ID']"), "E999999")
    await click(button("등록&저장"))
    assert.deepEqual(calls, ["GET", "POST", "GET"])
    fail = true
    await click(document.querySelector("button[aria-label='옵션 새로고침']"))
    assert.match(document.querySelector("[role=alert]").textContent, /직전 조회/)
    assert.equal(button("등록&저장").matches(":disabled"), true)
    fail = false
    await click(button("다시 조회"))
    assert.equal(document.querySelector("[role=alert]"), null)
  } finally {
    await React.act(async () => root.unmount())
  }
})

test("mobile labels run only on small screens and only for affected tables", async () => {
  const media = new window.EventTarget()
  window.matchMedia = () => media
  const queue = []
  window.requestAnimationFrame = fn => queue.push(fn)
  window.cancelAnimationFrame = () => {}
  const root = createRoot(document.querySelector("#root"))
  const table = document.createElement("table")
  table.innerHTML = "<thead><tr><th>항목</th></tr></thead><tbody><tr><td>예시</td></tr></tbody>"
  const sibling = table.cloneNode(true)
  const status = document.createElement("div")
  document.body.append(table, sibling, status)
  try {
    await React.act(async () => root.render(React.createElement(MobileTableEnhancer)))
    assert.equal(queue.length, 0)
    media.matches = true
    media.dispatchEvent(new window.Event("change"))
    queue.shift()()
    const cell = table.querySelector("td")
    assert.equal(cell.dataset.mobileLabel, "항목")
    let scans = 0
    const find = sibling.querySelectorAll.bind(sibling)
    sibling.querySelectorAll = (...args) => { scans++; return find(...args) }
    status.textContent = "updated"
    await Promise.resolve()
    assert.equal(queue.length, 0)
    cell.textContent = ""
    await Promise.resolve()
    queue.shift()()
    assert.equal(cell.dataset.mobileEmpty, "true")
    assert.equal(scans, 0)
  } finally {
    await React.act(async () => root.unmount())
    table.remove()
    sibling.remove()
    status.remove()
  }
})
