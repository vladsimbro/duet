// node tests/screen.cjs [--baseline] [--drop-answer]
// Local T04, T05, T06, T10 & L01. All clocks are on one machine.
const assert = require('node:assert/strict')
const {existsSync} = require('node:fs')
const {start} = require('./stand.cjs')
const {chromium} = existsSync(require('node:path').join(__dirname, '../work/pw/index.js'))
  ? require('../work/pw/index.js') : require('playwright')
const baseline = process.argv.includes('--baseline')
const dropAnswer = process.argv.includes('--drop-answer')

function summarize(values) {
  const sorted = values.slice().sort((a,b) => a-b)
  const p = q => sorted[Math.ceil(sorted.length * q) - 1] ?? null
  return {n: sorted.length, p50: p(.5), p95: p(.95), max: p(1)}
}

// Inject sources, never request a real microphone, screen capture or STUN service.
function syntheticMedia(drop) {
  const RTC = window.RTCPeerConnection
  window.RTCPeerConnection = class extends RTC {
    constructor(options) { super({...options, iceServers: []}) }
  }
  if (drop) {
    const fetch = window.fetch
    window.fetch = (url, options) => {
      if (String(url).endsWith('/api') && JSON.parse(options.body)?.data?.description?.type === 'answer') {
        window.answerDropped = true
        return Promise.resolve(Response.json({ok:true}))
      }
      return fetch(url,options)
    }
  }
  let ticker
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  const g = canvas.getContext('2d')
  function draw() {
    const time = Math.floor(Date.now()/10)
    for (let i=0; i<16; i++) {
      g.fillStyle = (time >>> i) & 1 ? 'white' : 'black'
      g.fillRect(i*80,0,80,720)
    }
  }
  window.freeze = stop => {
    clearInterval(ticker)
    if (!stop) { draw(); ticker = setInterval(draw,33) }
  }
  const outputs = {}
  function signal(name) {
    const dest = outputs[name] = ctx.createMediaStreamDestination()
    return dest.stream.getAudioTracks()[0]
  }
  navigator.mediaDevices.getUserMedia = async () => new MediaStream([signal('voice')])
  navigator.mediaDevices.getDisplayMedia = async () => {
    window.freeze(false)
    const stream = canvas.captureStream(30)
    stream.addTrack(signal('film'))
    return stream
  }

  // Distinct frequency bins pair each pulse to its own send time even with packet loss.
  // Stops at the receiving audio graph. No microphone or physical speakers are measured.
  const frequencies = [900, 2500, 1300, 3300, 1700, 2900, 2100, 500]
  const voice = {received:[]}, film = {received:[]}
  function monitor(channel) {
    const fft = ctx.createAnalyser()
    fft.fftSize = 512
    fft.smoothingTimeConstant = 0
    const data = new Float32Array(fft.frequencyBinCount)
    setInterval(() => {
      fft.getFloatFrequencyData(data)
      const peak = Math.max(...data)
      if (peak < -34) return
      const hz = data.indexOf(peak) * ctx.sampleRate / fft.fftSize
      const shift = channel===voice && !host ? 200 : 0
      const i = frequencies.findIndex(target => Math.abs(hz - target - shift) < 90)
      if (i !== -1) channel.received[i] ??= Date.now()
    },8)
    return fft
  }
  window.observeAudio = () => {
    const speech = monitor(voice)
    // Direct voice uses the RTC track, relay voice uses scheduled PCM buffers.
    const link = [...links.values()][0]
    if (!link.relay) link.sources[0].connect(speech)
    if (!host) filmGain.connect(monitor(film))
    const create = ctx.createBufferSource.bind(ctx)
    ctx.createBufferSource = () => {
      const node = create()
      const connect = node.connect.bind(node)
      node.connect = dest => {
        if (dest === ctx.destination) connect(speech)
        return connect(dest)
      }
      return node
    }
  }
  window.pulses = () => {
    voice.received = []
    film.received = []
    window.sent = []
    frequencies.forEach((hz,i) => setTimeout(() => {
      window.sent[i] = Date.now()
      for (const [channel,dest] of Object.entries(outputs)) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        gain.gain.value = .4
        osc.frequency.value = hz + (host && channel==='voice' ? 200 : 0)
        osc.connect(gain).connect(dest)
        osc.start()
        osc.stop(ctx.currentTime + .2)
      }
    }, 250 + i*1000))
  }
  window.results = () => ({sent:window.sent, voice:voice.received, film:film.received})
}

async function frameAges(mode) {
  const el = mode === 'relay' ? relayCanvas : video
  const c = document.createElement('canvas')
  c.width = 160
  c.height = 90
  const g = c.getContext('2d',{willReadFrequently:true})
  const start = performance.now(), values = []
  let prev = -1
  while (performance.now()-start < 12000) {
    g.drawImage(el,0,0,160,90)
    const pixels = g.getImageData(0,45,160,1).data
    let t = 0
    for (let i=0; i<16; i++) if (pixels[(i*10+5)*4] > 127) t += 2**i
    if (t !== prev) {
      values.push(((Math.floor(Date.now()/10)-t+65536)%65536)*10)
      prev = t
    }
    await new Promise(resolve => setTimeout(resolve,16))
  }
  return values
}

async function receiverStats() {
  const link = [...links.values()][0]
  if (link.relay) return {width:link.width}
  const stats = await link.pc.getStats()
  const inbound = [...stats.values()].find(s => s.type==='inbound-rtp' && s.kind==='video')
  const pair = [...stats.values()].find(s => s.type==='candidate-pair' && s.nominated)
  return {
    width:video.videoWidth, decoded:inbound?.framesDecoded, dropped:inbound?.framesDropped,
    lost:inbound?.packetsLost, jitter:inbound?.jitter, rtt:pair?.currentRoundTripTime
  }
}

async function measure(a,b,mode) {
  await b.waitForTimeout(1500)
  await Promise.all([a,b].map(p => p.evaluate(() => window.pulses())))
  const values = await b.evaluate(frameAges, mode)
  const [host,guest] = await Promise.all([a,b].map(p => p.evaluate(() => window.results())))
  const frames = values.filter(x => x <= 12000)
  const delay = (sent,received) => {
    assert.equal(sent.length,8)
    const times = sent.map((t,i) => received[i]-t).filter(x => x >= 0)
    return {...summarize(times), missed: sent.length-times.length}
  }
  const report = {
    mode, baseline, dropAnswer, receiver: await b.evaluate(receiverStats),
    frameAge: {...summarize(frames), invalid: values.length-frames.length},
    hostVoice: delay(host.sent,guest.voice), guestVoice: delay(guest.sent,host.voice),
    tabAudio: delay(host.sent,guest.film)
  }
  console.log(JSON.stringify(report))
  assert.ok(frames.length>10, 'Moving picture missing')
  for (const channel of ['hostVoice','guestVoice','tabAudio']) {
    assert.ok(report[channel].n >= 6, 'Audio pulses missing on '+channel)
  }
}

async function checkPause(a,b) {
  // A static image at the sender must not trigger the local resume button.
  await a.evaluate(() => window.freeze(true))
  await b.waitForTimeout(3500)
  assert.equal(await b.locator('#recoverScreen').isVisible(),false)
  assert.equal(await b.evaluate(() => video.paused),false)
  await a.evaluate(() => window.freeze(false))
  await b.waitForTimeout(500)
  const paused = await b.evaluate(() => {
    video.pause()
    return {start:Date.now(),position:video.currentTime}
  })
  if (baseline) await b.waitForTimeout(13700)
  else await b.waitForSelector('#recoverScreen',{timeout:3000})
  const result = await b.evaluate(({start,position}) => ({
    elapsedMs: Date.now()-start, movement: video.currentTime-position,
    paused: video.paused, width: video.videoWidth, status: $('connection').textContent
  }),paused)
  console.log(JSON.stringify({T06: result,baseline}))
  assert.ok(result.paused && result.width > 0 && result.movement < .1)
  if (baseline) await b.evaluate(() => video.play())
  else {
    assert.ok(result.elapsedMs <= 3000)
    await b.tap('#recoverScreen')
    await b.waitForSelector('#recoverScreen',{state:'hidden',timeout:3000})
  }
  await b.waitForFunction(time => !video.paused && video.currentTime > time+.1,paused.position)
}

async function run() {
  const server = await start({baseline})
  let browser, a
  try {
    const chrome = process.env.CHROME_PATH
    browser = await chromium.launch(chrome ? {executablePath:chrome} : {channel:'chrome'})
    a = await browser.newPage({viewport:{width:1366,height:768}})
    const b = await browser.newPage({viewport:{width:375,height:667},isMobile:true,hasTouch:true})
    const errors = []
    const password = 'QA-'+Date.now()
    for (const p of [a,b]) {
      p.setDefaultTimeout(22000)
      p.on('pageerror', e => errors.push(e.name))
      await p.addInitScript(syntheticMedia,p===b && dropAnswer)
      await p.route('**/*', route => new URL(route.request().url()).origin === new URL(server.url).origin
        ? route.continue() : route.abort())
      await p.goto(p===a ? server.url : a.url())
      await p.fill('#nick',p===a ? 'A' : 'B')
      if (p===a) await p.check('#locked')
      await p.fill('#pass',password)
      await p.click('#enter')
      await p.waitForSelector('#leave')
      await p.click('#mic')
    }
    for (const p of [a,b]) {
      await p.waitForFunction(relay => {
        const link = [...links.values()][0]
        return relay ? link?.relay : link?.pc?.connectionState === 'connected'
      },dropAnswer)
      await p.evaluate(() => window.observeAudio())
    }
    if (dropAnswer) assert.equal(await b.evaluate(() => window.answerDropped),true)
    const share = () => a.click('#start:visible, #share:visible')
    await share()
    if (!dropAnswer) {
      await b.waitForFunction(() => video.videoWidth>0 && video.currentTime>0 && room.sharing)
      await measure(a,b,'direct')
      await checkPause(a,b)
      await a.evaluate(() => stopShare())
      await b.waitForFunction(() => !room.sharing && !$('empty').hidden)
      await share()
      await b.waitForFunction(() => room.sharing && !video.paused && video.videoWidth>0)
      await b.click('#backup')
    }
    await b.waitForFunction(() => !relayCanvas.hidden)
    await measure(a,b,'relay')
    await a.evaluate(() => stopShare())
    await b.waitForFunction(() => !room.sharing && !$('empty').hidden && relayCanvas.hidden)
    assert.deepEqual(errors,[])
    console.log('PASS', {baseline,dropAnswer})
  } finally {
    await a?.evaluate(() => session && api('leave')).catch(()=>{})
    await browser?.close()
    await server.close()
  }
}

run().catch(error => {console.error(error); process.exitCode = 1})
