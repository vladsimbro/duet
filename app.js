const $=id=>document.getElementById(id)
const video=$('screen'), voice=$('voice')
const requested=location.hash.slice(1).trim()
let socket,pc,host,nick,peer,microphone,display,slots=[],master=1,ideas=false,noticeTimer
let records=[]
if(requested){
  $('enter').textContent='Войти в комнату →'
  $('intro').textContent='Тебя пригласили на совместный просмотр'
}
$('nick').value=localStorage.getItem('duetNick')||''
function notify(text){
  $('notice').textContent=text
  $('notice').hidden=false
  clearTimeout(noticeTimer)
  noticeTimer=setTimeout(()=>$('notice').hidden=true,4500)
}
function send(type,fields={}){
  transmit({type,...fields})
}
function signal(data){send('signal',{data})}
function person(id,name,on){
  const icon=document.createElement('i'),label=document.createElement('small')
  icon.textContent=name?.[0]?.toUpperCase()||'+'
  label.textContent=name?(on?'Микр. вкл.':'Микр. выкл.'):''
  $(id).replaceChildren(icon,name||'Ждём друга',label)
}
function showScreen(active){
  $('stage').classList.toggle('playing',active)
  $('empty').hidden=active
  if(active)play(video)
}
function play(el){
  if(el.srcObject)el.play().catch(e=>{if(e.name==='NotAllowedError')$('unlock').hidden=false})
}
$('unlock').onclick=()=>{
  $('unlock').hidden=true
  play(video)
  play(voice)
}
function resetPeer(){
  pc?.close()
  pc=null
  slots=[]
  voice.srcObject=null
  if(!host){video.srcObject=null;showScreen(false)}
  peer=null
  person('friend')
  $('status').textContent='1 из 2'
}
let iceServers
async function connect(){
  const connection=pc=new RTCPeerConnection({iceServers})
  connection.onicecandidate=e=>{
    if(connection===pc&&e.candidate)signal({candidate:e.candidate})
  }
  connection.onconnectionstatechange=()=>{
    if(connection!==pc)return
    const state=connection.connectionState
    $('status').textContent=state==='connected'?'В комнате · 2 из 2':'Соединяемся…'
    if(state==='failed'){
      $('status').textContent='Нет медиасвязи'
      notify('Не удалось соединиться. Проверьте сеть и настройки TURN.')
    }
  }
  if(host){
    for(const kind of ['audio','video','audio']){
      slots.push(connection.addTransceiver(kind,{direction:'sendrecv'}))
    }
    await attach()
    receive()
    await connection.setLocalDescription(await connection.createOffer())
    signal({description:connection.localDescription})
    shareState()
  }
}
function attach(){
  return Promise.all([
    slots[0].sender.replaceTrack(microphone||null),
    slots[1].sender.replaceTrack(display?.getVideoTracks()[0]||null),
    slots[2].sender.replaceTrack(display?.getAudioTracks()[0]||null)
  ])
}
function receive(){
  voice.srcObject=new MediaStream([slots[0].receiver.track])
  play(voice)
  if(!host){
    video.muted=false
    video.srcObject=new MediaStream([slots[1].receiver.track,slots[2].receiver.track])
  }
}
async function handleSignal(data){
  if(!pc)return
  if(data.candidate)return pc.addIceCandidate(data.candidate)
  if(data.description){
    await pc.setRemoteDescription(data.description)
    if(!host){
      slots=pc.getTransceivers()
      slots[0].direction='sendrecv'
      await attach()
      receive()
      await pc.setLocalDescription(await pc.createAnswer())
      signal({description:pc.localDescription})
    }
  }else if(!host&&typeof data.sharing==='boolean'){
    showScreen(data.sharing)
    if(data.sharing&&!data.sound)notify('Ведущий делится без звука')
  }
}
function shareState(){
  signal({sharing:!!display,sound:!!display?.getAudioTracks().length})
}
async function stopShare(){
  display?.getTracks().forEach(track=>track.stop())
  display=null
  video.srcObject=null
  showScreen(false)
  $('share').textContent='Показать вкладку'
  shareState()
  if(slots.length)await attach()
}
$('start').onclick=$('share').onclick=async()=>{
  if(display)return stopShare()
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
    if(slots.length)await attach()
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
      if(slots.length)await attach()
    }else microphone.enabled=!microphone.enabled
    updateMic()
  }catch{notify('Микрофон недоступен. Проверь разрешение в браузере.')}
  finally{$('mic').disabled=false}
}
function updateMic(){
  const on=microphone.enabled&&microphone.readyState==='live'
  $('mic').textContent=on?'Микрофон вкл.':'Микрофон выкл.'
  $('mic').classList.toggle('on',on)
  person('me',nick,on)
  send('mic',{on})
}
function adjust(){
  const value=Number($('volume').value)
  document.querySelector('output').value=value+'%'
  if(host)send('volume',{value:value/100})
  else video.volume=master*value/100
}
$('volume').oninput=adjust
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('stage').requestFullscreen()
$('invite').onclick=async()=>{
  try{await navigator.clipboard.writeText(location.href);notify(['localhost','127.0.0.1'].includes(location.hostname)?'Ссылка скопирована. Локальный адрес работает только на этом ПК.':'Ссылка скопирована')}
  catch{prompt('Ссылка на комнату',location.href)}
}
$('leave').onclick=()=>{history.replaceState(null,'',location.pathname);location.reload()}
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
async function handle(msg){
  switch(msg.type){
    case 'error':$('error').textContent=msg.text;break
    case 'joined':
      host=msg.role==='host'
      iceServers=msg.iceServers
      records=msg.history
      master=msg.volume
      history.replaceState(null,'',location.pathname+'#'+msg.id)
      document.body.classList.add('inside')
      $('login').hidden=true
      document.querySelector('aside').hidden=false
      for(const id of ['leave','controls','empty'])$(id).hidden=false
      for(const id of ['invite','share','start'])$(id).hidden=!host
      document.querySelector('h2').textContent=host?'Комната готова':'Ждём показ'
      document.querySelector('#empty p').textContent=host?'Отправь другу ссылку. Выбери вкладку и включи передачу звука.':'Видео появится здесь, когда ведущий поделится вкладкой.'
      document.querySelector('#sound span').textContent=host?'Видео у гостя':'Видео'
      person('me',nick,false)
      resetPeer()
      adjust()
      render()
      break
    case 'peer':
      peer=msg.nick
      person('friend',peer,msg.mic)
      await connect()
      break
    case 'left':resetPeer();notify('Друг вышел');break
    case 'signal':await handleSignal(msg.data);break
    case 'volume':master=msg.value;adjust();break
    case 'mic':person('friend',peer,msg.on);break
    case 'chat':case 'idea':
      records.push(msg)
      if(records.length>100)records.shift()
      if(ideas&&msg.type==='chat')notify('Сообщение от '+msg.nick)
      else render()
  }
}
$('login').onsubmit=e=>{
  e.preventDefault()
  nick=$('nick').value.trim()
  if(!nick)return
  localStorage.setItem('duetNick',nick)
  $('enter').disabled=true
  $('error').textContent=''
  $('error').style.position='static'
  $('error').style.marginBottom='0'
  joinRoom(closeRoom)
  function closeRoom(e){
    if(!$('login').hidden){
      $('enter').disabled=false
      $('error').textContent||='Не удалось подключиться'
      return
    }
    pc?.close()
    display?.getTracks().forEach(track=>track.stop())
    microphone?.stop()
    $('status').textContent=e.code===4001?'Ведущий вышел':'Связь потеряна'
    $('controls').hidden=$('invite').hidden=$('composer').hidden=$('start').hidden=true
    showScreen(false)
    document.querySelector('h2').textContent=$('status').textContent
    document.querySelector('#empty p').textContent='Выйди, чтобы создать новую комнату.'
  }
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


const rtcConfig={iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}]}
let broker,queue=Promise.resolve()
function dispatch(message){
  queue=queue.then(()=>handle(message)).catch(()=>{
    notify('Ошибка медиасвязи. Попробуй войти снова.')
  })
}
function transmit(message){
  if(['chat','idea'].includes(message.type)){
    Object.assign(message,{nick,role:host?'host':'guest',time:Date.now()})
    dispatch(message)
  }
  if(socket?.open)socket.send(JSON.parse(JSON.stringify(message)))
}
function receiveMessage(message){
  if(!message||typeof message!=='object')return
  switch(message.type){
    case 'chat':case 'idea':
      if(typeof message.text==='string')dispatch({...message,nick:peer,role:host?'guest':'host',text:message.text.slice(0,1000),time:Date.now()})
      break
    case 'signal':case 'mic':dispatch(message);break
    case 'volume':
      if(!host&&Number.isFinite(message.value)&&message.value>=0&&message.value<=1)dispatch(message)
  }
}
function joinRoom(closeRoom,attempt=1){
  const button=$('enter')
  const errorLabel=$('error')
  function showError(text){
    button.disabled=false
    button.textContent=requested?'Войти в комнату':'Создать комнату'
    errorLabel.textContent=text
  }
  if(typeof RTCPeerConnection!=='function'){
    showError('WebRTC недоступен. Открой ссылку прямо в Safari и проверь ограничения браузера.')
    return
  }
  if(typeof Peer!=='function'){
    showError('Модуль связи не загрузился. Обнови страницу.')
    return
  }
  button.textContent=attempt===1?'Подключаемся…':'Повторное подключение…'
  // Generate the broker ID locally so joining needs only the signaling socket.
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  const localId=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  const current=broker=new Peer(localId,{config:rtcConfig,secure:true})
  let opened=false
  function fail(text,retry=false){
    if(current!==broker||$('login').hidden)return
    clearTimeout(deadline)
    broker=null
    socket=null
    current.destroy()
    if(retry&&attempt===1){
      setTimeout(()=>joinRoom(closeRoom,2),800)
      return
    }
    showError(text)
  }
  const deadline=setTimeout(()=>{
    if(opened)fail('Нет прямой связи с ведущим. Попробуй другую сеть (P2P).')
    else fail('Сервер связи недоступен. Проверь интернет (WebSocket).',true)
  },22000)
  function ready(id,role,volume=1,history=[]){
    clearTimeout(deadline)
    dispatch({type:'joined',id,role,volume,history,...rtcConfig})
  }
  current.on('error',error=>{
    if(current!==broker)return
    if($('login').hidden){
      notify('Проблема соединения ('+error.type+')')
      return
    }
    switch(error.type){
      case 'peer-unavailable':return fail('Комната закрыта или ссылка устарела')
      case 'browser-incompatible':return fail('Браузер ограничил WebRTC. Открой ссылку в актуальной версии Safari.')
      case 'invalid-id':return fail('Проверь, что ссылка скопирована целиком.')
      case 'webrtc':return fail('Не удалось установить связь с ведущим (WebRTC). Попробуй другую сеть.',true)
      default:return fail('Не удалось связаться с PeerJS ('+error.type+'). Проверь сеть.',true)
    }
  })
  current.on('disconnected',()=>{
    if(!current.destroyed)setTimeout(()=>{
      if(current.disconnected&&!current.destroyed)current.reconnect()
    },2500)
  })
  current.on('open',id=>{
    if(current!==broker)return
    opened=true
    if(requested&&!$('login').hidden)button.textContent='Входим в комнату…'
    if(!requested){
      if(!$('login').hidden)ready(id,'host')
      return
    }
    if(socket?.open)return
    const channel=current.connect(requested,{reliable:true,metadata:{nick}})
    socket=channel
    channel.on('close',()=>{
      if(current!==broker)return
      if(!$('login').hidden)fail('Комната недоступна')
      else {current.destroy();closeRoom({code:4001})}
    })
    let joined=false
    channel.on('data',msg=>{
      if(current!==broker)return
      if(joined)return receiveMessage(msg)
      if(msg.type==='full')return fail('Оба места заняты')
      if(msg.type!=='welcome')return
      joined=true
      ready(requested,'guest',msg.volume,msg.history)
      dispatch({type:'peer',nick:msg.nick,mic:msg.mic})
    })
  })
  current.on('connection',channel=>{
    if(requested)return channel.close()
    channel.on('open',()=>{
      if(socket?.open){
        channel.send({type:'full'})
        setTimeout(()=>channel.close(),800)
        return
      }
      socket=channel
      const name=String(channel.metadata?.nick||'Гость').slice(0,24)
      channel.send({type:'welcome',nick,mic:!!microphone?.enabled,volume:Number($('volume').value)/100,history:records})
      dispatch({type:'peer',nick:name,mic:false})
      channel.on('data',msg=>{if(channel!==socket)return; if(msg.type==='bye')release(); else receiveMessage(msg)})
      function release(){
        if(socket!==channel)return
        socket=null
        dispatch({type:'left'})
      }
      channel.on('close',release)
      channel.peerConnection.addEventListener('connectionstatechange',()=>{
        if(['closed','failed'].includes(channel.peerConnection?.connectionState))release()
      })
    })
  })
}


window.addEventListener('pagehide',()=>{
  if(socket?.open)socket.send({type:'bye'})
  broker?.destroy()
})
