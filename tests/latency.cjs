'use strict'
// node tests/latency.cjs [cycles=100] [apiRTT=40] [participants=2] [poll]
// One PC, independent Chrome contexts. The delay applies only to the loopback API.
const {mkdirSync,writeFileSync}=require('node:fs')
const {resolve}=require('node:path')
const {start}=require('./stand.cjs')
const {launch,join,load,seek,waitForState,ready}=require('./browser.cjs')

// Keep event times inside the renderer. Node only arms and collects the probes.
function installProbe(){
  const film=document.getElementById('film')
  const button=document.getElementById('toggleFilm')
  const clock=()=>performance.timeOrigin+performance.now()
  let row
  button.addEventListener('click',()=>{if(row)row.clickAt=clock()},true)
  const pause=film.pause
  film.pause=function(){
    const moving=!this.paused
    pause.call(this)
    if(row&&moving&&this.paused)row.pauseAt??=clock()
  }
  film.addEventListener('pause',()=>{if(row)row.pauseEventAt??=clock()})
  film.addEventListener('playing',()=>{if(row)row.playingAt??=clock()})
  film.addEventListener('seeked',()=>{if(row)row.seekedAt=clock()})
  const send=window.api
  window.api=async function(op,...args){
    const result=await send(op,...args)
    if(row&&op==='player'&&result.player?.revision===row.revision){
      row.ackAt=clock()
      row.serverAt=result.now
    }
    return result
  }
  function observe(){
    if(!row||row.revisionAt||shared.state?.revision!==row.revision||shared.state.state!==row.state)return
    row.revisionAt=clock()
    row.targetMs=shared.state.position*1000
    row.slow=!!shared.slow
  }
  new MutationObserver(observe).observe(document.getElementById('stage'),{
    childList:true,attributes:true,subtree:true,characterData:true
  })
  // Ignore a pending still from a seek. The first NEW frame must advance the timecode.
  function frame(t,meta){
    observe()
    if(row?.state==='playing'&&row.revisionAt&&!row.frameAt&&!film.paused&&!film.seeking&&
       meta.mediaTime>row.startPosition+0.0001){
      row.frameAt=performance.timeOrigin+meta.expectedDisplayTime
      row.callbackAt=clock()
      row.framePosition=meta.mediaTime
    }
    film.requestVideoFrameCallback(frame)
  }
  film.requestVideoFrameCallback(frame)
  window.duetTiming={
    arm({state,revision}){
      row={state,revision,startPosition:film.currentTime}
    },
    wait(){
      return new Promise(resolve=>{
        const started=clock()
        const timer=setInterval(()=>{
          observe()
          const applied=row.state==='paused'?row.pauseAt:row.frameAt
          const stable=applied&&row.revisionAt&&!shared.busy&&!button.disabled&&!film.seeking&&
            film.paused===(row.state==='paused')&&clock()-Math.max(applied,row.revisionAt,row.seekedAt||0)>35
          if(stable||clock()-started>6000){
            clearInterval(timer)
            row.timeout=!stable
            resolve()
          }
        },5)
      })
    },
    take(){
      const sample={...row,sampleAt:clock(),positionMs:film.currentTime*1000,rate:film.playbackRate,
        actualRevision:shared.state?.revision,paused:film.paused,seeking:film.seeking}
      row=null
      return sample
    }
  }
}

const spread=xs=>Math.max(...xs)-Math.min(...xs)
function measurements({actor,state,samples}){
  const source=samples[actor],start=source.clickAt
  const latest=Math.max(...samples.map(s=>s.sampleAt))
  const common={
    ackMs:source.ackAt-start,
    lastRevisionMs:Math.max(...samples.map(s=>s.revisionAt))-start,
    sampleSkewMs:spread(samples.map(s=>s.sampleAt))
  }
  if(state==='paused')return {...common,
    actorPauseMs:source.pauseAt-start,
    remotePauseMs:Math.max(...samples.filter((_,i)=>i!==actor).map(s=>s.pauseAt))-start,
    pausedSpreadMs:spread(samples.map(s=>s.positionMs)),
    pausedErrorMs:Math.max(...samples.map(s=>Math.abs(s.positionMs-s.targetMs)))
  }
  const frames=samples.map(s=>s.frameAt)
  return {...common,lastFrameMs:Math.max(...frames)-start,startSpreadMs:spread(frames),
    // Project the closely spaced currentTime reads to the same monotonic instant.
    playingSpreadMs:spread(samples.map(s=>s.positionMs+(latest-s.sampleAt)*s.rate))
  }
}
function summary(rows){
  const result={}
  for(const state of ['playing','paused']){
    const attempts=rows.filter(r=>r.state===state)
    const values=attempts.filter(r=>r.metrics).map(r=>r.metrics)
    const stats={attempts:attempts.length,failed:attempts.length-values.length,
      timeouts:attempts.filter(r=>r.samples?.some(s=>s.timeout)).length}
    for(const key of Object.keys(values[0]||{})){
      const data=values.map(v=>v[key]).sort((a,b)=>a-b)
      const quantile=q=>+data[Math.ceil(data.length*q)-1].toFixed(2)
      stats[key]={p50:quantile(.5),p95:quantile(.95),max:quantile(1)}
    }
    result[state]=stats
  }
  return result
}

async function main(){
  const cycles=Number(process.argv[2]??100),rtt=Number(process.argv[3]??40)
  const participants=Number(process.argv[4]??2),mode=process.argv[5]??'rtc'
  if(!Number.isInteger(cycles)||cycles<1||!Number.isInteger(rtt)||rtt<0||
    !Number.isInteger(participants)||participants<2||participants>10||!['rtc','poll'].includes(mode))
    throw Error('Usage: node tests/latency.cjs [cycles] [apiRTT] [participants 2–10] [poll]')
  const rows=[],pages=[]
  const all=fn=>Promise.all(pages.map(fn))
  const file='latency-'+[cycles,rtt,participants,mode,Date.now()].join('-')+'.json'
  const work=resolve(__dirname,'../work')
  mkdirSync(work,{recursive:true})
  const report={cycles,apiRttMs:rtt,participants,mode,rows}
  function save(){
    report.summary=summary(rows)
    writeFileSync(resolve(work,file),JSON.stringify(report,null,2))
  }
  const stand=await start({rtt})
  let browser
  try{
    browser=await launch()
    report.chrome=browser.version()
    const host=await join(browser,stand.url,'Host',{host:true,limit:participants})
    pages.push(host)
    for(let i=1;i<participants;i++)pages.push(await join(browser,host.url(),'Guest '+i,{mobile:true}))
    await load(host)
    await all(p=>ready(p))
    await all(p=>p.waitForFunction(count=>links.size===count-1&&
      [...links.values()].every(l=>l.control?.readyState==='open')&&!shared.slow,participants,{timeout:45000}))
    if(mode==='poll'){
      await all(p=>p.evaluate(()=>{for(const l of links.values())l.control?.close()}))
      await all(p=>p.waitForFunction(()=>shared.slow&&[...links.values()].every(l=>l.control?.readyState!=='open')))
    }
    await seek(host,754)
    let revision=await host.evaluate(()=>shared.state.revision)
    await all(p=>waitForState(p,'paused',revision))
    await all(p=>p.evaluate(installProbe))
    console.log('PID',process.pid,'·',stand.url,'· work/'+file)
    for(let i=0;i<cycles;i++){
      if(i)await new Promise(resolve=>setTimeout(resolve,220))
      for(const state of ['playing','paused']){
        const actor=(i+(state==='paused'?1:0))%participants
        const row={cycle:i+1,state,actor,revision:++revision}
        rows.push(row)
        await all(p=>p.evaluate(arg=>window.duetTiming.arm(arg),row))
        const button=pages[actor].locator('#toggleFilm')
        if(actor)await button.tap()
        else await button.click()
        await all(p=>p.evaluate(()=>window.duetTiming.wait()))
        row.samples=await all(p=>p.evaluate(()=>window.duetTiming.take()))
        const invalid=row.samples.some(s=>s.timeout||s.actualRevision!==revision||s.seeking||
          s.paused!==(state==='paused')||s.slow!==(mode==='poll'))
        if(invalid)throw Error('Missing application or unexpected transport at cycle '+(i+1)+' '+state)
        const metrics=measurements(row)
        if(!Object.values(metrics).every(Number.isFinite))throw Error('Missing timestamp at cycle '+(i+1))
        row.metrics=metrics
      }
      if((i+1)%10===0){
        save()
        console.log(i+1,'/',cycles)
      }
    }
  }finally{
    try{await browser?.close()}finally{await stand.close()}
    save()
    console.log('work/'+file,JSON.stringify(report.summary,null,2))
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
