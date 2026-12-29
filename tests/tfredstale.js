// tfredstale.js (19 Dec supervisor ruling): a macro series listed in macro.json "failed" (FRED 403 / timeout, previous value kept)
// is NOT stale while the kept value is inside its date freshness window; it IS stale once the kept value is past that window, or has no
// valid value/date. The failed list stays in the file and is still reported (macHealth "failed: ..."). Smoke reads the same fresh().st
// (tests/tsmoke.js), so the same verdict decides whether smoke fails. URL=... node tests/tfredstale.js
const p=require('puppeteer-core');const URL=process.env.URL||'http://localhost:8765/index.html';
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,700):''));if(!c)F.push(n)};
(async()=>{
 const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});const pg=await b.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
 await pg.waitForFunction(()=>{try{return MAC.M&&MAC.M.series&&MAC.M.series.T10Y2Y}catch(e){return false}},{timeout:150000}).catch(()=>{});await new Promise(r=>setTimeout(r,3000));
 const r=await pg.evaluate(()=>{
  const NOW='2026-12-19T09:30:00Z',real=Date.now;Date.now=()=>Date.parse(NOW);
  const FAILED9=['M2SL','DEXUSEU','DEXJPUS','DEXCHUS','WTREGEN','WDTGAL','RRPONTSYD','T10Y2Y','SP500'];
  // kept values as on main at 19 Dec 05:34Z
  const KEPT={M2SL:'2026-10-01',DEXUSEU:'2026-12-11',DEXJPUS:'2026-12-11',DEXCHUS:'2026-12-11',WTREGEN:'2026-12-16',WDTGAL:'2026-12-16',RRPONTSYD:'2026-12-18',T10Y2Y:'2026-12-18',SP500:'2026-12-17',DGS10:'2026-12-17',DGS2:'2026-12-17',DFII10:'2026-12-17',DTWEXBGS:'2026-12-11',WALCL:'2026-12-16'};
  // kept values clearly past each window
  const OLD={M2SL:'2026-06-01',DEXUSEU:'2026-11-20',DEXJPUS:'2026-11-20',DEXCHUS:'2026-11-20',WTREGEN:'2026-11-25',WDTGAL:'2026-11-25',RRPONTSYD:'2026-12-10',T10Y2Y:'2026-12-11',SP500:'2026-12-10',DGS10:'2026-12-11',DGS2:'2026-12-11',DFII10:'2026-12-11',DTWEXBGS:'2026-11-20',WALCL:'2026-11-25'};
  const mk=(dates,failed)=>({...MAC.M,failed:failed.map(id=>({id,error:'HTTP Error 403: Forbidden'})),series:Object.fromEntries(Object.entries(MAC.M.series).map(([id,s])=>[id,dates[id]?{...s,last_date:dates[id],stale_copy:failed.includes(id)}:s]))});
  const o={};
  try{
   const A=mk(KEPT,FAILED9);o.a={};for(const id of Object.keys(KEPT)){const f=fresh(id,A);o.a[id]={st:f.st,failed:f.failed,last:f.last}}
   o.aFailedKept=JSON.stringify(A.failed.map(x=>x.id))===JSON.stringify(FAILED9);
   o.aHealth=macHealth(A,'test');
   const Bm=mk(OLD,FAILED9);o.b={};for(const id of Object.keys(OLD)){const f=fresh(id,Bm);o.b[id]={st:f.st,over:f.over,failed:f.failed}}
   const C=mk(OLD,[]);o.c={};for(const id of Object.keys(OLD))o.c[id]=fresh(id,C).st;
   // no valid value / date -> stale even when not in failed
   const D=mk(KEPT,[]);D.series={...D.series,T10Y2Y:{...D.series.T10Y2Y,last_date:null},SP500:{...D.series.SP500,points:[]}};
   o.nodate={t:fresh('T10Y2Y',D).st,s:fresh('SP500',D).st,missing:fresh('NOPE',D).st};
   // rendered Macro tiles: stale badge on the T10Y2Y / SP500 tiles
   const badge=M=>{const h=macTiles(M);const d=document.createElement('div');d.innerHTML=h;const out={};for(const t of d.querySelectorAll('.stat')){const k=t.querySelector('.k');out[k.childNodes[0].textContent.trim()]=/stale/.test(k.textContent)}return out};
   o.tilesA=badge(A);o.tilesB=badge(Bm);
   // smoke's own read of fresh().st (tests/tsmoke.js fed check)
   const smoke=M=>({fed:FEDD.ids.map(id=>fresh(id,M).st),sp:fresh('SP500',M).st});
   o.smokeA=smoke(A);o.smokeB=smoke(Bm);
   // Global M2 tile: failed M2 component fetch alone is not stale; a stale component is
   const G1={...A,global_m2:{...A.global_m2,stale_components:[]}},G2={...A,global_m2:{...A.global_m2,stale_components:['US']}};
   const G0={...G1,failed:[]};
   o.gm2={failed:badge(G1)['Global M2'],noFailed:badge(G0)['Global M2'],staleComp:badge(G2)['Global M2'],last:A.global_m2.last_date,ageDays:(Date.now()-Date.parse(A.global_m2.last_date))/864e5};
  }finally{Date.now=real}
  return o});
 const ids=Object.keys(r.a||{});
 ok(ids.length===14&&ids.every(id=>r.a[id].st===false),'(a) failed fetch + kept value inside its freshness window: no series is stale',r.a);
 ok(['T10Y2Y','SP500','M2SL','RRPONTSYD'].every(id=>r.a[id].failed===true),'failed flag is still reported on the series (metadata kept for logging)',r.a);
 ok(r.aFailedKept&&/failed: M2SL, DEXUSEU/.test(r.aHealth),'macro.json failed list kept and shown in the Macro health line',r.aHealth);
 ok(r.tilesA['2s10s spread']===false&&r.tilesA['S&P 500']===false&&r.tilesA['US M2']===false,'(a) rendered tiles (2s10s, S&P 500, US M2) carry no stale badge',r.tilesA);
 ok(r.smokeA.fed.every(x=>x===false)&&r.smokeA.sp===false,'(a) smoke stale check (fresh().st for DGS10/DGS2/DFII10/T10Y2Y/SP500) passes',r.smokeA);
 ok(ids.every(id=>r.b[id].st===true&&r.b[id].over===true),'(b) kept value past its freshness window: every series is stale',r.b);
 ok(ids.every(id=>r.c[id]===true),'(b) same past-window values without any failed entry: still stale (window alone decides)',r.c);
 ok(r.tilesB['S&P 500']===true&&r.tilesB['US 10Y yield']===true,'(b) rendered tiles (S&P 500, US 10Y yield) show the stale badge',r.tilesB);
 ok(r.smokeB.fed.some(x=>x===true)&&r.smokeB.sp===true,'(b) smoke stale check catches the past-window values',r.smokeB);
 ok(r.nodate.t&&r.nodate.s&&r.nodate.missing,'missing/invalid date, empty points or missing series: stale',r.nodate);
 ok(r.gm2.failed===r.gm2.noFailed&&(r.gm2.ageDays>100||r.gm2.failed===false)&&r.gm2.staleComp===true,'Global M2 tile: failed M2 fetch alone does not change the stale verdict (same as no failed entry); a stale component still marks it stale',r.gm2);
 ok(!errs.length,'no page errors',errs.slice(0,3));await b.close();console.log('\nFAILS:',F.length,JSON.stringify(F));process.exit(F.length?1:0)})().catch(e=>{console.error(e);process.exit(1)});
