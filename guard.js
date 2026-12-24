// Conservative screening only. A parent must inspect every new outbound excerpt.
const PRIVATE=/(?:\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|https?:\/\/|www\.|\d{3}[- .()]?\d{2,4}[- .]?\d{4}|\b\d{4,}\b|\b\d+\s+[A-Za-z.' -]{2,40}\s(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct)\b|\b(?:my name is|i live at|my address|my phone|my email|my school|my birthday|password|social security|student id)\b)/i;
const SENSITIVE=/\b(?:suicide|self[- ]harm|rape|pornography|porn|sexual assault|molest(?:ed|ation)?|nudes?|kill yourself|graphic violence)\b/i;
const UNSAFE_CHARS=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/;
export function validateInput(p){
 const bad=error=>({ok:false,error});
 if(!p||typeof p!=='object'||!['word','passage'].includes(p.kind)||typeof p.word!=='string'||typeof p.context!=='string')return bad('Select a word or book passage.');
 if(p.kind==='word'&&(!/^[\p{L}][\p{L}'’\-]{0,59}$/u.test(p.word)||p.context.length>450))return bad('Check the word and try again.');
 if(p.kind==='passage'&&(p.word!==''||!p.context.trim()||p.context.length>1600))return bad('Choose a shorter passage.');
 const raw=p.word+' '+p.context;
 if(UNSAFE_CHARS.test(raw)||PRIVATE.test(raw))return bad('This might contain private information. Do not send it.');
 if(SENSITIVE.test(raw))return bad('Ask a grown-up about this part.');
 return {ok:true};
}
export function validateAnswer(v,kind){
 if(!v||typeof v.safe!=='boolean'||typeof v.definition!=='string'||typeof v.inThisSentence!=='string')return null;
 if(!v.safe)return {safe:false,definition:'',inThisSentence:''};
 const d=v.definition.trim(),c=v.inThisSentence.trim(),limit=kind==='word'?24:65;
 if(!d||d.length>400||c.length>240||d.split(/\s+/).length>limit||c.split(/\s+/).length>30||UNSAFE_CHARS.test(d+c)||PRIVATE.test(d+' '+c)||SENSITIVE.test(d+' '+c))return null;
 return {safe:true,definition:d,inThisSentence:kind==='word'?c:''};
}
