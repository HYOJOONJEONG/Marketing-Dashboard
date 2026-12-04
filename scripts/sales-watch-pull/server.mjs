import http from 'node:http'
import {queue,matcher} from './queue.mjs'
import {pathToFileURL} from 'node:url'

export function serve(path,key,port=0,lease) {
  if(!key || key.length<32) throw Error('Set a worker key of at least 32 characters')
  const q=queue(path,lease), match=matcher()
  const server=http.createServer(async(req,res)=>{
    const reply=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(v??null))}
    if(req.method!=='POST'||req.url!=='/'||req.headers.authorization!=='Bearer '+key)return reply(403,null)
    try {
      req.setEncoding('utf8')
      let raw=''
      for await(const chunk of req){raw+=chunk;if(raw.length>100000)return reply(413,null)}
      const b=JSON.parse(raw)
      if(b.op==='add') {
        const id=q.add(b.kind,b.url,b.title)
        return reply(200,{id,result:q.result(id)})
      }
      if(b.op==='claim') return reply(200,q.claim())
      if(b.op==='finish'){
        if(!['company','department','reason'].every(k=>typeof b.result?.[k]==='string'))return reply(400,null)
        const title=q.title(b.id)
        return reply(title && q.finish(b.id,b.token,match(title,b.result))?200:409,null)
      }
      reply(400,null)
    }catch{reply(400,null)}
  })
  server.on('close',()=>q.close())
  return server.listen(port,'127.0.0.1')
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)serve(process.argv[2],process.env.SW_WORKER_KEY,3051)
