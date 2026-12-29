// An embedded page has its own controls. Only the choice of page and the
// countdown are shared. Never treat iframe.load as proof that a movie plays.
const embedded=(()=>{
  let movie='',rev=0,sequence=0,cue,timer,lastRequest=-Infinity
  const stage=$('stage'),slot=$('embedSlot'),label=$('embedCue')
  const countdown=$('embedCountdown'),pause=$('embedPause')
  const instructions='У каждого свой пуск, пауза и звук.'
  const valid=id=>typeof id==='string'&&/^\d{1,12}$/.test(id)
  const direct=l=>l?.control?.readyState==='open'
  // The host owns the live stream. Its last poll may predate stopShare().
  const allowed=()=>!!session&&!!room?.player&&!shared.active&&!display&&(host||!room.sharing)
  function mount(){
    const frame=document.createElement('iframe')
    frame.id='embedFrame'
    frame.title='Фильм на Gimobrimo'
    frame.setAttribute('sandbox','allow-scripts allow-same-origin')
    frame.allow='fullscreen; microphone \'none\'; camera \'none\'; geolocation \'none\''
    frame.referrerPolicy='no-referrer'
    frame.src='https://gimobrimo.lat/watch?id='+movie
    slot.replaceChildren(frame)
    slot.scrollTop=0
  }
  function feedback(){
    clearTimeout(timer)
    const remaining=cue?cue.at-shared.now():0
    const warn=cue?.kind==='pause'
    const counting=cue&&!warn&&remaining>0
    countdown.disabled=!!counting
    label.classList.toggle('urgent',!!cue)
    if(cue){
      const name=room.members.find(m=>m.id===cue.by)?.nick||'Участник'
      const text=warn?name+' просит паузу. Нажми паузу в плеере.':
        counting?'Старт через '+Math.ceil(remaining/1000)+'…':'Пуск! Нажми ▶ в плеере'
      if(label.textContent!==text)label.textContent=text
      const left=remaining+(warn?5500:2400)
      if(left>0){
        timer=setTimeout(feedback,counting?Math.max(20,remaining-1000*(Math.ceil(remaining/1000)-1)):left)
        return
      }
      cue=null
      label.classList.remove('urgent')
    }
    label.textContent=instructions
  }
  function render(id){
    if(id===movie)return
    movie=id
    cue=null
    sequence=0
    lastRequest=-Infinity
    clearTimeout(timer)
    const on=!!movie
    $('embedView').hidden=countdown.hidden=pause.hidden=!on
    $('embedClose').hidden=!on||!host
    $('sound').hidden=on
    stage.classList.toggle('embedded',on)
    if(on){
      stage.classList.remove('idle','playing')
      $('empty').hidden=$('share').hidden=$('askPause').hidden=true
      mount()
      feedback()
    }else{
      slot.replaceChildren()
      stage.classList.remove('expanded')
      if(!shared.active&&!room?.sharing&&!display)showScreen(false)
    }
  }
  function sendTo(link,data){
    if(!session||!link?.embedV||links.get(link.id)!==link)return
    if(direct(link)){
      try{link.control.send('embed:'+JSON.stringify(data));return}catch{/* use room signalling */}
    }
    api('signal',{to:link.id,data:{embed:data}}).catch(()=>{})
  }
  function sync(link){
    if(!link?.embedV)return
    if(host){
      if(rev)sendTo(link,{type:'state',rev,movie,cue})
    }else if(link.id===room.host)sendTo(link,{type:'query'})
  }
  function broadcast(){
    for(const l of links.values())sync(l)
  }
  function open(id){
    if(!host||!allowed()||shared.busy||(id!==''&&!valid(id)))return false
    rev++
    render(id)
    broadcast()
    return true
  }
  function issue(kind,by){
    if(!movie||!allowed()||!['start','pause'].includes(kind))return
    const at=shared.now()
    if(cue&&cue.kind===kind&&at<cue.at+900)return
    cue={kind,at:at+(kind==='start'?3000:0),by,seq:++sequence}
    feedback()
    broadcast()
  }
  function message(link,data){
    if(!session||!room||!link?.embedV||links.get(link.id)!==link||!data||
       !room.members.some(m=>m.id===link.id))return
    if(host){
      if(data.type==='query'&&performance.now()-(link.lastEmbedQuery??-Infinity)>200){
        link.lastEmbedQuery=performance.now()
        sync(link)
      }
      if(data.type==='request'&&data.rev===rev&&Number.isFinite(data.at)&&
         Math.abs(shared.now()-data.at)<3500&&performance.now()-(link.lastEmbedRequest??-Infinity)>700){
        link.lastEmbedRequest=performance.now()
        issue(data.kind,link.id)
      }
      return
    }
    if(link.id!==room.host||data.type!=='state'||!Number.isSafeInteger(data.rev)||data.rev<rev||
       (data.movie!==''&&!valid(data.movie))||(data.rev===rev&&data.movie!==movie))return
    if(data.movie&&!allowed())return
    if(data.rev>rev){
      rev=data.rev
      render(data.movie)
    }
    const c=data.cue
    if(!movie||!c||!Number.isSafeInteger(c.seq)||c.seq<=sequence||!['start','pause'].includes(c.kind)||
       !Number.isFinite(c.at)||c.at>shared.now()+4500||c.at<shared.now()-5000)return
    sequence=c.seq
    cue=c
    feedback()
  }
  function request(kind){
    if(!movie||!allowed()||performance.now()-lastRequest<400)return
    lastRequest=performance.now()
    if(host)return issue(kind,session.me)
    const link=links.get(room.host)
    if(!link?.embedV)return notify('Нет связи с ведущим. Попробуй ещё раз.')
    sendTo(link,{type:'request',kind,rev,at:shared.now()})
  }
  function poll(previous){
    if(movie&&!allowed())render('')
    if(host){
      if(movie&&!cue){
        const outdated=[...links.values()].some(l=>!l.embedV&&direct(l))
        const text=outdated?'Участнику со старой версией нужно обновить Duet.':instructions
        if(label.textContent!==text)label.textContent=text
      }
      return
    }
    const link=links.get(room.host)
    if(!link?.embedV||!allowed())return
    if(previous?.sharing||previous?.player?.url||performance.now()-(link.embedChecked??-Infinity)>10000){
      link.embedChecked=performance.now()
      sync(link)
    }
  }
  $('embedClose').onclick=()=>{if(open(''))$('openSource').focus()}
  $('embedReload').onclick=()=>{if(movie)mount()}
  countdown.onclick=()=>request('start')
  pause.onclick=()=>request('pause')
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&session&&!host&&room){
      if(movie)feedback()
      sync(links.get(room.host))
    }
  })
  return {open,message,sync,poll,get active(){return !!movie},
    get slow(){return !!movie&&[...links.values()].some(l=>l.embedV&&!direct(l))}}
})()
