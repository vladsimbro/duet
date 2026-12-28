'use strict'
// Offline, seekable 15-minute fixture for the shared player. No downloaded media.
// Run with node tests/film.cjs, or use (await makeFilm()) as a video/webm response.
const fs=require('node:fs/promises')
const path=require('node:path')
const cache=path.resolve(__dirname,'../work/clock-v1.webm')

async function makeFilm(){
  try{return await fs.readFile(cache)}catch(e){if(e.code!=='ENOENT')throw e}
  let chromium
  try{({chromium}=require('playwright'))}catch{({chromium}=require('../work/pw/index.js'))}
  const browser=await chromium.launch(process.env.CHROME_PATH?
    {executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
  try{
    // WebCodecs needs a secure context. Serve a blank page entirely in Playwright.
    const page=await browser.newPage()
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
    await page.goto('https://media.example.org/')
    const data=Buffer.from(await page.evaluate(encode),'base64')
    await fs.mkdir(path.dirname(cache),{recursive:true})
    const temp=cache+'.'+process.pid+'.tmp'
    await fs.writeFile(temp,data)
    await fs.rename(temp,cache)
    return data
  }finally{await browser.close()}
}

// Runs in Chrome. Keep the fixture independent of ffmpeg and third-party muxers.
async function encode(){
  const width=256,height=144,seconds=900,fps=25
  const images=[],pulses=[]
  let encoderError
  const error=e=>{encoderError=e}
  const collect=frames=>chunk=>{
    const bytes=new Uint8Array(chunk.byteLength)
    chunk.copyTo(bytes)
    frames.push(bytes)
  }
  const encoder=new VideoEncoder({output:collect(images),error})
  encoder.configure({codec:'vp8',width,height,framerate:fps,bitrate:72000,latencyMode:'quality'})
  const ctx=new OffscreenCanvas(width,height).getContext('2d',{alpha:false,willReadFrequently:true})
  const two=n=>String(n).padStart(2,'0')
  ctx.textAlign='center'
  for(let i=0;i<seconds*fps;i++){
    const t=Math.floor(i/fps),step=i%fps
    if(step===0){
      ctx.fillStyle='#0f1b30'
      ctx.fillRect(0,0,width,height)
      ctx.fillStyle='#80e5cf'
      ctx.font='bold 14px monospace'
      ctx.fillText('DUET   /   25 FPS',128,30)
      ctx.fillStyle='#f6fafc'
      ctx.font='bold 56px monospace'
      ctx.fillText(two(Math.floor(t/60))+':'+two(t%60),128,90)
      ctx.fillStyle='#364865'
      ctx.fillRect(28,108,200,9)
    }
    // One segment per 40 ms frame, reset at the audio pulse.
    ctx.fillStyle='#80e5cf'
    ctx.fillRect(28+step*8,108,7,9)
    const frame=new VideoFrame(ctx.canvas,{timestamp:i*1e6/fps})
    encoder.encode(frame,{keyFrame:step===0})
    frame.close()
    if(encoder.encodeQueueSize>60)await new Promise(resolve=>encoder.ondequeue=resolve)
    if(encoderError)throw encoderError
  }
  await encoder.flush()
  encoder.close()
  // Encode once and reuse one second of Opus packets. A soft 80 ms beep each second.
  const audio=new AudioEncoder({output:collect(pulses),error})
  audio.configure({codec:'opus',sampleRate:48000,numberOfChannels:1,bitrate:16000})
  const samples=new Float32Array(48000)
  for(let i=0;i<3840;i++)samples[i]=.08*Math.sin(2*Math.PI*880*i/48000)*Math.sin(Math.PI*i/3840)
  const data=new AudioData({format:'f32',sampleRate:48000,numberOfChannels:1,
    numberOfFrames:samples.length,timestamp:0,data:samples})
  audio.encode(data)
  data.close()
  await audio.flush()
  audio.close()
  if(encoderError)throw encoderError
  if(images.length!==seconds*fps||pulses.length<50)throw Error('Missing fixture frames')

  // Minimal WebM. Millisecond ticks, one keyframe and one indexed cluster per second.
  function uint(value,size=Math.max(1,Math.ceil(Math.log2(value+1)/8))){
    return Uint8Array.from({length:size},(_,i)=>value>>>((size-i-1)*8)&255)
  }
  function float(value){
    const view=new DataView(new ArrayBuffer(8))
    view.setFloat64(0,value)
    return new Uint8Array(view.buffer)
  }
  const text=new TextEncoder()
  function el(id,...items){
    const body=items.map(v=>typeof v==='number'?uint(v):typeof v==='string'?text.encode(v):v)
    const size=body.reduce((sum,v)=>sum+v.length,0)
    const n=Math.ceil(Math.log2(size+2)/7),tag=uint(id)
    const bytes=new Uint8Array(tag.length+n+size)
    bytes.set(tag)
    bytes.set(uint(2**(7*n)+size,n),tag.length)
    let offset=tag.length+n
    for(const part of body){
      bytes.set(part,offset)
      offset+=part.length
    }
    return bytes
  }
  const header=el(0x1a45dfa3,el(0x4286,1),el(0x42f7,1),el(0x42f2,4),el(0x42f3,8),
    el(0x4282,'webm'),el(0x4287,4),el(0x4285,2))
  const info=el(0x1549a966,el(0x2ad7b1,1000000),el(0x4489,float(seconds*1000)),
    el(0x4d80,'Duet'),el(0x5741,'Duet'))
  const videoTrack=el(0xae,el(0xd7,1),el(0x73c5,1),el(0x83,1),el(0x86,'V_VP8'),
    el(0x23e383,1e9/fps),el(0xe0,el(0xb0,width),el(0xba,height)))
  const audioTrack=el(0xae,el(0xd7,2),el(0x73c5,2),el(0x83,2),el(0x86,'A_OPUS'),
    el(0x63a2,'OpusHead',Uint8Array.of(1,1,56,1,128,187,0,0,0,0,0)),
    el(0x56aa,6500000),el(0x56bb,80000000),el(0xe1,el(0xb5,float(48000)),el(0x9f,1)))
  const tracks=el(0x1654ae6b,videoTrack,audioTrack)
  const clusters=[],offsets=[]
  let offset=info.length+tracks.length
  for(let t=0;t<seconds;t++){
    const blocks=[]
    for(let i=0;i<50;i++){
      const time=uint(i*20,2)
      if(i%2===0)blocks.push(el(0xa3,0x81,time,i===0?0x80:0,images[t*fps+i/2]))
      blocks.push(el(0xa3,0x82,time,0x80,pulses[i]))
    }
    const cluster=el(0x1f43b675,el(0xe7,t*1000),...blocks)
    offsets.push(offset)
    offset+=cluster.length
    clusters.push(cluster)
  }
  // Fixed-width offsets keep the index size independent of its own insertion.
  const index=size=>el(0x1c53bb6b,...offsets.map((pos,t)=>
    el(0xbb,el(0xb3,t*1000),el(0xb7,el(0xf7,1),el(0xf1,uint(pos+size,4))))))
  const segment=el(0x18538067,info,tracks,index(index(0).length),...clusters)
  return (await new Blob([header,segment]).bytes()).toBase64()
}

module.exports={makeFilm}
if(require.main===module)makeFilm().then(buf=>console.log('clock-v1.webm',buf.length,'bytes'))
