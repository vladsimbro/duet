// Loopback only. Serve an allowlist, never the project directory or a real room.
const http=require('node:http')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {execFileSync}=require('node:child_process')
const {setTimeout:delay}=require('node:timers/promises')
const root=resolve(__dirname,'..')

async function start({baseline=false,oldServer=baseline,rtt=0}={}){
  const read=(name,old=baseline)=>old
    ?execFileSync('git',['show','29fb0e5:'+name],{cwd:root,encoding:'utf8'})
    :readFileSync(resolve(root,name),'utf8')
  const files=new Map()
  for(const name of ['index.html','app.js','style.css','night.js',...baseline?[]:['player.js','tab.js','embed.js','file.js','mobile.css']]){
    let contents=read(name)
    if(name==='app.js'){
      contents=contents.replace(/const endpoint='https:\/\/[^']+\/api'/,"const endpoint=location.origin+'/api'")
        .replace(/iceServers:\[.*?\]/,'iceServers:[]')
      if(!contents.includes("const endpoint=location.origin+'/api'"))throw Error('Missing local API override')
    }
    if(name==='player.js')contents=contents.replace("new URL('demo.mp4',location.href).href","'https://vladsimbro.github.io/duet/demo.mp4'")
    files.set('/'+name,contents)
  }
  const {createEnv}=await import('./db.mjs')
  const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(read('server/index.js',oldServer)).toString('base64'))
  const env=createEnv(),tasks=new Set()
  const ctx={waitUntil(task){tasks.add(task);task.finally(()=>tasks.delete(task))}}
  let url
  const server=http.createServer(async(req,res)=>{
    try{
      const path=req.url.split('?')[0]
      if(req.headers.host!==new URL(url).host){res.writeHead(403).end();return}
      if(req.method==='POST'&&['/api','/live'].includes(path)){
        const bytes=[]
        for await(const part of req)bytes.push(part)
        if(rtt)await delay(rtt/2)
        const out=await worker.fetch(new Request(url+path.slice(1),{method:'POST',body:Buffer.concat(bytes)}),env,ctx)
        if(rtt)await delay(rtt/2)
        res.writeHead(out.status,Object.fromEntries(out.headers))
        res.end(Buffer.from(await out.arrayBuffer()))
      }else if(req.method==='GET'&&(path==='/'||files.has(path))){
        const type=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html'
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'})
        res.end(files.get(path==='/'?'/index.html':path))
      }else res.writeHead(404).end()
    }catch{res.writeHead(500).end()}
  })
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  url='http://127.0.0.1:'+server.address().port+'/'
  const close=async()=>{
    await new Promise(done=>{server.close(done);server.closeAllConnections()})
    await Promise.allSettled(tasks)
    env.close()
  }
  return {url,close}
}
module.exports={start}
if(require.main===module)start({baseline:process.argv.includes('--v4')}).then(({url,close})=>{
  console.log('Duet ·',url,'· PID',process.pid,'· Ctrl+C to stop')
  process.once('SIGINT',close)
})
