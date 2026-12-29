// An isolated bridge. Never relay arbitrary page messages to the extension.
;(()=>{
  const origin='https://vladsimbro.github.io'
  const inRoom=()=>window===top&&location.origin===origin&&location.pathname.startsWith('/duet/')
  const uuid=value=>typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
  window.addEventListener('message',async event=>{
    if(!inRoom()||event.origin!==origin||event.source!==window||event.data?.type!=='duet:tab:request')return
    const {id,action,handle,movieId,source}=event.data
    if(!uuid(id)||!['HELLO','VERIFY','STATUS','PAUSE','PLAY'].includes(action))return
    const reply=result=>{
      if(inRoom())window.postMessage({type:'duet:tab:response',id,...result},origin)
    }
    const fail=()=>reply({ok:false,error:'unavailable'})
    try{
      if(!chrome.runtime.id)return fail()
      if(action==='HELLO')return reply({ok:true})
      if(typeof handle!=='string'||!handle.startsWith('duet-')||!uuid(handle.slice(5))||
        typeof movieId!=='string'||!/^\d{1,12}$/.test(movieId)||(['PLAY','PAUSE'].includes(action)&&!uuid(source)))return fail()
      const answer=await chrome.runtime.sendMessage({action,handle,movieId,source:action==='STATUS'?null:source})
      if(!answer)return fail()
      reply(answer)
    }catch{fail()}
  })
})()
