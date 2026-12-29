import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewRows } from './workbook-review.mjs'

const rows = Array.from({length:10}, (_,i)=>({company:'가상회사'+i,department:'검수팀'}))
const reply = flags => Response.json({ done:true, message:{content:JSON.stringify({flags})} })

test('fixed local endpoint, batch-relative indices and no raw AI output', async () => {
  const result = await reviewRows(rows, async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    assert.equal(init.redirect, 'error')
    const batch = JSON.parse(JSON.parse(init.body).messages[1].content)
    assert.equal(batch[1].index,1)
    return reply([{index:1,field:'company',text:'untrusted'}, {index:1,field:'company'}])
  })
  assert.deepEqual(result,{checked:10,flags:[{index:1,field:'company'},{index:9,field:'company'}]})
})

test('offline, incomplete, out-of-range or malformed replies never imply success', async () => {
  for (const response of [() => {throw Error('offline')},()=>Response.json({done:false}),
      ()=>reply([{index:8,field:'industry'}]),()=>reply([{index:0,field:'owner'}]),()=>reply(null)]) {
    assert.deepEqual(await reviewRows(rows,response), {checked:0,flags:[]})
  }
  let calls = 0
  assert.deepEqual(await reviewRows(rows,()=>++calls===1 ? reply([]) : new Response(null,{status:503})),{checked:8,flags:[]})
})
