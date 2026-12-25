import {cleanWord,lookup,sentenceAt,keyFor,closestWord} from './core.js';
import {resizePhoto,recognizePhoto,prepareAccurate} from './ocr.js?v=cloud2';
import {validateInput,validateAnswer} from './guard.js';
const API='https://word-buddy-api.michaelafino.workers.dev/';
const $=id=>document.getElementById(id);
const state={paragraphs:[],image:null,mode:'photo',scanId:0,request:0,spoken:'',busy:false};
let token='',activeFetch=null,work=Promise.resolve(),usageSequence=0;
const cache=new Map();
function queue(fn){const job=work.then(fn,fn);work=job.catch(()=>{});return job;}
function status(t){$('reader-status').textContent=t;}
function showHome(){state.scanId++;state.busy=false;cache.clear();$('manual-word').value='';state.image=null;state.paragraphs=[];$('page-image').removeAttribute('src');$('word-layer').replaceChildren();$('text-view').replaceChildren();close();$('reader').hidden=true;$('home').hidden=false;$('home-status').textContent='';}
function showReader(){close();$('home').hidden=true;$('reader').hidden=false;window.scrollTo(0,0);}
function setMode(mode){state.mode=mode;$('photo-tab').disabled=!state.image;$('photo-tab').setAttribute('aria-pressed',String(mode==='photo'));$('text-tab').setAttribute('aria-pressed',String(mode==='text'));$('photo-view').hidden=mode!=='photo';$('text-view').hidden=mode!=='text';}
function close(){state.request++;activeFetch?.abort();activeFetch=null;$('meaning').hidden=true;state.spoken='';$('tap-ring').hidden=true;window.speechSynthesis?.cancel();document.querySelectorAll('.active').forEach(n=>n.classList.remove('active'));}
function element(tag,text,cls){const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;}
function panel(title){$('answer-title').textContent=title;$('answer').replaceChildren();$('meaning').hidden=false;$('speak').hidden=true;state.spoken='';}
function pending(title,message='Thinking…'){panel(title);const p=element('p');p.append(element('span','','spinner'),document.createTextNode(message));$('answer').append(p);}
function display(title,definition,detail='',label='In your book',note=''){
 panel(title);$('answer').append(element('p',definition));
 if(detail){const box=element('div','','context');box.append(element('strong',label),element('p',detail));$('answer').append(box);}
 if(note)$('answer').append(element('div',note,'small'));
 state.spoken=[title,definition,detail].filter(Boolean).join('. ');$('speak').textContent='🔊';$('speak').hidden=!('speechSynthesis'in window);
}
function failure(title,text){panel(title);$('answer').append(element('p',text,'error'));const b=element('button','Try another word','secondary');b.onclick=close;$('answer').append(b);}

function lock(){token='';usageSequence++;$('usage-panel').hidden=true;$('usage-values').hidden=true;cache.clear();$('manual-word').value='';$('token').value='';$('auth-status').textContent='AI is locked.';close();}
$('lock').onclick=()=>{lock();showHome();};
async function refreshUsage(){
 if(!token)return;
 const seq=++usageSequence,credential=token;
 $('usage-panel').hidden=false;$('usage-status').textContent='Checking usage…';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
  const r=await fetch(new URL('usage',API),{method:'GET',headers:{Authorization:'Bearer '+credential},cache:'no-store',credentials:'omit',signal:controller.signal});
  if(seq!==usageSequence||token!==credential)return;
  if(r.status===401){lock();$('auth-status').textContent='Access token not accepted. Try again.';return;}
  if(!r.ok)throw Error('Usage unavailable');
  const u=await r.json();
  if(seq!==usageSequence||token!==credential)return;
  if(!['dailyUsed','monthlyUsed','dailyLimit','monthlyLimit'].every(k=>Number.isSafeInteger(u[k])&&u[k]>=0)||u.dailyLimit<1||u.monthlyLimit<1)throw Error('Usage unavailable');
  for(const [id,used,max] of [['daily',u.dailyUsed,u.dailyLimit],['monthly',u.monthlyUsed,u.monthlyLimit]]){
   $(id+'-meter').max=max;$(id+'-meter').value=Math.min(used,max);
   $(id+'-label').textContent=(id==='daily'?'Today: ':'This month: ')+used+' / '+max+' · '+Math.max(0,max-used)+' remaining';
  }
  $('cost-estimate').textContent='Estimated monthly cost so far: $'+(u.monthlyUsed*0.0015).toFixed(2)+' (based on early testing; actual costs vary).';
  $('usage-status').textContent='';$('usage-values').hidden=false;
 }catch{if(seq===usageSequence&&token===credential){$('usage-status').textContent='Could not refresh usage. AI lookups are still available if unlocked.';$('usage-values').hidden=true;}}
 finally{clearTimeout(timer);}
}
$('refresh-usage').onclick=()=>refreshUsage();
$('auth-form').onsubmit=e=>{e.preventDefault();const value=$('token').value.trim();if(value.length<32||value.length>256||/\s/.test(value)){$('auth-status').textContent='Enter the access token you saved.';return;}token=value;$('token').value='';$('auth-status').textContent='Unlocked for this session. A grown-up must approve every request.';refreshUsage();};
$('unlock').disabled=false;
window.addEventListener('pagehide',lock);
function selectionUI(selection){if(selection?.button)selection.button.classList.add('active');if(selection?.box){const b=selection.box,img=$('page-image'),ring=$('tap-ring');ring.style.left=((b.x0+b.x1)/2/img.naturalWidth*100)+'%';ring.style.top=((b.y0+b.y1)/2/img.naturalHeight*100)+'%';ring.hidden=false;}}
async function approve(title,payload,selection){
 close();selectionUI(selection);const req=state.request,current=()=>req===state.request;
 const checked=validateInput(payload);if(!checked.ok){failure(title,checked.error);return;}
 if(!token){failure(title,'Ask a grown-up to unlock AI on the home screen.');const b=element('button','Go to parent setup','secondary');b.onclick=showHome;$('answer').append(b);return;}
 const key=JSON.stringify(payload);const hit=cache.get(key);
 const show=v=>{if(!current())return;if(v.safe===false){failure(title,'Ask a grown-up about this part.');return;}display(title,v.definition,v.inThisSentence,payload.kind==='word'?'In your book':'','AI can make mistakes. Grown-up: check this answer before sharing.');};
 if(hit){show(hit);return;}
 panel(title);$('answer').append(element('p','Grown-up: review the exact text below before sending. Only published book text; never personal details.','review-tip'));
 const quote=element('div',payload.kind==='word'?'Word: '+payload.word+'\n'+(payload.context||'(No sentence)'):payload.context,'review-text');$('answer').append(quote);
 const label=element('label','', 'review-check');const check=document.createElement('input');check.type='checkbox';label.append(check,document.createTextNode(' I am a grown-up and this contains no personal information.'));$('answer').append(label);
 const send=element('button','Approve & explain','primary');send.disabled=true;check.onchange=()=>send.disabled=!check.checked;$('answer').append(send);
 send.onclick=async()=>{if(!current()||!check.checked||!token)return;pending(title);const controller=new AbortController();activeFetch=controller;const timer=setTimeout(()=>controller.abort(),35000);
 try{const response=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({...payload,reviewed:true}),cache:'no-store',credentials:'omit',signal:controller.signal});
 let data;try{data=await response.json();}catch{}
 if(!current())return;
 if(!response.ok){if(response.status===401){token='';usageSequence++;$('usage-panel').hidden=true;$('usage-values').hidden=true;$('auth-status').textContent='AI is locked.';}throw Error(response.status===401?'Access token not accepted. Unlock again from the home screen.':response.status===429?'Daily or monthly limit reached. Try again later.':response.status===400?'This text cannot be sent. Check it for private information.':'I couldn’t get an answer. Ask a grown-up to check the connection.');}
 const v=validateAnswer(data,payload.kind);if(!v)throw Error('The answer was not clear enough. Try again.');if(v.safe){cache.set(key,v);if(cache.size>50)cache.delete(cache.keys().next().value);}show(v);
 }catch(e){if(current())failure(title,e.name==='AbortError'?'That took too long. Try again.':e.message==='Failed to fetch'?'Could not connect. Try again.':e.message);}finally{clearTimeout(timer);if(activeFetch===controller)activeFetch=null;if(token)refreshUsage();}
 };
}
function explain(word,context,selection){word=cleanWord(word);if(!word)return;approve(word,{kind:'word',word,context:context.slice(0,450)},selection);}
function passage(text,title){if(text.length>1600){close();failure(title,'This page is too long. Use Bigger text and explain one part at a time.');return;}approve(title,{kind:'passage',word:'',context:text});}
$('offline-help').onclick=()=>{close();panel('Free word help');const input=element('input');input.placeholder='Type a word';input.maxLength=60;input.autocomplete='off';const b=element('button','Look up','primary');const result=element('div');b.onclick=()=>{const m=lookup(input.value);result.replaceChildren();if(!m.length)result.append(element('p','Not in the starter dictionary.'));else for(const x of m)result.append(element('p',x.definition));};$('answer').append(input,b,result);};
function tap(p,i,button,photo=false){const words=state.paragraphs[p],w=words?.[i];if(w&&!w.uncertain)explain(w.text,sentenceAt(words,i),{button,box:photo?w.bbox:null});}
function renderWords(){
 const layer=$('word-layer'),text=$('text-view');layer.replaceChildren();text.replaceChildren();
 const img=$('page-image'),w=img.naturalWidth,h=img.naturalHeight;
 state.paragraphs.forEach((words,p)=>{
  const section=element('section'),para=element('p');
  words.forEach((word,i)=>{
   if(word.uncertain){para.append(element('span','…','uncertain'),document.createTextNode(' '));return;}
   const b=element('button',word.text,'text-word');b.type='button';b.onclick=()=>tap(p,i,b);para.append(b,document.createTextNode(' '));
   if(state.image&&word.bbox&&w&&h){const {x0,y0,x1,y1}=word.bbox;const hit=element('button','','hit');hit.type='button';hit.setAttribute('aria-label',word.text);Object.assign(hit.style,{left:x0/w*100+'%',top:y0/h*100+'%',width:(x1-x0)/w*100+'%',height:(y1-y0)/h*100+'%'});hit.onclick=e=>{e.stopPropagation();tap(p,i,null,true);};layer.append(hit);}
  });
  section.append(para);const b=element('button','What does this mean?','secondary');b.onclick=()=>passage(words.map(w=>w.text).join(' '),'This part');section.append(b);text.append(section);
 });
 $('page-help').disabled=!state.paragraphs.length;$('retry-scan').hidden=!state.image;
}
async function readCurrent(id){
 const img=$('page-image');state.busy=true;state.paragraphs=[];renderWords();status('Finding words in your picture…');$('retry-scan').disabled=true;
 try{
  const result=await queue(async()=>{if(id!==state.scanId)return null;
   return recognizePhoto(img,{alive:()=>id===state.scanId,diagnostic:()=>{}});
  });
  if(!result||id!==state.scanId)return;
  state.paragraphs=result.paragraphs;renderWords();
  if(!result.accepted){status('I couldn’t find words. Try a brighter, closer photo.');$('manual-details').open=true;}
  else{status('👆 Tap a word in your picture');if(result.accepted/Math.max(result.total,1)<.8||result.meanConfidence<78){status('👆 Tap a word. Some words were hard to read.');}}
  $('ocr-status').textContent=result.accurate?'More accurate reader used.':'Bundled reader used.';
  
 }catch(e){if(id===state.scanId){status('I couldn’t read this photo. Try again or type the word.');$('manual-details').open=true;}}
 finally{if(id===state.scanId){state.busy=false;$('retry-scan').disabled=false;}}
}
async function scan(file){
 if(!file)return;const id=++state.scanId;state.busy=true;close();state.paragraphs=[];state.image=null;$('home-status').textContent='Getting your photo ready…';$('manual-details').open=false;
 try{const data=await resizePhoto(file);if(id!==state.scanId)return;state.image=data;const img=$('page-image');img.src=data;await img.decode();if(id!==state.scanId)return;showReader();setMode('photo');await readCurrent(id);}
 catch(e){if(id===state.scanId){state.busy=false;$('home-status').textContent='Could not open the photo. Please try another.';}}
}
$('camera').onclick=()=>$('capture').click();$('library').onclick=()=>$('upload').click();
for(const id of ['capture','upload'])$(id).onchange=e=>{const file=e.target.files?.[0];e.target.value='';scan(file);};
$('new-page').onclick=()=>{showHome();$('capture').click();};$('photo-tab').onclick=()=>{if(state.image){close();setMode('photo');}};$('text-tab').onclick=()=>{close();setMode('text');};$('close').onclick=close;
$('photo-wrap').onclick=e=>{
 if(state.busy)return;
 const img=$('page-image'),r=img.getBoundingClientRect(),scale=r.width/img.naturalWidth;
 if(!scale)return;
 const found=closestWord(state.paragraphs,(e.clientX-r.left)/scale,(e.clientY-r.top)/scale,scale);
 if(found){tap(found.p,found.i,null,true);}else status('Try tapping right on a word, or use Bigger text.');
};
$('page-help').onclick=()=>passage(state.paragraphs.flat().map(w=>w.text).join(' '),'This page');
$('manual').onsubmit=e=>{e.preventDefault();explain($('manual-word').value,'');};
$('retry-scan').onclick=()=>{if(state.image&&!state.busy){close();readCurrent(++state.scanId);}};
$('speak').onclick=()=>{if(!state.spoken||!window.speechSynthesis)return;window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(state.spoken);u.rate=.9;const voice=window.speechSynthesis.getVoices().find(v=>v.localService&&v.lang.startsWith('en'));if(!voice){$('speak').title='No local English voice available';$('answer').append(element('p','No offline voice is available.','small'));return;}u.voice=voice;window.speechSynthesis.speak(u);};
async function setupOCR(){
 $('ocr-status').textContent='Preparing the text reader automatically…';
 const ok=await prepareAccurate();
 $('ocr-status').textContent=ok?'More accurate reader ready.':'Standard reader available. The app will try the upgrade again automatically.';
}
$('sample').onclick=()=>{const id=++state.scanId;state.busy=false;state.paragraphs=['Emma reluctantly entered the abandoned classroom. There was a peculiar noise coming from the basement.','The rough bark scratched his hand. The leaves swirled in the wind.'].map(p=>p.split(/\s+/).map(text=>({text})));state.image=null;$('page-image').removeAttribute('src');showReader();setMode('text');renderWords();status('👆 Tap a word in the sample page');};
if('serviceWorker'in navigator&&location.protocol.startsWith('http')){
 navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>setupOCR()).catch(()=>{$('ocr-status').textContent='Standard reader ready.';});
 navigator.serviceWorker.addEventListener('controllerchange',()=>setupOCR());
}else{$('ocr-status').textContent='Standard reader ready.';}
