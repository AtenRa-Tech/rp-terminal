// Card presence (ruling 14 Oct 20:20 IST, blocking): every signal card the app knows must be either live in SIG
// or listed in SIGSTALE with stale:true and a staleWhy. A card that vanishes from both fails.
// Known cards = union of SIGT keys (titles registered by the app) and the 16-card list from 7 Oct.
// Usage: node qa/card-presence.js [URL]. Exit 1 = block.
const {chromium}=require('playwright-core');
const QL=require('./_load.js'); // shared page loader: waits for the app ready signal, not for network idle (11 Nov)
const URL=process.argv[2]||'https://atenra-tech.github.io/rp-terminal/';
// Rarity-gated cards (buildSignals returns null unless the reading is a >=30-day extreme): rv7/rv30 for BTC/ETH/LINK and linkbtc.
// Their absence is by design, so they are not required.
const GATED=/^(rv\d+(BTC|ETH|LINK)|linkbtc)$/;
const BASE=['mayer','rainbow','ethbtc','2y','wrsi','fundBTC','hash','halv','gold','pi','dd','stable','fundETH','oicapBTC','oicapETH'];
const SIG_MS=+process.env.QA_SIG_MS||30000;
// Safe in the page (a `let SIG` still in the temporal dead zone would make bare `typeof SIG` throw).
const sigThere=()=>{try{return typeof SIG!=='undefined'}catch(e){return false}};
// 16 Dec (supervisor ruling, runs 49536381664 / 49611052259): one transient miss must not roll the site back. If the first look finds a card missing, wait
// QA_CARD_RETRY_MS (default 60 s) and look again on a FRESH browser and page load; it passes only if the retry is clean. A card gone on both looks still FAILS.
// A stale placeholder in SIGSTALE (stale:true + staleWhy) counts as present, so the retry is for a card that vanished, not for a stale one.
const RETRY_MS=process.env.QA_CARD_RETRY_MS!==undefined&&process.env.QA_CARD_RETRY_MS!==''?+process.env.QA_CARD_RETRY_MS:60000;
async function look(){const b=await require('./_launch.js').launchRetry(o=>chromium.launch(o),{executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});/* 24 Nov: one launch retry (live smoke step) */const p=await b.newPage({viewport:{width:412,height:915}});
const cons=[];p.on('pageerror',e=>cons.push(String(e&&e.message||e)));p.on('console',m=>{if(m.type()==='error')cons.push(m.text())});
const u=URL+(URL.includes('?')?'&':'?')+'v='+Date.now();
await QL.open(p,u);
// 7 Dec (run 47765175528): live smoke had already passed (SMOKE FAILS: 0) then card-presence evaluated (SIG||[]) and
// crashed with ReferenceError: SIG is not defined (exit 2), which rolled the site back. Wait for typeof SIG!=='undefined'
// (bounded, one retry). On a real absence, print the page's collected console errors and exit 1; do not crash.
const waitSig=()=>p.waitForFunction(sigThere,undefined,{timeout:SIG_MS,polling:250}).then(()=>true).catch(()=>false);
if(!(await waitSig())){console.error(`card-presence: SIG not defined after ${SIG_MS/1000}s, retrying once`);
 if(!(await waitSig())){console.error('card-presence: SIG is not defined on the page');console.error('page console errors:');
  if(cons.length)cons.forEach(x=>console.error(x));else console.error('(none collected)');await b.close();process.exit(1)}}
const r=await p.evaluate(()=>({sig:(typeof SIG!=='undefined'&&SIG?SIG:[]).map(c=>c.id),stale:(typeof SIGSTALE!=='undefined'&&Array.isArray(SIGSTALE)?SIGSTALE:[]).map(c=>({id:c.id,stale:c.stale,why:c.staleWhy})),sigt:typeof SIGT!=='undefined'?Object.keys(SIGT):[]}));await b.close();
return r}
function judge(r){const known=[...new Set([...BASE,...r.sigt])].filter(id=>!GATED.test(id)),f=[];
for(const id of known){const st=r.stale.find(s=>s.id===id);if(r.sig.includes(id)){if(st)f.push(id+': in both SIG and SIGSTALE');continue}
 if(!st)f.push(id+': missing from SIG and SIGSTALE (vanished with no stale notice)');else{if(st.stale!==true)f.push(id+': in SIGSTALE without stale:true');if(!st.why)f.push(id+': in SIGSTALE with empty staleWhy')}}
return{known,f}}
const sum=(r,j)=>'card presence: '+j.known.length+' known cards, '+r.sig.length+' live, '+r.stale.length+' stale, '+j.f.length+' failures';
(async()=>{let r=await look(),j=judge(r);
if(j.f.length&&RETRY_MS>=0){console.log('attempt 1: '+sum(r,j)+': '+j.f.join('; '));
 console.log('card presence: retrying once after '+RETRY_MS/1000+'s on a fresh page load');await new Promise(z=>setTimeout(z,RETRY_MS));r=await look();j=judge(r);
 console.log(j.f.length?'card presence: attempt 2 also failed':'card presence: attempt 2 passed (attempt 1 had a transient miss)')}
console.log(sum(r,j));j.f.forEach(x=>console.log('FAIL '+x));process.exit(j.f.length?1:0)})().catch(e=>{console.error(e);process.exit(2)});
