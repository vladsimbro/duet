// RTC hints can stop the image while the snapshot is in flight. Only the API
// supplies revisions, authors, positions and URLs, even during concurrent clicks.
const shared=(()=>{
  const media=$('film'),toggle=$('toggleFilm'),seek=$('seek'),dialog=$('source')
  let state,pending,offline=false,recovering=false,blocked=false,failed=false,dragging=false
  let startTimer,tickTimer,loadTimer,lagSince,probe,reading,queued,verified=false
  let samples=[],localVolume=100,tabVolume=100,muted=false,lastClick=-Infinity
  let previewing=false,previewed=-1
  const active=()=>!!state?.url
  // Some servers expose a single [0,0] range. Seeking there silently rewinds.
  const seekable=el=>el.seekable.length>0&&el.seekable.start(0)<.1&&
    el.seekable.end(0)>=el.duration-Math.min(.25,el.duration*.05)
  const slow=()=>active()&&room.members.some(m=>m.id!==session.me&&links.get(m.id)?.control?.readyState!=='open')
  const best=()=>samples.reduce((a,b)=>a.rtt<b.rtt?a:b)
  const now=()=>performance.now()+best().offset
  const target=()=>Math.min(state.duration,state.position+(state.state==='playing'?Math.max(0,now()-state.at)*state.rate/1000:0))
  const stamp=t=>[Math.floor(t/60),String(Math.floor(t%60)).padStart(2,'0')].join(':')
  function clock(serverTime,sent){
    const end=performance.now()
    const sample={offset:serverTime-(sent+end)/2,rtt:end-sent}
    samples=[...samples.slice(-9),sample]
  }
  function report(){
    if(!active())return
    const status=failed?'error':blocked?'blocked':!verified?'loading':
      recovering||offline||media.seeking||media.readyState<2||
      (state.state==='playing'&&(media.paused||media.readyState<3||Math.abs(media.currentTime-target())>.5))?'waiting':'ready'
    return {generation:state.generation,revision:state.revision,status,position:Math.min(media.currentTime,state.duration)}
  }
  function memberStatus(person){
    const data=person.id===session.me?report():person.playback
    const status=data?.revision===state.revision?data.status:'loading'
    return ({ready:'Готово',loading:'Загрузка…',blocked:'Нужно касание',waiting:'Ожидание…',error:'Нет видео'})[status]
  }
  function volume(value){
    localVolume=value
    media.volume=value/100
    media.muted=muted||!value
    $('muteFilm').setAttribute('aria-pressed',String(media.muted))
    $('muteFilm').textContent=media.muted?'Без звука':'Со звуком'
    $('muteFilm').setAttribute('aria-label',media.muted?'Без звука. Включить звук фильма у меня':'Со звуком. Выключить звук фильма у меня')
  }
  $('muteFilm').onclick=()=>{
    muted=!media.muted
    if(!localVolume){$('volume').value=100;adjust()}
    else volume(localVolume)
  }
  function renderStatus(){
    if(!active())return
    const playing=state.state==='playing'
    const person=room.members.find(p=>p.id===state.author)
    const author=person?.nick||'участник'
    const localPause=playing&&media.paused&&now()>=state.at&&!pending&&!previewing
    const behind=playing&&!media.seeking&&target()-media.currentTime>.5
    const status=offline?'Восстанавливаем связь…':failed?'Видео недоступно на этом устройстве':
      blocked?'Браузер ждёт касания':!media.readyState?'Загружаем видео…':recovering?'Сверяем позицию…':
      previewing||pending?.action==='PAUSE'?'Останавливаем…':localPause?'Пауза только у тебя':
      behind?'Отстаёшь на '+(target()-media.currentTime).toFixed(1).replace('.',',')+' с':
      (playing?'Играет':state.state==='ended'?'Конец фильма':'Пауза')+' · '+author
    const label=status+(slow()?' · связь через сервер':'')
    if($('movieStatus').textContent!==label)$('movieStatus').textContent=label
    $('rejoin').hidden=offline||!(failed||blocked||localPause||behind)
    $('rejoin').textContent=failed?'Загрузить снова':blocked?'Нажми, чтобы продолжить':'Вернуться к группе'
    toggle.textContent=previewing||pending?.action==='PAUSE'?'Пауза…':playing?'Пауза для всех':
      state.state==='ended'?'Сначала для всех':state.position?'Продолжить всем':'Запустить для всех'
    toggle.setAttribute('aria-disabled',String(!!pending||previewing||offline||failed||!verified||recovering))
    $('changeFilm').disabled=!!pending||offline
    seek.disabled=!host||!!pending||!verified||offline||failed
    if(!dragging){
      seek.value=String(media.currentTime)
      $('elapsed').textContent=stamp(media.currentTime)
    }
  }
  function playHere(rev){
    if(rev!==state.revision||state.state!=='playing'||(pending?.action==='PAUSE'&&pending.revision===rev)||failed||blocked)return
    media.play().catch(e=>{
      if(rev!==state.revision||e.name==='AbortError')return
      if(e.name==='NotAllowedError')blocked=true
      else failed=true
      renderStatus()
    })
  }
  function apply(){
    clearTimeout(startTimer)
    if(!active())return
    const playing=state.state==='playing'
    if(!playing||failed)media.pause()
    if(!verified||failed)return
    const rev=state.revision
    const delay=state.at-now()
    media.playbackRate=1
    lagSince=null
    if(playing&&delay>0)media.pause()
    const position=target()
    if(Math.abs(media.currentTime-position)>.003)media.currentTime=position
    if(playing&&!blocked){
      if(delay>0)startTimer=setTimeout(()=>playHere(rev),delay)
      else playHere(rev)
    }
    renderStatus()
  }
  function tick(){
    renderStatus()
    if(state.state!=='playing'||pending||offline||recovering||blocked||failed||
      media.paused||media.readyState<3||media.seeking||now()<state.at)return
    const error=target()-media.currentTime
    if(Math.abs(error)>.5){
      lagSince??=performance.now()
      if(performance.now()-lagSince>500)apply()
      return
    }
    lagSince=null
    media.playbackRate=Math.abs(error)<.1?1:error>0?1.03:.97
  }
  function loadMedia(){
    clearTimeout(loadTimer)
    verified=blocked=failed=false
    media.src=state.url
    media.load()
    loadTimer=setTimeout(()=>{if(!verified)failMedia()},15000)
  }
  function failMedia(){
    failed=true
    clearTimeout(startTimer)
    media.pause()
    renderStatus()
  }
  media.onloadeddata=media.oncanplay=media.onprogress=()=>{
    if(!active()||verified||failed||media.readyState<2||media.currentSrc!==state.url)return
    if(!Number.isFinite(media.duration)||Math.abs(media.duration-state.duration)>.5||!media.videoWidth)return failMedia()
    if(!seekable(media))return
    clearTimeout(loadTimer)
    verified=true
    apply()
  }
  media.onerror=()=>{if(active()&&media.error)failMedia()}
  media.onended=()=>{
    if(host&&active()&&state.state==='playing'&&media.ended)command('END')
  }
  function mode(wasActive){
    clearTimeout(startTimer)
    clearTimeout(loadTimer)
    clearInterval(tickTimer)
    dragging=failed=blocked=verified=false
    const on=active()
    if(on&&!wasActive)tabVolume=Number($('volume').value)
    $('stage').classList.toggle('shared',on)
    $('stage').classList.remove('idle','expanded')
    $('movieBar').hidden=toggle.hidden=media.hidden=$('muteFilm').hidden=!on
    $('changeFilm').hidden=$('clearFilm').hidden=!on||!host
    $('recoverScreen').hidden=$('askPause').hidden=$('rejoin').hidden=true
    $('share').hidden=true
    $('empty').hidden=on
    $('volume').value=on?localVolume:tabVolume
    document.querySelector('#sound span').textContent=on?'У меня':host?'У зрителей':'Видео'
    clearTimeout(volumeTimer)
    if(on){
      $('stage').classList.remove('playing')
      relayCanvas.hidden=true
      $('duration').textContent=stamp(state.duration)
      seek.max=String(state.duration)
      seek.setAttribute('aria-label',host?'Перемотка для всей комнаты':'Позиция в фильме')
      adjust()
      loadMedia()
      tickTimer=setInterval(tick,250)
      renderStatus()
    }else{
      media.pause()
      media.removeAttribute('src')
      media.load()
      document.querySelector('output').value=tabVolume+'%'
      showScreen(false)
    }
  }
  function receive(result,sent){
    if(!session)return
    if(result.members){
      $('openSource').hidden=!host||!result.player
      if(!result.player)document.querySelector('#empty p').textContent='Общий плеер пока недоступен. Можно смотреть вкладку ведущего.'
    }
    if(!result.player)return
    clock(result.now,sent)
    const next=result.player
    if(state&&next.revision<state.revision)return
    const resumed=offline
    offline=false
    if(next.revision===state?.revision){
      if(resumed)apply()
      return
    }
    const wasActive=active(),oldGeneration=state?.generation
    previewing=false
    state=next
    if(oldGeneration!==state.generation&&(wasActive||active()))mode(wasActive)
    else apply()
  }
  function disconnected(){
    offline=true
    renderStatus()
  }
  // A hint cannot inject a media URL or change playback. Coalesce bursts and
  // keep normal room polling as a repair path when RTC is unavailable.
  async function readSnapshot(){
    const sent=performance.now()
    try{receive(await api('snapshot'),sent)}
    catch{disconnected()}
    finally{reading=null}
  }
  function snapshot(){
    if(!session||!state)return
    if(!reading)return reading=readSnapshot()
    // A read already in flight may predate the change. All later callers
    // wait for the same follow-up read instead of replaying the old state.
    return queued??=reading.then(()=>{queued=null;return snapshot()})
  }
  function connect(link,channel){
    if(channel.label!=='duet-player'||link.control)return channel.close()
    link.control=channel
    let last=-Infinity
    channel.onmessage=event=>{
      if(typeof event.data==='string'&&event.data.startsWith('embed:')){
        if(event.data.length<512){
          try{embedded.message(link,JSON.parse(event.data.slice(6)))}catch{/* Ignore malformed messages. */}
        }
        return
      }
      if(typeof event.data==='string'&&event.data.startsWith('tab:')){
        if(event.data.length<600){
          try{tabControl.message(link,JSON.parse(event.data.slice(4)))}catch{/* Ignore malformed messages. */}
        }
        return
      }
      if(!session||links.get(link.id)!==link||typeof event.data!=='string'||event.data.length>40)return
      const hint=/^(?:(\d{1,15}):)?(\d{1,15})$/.exec(event.data)
      if(!hint||Number(hint[2])<=(state?.revision??0)||performance.now()-last<60)return
      last=performance.now()
      // Only a member, for the next revision of this playing film, once.
      // A stale or false notification cannot seek, change source or persist.
      if(hint[1]&&state?.state==='playing'&&Number(hint[1])===state.generation&&
        Number(hint[2])===state.revision+1&&!pending&&!offline&&!media.paused&&previewed!==state.revision){
        previewed=state.revision
        previewing=true
        media.pause()
        renderStatus()
        snapshot().finally(()=>{
          if(!previewing||state.revision!==Number(hint[2])-1)return
          previewing=false
          if(!offline)apply()
          renderStatus()
        })
      }else snapshot()
    }
    channel.onopen=()=>{if(active())snapshot();tabControl.sync(link);embedded.sync(link)}
  }
  function wake(){
    const paused=pending.action==='PAUSE'&&state.commandId===pending.commandId&&state.state==='paused'
    const hint=(paused?state.generation+':':'')+state.revision
    for(const {control} of links.values()){
      if(control?.readyState==='open'){
        try{control.send(hint)}catch{/* Poll will repair a closing channel. */}
      }
    }
  }
  async function recover(){
    if(!state||!session||document.hidden||recovering)return
    recovering=true
    samples=samples.slice(-1)
    await snapshot()
    if(active()&&!pending&&!offline)apply()
    recovering=false
    renderStatus()
  }
  document.addEventListener('visibilitychange',recover)
  window.addEventListener('online',recover)
  window.addEventListener('offline',disconnected)
  $('rejoin').onclick=()=>{
    if(!active())return
    if(failed){loadMedia();renderStatus();return}
    blocked=false
    apply()
    snapshot()
  }
  async function command(action,fields={}){
    if(pending||!state||offline||!session)return false
    const {generation,revision}=state
    const position=Math.min(state.duration,media.currentTime)
    const lead=Math.min(1500,Math.round(85+best().rtt*2))
    pending={action,generation,revision,position,commandId:crypto.randomUUID(),lead,...fields}
    if(action==='PAUSE'){clearTimeout(startTimer);media.pause()}
    renderStatus()
    let ok=false
    const sent=performance.now()
    try{
      const answer=await api('player',pending)
      receive(answer,sent)
      if(answer.conflict)notify('Другой участник уже изменил воспроизведение. Позиция обновлена.')
      else{
        ok=true
        wake()
      }
    }catch(error){
      // A lost response is ambiguous. Never queue an old PLAY for reconnect.
      await snapshot()
      ok=state.commandId===pending.commandId
      if(ok)wake()
      else{
        const reason=error.name==='Error'?error.message:'Нет подтверждения. Сверяем позицию с комнатой.'
        if(dialog.open)$('sourceError').textContent=reason
        else notify(reason)
      }
    }finally{
      const superseded=pending.action==='PAUSE'&&state.state==='playing'&&state.revision>pending.revision
      pending=null
      if((!ok||superseded)&&!offline)apply()
      renderStatus()
    }
    return ok
  }
  toggle.onclick=()=>{
    if(toggle.getAttribute('aria-disabled')==='true'||performance.now()-lastClick<200)return
    lastClick=performance.now()
    command(state.state==='playing'?'PAUSE':'PLAY')
  }
  seek.oninput=()=>{dragging=true;$('elapsed').textContent=stamp(Number(seek.value))}
  seek.onchange=()=>{
    dragging=false
    if(host)command('SEEK',{position:Number(seek.value)})
  }
  seek.onblur=()=>{dragging=false}
  $('openSource').onclick=$('changeFilm').onclick=()=>{
    if(!host||display||pending||embedded.active)return
    localFile.reset()
    $('filmUrl').value=''
    $('sourceError').textContent=''
    $('fallbackTab').hidden=true
    tabControl.preview('')
    dialog.showModal()
  }
  $('fallbackTab').onclick=()=>{
    if(active()||pending||probe)return
    dialog.close()
    $('start').click()
  }
  $('filmUrl').oninput=()=>{
    localFile.clearChoice()
    $('sourceError').textContent=''
    $('fallbackTab').hidden=true
    tabControl.preview($('filmUrl').value)
  }
  $('cancelSource').onclick=()=>dialog.close()
  $('demoFilm').onclick=()=>{
    if(probe)return
    localFile.clearChoice()
    $('filmUrl').value=new URL('demo.mp4',location.href).href
    tabControl.preview('')
    $('fallbackTab').hidden=true
    $('sourceError').textContent=''
    $('loadFilm').focus()
  }
  dialog.onclose=()=>{probe?.abort();localFile.cancel();$('filmUrl').value=''}
  dialog.oncancel=e=>{if(pending)e.preventDefault()}
  function inspect(url,signal){
    const test=document.createElement('video')
    test.preload='auto'
    test.muted=true
    test.playsInline=true
    test.crossOrigin='anonymous'
    return new Promise((resolve,reject)=>{
      function finish(error){
        clearTimeout(timer)
        test.onerror=test.onloadeddata=null
        signal.removeEventListener('abort',cancel)
        if(error)reject(Error(error))
        else resolve(test.duration)
        test.removeAttribute('src')
        test.load()
      }
      const cancel=()=>finish('Проверка отменена')
      const timer=setTimeout(()=>finish('Нет ответа от источника. Проверь ссылку или покажи вкладку.'),12000)
      signal.addEventListener('abort',cancel)
      test.onerror=()=>finish('Не удалось открыть файл. Проверь формат и доступ с других сайтов или покажи вкладку.')
      test.onloadeddata=()=>{
        if(!test.videoWidth||!Number.isFinite(test.duration)||!test.duration||!seekable(test))
          finish('Нужно видео с перемоткой по всей длине. Проверь ссылку или выбери показ вкладки.')
        else finish()
      }
      test.src=url
    })
  }
  $('sourceForm').onsubmit=async e=>{
    e.preventDefault()
    if(probe||!host||pending||display||embedded.active||localFile.loading)return
    const input=$('filmUrl').value.trim()
    if(tabControl.open(input))return
    if(!URL.canParse(input)){$('sourceError').textContent='Проверь ссылку на видео.';return}
    const url=new URL(input)
    if(url.protocol!=='https:'||url.username||url.password||/[\s\\?#]/.test(input)||
      !url.hostname.includes('.')||/\.(\d+|localhost|local|internal|lan|home|arpa)$/i.test(url.hostname)){
      $('sourceError').textContent='Укажи открытую HTTPS-ссылку на файл без пароля и параметров.'
      $('fallbackTab').hidden=active()||!navigator.mediaDevices?.getDisplayMedia
      return
    }
    probe=new AbortController()
    $('sourceError').textContent=''
    $('chooseFile').disabled=$('filmUrl').disabled=$('loadFilm').disabled=$('clearFilm').disabled=true
    $('loadFilm').textContent='Проверяем…'
    try{
      const duration=await inspect(url.href,probe.signal)
      $('cancelSource').disabled=true
      if(await command('LOAD',{url:url.href,duration}))dialog.close()
      else if(!$('sourceError').textContent)$('sourceError').textContent='Комната изменилась. Проверь связь и повтори.'
    }catch(err){
      if(dialog.open){
        $('sourceError').textContent=err.message
        $('fallbackTab').hidden=active()||!navigator.mediaDevices?.getDisplayMedia
      }
    }
    finally{
      probe=null
      $('chooseFile').disabled=$('filmUrl').disabled=$('loadFilm').disabled=$('clearFilm').disabled=$('cancelSource').disabled=false
      $('loadFilm').textContent='Открыть для всех'
    }
  }
  $('clearFilm').onclick=async()=>{if(await command('CLEAR'))dialog.close()}
  media.crossOrigin='anonymous'
  return {receive,report,memberStatus,disconnected,connect,volume,now,
    get active(){return active()},get state(){return state},get busy(){return !!pending||!!probe},get slow(){return slow()}}
})()
