'use strict'
// Use one physical clock. The source probe runs inside the local fixture iframe.
// Guest frame times refer to the first observable change of its 25 fps timecode.
const assert=require('node:assert/strict')
const {writeFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {setTimeout:delay}=require('node:timers/promises')
const {launchFixture}=require('./tab-fixture.cjs')
const count=Number(process.argv[2]||3)
const webKitGuest=process.argv.includes('--webkit')
let relay=process.argv.includes('--relay')
const rows=[]
function probe(role){
  const now=()=>performance.timeOrigin+performance.now()
  const source=role==='source'
  const el=document.getElementById(source?'fixtureVideo':'screen')
  let row
  if(source){
    for(const name of ['playing','pause'])el.addEventListener(name,()=>{
      if(row&&name===row.event)row.applied=now()
    })
    function frame(_,meta){
      if(row?.event==='playing'&&row.applied&&!row.first&&meta.mediaTime>row.start+.001)row.first=performance.timeOrigin+meta.expectedDisplayTime
      el.requestVideoFrameCallback(frame)
    }
    el.requestVideoFrameCallback(frame)
  }else{
    document.querySelector('#tabToggle').addEventListener('click',()=>row.click=now(),true)
    const observe=()=>{
      if(row&&tabControl.paused===(row.event==='pause')&&tabControl.active)row.ack??=now()
    }
    new MutationObserver(observe).observe(document.querySelector('#controls'),{childList:true,attributes:true,subtree:true})
  }
  let ticks=-1
  if(role==='guest'){
    const c=document.createElement('canvas')
    c.width=160;c.height=1
    const ctx=c.getContext('2d',{willReadFrequently:true})
    function sample(){
      const canvas=document.querySelector('#relayCanvas')
      const screen=canvas.hidden?el:canvas
      const w=screen.videoWidth||screen.width,h=screen.videoHeight||screen.height
      if(!w||!h)return
      ctx.drawImage(screen,0,h*.05,w,1,0,0,160,1)
      const pixel=ctx.getImageData(0,0,160,1).data
      let code=0
      for(let i=0;i<16;i++)if(pixel[(i*10+5)*4]>127)code+=1<<i
      if(code<750*25||code>900*25)return
      if(code!==ticks&&row){
        row.last=now()
        if(code>row.start)row.first??=row.last
      }
      ticks=code
    }
    sample()
    setInterval(sample,12)
  }
  window.arm=event=>{row={event,start:source?el.currentTime:ticks}}
  window.result=()=>({...row,position:source?el.currentTime:ticks/25})
}
function report(){
  const stats={}
  for(const key of ['pauseSource','pauseAck','positionDelta','lastFrame','playSource','playAck','firstFrame','startSpread']){
    const v=rows.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b)
    const q=n=>Number(v[Math.ceil(v.length*n)-1]?.toFixed(2))
    stats[key]={n:v.length,median:q(.5),p95:q(.95),max:q(1)}
  }
  console.log(stats)
  writeFileSync(resolve(__dirname,'../work/tab-timing-'+(webKitGuest?'webkit-':'')+(relay?'relay-':'direct-')+count+'.json'),
    JSON.stringify({count,relay,webKitGuest,stats,rows},null,2))
}
async function run(){
  const fixture=await launchFixture({webKitGuest})
  const {host,guest}=fixture
  try{
    await fixture.openMovie()
    const {frame}=fixture
    if(await guest.isVisible('#relayCanvas'))relay=true
    if(relay){
      if(!await guest.isVisible('#relayCanvas'))await guest.click('#backup')
      await guest.waitForFunction(()=>!relayCanvas.hidden)
    }
    console.log({webKitGuest,relay})
    for(const page of [host,guest])await page.waitForFunction(()=>tabControl.active&&!tabControl.paused)
    const pages=[frame,host,guest]
    const all=fn=>Promise.all(pages.map(fn))
    await all((page,i)=>page.evaluate(probe,['source','host','guest'][i]))
    await delay(800)
    for(let i=0;i<count;i++){
      const values={pausedBy:i%2?'host':'guest'}
      for(const event of ['pause','playing']){
        const tap=(i%2===0)===(event==='pause')
        await all(page=>page.evaluate(evt=>window.arm(evt),event))
        if(tap)await guest.tap('#tabToggle')
        else await host.click('#tabToggle')
        await Promise.all([host,guest].map(p=>p.waitForFunction(()=>window.result().ack,null,{timeout:5000})))
        if(event==='playing')await guest.waitForFunction(()=>window.result().first,null,{timeout:5000})
        await delay(relay?2700:event==='pause'?280:230)
        const [s,h,g]=await all(page=>page.evaluate(()=>window.result()))
        const click=tap?g.click:h.click
        assert.ok(click&&s.applied&&h.ack&&g.ack)
        if(event==='pause'){
          values.pauseSource=s.applied-click
          values.pauseAck=Math.max(h.ack,g.ack)-click
          values.positionDelta=Math.abs(s.position-g.position)*1000
          // Sometimes the frame already in view is the final one.
          values.lastFrame=g.last?Math.max(0,g.last-click):0
          assert.ok(g.position>=750,'no visible timecode')
        }else{
          values.playSource=s.applied-click
          values.playAck=Math.max(h.ack,g.ack)-click
          assert.ok(s.first&&g.first,'no fresh frame')
          values.firstFrame=g.first-click
          values.startSpread=Math.abs(g.first-s.first)
        }
      }
      rows.push(values)
      if(rows.length%10===0)console.log(rows.length,'/',count)
    }
  }finally{await fixture.close();report()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
