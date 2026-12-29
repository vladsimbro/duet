// The value is visible only to a capturer on the Duet origin. Do not put
// the movie ID or the full URL in the capture handle.
;(()=>{
  if(top!==window||location.origin!=='https://gimobrimo.lat'||!navigator.mediaDevices?.setCaptureHandleConfig)return
  const movie=()=>{
    if(!/^\/watch\/?$/.test(location.pathname))return
    const ids=new URLSearchParams(location.search).getAll('id')
    if(ids.length===1&&/^\d{1,12}$/.test(ids[0]))return ids[0]
  }
  let handle
  function register(){
    if(!movie())return
    handle='duet-'+crypto.randomUUID()
    try{
      navigator.mediaDevices.setCaptureHandleConfig({
        exposeOrigin:true,handle,permittedOrigins:['https://vladsimbro.github.io']
      })
      chrome.runtime.sendMessage({action:'CAPTURE',handle}).catch(()=>{})
    }catch{handle=null}
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(sender.id!==chrome.runtime.id||sender.tab||message.action!=='VERIFY')return
    if(!handle||message.handle!==handle)return reply({ok:false,error:'unavailable'})
    if(movie()!==message.movieId)return reply({ok:false,error:'different'})
    const frames=document.querySelectorAll('iframe[src^="https://theatre.standoffyc.com/"],iframe[src^="//theatre.standoffyc.com/"]')
    if(frames.length>1)return reply({ok:false,error:'ambiguous'})
    const frame=frames[0],rect=frame?.getBoundingClientRect()
    if(!frame||rect.width<100||rect.height<50||rect.right<=0||rect.bottom<=0||
      rect.left>=innerWidth||rect.top>=innerHeight||
      frame.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false){
      return reply({ok:false,error:'unavailable'})
    }
    reply({ok:true})
  })
  window.addEventListener('pagehide',()=>{
    handle=null
    try{chrome.runtime.sendMessage({action:'LEAVE'}).catch(()=>{})}catch{}
  })
  window.addEventListener('pageshow',e=>{if(e.persisted)register()})
  register()
})()
