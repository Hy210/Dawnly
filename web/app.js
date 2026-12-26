const $=id=>document.getElementById(id)
const icon=n=>'<svg aria-hidden="true"><use href="#ico-'+n+'"/></svg>'
document.querySelectorAll('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
const key=location.hash.slice(1)||sessionStorage.dawnly
if(key){sessionStorage.dawnly=key;history.replaceState(null,'','/')}
let timer,source,yt,loading=false,repeat=false,playing=false,media,drag
let duration=60,a=0,b=30,peaks=[],ytId
function say(msg,stay=false){
 clearTimeout(timer);$('toast').textContent=msg;$('toast').hidden=!msg
 if(!stay)timer=setTimeout(()=>$('toast').hidden=true,4200)
}
async function api(path,data){
 let raw=data instanceof File
 let res=await fetch('/api/'+path,{method:data?'POST':'GET',headers:{'X-Key':key||'',...(raw?{}:{'Content-Type':'application/json'})},body:raw?data:JSON.stringify(data)})
 if(!res.ok)throw Error(res.status===403?'PC 트레이 또는 접속 QR로 다시 열어 주세요.':res.status===413?'512MB 이하의 파일을 선택하세요.':res.status>=500?'처리 실패. 파일이 사용 중인지 확인하세요.':(await res.text()).slice(0,150))
 return res.headers.get('content-type').includes('json')?res.json():res.blob()
}
async function task(msg,fn){
 if(loading)return
 loading=true;say(msg,true)
 try{await fn();say('')}catch(e){say(e.message)}finally{loading=false}
}
function clock(v){
 let t=Math.round(v*10)
 return String(Math.floor(t/600)).padStart(2,'0')+':'+String(Math.floor(t/10)%60).padStart(2,'0')+'.'+t%10
}
const round=v=>Math.round(v*10)/10
const clamp=(x,min,max)=>round(Math.max(min,Math.min(max,x)))
function change(i,v){
 if(!Number.isFinite(v))return draw()
 stop()
 if(i===0)a=clamp(v,0,b-.1)
 if(i===1)b=clamp(v,a+.1,duration)
 if(i===2){
  if(v>round(duration-a))say('남은 구간은 최대 '+clock(duration-a)+'입니다.')
  b=clamp(a+v,a+.1,duration)
 }
 if(yt?.seekTo&&!source)yt.seekTo(i===0?a:Math.max(a,b-1),true)
 draw()
}
const values=()=>[a,b,round(b-a)]
;['시작','종료','길이'].forEach((label,i)=>{
 let el=document.createElement('div')
 el.className='time'
 el.innerHTML=label+'<div class="clock"><button aria-label="'+label+' 감소">−</button><input aria-label="'+label+'" inputmode="decimal"><button aria-label="'+label+' 증가">+</button></div>'
 let input=el.querySelector('input')
 input.onfocus=()=>input.select()
 input.onkeydown=e=>{if(e.key==='Enter')input.blur()}
 input.onchange=()=>{
  let s=input.value.trim()
  if(!/^(?:\d+:)?\d+(?:\.\d+)?$/.test(s)){say('초 또는 분:초 형식으로 입력하세요.');return draw()}
  change(i,s.split(':').reduce((t,n)=>t*60+Number(n),0))
 }
 el.querySelectorAll('button').forEach((btn,j)=>btn.onclick=()=>change(i,round(values()[i]+(j?.1:-.1))))
 $('times').append(el)
})
for(let n of [10,15,30,60]){
 let btn=document.createElement('button')
 btn.textContent=n+'초';btn.onclick=()=>change(2,n);$('presets').append(btn)
}
function draw(){
 document.querySelectorAll('.clock input').forEach((el,i)=>el.value=clock(values()[i]))
 for(let btn of $('presets').children)btn.classList.toggle('on',parseInt(btn.textContent)===round(b-a))
 $('scale').innerHTML=Array.from({length:5},(_,i)=>'<div>'+clock(duration*i/4).split('.')[0]+'</div>').join('')
 $('selection').style.left=a/duration*100+'%'
 $('selection').style.width=(b-a)/duration*100+'%'
 let c=$('wave'),w=c.clientWidth,h=c.clientHeight,g=c.getContext('2d')
 c.width=w*2;c.height=h*2;g.scale(2,2)
 const max=Math.max(1,...peaks)
 let gradient=g.createLinearGradient(0,0,w,0)
 ;['#9984ff','#d791ff','#ff96cd','#80ceff'].forEach((color,i)=>gradient.addColorStop(i/3,color))
 for(let x=1;x<w;x+=4){
  let f=x/w,t=f*duration
  let y=peaks.length?Math.sqrt(peaks[Math.floor(f*peaks.length)]/max):(.35+.28*Math.sin(x*.045)+.21*Math.sin(x*.116)+.1*Math.sin(x*.24))*(.55+.42*Math.sin(x*9.3))
  let height=Math.max(3,h*.87*Math.abs(y))
  g.fillStyle=t>=a&&t<=b?gradient:'#494461';g.beginPath();g.roundRect(x,(h-height)/2,2.6,height,2);g.fill()
 }
}
new ResizeObserver(draw).observe($('track'))
function pos(e){let r=$('track').getBoundingClientRect();return (e.clientX-r.left)/r.width*duration}
$('track').onpointerdown=e=>{
 if(loading)return
 stop();let t=pos(e)
 let mode=e.target.id==='left'?0:e.target.id==='right'?1:t>a&&t<b?2:t<a?0:1
 drag={mode,t,a,b};$('track').setPointerCapture(e.pointerId);move(e)
}
function move(e){
 if(!drag)return
 let t=pos(e)
 if(drag.mode===2){
  let len=drag.b-drag.a
  a=clamp(drag.a+t-drag.t,0,duration-len);b=round(a+len)
 }else if(!drag.mode)a=clamp(t,0,b-.1)
 else b=clamp(t,a+.1,duration)
 draw()
}
$('track').onpointermove=move
$('track').onlostpointercapture=()=>{drag=null;if(!source)yt?.seekTo?.(a,true)}
$('browse').onclick=()=>$('file').click()
$('file').onchange=()=>{
 let file=$('file').files[0];$('file').value=''
 if(!file)return
 stop()
 task('오디오 파형을 분석하고 있습니다…',async()=>{
  if(file.size>=512*1024**2)throw Error('512MB 미만의 원본을 선택하세요.')
  let info=await api('source',file)
  source=info.id;peaks=info.peaks;duration=Math.floor(info.duration*10)/10
  if(!ytId){a=0;b=Math.min(duration,30)}
  else {a=Math.min(a,round(duration-.1));b=Math.min(duration,b)}
  $('name').value=file.name.replace(/\.[^.]+$/,'')
  $('sourceLabel').textContent='원본 연결됨 · '+clock(duration)
  $('hint').hidden=true;yt?.pauseVideo?.();draw()
 })
}
function videoId(s){
 let u=new URL(s),host=u.hostname.replace(/^(www\.|m\.|music\.)/,'')
 let id=host==='youtu.be'?u.pathname.slice(1):host==='youtube.com'?(u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]):''
 if(!/^[\w-]{11}$/.test(id||''))throw Error()
 return id
}
$('load').onsubmit=e=>{
 e.preventDefault()
 if(loading)return
 let id
 try{id=videoId($('url').value.trim())}catch{return say('올바른 YouTube 영상 링크를 입력하세요.')}
 stop();yt?.destroy?.();yt=null;document.getElementById('marks').hidden=false;ytId=id;source=null;peaks=[];a=0;b=30;duration=60;draw()
 $('sourceLabel').textContent='YouTube · 원본 파일 필요'
 $('video').hidden=$('hint').hidden=false;$('video').innerHTML='<div id="player"></div>'
 function init(){
  yt=new YT.Player('player',{videoId:id,playerVars:{playsinline:1,origin:location.origin},events:{
   onReady(){if(!source&&yt.getDuration()>.1){duration=Math.floor(yt.getDuration()*10)/10;b=Math.min(duration,30);draw()}},
   onStateChange(e){if(!source&&e.data===1&&yt.getDuration()>.1&&duration!==Math.floor(yt.getDuration()*10)/10){duration=Math.floor(yt.getDuration()*10)/10;b=Math.min(b,duration);draw()}},
   onError(){say('이 영상은 삽입 재생할 수 없습니다. 원본 파일을 선택하세요.')}
  }})
 }
 if(window.YT?.Player)init()
 else{
  window.onYouTubeIframeAPIReady=init
  let s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';s.onerror=()=>say('YouTube 연결을 확인하세요.');document.head.append(s)
 }
}
function stop(){
 if(playing&&!media)yt?.pauseVideo?.()
 if(media){media.pause();URL.revokeObjectURL(media.src);media=null}
 playing=false;$('cursor').style.display='none';$('play').innerHTML=icon('play')
}
function frame(){
 if(!playing)return
 let t=media?a+media.currentTime:yt.getCurrentTime()
 if(!media&&t>=b){
  if(repeat){yt.seekTo(a,true);yt.playVideo()}else return stop()
 }
 $('cursor').style.cssText='display:block;left:'+100*t/duration+'%'
 requestAnimationFrame(frame)
}
function render(save){
 if(!source)throw Error('편집할 원본 영상 또는 음원 파일을 선택하세요.')
 if(![...document.querySelectorAll('.options input')].every(el=>el.value!==''&&el.checkValidity()))throw Error('페이드 0~30초, 볼륨 0~200% 범위를 확인하세요.')
 return api('render',{id:source,a,b,fi:+$('fi').value,fo:+$('fo').value,volume:$('volume').value/100,normalize:$('normalize').checked,name:$('name').value,save})
}
$('play').onclick=()=>{
 if(playing)return stop()
 task('미리 듣기를 준비하고 있습니다…',async()=>{
  if(!source&&yt?.seekTo){yt.seekTo(a,true);yt.playVideo()}
  else{
   yt?.pauseVideo?.()
   let blob=await render(false)
   media=new Audio(URL.createObjectURL(blob));media.loop=repeat;media.onended=stop
   await media.play()
  }
  playing=true;$('play').innerHTML=icon('pause');requestAnimationFrame(frame)
 })
}
$('loop').onclick=()=>{
 repeat=!repeat;if(media)media.loop=repeat
 $('loop').classList.toggle('on',repeat);$('loop').setAttribute('aria-pressed',repeat)
}
function settings(){
 stop();$('summary').textContent='페이드 인 '+$('fi').value+'초  ·  페이드 아웃 '+$('fo').value+'초  ·  볼륨 '+$('volume').value+'%'
}
document.querySelector('.options').oninput=settings;settings()
function modal(title,body){
 $('title').textContent=title;$('content').innerHTML=body
 if(!$('modal').open)$('modal').showModal()
}
$('close').onclick=()=>$('modal').close()
$('modal').onclose=()=>{$('content').innerHTML=''}
async function share(name){
 let {url,image}=await api('qr',{name})
 let link=url+'?save'
 modal(name?'알람음이 준비됐어요':'모바일 연결',name?
 '<audio controls src="'+url+'?play"></audio><a class="purple" download href="'+link+'">'+icon('download')+' MP3 다운로드</a><p>QR을 스캔하면 휴대폰으로 전송할 수 있어요.<br>10분 후 전송 링크가 만료됩니다.</p>':
 '<p>같은 Wi-Fi에서 카메라로 스캔하세요.<br>보관함 전체에 접근할 수 있는 개인용 QR입니다.</p>')
 $('content').innerHTML+='<img alt="전송 QR 코드" src="'+image+'"><a target="_blank" rel="noreferrer" href="'+url+'">'+new URL(url).host+' 열기 ↗</a>'
}
$('mobile').onclick=()=>task('QR 생성 중…',()=>share())
$('save').onclick=()=>{stop();task('알람음을 만들고 있습니다…',async()=>{let info=await render(true);await share(info.name)})}
function tab(lib){
 stop();yt?.pauseVideo?.()
 $('studio').classList.toggle('on',!lib);$('library').classList.toggle('on',lib)
 $('editor').hidden=lib;$('shelf').hidden=!lib
 if(!lib){$('list').innerHTML='';draw()}
}
$('studio').onclick=()=>tab(false)
async function library(){
 let files=await api('library');tab(true)
 $('list').textContent=files.length?'':'아직 저장한 알람음이 없습니다.'
 for(let f of files){
  let el=document.createElement('div');el.className='item'
  el.innerHTML='<h2></h2><small>'+f.date+' · '+(f.size/1048576).toFixed(2)+' MB</small><button class="outline">'+icon('qr-code')+' 듣기 · 전송</button><button title="삭제">'+icon('trash-2')+'</button>'
  el.firstChild.textContent=f.name
  el.children[2].onclick=()=>task('QR 생성 중…',()=>share(f.name))
  el.children[3].onclick=()=>{if(confirm(f.name+' 파일을 PC에서 삭제할까요?'))task('삭제 중…',async()=>{await api('library',{name:f.name});await library()})}
  $('list').append(el)
 }
}
$('library').onclick=()=>task('보관함 로딩 중…',library)
draw()
if(!key)say('PC 트레이 또는 모바일 접속 QR로 열어 주세요.',true)


function mark(start){
 if(!yt?.getCurrentTime)return
 yt.pauseVideo()
 let t=clamp(yt.getCurrentTime(),0,duration)
 if(start){
  a=Math.min(t,round(duration-.1))
  if(a>=b)b=Math.min(duration,round(a+30))
 }else if(t>a)b=t
 else return say('종료 위치는 시작점보다 뒤에 있어야 합니다.')
 stop();draw()
}
$('markA').onclick=()=>mark(true)
$('markB').onclick=()=>mark(false)
