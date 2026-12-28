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
  let api
  db.deploy=id=>{ api=load("app/api/daily-report/route.ts",deps,{VERCEL_DEPLOYMENT_ID:id}) }
  db.deploy("release-a")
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
  assert.equal(history().filter(e=>!e.reason).length,2)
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

test("a team member can write a colleague's report, with only metadata in the journal",async()=>{
  const {db,get,post,data,history}=setup()
  db.admin=false
  const version=(await (await get()).json()).versions.u1
  const reply=await post(1,version,{action:"draft",reportBody:"proxy draft"})
  assert.equal(reply.status,200)
  assert.equal(data().reports[0].reportBody,"proxy draft")
  assert.deepEqual(data().reports[1],original[1])
  assert.equal(history()[0].userId,"u1")
  assert.equal(history()[0].actorId,"u3")
  assert.doesNotMatch(JSON.stringify(history()),/original1|proxy draft|reportBody|plannedTasks/)
  const next=(await reply.json()).version
  assert.equal((await post(1,next,{date:"2000-01-01"})).status,409)
  assert.equal((await get("?history=1")).status,400)
  assert.equal((await post(1,next,{action:"restore"})).status,400)
  assert.equal(data().reports[0].reportBody,"proxy draft")
})

test("admin export includes author, actor and failures without report text",async()=>{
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
  assert.match(rows[1].detail,/test2.*대리 처리/)
  const excel=load("lib/contract-activity-xlsx.ts",{})
  const xml=strFromU8(unzipSync(excel.buildContractActivityWorkbook(rows))["xl/worksheets/sheet1.xml"])
  for (const part of ["test2","test3","대리 처리","같은 일지가 변경"]) assert.ok(xml.includes(part),part)
  assert.doesNotMatch(xml,/original2|new2/)
  db.view=false
  assert.doesNotMatch(JSON.stringify(await read()),/original2/)
})

test("today's drafts survive disconnect and remount, isolated per writer and target",async t=>{
  const { JSDOM }=require("jsdom")
  const dom=new JSDOM("<div id='root'></div>",{pretendToBeVisual:true,url:"https://test.local/"})
  const {window}=dom, {document}=window
  Object.assign(globalThis,{window,document,IS_REACT_ACT_ENVIRONMENT:true})
  for(const key of ["MutationObserver","CustomEvent","Node","NodeFilter","HTMLElement","HTMLInputElement","Element","getComputedStyle"]) {
    globalThis[key]=window[key]
  }
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.confirm=()=>true
  const React=require("react")
  const {act,createElement:h}=React
  const root=require("react-dom/client").createRoot(document.getElementById("root"))
  t.after(async()=>{await act(async()=>root.unmount());window.close()})
  const {db,get,post,data,deps}=setup()
  const calls=[]
  let reloads=0
  const testWindow=new Proxy({}, {get(_,key){
    if(key==="location")return {reload(){reloads++}}
    const value=window[key]
    return typeof value==="function"?value.bind(window):value
  }})
  const browser={window:testWindow,document,AbortController,AbortSignal,URLSearchParams,fetch:async(url,options)=>{
    if(options.method==="POST"){
      const body=JSON.parse(options.body)
      calls.push(body)
      return post(3,body.version,body)
    }
    return get(url.slice("/api/daily-report".length))
  }}
  const modules={...deps,react:React,"react/jsx-runtime":require("react/jsx-runtime"),"lucide-react":require("lucide-react")}
  const component=file=>load("components/daily-report/"+file,modules,{},browser)
  modules["@/components/ui/dialog"]=load("components/ui/dialog.tsx",{
    ...modules,"@radix-ui/react-dialog":require("@radix-ui/react-dialog"),"@/lib/utils":{cn:(...items)=>items.join(" ")}
  },{},browser)
  modules["./use-daily-records"]=component("use-daily-records.ts")
  modules["./use-daily-draft"]=component("use-daily-draft.ts")
  const {DailyReportPage}=component("daily-report-page.tsx")
  const users=[1,2,3].map(i=>({...person(i),teamName:"인포Biz1팀",teamOrder:2,displayOrder:i}))
  const button=name=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===name)
  const click=async name=>act(async()=>button(name).click())
  const refresh=()=>act(async()=>document.dispatchEvent(new window.Event("visibilitychange")))
  const render=(key,actor=users[2])=>act(async()=>root.render(h(DailyReportPage,{key,currentDate:date,currentUser:actor,reportState:data(),
    directoryUsers:users,pollInterval:60000,onExpired:()=>assert.fail()})))
  const area=(i=0)=>document.querySelectorAll("textarea")[i]
  const type=(text,i=0)=>act(async()=>{
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,"value").set.call(area(i),text)
    area(i).dispatchEvent(new window.Event("input",{bubbles:true}))
  })
  const select=name=>act(async()=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.includes(name)).click())
  const storage=window.localStorage
  const key="infobiz:daily-draft:"+date+":u3:"
  storage.setItem("infobiz:daily-draft:2000-01-01:u1:u1","expired")
  storage.setItem("unrelated","keep")
  db.readError=true
  await render(1)
  assert.ok(button("임시저장").disabled)
  assert.equal(storage.length,1)
  assert.equal(storage.getItem("unrelated"),"keep")
  db.readError=false
  await click("다시 조회")
  await type("user typed")
  db.readError=true
  await refresh()
  assert.ok(button("임시저장").disabled)
  assert.equal(area().value,"user typed")
  assert.equal(area().readOnly,false)
  await type("offline plan",1)
  db.readError=false
  await click("다시 조회")
  await select("test1")
  assert.equal(area().value,"original1")
  await type("proxy unsaved")
  assert.equal(calls.length,0)
  await render(2,users[0])
  assert.equal(area().value,"original1")
  await render(3)
  assert.equal(area().value,"user typed")
  assert.equal(area(1).value,"offline plan")
  await click("임시저장")
  assert.equal(calls.length,1)
  assert.equal(calls[0].userId,"u3")
  assert.ok(!("reports" in calls[0]))
  assert.equal(data().reports[2].reportBody,"user typed")
  assert.equal(data().reports[2].plannedTasks,"offline plan")
  assert.deepEqual(data().reports.slice(0,2),original)
  assert.equal(storage.getItem(key+"u3"),null)
  assert.ok(storage.getItem(key+"u1"))
  assert.equal(button("백업·복구"),undefined)
  await select("test1")
  assert.equal(area().value,"proxy unsaved")
  await post(1,(await (await get()).json()).versions.u1)
  await refresh()
  assert.ok(button("임시저장").disabled)
  assert.equal(area().value,"proxy unsaved")
  await click("최신본으로 바꾸기")
  assert.equal(area().value,"new1")
  assert.equal(storage.getItem(key+"u1"),null)
  assert.equal(calls.length,1)

  await t.test("deployment prompts once, verifies the local draft and resumes the same colleague",async()=>{
    await type("대리 작성")
    await type("다음 일정",1)
    await refresh()
    assert.equal(button("새로고침"),undefined)
    db.deploy("release-b")
    await act(async()=>area().dispatchEvent(new window.CompositionEvent("compositionstart",{bubbles:true})))
    await refresh()
    assert.equal(button("새로고침"),undefined)
    await act(async()=>area().dispatchEvent(new window.CompositionEvent("compositionend",{bubbles:true})))
    assert.ok(document.querySelector('[role="dialog"]'))
    assert.equal(reloads,0)
    await click("나중에")
    await refresh()
    assert.equal(button("새로고침"),undefined)
    await type("계속 작성")
    await click("새 버전 적용")
    const saved=storage.getItem(key+"u1")
    storage.removeItem(key+"u1")
    await click("새로고침")
    assert.match(document.body.textContent,/새로고침을 멈췄습니다/)
    assert.equal(reloads,0)
    assert.equal(area().value,"계속 작성")
    storage.setItem(key+"u1",saved)
    await click("새로고침")
    assert.equal(reloads,1)
    await render(4)
    assert.equal(button("새로고침"),undefined)
    assert.equal(area().value,"계속 작성")
    assert.equal(area(1).value,"다음 일정")
    assert.equal(calls.length,1)
    assert.equal(data().reports[0].reportBody,"new1")
  })

  await t.test("storage failure blocks the reload and keeps input available",async()=>{
    const set=window.Storage.prototype.setItem
    window.Storage.prototype.setItem=()=>{throw Error("quota")}
    try {
      await type("기기에 저장되지 않은 글")
      db.deploy("release-c")
      await refresh()
      assert.ok(button("새로고침").disabled)
      assert.ok(button("내용 복사"))
      await click("나중에")
      assert.equal(area().value,"기기에 저장되지 않은 글")
      db.deploy("release-d")
      await refresh()
      assert.ok(button("새로고침").disabled)
      assert.equal(reloads,1)
      assert.equal(calls.length,1)
    } finally {window.Storage.prototype.setItem=set}
  })
})
