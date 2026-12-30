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
  "next/navigation": { useRouter: () => ({}) },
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

stubs["@/lib/termination-reasons"] = require("../lib/termination-reasons")
stubs["@/lib/industry-groups"] = require("../lib/industry-groups")
const { buildPersonalDashboardData } = require("../lib/personal-dashboard")
const { TypeAnalysisDashboard } = require("../components/type-analysis/type-analysis-dashboard")
const { DashboardNavigation } = require("../components/dashboard-navigation")
const { ReportReadonlyBoundary } = require("../components/report-readonly-boundary")
const { OptionDashboardPage } = require("../components/option-dashboard/OptionDashboardPage")
const { OptionHistory } = require("../components/option-dashboard/OptionHistory")
const { PersonalDashboard } = require("../components/me/personal-dashboard")
const { parseSignageBilling } = require("../components/option-dashboard/signage-billing")
const { ContractListOverview } = require("../components/contract-list-overview")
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

test("personal contracts and monthly counts require the named recommender, not the uploader or a stale owner ID", () => {
  const user = { id: "me", name: "내이름", assignedIndustries: ["국내은행"] }
  const input = { collection: { integrated: [{ id: "wrong-list", industry: "국내은행", status: "미회수" }] }, contracts: [
    { id: "mine", recommender: " 내이름 ", createdBy: "other", contractMonth: "27년 1월", documentStatus: "회수" },
    { id: "team", recommender: "다른이름", createdBy: "me", contractMonth: "27년 1월" },
    { id: "changed", recommender: "다른이름", recommenderUserId: "me", contractMonth: "27년 2월" },
    { id: "unassigned", recommender: "", createdBy: "me", recommenderUserId: "me", contractMonth: "27년 2월" },
    { id: "similar", recommender: "내이름2", contractMonth: "27년 2월" },
    { id: "pending", recommender: "내이름", industry: "보험", contractMonth: "27년 1월", documentStatus: "미회수" },
    { id: "unknown", recommender: "내이름", contractMonth: "26년 12월" },
  ] }
  const before = structuredClone(input)
  const result = buildPersonalDashboardData(user, input)
  assert.deepEqual(result.myContracts.map(row => row.id), ["mine", "pending", "unknown"])
  assert.deepEqual(result.myPendingDocuments.map(row => row.id), ["pending", "unknown"])
  assert.deepEqual(result.myContractMonthlySummary, [
    { month: "27년 1월", total: 2, pending: 1, recovered: 1 },
    { month: "26년 12월", total: 1, pending: 1, recovered: 0 },
  ])
  assert.equal(result.myContractMonthlySummary.reduce((n, month) => n + month.pending, 0), result.myPendingDocuments.length)
  assert.deepEqual(buildPersonalDashboardData({ ...user, name: "" }, input).myContracts, [])
  assert.deepEqual(input, before)
})

test("personal dashboard retains drafts and saved IDs across delayed reads, view switches and failed refreshes", async () => {
  const currentUser = { id: "tester", name: "Sample", teamName: "Team", role: "Test", color: {}, testIdEntries: [] }
  const data = {
    myContracts: Array.from({ length: 45 }, (_, i) => ({ id: String(i), companyName: "Sample " + i, contractMonth: "27년 1월" })),
    myContractMonthlySummary: [], myTerminationRows: [], myHoldRows: [],
    myPendingDocuments: [{ id: "own", companyName: "Own sample", idCode: "SAMPLE", contractMonth: "27년 3월", documentStatus: "미회수" }],
    industryOptions: [],
  }
  let delayed
  let saves = 0
  global.fetch = async (url, init) => {
    if (url === "/api/auth/session") {
      if (delayed) return new Response(null, { status: 503 })
      return new Promise(resolve => { delayed = resolve })
    }
    assert.equal(url, "/api/auth/test-ids")
    const { testIdEntries } = JSON.parse(init.body)
    assert.equal(testIdEntries[0].testId, "E270001")
    saves++
    return Response.json({ ok: true, testIdEntries })
  }
  const root = createRoot(document.querySelector("#root"))
  const company = () => document.querySelector("input[aria-label='E270001 회사명']")
  try {
    await React.act(async () => root.render(React.createElement(PersonalDashboard, { currentUser, data, embedded: true })))
    await change(document.querySelector("input[aria-label='시험 ID']"), "270001")
    await click(button("목록 추가"))
    await change(company(), "new company")
    await React.act(async () => delayed(Response.json({ authenticated: true, user: currentUser })))
    assert.equal(company().value, "new company")
    await click(button("신규계약"))
    await click(button("더 보기"))
    assert.equal(document.querySelectorAll("tbody tr").length, 45)
    await change(document.querySelector("input[type=search]"), "Sample 44")
    assert.equal(document.querySelectorAll("tbody tr").length, 1)
    await click(button("미회수"))
    const pending = document.querySelector("[aria-label='미회수 계약서']")
    assert.match(pending.textContent, /권유자 Sample/)
    assert.match(pending.textContent, /Own sample/)
    assert.match(pending.textContent, /27년 3월/)
    assert.match(pending.textContent, /미회수/)
    assert.equal(pending.querySelectorAll("tbody tr").length, 1)
    await click(button("시험 ID"))
    assert.equal(company().value, "new company")
    await click(button("목록 저장"))
    await React.act(async () => window.dispatchEvent(new window.Event("focus")))
    assert.equal(saves, 1)
    assert.equal(company().value, "new company")
  } finally { await React.act(async () => root.unmount()) }
})

test("option history is lazy, read-only and independently searchable; returning retains active list", async () => {
  const calls = []
  let fail = true
  global.fetch = async (url, init) => {
    assert.equal(init.method || "GET", "GET")
    calls.push(url)
    if (!url.includes("view=history")) {
      const categories = [{ category_code: "BOND", category_name_ko: "해외채권", count_value: 0 }]
      return Response.json({ cards: categories, categories, records: [] })
    }
    if (fail) return new Response(null, { status: 503 })
    return Response.json({ history: ["SIGNAGE", "INDEX"].map((category, i) => ({
      category, label: category, kind: "contract", userId: "DEMO" + i, company: "company", department: "dept",
      actor: "", billingMonth: "", source: i ? "reported" : "deleted", date: "2026-12-29", reason: i ? undefined : "비용절감",
      note: i ? "위치 (https://example.test/display?a=1&b=2) javascript:bad" : undefined,
    })) })
  }
  const root = createRoot(document.querySelector("#root"))
  try {
    await React.act(async () => root.render(React.createElement(OptionDashboardPage)))
    assert.equal(calls.length, 1)
    const search = document.querySelector("input[aria-label*='검색']")
    const draft = document.querySelector("input[placeholder='기관']")
    await change(search, "original search")
    await change(draft, "unsaved draft")
    assert.equal(draft.value, "unsaved draft")
    await click(button("해지 이력"))
    assert.match(document.querySelector("[role=alert]").textContent, /불러오지/)
    fail = false
    await click(button("다시 조회"))
    const history = document.querySelector("[aria-label='옵션 해지 이력']")
    assert.equal(history.querySelectorAll("tbody tr").length, 2)
    assert.equal(history.querySelector("tbody button"), null)
    await change(history.querySelector("input"), "display")
    assert.equal(history.querySelectorAll("tbody tr").length, 1)
    assert.equal(history.querySelectorAll("a").length, 1)
    assert.equal(history.querySelector("a").href, "https://example.test/display?a=1&b=2")
    assert.equal(history.querySelector("a").rel, "noopener noreferrer")
    await change(history.querySelector("input"), "")
    const reason = history.querySelector("select[aria-label='해지 사유']")
    for (const [value, id] of [["미기록", "DEMO1"], ["비용절감", "DEMO0"], ["", null]]) {
      await React.act(async () => {
        reason.value = value
        reason.dispatchEvent(new window.Event("change", { bubbles: true }))
      })
      assert.equal(history.querySelectorAll("tbody tr").length, id ? 1 : 2)
      if (id) assert.ok(history.querySelector("tbody").textContent.includes(id))
    }
    await change(history.querySelector("input"), "demo0")
    assert.equal(history.querySelectorAll("tbody tr").length, 1)
    assert.match(history.textContent, /2026.12.29/)
    await click(button("유료 옵션별 현황"))
    assert.equal(document.querySelector("[aria-label='옵션 해지 이력']"), null)
    assert.equal(document.querySelector("input[aria-label*='검색']").value, "original search")
    assert.equal(document.querySelector("input[placeholder='기관']").value, "unsaved draft")
    assert.equal(calls.length, 3)
  } finally { await React.act(async () => root.unmount()) }
})

test("option XLSX includes all matches beyond the display limit, notes and separate URL links without writing", async () => {
  const { unzipSync, strFromU8 } = require("fflate")
  const { resolveObjectURL } = require("node:buffer")
  const urls = ["https://example.test/board?a=1&b=2", "http://example.test/page#guide"]
  const note = "=test <보기>\n" + urls.join(" ") + " javascript:bad"
  const history = Array.from({ length: 62 }, (_, i) => ({
    category: "SIGNAGE", label: "전광판", kind: "contract", userId: "SAMPLE-" + i, company: "sample", department: "test",
    note: i === 61 ? note : "", reason: i === 61 ? "비용절감" : undefined, billingMonth: "", actor: "",
    date: "2026-12-29T16:30:00Z", source: i === 61 ? "deleted" : "reported",
  }))
  let calls = 0
  global.fetch = async (url, init) => {
    calls++
    assert.equal(init.method || "GET", "GET")
    assert.match(url, /view=history&readOnly=1/)
    return Response.json({ history })
  }
  const downloads = []
  const originalClick = window.HTMLAnchorElement.prototype.click
  window.HTMLAnchorElement.prototype.click = function () {
    downloads.push({ name: this.download, blob: resolveObjectURL(this.href) })
  }
  const root = createRoot(document.querySelector("#root"))
  const parse = (file, path) => new window.DOMParser().parseFromString(strFromU8(file[path]), "application/xml")
  try {
    await React.act(async () => root.render(React.createElement(OptionHistory)))
    assert.equal(document.querySelectorAll("tbody tr").length, 60)
    await click(button("엑셀 다운로드"))
    assert.match(downloads[0].name, /62건\.xlsx$/)
    const file = unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer()))
    const sheet = parse(file, "xl/worksheets/sheet1.xml")
    const cell = ref => sheet.querySelector('c[r="' + ref + '"]').textContent
    assert.equal(sheet.querySelectorAll("row").length, 63)
    assert.equal(cell("A63"), "2026.12.30 01:30")
    assert.equal(cell("F2"), "미기록")
    assert.equal(cell("F63"), "비용절감")
    assert.equal(cell("G63"), note)
    assert.equal(sheet.querySelectorAll("f").length, 0)
    const rels = parse(file, "xl/worksheets/_rels/sheet1.xml.rels")
    const links = [...sheet.querySelectorAll("hyperlink")]
    assert.deepEqual(links.map(link => cell(link.getAttribute("ref"))), urls)
    assert.deepEqual(links.map(link => rels.querySelector('[Id="' + link.getAttribute("r:id") + '"]').getAttribute("Target")), urls)
    await change(document.querySelector("input"), "SAMPLE-61")
    await click(button("엑셀 다운로드"))
    const filtered = unzipSync(new Uint8Array(await downloads[1].blob.arrayBuffer()))
    assert.equal(parse(filtered, "xl/worksheets/sheet1.xml").querySelectorAll("row").length, 2)
    assert.match(downloads[1].name, /1건\.xlsx$/)
    await change(document.querySelector("input"), "no match")
    assert.ok(button("엑셀 다운로드").disabled)
    assert.equal(calls, 1)
  } finally {
    window.HTMLAnchorElement.prototype.click = originalClick
    await React.act(async () => root.unmount())
  }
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

test("signage distinguishes months, unit prices and descriptions without inventing totals", () => {
  for (const [raw, expected] of [
    ["26년 4월", 202604], ["2026.04", 202604], ["202604", 202604], ["2026-4", 202604],
    ["202604원", null], ["26년 13월", null], ["2대 : 110,000원/월", null], ["월별 협의", null],
  ]) assert.equal(parseSignageBilling(raw).monthKey, expected)
  const mixed = parseSignageBilling("청구월: 2027년 1월 / 월납: 55,000원 (VAT 포함) 2대: 110,000원")
  assert.equal(mixed.monthLabel, "27년 1월")
  assert.equal(mixed.firstPrice, 55000)
  assert.deepEqual(mixed.charges, [
    { before: "월납", amount: "55,000원", after: "(VAT 포함)", value: 55000 },
    { before: "2대", amount: "110,000원", after: "", value: 110000 },
  ])
  assert.equal(parseSignageBilling("30만원/월").firstPrice, 300000)
  assert.equal(parseSignageBilling("1,200,000/년 (별도)").firstPrice, 1200000)
  assert.equal(parseSignageBilling("추후 협의").firstPrice, null)
  assert.equal(parseSignageBilling("추후 협의").charges[0].before, "추후 협의")
})

test("signage groups by company, sorts billing months, searches and expands details without writes", async () => {
  const category = { category_code: "SIGNAGE", category_name_ko: "전광판", count_value: 3 }
  const note = "시험 문구 ".repeat(65) + "마지막 메모"
  const billing = "2027년 2월부터 청구 / " + "기타 내역 ".repeat(10)
  const records = [
    { company_name: "다사", billing_month: "월납 : 55,000원/월 (VAT 포함)", note: "" },
    { company_name: "가사", billing_month: "27년 10월 / 110,000원", note },
    { company_name: "나사", billing_month: billing, note: "" },
  ].map((r, i) => ({ ...category, ...r, record_id: "sign-" + i, user_id: "test-" + i }))
  const calls = []
  global.fetch = async (_, init) => {
    calls.push(init.method || "GET")
    return Response.json({ cards: [category], categories: [category], records })
  }
  const root = createRoot(document.querySelector("#root"))
  const details = () => [...document.querySelectorAll("tr[data-option-details]")]
  const names = () => [...document.querySelectorAll("tbody tr:not([data-option-details])")].map(row => row.cells[1].textContent)
  try {
    await React.act(async () => root.render(React.createElement(OptionDashboardPage)))
    assert.doesNotMatch(document.querySelector("thead").textContent, /등록일|업종/)
    assert.deepEqual(names(), ["가사", "나사", "다사"])
    const cells = document.querySelector("tbody tr:last-child").cells
    assert.equal(cells[4].textContent, "미기재")
    assert.equal(cells[5].querySelector("strong").textContent, "55,000원/월")
    assert.match(cells[5].textContent, /VAT 포함/)
    assert.equal(details().length, 0)
    await click(document.querySelector("tbody button[aria-expanded]"))
    assert.equal(details()[0].querySelector("dd:last-child").textContent, note)
    await click(button("청구월"))
    assert.deepEqual(names(), ["나사", "가사", "다사"])
    assert.equal(details()[0].previousElementSibling.cells[1].textContent, "가사")
    await click(button("청구월"))
    assert.deepEqual(names(), ["가사", "나사", "다사"])
    await click(button("비고 전체 펼치기"))
    assert.equal(details().length, 3)
    assert.equal(details()[1].querySelector("dd").textContent, billing)
    assert.equal(details()[2].querySelector("dd").textContent, records[0].billing_month)
    await click(button("비고 전체 접기"))
    assert.equal(details().length, 0)
    const order = document.querySelector("select[aria-label='정렬 기준']")
    const select = key => React.act(async () => {
      order.value = key
      order.dispatchEvent(new window.Event("change", { bubbles: true }))
    })
    assert.equal(order.value, "billing_month")
    await click(button("오름차순"))
    assert.deepEqual(names(), ["나사", "가사", "다사"])
    await select("billing_details")
    assert.deepEqual(names(), ["다사", "가사", "나사"])
    await click(button("내림차순"))
    assert.deepEqual(names(), ["가사", "다사", "나사"])
    await select("billing_month")
    assert.deepEqual(names(), ["가사", "나사", "다사"])
    const input = document.querySelector("input[aria-label*='검색']")
    await change(input, "55000")
    assert.deepEqual(names(), ["다사"])
    await change(input, "마지막 메모")
    assert.deepEqual(names(), ["가사"])
    await change(input, "기타 내역")
    assert.deepEqual(names(), ["나사"])
    assert.deepEqual(calls, ["GET"])
    records[0].sub_type = "일반기업"
    records[0].request_date = "2027-01-03"
    await click(document.querySelector("button[aria-label='옵션 새로고침']"))
    assert.match(document.querySelector("thead").textContent, /등록일업종/)
    assert.deepEqual(calls, ["GET", "GET"])
  } finally {
    await React.act(async () => root.unmount())
  }
})

test("contract overview toggles empty months and exact recommender selection", async () => {
  function Overview() {
    const [selected, setSelected] = React.useState(null)
    return React.createElement(ContractListOverview, {
      total: 3, selected: 1,
      statuses: [{ label: "회수", count: 2 }, { label: "미회수", count: 1 }],
      months: [{ label: "26년", sortKey: 202600, count: 1 }, { label: "27년 1월", sortKey: 202701, count: 2 },
        { label: "27년 2월", sortKey: 202702, count: 0 }],
      currentMonth: 202701,
      recommenders: [{ label: "담당A", count: 1 }, { label: "담당B", count: 2 }],
      selectedRecommender: selected, onRecommenderChange: setSelected,
    })
  }
  const root = createRoot(document.querySelector("#root"))
  try {
    await React.act(async () => root.render(React.createElement(Overview)))
    assert.match(document.body.textContent, /26년1건/)
    assert.doesNotMatch(document.body.textContent, /27년 2월/)
    await click(document.querySelector("input[type=checkbox]"))
    assert.match(document.body.textContent, /27년 2월0건/)
    await click(button("담당A"))
    assert.equal(button("담당A").getAttribute("aria-pressed"), "true")
    await click(button("담당B"))
    assert.equal(button("담당A").getAttribute("aria-pressed"), "false")
    assert.equal(button("담당B").getAttribute("aria-pressed"), "true")
    await click(button("담당B"))
    assert.equal(document.querySelector("button[aria-pressed=true]"), null)
  } finally {
    await React.act(async () => root.unmount())
  }
})

test("dashboard navigation respects access, distinguishes daily views and reveals linked pages", async () => {
  const root = createRoot(document.querySelector("#root"))
  const selections = []
  const render = (view, dailyFocus, visibleViews) => React.act(async () =>
    root.render(React.createElement(DashboardNavigation, {
      view, dailyFocus, visibleViews, onSelect: (...args) => selections.push(args),
    })))
  const active = () => [...document.querySelectorAll('nav [aria-current="page"]')].map(el => el.textContent)
  try {
    const allowed = ["daily-report", "contracts", "type-analysis", "documents"]
    await render("daily-report", "today", allowed)
    assert.deepEqual(active(), ["데일리 업무일지"])
    assert.equal(button("관리자페이지"), undefined)
    assert.equal(button("AI 세일즈 워치"), undefined)
    assert.equal(button("해지 관리"), undefined)
    await click(button("제출 현황"))
    assert.deepEqual(selections, [["daily-report", "status"]])
    await render("daily-report", "status", allowed)
    assert.deepEqual(active(), ["제출 현황"])
    await click(button("실적 관리"))
    assert.equal(button("실적 관리").getAttribute("aria-expanded"), "false")
    assert.ok(button("신규계약 리스트").closest("[hidden]"))
    await render("type-analysis", "status", allowed)
    assert.equal(button("실적 관리").getAttribute("aria-expanded"), "true")
    assert.deepEqual(active(), ["신규/대체/해지 유형 분석"])
    await render("sales-watch", "today", ["sales-watch", "documents", "admin-page"])
    assert.deepEqual(active(), ["AI 세일즈 워치"])
    assert.equal(button("실적 관리"), undefined)
    assert.deepEqual([...document.querySelectorAll("nav button")].map(b => b.textContent),
      ["영업지원", "AI 세일즈 워치", "보고서 작성", "관리자페이지"])
    await click(button("관리자페이지"))
    assert.deepEqual(selections.at(-1), ["admin-page"])
  } finally {
    await React.act(async () => root.unmount())
  }
})

test("type analysis filters only detail rows, keeping yearly totals and the full report intact", async () => {
  const records = [
    { idCode: "E001", group: "은행", companyName: "테스트 은행", departmentName: "채권팀", replacementType: "신규" },
    { idCode: "E002", group: "보험", companyName: "테스트 보험", departmentName: "채권팀", replacementType: "체크" },
    { idCode: "E003", group: "은행", companyName: "테스트 은행", departmentName: "기획팀", replacementType: "신규" },
  ]
  const ended = { idCode: "E004", group: "보험", companyName: "테스트 보험", reason: "비용 절감" }
  const data = {
    newReplacement: {
      records,
      replacementSummary: [{ label: "신규", value: 2 }, { label: "체크", value: 1 }, { label: "합계", value: 3 }],
    },
    terminationType: {
      records: [ended],
      reasonSummary: [{ label: "비용절감", value: 1 }, { label: "합계", value: 1 }],
    },
    areaNetGrowth: { records: [...records, { ...ended, kind: "termination" }], cumulativeNetLabel: "120대" },
  }
  const before = JSON.stringify(data)
  const root = createRoot(document.querySelector("#root"))
  const summary = () => [...document.querySelectorAll('[aria-label="유형 분석 요약"] button')]
  const search = () => document.querySelector('[aria-label="상세 목록 검색"]')
  const count = () => document.querySelector('fieldset [role="status"]').textContent
  const originalOpen = window.open
  let report
  window.open = () => ({ document: { open() {}, write(html) { report = html }, close() {} }, focus() {} })
  try {
    await React.act(async () => root.render(React.createElement(TypeAnalysisDashboard, {
      data, currentYear: 2027, isDirty: false, isSaving: false, saveMessage: "",
      weeklyImportSummary: { newCount: 0, terminationCount: 0, netCount: 0 },
    })))
    const totals = summary().map(item => item.querySelector("strong").textContent)
    assert.deepEqual(totals, ["3건", "1건", "2건", "120대"])
    await click(summary()[0])
    await change(search(), "채권 팀")
    assert.equal(count(), "2 / 3건")
    await React.act(async () => {
      const industry = document.querySelector('[aria-label="업종 필터"]')
      industry.value = "은행"
      industry.dispatchEvent(new window.Event("change", { bubbles: true }))
    })
    assert.equal(count(), "1 / 3건")
    assert.match(document.body.textContent, /E001/)
    assert.doesNotMatch(document.body.textContent, /E002|E003/)
    await click(document.querySelector('[aria-label="리포트 PDF"]'))
    for (const row of [...records, ended]) assert.ok(report.includes(row.idCode))
    await change(search(), "e003")
    assert.match(document.body.textContent, /E003/)
    await click(document.querySelector('[aria-label="검색 지우기"]'))
    assert.equal(count(), "2 / 3건")
    await click(button("요약"))
    await click(summary()[1])
    await change(search(), "비용절감")
    assert.equal(count(), "1 / 1건")
    await click(button("요약"))
    await click(summary()[2])
    assert.ok(document.querySelector('[aria-label="영역 필터"]'))
    await change(search(), "E004")
    assert.match(document.body.textContent, /E004/)
    assert.doesNotMatch(document.body.textContent, /E001/)
    await click(button("개인별 실적"))
    await click(button("요약"))
    assert.deepEqual(summary().map(item => item.querySelector("strong").textContent), totals)
    assert.equal(JSON.stringify(data), before)
  } finally {
    window.open = originalOpen
    await React.act(async () => root.unmount())
  }
})

test("closed analysis allows only navigation, filters, sorting and report viewing", async () => {
  const root = createRoot(document.querySelector("#root"))
  const rejectWrite = () => assert.fail("unexpected write")
  const props = {
    currentYear: 2026, data: { newReplacement: { records: [{ group: "은행", idCode: "E101" }] } },
    weeklyImportSummary: { newCount: 0, terminationCount: 0, netCount: 0 },
    industryMoveOptions: ["은행", "보험"], onSave: rejectWrite, onImportWeekly: rejectWrite,
    onMoveRecord: rejectWrite, onDeleteRecord: rejectWrite, onUpdateRecord: rejectWrite,
  }
  try {
    await React.act(async () => root.render(React.createElement(ReportReadonlyBoundary, { readOnly: true },
      React.createElement(TypeAnalysisDashboard, props))))
    await click(document.querySelector('[aria-label="유형 분석 요약"] button'))
    const search = document.querySelector('[aria-label="상세 목록 검색"]')
    assert.equal(search.disabled, false)
    assert.equal(document.querySelector('[aria-label="업종 필터"]').disabled, false)
    await change(search, "e101")
    await click(document.querySelector('[aria-label="검색 지우기"]'))
    assert.equal(search.value, "")
    await click(document.querySelector('[aria-label="ID 정렬"]'))
    assert.ok(document.querySelector('[aria-label="ID 정렬"]').closest("th[aria-sort]"))
    assert.equal(button("PDF").disabled, false)
    for (const label of ["저장", "주간 불러오기", "수정", "삭제"]) assert.equal(button(label).disabled, true, label)
    assert.equal(document.querySelector("tbody select").disabled, true)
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
