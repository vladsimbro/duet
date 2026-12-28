'use strict'
// Layout, keyboard, touch and mixed-version coverage with a private loopback room.
const assert=require('node:assert/strict')
const {start}=require('./stand.cjs')
const {launch,join,load,ready,seek,waitForState}=require('./browser.cjs')
const {existsSync,mkdirSync}=require('node:fs')
const {resolve}=require('node:path')
const work=resolve(__dirname,'../work')
async function shot(page,name){
  await page.screenshot({path:resolve(work,'shared-'+name+'.png')})
}
async function check(page){
  const sizes=await page.evaluate(()=>{
    const keys=['toggleFilm','mic','muteFilm','full','volume','film']
    return {overflow:document.documentElement.scrollWidth>innerWidth,
      offscreen:keys.filter(key=>{
        const el=document.getElementById(key),rect=el.getBoundingClientRect()
        return rect.top<0||rect.bottom>innerHeight||rect.width<40||rect.height<(key==='volume'?30:43)
      })}
  })
  assert.deepEqual(sizes,{overflow:false,offscreen:[]})
  const axe=resolve(work,'axe.min.js')
  if(existsSync(axe)){
    if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({path:axe})
    const violations=await page.evaluate(async()=>(await axe.run()).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]))
    console.log(page.viewportSize(),violations)
    assert.deepEqual(violations,[])
  }
}
async function run(){
  mkdirSync(work,{recursive:true})
  const stand=await start()
  let browser,host
  try{
    browser=await launch()
    host=await join(browser,stand.url,'Анна',{host:true})
    const viewer=await join(browser,host.url(),'Миша',{mobile:true})
    await shot(host,'waiting')
    await host.click('#openSource')
    await host.fill('#filmUrl','https://media.example.org/clock.webm?private=yes')
    await host.press('#filmUrl','Enter')
    await host.waitForFunction(()=>!!document.querySelector('#sourceError').textContent)
    assert.ok(await host.isVisible('#fallbackTab'))
    await host.route('https://media.example.org/stream.mp4',route=>route.fulfill({
      path:resolve(__dirname,'../demo.mp4'),contentType:'video/mp4'
    }))
    await host.fill('#filmUrl','https://media.example.org/stream.mp4')
    await host.click('#loadFilm')
    await host.waitForFunction(()=>document.querySelector('#sourceError').textContent.includes('перемоткой'))
    assert.equal(await host.evaluate(()=>shared.state.revision),0)
    await host.keyboard.press('Escape')
    await load(host)
    await ready(viewer)
    await seek(host,754)
    await waitForState(viewer,'paused',2)
    await host.focus('#toggleFilm')
    await host.keyboard.press('Space')
    await waitForState(viewer,'playing',3)
    await viewer.tap('#toggleFilm')
    await waitForState(host,'paused',4)
    await shot(host,'desktop')
    await check(host)
    for(const [width,height] of [[375,667],[667,375],[320,568],[430,930]]){
      await viewer.setViewportSize({width,height})
      await viewer.evaluate(()=>window.scrollTo(0,0))
      await shot(viewer,width)
      await check(viewer)
    }
    await viewer.tap('#full')
    await viewer.waitForFunction(()=>!!document.fullscreenElement)
    await viewer.tap('#full')
    await viewer.waitForFunction(()=>!document.fullscreenElement)
    assert.equal(await host.evaluate(()=>shared.state.revision),4)
    await host.click('#changeFilm')
    await host.click('#clearFilm')
    await waitForState(viewer,'idle',5)
    await host.click('#openSource')
    await host.click('#demoFilm')
    await host.click('#loadFilm')
    await waitForState(viewer,'paused',6)
    await viewer.tap('#toggleFilm')
    await waitForState(host,'playing',7)
    await host.click('#toggleFilm')
    await waitForState(viewer,'paused',8)
    assert.ok(await viewer.evaluate(()=>Math.abs(shared.state.duration-30)<.1))
    console.log('PASS layout, keyboard, touch, fullscreen, source validation')
  }finally{
    await host?.evaluate(()=>api('leave')).catch(()=>{})
    await browser?.close()
    await stand.close()
  }
  for(const oldServer of [true,false]){
    const site=await start({baseline:!oldServer,oldServer})
    let client,owner
    try{
      client=await launch()
      owner=await join(client,site.url,'A',{host:true,password:'QA'})
      const guest=await join(client,owner.url(),'B',{mobile:true,password:'QA'})
      assert.ok(!await owner.isVisible('#openSource'))
      await guest.fill('#text','test')
      await guest.press('#text','Enter')
      await owner.waitForFunction(()=>document.getElementById('messages').textContent.includes('test'))
      console.log('PASS mixed versions, old API',oldServer)
    }finally{
      await owner?.evaluate(()=>api('leave')).catch(()=>{})
      await client?.close()
      await site.close()
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
