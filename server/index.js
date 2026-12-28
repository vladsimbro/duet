const uuid=()=>crypto.randomUUID()
const clean=(s,n)=>typeof s==='string'?s.trim().slice(0,n):''
const ttl=90000
const headers={'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}
const reply=value=>Response.json(value,{headers})
async function hash(password,salt){
  const enc=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits'])
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:100000},key,256)
  return btoa(String.fromCharCode(...new Uint8Array(bits)))
}
function summary(r){
  return {id:r.id,title:r.title,limit:r.limit,locked:!!r.secret,count:r.members.length}
}
function active(r,now){
  r.members=r.members.filter(m=>m.seen+ttl>now)
  r.signals=r.signals.filter(s=>s.time+45000>now&&r.members.some(m=>m.id===s.from))
  return r
}
async function request(db,b){
  const now=Date.now()
  const {op,id,token}=b
  const error=message=>reply({error:message})
  if(op==='list'){
    const rows=await db.prepare("SELECT data FROM rooms WHERE expires>? AND (json_extract(data,'$.secret')='' OR json_extract(data,'$.listed')=1) ORDER BY expires DESC LIMIT 100").bind(now).all()
    return reply({rooms:rows.results.map(row=>summary(active(JSON.parse(row.data),now)))})
  }
  const member={id:uuid(),token:uuid(),nick:clean(b.nick,24),seen:now,mic:false}
  if((op==='create'||op==='join')&&!member.nick)return error('Введи ник')
  const password=typeof b.password==='string'?b.password:''
  if(password.length>100)return error('Пароль слишком длинный')
  if(op==='create'||op==='settings'){
    if(!Number.isInteger(b.limit)||b.limit<1||b.limit>10)return error('Выбери от 1 до 10 мест')
    if(b.locked&&!password&&op==='create')return error('Введи пароль')
  }
  if(op==='create'){
    const roomId=uuid()
    const room={id:roomId,title:clean(b.title,40)||'Комната '+member.nick,host:member.id,
      limit:b.limit,secret:b.locked?await hash(password,roomId):'',members:[member],
      listed:b.listed===true,chat:[],signals:[],seq:0,volume:1,sharing:false,sound:false}
    await db.batch([db.prepare('DELETE FROM rooms WHERE expires<=?').bind(now),
      db.prepare('INSERT INTO rooms VALUES(?,?,0,?)').bind(roomId,now+ttl,JSON.stringify(room))])
    return reply({id:roomId,token:member.token,me:member.id})
  }
  if(typeof id!=='string'||id.length>50)return error('Неверная ссылка')
  let digest
  for(let attempt=0;attempt<12;attempt++){
    const row=await db.prepare('SELECT * FROM rooms WHERE id=? AND expires>?').bind(id,now).first()
    if(!row)return reply({ended:true,error:'Комната закрыта. Попроси новую ссылку.'})
    const r=active(JSON.parse(row.data),now)
    if(op==='info')return reply(summary(r))
    const me=r.members.find(m=>m.token===token)
    let result={ok:true}
    if(op==='join'){
      if(r.secret){
        if(!password)return error('Нужен пароль')
        digest??=await hash(password,id)
        if(r.secret!==digest)return error('Неверный пароль')
      }
      if(r.members.length>=r.limit)return error('Все места заняты')
      r.members.push(member)
      result={id,token:member.token,me:member.id}
    }else{
      if(!me)return reply({ended:true,error:'Сеанс завершён'})
      const owner=me.id===r.host
      if(op==='poll'){
        result={...summary(r),host:r.host,members:r.members.map(({id,nick,mic})=>({id,nick,mic})),
          chat:r.chat.filter(c=>c.seq>b.after),signals:r.signals.filter(s=>s.to===me.id&&s.seq>b.ack),
          sharing:r.sharing,sound:r.sound,volume:r.volume}
        if(now-me.seen<15000&&!r.signals.some(s=>s.to===me.id&&s.seq<=b.ack))return reply(result)
        r.signals=r.signals.filter(s=>s.to!==me.id||s.seq>b.ack)
      }else if(op==='leave'){
        if(owner){
          await db.prepare('DELETE FROM rooms WHERE id=?').bind(id).run()
          return reply(result)
        }
        r.members=r.members.filter(m=>m.id!==me.id)
      }else if(op==='signal'){
        if(!r.members.some(m=>m.id===b.to)||!b.data)return error('Участник вышел')
        r.signals.push({to:b.to,from:me.id,seq:++r.seq,time:now,data:b.data})
      }else if(op==='mic')me.mic=!!b.on
      else if(op==='chat'||op==='idea'){
        const text=clean(b.text,1000)
        if(!text)return error('Пустое сообщение')
        r.chat.push({type:op,text,nick:me.nick,time:now,seq:++r.seq})
        r.chat=r.chat.slice(-100)
      }else if(!owner)return error('Только для ведущего')
      else if(op==='settings'){
        if(b.limit<r.members.length)return error('В комнате уже '+r.members.length+' чел.')
        if(b.locked&&!password&&!r.secret)return error('Введи пароль')
        r.title=clean(b.title,40)||r.title
        if(b.listed===true)r.listed=true
        r.limit=b.limit
        if(!b.locked)r.secret=''
        else if(password)r.secret=digest??=await hash(password,id)
      }else if(op==='volume'&&Number.isFinite(b.value))r.volume=Math.max(0,Math.min(1,b.value))
      else if(op==='sharing'){r.sharing=!!b.on;r.sound=!!b.sound}
      else return error('Неизвестная команда')
      me.seen=now
    }
    const data=JSON.stringify(r)
    if(data.length>1350000)return error('Слишком много запросов. Повтори позже.')
    const update=await db.prepare('UPDATE rooms SET data=?,expires=?,version=version+1 WHERE id=? AND version=?')
      .bind(data,r.members[0].seen+ttl,id,row.version).run()
    if(update.meta.changes)return reply(result)
  }
  return error('Комната занята, повтори попытку')
}
// Eight slots per sender bound the playback buffer, even if a phone sleeps.
const slots=8
function mediaPath(id,sender,seq){
  return 'live/'+id+'/'+sender+'/'+(seq%slots)
}
async function media(req,env){
  const data=await req.arrayBuffer()
  if(data.byteLength>480000)return reply({error:'Фрагмент слишком большой'})
  const offset=new Uint8Array(data).indexOf(10)
  if(offset<1||offset>512)return reply({error:'Неверный запрос'})
  const {id,token,from,seq}=JSON.parse(new TextDecoder().decode(data.slice(0,offset)))
  if(!Number.isSafeInteger(seq)||seq<0)return reply({error:'Номер фрагмента'})
  const row=await env.DB.prepare('SELECT data FROM rooms WHERE id=? AND expires>?').bind(id,Date.now()).first()
  if(!row)return reply({error:'Комната закрыта'})
  const room=active(JSON.parse(row.data),Date.now())
  const me=room.members.find(m=>m.token===token)
  if(!me)return reply({error:'Нет доступа'})
  if(!from){
    await env.BUCKET.put(mediaPath(id,me.id,seq),data.slice(offset+1),{customMetadata:{seq:String(seq)}})
    return reply({ok:true})
  }
  if(!room.members.some(m=>m.id===from))return reply({error:'Участник вышел'})
  const obj=await env.BUCKET.get(mediaPath(id,from,seq))
  if(!obj||Date.now()-obj.uploaded.getTime()>12000)return new Response(null,{status:204,headers})
  return new Response(obj.body,{headers:{...headers,'Content-Type':'application/octet-stream',
    'Access-Control-Expose-Headers':'X-Sequence','X-Sequence':obj.customMetadata.seq}})
}
export default {
  async fetch(req,env,ctx){
    if(req.method!=='POST')return reply({service:'Duet Rooms'})
    try{
      if(new URL(req.url).pathname==='/live')return await media(req,env)
      const body=await req.text()
      if(body.length>64000)return reply({error:'Слишком большой запрос'})
      const b=JSON.parse(body)
      if(b.op==='create'){
        ctx.waitUntil((async()=>{
          const listed=await env.BUCKET.list({prefix:'live/',limit:500})
          const stale=listed.objects.filter(o=>Date.now()-o.uploaded.getTime()>120000)
          if(stale.length)await env.BUCKET.delete(stale.map(o=>o.key))
        })())
      }
      if(b.op==='leave'){
        const row=await env.DB.prepare('SELECT data FROM rooms WHERE id=?').bind(b.id).first()
        if(row){
          const r=JSON.parse(row.data)
          const me=r.members.find(m=>m.token===b.token)
          if(me){
            const members=me.id===r.host?r.members:[me]
            ctx.waitUntil(env.BUCKET.delete(members.flatMap(m=>Array.from({length:slots},(_,n)=>mediaPath(r.id,m.id,n)))))
          }
        }
      }
      return await request(env.DB,b)
    }catch(e){
      console.error(e.message)
      return reply({error:'Ошибка сервера комнаты'})
    }
  }
}