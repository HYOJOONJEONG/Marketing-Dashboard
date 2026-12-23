const assert = require("node:assert/strict")
const test = require("node:test")
const ts = require("typescript")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const { gunzipSync } = require("node:zlib")
const { unzipSync, strFromU8 } = require("fflate")

// Isolated modules: no process credentials, network clients, dashboard files or real actors.
const compiled = new Map()
function load(file, modules, env = {}, browser = {}) {
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8"), {
    fileName:file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx:ts.JsxEmit.ReactJSX }
  }).outputText)
  const exports = {}
  vm.runInNewContext(compiled.get(file), {
    exports, URL, Response, Buffer, setTimeout, clearTimeout, console: { error() {} }, ...browser,
    process: { env, cwd: () => __dirname },
    require: name => {
      if (modules[name]) return modules[name]
      if (["crypto","node:crypto","path","node:zlib","fflate"].includes(name)) return require(name)
      throw Error("Blocked dependency: " + name)
    },
  }, { filename: file })
  return exports
}
const date = new Date().toLocaleDateString("sv-SE", {timeZone:"Asia/Seoul"})
const person = i => ({id:"u"+i, name:"test"+i, active:true, teamId:"t",loginId:"l"+i})
const original = [1,2].map(i => ({id:"old"+i,userId:person(i).id,userName:person(i).name,
  reportBody:"original"+i,plannedTasks:"planned",date,submittedAt:"2025-10-10T00:00:00Z",updatedAt:"2025-10-10T00:00:00Z"}))
function setup() {
  const live = "shared-kv:value:dashboard_daily_report"
  const db = {value:JSON.stringify({reports:original,aiSummaries:[{content:"untouched"}]}),events:[],admin:true,view:true,
    readError:false,writeError:false,lostReply:false,conflicts:0}
  async function redisCommand(url, [cmd,...args]) {
    assert.equal(url,"isolation")
    if (cmd === "GET") {
      assert.equal(args[0],live)
      if (db.readError) throw Error("Redis connection closed before ready")
      return db.value
    }
    if (cmd === "ZREVRANGEBYSCORE") return db.events
    assert.equal(cmd,"EVAL")
    const [script,count,key,journal,expected,next,stamp,packed] = args
    assert.equal(key,live)
    assert.equal(count,2)
    assert.match(journal,/daily_journal$/)
    assert.match(script,/redis\.call\('GET', KEYS\[1\]\) ~= ARGV\[1\]/)
    if (expected && expected !== db.value) { db.conflicts++;return 0 }
    if (expected && db.writeError) throw Error("write unavailable")
    db.events.unshift(packed)
    if (expected) db.value = next
    if (expected && db.lostReply) { db.lostReply = false; throw Error("network timeout") }
    return 1
  }
  const store = load("lib/shared-db-store.ts", {
    "@/lib/redis-client":{redisCommand}, "@/lib/contract-weekly-selection":{}, "@/lib/sales-watch-crm-index":{}, "fs/promises":{}
  }, {VERCEL:"1",REDIS_URL:"isolation"})
  const daily = load("lib/daily-save.ts", {"./shared-db-store":store})
  const deps = {
    "@/lib/auth/server":{requireApiPermission:async (key,action) => ({
      ok:true,context:{user:person(3),permissionIndex:{},state:{users:Array.from({length:16},(_,i)=>person(i+1)),teams:[{id:"t",name:"인포Biz1팀"}]}}
    })},
    "@/lib/auth/permissions":{hasPermission:(_,key,action)=>action==="admin"?(key==="dailyReport" || db.admin):db.view},
    "@/lib/daily-save":daily,"@/lib/shared-db-store":store,"@/lib/daily-report":load("lib/daily-report.ts",{}),
  }
  const api=load("app/api/daily-report/route.ts",deps)
  const get=(qs="")=>api.GET(new Request("https://test.local/api/daily-report"+qs))
  const post=(i,version,patch={})=>api.POST(new Request("https://test.local/api/daily-report",{method:"POST",body:JSON.stringify({
    date, userId:person(i).id, action:"submit",version,reportBody:"new"+i,plannedTasks:"plan",...patch,
  })}))
  return {db,get,post,store,daily,deps,data:()=>JSON.parse(db.value),history:()=>db.events.map(r=>JSON.parse(gunzipSync(Buffer.from(r,"base64"))))}
}

test("failed, missing and corrupt DB reads never create a replacement team",async()=>{
  const {db,get,post}=setup()
  for(const value of [db.value,null,"{","{}"]) {
    db.value=value; db.readError=Boolean(value?.includes("original1"))
    assert.equal((await get()).status,503)
    assert.equal((await post(3,"new")).status,503)
    assert.equal(db.value,value)
  }
})

test("stale empty roster is ignored; only target changes and the old full-state path is blocked",async()=>{
  const {db,post,data,store}=setup()
  const reports=original.map(row=>({...row,reportBody:"",updatedAt:"2099-01-01"}))
  assert.equal((await post(3,"new",{reports,dailyReport:{reports}})).status,200)
  assert.deepEqual(data().reports.slice(0,2),original)
  assert.equal(data().reports.length,3)
  const saved=db.value
  await assert.rejects(store.writeDashboardState({dailyReport:{reports}}, {}, ["dailyReport"]))
  await assert.rejects(store.writeDashboardState({dailyReport:{reports}}))
  assert.equal(db.value,saved)
})

test("11 simultaneous writers retry against current state without losing a single report",async()=>{
  const {db,post,data,history}=setup()
  const res=await Promise.all(Array.from({length:11},(_,i)=>post(i+3,"new")))
  assert.ok(res.every(r=>r.status===200))
  assert.ok(db.conflicts>0)
  assert.equal(new Set(data().reports.map(r=>r.userId)).size,13)
  assert.deepEqual(data().reports.slice(0,2),original)
  assert.equal(data().aiSummaries[0].content,"untouched")
  assert.equal(history().length,11)
})

test("same report race, accidental clear, cancellation and lost response",async()=>{
  const {db,get,post,data,history}=setup()
  const v=(await (await get()).json()).versions.u1
  const replies=await Promise.all([post(1,v),post(1,v,{reportBody:"other"})])
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
  const next=(await (await get()).json()).versions.u1
  const body=data().reports[0].reportBody
  assert.equal((await post(1,next,{reportBody:"  "})).status,409)
  assert.equal((await post(1,next,{plannedTasks:"  "})).status,409)
  db.lostReply=true
  assert.equal((await post(1,next,{action:"cancel",reportBody:""})).status,200)
  assert.equal(data().reports[0].reportBody,body)
  assert.equal(data().reports[0].submittedAt,null)
  assert.equal(history().filter(e=>e.after).length,2)
  assert.equal(history().filter(e=>e.reason).length,3)
})

test("failed write is not reported as success and leaves saved contents intact",async()=>{
  const {db,post,history}=setup()
  const before=db.value
  db.writeError=true
  assert.equal((await post(3,"new")).status,503)
  assert.equal(db.value,before)
  assert.match(history()[0].reason,/미확인/)
})

test("only admins can recover; recovery is guarded, auditable and reversible",async()=>{
  const {db,get,post,data,history}=setup()
  const version=(await (await get()).json()).versions.u1
  const {version:next}=await (await post(1,version,{action:"draft"})).json()
  const params="?history=1&userId=u1&date="+date
  const backup=(await (await get(params)).json()).events[0]
  assert.equal(backup.before.reportBody,"original1")
  assert.equal(backup.after.reportBody,"new1")
  const restore={action:"restore",backupId:backup.id,side:"before"}
  db.admin=false
  assert.equal((await get(params)).status,403)
  assert.equal((await post(1,next,restore)).status,403)
  db.admin=true
  assert.equal((await post(2,next,restore)).status,409)
  assert.equal((await post(1,version,restore)).status,409)
  assert.equal((await post(1,next,restore)).status,200)
  assert.equal(data().reports[0].reportBody,"original1")
  assert.deepEqual(data().reports[1],original[1])
  assert.equal(history()[0].before.reportBody,"new1")
  const v=(await (await get()).json()).versions.u1
  assert.equal((await post(1,v,{...restore,backupId:history()[0].id})).status,200)
  assert.equal(data().reports[0].reportBody,"new1")
})

test("admin export includes author, actor, before/after and failures without leaking contents to presence",async()=>{
  const {get,post,deps,daily,history,db}=setup()
  const v=(await (await get()).json()).versions.u2
  await post(2,v)
  await post(2,v)
  assert.doesNotMatch(daily.dailyActivity(history()[1]).detail,/original2/)
  const api=load("app/api/admin/workbook-activity/route.ts",{
    ...deps,"@/lib/shared-db-store":{...deps["@/lib/shared-db-store"],readWorkbookAudits:async()=>[]},
    "@/lib/workbook-audit":load("lib/workbook-audit.ts",{})
  })
  const read=async()=>{
    const response=await api.GET()
    assert.equal(response.status,200)
    return JSON.parse(gunzipSync(await response.arrayBuffer())).rows
  }
  const rows=await read()
  assert.equal(rows[1].actorName,"test3")
  assert.match(rows[1].detail,/test2.*대리 처리.*original2/)
  const excel=load("lib/contract-activity-xlsx.ts",{})
  const xml=strFromU8(unzipSync(excel.buildContractActivityWorkbook(rows))["xl/worksheets/sheet1.xml"])
  for (const part of ["test2","test3","original2","new2","같은 일지가 변경"]) assert.ok(xml.includes(part),part)
  db.view=false
  assert.doesNotMatch(JSON.stringify(await read()),/original2/)
})

test("editor keeps draft on disconnect, retries, saves just one user and previews a recovery",async t=>{
  const { JSDOM }=require("jsdom")
  const dom=new JSDOM("<div id='root'></div>",{pretendToBeVisual:true})
  const {window}=dom, {document}=window
  Object.assign(globalThis,{window,document,IS_REACT_ACT_ENVIRONMENT:true})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.confirm=()=>true
  const React=require("react")
  const {act,createElement:h}=React
  const root=require("react-dom/client").createRoot(document.getElementById("root"))
  t.after(async()=>{await act(async()=>root.unmount());window.close()})
  const {db,get,post,data,deps}=setup()
  const calls=[]
  const browser={window,document,AbortController,AbortSignal,URLSearchParams,fetch:async(url,options)=>{
    if(options.method==="POST"){
      const body=JSON.parse(options.body)
      calls.push(body)
      return post(3,body.version,body)
    }
    return get(url.slice("/api/daily-report".length))
  }}
  const modules={...deps,react:React,"react/jsx-runtime":require("react/jsx-runtime"),"lucide-react":require("lucide-react"),
    "@/components/ui/dialog":{Dialog:({open,children})=>open?children:children[0],DialogContent:"section",DialogTitle:"h2",DialogDescription:"p"}}
  const component=file=>load("components/daily-report/"+file,modules,{},browser)
  modules["./use-daily-records"]=component("use-daily-records.ts")
  modules["./daily-history"]=component("daily-history.tsx")
  const {DailyReportPage}=component("daily-report-page.tsx")
  const users=[1,2,3].map(i=>({...person(i),teamName:"인포Biz1팀",teamOrder:2,displayOrder:i}))
  const button=name=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===name)
  const click=async name=>act(async()=>button(name).click())
  const refresh=()=>act(async()=>document.dispatchEvent(new window.Event("visibilitychange")))
  db.readError=true
  await act(async()=>root.render(h(DailyReportPage,{currentDate:date,currentUser:users[2],reportState:data(),
    directoryUsers:users,pollInterval:60000,onExpired:()=>assert.fail()})))
  assert.ok(button("임시저장").disabled)
  db.readError=false
  await click("다시 조회")
  const textarea=document.querySelector("textarea")
  await act(async()=>{
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,"value").set.call(textarea,"user typed")
    textarea.dispatchEvent(new window.Event("input",{bubbles:true}))
  })
  db.readError=true
  await refresh()
  assert.ok(button("임시저장").disabled)
  assert.equal(textarea.value,"user typed")
  db.readError=false
  await click("다시 조회")
  await click("임시저장")
  assert.equal(calls.length,1)
  assert.equal(calls[0].userId,"u3")
  assert.ok(!("reports" in calls[0]))
  assert.equal(data().reports[2].reportBody,"user typed")
  assert.deepEqual(data().reports.slice(0,2),original)
  await click("백업·복구")
  assert.match(document.body.textContent,/복구할 내용/)
  assert.ok(button("선택한 백업 복구"))
  assert.equal(calls.length,1)
})
