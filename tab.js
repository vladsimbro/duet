// The site URL, capture handle and extension's element ID stay on the host.
// Guests only exchange commands and the last confirmed state of the ONE source.
const tabControl=(()=>{
  const domain='https://gimobrimo.lat'
  const toggle=$('tabToggle'),status=$('tabStatus'),setup=$('movieSetup')
  let movieId,installed=false,previewId=0
  let binding,busy=false,pending,timeout,monitor,reading=false,serial=0
  let state={rev:0,available:false},hint='',lastClick=-Infinity
  const sounds=new Set()
  if(navigator.mediaDevices?.getDisplayMedia&&!requested){
    $('addonBefore').append($('addonHelp').querySelector('ol').cloneNode(true))
    $('addonBefore').hidden=false
  }
  const active=()=>state.available&&!shared.active&&(host?!!display:!!room?.sharing)
  const direct=link=>link?.control?.readyState==='open'
  const uuid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)
  function identify(value){
    let u
    try{u=new URL(value.trim())}catch{return}
    if(u.hostname!=='gimobrimo.lat')return
    if(u.origin!==domain||u.username||u.password||u.hash||value.includes('#'))return false
    const path=/^\/(?:film|series)\/(\d{1,12})\/?$/.exec(u.pathname)
    if(path&&!u.search&&!value.includes('?'))return path[1]
    return /^\/watch\/?$/.test(u.pathname)&&/^\?id=(\d{1,12})$/.exec(u.search)?.[1]||false
  }
  function ask(action,source,target=binding){
    if(action!=='HELLO'&&target?.file)return localFile.control(action,source)
    const id=crypto.randomUUID()
    const packet={type:'duet:tab:request',action,id}
    if(action!=='HELLO')Object.assign(packet,{handle:target.handle,movieId:target.movieId,source})
    return new Promise(resolve=>{
      const timer=setTimeout(()=>finish({ok:false,error:'timeout'}),action==='HELLO'?700:2400)
      function finish(result){
        clearTimeout(timer)
        window.removeEventListener('message',onReply)
        resolve(result)
      }
      function onReply(event){
        if(event.source===window&&event.origin===location.origin&&event.data?.type==='duet:tab:response'&&event.data.id===id)finish(event.data)
      }
      window.addEventListener('message',onReply)
      window.postMessage(packet,location.origin)
    })
  }
  function preview(value){
    const token=++previewId
    movieId=identify(value)
    setup.hidden=!movieId
    $('tabOption').open=false
    $('tabOption').hidden=!navigator.mediaDevices?.getDisplayMedia
    $('openTabFilm').textContent='Открыть в отдельной вкладке'
    $('captureMovie').hidden=true
    $('loadFilm').textContent=movieId?'Открыть в комнате':'Открыть для всех'
    $('filmUrl').setAttribute('aria-describedby',movieId?'movieSteps':'sourceNote')
    $('demoFilm').hidden=$('sourceNote').hidden=!!movieId
    if(!movieId)return
    $('movieSteps').textContent=shared.active?'Сначала закрой текущее видео у всех.':
      'Страница откроется у всех в Duet без установки. Каждый нажимает пуск и паузу в своём плеере. Для старта вместе есть общий отсчёт.'
    $('addonState').textContent='Проверяем расширение…'
    $('addonHelp').open=false
    installed=false
    ask('HELLO').then(result=>{
      if(token!==previewId)return
      installed=result.ok===true
      $('addonState').textContent=installed?
        'Расширение подключено. После проверки плеера все в комнате смогут управлять паузой.':
        'Без расширения паузой управляешь ты. Остальные смогут попросить паузу в чате.'
    })
  }
  $('openTabFilm').onclick=()=>open($('filmUrl').value,true)
  function open(input,inTab=false){
    const id=identify(input)
    if(id===undefined)return false
    if(!id)$('sourceError').textContent='Вставь ссылку на фильм или сериал без дополнительных параметров.'
    else if(shared.active)$('sourceError').textContent='Сначала закрой общее видео у всех.'
    else if(!inTab){
      if(embedded.open(id))$('source').close()
      else $('sourceError').textContent='Дождись подключения к комнате и повтори.'
    }
    else if(!navigator.mediaDevices?.getDisplayMedia)$('sourceError').textContent='Для показа открой комнату на ПК в Chrome. На iPhone можно войти по приглашению.'
    else{
      if(movieId!==id)preview(input)
      window.open(domain+'/watch?id='+id,'_blank','noopener,noreferrer')
      $('sourceError').textContent=''
      $('movieSteps').textContent='Запусти фильм. В окне выбора укажи только вкладку фильма и включи передачу звука. Зрители увидят всё её содержимое.'
      $('captureMovie').hidden=false
      $('openTabFilm').textContent='Открыть вкладку ещё раз'
    }
    return true
  }
  $('captureMovie').onclick=async()=>{
    if(!host||!movieId||display||shared.active||shared.busy)return
    const id=movieId
    $('source').close()
    const error=await startShare(id)
    if(session&&!display&&!shared.active&&!$('source').open){
      $('filmUrl').value=domain+'/watch?id='+id
      $('sourceError').textContent=error||'Показ не начат. Выбери вкладку с фильмом или отмени.'
      $('source').showModal()
    }
  }

  function render(){
    const on=active()
    if(!on&&$('stage').classList.contains('tabControlled'))$('stage').classList.remove('expanded')
    $('stage').classList.toggle('tabControlled',on)
    toggle.hidden=!on
    $('askPause').hidden=host||on||!room?.sharing||shared.active||!$('stage').classList.contains('playing')
    const name=room?.members.find(m=>m.id===state.author)?.nick
    status.hidden=!on&&!(host&&display&&hint)
    const text=on?(state.paused?'Пауза':'Играет')+(name?' · '+name:'')+
      (!host&&!direct(links.get(room.host))?' · через сервер':''):hint
    if(status.textContent!==text)status.textContent=text
    if(!on)return
    toggle.textContent=busy||pending?'Ждём ответ…':state.paused?'Продолжить всем':'Пауза для всех'
    toggle.setAttribute('aria-disabled',String(!!pending||busy))
  }
  function sendTo(link,packet,force=false){
    if(!link||!link.tabV||links.get(link.id)!==link||!session)return
    if(!force&&direct(link)){
      try{link.control.send('tab:'+JSON.stringify(packet));return}catch{/* use room signalling */}
    }
    api('signal',{to:link.id,data:{tab:packet}}).catch(()=>{})
  }
  function sync(link){
    if(host&&state.available)sendTo(link,{...state,type:'status'})
    if(!host&&link?.id===room.host&&room.sharing)sendTo(link,{type:'query'})
  }
  function broadcast(ack,denied){
    for(const link of links.values())sendTo(link,{...state,type:'status',ack,denied})
  }
  function clearPending(){
    clearTimeout(timeout)
    pending=null
  }
  function clearAudio(){
    for(const node of sounds){try{node.stop()}catch{}}
    sounds.clear()
  }
  function setState(next){
    state=next
    clearAudio()
    if(host){
      resetTabBuffer()
    }else if(!shared.active)adjust()
    render()
  }
  function unavailable(reason){
    hint=reason
    if(state.available){
      setState({rev:++serial,available:false})
      broadcast()
    }
    render()
  }
  function valid(result){
    return result?.ok===true&&uuid(result.source)&&typeof result.paused==='boolean'&&
      Number.isFinite(result.duration)&&result.duration>0&&Number.isFinite(result.position)&&
      result.position>=0&&result.position<=result.duration+.1
  }
  function publish(result,author,ack){
    if(!valid(result)){
      const message=({different:'Выбрана другая вкладка. Останови показ и выбери нужный фильм.',
        ambiguous:'Видно несколько видео. Оставь один фильм для общей паузы.',
        blocked:'Нажми воспроизведение во вкладке фильма.',
        changed:'Плеер изменился. Проверяем видео…'})[result?.error]
      unavailable(message||'Управляет ведущий. Запусти фильм во вкладке, чтобы подключить общую паузу.')
      return
    }
    const changed=!state.available||state.paused!==result.paused||binding.source!==result.source
    binding.source=result.source
    hint=''
    if(changed){
      setState({rev:++serial,available:true,paused:result.paused,position:result.position,author:author||session.me,file:!!binding.file})
    }
    if(changed||ack)broadcast(ack)
  }
  function current(b){
    if(!session||!b||b!==binding||b.track.readyState!=='live'||display?.getVideoTracks()[0]!==b.track)return false
    if(b.file)return localFile.active
    const info=b.track.getCaptureHandle?.()
    return info?.origin===domain&&info.handle===b.handle
  }
  async function check(){
    const b=binding
    if(!b||busy||reading)return
    if(!current(b))return detach()
    const rev=state.rev
    reading=true
    try{
      const answer=await ask('STATUS')
      if(current(b)&&!busy&&rev===state.rev)publish(answer)
    }finally{reading=false}
  }
  function detach(){
    clearInterval(monitor)
    binding?.track.removeEventListener('capturehandlechange',detach)
    binding=null
    busy=false
    unavailable('Вкладка изменилась. Выбери фильм заново для общей паузы.')
  }
  async function verify(track,id){
    if(track.getSettings().displaySurface!=='browser')return false
    const info=track.getCaptureHandle?.()
    if(!installed&&!info?.handle?.startsWith('duet-'))return true
    if(info?.origin!==domain||!info.handle?.startsWith('duet-'))return false
    const result=await ask('VERIFY',null,{handle:info.handle,movieId:id})
    return result?.ok===true&&track.getCaptureHandle()?.handle===info.handle
  }
  function bind(track,id){
    const info=track.getCaptureHandle?.()
    if(info?.origin!==domain||!info.handle?.startsWith('duet-')){
      unavailable(installed?'Общая пауза недоступна. Выбери вкладку фильма в обычном окне Chrome.':'Показ вкладки · управляет ведущий')
      return
    }
    binding={track,movieId:id,handle:info.handle}
    track.addEventListener('capturehandlechange',detach)
    hint='Проверяем плеер…'
    render()
    check()
    monitor=setInterval(check,700)
  }
  function bindFile(track){
    binding={track,file:true}
    hint=''
    publish(localFile.status())
  }
  function stop(){
    detach()
    hint=''
    clearPending()
    clearAudio()
    render()
  }
  // The host serializes explicit intentions. A second PAUSE can never toggle PLAY.
  async function execute(actor,cmd){
    const b=binding
    const link=links.get(actor)
    if(!host||!current(b)||!active()||!uuid(cmd.id)||!['PLAY','PAUSE'].includes(cmd.action))return
    const wanted=cmd.action==='PAUSE'
    if(busy||cmd.rev!==state.rev||state.paused===wanted||
      !Number.isFinite(cmd.at)||Math.abs(shared.now()-cmd.at)>3500){
      sendTo(link,{...state,type:'status',ack:cmd.id,denied:true})
      return
    }
    busy=true
    render()
    const result=await ask(cmd.action,b.source)
    if(binding!==b)return
    busy=false
    if(!current(b))return detach()
    if(valid(result)&&result.source===b.source&&result.paused===wanted){
      publish(result,actor,cmd.id)
    }else{
      const reason=b.file?'Не удалось запустить видео. Нажми «Продолжить всем» на устройстве с файлом.':
        result.error==='blocked'?'Запусти фильм во вкладке вручную.':'Вкладка не подтвердила команду. Проверь плеер.'
      notify(reason)
      broadcast(cmd.id,true)
      if(result.error!=='blocked')unavailable(reason)
      check()
    }
    render()
  }
  function message(link,packet){
    if(!session||!room||!packet||links.get(link.id)!==link||!link.tabV||!room.members.some(m=>m.id===link.id))return
    if(host){
      if(packet.type==='query'){
        if(performance.now()-(link.lastQuery??-Infinity)>200){
          link.lastQuery=performance.now()
          sendTo(link,{...state,type:'status'})
        }
      }else if(packet.type==='command'&&performance.now()-(link.lastCommand??-Infinity)>120){
        link.lastCommand=performance.now()
        execute(link.id,packet)
      }
      return
    }
    if(link.id!==room.host||packet.type!=='status'||!Number.isSafeInteger(packet.rev)||packet.rev<state.rev)return
    if(typeof packet.available!=='boolean'||(packet.available&&
      (typeof packet.paused!=='boolean'||!Number.isFinite(packet.position)||!uuid(packet.author))))return
    if(pending&&(packet.rev>pending.rev||packet.ack===pending.id)){
      if(packet.denied&&packet.ack===pending.id)notify('Команда не выполнена. Проверь состояние фильма.')
      clearPending()
    }
    if(packet.rev>state.rev||(!state.available&&packet.available&&packet.rev===state.rev&&room.sharing))setState(packet)
    else render()
  }
  toggle.onclick=()=>{
    if(!active()||busy||pending||performance.now()-lastClick<200)return
    lastClick=performance.now()
    const packet={type:'command',id:crypto.randomUUID(),rev:state.rev,at:shared.now(),action:state.paused?'PLAY':'PAUSE'}
    if(host)return execute(session.me,packet)
    const link=links.get(room.host)
    if(!link)return
    pending=packet
    render()
    sendTo(link,packet)
    if(direct(link))setTimeout(()=>{
      if(pending===packet)sendTo(link,packet,true)
    },1000)
    timeout=setTimeout(()=>{
      if(pending!==packet)return
      clearPending()
      state.available=false
      adjust()
      render()
      sync(link)
      notify('Нет ответа от ведущего. Проверяем управление.')
    },4600)
  }
  function poll(previous){
    if(host)return
    const link=links.get(room.host)
    if(!room.sharing&&previous?.sharing){
      clearPending()
      clearAudio()
      state={rev:state.rev,available:false}
    }
    const due=performance.now()-(link?.checked??-Infinity)>10000
    if(room.sharing&&link?.tabV&&(!previous?.sharing||(due&&(!state.available||!direct(link))))){
      link.checked=performance.now()
      sync(link)
    }
    render()
  }
  window.addEventListener('online',()=>{if(!host&&room?.sharing)sync(links.get(room.host))})
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&!host&&room?.sharing)sync(links.get(room.host))
  })
  function acceptFrame(rev){
    if(!Number.isSafeInteger(rev))return !active()
    if(rev===state.rev)return true
    const link=links.get(room.host)
    if(rev>state.rev&&link?.tabV&&performance.now()-(link.lastRepair??-Infinity)>1200){
      link.lastRepair=performance.now()
      sync(link)
    }
    return rev>state.rev&&!active()
  }
  return {preview,open,verify,bind,bindFile,check,stop,message,poll,sync,
    get file(){return active()&&state.file===true},
    get active(){return active()},get paused(){return active()&&state.paused},
    get slow(){return active()&&(host?[...links.values()].some(l=>l.tabV&&!direct(l)):!direct(links.get(room.host)))},
    get revision(){return state.rev},
    acceptFrame,
    trackSound(node){sounds.add(node);node.onended=()=>sounds.delete(node)}
  }
})()
