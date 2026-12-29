import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewRows, withReviewPriority } from './workbook-review.mjs'

const rows = Array.from({length:48}, (_,i)=>({company:'가상회사'+i,department:'검수팀',code:'hidden-id',owner:'hidden-name'}))
const rawReply = checks => Response.json({ done:true, message:{content:JSON.stringify({checks})} })
const reply = digits => rawReply(digits && [...digits].map((d,i)=>'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef'[i]+d).join(''))
const batchFrom = init => JSON.parse(JSON.parse(init.body).messages[1].content.split('\n')[1])

test('32 individual verdicts in one local request, no raw or private data returned', async () => {
  let requests = 0
  const result = await reviewRows(rows.slice(0,32), async (url, init) => {
    requests++
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    assert.equal(init.redirect, 'error')
    assert.doesNotMatch(init.body,/hidden-/)
    assert.equal(batchFrom(init).length,32)
    return reply('1'+'0'.repeat(30)+'3')
  })
  assert.equal(requests,1)
  assert.deepEqual(result,{checked:32,flags:[{index:0,field:'company'},{index:31,field:'company'},{index:31,field:'department'}]})
})

test('offline, incomplete, wrong count or malformed verdicts never imply success', async () => {
  for (const response of [() => {throw Error('offline')},()=>Response.json({done:false}),
      ()=>reply('0'),()=>reply('8'.repeat(32)),()=>reply(null),()=>rawReply('B0A1'.repeat(16))]) {
    assert.deepEqual(await reviewRows(rows,response), {checked:0,flags:[]})
  }
  let calls = 0
  assert.deepEqual(await reviewRows(rows,()=>++calls===1 ? reply('0'.repeat(32)) : new Response(null,{status:503})),{checked:32,flags:[]})
})

test('retry on a smaller batch preserves offsets, never repeats verified rows', async () => {
  const batches = []
  const result = await reviewRows(rows,async (_,init) => {
    const batch = batchFrom(init)
    batches.push([batch[0][1],batch.length])
    return batches.length === 2 ? reply('') : reply('0'.repeat(batch.length - 1)+'2')
  })
  assert.deepEqual(batches, [['가상회사0',32],['가상회사32',16],['가상회사32',8],['가상회사40',8]])
  assert.equal(result.checked,48)
  assert.deepEqual(result.flags.map(f=>f.index),[31,39,47])
})

test('long cell values split by prompt budget without losing rows',async()=>{
  const result=await reviewRows(rows.map(r=>({...r,company:'나'.repeat(48),priorCompany:'가'.repeat(48)})),async (_,init)=>{
    const batch=batchFrom(init)
    assert.ok(Buffer.byteLength(JSON.stringify(batch))<=2180)
    return reply('0'.repeat(batch.length))
  })
  assert.equal(result.checked,48)
})

test('review interrupts slow inference, then resumes the same news task once',async()=>{
  const calls=[]
  const answer=await withReviewPriority(signal=>{
    calls.push('news')
    if(calls.length>1) return 'completed'
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled'))))
  },async()=>({id:'review'}),async({id})=>calls.push(id),5)
  assert.equal(answer,'completed')
  assert.deepEqual(calls,['news','review','news'])
})
