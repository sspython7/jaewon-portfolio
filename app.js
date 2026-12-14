const themeButton=document.querySelector('.theme-toggle');
const themeMedia=matchMedia('(prefers-color-scheme: dark)');
function themeSaved(){try{const v=localStorage.getItem('jaewon-portfolio-theme');return v==='light'||v==='dark'?v:null}catch{return null}}
function syncTheme(theme){document.documentElement.dataset.theme=theme;themeButton.setAttribute('aria-pressed',String(theme==='dark'));themeButton.setAttribute('aria-label',theme==='dark'?'라이트 모드로 전환':'다크 모드로 전환');themeButton.textContent=theme==='dark'?'라이트 모드':'다크 모드'}
syncTheme(themeSaved()||(themeMedia.matches?'dark':'light'));
themeButton.addEventListener('click',()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';syncTheme(next);try{localStorage.setItem('jaewon-portfolio-theme',next)}catch{}});
themeMedia.addEventListener('change',event=>{if(!themeSaved())syncTheme(event.matches?'dark':'light')});
const dialog=document.querySelector('#image-dialog');
document.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{
 const figure=button.closest('figure'),source=figure.querySelector('img');
 dialog.querySelector('img').src=source.src;dialog.querySelector('img').alt=source.alt;
 dialog.querySelector('p').textContent=figure.querySelector('.shot-caption').textContent;
 dialog.showModal();document.body.classList.add('modal-open');
}));
dialog.querySelector('.dialog-close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close()}});
dialog.addEventListener('close',()=>document.body.classList.remove('modal-open'));
document.querySelectorAll('.case-study').forEach(d=>d.addEventListener('toggle',()=>{d.querySelector('.details-state').textContent=d.open?'접기 −':'펼쳐 읽기 ＋'}));
function revealHash(){const target=document.getElementById(decodeURIComponent(location.hash.slice(1)));if(!target)return;const details=target.closest('details');if(details&&!details.open){details.open=true;requestAnimationFrame(()=>target.scrollIntoView())}}
window.addEventListener('hashchange',revealHash);revealHash();
// Start from a small independently downloadable segment; native seeking fetches only the requested segment.
const mediaSessions=new WeakMap(),segmentCache=new Map(),manifestCache=new Map(),wholeFileCache=new Map();
const mediaAbort=()=>new DOMException('Video selection changed','AbortError');
async function mediaBytes(url,signal){
 if(segmentCache.has(url))return segmentCache.get(url);
 const response=await fetch(url,{signal});if(!response.ok)throw new Error('Video unavailable');
 const bytes=new Uint8Array(await response.arrayBuffer());if(signal.aborted)throw mediaAbort();
 segmentCache.set(url,bytes);return bytes;
}
async function mediaManifest(url,signal){
 if(manifestCache.has(url))return manifestCache.get(url);
 const response=await fetch(url,{signal});if(!response.ok)throw new Error('Video manifest unavailable');
 const manifest=await response.json();manifest.base=url;manifestCache.set(url,manifest);return manifest;
}
function mediaEvent(target,event,signal,ready){
 if(ready?.())return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const cleanup=()=>{target.removeEventListener(event,done);target.removeEventListener('error',fail);signal.removeEventListener('abort',cancel)};
  const done=()=>{cleanup();resolve()},fail=()=>{cleanup();reject(new Error('Video unavailable'))},cancel=()=>{cleanup();reject(mediaAbort())};
  target.addEventListener(event,done,{once:true});target.addEventListener('error',fail,{once:true});signal.addEventListener('abort',cancel,{once:true});
  if(signal.aborted)cancel();
 });
}
function releaseMedia(video){
 const current=mediaSessions.get(video);if(current){current.controller.abort();current.dispose?.();mediaSessions.delete(video)}
 video.pause();video.removeAttribute('src');video.load();
}
async function segmentedSession(video,source,manifestUrl,at){
 const controller=new AbortController(),signal=controller.signal;
 const session={source,manifestUrl,controller,mode:'segments'};mediaSessions.set(video,session);
 const current=()=>!signal.aborted&&mediaSessions.get(video)===session;
 const manifest=await mediaManifest(manifestUrl,signal);if(!current())throw mediaAbort();
 if(!window.MediaSource?.isTypeSupported(manifest.mime))throw new Error('Segment playback unsupported');
 const mediaSource=new MediaSource(),objectUrl=URL.createObjectURL(mediaSource);
 session.dispose=()=>URL.revokeObjectURL(objectUrl);
 const opened=mediaEvent(mediaSource,'sourceopen',signal,()=>mediaSource.readyState==='open');
 video.src=objectUrl;video.load();await opened;if(!current())throw mediaAbort();
 const buffer=mediaSource.addSourceBuffer(manifest.mime);
 const last=manifest.segments.at(-1);mediaSource.duration=Math.max(manifest.duration,last.start+last.duration);
 const appended=new Set(),pending=new Map();let appendQueue=Promise.resolve(),seekRequest=0;
 const appendBytes=bytes=>{
  const job=appendQueue.then(async()=>{
   if(!current())throw mediaAbort();
   if(buffer.updating)await mediaEvent(buffer,'updateend',signal,()=>!buffer.updating);
   const updated=mediaEvent(buffer,'updateend',signal);buffer.appendBuffer(bytes);await updated;
  });appendQueue=job.catch(()=>{});return job;
 };
 const appendSegment=index=>{
  if(index<0||index>=manifest.segments.length||appended.has(index))return Promise.resolve();
  if(pending.has(index))return pending.get(index);
  const job=(async()=>{
   const bytes=await mediaBytes(new URL(manifest.segments[index].url,manifest.base).href,signal);
   await appendBytes(bytes);appended.add(index);
   // Signal a real end so the native replay button and ended state remain usable.
   appendQueue.then(()=>{if(current()&&appended.has(manifest.segments.length-1)&&!buffer.updating&&mediaSource.readyState==='open')mediaSource.endOfStream()}).catch(()=>{});
  })().finally(()=>pending.delete(index));pending.set(index,job);return job;
 };
 const indexAt=time=>Math.max(0,manifest.segments.findLastIndex(s=>s.start<=time+.001));
 const prefetch=time=>{
  if(!current())return;
  const index=indexAt(time);
  // A stale request may finish, but its next segment is never scheduled after a newer seek.
  appendSegment(index).then(()=>{if(current()&&indexAt(video.currentTime)===index)return appendSegment(index+1)}).catch(()=>{});
 };
 const onSeeking=()=>prefetch(video.currentTime),onTime=()=>{
  const index=indexAt(video.currentTime),segment=manifest.segments[index];
  if(segment.start+segment.duration-video.currentTime<5)prefetch(video.currentTime);
 };
 video.addEventListener('seeking',onSeeking);video.addEventListener('timeupdate',onTime);
 const dispose=session.dispose;session.dispose=()=>{
  video.removeEventListener('seeking',onSeeking);video.removeEventListener('timeupdate',onTime);dispose();
 };
 session.seek=async time=>{
  if(!current())throw mediaAbort();
  const ticket=++seekRequest;
  const target=Math.max(0,Math.min(time,mediaSource.duration-.05));
  await appendSegment(indexAt(target));
  await mediaEvent(video,'loadedmetadata',signal,()=>video.readyState>=1);
  if(ticket!==seekRequest)throw mediaAbort();
  video.currentTime=target;
  await mediaEvent(video,'canplay',signal,()=>video.readyState>=2);
  prefetch(target);return true;
 };
 await appendBytes(await mediaBytes(new URL(manifest.init,manifest.base).href,signal));
 await session.seek(at);session.ready=true;return true;
}
async function fullFileSession(video,source,at){
 const controller=new AbortController(),signal=controller.signal;
 const session={source,controller,mode:'complete-file'};mediaSessions.set(video,session);
 let objectUrl=wholeFileCache.get(source);
 if(!objectUrl){
  const response=await fetch(source,{signal});if(!response.ok)throw new Error('Video unavailable');
  const bytes=await response.arrayBuffer();if(signal.aborted)throw mediaAbort();
  objectUrl=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));wholeFileCache.set(source,objectUrl);
 }
 if(signal.aborted)throw mediaAbort();
 const metadata=mediaEvent(video,'loadedmetadata',signal);video.src=objectUrl;video.load();await metadata;
 session.seek=async time=>{video.currentTime=Math.max(0,Math.min(time,video.duration-.05));return true};
 await session.seek(at);session.ready=true;return true;
}
async function loadSeekable(video,rawSource,at=0,rawManifest=''){
 const source=new URL(rawSource,document.baseURI).href;
 const manifestUrl=rawManifest?new URL(rawManifest,document.baseURI).href:'';
 video.dataset.mediaSource=source;video.dataset.streamManifest=manifestUrl;
 const current=mediaSessions.get(video);
 if(current?.source===source&&current.ready&&!current.controller.signal.aborted)return current.seek(at);
 releaseMedia(video);const started=performance.now();video.dataset.loadStarted=String(started);
 let ready;
 if(manifestUrl&&window.MediaSource){
  try{ready=await segmentedSession(video,source,manifestUrl,at)}catch(error){
   if(error.name==='AbortError')throw error;
   releaseMedia(video);ready=await fullFileSession(video,source,at);
  }
 }else ready=await fullFileSession(video,source,at);
 video.dataset.readyMs=String(Math.round(performance.now()-started));return ready;
}
function pauseOtherVideos(video){document.querySelectorAll('video').forEach(other=>{if(other!==video)other.pause()})}
function presentedFrame(video){
 return new Promise(resolve=>{
  let frameId,timeout;
  const done=()=>{clearTimeout(timeout);if(frameId!==undefined)video.cancelVideoFrameCallback?.(frameId);resolve()};
  if(video.requestVideoFrameCallback)frameId=video.requestVideoFrameCallback(done);
  else requestAnimationFrame(()=>requestAnimationFrame(done));
  // Paused videos may already have painted their frame before callback registration.
  timeout=setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(done)),250);
 });
}
document.querySelectorAll('.showcase-video').forEach(showcase=>{
 const video=showcase.querySelector('video'),caption=showcase.querySelector('.shot-caption');
 const media=document.createElement('div'),cover=document.createElement('div');media.className='showcase-media';cover.className='scene-cover';cover.setAttribute('aria-hidden','true');
 video.before(media);media.append(video,cover);
 const buttons=[...showcase.querySelectorAll('.scene')],originalSource=video.querySelector('source').src,originalManifest=video.dataset.streamManifest;
 // The original MP4 remains the HTML fallback; script-driven loading controls network requests after this point.
 video.querySelectorAll('source').forEach(source=>source.remove());video.preload='none';
 const separate=showcase.classList.contains('showcase-clips');
 const error=showcase.querySelector('.media-error'),note=showcase.querySelector('.playback-note');
 let request=0,initialized=false;
 function activate(button){
  buttons.forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button))});
  caption.textContent=button.dataset.caption;
  if(separate){note.textContent=button.dataset.note;video.setAttribute('aria-label',button.dataset.mediaLabel)}
  if(button.dataset.poster)video.poster=button.dataset.poster;
 }
 async function select(button,play){
  const ticket=++request;showcase.setAttribute('aria-busy','true');video.pause();activate(button);video.controls=false;
  const still=new Image();still.alt='';still.src=button.dataset.poster||video.poster;cover.replaceChildren(still);
  const expand=showcase.querySelector('.video-expand');if(expand)expand.disabled=true;
  showcase.setAttribute('aria-busy','true');if(error)error.hidden=true;
  try{
   const ready=await loadSeekable(video,separate?button.dataset.mediaSrc:originalSource,separate?0:Number(button.dataset.seek),separate?button.dataset.streamManifest:originalManifest);
   if(!ready||ticket!==request)return;
   if(play){pauseOtherVideos(video);await video.play()}
   await presentedFrame(video);
  }catch(e){if(ticket===request&&e.name!=='AbortError'&&error){error.textContent='영상을 불러오지 못했습니다. 장면을 다시 선택해주세요.';error.hidden=false}}
  finally{if(ticket===request){video.controls=true;if(expand)expand.disabled=false;showcase.removeAttribute('aria-busy')}}
 }
 buttons.forEach(button=>{
  button.addEventListener('click',()=>{initialized=true;observer?.disconnect();select(button,true)});
  const warm=()=>{
   if(button.dataset.poster){const image=new Image();image.src=button.dataset.poster}
   if(button.dataset.streamManifest){const controller=new AbortController();mediaManifest(new URL(button.dataset.streamManifest,document.baseURI).href,controller.signal).catch(()=>{})}
  };
  button.addEventListener('pointerenter',warm,{once:true});button.addEventListener('focus',warm,{once:true});
 });
 video.addEventListener('play',()=>pauseOtherVideos(video));
 if(!separate)video.addEventListener('timeupdate',()=>{
  if(showcase.getAttribute('aria-busy')==='true')return;
  const current=[...buttons].reverse().find(b=>Number(b.dataset.seek)<=video.currentTime+.08);if(current)activate(current);
 });
 const observer='IntersectionObserver' in window?new IntersectionObserver(entries=>{
  if(!initialized&&entries.some(entry=>entry.isIntersecting)){initialized=true;observer.disconnect();select(buttons[0],false)}
 },{rootMargin:'200px'}):null;
 if(observer)observer.observe(showcase);else{initialized=true;select(buttons[0],false)}
 if(separate){
  const enlarged=document.createElement('dialog');enlarged.className='video-dialog';enlarged.setAttribute('aria-label','요이치 시연 영상 확대');
  enlarged.innerHTML='<button type="button" class="video-dialog-close">확대 화면 닫기</button><video controls playsinline preload="none"></video>';
  document.body.append(enlarged);const enlargedVideo=enlarged.querySelector('video');
  showcase.querySelector('.video-expand').addEventListener('click',async()=>{
   const resume=!video.paused,at=video.currentTime;video.pause();
   enlargedVideo.poster=video.poster;enlargedVideo.setAttribute('aria-label',video.getAttribute('aria-label'));
   enlarged.showModal();document.body.classList.add('modal-open');
   try{await loadSeekable(enlargedVideo,video.dataset.mediaSource,at,video.dataset.streamManifest);if(enlarged.open&&resume)await enlargedVideo.play()}catch{}
  });
  enlargedVideo.addEventListener('play',()=>pauseOtherVideos(enlargedVideo));
  enlarged.querySelector('button').addEventListener('click',()=>enlarged.close());
  enlarged.addEventListener('close',()=>{
   const resume=!enlargedVideo.paused,at=enlargedVideo.currentTime;enlargedVideo.pause();
   if(Number.isFinite(at)&&video.readyState>=1)video.currentTime=Math.min(at,video.duration);
   releaseMedia(enlargedVideo);document.body.classList.remove('modal-open');if(resume)video.play().catch(()=>{});
  });
 }
});
