// Bind a random capture handle to the exact top document and player document.
// Session storage survives MV3 worker suspension. No URLs or playback history.
const session=chrome.storage.session
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const failure=(error='unavailable')=>({ok:false,error})

function send(target,message){
  const {tabId,frameId,documentId}=target
  return chrome.tabs.sendMessage(tabId,message,{frameId,documentId})
}

async function route(request){
  const {action,handle,movieId,source}=request
  if(!['VERIFY','STATUS','PLAY','PAUSE'].includes(action)||
    typeof handle!=='string'||!handle.startsWith('duet-')||!uuid.test(handle.slice(5))||
    typeof movieId!=='string'||!/^\d{1,12}$/.test(movieId)||
    (['PLAY','PAUSE'].includes(action)&&(typeof source!=='string'||!uuid.test(source))))return failure()
  const records=Object.values(await session.get(null))
  const tabs=records.filter(entry=>entry.frameId===0&&entry.handle===handle)
  if(tabs.length!==1)return failure()
  const tab=tabs[0]
  const verified=await send(tab,{action:'VERIFY',handle,movieId})
  if(!verified?.ok)return verified??failure()
  if(action==='VERIFY')return {ok:true}
  const frames=records.filter(entry=>entry.tabId===tab.tabId&&entry.frameId>0)
  if(frames.length!==1)return failure(frames.length?'ambiguous':'unavailable')
  return await send(frames[0],{action,source})??failure()
}

async function receive(request,sender){
  const tabId=sender.tab?.id
  const {origin,frameId,documentId}=sender
  if(sender.id!==chrome.runtime.id||!Number.isInteger(tabId)||tabId<0||!documentId||
    !Number.isInteger(frameId)||frameId<0)return failure()
  if(frameId===0&&origin==='https://vladsimbro.github.io'&&sender.url?.startsWith(origin+'/duet/')){
    return route(request)
  }
  const main=frameId===0&&origin==='https://gimobrimo.lat'&&sender.url?.startsWith(origin+'/watch')
  const player=frameId>0&&origin==='https://theatre.standoffyc.com'
  if(!main&&!player)return failure()
  const key=tabId+':'+documentId
  if(request.action==='LEAVE'){
    await session.remove(key)
    return {ok:true}
  }
  const target={tabId,frameId,documentId}
  if(main&&request.action==='CAPTURE'&&typeof request.handle==='string'&&
    request.handle.startsWith('duet-')&&uuid.test(request.handle.slice(5))){
    target.handle=request.handle
  }else if(!player||request.action!=='FRAME')return failure()
  await session.set({[key]:target})
  return {ok:true}
}

chrome.runtime.onMessage.addListener((request,sender,reply)=>{
  receive(request,sender).then(reply,()=>reply(failure()))
  return true
})
chrome.tabs.onRemoved.addListener(async tabId=>{
  const keys=Object.keys(await session.get(null)).filter(key=>key.startsWith(tabId+':'))
  if(keys.length)await session.remove(keys)
})
