{
const ctx=document.querySelector('canvas').getContext('2d')
let seed=71
function random(){
  seed=seed*16807%2147483647
  return seed/2147483647
}
function rect(x,y,w,h,color){
  ctx.fillStyle=color
  ctx.fillRect(Math.floor(x),Math.floor(y),Math.ceil(w),Math.ceil(h))
}
const sky=ctx.createLinearGradient(0,0,0,315)
;['#130e33','#302263','#7042aa','#e166a4','#ffaf80'].forEach((c,i)=>sky.addColorStop(i/4,c))
rect(0,0,640,360,sky)
for(let i=0;i<420;i++){
  const x=random()*640,y=random()*215
  rect(x,y,1,1,'#ffe9eeaa')
  if(i%18===0){
    rect(x-1,y,3,1,'#fff6ea')
    rect(x,y-2,1,5,'#fff6ea')
  }
}
for(let i=0;i<60;i++)rect(340+i,94-i*.48,2,1,'rgba(255,215,230,'+(1-i/60)+')')
const glow=ctx.createRadialGradient(481,125,32,481,125,115)
glow.addColorStop(0,'#ffb08877')
glow.addColorStop(1,'#ff8b8800')
rect(360,0,240,240,glow)
for(let y=-38;y<=38;y++){
  const w=Math.round(Math.sqrt(38**2-y*y))
  rect(481-w,125+y,w*2,1,'#ffebc5')
}
for(let i=0;i<38;i++){
  const x=random()*640,y=138+random()*112
  for(let j=0;j<7;j++)rect(x+random()*52,y+random()*10,random()*57,1+random()*3,'#ffabb52e')
}
for(let layer=0;layer<3;layer++){
  let x=0
  while(x<640){
    const w=10+Math.floor(random()*26),y=246+layer*31-Math.floor(random()*63)
    const color=['#653c86','#392761','#211940'][layer]
    rect(x,y,w,360-y,color)
    rect(x+2,y-5,w/2,6,color)
    if(random()<.4)rect(x+5,y-23,1,24,color)
    for(let i=x+3;i<x+w-3;i+=5)for(let j=y+4;j<330;j+=7)
      if(random()>.57)rect(i,j,2,3,random()>.55?'#ffb587':'#c37ab4')
    x+=w+1
  }
}
const ink='#100e24'
rect(0,320,640,40,ink)
rect(350,302,290,58,ink)
rect(345,299,295,4,'#29193c')
rect(345,298,295,1,'#ffa492')
function cat(x,y,size,color){
  const rows=['#        #','##      ##','##########','##########','##########',' ######## ','  ######  ','  ######  ',' ######## ',' ######## ','##########','##########','##########',' ######## ']
  rows.forEach((row,j)=>[...row].forEach((pixel,i)=>{
    if(pixel==='#')rect(x+i*size,y+j*size,size,size,color)
  }))
}
cat(446,244,4,ink)
cat(487,258,3,'#22132f')
for(let i=0;i<42;i++)rect(450-i,290+Math.sin(i/8)*4,4,5,ink)
for(let i=0;i<36;i++)rect(511+i,293-Math.sin(i/8)*4,3,4,'#22132f')
for(let i=0;i<640;i++){
  const y=95+.37*i-.00052*i*i
  rect(i,y,1,1,'#241738')
  if(i%35===0){
    rect(i,y,1,6,ink)
    rect(i-1,y+5,3,4,'#ffcc94')
  }
}
}
