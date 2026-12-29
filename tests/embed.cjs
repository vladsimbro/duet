'use strict'
// A local Duet room, a synthetic cross-origin page and a second origin for its
// video. No website, account, live room, capture device or extension is needed.
const assert=require('node:assert/strict')
const {resolve}=require('node:path')
const {mkdirSync}=require('node:fs')
const {start}=require('./stand.cjs')
const {launch,join,waitForState}=require('./browser.cjs')

const watch='https://gimobrimo.lat/watch?id=11380'
const player='https://theatre.standoffyc.com/fixture'
const film='https://vladsimbro.github.io/duet/demo.mp4'
const work=resolve(__dirname,'../work')
const screens=process.argv.includes('--screens')
const signalOnly=process.argv.includes('--signal')
const errors=[]
const pageHTML='<!doctype html><meta name="viewport" content="width=device-width">'+
  '<style>html,body,iframe{margin:0;display:block;width:100%;height:100%;border:0}</style>'+
  '<iframe title="Тестовый плеер" src="'+player+'"></iframe>'
const videoHTML='<!doctype html><style>html,body,video{margin:0;background:#0e0d16;display:block;width:100%;height:100%}</style>'+
  '<video id="clock" src="'+film+'" muted preload="auto" playsinline onclick="this.paused?this.play():this.pause()"></video>'

// Page routes have priority over join()'s context routes, which block all other
// external requests and substitute the repo's silent demo.mp4, including ranges.
async function install(page){
  page.on('pageerror',err=>errors.push(err.message))
  page.on('popup',()=>errors.push('Unexpected popup'))
  await page.route('https://gimobrimo.lat/**',route=>{
    if(route.request().url()!==watch){
      errors.push('Unexpected film URL')
      return route.abort()
    }
    if(route.request().headers().referer)errors.push('Frame sent a referrer')
    return route.fulfill({contentType:'text/html',body:pageHTML})
  })
  await page.route(player,route=>route.fulfill({contentType:'text/html',body:videoHTML}))
  await page.addInitScript(()=>{
    if(window!==top)return
    window.captureAttempts=0
    navigator.mediaDevices.getDisplayMedia=async()=>{
      window.captureAttempts++
      throw Error('Unexpected screen capture')
    }
  })
  return page
}
const video=page=>page.frameLocator('#embedFrame').frameLocator('iframe').locator('#clock')
async function checkFilm(page,isHost){
  await page.waitForSelector('#embedFrame')
  assert.equal(await page.getAttribute('#embedFrame','src'),watch)
  assert.equal(await page.getAttribute('#embedFrame','referrerpolicy'),'no-referrer')
  const sandbox=await page.getAttribute('#embedFrame','sandbox')
  assert.ok(sandbox!==null&&!/allow-popups|allow-top-navigation/.test(sandbox))
  const ready=await video(page).evaluate(el=>el.readyState>=2||new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),7000)
    el.addEventListener('loadeddata',()=>{clearTimeout(timer);resolve(true)},{once:true})
  }))
  assert.ok(ready,'Local synthetic video did not load')
  assert.equal(await page.isVisible('#embedClose'),isHost)
  for(const id of ['toggleFilm','tabToggle','volume','share','captureMovie','askPause']){
    assert.ok(!await page.isVisible('#'+id),id+' unexpectedly visible')
  }
  assert.equal(await page.evaluate(()=>!!display||room.sharing||window.captureAttempts>0),false)
}
async function layout(page,name){
  await page.evaluate(()=>scrollTo(0,0))
  // The two out-of-process frames can finish rotating after the top page.
  const width=await page.locator('#embedFrame').evaluate(el=>el.clientWidth)
  await page.frame({url:player}).waitForFunction(w=>Math.abs(document.getElementById('clock').clientWidth-w)<=1,width)
  await video(page).evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))
  if(screens)await page.screenshot({path:resolve(work,'embed-'+name+'.png')})
  const checks=await page.evaluate(()=>{
    const ids=['embedFrame','embedCountdown','embedPause','mic','full']
    if(host)ids.push('embedClose')
    return {
      overflow:document.documentElement.scrollWidth>innerWidth,
      clipped:ids.filter(id=>{
        const el=document.getElementById(id)
        if(!el)return true
        const rect=el.getBoundingClientRect()
        return rect.left<0||rect.right>innerWidth+1||rect.width<40||rect.height<40
      })
    }
  })
  assert.deepEqual(checks,{overflow:false,clipped:[]})
}
async function run(){
  if(screens)mkdirSync(work,{recursive:true})
  const stand=await start({rtt:40})
  let browser,host
  try{
    browser=await launch()
    const fixture={newPage:async options=>install(await browser.newPage(options))}
    host=await join(fixture,stand.url,'Анна',{host:true})
    const guest=await join(fixture,host.url(),'Миша',{mobile:true})
    await host.waitForFunction(()=>room.members.length===2)
    await host.click('#openSource')
    await host.fill('#filmUrl','https://gimobrimo.lat/film/11380/')
    await host.click('#loadFilm')
    await Promise.all([checkFilm(host,true),checkFilm(guest,false)])
    await layout(host,'desktop')
    for(const [width,height] of [[375,667],[667,375]]){
      await guest.setViewportSize({width,height})
      await layout(guest,width)
    }
    await guest.setViewportSize({width:375,height:667})
    await guest.fill('#text','Готово')
    await guest.press('#text','Enter')
    await host.waitForFunction(()=>records.some(item=>item.text==='Готово'))
    const late=await join(fixture,host.url(),'Лена')
    await checkFilm(late,false)
    const pages=[host,guest,late]
    // Both host and another guest must reject unsolicited state from a viewer.
    await guest.waitForFunction(()=>room.members.length===3&&links.get(room.host)?.control?.readyState==='open')
    await guest.evaluate(async()=>{
      const state={type:'state',rev:999,movie:'12345'}
      for(const link of links.values()){
        if(link.control?.readyState==='open')link.control.send('embed:'+JSON.stringify(state))
        await api('signal',{to:link.id,data:{embed:state}})
      }
    })
    // Even a manually submitted hidden host form must not replace the room film.
    await guest.evaluate(()=>{
      document.getElementById('filmUrl').value='https://gimobrimo.lat/watch?id=11381'
      document.getElementById('sourceForm').requestSubmit()
    })
    if(signalOnly){
      await Promise.all(pages.map(page=>page.evaluate(()=>{
        for(const link of links.values())link.control?.close()
      })))
    }
    await Promise.all(pages.map(page=>page.evaluate(()=>{
      const cue=document.getElementById('embedCue')
      window.cueTrace={}
      new MutationObserver(()=>{
        const now=performance.timeOrigin+performance.now()
        if(/[123]/.test(cue.textContent))window.cueTrace.count??=now
        if(/пуск!/i.test(cue.textContent))window.cueTrace.go??=now
      }).observe(cue,{subtree:true,childList:true,characterData:true})
    })))
    await host.focus('#embedCountdown')
    await host.keyboard.press('Space')
    const times=await Promise.all(pages.map(async page=>{
      await page.waitForFunction(()=>window.cueTrace.go)
      const trace=await page.evaluate(()=>window.cueTrace)
      assert.ok(trace.count&&trace.go>trace.count,'Missing countdown')
      assert.equal(await video(page).evaluate(el=>el.paused),true)
      return trace.go
    }))
    console.log({signalOnly,cueSpreadMs:Math.round(Math.max(...times)-Math.min(...times))})
    await video(host).click()
    await video(host).evaluate(el=>{if(el.paused)throw Error('Local video did not start')})
    await guest.tap('#embedPause')
    for(const page of pages){
      await page.waitForFunction(()=>/просит паузу/i.test(document.getElementById('embedCue').textContent))
      assert.equal(await video(page).evaluate(el=>el.paused),page!==host)
      assert.equal(await page.getAttribute('#embedFrame','src'),watch)
    }
    // Refresh on one device must not interrupt the other two players.
    const reload=guest.waitForResponse(res=>res.url()===watch)
    await guest.tap('#embedReload')
    await reload
    await checkFilm(guest,false)
    assert.equal(await video(host).evaluate(el=>el.paused),false)
    await host.click('#embedClose')
    for(const page of pages){
      await page.locator('#embedFrame').waitFor({state:'hidden'})
      await page.waitForFunction(()=>!Array.from(document.querySelectorAll('iframe')).some(el=>el.src.startsWith('https://gimobrimo.lat/')))
    }
    await host.click('#openSource')
    await host.click('#demoFilm')
    await host.click('#loadFilm')
    for(const page of pages)await waitForState(page,'paused')
    await guest.tap('#toggleFilm')
    await waitForState(host,'playing')
    await host.click('#toggleFilm')
    await waitForState(guest,'paused')
    for(const page of pages)assert.equal(await page.evaluate(()=>window.captureAttempts),0)
    assert.deepEqual(errors,[])
    console.log('PASS embedded link, guest restrictions, layout, late join, keyboard, touch, chat, local playback, cue, pause request, close and shared player')
  }finally{
    await host?.evaluate(()=>api('leave')).catch(()=>{})
    await browser?.close()
    await stand.close()
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
