import {test} from 'node:test'
import assert from 'node:assert/strict'
import worker from '../server/index.js'
import {createEnv} from './db.mjs'

const film={url:'https://media.example.org/clock.webm',duration:1200}
const command=(p,action,extra={})=>({
  action,commandId:crypto.randomUUID(),generation:p.generation,revision:p.revision,position:p.position,...extra
})

async function setup(t){
  const env=createEnv(),tasks=[]
  t.after(async()=>{await Promise.all(tasks);env.close()})
  const ctx={waitUntil(task){tasks.push(task)}}
  async function send(user,op,fields={}){
    const body=JSON.stringify({...user,...fields,op})
    const response=await worker.fetch(new Request('https://duet.example/api',{method:'POST',body}),env,ctx)
    assert.equal(response.status,200)
    return response.json()
  }
  const host=await send({},'create',{nick:'Host',limit:10})
  const join=nick=>send({id:host.id},'join',{nick})
  const guest=await join('Guest')
  const poll=(who,playback)=>send(who,'poll',{ack:0,after:0,playback})
  const snapshot=async who=>(await send(who,'snapshot')).player
  const idle=await snapshot(host)
  async function apply(who,p,action,extra){
    const c=command(p,action,extra)
    const result=await send(who,'player',c)
    assert.ok(!result.error,result.error)
    assert.ok(!result.conflict)
    assert.equal(result.player.commandId,c.commandId)
    assert.equal(result.player.revision,p.revision+1)
    assert.equal(result.player.author,who.me)
    assert.ok(Number.isFinite(result.now))
    return result.player
  }
  const load=()=>apply(host,idle,'LOAD',film)
  return {host,guest,join,poll,send,snapshot,apply,idle,load,db:env.DB}
}

test('Old room rows get an idle player. Snapshot and poll need a member. No movie in directory.',async t=>{
  const {host,guest,poll,send,idle,load,db}=await setup(t)
  assert.deepEqual(idle,{generation:0,revision:0,url:'',duration:0,position:0,at:0,rate:1,state:'idle',author:'',commandId:''})
  const player=await load()
  const version=()=>db.prepare('SELECT version FROM rooms WHERE id=?').bind(host.id).first().version
  const before=version()
  assert.deepEqual((await poll(guest)).player,player)
  const state=await send(guest,'snapshot')
  assert.deepEqual(state.player,player)
  assert.ok(state.now>=player.at)
  assert.equal(version(),before)
  for(const op of ['poll','snapshot','player']){
    const result=await send({id:host.id,token:'invalid'},op,command(player,'PLAY'))
    assert.ok(result.ended)
    assert.equal(result.player,undefined)
  }
  assert.equal((await send({id:host.id},'info')).player,undefined)
  assert.equal((await send({},'list')).rooms[0].player,undefined)
})

test('Guest pauses at 12:34, late join sees the same frame and host resumes from it',async t=>{
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const {host,guest,join,poll,snapshot,apply,load}=await setup(t)
  const loaded=await load()
  assert.equal(loaded.state,'paused')
  const start=await apply(host,loaded,'SEEK',{position:740})
  const playing=await apply(host,start,'PLAY',{lead:120})
  assert.equal(playing.at,now+120)
  now=playing.at+14000+175 // 14 s playback plus 175 ms to reach the coordinator.
  const paused=await apply(guest,playing,'PAUSE',{position:754})
  assert.equal(paused.position,754)
  assert.equal(paused.state,'paused')
  assert.deepEqual((await poll(host)).player,paused)
  const third=await join('Late')
  assert.deepEqual(await snapshot(third),paused)
  now+=20000
  const resumed=await apply(host,paused,'PLAY',{position:0})
  assert.equal(resumed.position,754)
  assert.equal(resumed.state,'playing')
  assert.deepEqual(await snapshot(guest),resumed)
  const again=await apply(host,resumed,'PAUSE')
  assert.equal((await apply(third,again,'PLAY')).state,'playing')
})

test('Ten members can control one shared revision through rapid play and pause cycles',async t=>{
  const {host,guest,join,load,snapshot,apply,send,db}=await setup(t)
  const users=[host,guest]
  while(users.length<10)users.push(await join('Guest '+users.length))
  const movie=await load()
  let p=movie,firstPlay
  for(let i=0;i<20;i++){
    p=await apply(users[i%10],p,'PLAY')
    firstPlay??=command(movie,'PLAY',{commandId:p.commandId})
    p=await apply(users[(i+1)%10],p,'PAUSE')
  }
  const states=await Promise.all(users.map(snapshot))
  for(const state of states)assert.deepEqual(state,p)
  const row=db.prepare('SELECT data FROM rooms WHERE id=?').bind(host.id).first()
  assert.equal(JSON.parse(row.data).receipts.length,32)
  const evicted=await send(host,'player',firstPlay)
  assert.equal(evicted.conflict,true)
  assert.deepEqual(evicted.player,p)
})

test('One winning revision on simultaneous pauses, immediate resume, delayed command and lost acknowledgement',async t=>{
  const {host,guest,join,load,send,apply,snapshot}=await setup(t)
  const third=await join('Other')
  const p=await apply(host,await load(),'PLAY')
  const attempts=[guest,third].map(user=>({user,payload:command(p,'PAUSE')}))
  const results=await Promise.all(attempts.map(({user,payload})=>send(user,'player',payload)))
  assert.equal(results.filter(r=>r.conflict).length,1)
  const paused=results[0].player
  assert.deepEqual(results[1].player,paused)
  assert.equal(paused.state,'paused')
  assert.equal(paused.revision,p.revision+1)
  const winner=attempts.find(a=>a.user.me===paused.author)
  const repeat=await send(winner.user,'player',winner.payload)
  assert.equal(repeat.duplicate,true)
  assert.deepEqual(repeat.receipt,paused)
  const doubleClick=await send(guest,'player',command(paused,'PAUSE'))
  assert.deepEqual(doubleClick.player,paused)
  const resumed=await apply(third,paused,'PLAY')
  const delayedPause=await send(winner.user,'player',winner.payload)
  assert.equal(delayedPause.duplicate,true)
  assert.deepEqual(delayedPause.receipt,paused)
  assert.deepEqual(delayedPause.player,resumed)
  const stopped=await apply(guest,resumed,'PAUSE')
  const stale=await send(third,'player',command(paused,'PLAY'))
  assert.equal(stale.conflict,true)
  assert.deepEqual(stale.player,stopped)
  assert.deepEqual(await snapshot(host),stopped)
})

test('Duplicate PLAY requests commit once, even if a concurrent chat update wins the first write',async t=>{
  const {host,guest,send,load,poll}=await setup(t)
  const movie=await load()
  const payload=command(movie,'PLAY')
  const [chat,a,b]=await Promise.all([
    send(host,'chat',{text:'Hello'}),
    send(guest,'player',payload),
    send(guest,'player',payload)
  ])
  assert.equal(chat.ok,true)
  assert.deepEqual(a.player,b.player)
  assert.equal([a,b].filter(r=>r.duplicate).length,1)
  const state=await poll(host)
  assert.equal(state.chat[0].text,'Hello')
  assert.equal(state.player.revision,movie.revision+1)
  assert.equal(state.player.author,guest.me)
})

test('Guest cannot seek, end, replace or clear the film, or use pause to seek',async t=>{
  const {host,guest,load,send,apply,snapshot}=await setup(t)
  const p=await apply(host,await load(),'SEEK',{position:754})
  for(const action of ['LOAD','SEEK','END','CLEAR']){
    const result=await send(guest,'player',command(p,action,film))
    assert.match(result.error,/ведущего/)
  }
  const playing=await apply(guest,p,'PLAY',{position:800,lead:60000})
  assert.equal(playing.position,754)
  assert.ok(playing.at<=Date.now()+1500)
  const stopped=await apply(guest,playing,'PAUSE',{position:0})
  assert.equal(stopped.position,754)
  assert.deepEqual(await snapshot(host),stopped)
})

test('Tab sharing and shared playback exclude one another. Delayed commands cannot affect a new film.',async t=>{
  const {host,guest,load,apply,send,snapshot}=await setup(t)
  const p=await load()
  assert.ok((await send(host,'sharing',{on:true})).error)
  const next=await apply(host,p,'LOAD',{...film,url:'https://media.example.org/new'})
  assert.equal(next.generation,p.generation+1)
  const delayed=await send(guest,'player',command(p,'PLAY',{revision:next.revision}))
  assert.equal(delayed.conflict,true)
  assert.deepEqual(delayed.player,next)
  const cleared=await apply(host,next,'CLEAR')
  assert.equal(cleared.generation,next.generation+1)
  assert.equal(cleared.url,'')
  assert.equal(cleared.state,'idle')
  assert.ok((await send(host,'sharing',{on:true})).ok)
  assert.ok((await send(host,'player',command(cleared,'LOAD',film))).error)
  assert.deepEqual(await snapshot(guest),cleared)
  assert.ok((await send(host,'sharing',{on:false})).ok)
  assert.equal((await apply(host,cleared,'LOAD',film)).state,'paused')
})

test('Reject unsafe or malformed sources, IDs and positions before changing the room',async t=>{
  const {host,guest,send,idle,load,apply,snapshot}=await setup(t)
  for(const url of [
    'file:///clock.mp4','http://media.example.org/a','https://user:pass@media.example.org/a',
    film.url+'?token=private',film.url+'#private','https://localhost/a','https://machine.local/a',
    'https://test.localhost./a','https://127.0.0.1/a','https://[::1]/a','https://0x7f000001/a',
    'https://internal.example.org\\@localhost/a',film.url+'a'.repeat(2048),null
  ]){
    assert.ok((await send(host,'player',command(idle,'LOAD',{...film,url}))).error)
  }
  for(const extra of [{duration:null},{duration:0},{duration:-1},{commandId:'not-a-uuid'}]){
    assert.ok((await send(host,'player',command(idle,'LOAD',{...film,...extra}))).error)
  }
  const playing=await apply(guest,await load(),'PLAY')
  for(const position of [null,-1,film.duration+1,'754']){
    assert.ok((await send(guest,'player',command(playing,'PAUSE',{position}))).error)
    assert.ok((await send(host,'player',command(playing,'SEEK',{position}))).error)
  }
  assert.deepEqual(await snapshot(host),playing)
})

test('Current playback reports are scoped to their author and revision. Unchanged reports avoid writes.',async t=>{
  const {host,guest,load,poll,apply,db}=await setup(t)
  const p=await load()
  const report={generation:p.generation,revision:p.revision,position:0,status:'blocked'}
  await poll(guest,{...report,id:host.me,token:'not shared'})
  const [owner,viewer]=(await poll(host)).members
  assert.equal(owner.playback,null)
  assert.deepEqual(viewer.playback,{...report,at:viewer.playback.at})
  const version=()=>db.prepare('SELECT version FROM rooms WHERE id=?').bind(host.id).first().version
  const before=version()
  await poll(guest,report)
  await poll(guest,{...report,status:'invalid'})
  assert.equal(version(),before)
  await poll(guest,{...report,status:'ready'})
  assert.equal((await poll(host)).members[1].playback.status,'ready')
  await apply(host,p,'PLAY')
  assert.equal((await poll(guest,report)).members[1].playback,null)
})

test('Host seek keeps the playback mode, and a guest can replay the completed movie',async t=>{
  const {host,guest,load,apply}=await setup(t)
  const playing=await apply(guest,await load(),'PLAY')
  const jump=await apply(host,playing,'SEEK',{position:film.duration})
  assert.equal(jump.state,'playing')
  const end=await apply(host,jump,'END')
  assert.equal(end.state,'ended')
  assert.equal(end.position,film.duration)
  const replay=await apply(guest,end,'PLAY')
  assert.equal(replay.position,0)
})
