'use strict'
// Public origins are required for MV3 matches and the Capture Handle boundary.
// All content below comes from local fixtures or the in-memory loopback Worker.
// No real web page, film, microphone, desktop or existing profile is used.
const {existsSync,readFileSync,mkdtempSync,realpathSync,rmSync,mkdirSync}=require('node:fs')
const {resolve,dirname}=require('node:path')
const {randomUUID}=require('node:crypto')
const {start}=require('./stand.cjs')
const {makeFilm}=require('./film.cjs')
const root=resolve(__dirname,'..')
const {chromium,webkit}=existsSync(resolve(root,'work/pw/index.js'))?require('../work/pw/index.js'):require('playwright')
const duet='https://vladsimbro.github.io'
const watch='https://gimobrimo.lat/watch?id=11380'
const player='https://theatre.standoffyc.com'
const title='DuetFixture-'+randomUUID()

const movieHTML='<!doctype html><title>'+title+'</title>'+
  '<style>body{margin:0}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>'+
  '<iframe allow="autoplay; fullscreen" src="'+player+'/fixture"></iframe>'

// The top 10% of the shared tab is a 16-bit binary timecode, LSB at the left.
// At the guest read the centre of each stripe at y=5%, then divide by 25.
const playerHTML='<!doctype html><style>body{margin:0;background:black}'+
  '#fixtureVideo{width:100vw;height:100vh;object-fit:contain}'+
  'canvas{position:fixed;top:0;left:0;width:100%;height:10%;pointer-events:none;image-rendering:pixelated}</style>'+
  '<video hidden></video><video id="fixtureVideo" src="/clock.webm" playsinline preload="auto"></video>'+
  '<canvas width="16" height="1"></canvas><script>('+function(){
    const video=document.getElementById('fixtureVideo')
    const paint=document.querySelector('canvas').getContext('2d')
    function mark(_,meta){
      const ticks=Math.round(meta.mediaTime*25)
      for(let i=0;i<16;i++){
        paint.fillStyle=(ticks>>i)&1?'white':'black'
        paint.fillRect(i,0,1,1)
      }
      video.requestVideoFrameCallback(mark)
    }
    video.requestVideoFrameCallback(mark)
    video.onclick=()=>video.paused?video.play():video.pause()
  }.toString()+')()</script>'

function movieRange(route,bytes){
  const range=route.request().headers().range
  const headers={'content-type':'video/webm','accept-ranges':'bytes'}
  if(!range)return route.fulfill({body:bytes,headers})
  const match=/^bytes=(\d+)-(\d*)$/.exec(range)
  const start=Number(match?.[1]),end=Math.min(match?.[2]?Number(match[2]):bytes.length-1,bytes.length-1)
  if(!match||start>end)return route.fulfill({status:416,headers:{'content-range':'bytes */'+bytes.length}})
  headers['content-range']='bytes '+start+'-'+end+'/'+bytes.length
  return route.fulfill({status:206,headers,body:bytes.subarray(start,end+1)})
}

function offlineRoutes(stand,film){
  return async route=>{
    const req=route.request()
    const {origin,href,pathname}=new URL(req.url())
    if(href===watch)return route.fulfill({contentType:'text/html',body:movieHTML})
    if(href===player+'/fixture')return route.fulfill({contentType:'text/html',body:playerHTML})
    if(href===player+'/clock.webm')return movieRange(route,film)
    if(origin!==duet)return route.abort('blockedbyclient')
    const post=req.method()==='POST'&&['/api','/live'].includes(pathname)
    if(!post&&!(req.method()==='GET'&&/^\/duet\/[\w.-]*$/.test(pathname)))return route.abort('blockedbyclient')
    const path=post?pathname.slice(1):pathname.slice('/duet/'.length)
    const result=await fetch(stand.url+path,{method:req.method(),redirect:'error',body:post?req.postDataBuffer():undefined})
    const headers={'content-type':result.headers.get('content-type')||'text/plain'}
    if(result.headers.has('x-sequence'))headers['x-sequence']=result.headers.get('x-sequence')
    return route.fulfill({status:result.status,headers,body:Buffer.from(await result.arrayBuffer())})
  }
}

async function launchFixture({rtt=40,extension=true,webKitGuest=false}={}){
  const work=resolve(root,'work'),addon=resolve(root,'extension')
  mkdirSync(work,{recursive:true})
  const file=resolve(work,'extension-browser.txt')
  const browserPath=process.env.DUET_TEST_CHROME||(existsSync(file)&&readFileSync(file,'utf8').trim())
  if(!browserPath)throw Error('Set DUET_TEST_CHROME to the Chrome for Testing executable')
  if(extension&&!existsSync(resolve(addon,'manifest.json')))throw Error('Missing extension/manifest.json')
  const bytes=await makeFilm()
  const profile=mkdtempSync(resolve(work,'tab-profile-'))
  let stand,ctx,mobile,host,guest,movie,frame,secondBrowser
  async function close(){
    await host?.evaluate(()=>session&&api('leave')).catch(()=>{})
    try{await mobile?.close();await secondBrowser?.close()}finally{
      try{await ctx?.close()}finally{
        await stand?.close()
        if(existsSync(profile)&&dirname(realpathSync(profile))===realpathSync(work))
          rmSync(profile,{recursive:true,maxRetries:5,retryDelay:200})
      }
    }
  }
  try{
    stand=await start({rtt})
    // Never auto-select a monitor or other window. The random title exists
    // solely in our generated movie tab. Capture Handle needs a regular profile.
    ctx=await chromium.launchPersistentContext(profile,{
      executablePath:resolve(root,browserPath),chromiumSandbox:true,headless:true,viewport:{width:1280,height:720},
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.local','--auto-select-tab-capture-source-by-title='+title,
        ...extension?['--disable-extensions-except='+addon,'--load-extension='+addon]:[]]
    })
    if(webKitGuest)secondBrowser=await webkit.launch({headless:true})
    mobile=await (secondBrowser||ctx.browser()).newContext({isMobile:true,hasTouch:true,viewport:{width:375,height:667}})
    for(const context of [ctx,mobile]){
      context.setDefaultTimeout(15000)
      if(webKitGuest&&context===mobile){
        // WebKit interception can discard Blob request bodies. Let the guest
        // use the actual loopback server and keep external requests blocked.
        await context.route('**/*',route=>route.request().url().startsWith(stand.url)?route.continue():route.abort())
      }else await context.route('**/*',offlineRoutes(stand,bytes))
    }
    host=ctx.pages()[0]||await ctx.newPage()
    guest=await mobile.newPage()
    for(const p of [host,guest]){
      await p.goto(p===host?duet+'/duet/':webKitGuest?stand.url+new URL(host.url()).hash:host.url())
      await p.fill('#nick',p===host?'Host':'Guest')
      await p.click('#enter')
      await p.waitForFunction(()=>typeof room!=='undefined'&&!!room)
    }
    await host.waitForFunction(()=>room.members.length===2)
    async function openMovie({rejectWrongFilm=false}={}){
      await host.bringToFront()
      await host.click('#openSource')
      await host.fill('#filmUrl','https://gimobrimo.lat/film/11380/')
      await host.click('#tabOption > summary')
      const [tab]=await Promise.all([ctx.waitForEvent('page'),host.click('#openTabFilm')])
      movie=tab
      await movie.waitForURL(watch)
      await movie.bringToFront()
      frame=movie.frame({url:player+'/fixture'})
      if(!frame)throw Error('Synthetic iframe was not opened')
      await frame.waitForFunction(()=>document.querySelector('#fixtureVideo')?.readyState>=2)
      await frame.locator('#fixtureVideo').evaluate(el=>{el.currentTime=754})
      await frame.waitForFunction(()=>!document.querySelector('#fixtureVideo').seeking)
      await frame.click('#fixtureVideo')
      await frame.waitForFunction(()=>document.querySelector('#fixtureVideo').currentTime>754.1)
      await host.bringToFront()
      if(rejectWrongFilm){
        await movie.evaluate(()=>history.replaceState(null,'','/watch?id=11381'))
        await host.click('#captureMovie')
        await host.waitForFunction(()=>document.getElementById('sourceError').textContent.includes('Показ не начат'))
        if(await host.evaluate(()=>!!display||room.sharing))throw Error('Shared the wrong tab')
        await movie.evaluate(()=>history.replaceState(null,'','/watch?id=11380'))
      }
      await host.click('#captureMovie')
      await host.waitForFunction(()=>display?.active&&video.videoWidth>0)
      const capture=await host.evaluate(()=>{
        const track=display.getVideoTracks()[0]
        return {surface:track.getSettings().displaySurface,origin:track.getCaptureHandle()?.origin}
      })
      if(capture.surface!=='browser'||(extension&&capture.origin!==new URL(watch).origin))
        throw Error('Expected the synthetic Chrome tab and its Capture Handle')
      await guest.waitForFunction(()=>room.sharing&&((video.videoWidth>0&&!video.paused)||!relayCanvas.hidden),null,{timeout:30000})
    }
    return {host,guest,get movie(){return movie},get frame(){return frame},openMovie,close}
  }catch(error){await close();throw error}
}
module.exports={launchFixture}
