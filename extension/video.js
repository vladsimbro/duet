// Only the embedded HTML5 player. Never inspect media URLs or frame contents.
;(()=>{
  if(window===top||parent!==top||location.origin!=='https://theatre.standoffyc.com'||
    location.ancestorOrigins[0]!=='https://gimobrimo.lat')return

  const identities=new WeakMap()
  const fail=(error='unavailable')=>({ok:false,error})
  function seen(event){
    const video=event.target
    if(!(video instanceof HTMLVideoElement))return
    if(event.type==='playing'&&!video.paused&&!identities.has(video))identities.set(video,crypto.randomUUID())
    if(event.type==='emptied'||event.type==='loadstart')identities.delete(video)
  }
  for(const name of ['playing','emptied','loadstart'])document.addEventListener(name,seen,true)

  function visible(video){
    const rect=video.getBoundingClientRect()
    return Math.min(innerWidth,rect.right)-Math.max(0,rect.left)>=100&&
      Math.min(innerHeight,rect.bottom)-Math.max(0,rect.top)>=50&&
      video.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})!==false
  }
  function select(){
    const visibleVideos=Array.from(document.querySelectorAll('video')).filter(visible)
    const candidates=visibleVideos.filter(v=>Number.isFinite(v.duration)&&v.duration>=300&&
      !v.ended&&!v.error&&v.readyState>=2&&v.videoWidth>0&&v.currentTime>0&&identities.has(v))
    if(candidates.length>1)return fail('ambiguous')
    const video=candidates[0]
    if(!video||visibleVideos.some(other=>other!==video&&!other.paused&&!other.ended)||
      video.closest('[data-ad],[data-advertisement],.ad-showing,.ad-playing,.advertisement,.vast-ad,.video-ads'))return fail()
    return {video,source:identities.get(video)}
  }
  async function apply({action,source}){
    const target=select()
    const {video}=target
    if(!video)return target
    if(action!=='STATUS'&&target.source!==source)return fail('changed')
    if(action==='PAUSE')video.pause()
    if(action==='PLAY'&&video.paused){
      try{await video.play()}catch{return fail('blocked')}
    }
    const current=select()
    if(!current.video)return current
    if(current.source!==target.source)return fail('changed')
    if(action!=='STATUS'&&video.paused!==(action==='PAUSE'))return fail('blocked')
    return {ok:true,source:target.source,position:video.currentTime,duration:video.duration,paused:video.paused}
  }

  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(sender.id!==chrome.runtime.id||sender.tab||!['STATUS','PAUSE','PLAY'].includes(message.action))return
    apply(message).then(reply,()=>reply(fail()))
    return true
  })
  function signal(action){
    try{chrome.runtime.sendMessage({action}).catch(()=>{})}catch{}
  }
  window.addEventListener('pagehide',()=>signal('LEAVE'))
  window.addEventListener('pageshow',e=>{if(e.persisted)signal('FRAME')})
  signal('FRAME')
})()
