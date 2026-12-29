'use strict'
const {launchFixture}=require('./tab-fixture.cjs')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {resolve}=require('node:path')
async function test(extension){
  const fixture=await launchFixture({extension})
  const {host,guest}=fixture
  const revealRequest=async()=>{
    await guest.waitForFunction(()=>!document.querySelector('#askPause').hidden)
    await guest.tap('#stage',{position:{x:12,y:60}})
    await guest.waitForSelector('#askPause')
  }
  const errors=[]
  for(const p of [host,guest])p.on('pageerror',e=>errors.push(e.message))
  const shot=async(p,id)=>{
    if(!process.argv.includes('--screens'))return
    await p.screenshot({path:resolve(__dirname,'../work/film-'+id+'.png')})
  }
  try{
    await host.click('#openSource')
    for(const input of ['http://gimobrimo.lat/film/11380','https://gimobrimo.lat/watch?id=11380&secret=1',
      'https://x:y@gimobrimo.lat/film/123','https://gimobrimo.lat/watch?id=11&id=12','https://gimobrimo.lat/']){
      await host.fill('#filmUrl',input)
      await host.click('#loadFilm')
      assert.ok(await host.textContent('#sourceError'))
      assert.equal(await host.evaluate(()=>shared.active),false)
    }
    await host.fill('#filmUrl','https://gimobrimo.lat/series/11380/')
    await host.click('#tabOption > summary')
    await host.waitForFunction(()=>!document.getElementById('addonState').textContent.includes('Проверяем'))
    assert.match(await host.textContent('#addonState'),extension?/Расширение подключено/:/Без расширения/)
    await shot(host,'setup-'+extension)
    await host.click('#cancelSource')
    await fixture.openMovie({rejectWrongFilm:extension})
    const {frame}=fixture
    if(!extension){
      await revealRequest()
      await guest.tap('#askPause')
      await host.waitForFunction(()=>records.some(r=>r.text.includes('показ на паузу')))
      assert.ok(!await guest.isVisible('#tabToggle'))
      assert.ok(!await frame.locator('#fixtureVideo').evaluate(el=>el.paused))
      return console.log('PASS fallback without extension')
    }
    const both=async paused=>Promise.all([host,guest].map(p=>p.waitForFunction(stop=>tabControl.active&&tabControl.paused===stop,paused)))
    await both(false)
    for(const [page,hz] of [[host,510],[guest,930]]){
      await page.evaluate(hz=>{
        navigator.mediaDevices.getUserMedia=async()=>{
          const tone=ctx.createOscillator(),level=ctx.createGain(),sink=ctx.createMediaStreamDestination()
          tone.frequency.value=hz
          level.gain.value=.08
          tone.connect(level).connect(sink)
          tone.start()
          return sink.stream
        }
      },hz)
      await page.click('#mic')
    }
    await delay(3100)
    await guest.evaluate(()=>{document.querySelector('#stage').requestFullscreen=undefined})
    await guest.tap('#full')
    await guest.waitForSelector('#stage.expanded #tabToggle')
    await guest.tap('#tabToggle')
    await both(true)
    await guest.tap('#full')
    await delay(1200)
    for(const p of [host,guest])await p.waitForFunction(()=>microphone.enabled&&[...links.values()].some(l=>l.speaking>Date.now()))
    assert.equal(await frame.locator('#fixtureVideo').evaluate(el=>el.paused),true)
    assert.equal(await guest.evaluate(()=>video.paused),false)
    await guest.fill('#text','Hello')
    await guest.press('#text','Enter')
    await host.waitForFunction(()=>records.some(r=>r.text==='Hello'))
    await guest.fill('#volume','25')
    assert.equal(await guest.evaluate(()=>filmGain.gain.value),0)
    assert.equal(await host.locator('#volume').inputValue(),'100')
    await shot(host,'host')
    for(const [width,height] of [[375,667],[667,375],[320,568]]){
      await guest.setViewportSize({width,height})
      await guest.evaluate(()=>scrollTo(0,0))
      await shot(guest,width)
      const off=await guest.evaluate(()=>['tabToggle','mic','volume','full'].filter(id=>{
        const el=document.getElementById(id),r=el.getBoundingClientRect()
        return r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth||!r.height
      }))
      assert.deepEqual(off,[])
    }
    await host.focus('#tabToggle')
    await host.keyboard.press('Space')
    await both(false)
    assert.equal(await guest.evaluate(()=>filmGain.gain.value),.25)
    const previous=await guest.evaluate(()=>tabControl.revision)
    await frame.locator('#fixtureVideo').evaluate(el=>el.pause())
    await both(true)
    // Delayed and stale PLAY commands must not undo the source's native pause.
    await guest.evaluate(prev=>{
      const c=links.get(room.host).control
      for(const [rev,ago] of [[prev,0],[tabControl.revision,6000]]){
        c.send('tab:'+JSON.stringify({type:'command',id:crypto.randomUUID(),rev,at:shared.now()-ago,action:'PLAY'}))
      }
    },previous)
    await delay(500)
    assert.equal(await frame.locator('#fixtureVideo').evaluate(el=>el.paused),true)
    await frame.locator('#fixtureVideo').evaluate(el=>{
      // Isolated-world methods cannot be replaced from the page. Simulate a
      // player that cancels a start before the play() promise resolves.
      el.addEventListener('play',()=>el.pause(),{once:true})
    })
    await guest.tap('#tabToggle')
    await guest.waitForFunction(()=>!document.querySelector('#notice').hidden&&document.querySelector('#notice').textContent.includes('не выполнена'))
    await both(true)
    await delay(300)
    await guest.tap('#tabToggle')
    await both(false)
    await guest.evaluate(()=>links.get(room.host).control.close())
    await guest.waitForFunction(()=>tabControl.slow)
    await delay(300)
    await guest.tap('#tabToggle')
    await both(true)
    await host.click('#tabToggle')
    await both(false)
    await fixture.movie.evaluate(()=>history.replaceState(null,'','/watch?id=11381'))
    await revealRequest()
    assert.ok(!await guest.isVisible('#tabToggle'))
    await host.evaluate(()=>stopShare())
    await guest.waitForFunction(()=>!room.sharing&&!tabControl.active)
    assert.deepEqual(errors,[])
    console.log('PASS link and target validation, pause both ways, manual pause, voice, chat, volume, touch, fullscreen fallback, keyboard, stale command, interrupted play, fallback, wrong film and stop')
  }finally{await fixture.close()}
}
test(true).then(()=>test(false)).catch(e=>{console.error(e);process.exitCode=1})
