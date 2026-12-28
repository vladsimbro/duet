const $=id=>document.getElementById(id)
const video=$('screen')
const endpoint='https://duet-rooms-7qp9.juicycivet4.chatgpt.site/api'
const links=new Map()
let session,room,host,nick,microphone,display,ideas=false,master=1,noticeTimer
let records=[],ack=0,after=0,volumeTimer
let requested=location.hash.slice(1)
async function api(op,fields={}){
  const res=await fetch(endpoint,{method:'POST',body:JSON.stringify({...session,...fields,op}),cache:'no-store'})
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
async function loadList(){
  directory(true)
  $('list').textContent='Загружаем…'
  try{
    const {rooms}=await api('list')
    $('list').textContent=rooms.length?'':'Открытых комнат пока нет'
    for(const entry of rooms){
      const button=document.createElement('button')
      const seats=document.createElement('small')
      seats.textContent=entry.count+' / '+entry.limit
      button.append(entry.title,seats)
      button.disabled=entry.count>=entry.limit
      button.onclick=()=>selectRoom(entry.id)
      $('list').append(button)
    }
  }catch(e){$('list').textContent=e.message}
}
$('rooms').onclick=$('refresh').onclick=loadList
$('new').onclick=()=>location.replace(location.pathname+'?create='+Date.now())
$('nick').value=localStorage.getItem('duetNick')||''
$('locked').onchange=()=>{
  if(!requested&&!session)$('intro').textContent=$('locked').checked?'Вход по ссылке и паролю. В списке не видна.':'Комната будет видна всем во вкладке «Комнаты».'
  $('passrow').hidden=!$('locked').checked
  $('pass').required=$('locked').checked&&!session
}
async function selectRoom(id){
  directory(false)
  requested=id
  history.replaceState(null,'',location.pathname+'?v=3#'+id)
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
    $('intro').textContent=(info.locked?'По паролю':'Открытая комната')+' · '+info.count+' из '+info.limit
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
  return {title:$('title').value,limit:Number($('limit').value),locked:$('locked').checked,
    password:$('locked').checked?$('pass').value:''}
}
$('login').onsubmit=async e=>{
  e.preventDefault()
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
    history.replaceState(null,'',location.pathname+'?v=3#'+result.id)
    $('lobby').hidden=true
    window.scrollTo(0,0)
    document.body.classList.add('inside')
    document.querySelector('aside').hidden=false
    for(const id of ['leave','controls','empty','invite'])$(id).hidden=false
    for(const id of ['settings','share','start'])$(id).hidden=!host
    document.querySelector('h2').textContent=host?'Комната готова':'Ждём показ'
    document.querySelector('#empty p').textContent=host?'Отправь ссылку друзьям. Выбери вкладку и включи передачу звука.':'Видео появится здесь, когда ведущий поделится вкладкой.'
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
  $('status').textContent=room.title+' · '+room.count+'/'+room.limit+(room.locked?' · По паролю':'')
  $('people').replaceChildren()
  for(const person of room.members){
    const row=document.createElement('div')
    const avatar=document.createElement('i')
    avatar.textContent=person.nick[0].toUpperCase()
    const label=document.createElement('small')
    label.textContent=(person.id===room.host?'Ведущий · ':'')+(person.mic?'Микр. вкл.':'Микр. выкл.')
    row.append(avatar,person.nick+(person.id===session.me?' (ты)':''),label)
    $('people').append(row)
  }
}
function play(el){
  if(el.srcObject)el.play().catch(e=>{if(e.name==='NotAllowedError')$('unlock').hidden=false})
}
$('unlock').onclick=()=>{
  $('unlock').hidden=true
  play(video)
  for(const link of links.values())play(link.audio)
}
function showScreen(active){
  $('stage').classList.toggle('playing',active)
  $('empty').hidden=active
  if(active)play(video)
}
function peerLink(id){
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}]})
  const audio=document.createElement('audio')
  audio.autoplay=true
  document.body.append(audio)
  const link={id,pc,audio,slots:[],sending:Promise.resolve()}
  links.set(id,link)
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='failed'){
      notify('Нет прямой связи. Попробуйте другую сеть.')
      if(id===room.host)waiting('Видео недоступно в этой сети')
    }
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
  link.pc.close()
  link.audio.remove()
  links.delete(link.id)
}
async function attachLink(link){
  const slots=link.slots
  if(!slots.length)return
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
  link.audio.srcObject=new MediaStream([voice.receiver.track])
  play(link.audio)
  if(link.id===room.host){
    video.muted=false
    video.srcObject=new MediaStream([picture.receiver.track,sound.receiver.track])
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
  post({description:pc.localDescription.toJSON()})
  pc.onicecandidate=e=>{if(e.candidate)post({candidate:e.candidate.toJSON()})}
}
async function offer(link){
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
  if(!window.RTCPeerConnection)return
  const ids=room.members.map(m=>m.id)
  for(const link of links.values())if(!ids.includes(link.id))drop(link)
  for(const [index,id] of ids.entries()){
    if(id===session.me||links.has(id))continue
    const link=peerLink(id)
    if(index>ids.indexOf(session.me))offer(link).catch(()=>notify('Не удалось начать медиасвязь'))
  }
}
async function poll(){
  try{
    const previous=room
    room=await api('poll',{after,ack})
    if(!session)return
    $('settings').disabled=false
    showPeople()
    syncLinks()
    for(const signal of room.signals){
      try{await accept(signal)}catch{notify('Ошибка подключения видео')}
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
      if(previous?.sharing!==room.sharing){
        if(!room.sharing)waiting('Ждём показ')
        else if(video.srcObject)showScreen(true)
        else waiting('Подключаем видео…')
      }
      if(!window.RTCPeerConnection)waiting('Браузер ограничил WebRTC')
    }
  }catch(e){$('status').textContent='Восстанавливаем связь…'}
  if(session)setTimeout(poll,900)
}
function shareState(){
  send('sharing',{on:!!display,sound:!!display?.getAudioTracks().length})
}
async function stopShare(){
  display?.getTracks().forEach(track=>track.stop())
  display=null
  video.srcObject=null
  showScreen(false)
  $('share').textContent='Показать вкладку'
  shareState()
  await attach()
}
$('start').onclick=$('share').onclick=async()=>{
  if(display)return stopShare()
  if(!navigator.mediaDevices?.getDisplayMedia)return notify('Для показа вкладки открой комнату на ПК в Chrome.')
  try{
    display=await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:'browser',frameRate:30},audio:true,
      selfBrowserSurface:'exclude',systemAudio:'exclude',surfaceSwitching:'include'
    })
    display.getVideoTracks()[0].onended=stopShare
    video.srcObject=display
    video.muted=true
    showScreen(true)
    $('share').textContent='Остановить показ'
    await attach()
    shareState()
    if(!display.getAudioTracks().length)notify('Нет звука. Выбери вкладку и включи передачу её аудио.')
  }catch(e){
    if(e.name!=='NotAllowedError')notify('Не удалось показать вкладку. Проверь разрешения Chrome.')
  }
}
$('mic').onclick=async()=>{
  $('mic').disabled=true
  try{
    if(!microphone||microphone.readyState==='ended'){
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}})
      microphone=stream.getAudioTracks()[0]
      microphone.onended=updateMic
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
  send('mic',{on})
}
function adjust(){
  const value=Number($('volume').value)
  document.querySelector('output').value=value+'%'
  if(host){
    clearTimeout(volumeTimer)
    volumeTimer=setTimeout(()=>send('volume',{value:value/100}),120)
  }
  else video.volume=master*value/100
}
$('volume').oninput=adjust
$('full').onclick=()=>{
  if(document.fullscreenElement)return document.exitFullscreen()
  if($('stage').requestFullscreen)return $('stage').requestFullscreen()
  if(video.webkitEnterFullscreen&&video.videoWidth)return video.webkitEnterFullscreen()
  notify('Полный экран недоступен')
}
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


