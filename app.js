const $=id=>document.getElementById(id)
const video=$('screen')
const endpoint='https://duet-rooms-7qp9.juicycivet4.chatgpt.site/api'
const links=new Map()
// On iOS the keyboard can shift the visual viewport without resizing the page.
if(window.visualViewport){
  const viewport=window.visualViewport
  let pendingFrame
  function updateViewport(){
    cancelAnimationFrame(pendingFrame)
    pendingFrame=requestAnimationFrame(()=>{
      const field=document.activeElement
      const open=field?.matches('input:not([type=range],[type=checkbox],[type=file]), textarea')&&
        viewport.scale<1.1&&innerHeight-viewport.height>100
      const css=document.documentElement.style
      document.body.classList.toggle('keyboard',!!open)
      if(open){
        css.setProperty('--visible-height',Math.floor(viewport.height)+'px')
        css.setProperty('--visible-top',Math.round(viewport.offsetTop)+'px')
        if(field.closest('dialog')){
          const r=field.getBoundingClientRect()
          if(r.bottom>viewport.offsetTop+viewport.height-8||r.top<viewport.offsetTop+8)
            field.scrollIntoView({block:'center',behavior:'instant'})
        }
      }else{
        css.removeProperty('--visible-height')
        css.removeProperty('--visible-top')
      }
    })
  }
  for(const name of ['scroll','resize'])viewport.addEventListener(name,updateViewport)
  for(const name of ['focusin','focusout'])document.addEventListener(name,updateViewport)
}
let session,room,host,nick,microphone,display,ideas=false,master=1,noticeTimer
let records=[],ack=0,after=0,volumeTimer
let requested=location.hash.slice(1)
async function api(op,fields={}){
  const res=await fetch(endpoint,{method:'POST',body:JSON.stringify({...session,...fields,op}),cache:'no-store',
    signal:AbortSignal.timeout(op==='player'||op==='snapshot'?4000:10000)})
  if(!res.ok)throw Error('Сервер недоступен ('+res.status+')')
  const result=await res.json()
  if(result.ended&&session)exitRoom(false)
  if(result.error)throw Error(result.error)
  return result
}
function send(op,fields){
  return api(op,fields).catch(e=>notify(e.message))
}
function notify(text){
  $('notice').textContent=text
  $('notice').hidden=false
  clearTimeout(noticeTimer)
  noticeTimer=setTimeout(()=>$('notice').hidden=true,5000)
}
function directory(open){
  $('directory').hidden=!open
  $('login').hidden=open
  $('rooms').classList.toggle('active',open)
  $('new').classList.toggle('active',!open)
}
let reloadList
async function loadList(background=false){
  clearTimeout(reloadList)
  directory(true)
  if(background!==true)$('list').textContent='Загружаем…'
  try{
    const {rooms}=await api('list')
    $('list').textContent=rooms.length?'':'Пока нет активных комнат'
    for(const entry of rooms){
      const button=document.createElement('button')
      const seats=document.createElement('small')
      seats.textContent=entry.count+' / '+entry.limit
      button.append((entry.locked?'🔒 ':'')+entry.title,seats)
      button.disabled=entry.count>=entry.limit
      button.onclick=()=>selectRoom(entry.id)
      $('list').append(button)
    }
  }catch(e){$('list').textContent=e.message}
  reloadList=setTimeout(()=>{if(!$('directory').hidden&&!session)loadList(true)},6000)
}
$('rooms').onclick=$('refresh').onclick=loadList
$('new').onclick=()=>location.replace(location.pathname+'?create='+Date.now())
$('nick').value=localStorage.getItem('duetNick')||''
$('locked').onchange=()=>{
  if(!requested&&!session)$('intro').textContent=$('locked').checked?'В списке виден замок. Для входа нужен пароль.':'Комната будет видна всем во вкладке «Комнаты».'
  $('passrow').hidden=!$('locked').checked
  $('pass').required=$('locked').checked&&!session
}
async function selectRoom(id){
  directory(false)
  requested=id
  history.replaceState(null,'',location.pathname+'?v=8#'+id)
  $('error').textContent=''
  $('enter').disabled=true
  $('enter').textContent='Войти в комнату'
  document.querySelector('h1').textContent='Приглашение'
  $('intro').textContent='Проверяем комнату…'
  $('options').classList.add('joining')
  $('passrow').hidden=true
  try{
    const info=await api('info',{id})
    if(id!==requested)return
    document.querySelector('h1').textContent=info.title
    $('intro').textContent=(info.locked?'По паролю':'Открытая комната')+' · '+info.count+' из '+info.limit+'. Ведущий может открыть страницу Gimobrimo у всех.'
    $('locked').checked=info.locked
    $('locked').onchange()
    $('enter').disabled=false
  }catch(e){
    $('intro').textContent=''
    $('error').textContent=e.message
  }
}
if(requested)selectRoom(requested)
else $('locked').onchange()
function preferences(){
  return {listed:true,title:$('title').value,limit:Number($('limit').value),locked:$('locked').checked,
    password:$('locked').checked?$('pass').value:''}
}
$('login').onsubmit=async e=>{
  e.preventDefault()
  unlockAudio()
  nick=$('nick').value.trim()
  if(!nick)return
  $('enter').disabled=true
  $('error').textContent=''
  try{
    localStorage.setItem('duetNick',nick)
    const result=await api(requested?'join':'create',{...preferences(),nick,id:requested})
    session=result
    host=!requested
    $('pass').value=''
    history.replaceState(null,'',location.pathname+'?v=8#'+result.id)
    $('lobby').hidden=true
    window.scrollTo(0,0)
    document.body.classList.add('inside')
    document.querySelector('aside').hidden=false
    for(const id of ['leave','controls','empty','invite'])$(id).hidden=false
    for(const id of ['settings','start','tabHint'])$(id).hidden=!host
    $('share').hidden=true
    $('roomTitle').hidden=false
    document.querySelector('h2').textContent=host?'Комната готова':'Ждём показ'
    document.querySelector('#empty p').textContent=host?'Выбери видео с устройства или вставь ссылку.':'Ведущий выберет общее видео или покажет вкладку.'
    document.querySelector('#sound span').textContent=host?'У зрителей':'Видео'
    $('status').textContent='Подключение…'
    $('settings').disabled=true
    render()
    poll()
  }catch(err){
    $('error').textContent=err.message
    $('enter').disabled=false
    if(requested&&err.message.includes('пароль')){
      $('locked').checked=true
      $('locked').onchange()
    }
  }
}
$('settings').onclick=()=>{
  $('editFields').append($('options'))
  $('title').value=room.title
  $('limit').value=room.limit
  $('locked').checked=room.locked
  $('pass').placeholder=room.locked?'Оставь пустым для сохранения пароля':'Новый пароль'
  $('locked').onchange()
  $('issue').textContent=''
  $('config').showModal()
}
$('cancel').onclick=()=>$('config').close()
$('config').onclose=()=>{$('pass').value=''}
$('edit').onsubmit=async e=>{
  e.preventDefault()
  try{
    await api('settings',preferences())
    $('config').close()
    notify('Настройки сохранены')
  }catch(err){$('issue').textContent=err.message}
}
function exitRoom(inform=true){
  if(session&&inform)navigator.sendBeacon(endpoint,JSON.stringify({...session,op:'leave'}))
  session=null
  history.replaceState(null,'',location.pathname)
  location.reload()
}
$('leave').onclick=()=>exitRoom()
window.addEventListener('pagehide',()=>{
  if(session)navigator.sendBeacon(endpoint,JSON.stringify({...session,op:'leave'}))
})
function showPeople(){
  $('roomTitle').textContent=room.title
  $('status').textContent=room.title+' · '+room.count+'/'+room.limit+(room.locked?' · По паролю':'')
  $('people').replaceChildren()
  for(const person of room.members){
    const row=document.createElement('div')
    const avatar=document.createElement('i')
    avatar.textContent=person.nick[0].toUpperCase()
    const label=document.createElement('small')
    label.textContent=(person.id===room.host?'Ведущий · ':'')+(person.mic?'Микр. вкл.':'Микр. выкл.')
    if(shared.active)label.append(document.createElement('br'),shared.memberStatus(person))
    row.append(avatar,person.nick+(person.id===session.me?' (ты)':''),label)
    $('people').append(row)
  }
}
function play(el){
  if(el.srcObject)el.play().catch(e=>{if(e.name==='NotAllowedError')$('unlock').hidden=false})
}
$('unlock').onclick=()=>{
  unlockAudio()
  for(const link of links.values())for(const sink of link.sinks)play(sink)
  $('unlock').hidden=true
  play(video)

}
function showScreen(active){
  if(shared.active)return
  $('stage').classList.toggle('playing',active)
  $('empty').hidden=active
  $('share').hidden=!host||!active
  $('askPause').hidden=host||!active||tabControl.active
  if(!active)$('recoverScreen').hidden=true
  if(!active)relayCanvas.hidden=true
  if(active&&!host&&!relayCanvas.hidden)return
  if(active)play(video)
}
function peerLink(id){
  const link={id,slots:[],sinks:[],sources:[],sending:Promise.resolve()}
  links.set(id,link)
  if(!window.RTCPeerConnection){enableRelay(link);return link}
  const pc=link.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}]})
  pc.ondatachannel=event=>shared.connect(link,event.channel)
  link.deadline=setTimeout(()=>{
    if(pc.connectionState!=='connected')enableRelay(link)
  },13000)
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='failed')enableRelay(link)
    if(pc.connectionState==='disconnected')setTimeout(()=>{
      if(pc.connectionState==='disconnected')enableRelay(link)
    },5000)
  }
  pc.ontrack=({track})=>{
    if(track.kind==='video')track.onunmute=()=>{if(room.sharing)showScreen(true)}
  }
  return link
}
function waiting(title){
  showScreen(false)
  document.querySelector('h2').textContent=title
}
function drop(link){
  clearTimeout(link.deadline)
  link.pc?.close()
  for(const node of link.sources)node.disconnect()
  for(const sink of link.sinks)sink.srcObject=null
  links.delete(link.id)
}
async function attachLink(link){
  const slots=link.slots
  if(link.relay||!slots.length)return
  await slots[0].sender.replaceTrack(microphone||null)
  if(host){
    await slots[1].sender.replaceTrack(display?.getVideoTracks()[0]||null)
    await slots[2].sender.replaceTrack(display?.getAudioTracks()[0]||null)
  }
}
function attach(){
  return Promise.all([...links.values()].map(attachLink))
}
function receive(link){
  const [voice,picture,sound]=link.slots
  if(!ctx){enableRelay(link);return}
  const analyzer=ctx.createAnalyser()
  analyzer.fftSize=256
  const silent=ctx.createGain()
  silent.gain.value=0
  analyzer.connect(silent).connect(ctx.destination)
  routeAudio(link,voice.receiver.track,analyzer)
  const samples=new Uint8Array(256)
  const monitor=setInterval(()=>{
    if(link.relay||!links.has(link.id)){clearInterval(monitor);analyzer.disconnect();return}
    analyzer.getByteTimeDomainData(samples)
    if(samples.some(n=>Math.abs(n-128)>4))link.speaking=Date.now()+950
  },250)
  if(link.id===room.host){
    video.muted=true
    video.srcObject=new MediaStream([picture.receiver.track])
    routeAudio(link,sound.receiver.track,filmGain)
    if(room.sharing)showScreen(true)
  }
}
async function describe(link,description){
  const {pc,id}=link
  await pc.setLocalDescription(description)
  // Group candidates with the SDP and forward late ones in order.
  if(pc.iceGatheringState!=='complete'){
    await new Promise(resolve=>{
      const timer=setTimeout(resolve,1400)
      pc.onicegatheringstatechange=()=>{
        if(pc.iceGatheringState==='complete'){clearTimeout(timer);resolve()}
      }
    })
  }
  if(links.get(id)!==link)return
  const post=data=>{
    link.sending=link.sending.then(()=>send('signal',{to:id,data}))
  }
  post({description:pc.localDescription.toJSON(),tabV:1,embedV:1})
  pc.onicecandidate=e=>{if(e.candidate)post({candidate:e.candidate.toJSON()})}
}
async function offer(link){
  if(room.player&&link.pc.createDataChannel)shared.connect(link,link.pc.createDataChannel('duet-player'))
  for(const kind of host?['audio','video','audio']:['audio']){
    link.slots.push(link.pc.addTransceiver(kind,{direction:'sendrecv'}))
  }
  await attachLink(link)
  receive(link)
  await describe(link,await link.pc.createOffer())
}
async function accept({from,data}){
  const link=links.get(from)
  if(!link)return
  if(data.embedV===1&&!link.embedV&&(data.description||data.backup)){
    link.embedV=true
    embedded.sync(link)
  }
  if(data.embed){embedded.message(link,data.embed);return}
  if(data.tabV===1&&!link.tabV&&(data.description||data.backup)){
    link.tabV=true
    tabControl.sync(link)
  }
  if(data.tab){tabControl.message(link,data.tab);return}
  if(data.backup||Number.isSafeInteger(data.latest))return receiveRelay(link,data)
  if(data.jpeg&&link.relay){frames=[];jpeg=true;return}
  if(link.relay)return
  if(data.candidate)return link.pc.addIceCandidate(data.candidate)
  await link.pc.setRemoteDescription(data.description)
  if(data.description.type==='offer'){
    link.slots=link.pc.getTransceivers()
    link.slots[0].direction='sendrecv'
    await attachLink(link)
    receive(link)
    await describe(link,await link.pc.createAnswer())
  }
}
function syncLinks(){
  const ids=room.members.map(m=>m.id)
  for(const link of links.values())if(!ids.includes(link.id))drop(link)
  for(const [index,id] of ids.entries()){
    if(id===session.me||links.has(id))continue
    const link=peerLink(id)
    if(!link.relay&&index>ids.indexOf(session.me))offer(link).catch(()=>enableRelay(link))
  }
}
async function poll(){
  try{
    const previous=room
    const sent=performance.now()
    room=await api('poll',{after,ack,playback:shared.report()})
    if(!session)return
    shared.receive(room,sent)
    tabControl.poll(previous)
    $('settings').disabled=false
    showPeople()
    syncLinks()
    embedded.poll(previous)
    for(const signal of room.signals){
      try{await accept(signal)}catch{const link=links.get(signal.from);if(link)enableRelay(link)}
      ack=signal.seq
    }
    if(room.chat.length){
      records=records.concat(room.chat).slice(-100)
      after=records[records.length-1].seq
      render()
    }
    if(!host){
      master=room.volume
      adjust()
      if(!shared.active&&!embedded.active&&previous?.sharing!==room.sharing){
        if(!room.sharing)waiting('Ждём показ')
        else if(video.srcObject)showScreen(true)
        else waiting('Подключаем видео…')
      }

    }
  }catch(e){$('status').textContent='Восстанавливаем связь…';shared.disconnected()}
  if(session)setTimeout(poll,shared.slow||tabControl.slow||embedded.slow?400:900)
}
// A fast close and reopen must reach the room in the same order.
let shareQueue=Promise.resolve()
function shareState(){
  refreshCapture()
  const update={on:!!display,sound:!!display?.getAudioTracks().length}
  shareQueue=shareQueue.then(()=>session&&send('sharing',update))
}
async function stopShare(){
  tabControl.stop()
  localFile.stop()
  display?.getTracks().forEach(track=>track.stop())
  display=null
  video.srcObject=null
  showScreen(false)
  $('share').textContent='Показать вкладку'
  shareState()
  await attach()
}
async function startShare(movieId){
  if(shared.active||shared.busy||embedded.active)return
  if(display)return stopShare()
  if(!navigator.mediaDevices?.getDisplayMedia)return notify('Для показа вкладки открой комнату на ПК в Chrome.')
  $('start').disabled=true
  $('openSource').disabled=true
  try{
    const stream=await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:'browser',frameRate:30},audio:true,
      selfBrowserSurface:'exclude',systemAudio:'exclude',surfaceSwitching:movieId?'exclude':'include'
    })
    if(movieId){
      let verified=false
      try{
        const track=stream.getVideoTracks()[0]
        verified=await tabControl.verify(track,movieId)&&track.readyState==='live'&&!!session&&!shared.active
      }finally{
        if(!verified)stream.getTracks().forEach(track=>track.stop())
      }
      if(!verified)return 'Показ не начат. Выбери вкладку открытого фильма в обычном окне Chrome.'
    }
    display=stream
    display.getVideoTracks()[0].onended=stopShare
    video.srcObject=display
    video.muted=true
    showScreen(true)
    $('share').textContent='Остановить показ'
    await attach()
    shareState()
    if(movieId&&display)tabControl.bind(display.getVideoTracks()[0],movieId)
    if(display&&!display.getAudioTracks().length)notify('Нет звука. Выбери вкладку и включи передачу её аудио.')
  }catch(e){
    if(display)await stopShare().catch(()=>{})
    if(e.name!=='NotAllowedError')notify('Не удалось показать вкладку. Проверь разрешения Chrome.')
  }finally{$('start').disabled=$('openSource').disabled=false}
}
$('start').onclick=$('share').onclick=()=>startShare()
$('askPause').onclick=async()=>{
  if(!room.sharing)return
  $('askPause').disabled=true
  if(await send('chat',{text:'Поставь, пожалуйста, показ на паузу.'}))notify('Просьба отправлена в чат')
  setTimeout(()=>$('askPause').disabled=false,3000)
}
$('mic').onclick=async()=>{
  unlockAudio()
  $('mic').disabled=true
  try{
    if(!microphone||microphone.readyState==='ended'){
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}})
      microphone=stream.getAudioTracks()[0]
      microphone.onended=updateMic
      monitorMic()
      await attach()
    }else microphone.enabled=!microphone.enabled
    updateMic()
  }catch{notify('Микрофон недоступен. Проверь разрешение в браузере.')}
  finally{$('mic').disabled=false}
}
function updateMic(){
  const on=microphone.enabled&&microphone.readyState==='live'
  $('mic').textContent=on?'Микрофон вкл.':'Микрофон выкл.'
  $('mic').classList.toggle('on',on)
  $('mic').setAttribute('aria-pressed',String(on))
  send('mic',{on})
  refreshCapture()
}
function adjust(){
  const value=Number($('volume').value)
  document.querySelector('output').value=value+'%'
  if(shared.active){shared.volume(value);return}
  if(localFile.active){localFile.volume(value);return}
  if(host){
    clearTimeout(volumeTimer)
    volumeTimer=setTimeout(()=>send('volume',{value:value/100}),120)
  }
  else if(filmGain)filmGain.gain.value=tabControl.paused?0:master*value/100
}
$('volume').oninput=adjust
$('full').onclick=async()=>{
  const stage=$('stage')
  if(stage.classList.contains('expanded'))return stage.classList.remove('expanded')
  if(document.fullscreenElement)return document.exitFullscreen()
  if(stage.requestFullscreen){
    try{await stage.requestFullscreen();return}catch{/* keep the room controls on screen */}
  }
  if(shared.active||tabControl.active||embedded.active){
    stage.classList.add('expanded')
    return
  }
  if(video.webkitEnterFullscreen&&video.videoWidth)return video.webkitEnterFullscreen()
  notify('Полный экран недоступен')
}
function fullLabel(){
  const large=document.fullscreenElement||$('stage').classList.contains('expanded')
  const text=large?'Выйти из полноэкранного режима':'На весь экран'
  $('full').setAttribute('aria-label',text)
  $('full').title=text
}
document.addEventListener('fullscreenchange',fullLabel)
new MutationObserver(fullLabel).observe($('stage'),{attributes:true,attributeFilter:['class']})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!document.querySelector('dialog[open]'))$('stage').classList.remove('expanded')
})
$('invite').onclick=async()=>{
  try{await navigator.clipboard.writeText(location.href);notify(['localhost','127.0.0.1'].includes(location.hostname)?'Ссылка скопирована. Локальный адрес работает только на этом ПК.':'Ссылка скопирована')}
  catch{prompt('Ссылка на комнату',location.href)}
}
function render(){
  const box=$('messages')
  box.replaceChildren()
  for(const item of records){
    const idea=item.type==='idea'
    if(ideas&&!idea)continue
    const row=document.createElement('article'),label=document.createElement('small')
    label.textContent=(idea?'Предложение · ':'')+item.nick+' · '+new Date(item.time).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})
    row.append(label)
    if(idea)row.className='idea'
    if(idea&&/^https?:\/\/\S+$/i.test(item.text)&&URL.canParse(item.text)){
      const link=document.createElement('a')
      link.href=item.text
      link.target='_blank'
      link.rel='noopener noreferrer'
      link.textContent=item.text
      row.append(link)
    }else row.append(item.text)
    box.append(row)
  }
  if(!box.children.length){
    const hint=document.createElement('small')
    hint.textContent=ideas?'Предложи фильм или отправь ссылку на ролик.':'Здесь появятся ваши сообщения и предложения.'
    box.append(hint)
  }
  box.scrollTop=box.scrollHeight
}
for(const id of ['ideas','chat'])$(id).onclick=()=>{
  ideas=id==='ideas'
  $('ideas').classList.toggle('active',ideas)
  $('chat').classList.toggle('active',!ideas)
  $('text').placeholder=ideas?'Название или ссылка…':'Сообщение…'
  render()
  $('text').focus()
}
$('composer').onsubmit=e=>{
  e.preventDefault()
  const text=$('text').value.trim()
  if(text)send(ideas?'idea':'chat',{text})
  $('text').value=''
}
let idleTimer
function revealControls(){
  $('stage').classList.remove('idle')
  clearTimeout(idleTimer)
  idleTimer=setTimeout(()=>$('stage').classList.add('idle'),2700)
}
$('stage').addEventListener('pointermove',revealControls)
$('stage').addEventListener('pointerdown',revealControls)
$('controls').addEventListener('click',event=>{
  if(event.detail && event.target.tagName==='BUTTON')event.target.blur()
})
video.addEventListener('playing',revealControls)



// The audio context must be unlocked during the tap on Join, especially on iOS.
let ctx,filmGain,meterNode,voiceSource
const relayURL=endpoint.replace('/api','/live')
const relayCanvas=$('relayCanvas')
const relayView=relayCanvas.getContext('2d')
function unlockAudio(){
  if(!ctx){
    const AudioEngine=window.AudioContext||window.webkitAudioContext
    if(!AudioEngine)return
    ctx=new AudioEngine()
    filmGain=ctx.createGain()
    filmGain.connect(ctx.destination)
    ctx.onstatechange=()=>{$('unlock').hidden=ctx.state==='running'}
  }
  ctx.resume().catch(()=>{$('unlock').hidden=false})
}
function monitorMic(){
  if(!ctx)return
  if(voiceSource)voiceSource.disconnect()
  voiceSource=ctx.createMediaStreamSource(new MediaStream([microphone]))
  meterNode=ctx.createAnalyser()
  meterNode.fftSize=512
  voiceSource.connect(meterNode)
  const samples=new Uint8Array(512)
  const current=microphone
  function measure(){
    if(current!==microphone||current.readyState==='ended')return
    meterNode.getByteTimeDomainData(samples)
    const peak=samples.reduce((n,x)=>Math.max(n,Math.abs(x-128)),0)
    $('level').value=current.enabled?Math.min(1,peak/35):0
    $('level').hidden=!current.enabled
    requestAnimationFrame(measure)
  }
  measure()
}
function liveStatus(){
  if(!room||!session)return
  const lines=[]
  $('recoverScreen').hidden=true
  for(const link of links.values()){
    const name=room.members.find(m=>m.id===link.id)?.nick
    if(!name)continue
    let state=link.pc?.connectionState==='connected'?'напрямую':'подключение…'
    if(link.relay)state=link.received?'через сервер':'резервный канал'
    if(link.id===room.host&&room.sharing){
      if(!link.relay&&!video.videoWidth){
        link.waitingSince??=Date.now()
        if(Date.now()-link.waitingSince>12000)enableRelay(link)
      }else link.waitingSince=null
      const width=link.relay?link.width:video.videoWidth
      state+=width?' · '+width+' px':' · ждём видео'
      state+=tabControl.active?' · общая пауза':' · показом управляет ведущий'
      if(!link.relay&&video.srcObject&&video.paused){
        state+=' · плеер на паузе'
        $('recoverScreen').hidden=false
      }else if(!tabControl.paused&&width&&link.lastFrame&&performance.now()-link.lastFrame>3000&&!document.hidden){
        state+=' · нет новых кадров'
      }
    }
    if(!room.sharing)link.waitingSince=null
    if(link.speaking>Date.now())state+=' · голос'
    lines.push(name+' — '+state)
  }
  $('connection').textContent=lines.join('  /  ')
  $('connection').hidden=!lines.length
  $('backup').hidden=!lines.length||[...links.values()].every(l=>l.relay)
}
setInterval(liveStatus,800)
$('recoverScreen').onclick=()=>{
  unlockAudio()
  play(video)
}
video.addEventListener('pause',liveStatus)
video.addEventListener('playing',liveStatus)
function recordScreenFrame(){
  const link=links.get(room?.host)
  if(link&&!link.relay)link.lastFrame=performance.now()
  video.requestVideoFrameCallback(recordScreenFrame)
}
if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(recordScreenFrame)
$('backup').onclick=()=>{
  unlockAudio()
  for(const link of links.values())enableRelay(link)
}
function routeAudio(link,track,destination){
  const stream=new MediaStream([track])
  const sink=new Audio()
  sink.muted=destination===filmGain
  sink.srcObject=stream
  play(sink)
  link.sinks.push(sink)
  const node=ctx.createMediaStreamSource(stream)
  node.connect(destination)
  link.sources.push(node)
}
const relayLinks=()=>[...links.values()].filter(l=>l.relay)
let relayKey,rawKey
let sequence=0,activeStream=false,inFlight=0,uploadTimer
async function enableRelay(link){
  if(link.relay||links.get(link.id)!==link)return
  link.relay=true
  clearTimeout(link.deadline)
  link.pc?.close()
  for(const node of link.sources)node.disconnect()
  for(const sink of link.sinks)sink.srcObject=null
  if(link.id===room.host){
    video.srcObject=null
    waiting(room.sharing?'Подключаем видео…':'Ждём показ')
  }
  if(!relayKey){
    rawKey=crypto.getRandomValues(new Uint8Array(32))
    relayKey=crypto.subtle.importKey('raw',rawKey,'AES-GCM',false,['encrypt'])
  }
  const data={backup:Array.from(rawKey),start:sequence,tabV:1,embedV:1}
  await send('signal',{to:link.id,data})
  if(!uploadTimer)uploadTimer=setInterval(uploadMedia,1000)
  liveStatus()
}
async function receiveRelay(link,data){
  if(!link.relay)await enableRelay(link)
  if(data.backup&&!link.key){
    link.key=await crypto.subtle.importKey('raw',new Uint8Array(data.backup),'AES-GCM',false,['decrypt'])
    link.next=data.start
    readMedia(link)
  }
  if(Number.isSafeInteger(data.latest)){
    link.latest=Math.max(link.latest??-1,data.latest)
    if(link.next<link.latest-3)link.next=link.latest-1
  }
}
function mediaRequest(fields,bytes){
  const header=JSON.stringify({...session,...fields})+'\n'
  return fetch(relayURL,{method:'POST',body:new Blob([header,bytes||''],{type:'text/plain'}),signal:AbortSignal.timeout(7000)})
}
function tap(track){
  const input=ctx.createMediaStreamSource(new MediaStream([track]))
  const processor=ctx.createScriptProcessor(4096,1,1)
  const samples=[]
  processor.onaudioprocess=e=>{
    if(!track.enabled)return
    const data=e.inputBuffer.getChannelData(0)
    const step=ctx.sampleRate/24000
    for(let i=0;i<data.length;i+=step)samples.push(Math.max(-32767,Math.min(32767,data[Math.floor(i)]*32767)))
    if(samples.length>36000)samples.splice(0,samples.length-36000)
  }
  input.connect(processor)
  processor.connect(ctx.destination)
  return {track,take:()=>new Int16Array(samples.splice(0)),stop(){
    input.disconnect()
    processor.disconnect()
    processor.onaudioprocess=null
  }}
}
let speech,film,encoder,frameTimer,frames=[],lastKey=true,jpeg=false,frameTime=0,minFrameTime=0
function resetTabBuffer(){
  frames=[]
  film?.take()
  lastKey=true
  minFrameTime=frameTime+1
}
function refreshCapture(){
  const needed=relayLinks().length>0
  const speechTrack=ctx&&needed&&microphone?.enabled&&microphone.readyState==='live'?microphone:null
  const audioTrack=ctx&&needed?display?.getAudioTracks()[0]:null
  if(speech?.track!==speechTrack){
    speech?.stop()
    speech=speechTrack?tap(speechTrack):null
  }
  if(film?.track!==audioTrack){
    film?.stop()
    film=audioTrack?tap(audioTrack):null
  }
  if(needed&&display&&!frameTimer)startFrames()
  if((!needed||!display)&&frameTimer){
    clearInterval(frameTimer)
    frameTimer=null
    if(encoder?.state==='configured')encoder.close()
    encoder=null
    frames=[]
  }
}
function startFrames(){
  const canvas=document.createElement('canvas')
  canvas.width=854
  canvas.height=480
  const painter=canvas.getContext('2d',{alpha:false})
  frames=[]
  lastKey=true
  if(!window.VideoEncoder)jpeg=true
  if(!jpeg){
    try{
      encoder=new VideoEncoder({output:chunk=>{
        const bytes=new Uint8Array(chunk.byteLength)
        chunk.copyTo(bytes)
        if(!jpeg&&chunk.timestamp>=minFrameTime)frames.push(bytes)
      },error:()=>{jpeg=true}})
      encoder.configure({codec:'avc1.42E01F',width:854,height:480,framerate:12,
        bitrate:570000,latencyMode:'realtime',avc:{format:'annexb'}})
    }catch{jpeg=true}
  }
  frameTimer=setInterval(()=>{
    if(!display||!video.videoWidth||frames.length>=12)return
    const scale=Math.min(canvas.width/video.videoWidth,canvas.height/video.videoHeight)
    const w=video.videoWidth*scale,h=video.videoHeight*scale
    painter.fillRect(0,0,854,480)
    painter.drawImage(video,(854-w)/2,(480-h)/2,w,h)
    if(jpeg){
      const rev=tabControl.revision,current=display
      if(frames.length<4)canvas.toBlob(async blob=>{
        if(!blob)return
        const bytes=new Uint8Array(await blob.arrayBuffer())
        if(display===current&&rev===tabControl.revision)frames.push(bytes)
      },'image/jpeg',.48)
      return
    }
    if(encoder?.state!=='configured'||encoder.encodeQueueSize>3)return
    const frame=new VideoFrame(canvas,{timestamp:frameTime+=83333})
    encoder.encode(frame,{keyFrame:lastKey})
    lastKey=false
    frame.close()
  },83)
}
async function uploadMedia(){
  refreshCapture()
  if(!relayLinks().length){clearInterval(uploadTimer);uploadTimer=null}
  if(!session||!relayLinks().length||(!display&&!speech)){
    activeStream=false
    return
  }
  if(!activeStream){activeStream=true;return}
  if(inFlight>=3)return
  inFlight++
  const seq=sequence++
  try{
    if(encoder?.state==='configured')await encoder.flush()
    lastKey=true
    const images=frames.splice(0)
    const mic=speech?.take()||new Int16Array()
    const audio=film?.take()||new Int16Array()
    let size=mic.byteLength+audio.byteLength
    while(images.length&&size+images.reduce((n,b)=>n+b.length,0)>445000)images.pop()
    const metadata={mic:mic.length,audio:audio.length,jpeg,frames:images.map(f=>f.length),tabRevision:tabControl.revision}
    const plain=await new Blob([JSON.stringify(metadata)+'\n',mic,audio,...images]).arrayBuffer()
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await relayKey,plain)
    const reply=await mediaRequest({seq},new Blob([iv,encrypted]))
    if(!(await reply.json()).ok)throw Error('upload')
    if(seq%4===0||seq===1){
      for(const link of relayLinks())send('signal',{to:link.id,data:{latest:seq}})
    }
  }catch{lastKey=true;notify('Задержка резервного канала')}
  finally{inFlight--}
}
async function readMedia(link){
  if(!session||links.get(link.id)!==link)return
  const member=room.members.find(m=>m.id===link.id)
  if(!member?.mic&&!(room.host===link.id&&room.sharing)){
    setTimeout(()=>readMedia(link),650)
    return
  }
  let wait=250
  try{
    const seq=link.next
    const res=await mediaRequest({seq,from:link.id})
    if(res.status===200&&res.headers.has('X-Sequence')){
      const actual=Number(res.headers.get('X-Sequence'))
      if(actual>=link.next){
        const bytes=new Uint8Array(await res.arrayBuffer())
        const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},link.key,bytes.slice(12))
        if(links.get(link.id)!==link)return
        link.next=actual+1
        link.received=true
        present(link,new Uint8Array(decoded))
        wait=link.next<=link.latest?0:Math.max(0,850-(performance.now()-(link.lastRead||0)))
        link.lastRead=performance.now()
      }else wait=450
    }else{
      if(link.latest>link.next)link.next++
      wait=link.received?320:600
    }
  }catch{wait=650}
  setTimeout(()=>readMedia(link),wait)
}
function playSamples(bytes,start,destination){
  if(!ctx||!bytes.length)return
  const samples=new Int16Array(bytes.buffer)
  const buffer=ctx.createBuffer(1,samples.length,24000)
  const floats=buffer.getChannelData(0)
  for(let i=0;i<samples.length;i++)floats[i]=samples[i]/32768
  const source=ctx.createBufferSource()
  source.buffer=buffer
  source.connect(destination)
  if(destination===filmGain)tabControl.trackSound(source)
  source.start(start)
}
function present(link,bytes){
  const end=bytes.indexOf(10)
  const meta=JSON.parse(new TextDecoder().decode(bytes.slice(0,end)))
  let offset=end+1
  const take=n=>{
    const data=bytes.slice(offset,offset+n)
    offset+=n
    return data
  }
  const mic=take(meta.mic*2)
  const film=take(meta.audio*2)
  const now=ctx?.currentTime??performance.now()/1000
  let start=link.playAt||0
  if(start<now||start>now+3)start=now+.45
  const duration=(meta.mic||meta.audio||24000)/24000
  link.playAt=start+duration
  if(mic.length&&room.members.find(m=>m.id===link.id)?.mic){
    playSamples(mic,start,ctx?.destination)
    if(new Int16Array(mic.buffer).some(n=>Math.abs(n)>700))link.speaking=Date.now()+1400
  }
  if(link.id!==room.host||!room.sharing||!tabControl.acceptFrame(meta.tabRevision))return
  if(!tabControl.paused)playSamples(film,start,filmGain)
  const draw=(frame,index)=>{
    // At rest the last still is authoritative. Don't queue it behind a second
    // of audio or show earlier frames that were captured while pausing.
    if(tabControl.paused&&index!==meta.frames.length-1){frame.close();return}
    const delay=tabControl.paused?0:Math.max(0,(start-now+duration*index/meta.frames.length)*1000)
    setTimeout(()=>{
      if(room.sharing&&links.get(link.id)===link&&tabControl.acceptFrame(meta.tabRevision)){
        relayView.drawImage(frame,0,0,854,480)
        link.width=854
        link.lastFrame=performance.now()
        if(relayCanvas.hidden)revealControls()
        relayCanvas.hidden=false
        showScreen(true)
      }
      frame.close()
    },delay)
  }
  if(!meta.frames.length)return
  if(meta.jpeg){
    meta.frames.forEach((n,i)=>createImageBitmap(new Blob([take(n)],{type:'image/jpeg'})).then(f=>draw(f,i)).catch(()=>{}))
    return
  }
  if(!window.VideoDecoder){
    if(!link.jpegRequested)send('signal',{to:link.id,data:{jpeg:true}})
    link.jpegRequested=true
    return
  }
  const decoder=new VideoDecoder({output:frame=>draw(frame,frame.timestamp),error:()=>{
    if(!link.jpegRequested)send('signal',{to:link.id,data:{jpeg:true}})
    link.jpegRequested=true
  }})
  decoder.configure({codec:'avc1.42E01F',optimizeForLatency:true})
  meta.frames.forEach((n,i)=>decoder.decode(new EncodedVideoChunk({type:i?'delta':'key',timestamp:i,data:take(n)})))
  decoder.flush().then(()=>decoder.close()).catch(()=>{})
}
