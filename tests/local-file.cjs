'use strict'
// A local WebM fixture, a real media stream and three isolated Chromium profiles.
// The mobile viewport is touch emulation. No display or microphone is captured.
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {randomUUID}=require('node:crypto')
const {launch,join,waitForState}=require('./browser.cjs')
const {start}=require('./stand.cjs')
const {makeFilm}=require('./film.cjs')

function guard(){
  window.captureAttempts=0
  window.sentStrings=[]
  navigator.mediaDevices.getDisplayMedia=async()=>{
    window.captureAttempts++
    throw Error('A file must not ask for display capture')
  }
  const send=RTCDataChannel.prototype.send
  RTCDataChannel.prototype.send=function(data){
    if(typeof data==='string')window.sentStrings.push(data)
    return send.call(this,data)
  }
}
function probe(){
  const now=()=>performance.timeOrigin+performance.now()
  const source=document.getElementById('fileSource')
  // Capture the real UI click before a surface click forwards to the button.
  document.addEventListener('click',e=>{
    if(e.isTrusted&&e.target.matches('#tabToggle,#screen'))window.clicked=now()
  },true)
  if(host){
    source.addEventListener('pause',()=>window.stopped=now())
    window.originalTracks=display.getTracks()
    return
  }
  // The timer fixture paints one turquoise segment per frame in a one-second bar.
  const canvas=document.createElement('canvas')
  canvas.width=256
  canvas.height=144
  const paint=canvas.getContext('2d',{willReadFrequently:true})
  const screen=document.querySelector('#screen')
  window.segments=()=>{
    paint.drawImage(screen,0,0,256,144)
    const rgb=paint.getImageData(28,112,200,1).data
    let count=0
    for(let i=4;i<200;i+=8)if(rgb[4*i+1]>140)count++
    return count
  }
  // Ignore repeated canvas refreshes of the same paused movie frame.
  // The marker changes every 40 ms. expectedDisplayTime is a compositor estimate.
  let marker
  screen.requestVideoFrameCallback(function frame(_,meta){
    const current=segments()
    if(current!==marker){
      window.changedAt=performance.timeOrigin+meta.expectedDisplayTime
      marker=current
    }
    screen.requestVideoFrameCallback(frame)
  })
  // Measure the incoming movie pulses at the viewer's actual gain node.
  const analyser=ctx.createAnalyser()
  filmGain.connect(analyser)
  const samples=new Float32Array(analyser.fftSize)
  window.hasAudio=()=>{
    analyser.getFloatTimeDomainData(samples)
    return samples.some(sample=>Math.abs(sample)>.003)
  }
}
async function run(){
  const filename='local-'+randomUUID()+'.webm'
  const buffer=await makeFilm()
  const stand=await start({rtt:40})
  const errors=[],pages=[]
  let browser,host
  try{
    browser=await launch()
    async function enter(nick,options){
      const page=await join(browser,host?.url()||stand.url,nick,{...options,initScript:guard})
      page.on('pageerror',err=>errors.push(err.message))
      page.on('request',req=>{
        if(req.url().includes(filename)||req.postDataBuffer()?.includes(filename))errors.push('File name sent over HTTP')
      })
      pages.push(page)
      return page
    }
    host=await enter('Host',{host:true})
    const guest=await enter('Mobile',{mobile:true})
    const source=host.locator('video#fileSource')
    const both=paused=>Promise.all(pages.map(page=>page.waitForFunction(
      paused=>tabControl.file&&tabControl.paused===paused,paused)))
    const stream=page=>page.waitForFunction(()=>{
      const el=document.querySelector('#screen')
      return room.sharing&&room.sound&&el.srcObject?.active&&el.videoWidth>0&&!el.paused
    })
    await host.waitForFunction(()=>room.members.length===2)
    await host.click('#openSource')
    await host.setInputFiles('#fileInput',{name:filename,mimeType:'video/webm',buffer})
    await host.waitForSelector('#playFile')
    assert.ok(await host.evaluate(()=>!display&&!room.sharing))
    await host.click('#cancelSource')
    await host.click('#openSource')
    assert.ok(!await host.isVisible('#playFile'))
    await host.setInputFiles('#fileInput',{name:filename,mimeType:'video/webm',buffer})
    await host.click('#playFile')
    await both(true)
    await Promise.all(pages.map(stream))
    assert.ok(await source.evaluate(el=>el.paused&&el.readyState>=2))
    assert.ok(await host.evaluate(()=>display.getAudioTracks().some(t=>t.readyState==='live')))
    await host.fill('#fileSeek','754')
    await host.waitForFunction(()=>{
      const el=document.querySelector('#fileSource')
      return el.paused&&!el.seeking&&Math.abs(el.currentTime-754)<.1
    })
    assert.ok(!await guest.isVisible('#fileSeek'))
    await Promise.all(pages.map(page=>page.evaluate(probe)))
    async function cycle(play,stop,target='#tabToggle'){
      const press=page=>page===host?page.click(target):page.tap(target)
      const at=await source.evaluate(el=>el.currentTime)
      await press(play)
      await both(false)
      await host.waitForFunction(at=>document.querySelector('#fileSource').currentTime>at+.4,at)
      const frame=await guest.evaluate(()=>window.changedAt||0)
      await guest.waitForFunction(start=>window.changedAt>start&&segments()>0,frame)
      await guest.waitForFunction(()=>hasAudio())
      await host.evaluate(()=>{window.stopped=null})
      await stop.evaluate(()=>{window.clicked=null})
      await press(stop)
      await both(true)
      await host.waitForFunction(()=>!!window.stopped)
      const click=await stop.evaluate(()=>window.clicked)
      const elapsed=await host.evaluate(()=>window.stopped)-click
      assert.ok(elapsed>=0&&elapsed<5000)
      const pausedAt=await source.evaluate(el=>el.paused?el.currentTime:-1)
      assert.ok(pausedAt>at)
      await delay(700)
      const still=await guest.evaluate(()=>segments())
      const lastFrame=await guest.evaluate(()=>window.changedAt)
      assert.ok(still>0)
      await delay(350)
      assert.equal(await guest.evaluate(()=>segments()),still)
      assert.equal(await guest.evaluate(()=>window.changedAt),lastFrame)
      assert.equal(await source.evaluate(el=>el.currentTime),pausedAt)
      assert.equal(await guest.evaluate(()=>filmGain.gain.value),0)
      console.log({target,pausedBy:stop===host?'host':'mobile',pauseSourceMs:+elapsed.toFixed(1),
        lastMobileFrameMs:Math.round(Math.max(0,lastFrame-click)),pausedAt})
    }
    await cycle(host,guest)
    await guest.fill('#text','Paused')
    await guest.press('#text','Enter')
    await host.waitForFunction(()=>records.some(r=>r.text==='Paused'))
    await guest.fill('#volume','25')
    assert.equal(await host.inputValue('#volume'),'100')
    const late=await enter('Late',{})
    await both(true)
    await stream(late)
    await late.evaluate(probe)
    await late.waitForFunction(()=>segments()>0)
    assert.equal(await late.inputValue('#volume'),'100')
    await cycle(guest,host)
    // Replayed PLAY from an earlier revision must not undo the current pause.
    const rev=await guest.evaluate(()=>{
      const rev=tabControl.revision
      const packet={type:'command',id:crypto.randomUUID(),action:'PLAY',rev:rev-1,at:shared.now()}
      const link=links.get(room.host)
      for(let i=0;i<2;i++)link.control.send('tab:'+JSON.stringify(packet))
      return rev
    })
    await delay(450)
    assert.ok(await source.evaluate(el=>el.paused))
    assert.equal(await host.evaluate(()=>tabControl.revision),rev)
    await late.click('#tabToggle')
    await both(false)
    assert.equal(await guest.evaluate(()=>filmGain.gain.value),.25)
    await host.click('#tabToggle')
    await both(true)
    await cycle(guest,host,'#screen')
    await cycle(host,guest,'#screen')
    // Keep the host's last poll stale during a rapid file -> iframe switch.
    // Only the local synthetic fixture is served. Never visit a movie page.
    const watch='https://gimobrimo.lat/watch?id=11380'
    for(const page of pages)await page.route(watch,r=>r.fulfill({contentType:'text/html',body:'<p>Ready</p>'}))
    await host.route(stand.url+'api',async route=>{
      const data=route.request().postDataJSON()
      if(data.op==='sharing'&&!data.on)await delay(900)
      return route.fallback()
    })
    await host.click('#share')
    await host.click('#openSource')
    await host.fill('#filmUrl',watch)
    await host.click('#loadFilm')
    for(const page of pages)await page.frameLocator('#embedFrame').getByText('Ready').waitFor()
    await host.click('#embedClose')
    for(const page of pages){
      await page.waitForFunction(()=>!room.sharing&&!tabControl.active&&!embedded.active&&!document.querySelector('#empty').hidden)
      assert.ok(await page.evaluate(name=>!window.captureAttempts&&!window.sentStrings.some(s=>s.includes(name)),filename))
    }
    assert.ok(await host.evaluate(()=>!display&&window.originalTracks.every(track=>track.readyState==='ended')))
    assert.ok(await source.evaluate(el=>el.paused&&!el.getAttribute('src')))
    await host.click('#openSource')
    await host.click('#demoFilm')
    await host.click('#loadFilm')
    for(const page of pages)await waitForState(page,'paused')
    await guest.tap('#toggleFilm')
    await waitForState(host,'playing')
    await host.click('#toggleFilm')
    await waitForState(guest,'paused')
    assert.deepEqual(errors,[])
    console.log('PASS local file, button and video taps, frozen frame (40 ms marker), movie audio, late start, chat, volume, replay, stop and shared MP4')
  }finally{
    await host?.evaluate(()=>api('leave')).catch(()=>{})
    await browser?.close()
    await stand.close()
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
