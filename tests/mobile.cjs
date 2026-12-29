'use strict'
// Chromium touch viewports, not iOS. The only network endpoint is the loopback
// stand. Two synthetic cross-origin documents model the page and its player.
const assert=require('node:assert/strict')
const {mkdirSync,existsSync}=require('node:fs')
const {resolve}=require('node:path')
const {start}=require('./stand.cjs')
const {launch}=require('./browser.cjs')

const sizes=[[320,568],[375,667],[390,844],[568,320],[667,375],[932,430]]
const screens=process.argv.includes('--screens')
const webKit=process.argv.includes('--webkit')
const work=resolve(__dirname,'../work')
const watch='https://gimobrimo.lat/watch?id=11380'
const player='https://theatre.standoffyc.com/fixture'
const mockPage='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<style>html,body{height:100%;margin:0;color:#e4e6ec;background:#1a2030;font:15px system-ui}'+
  'iframe{display:block;width:100%;height:62%;border:0}section{display:grid;place-items:center;height:38%}</style>'+
  '<iframe title="Тестовый плеер" src="'+player+'"></iframe>'+
  '<section>Сезон 1 · Серия 1</section>'
const mockPlayer='<!doctype html><meta charset="utf-8"><style>body{display:grid;place-items:center;height:100dvh;margin:0;background:#090c15}'+
  'button{width:48px;height:48px;background:#d9e3fa;color:#171c28;font-size:20px;border:0;border-radius:50%}</style>'+
  '<button aria-label="Запустить">▶</button>'
const problems=[]

async function snap(page,name){
  if(screens)await page.screenshot({path:resolve(work,'mobile8-'+(webKit?'wk-':'')+name+'.png')})
}

async function settle(page){
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))
}

async function resize(page,width,height){
  await page.setViewportSize({width,height})
  await page.evaluate(()=>scrollTo(0,0))
  await settle(page)
}

async function survey(page,name,ids,{film=false,expanded=false}={}){
  const viewport=page.viewportSize()
  const result=await page.evaluate(({ids,viewport,film,expanded})=>{
    const issues=[]
    const {width:w,height:h}=viewport
    const stage=document.getElementById('stage').getBoundingClientRect()
    if(document.documentElement.scrollWidth>w+1)issues.push('horizontal overflow')
    for(const id of ids){
      const el=document.getElementById(id)
      const r=el?.getBoundingClientRect()
      if(!r||r.width<40||r.height<40||r.left< -1||r.right>w+1){
        issues.push(id+' missing, too small or clipped')
        continue
      }
      // Scrolling vertically to finish the initial form is allowed.
      if(film){
        if(r.top< -1||r.bottom>h+1)issues.push(id+' outside viewport')
        else if(!el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))issues.push(id+' covered')
      }
    }
    if(film){
      const slot=document.getElementById('embedSlot')
      const frame=document.getElementById('embedFrame')
      if(slot.scrollHeight>slot.clientHeight+1||slot.scrollWidth>slot.clientWidth+1)issues.push('nested scroll in embedSlot')
      if(frame.clientHeight<100||frame.clientWidth<250)issues.push('iframe too small')
      if(expanded&&[stage.left,stage.top,stage.width-w,stage.height-h].some(v=>Math.abs(v)>1)){
        issues.push('expanded stage '+Math.round(stage.width)+'x'+Math.round(stage.height)+' instead of '+w+'x'+h)
      }
    }
    return {issues,rect:[stage.x,stage.y,stage.width,stage.height].map(Math.round)}
  },{ids,viewport,film,expanded})
  if(result.issues.length)problems.push(name+' '+result.issues.join(', '))
  return result.rect
}

async function toggleSize(page,id){
  try{await page.tap('#full',{timeout:1500})}
  catch(error){
    if(error.name!=='TimeoutError')throw error
    // Fail the check, then recover to diagnose the remaining orientations.
    problems.push(id+' fullscreen button unreachable by touch')
    await page.locator('#full').evaluate(el=>el.click())
  }
}

async function enter(browser,url,role){
  const host=role==='host'
  const origin=new URL(url).origin
  assert.ok(origin.startsWith('http://127.0.0.1:'))
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:568},serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  page.on('pageerror',err=>problems.push(role+' '+err.message))
  await page.context().route('**/*',route=>{
    const u=route.request().url()
    if(new URL(u).origin===origin)return route.continue()
    if(u===watch||u===player)return route.fulfill({contentType:'text/html',body:u===watch?mockPage:mockPlayer})
    return route.abort('blockedbyclient')
  })
  await page.addInitScript(()=>{
    if(top===window)Object.defineProperty(Element.prototype,'requestFullscreen',{value:undefined})
  })
  await page.goto(url)
  await page.waitForSelector('#enter:enabled')
  await page.fill('#nick',host?'ВедущийСОченьДлиннымИменем':'ЗрительСОченьДлиннымИменем')
  if(host)await page.fill('#title','ОченьДлинноеНазваниеКомнатыБезПробелов')
  for(const [w,h] of sizes){
    await resize(page,w,h)
    await survey(page,role+'-login-'+w,['nick','enter',...host?['title']:[]])
    if(w===320||w===568)await snap(page,role+'-login-'+w)
  }
  await resize(page,320,568)
  await page.tap('#enter')
  await page.waitForSelector('#leave')
  await page.waitForFunction(()=>!!room)
  return page
}

async function inspect(page,role){
  await page.waitForSelector('#embedFrame')
  assert.equal(await page.getAttribute('#embedFrame','src'),watch)
  await page.frameLocator('#embedFrame').frameLocator('iframe').locator('button').waitFor()
  const inner=page.frame({url:player})
  const controls=['embedFrame','embedCountdown','embedPause','mic','full']
  const all=[...controls,'embedReload',...role==='host'?['embedClose']:[]]
  for(const [width,height] of sizes){
    const id=role+'-'+width
    await resize(page,width,height)
    const dimensions=await page.locator('#embedFrame').evaluate(el=>[el.clientWidth,el.clientHeight])
    await inner.waitForFunction(([w,h])=>Math.abs(innerWidth-w)<=1&&Math.abs(innerHeight-h*.62)<=2,dimensions)
    await settle(page)
    const before=await survey(page,id,all,{film:true})
    await snap(page,id)
    await toggleSize(page,id)
    await page.waitForSelector('#stage.expanded')
    await settle(page)
    await survey(page,id+'-expanded',controls,{film:true,expanded:true})
    if(width===320||width===932)await snap(page,id+'-expanded')
    await toggleSize(page,id+'-expanded')
    await page.waitForSelector('#stage.expanded',{state:'detached'})
    await settle(page)
    const after=await survey(page,id+'-restored',all,{film:true})
    if(before.some((n,i)=>Math.abs(n-after[i])>1))problems.push(id+' stage did not restore')
  }
}

async function run(){
  if(screens)mkdirSync(work,{recursive:true})
  const stand=await start()
  let browser,host
  try{
    if(webKit){
      const {webkit}=existsSync(resolve(work,'pw/index.js'))?require('../work/pw/index.js'):require('playwright')
      browser=await webkit.launch({headless:true})
    }else browser=await launch()
    host=await enter(browser,stand.url,'host')
    const guest=await enter(browser,host.url(),'guest')
    await host.waitForFunction(()=>room.members.length===2)
    await host.tap('#openSource')
    await host.fill('#filmUrl','https://gimobrimo.lat/film/11380/')
    await snap(host,'source-320')
    await host.tap('#loadFilm')
    await inspect(host,'host')
    await inspect(guest,'guest')
    await host.tap('#embedClose')
    await guest.waitForSelector('#embedFrame',{state:'detached'})
    assert.ok(!problems.length,problems.join('\n'))
    console.log('PASS mobile host and guest, six sizes, long names, iframe, controls, fullscreen fallback and restoration')
  }finally{
    await host?.evaluate(()=>session&&api('leave')).catch(()=>{})
    await browser?.close()
    await stand.close()
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
