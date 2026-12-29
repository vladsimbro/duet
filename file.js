// Read the explicitly chosen file only. The room receives video and audio
// tracks, never the source URL, file name, desktop or browser tab.
const localFile=(()=>{
  const media=$('fileSource'),input=$('fileInput'),button=$('playFile')
  const seek=$('fileSeek'),dialog=$('source')
  const supported=!!HTMLCanvasElement.prototype.captureStream&&!!(window.AudioContext||window.webkitAudioContext)
  const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
  let current,loading,audioNode,dragging=false
  function clearChoice(){
    input.value=''
    $('fileConfirm').hidden=true
    $('fileName').textContent=''
    $('chooseFile').textContent='Выбрать видео с устройства'
  }
  function reset(){
    clearChoice()
    $('localChoice').hidden=shared.active||!supported
    $('sourceHelp').textContent=$('localChoice').hidden?
      'Для общей паузы вставь прямую ссылку на видео.':
      'Для общей паузы выбери видео с устройства или прямую ссылку на видео.'
  }
  function cancel(){
    loading?.abort()
    clearChoice()
  }
  function status(){
    return current?{ok:true,source:current.id,paused:media.paused,position:media.currentTime,duration:media.duration}:{ok:false}
  }
  async function control(action,source){
    const c=current
    if(!c||action!=='STATUS'&&source!==c.id)return {ok:false,error:'changed'}
    if(action==='PAUSE')media.pause()
    if(action==='PLAY'){
      try{
        if(media.ended)media.currentTime=0
        await media.play()
      }catch{return {ok:false,error:'blocked'}}
    }
    return current===c?status():{ok:false,error:'changed'}
  }
  function progress(){
    if(!current||dragging)return
    seek.value=String(media.currentTime)
    $('fileElapsed').textContent=stamp(media.currentTime)
  }
  function paint(){
    if(!current||media.readyState<2||media.seeking)return
    const {painter,canvas}=current
    painter.drawImage(media,0,0,canvas.width,canvas.height)
    current.lastPaint=performance.now()
  }
  function follow(c){
    if(current!==c||media.paused||!media.requestVideoFrameCallback)return
    c.callback=media.requestVideoFrameCallback(()=>{
      if(current!==c)return
      c.callback=null
      paint()
      follow(c)
    })
  }
  function refresh(){
    if(!current)return
    paint()
    progress()
    if(!media.paused&&current.callback==null)follow(current)
    tabControl.check()
  }
  for(const name of ['playing','pause','ended','seeked'])media.addEventListener(name,refresh)
  media.ontimeupdate=progress
  media.onerror=()=>{
    if(!current)return
    stopShare()
    notify('Не удалось продолжить видео. Проверь файл и его формат.')
  }
  seek.oninput=()=>{
    dragging=true
    $('fileElapsed').textContent=stamp(Number(seek.value))
  }
  seek.onchange=()=>{
    dragging=false
    if(current)media.currentTime=Number(seek.value)
  }
  seek.onblur=()=>{dragging=false;progress()}
  function unload(url){
    media.pause()
    media.removeAttribute('src')
    media.load()
    URL.revokeObjectURL(url)
  }
  function stop(){
    if(!current)return
    const c=current
    current=null
    dragging=false
    clearInterval(c.redraw)
    if(c.callback!=null)media.cancelVideoFrameCallback(c.callback)
    c.stream.getTracks().forEach(t=>t.stop())
    audioNode?.disconnect()
    c.monitor?.disconnect()
    unload(c.url)
    $('stage').classList.remove('fileMode')
    $('fileBar').hidden=true
    document.querySelector('#sound span').textContent='У зрителей'
    $('volume').value=c.oldLevel
    document.querySelector('output').value=c.oldLevel+'%'
    if(c.oldLevel!=='100')send('volume',{value:Number(c.oldLevel)/100})
  }
  function read(url,signal){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(false),12000)
      const ready=()=>finish(true),fail=()=>finish(false)
      function finish(ok){
        clearTimeout(timer)
        media.removeEventListener('loadeddata',ready)
        media.removeEventListener('error',fail)
        signal.removeEventListener('abort',fail)
        if(ok&&media.videoWidth>0&&media.videoHeight>0&&Number.isFinite(media.duration)&&media.duration>0)resolve()
        else reject(Error('format'))
      }
      signal.addEventListener('abort',fail,{once:true})
      media.addEventListener('loadeddata',ready,{once:true})
      media.addEventListener('error',fail,{once:true})
      media.src=url
      media.load()
    })
  }
  function setLoading(flag){
    for(const id of ['chooseFile','playFile','filmUrl','demoFilm','loadFilm'])$(id).disabled=flag
    button.textContent=flag?'Проверяем файл…':'Открыть файл для всех'
  }
  $('chooseFile').onclick=()=>input.click()
  input.onchange=()=>{
    const file=input.files[0]
    if(!file)return clearChoice()
    $('filmUrl').value=''
    tabControl.preview('')
    $('sourceError').textContent=''
    $('fallbackTab').hidden=true
    $('fileName').textContent=file.name
    $('fileConfirm').hidden=false
    $('chooseFile').textContent='Выбрать другой файл'
    button.focus()
  }
  button.onclick=async()=>{
    const file=input.files[0]
    if(!file||!host||loading||!session||shared.active||shared.busy||display||embedded.active)return
    const task=loading=new AbortController()
    const url=URL.createObjectURL(file)
    setLoading(true)
    $('sourceError').textContent=''
    try{
      unlockAudio()
      await read(url,task.signal)
      if(!dialog.open||task.signal.aborted||!session||display||shared.active||embedded.active||!ctx)throw Error('cancel')
      const canvas=document.createElement('canvas')
      const factor=Math.min(1,1280/media.videoWidth,720/media.videoHeight)
      canvas.width=2*Math.max(1,Math.round(media.videoWidth*factor/2))
      canvas.height=2*Math.max(1,Math.round(media.videoHeight*factor/2))
      const painter=canvas.getContext('2d',{alpha:false})
      const stream=canvas.captureStream(30)
      current={id:crypto.randomUUID(),url,canvas,painter,stream,oldLevel:$('volume').value}
      audioNode??=ctx.createMediaElementSource(media)
      const destination=ctx.createMediaStreamDestination()
      current.monitor=ctx.createGain()
      audioNode.connect(destination)
      audioNode.connect(current.monitor).connect(ctx.destination)
      stream.addTrack(destination.stream.getAudioTracks()[0])
      // Send a still to viewers joining while paused. Use the actual video
      // frame notifications while it plays, with a timer for older browsers.
      current.redraw=setInterval(()=>{
        if(media.paused||!media.requestVideoFrameCallback||performance.now()-current.lastPaint>300)paint()
      },media.requestVideoFrameCallback?350:40)
      paint()
      display=stream
      video.srcObject=stream
      video.muted=true
      stream.getVideoTracks()[0].onended=stopShare
      $('stage').classList.add('fileMode')
      $('fileBar').hidden=false
      $('fileDuration').textContent=stamp(media.duration)
      seek.max=String(media.duration)
      progress()
      $('share').textContent='Закрыть файл'
      document.querySelector('#sound span').textContent='У меня'
      clearTimeout(volumeTimer)
      $('volume').value='100'
      adjust()
      if(current.oldLevel!=='100')send('volume',{value:1})
      showScreen(true)
      tabControl.bindFile(stream.getVideoTracks()[0])
      await attach()
      if(display!==stream)return
      if(task.signal.aborted||!dialog.open||!session){await stopShare();return}
      shareState()
      dialog.close()
      $('tabToggle').focus()
    }catch{
      if(current?.url===url){
        if(display)await stopShare().catch(()=>{})
        else stop()
      }else unload(url)
      if(!task.signal.aborted&&dialog.open)$('sourceError').textContent='Не удалось открыть файл. Попробуй MP4 с видео H.264 и звуком AAC.'
    }finally{
      loading=null
      setLoading(false)
    }
  }
  return {reset,cancel,clearChoice,control,status,stop,
    get active(){return !!current},get loading(){return !!loading},
    volume(value){if(current?.monitor)current.monitor.gain.value=value/100}}
})()

// Only an explicit tap on a Duet video surface is a room command.
// The OS may pause local playback independently (call, loss of focus).
for(const surface of [video,relayCanvas,$('film')]){
  surface.addEventListener('click',()=>{
    if(surface===$('film')&&shared.active)$('toggleFilm').click()
    else if(surface!==$('film')&&tabControl.file)$('tabToggle').click()
  })
}
