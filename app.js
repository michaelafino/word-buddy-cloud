import {cleanWord,lookup,sentenceAt,keyFor,closestWord} from './core.js';
import {resizePhoto,recognizePhoto,prepareAccurate} from './ocr.js?v=cloud3';
import {validateSupervisedInput,validateAnswer,screenPage} from './guard.js?v=cloud3';
const API='https://word-buddy-api.michaelafino.workers.dev/';
const $=id=>document.getElementById(id);
const state={pageOK:false,paragraphs:[],image:null,mode:'photo',scanId:0,request:0,spoken:'',busy:false};
let token='',activeFetch=null,work=Promise.resolve(),usageSequence=0,sessionExpires=0,sessionTimer=null,authSequence=0;
const cache=new Map();
function queue(fn){const job=work.then(fn,fn);work=job.catch(()=>{});return job;}
function status(t){$('reader-status').textContent=t;}
function showHome(){state.scanId++;state.busy=false;state.pageOK=false;cache.clear();state.image=null;state.paragraphs=[];$('page-image').removeAttribute('src');$('word-layer').replaceChildren();$('text-view').replaceChildren();close();$('reader').hidden=true;$('home').hidden=false;$('home-status').textContent='';}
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

function lock(message='AI is locked.'){
 token='';sessionExpires=0;clearTimeout(sessionTimer);authSequence++;usageSequence++;$('usage-panel').hidden=true;$('usage-values').hidden=true;cache.clear();$('token').value='';$('auth-status').textContent=message;$('camera').disabled=true;$('session-banner').hidden=true;$('parent-settings').open=true;close();
}
function endSession(message){lock(message);showHome();}
$('lock').onclick=()=>endSession();
$('end-session').onclick=()=>endSession();
function sessionActive(){if(token&&Date.now()>=sessionExpires){endSession('Reading session expired. Start a new session.');return false;}return !!token;}
async function refreshUsage(){
 if(!token)return;
 const seq=++usageSequence,credential=token;
 $('usage-panel').hidden=false;$('usage-status').textContent='Checking usage…';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
  const r=await fetch(new URL('supervised/usage',API),{method:'GET',headers:{Authorization:'Bearer '+credential},cache:'no-store',credentials:'omit',signal:controller.signal});
  if(seq!==usageSequence||token!==credential)return;
  if(r.status===401){endSession('Reading session expired. Start a new session.');return;}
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
$('auth-form').onsubmit=async e=>{
 e.preventDefault();const value=$('token').value.trim();if(value.length<32||value.length>256||/\s/.test(value)){$('auth-status').textContent='Enter the access token you saved.';return;}
 const seq=++authSequence;const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 $('token').value='';$('unlock').disabled=true;$('auth-status').textContent='Starting reading session…';
 try{
  const r=await fetch(new URL('session',API),{method:'POST',headers:{Authorization:'Bearer '+value,'Content-Type':'application/json'},body:JSON.stringify({supervised:true,publishedBooksOnly:true}),cache:'no-store',credentials:'omit',signal:controller.signal});
  if(seq!==authSequence)return;
  if(!r.ok)throw Error(r.status===401?'Access token not accepted. Try again.':'Could not start the reading session. Check the Worker update.');
  const v=await r.json();
  if(seq!==authSequence)return;
  if(typeof v.session!=='string'||!Number.isFinite(v.expiresAt)||v.expiresAt<=Date.now())throw Error('Invalid session.');
  token=v.session;sessionExpires=v.expiresAt;clearTimeout(sessionTimer);sessionTimer=setTimeout(()=>endSession('Reading session expired. Start a new session.'),Math.max(0,sessionExpires-Date.now()));
  $('auth-status').textContent='Supervised reading started. Ends automatically after two hours.';$('camera').disabled=false;$('session-banner').hidden=false;$('parent-settings').open=false;refreshUsage();
 }catch(err){if(seq===authSequence){$('auth-status').textContent=err.name==='AbortError'?'Connection timed out. Try again.':err.message;}}
 finally{clearTimeout(timer);$('unlock').disabled=false;}
};
$('unlock').disabled=false;
window.addEventListener('pagehide',()=>endSession());
function selectionUI(selection){if(selection?.button)selection.button.classList.add('active');if(selection?.box){const b=selection.box,img=$('page-image'),ring=$('tap-ring');ring.style.left=((b.x0+b.x1)/2/img.naturalWidth*100)+'%';ring.style.top=((b.y0+b.y1)/2/img.naturalHeight*100)+'%';ring.hidden=false;}}
async function explainScreened(title,payload,selection){
 close();selectionUI(selection);const req=state.request,current=()=>req===state.request;
 if(!sessionActive()){failure(title,'Ask a grown-up to start a reading session.');return;}
 if(!state.pageOK||!state.image){failure(title,'This picture could not be checked. Try a different book page.');return;}
 const checked=validateSupervisedInput(payload);if(!checked.ok){failure(title,checked.error);return;}
 const key=JSON.stringify(payload),hit=cache.get(key);
 const show=v=>{if(!current())return;if(v.safe===false){failure(title,'Ask a grown-up about this part.');return;}display(title,v.definition,v.inThisSentence,payload.kind==='word'?'In your book':'','AI can make mistakes.');};
 if(hit){show(hit);return;}
 const request=async(reviewed=false)=>{
  if(!current()||!sessionActive()||!state.pageOK)return;
  pending(title);const controller=new AbortController();activeFetch=controller;const timer=setTimeout(()=>controller.abort(),35000);
  try{const response=await fetch(new URL('supervised',API),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(reviewed?{...payload,reviewed:true}:payload),cache:'no-store',credentials:'omit',signal:controller.signal});
   let data;try{data=await response.json();}catch{}
   if(!current())return;
   if(response.status===401){endSession('Reading session expired. Start a new session.');return;}
   if(!response.ok)throw Error(response.status===429?'Daily or monthly limit reached. Try again later.':response.status===400?'This text cannot be sent. Ask a grown-up.':'I couldn’t get an answer. Try again.');
   const v=validateAnswer(data,payload.kind);if(!v)throw Error('The answer was not clear enough. Try again.');if(v.safe){cache.set(key,v);if(cache.size>50)cache.delete(cache.keys().next().value);}show(v);
  }catch(e){if(current())failure(title,e.name==='AbortError'?'That took too long. Try again.':e.message==='Failed to fetch'?'Could not connect. Try again.':e.message);}finally{clearTimeout(timer);if(activeFetch===controller)activeFetch=null;if(token)refreshUsage();}
 };
 if(payload.kind==='word'){await request();return;}
 // Longer passage explanations remain optional and explicitly reviewed.
 panel(title);$('answer').append(element('p','Grown-up: check this longer excerpt before sending.','review-tip'),element('div',payload.context,'review-text'));
 const send=element('button','Approve & explain this part','primary');send.onclick=()=>request(true);$('answer').append(send);
}
function explain(word,context,selection){word=cleanWord(word);if(!word)return;explainScreened(word,{kind:'word',word,context:context.slice(0,450)},selection);}
function passage(text,title){if(text.length>1600){close();failure(title,'This page is too long. Use Bigger text and explain one part at a time.');return;}explainScreened(title,{kind:'passage',word:'',context:text});}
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
 const img=$('page-image');state.busy=true;state.pageOK=false;state.paragraphs=[];renderWords();status('Finding words in your picture…');$('retry-scan').disabled=true;
 try{
  const result=await queue(async()=>{if(id!==state.scanId)return null;
   return recognizePhoto(img,{alive:()=>id===state.scanId,diagnostic:()=>{}});
  });
  if(!result||id!==state.scanId)return;
  const privacy=screenPage(result.rawText);
  if(!privacy.ok){status(privacy.error);$('manual-details').open=true;return;}
  if(result.accepted<3||result.meanConfidence<65){status('This picture is too unclear to check. Retake the photo.');$('manual-details').open=true;return;}
  state.pageOK=true;state.paragraphs=result.paragraphs;renderWords();
  if(!result.accepted){status('I couldn’t find words. Try a brighter, closer photo.');$('manual-details').open=true;}
  else{status('👆 Tap a word in your picture');if(result.accepted/Math.max(result.total,1)<.8||result.meanConfidence<78){status('👆 Tap a word. Some words were hard to read.');}}
  $('ocr-status').textContent=result.accurate?'More accurate reader used.':'Bundled reader used.';
  
 }catch(e){if(id===state.scanId){status('I couldn’t read this photo. Try taking a clearer photo.');$('manual-details').open=true;}}
 finally{if(id===state.scanId){state.busy=false;$('retry-scan').disabled=false;}}
}
async function scan(file){
 if(!file||!sessionActive())return;const id=++state.scanId;state.busy=true;state.pageOK=false;close();state.paragraphs=[];state.image=null;$('home-status').textContent='Getting your photo ready…';$('manual-details').open=false;
 try{const data=await resizePhoto(file);if(id!==state.scanId)return;state.image=data;const img=$('page-image');img.src=data;await img.decode();if(id!==state.scanId)return;showReader();setMode('photo');await readCurrent(id);}
 catch(e){if(id===state.scanId){state.busy=false;$('home-status').textContent='Could not open the photo. Please try another.';}}
}
$('camera').onclick=()=>{if(sessionActive())$('capture').click();};
$('capture').onchange=e=>{const file=e.target.files?.[0];e.target.value='';scan(file);};
$('new-page').onclick=()=>{if(sessionActive()){showHome();$('capture').click();}};$('photo-tab').onclick=()=>{if(state.image){close();setMode('photo');}};$('text-tab').onclick=()=>{close();setMode('text');};$('close').onclick=close;
$('photo-wrap').onclick=e=>{
 if(state.busy)return;
 const img=$('page-image'),r=img.getBoundingClientRect(),scale=r.width/img.naturalWidth;
 if(!scale)return;
 const found=closestWord(state.paragraphs,(e.clientX-r.left)/scale,(e.clientY-r.top)/scale,scale);
 if(found){tap(found.p,found.i,null,true);}else status('Try tapping right on a word, or use Bigger text.');
};
$('page-help').onclick=()=>passage(state.paragraphs.flat().map(w=>w.text).join(' '),'This page');
$('retry-scan').onclick=()=>{if(state.image&&!state.busy){close();readCurrent(++state.scanId);}};
$('speak').onclick=()=>{if(!state.spoken||!window.speechSynthesis)return;window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(state.spoken);u.rate=.9;const voice=window.speechSynthesis.getVoices().find(v=>v.localService&&v.lang.startsWith('en'));if(!voice){$('speak').title='No local English voice available';$('answer').append(element('p','No offline voice is available.','small'));return;}u.voice=voice;window.speechSynthesis.speak(u);};
async function setupOCR(){
 $('ocr-status').textContent='Preparing the text reader automatically…';
 const ok=await prepareAccurate();
 $('ocr-status').textContent=ok?'More accurate reader ready.':'Standard reader available. The app will try the upgrade again automatically.';
}
if('serviceWorker'in navigator&&location.protocol.startsWith('http')){
 navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>setupOCR()).catch(()=>{$('ocr-status').textContent='Standard reader ready.';});
 navigator.serviceWorker.addEventListener('controllerchange',()=>setupOCR());
}else{$('ocr-status').textContent='Standard reader ready.';}
