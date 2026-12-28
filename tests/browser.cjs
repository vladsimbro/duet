'use strict'
const {existsSync,readFileSync}=require('node:fs')
const {join:pathJoin}=require('node:path')
const {chromium}=existsSync(pathJoin(__dirname,'../work/pw/index.js'))
  ? require('../work/pw/index.js') : require('playwright')
const {makeFilm}=require('./film.cjs')
const filmURL='https://media.example.org/clock.webm'
let fixture

function launch(){
  return chromium.launch({
    ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),
    headless:true,args:['--use-fake-device-for-media-stream']
  })
}

// Any fixture URL on this origin can stand for a second film during a source change.
// Chromium reads sparse ranges when seeking before the entire response has loaded.
async function serveFilm(route,demo=false){
  const media=demo?readFileSync(pathJoin(__dirname,'../demo.mp4')):await (fixture??=makeFilm())
  const request=route.request()
  const headers={'accept-ranges':'bytes','access-control-allow-origin':'*',
    'access-control-allow-headers':'Range','content-type':demo?'video/mp4':'video/webm'}
  if(request.method()==='OPTIONS')return route.fulfill({status:204,headers})
  const range=request.headers().range
  let start=0,end=media.length-1
  if(range){
    const parts=/^bytes=(\d*)-(\d*)$/.exec(range)
    if(parts?.[1]){
      start=Number(parts[1])
      if(parts[2])end=Math.min(end,Number(parts[2]))
    }else if(parts?.[2])start=Math.max(0,media.length-Number(parts[2]))
    else start=media.length
    if(start>end)return route.fulfill({status:416,headers:{...headers,'content-range':'bytes */'+media.length}})
    headers['content-range']='bytes '+start+'-'+end+'/'+media.length
  }
  headers['content-length']=String(end-start+1)
  return route.fulfill({status:range?206:200,headers,
    body:request.method()==='HEAD'?undefined:media.subarray(start,end+1)})
}

async function join(browser,url,nick,{host=false,mobile=false,limit=3,password='',
  viewport,initScript,permissions=[]}={}){
  const site=new URL(url)
  if(site.protocol!=='http:'||site.hostname!=='127.0.0.1')throw Error('Use tests/stand.cjs on loopback')
  const page=await browser.newPage({isMobile:mobile,hasTouch:mobile,permissions,
    viewport:viewport??(mobile?{width:375,height:667}:{width:1366,height:768})})
  page.setDefaultTimeout(15000)
  try{
    await page.context().route('**/*',route=>{
      const origin=new URL(route.request().url()).origin
      if(origin===site.origin)return route.continue()
      if(route.request().url()==='https://vladsimbro.github.io/duet/demo.mp4')return serveFilm(route,true)
      if(origin==='https://media.example.org')return serveFilm(route)
      return route.abort('blockedbyclient')
    })
    if(initScript)await page.addInitScript(initScript)
    await page.goto(url)
    await page.fill('#nick',nick)
    if(host){
      await page.selectOption('#limit',String(limit))
      if(password)await page.check('#locked')
    }
    if(password)await page.fill('#pass',password)
    await page.click('#enter')
    await page.waitForSelector('#leave')
    await page.waitForFunction(()=>typeof room!=='undefined'&&!!room)
    return page
  }catch(error){
    await page.close().catch(()=>{})
    throw error
  }
}

async function load(page,url=filmURL){
  // Exclude one-time fixture encoding from source validation and timing.
  await (fixture??=makeFilm())
  await page.click(await page.isVisible('#changeFilm')?'#changeFilm':'#openSource')
  await page.fill('#filmUrl',url)
  await page.click('#loadFilm')
  await page.locator('#source').waitFor({state:'hidden'})
}

async function ready(page){
  await page.waitForFunction(()=>{
    const video=document.getElementById('film')
    return shared.active&&video.readyState>=2&&!video.seeking
  })
}

async function seek(page,seconds){
  await ready(page)
  const revision=await page.evaluate(()=>shared.state.revision)
  await page.fill('#seek',String(seconds))
  await page.waitForFunction(rev=>shared.state.revision>rev,revision)
  await ready(page)
}

async function waitForState(page,state,revision=0){
  await page.waitForFunction(({state,revision})=>{
    const video=document.getElementById('film')
    return shared.state?.state===state&&shared.state.revision>=revision&&
      (state==='idle'||(video.readyState>=2&&!video.seeking&&video.paused===(state!=='playing')))
  },{state,revision})
}

module.exports={launch,join,load,seek,waitForState,ready,filmURL}
