'use strict'
// node tests/shared.cjs — acceptance scenarios 1–4 on loopback. No real media devices.
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {start}=require('./stand.cjs')
const {launch,join,load,seek,waitForState,ready,filmURL}=require('./browser.cjs')

const toggle='#toggleFilm'
const status=page=>page.evaluate(()=>{
  const {revision,generation,state,position,author}=shared.state
  const player=document.getElementById('film')
  return {revision,generation,state,position,author:room.members.find(m=>m.id===author)?.nick,
    time:player.currentTime,paused:player.paused,status:shared.report()?.status}
})

async function together(pages,state,revision){
  await Promise.all(pages.map(page=>waitForState(page,state,revision)))
  const rows=await Promise.all(pages.map(status))
  for(const row of rows){
    assert.equal(row.revision,revision,'unexpected command or missed revision')
    assert.equal(row.author,rows[0].author)
    assert.equal(row.generation,rows[0].generation)
    if(state==='paused')assert.ok(Math.abs(row.time-rows[0].position)<.15,'paused position')
  }
  return rows[0]
}

async function startVoice(page,hz){
  await page.evaluate(hz=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const tone=ctx.createOscillator(), level=ctx.createGain(), sink=ctx.createMediaStreamDestination()
      tone.frequency.value=hz
      level.gain.value=.08
      tone.connect(level).connect(sink)
      tone.start()
      return sink.stream
    }
  },hz)
  await page.click('#mic')
  await page.waitForFunction(()=>microphone?.enabled)
}

// Gate the two HTTP requests so both guest clicks refer to the same playing revision.
async function race(pages,revision){
  const viewers=pages.slice(1)
  const gate=Promise.withResolvers(),received=[]
  const intercept=async route=>{
    const command=route.request().postDataJSON()
    if(command.op==='player'&&command.action==='PAUSE'){
      received.push(command.revision)
      if(received.length===2)gate.resolve()
      await gate.promise
    }
    await route.fallback()
  }
  for(const p of viewers)await p.route('**/api',intercept)
  const timer=setTimeout(gate.resolve,2000)
  try{
    const before=performance.now()
    await Promise.all(viewers.map(p=>p.tap(toggle)))
    const clicked=performance.now()
    const paused=await together(pages,'paused',revision+1)
    const convergenceMs=Math.round(performance.now()-before)
    assert.deepEqual(received,[revision,revision])
    // A deliberate next action outside Chrome's multi-click window.
    await delay(Math.max(0,550-(performance.now()-clicked)))
    await viewers[1].tap(toggle)
    const playing=await together(pages,'playing',revision+2)
    console.log({concurrentPause:received,winner:paused.author,convergenceMs,resumed:playing.revision})
    return playing
  }finally{
    gate.resolve()
    clearTimeout(timer)
    for(const p of viewers)await p.unroute('**/api',intercept)
  }
}

async function rejectPause(page,pages,revision){
  let failures=0
  const reject=async route=>{
    const b=route.request().postDataJSON()
    if(b.op!=='player'||b.action!=='PAUSE')return route.fallback()
    failures++
    return route.fulfill({status:503,body:'Unavailable'})
  }
  await page.route('**/api',reject)
  try{
    const response=page.waitForResponse(r=>r.status()===503&&r.url().endsWith('/api'))
    await page.tap(toggle)
    await response
    await together(pages,'playing',revision)
    await page.waitForFunction(()=>!shared.busy)
    assert.ok(failures>0)
    console.log({rejectedPauses:failures,rollbackRevision:revision})
  }finally{await page.unroute('**/api',reject)}
}

async function loseReceipt(host,guest,pages,revision){
  // Commit a real PAUSE on loopback but lose its response. A fresh snapshot
  // must confirm the pause without producing a second revision.
  let dropped=0
  const lose=async route=>{
    const b=route.request().postDataJSON()
    if(b.op!=='player'||b.action!=='PAUSE')return route.fallback()
    const response=await route.fetch()
    if(response.ok())dropped++
    return route.abort('failed')
  }
  await host.route('**/api',lose)
  try{
    await host.dblclick(toggle)
    await together(pages,'paused',revision+1)
    await host.waitForFunction(()=>!shared.busy)
    assert.equal(dropped,1)
    console.log({lostAcknowledgementRecovered:true,doubleClick:true})
  }finally{await host.unroute('**/api',lose)}
  // The guest just tapped the same control in the 503 recovery test.
  await delay(550)
  await guest.tap(toggle)
  return together(pages,'playing',revision+2)
}

async function delayedPause(host,guest,late,revision){
  // The host sees the committed pause via poll, then presses PLAY while the
  // original sender is still waiting for its own PAUSE acknowledgement.
  await guest.evaluate(()=>{
    const apiBefore=window.api,gate=Promise.withResolvers()
    window.api=async(op,fields)=>{
      const response=await apiBefore(op,fields)
      if(op==='player'&&fields.action==='PAUSE')await gate.promise
      return response
    }
    window.releaseAck=()=>{window.api=apiBefore;gate.resolve()}
  })
  try{
    await delay(240)
    await guest.tap(toggle)
    await waitForState(host,'paused',revision+1)
    await host.click(toggle)
    await together([host,late],'playing',revision+2)
    assert.ok(await guest.evaluate(()=>shared.busy))
  }finally{await guest.evaluate(()=>window.releaseAck())}
  await guest.waitForFunction(()=>!shared.busy)
  const result=await together([host,guest,late],'playing',revision+2)
  console.log({delayedPauseReplaced:true,revision:result.revision})
  return result
}

async function changeSource(host,guest,late,revision){
  const pages=[host,guest,late]
  const stale=await guest.evaluate(()=>shared.state)
  const alt=filmURL.replace('clock','next')
  const gate=Promise.withResolvers()
  await late.route(alt,async route=>{await gate.promise;await route.fallback()})
  try{
    await load(host,alt)
    const replacement=await together([host,guest],'paused',revision+1)
    assert.equal(replacement.generation,stale.generation+1)
    assert.equal(replacement.position,0)
    // An old playing snapshot must not restart the replaced film.
    const ignored=await guest.evaluate(old=>{
      shared.receive({...room,player:old,now:Date.now()},performance.now())
      return shared.state.url!==old.url&&shared.state.state==='paused'
    },stale)
    assert.ok(ignored)
    await late.waitForFunction(()=>shared.report()?.status==='loading')
    await host.waitForFunction(()=>room.members.some(m=>m.nick==='Late'&&m.playback?.status==='loading'))
    await guest.tap(toggle)
    await together([host,guest],'playing',revision+2)
    await host.waitForFunction(()=>document.getElementById('film').currentTime>.25)
  }finally{gate.resolve()}
  await together(pages,'playing',revision+2)
  for(const p of pages)assert.equal(await p.evaluate(()=>shared.state.url),alt)
  await host.click('#changeFilm')
  await host.click('#clearFilm')
  await together(pages,'idle',revision+3)
  for(const p of pages){
    assert.equal(await p.isVisible(toggle),false)
    assert.equal(await p.evaluate(()=>document.getElementById('film').paused),true)
  }
  console.log({newSource:true,staleIgnored:true,slowViewerRecovered:true,idle:true})
}

async function tabMode(host,guest){
  await host.evaluate(()=>{
    const canvas=document.createElement('canvas'),pen=canvas.getContext('2d')
    window.drawTick=setInterval(()=>pen.fillRect(0,0,20,20),100)
    navigator.mediaDevices.getDisplayMedia=async()=>canvas.captureStream(10)
  })
  await host.click('#start')
  await guest.waitForSelector('#askPause')
  assert.equal(await guest.isVisible(toggle),false)
  await guest.tap('#askPause')
  await host.waitForFunction(()=>document.getElementById('messages').textContent.includes('показ на паузу'))
  assert.ok(await host.evaluate(()=>room.sharing&&display.active))
  await host.hover('#stage')
  await host.click('#share')
  await host.evaluate(()=>clearInterval(window.drawTick))
  await guest.waitForFunction(()=>!room.sharing)
  assert.equal(await guest.isVisible('#askPause'),false)
  console.log({tabRequest:true})
}

async function run(){
  const local=await start({rtt:40})
  const pages=[],errors=[]
  let browser
  try{
    browser=await launch()
    const password='local-test'
    async function enter(nick,options){
      const page=await join(browser,pages[0]?.url()??local.url,nick,{password,...options})
      page.on('pageerror',err=>errors.push(err.message))
      pages.push(page)
      return page
    }
    const host=await enter('Host',{host:true})
    const guest=await enter('Guest',{mobile:true})
    assert.ok(await host.isVisible('#tabHint'))
    await load(host)
    await Promise.all(pages.map(ready))
    await together(pages,'paused',1)
    assert.equal(await guest.isVisible('#changeFilm'),false)
    await Promise.all([startVoice(host,510),startVoice(guest,930)])
    await Promise.all(pages.map(p=>p.waitForFunction(()=>[...links.values()][0]?.speaking>Date.now())))
    await seek(host,753)
    await together(pages,'paused',2)
    await host.locator(toggle).press('Enter')
    await together(pages,'playing',3)
    await guest.fill('#volume','25')
    await guest.tap('#muteFilm')
    assert.equal(await guest.locator('#film').evaluate(el=>el.muted),true)
    assert.equal(await host.locator('#film').evaluate(el=>el.muted),false)
    await guest.tap('#muteFilm')
    assert.equal(await guest.locator('#film').evaluate(el=>el.volume),.25)
    assert.equal(await host.locator('#film').evaluate(el=>el.volume),1)
    await guest.waitForFunction(()=>document.getElementById('film').currentTime>=754)
    await guest.tap(toggle)
    const paused=await together(pages,'paused',4)
    assert.equal(paused.author,'Guest')
    assert.ok(Math.abs(paused.time-754)<1)
    assert.match(await host.textContent('#movieStatus'),/Guest/)
    const began=performance.now()
    await guest.fill('#text','Paused at the same frame')
    await guest.press('#text','Enter')
    await host.waitForFunction(()=>document.getElementById('messages').textContent.includes('Paused at the same frame'))
    const late=await enter('Late',{mobile:true,initScript:()=>{
      const play=HTMLMediaElement.prototype.play
      window.denyAutoplay=true
      HTMLMediaElement.prototype.play=function(){
        if(this.id==='film'&&window.denyAutoplay)return Promise.reject(new DOMException('Test gesture required','NotAllowedError'))
        return play.call(this)
      }
    }})
    await together(pages,'paused',4)
    await delay(Math.max(0,20000-(performance.now()-began)))
    // Verify fresh incoming voice, not just an enabled microphone, after 20 s.
    for(const p of [host,guest])await p.waitForFunction(()=>microphone.enabled&&[...links.values()].some(l=>l.speaking>Date.now()))
    await together(pages,'paused',4)
    console.log({pause:paused.time,by:paused.author,holdMs:Math.round(performance.now()-began),chat:true,voiceBoth:true,lateEntry:true})

    await host.click(toggle)
    await together([host,guest],'playing',5)
    await late.waitForSelector('#rejoin')
    await late.waitForFunction(()=>shared.report()?.status==='blocked')
    await host.waitForFunction(()=>room.members.some(m=>m.nick==='Late'&&m.playback?.status==='blocked'))
    assert.match(await host.textContent('#people'),/Нужно касание/)
    await late.evaluate(()=>{window.denyAutoplay=false})
    await late.tap('#rejoin')
    await together(pages,'playing',5)
    await host.click(toggle)
    await together(pages,'paused',6)
    await late.context().setOffline(true)
    await late.waitForFunction(()=>!navigator.onLine)
    await seek(host,121)
    await together([host,guest],'paused',7)
    await guest.tap(toggle)
    await together([host,guest],'playing',8)
    await host.waitForFunction(()=>document.getElementById('film').currentTime>121.25)
    await host.click(toggle)
    await together([host,guest],'paused',9)
    assert.equal((await status(late)).revision,6)
    await late.context().setOffline(false)
    const recovered=await together(pages,'paused',9)
    console.log({autoplayRecovered:true,offlineRecovery:recovered.time})
    await guest.tap(toggle)
    await together(pages,'playing',10)
    await delay(550)
    const resumed=await race(pages,10)
    await rejectPause(guest,pages,resumed.revision)
    const afterLoss=await loseReceipt(host,guest,pages,resumed.revision)
    const delayed=await delayedPause(host,guest,late,afterLoss.revision)
    await changeSource(host,guest,late,delayed.revision)
    await tabMode(host,guest)
    assert.deepEqual(errors,[])
  }catch(error){
    for(const page of pages)console.error(await status(page).catch(()=>null))
    console.error({errors})
    throw error
  }finally{
    await pages[0]?.evaluate(()=>session&&api('leave')).catch(()=>{})
    await browser?.close()
    await local.close()
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
