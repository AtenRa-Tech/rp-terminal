/* shared/desk-validate.js: the post room's blocking validator (30 Nov 2026).
 * One module for the app (index.html loads it with <script src>) and for tests/tdesk.js (require).
 * Word rules come only from shared/banned-words.json (the ONE banned-word source): region, banned, captions (BREAKING),
 * the rule1 buy/sell entries named in desk.rule1_labels, and the desk section (never-used phrases, price targets, advice, politics).
 * Structural rules live here: em/en dash, '#', emoji, lengths, hook, sources, QC fields, score, key.
 * A card with any error is blocked: hidden from the feed and listed in the QC-failed panel. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.DeskValidate=factory()})(typeof self!=='undefined'?self:this,function(){
'use strict';
const LIM={angle1:500,hook:280,angle:280,angleQuote:256,reply:180,gate:7};
const KEY_RE=/^[a-z0-9]+(-[a-z0-9]+)*-[0-9]{8}(-u[0-9]{4})?$/;
const EMOJI_RE=/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3|\uFE0F/u;
const URL_RE=/https?:\/\/\S+/g;
// X counts every link as 23 characters; everything else is counted by code point.
function xLen(t){t=String(t||'');let n=0;const urls=t.match(URL_RE)||[];urls.forEach(()=>n+=23);return n+[...t.replace(URL_RE,'')].length}
// Hook = the first paragraph (up to the first blank line); without a blank line, the first line; a single line is its own hook
// unless it runs past 280, then the first sentence. Returns the hook's end as an X length.
function hookOf(t){t=String(t||'');let h=t.split(/\n\s*\n/)[0];if(h===t&&t.includes('\n'))h=t.split('\n')[0];
  if(h===t&&xLen(t)>LIM.hook){const m=t.match(/^[\s\S]*?[.!?](?=\s|$)/);if(m)h=m[0]}return h.replace(/\s+$/,'')}
function compile(W){const R=x=>({re:new RegExp(x[0],x[1]),label:x[2]});const D=W.desk||{};
  const want=new Set(D.rule1_labels||[]);
  return{region:R(W.region),banned:(W.banned||[]).map(R),breaking:(W.captions||[]).filter(x=>/BREAKING/.test(x[0])).map(R),
    trade:(W.rule1||[]).filter(x=>want.has(x[2])).map(R),never:(D.never_used||[]).map(R),target:(D.price_target||[]).map(R),advice:(D.advice||[]).map(R),politics:(D.politics||[]).map(R),
    son:W.sell_off_noun?[new RegExp(W.sell_off_noun.headline[0],'g'+W.sell_off_noun.headline[1]),new RegExp(W.sell_off_noun.noun[0],'g'+W.sell_off_noun.noun[1])]:[]}}
let CW=null,CWsrc=null;
function rules(W){if(!W)throw new Error('desk-validate: banned-words rules missing');if(CWsrc!==W){CW=compile(W);CWsrc=W}return CW}
// Text-level checks for one post text. Returns a list of error strings (empty = clean).
function lintPost(text,W,opt){const C=rules(W),t=String(text||''),out=[];
  if(/[\u2013\u2014]/.test(t))out.push('em or en dash');
  if(t.includes('#'))out.push('hashtag ("#")');
  const e=t.match(EMOJI_RE);if(e)out.push('emoji ('+e[0]+')');
  if(!opt||!opt.breakingOk)C.breaking.forEach(r=>{if(r.re.test(t))out.push('the word BREAKING (only as the first word of angle 1 on a first-hand card)')});
  else{const n=(t.match(/\bBREAKING\b/g)||[]).length;if(n>1||!/^BREAKING:\s/.test(t))out.push('the word BREAKING (only as the first word of angle 1 on a first-hand card)')}
  const rg=t.match(C.region.re);if(rg)out.push('India/INR content ("'+rg[0]+'"): posts stay USD and global');
  const stripped=C.son.reduce((s,re)=>s.replace(re,' '),t);
  C.trade.forEach(r=>{const m=stripped.match(r.re);if(m)out.push('buy/sell wording ("'+m[0]+'")')});
  C.advice.forEach(r=>{const m=t.match(r.re);if(m)out.push(r.label+' ("'+m[0]+'")')});
  C.target.forEach(r=>{const m=t.match(r.re);if(m)out.push(r.label+' ("'+m[0]+'")')});
  C.politics.forEach(r=>{const m=t.match(r.re);if(m)out.push('politics, '+r.label+' ("'+m[0]+'")')});
  C.banned.forEach(r=>{const m=t.match(r.re);if(m)out.push('banned phrase '+r.label)});
  C.never.forEach(r=>{if(r.re.test(t))out.push('voice: '+r.label)});
  return[...new Set(out)]}
const str=v=>typeof v==='string'&&v.trim().length>0;
const cut=(t,n)=>[...String(t||'')].slice(0,n).join('');
const abArm=s=>s&&s.ab_link_in_post===true?'post':'reply';
// Source names a post can use: source_name / source_names on the card, else each source's title lead (first word and full lead before ':' or '('),
// its x.com handle and its site name. Generic words (bitcoin, crypto, news...) and our own RP Terminal / @RPTIME don't count.
const GENERIC=new Set(['bitcoin','btc','ethereum','eth','crypto','link','news','the','api','home','www','app','app2','ir','etfs','data','rp','rpt','rptime','atenra','atenra-tech','github','markets','michael','exchange','public','press','daily','official','us','new','x','on']);
function sourceNames(s){const out=new Set(),add=n=>{n=String(n||'').trim();if(n.length>=3&&!GENERIC.has(n.toLowerCase())&&!/^rp\b|rp terminal/i.test(n))out.add(n)};
  [].concat(s.source_name||[],s.source_names||[]).forEach(add);if(s.source_name||s.source_names)return[...out];
  (s.sources||[]).forEach(x=>{const lead=String(x&&x.title||'').split(/[:(]/)[0].replace(/\s+on X$/i,'').trim(),w=lead.split(/\s+/);add(w[0]);if(lead.length<=40)add(lead);
    try{const u=new URL(x.url),h=u.hostname.replace(/^(www|api|app2?|ir|etfs|home|news)\./,'');if(/(^|\.)x\.com$|twitter\.com$/.test(u.hostname)){const hd=u.pathname.split('/')[1];if(hd&&!/^rptime$/i.test(hd))add(hd)}else{const pr=h.split('.');add(pr.length>2?pr[pr.length-3]:pr[0]);add(pr[0])}}catch(e){}});
  return[...out]}
function namesSource(text,s){const t=String(text||'').toLowerCase();return sourceNames(s).some(n=>{const q=n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('(^|[^a-z0-9])@?'+q+'([^a-z0-9]|$)').test(t)})}
// Supervisor ruling 30 Nov: "BREAKING:" only as the very first word of angle 1, only on a first-hand card (first_hand: true,
// taken straight from the primary source within minutes) that names its primary_source_url, never on a recap card.
const isRecap=s=>s.recap===true||/\b(recap|roundup|round-up|week in review|weekly wrap)\b/i.test(String(s.title||'')+' '+String(s.lane||''));
const breakingAllowed=s=>s.first_hand===true&&/^https:\/\//.test(String(s.primary_source_url||''))&&!isRecap(s);
// Primary source link: primary_source_url, else a source marked primary: true, else the lead source when the QC sources line names a primary.
function primaryUrl(s){const ok=u=>/^https:\/\/\S+$/.test(String(u||''));if(ok(s.primary_source_url))return s.primary_source_url;const src=Array.isArray(s.sources)?s.sources:[];
  const m=src.find(x=>x&&x.primary===true&&ok(x.url));if(m)return m.url;if(src[0]&&ok(src[0].url)&&/^\s*primary\b/i.test(String(s.qc&&s.qc.sources||'')))return src[0].url;return null}
// Hard number: an amount, price, percentage, multiple or count. Dates (Nov 27, 27 Nov), years and cashtags don't count.
const MON='(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
function hasFigure(t){t=String(t||'').replace(new RegExp('\\b'+MON+'\\.?\\s+\\d{1,2}(st|nd|rd|th)?\\b','gi'),' ').replace(new RegExp('\\b\\d{1,2}(st|nd|rd|th)?\\s+'+MON+'\\b','gi'),' ')
  .replace(/\b(19|20)\d\d\b/g,' ').replace(/\$[A-Za-z]+/g,' ');return/\d/.test(t)}
// Full card check. story = one story object of the refill JSON (Step 7 shape).
function validateCard(s,W){const err=[],add=(f,m)=>err.push({field:f,msg:m});s=s||{};
  if(!str(s.key))add('key','missing key');else if(!KEY_RE.test(s.key))add('key','key format ('+s.key+')');
  if(!str(s.title))add('title','missing title');
  // held: true keeps a card off the Post tab (supervisor, 10 Dec); a non-empty hold_reason is required so nobody has to guess why.
  if(s.held!==undefined&&typeof s.held!=='boolean')add('held','held must be true or false');
  if(s.held===true&&!str(s.hold_reason))add('hold_reason','held: true needs a hold_reason');
  const sc=s.score;if(!sc||typeof sc.total!=='number'||!isFinite(sc.total))add('score','missing score');
  else{if(sc.total<LIM.gate)add('score','score '+sc.total+'/10 is under the gate of '+LIM.gate);
    const parts=['fit','fresh','edge','proof','pull'].filter(k=>k in sc);
    if(parts.length&&parts.some(k=>![0,1,2].includes(sc[k])))add('score','score parts must be 0, 1 or 2');
    if(parts.length===5&&parts.reduce((a,k)=>a+sc[k],0)!==sc.total)add('score','score parts do not add up to the total')}
  const A=Array.isArray(s.angles)?s.angles:[];if(A.length!==3)add('angles','needs exactly 3 angles (has '+A.length+')');
  const q=!!(s.quote&&s.quote.url);
  const bOk=breakingAllowed(s);
  A.forEach((a,i)=>{const t=a&&a.text,f='angle'+(i+1);if(!str(t)){add(f,'empty');return}const n=xLen(t);
    if(i===0){if(n>LIM.angle1)add(f,n+' characters, over '+LIM.angle1);const h=xLen(hookOf(t));if(h>LIM.hook)add(f,'hook ends at '+h+', past '+LIM.hook)}
    else{const lim=q?LIM.angleQuote:LIM.angle;if(n>lim)add(f,n+' characters, over '+lim+(q?' (quote post)':''))}
    lintPost(t,W,{breakingOk:i===0&&bOk}).forEach(m=>add(f,m))});
  if(/\bBREAKING\b/.test(A[0]&&A[0].text||'')&&!bOk)add('angle1',isRecap(s)?'BREAKING on a recap card':'BREAKING needs first_hand: true and a primary_source_url');
  if(!A.some(a=>a&&hasFigure(a.text)))add('angles','no hard number in any angle');
  else if(A[0]&&str(A[0].text)&&!hasFigure(cut(A[0].text,LIM.hook)))add('angle1','no hard number in the first 280 characters');
  // Source rule (supervisor, 30 Nov): the post names the source in words; primary_source_url goes in the reply (the first reply under the post).
  // A/B test for two weeks: ab_link_in_post: true puts the link in angle 1 instead.
  const arm=abArm(s),pu=String(s.primary_source_url||'');
  if(!/^https:\/\/\S+$/.test(pu))add('sources','no primary_source_url');
  if(A[0]&&str(A[0].text)&&!namesSource(A[0].text,s))add('angle1','does not name the source in words');
  A.forEach((a,i)=>{const t=a&&a.text||'';if(!/https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(com|org|io|gov|co|net|uk|xyz)\/\S/i.test(t))return;
    if(arm==='post'&&i===0)return;add('angle'+(i+1),arm==='post'?'link in angle '+(i+1)+' (the A/B link-in-post arm allows it in angle 1 only)':'link in the post (the source link goes in the first reply)')});
  if(/^https:\/\//.test(pu)){if(arm==='post'){if(!String(A[0]&&A[0].text||'').includes(pu)&&!String(s.reply||'').includes(pu))add('sources','link-in-post arm: primary_source_url is not in angle 1')}
    else if(!String(s.reply||'').includes(pu))add('reply','primary_source_url is not in the reply')}
  const v=s.visual||{};if(!str(v.img))add('image','no chart image attached');
  if(str(s.header))lintPost(s.header,W).forEach(m=>add('header',m));// the TYPEFORGE image headline follows the same word rules as the post text
  if(!str(s.reply))add('reply','missing reply');else{const n=xLen(s.reply);if(n>LIM.reply)add('reply',n+' characters, over '+LIM.reply);lintPost(s.reply,W).forEach(m=>add('reply',m))}
  const src=Array.isArray(s.sources)?s.sources:[];if(!src.length)add('sources','no source');
  src.forEach((x,i)=>{if(!x||!str(x.url)||!/^https:\/\//.test(x.url))add('sources','source '+(i+1)+' has no https link');if(!x||!str(x.title))add('sources','source '+(i+1)+' has no title')});
  if(q&&!/^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/[0-9]+$/.test(s.quote.url))add('quote','quote link is not an x.com status link');
  const qc=s.qc;if(!qc||typeof qc!=='object')add('qc','missing QC record');
  else{['numbers','narrative','sources'].forEach(k=>{if(!str(qc[k]))add('qc','missing QC field: '+k)});if(!Array.isArray(qc.flags))add('qc','missing QC field: flags')}
  return{ok:!err.length,errors:err,checks:checks(s,err),signature:signature(s,err),arm:abArm(s)}}
// QC checklist shown on the card. ok / warn / fail per line; voice is the automatic voice lint above.
function checks(s,err){const qc=s.qc||{},n=(s.sources||[]).filter(x=>x&&/^https:\/\//.test(x.url||'')).length;
  const has=f=>err.some(e=>e.field===f||e.msg.includes(f));
  const voiceErr=err.filter(e=>/^(angle|reply|header)/.test(e.field)&&!/characters|hook|empty|missing/.test(e.msg));
  return[
    {k:'numbers',label:'Numbers vs two sources',st:!str(qc.numbers)?'fail':n>=2?'ok':'warn',note:str(qc.numbers)?qc.numbers:'—',meta:n+' source'+(n===1?'':'s')},
    {k:'narrative',label:'Narrative',st:str(qc.narrative)?'ok':'fail',note:str(qc.narrative)?qc.narrative:'—'},
    {k:'sources',label:'Sources',st:str(qc.sources)&&n?'ok':'fail',note:str(qc.sources)?qc.sources:'—'},
    {k:'voice',label:'Voice',st:voiceErr.length?'fail':'ok',note:voiceErr.length?voiceErr.map(e=>e.field+': '+e.msg).join('; '):'No dashes, hashtags, emojis, BREAKING, regional content, politics, targets, buy/sell or never-used phrases'}]}
// Signature checklist, labels from CNG's "@RPTIME growth and signature style" (30 Nov): shown on every card.
function signature(s,err){const A=s.angles||[],a1=String(A[0]&&A[0].text||''),arm=abArm(s),pu=String(s.primary_source_url||''),has=re=>err.some(e=>re.test(e.field+': '+e.msg));
  const tags=(a1.match(/(^|\s)\$[A-Za-z]{2,10}\b/g)||[]).map(x=>x.trim().toUpperCase()),nt=new Set(tags).size;
  return[
   {k:'number',label:'1. One hard number, first line where possible',st:hasFigure(cut(a1,LIM.hook))?'ok':'fail'},
   {k:'source',label:arm==='post'?'2. Primary source named; link in the post (A/B arm)':'2. Primary source named; link in the first reply',st:has(/source in words|primary_source_url|link in/)?'fail':'ok',note:pu||'—'},
   {k:'chart',label:'3. Chart on the locked @RPTIME template, 1080x1350',st:s.visual&&s.visual.img?'ok':'fail'},
   {k:'tag',label:'4. One cashtag; no hashtags, emojis, flags or dashes',st:has(/hashtag|emoji|dash/)?'fail':nt===1?'ok':'warn',note:nt===1?tags[0]:nt?nt+' cashtags in angle 1: '+[...new Set(tags)].join(' '):'No cashtag in angle 1'},
   {k:'breaking',label:'5. BREAKING: only first-hand, first word, never a recap',st:has(/BREAKING/)?'fail':'ok',note:/^BREAKING:/.test(a1)?'Used (first-hand card)':'Not used'}]}
// Flags: "check before posting" (red) and notes (grey). Falls back to the CHECK BEFORE POSTING / NOTE prefixes in qc.flags.
function flagsOf(s){const qc=s&&s.qc||{};if(Array.isArray(qc.flags_check)||Array.isArray(qc.flags_notes))return{check:qc.flags_check||[],notes:qc.flags_notes||[]};
  const check=[],notes=[];(qc.flags||[]).forEach(f=>{const t=String(f);if(/^NOTE:\s*/i.test(t))notes.push(t.replace(/^NOTE:\s*/i,''));else check.push(t.replace(/^CHECK BEFORE POSTING:\s*/i,''))});return{check,notes}}
// 72h repeat check (blueprint step 3): same key, a shared source link, or title word overlap >= 0.5 with a same-topic story.
const words=t=>new Set(String(t||'').toLowerCase().replace(/[^a-z0-9$ ]/g,' ').split(/\s+/).filter(w=>w.length>2));
function overlap(a,b){const A=words(a),B=words(b);if(!A.size||!B.size)return 0;let n=0;A.forEach(w=>{if(B.has(w))n++});return n/Math.min(A.size,B.size)}
function repeatCheck(card,others,now){const H=72*3600e3,out=[];
  (others||[]).forEach(o=>{if(!o||o.id===card.id)return;const t=o.at||0;if(now&&t&&now-t>H)return;const mark=String(o.id||'').startsWith('mark:');if(mark&&o.story&&o.story.key===card.story.key)return;if(!mark&&t&&card.at&&t>=card.at)return;
    const s=card.story,os=o.story||{};
    if(os.key&&os.key===s.key)out.push({key:os.key,why:'same event key'});
    else if((s.sources||[]).some(x=>(os.sources||[]).some(y=>y.url&&y.url===x.url)))out.push({key:os.key,why:'shares a source link'});
    else if(os.topic===s.topic&&overlap(os.title,s.title)>=0.5)out.push({key:os.key,why:'title overlap'})});
  return out}
return{LIM,KEY_RE,xLen,hookOf,lintPost,validateCard,flagsOf,repeatCheck,overlap,hasFigure,primaryUrl,breakingAllowed,isRecap,abArm,sourceNames,namesSource,signature}});
