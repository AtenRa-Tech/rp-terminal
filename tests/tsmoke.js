// Post-deploy smoke test. Usage: node tests/tsmoke.js https://atenra-tech.github.io/rp-terminal/
// Every tab renders, no page errors / app console errors, india.json serves no content (no 2xx), each data file is under its age limit.
const p=require('puppeteer-core');const URL=(process.argv[2]||'https://atenra-tech.github.io/rp-terminal/').replace(/\/?$/,'/');
const MONTHLY_DAYS=require('../shared/freshness.json').monthly_days,H10_DAYS=require('../shared/freshness.json').h10_days,monthlyOk=a=>a<=MONTHLY_DAYS;
// 30 Nov: every served-file fetch retries 5xx and network errors (3 tries, 8s wait). 2xx and 4xx return at once.
// Pages returned a one-off 503 for data/market.json in run 46379074746 and tripped a needless rollback. get(u) -> {status,ok} (throws on network error).
const getRetry=async(get,u,tries=3,wait=8000)=>{let r={ok:false,status:0};for(let i=0;i<tries;i++){try{r=await get(u);if(r.status&&r.status<500)return r}catch(e){r={ok:false,status:0}}if(i<tries-1&&wait)await new Promise(res=>setTimeout(res,wait))}return r};
// 7 Dec: pg.goto on index.html retries 5xx and navigation/network errors (3 tries, 8s wait). 2xx continues; 4xx fails at once (no retry).
// goto(u) -> Response-like {status()} or {status}, or throws. After 3 failed 5xx/network tries, the last error is thrown (or a 5xx response is returned for the caller to fail).
const gotoRetry=async(goto,u,tries=3,wait=8000)=>{let last=null,err=null;for(let i=0;i<tries;i++){err=null;try{last=await goto(u);const st=last&&(typeof last.status==='function'?last.status():last.status);if(st&&st<500)return last}catch(e){err=e;last=null}if(i<tries-1&&wait)await new Promise(res=>setTimeout(res,wait))}if(err)throw err;return last};
// 11 Nov: no-India guard. Pages sometimes answers a missing file with 503 before 404, so only content (any 2xx) fails; a 5xx or a network
// error is retried via getRetry (3 retries = 4 attempts, 1.5s wait); anything that never returns 2xx is absent.
const absent=async(get,u,tries=3,wait=1500)=>{const r=await getRetry(get,u,tries+1,wait),st=r.status||0;return{absent:!(st>=200&&st<300),status:st}};
module.exports={MONTHLY_DAYS,H10_DAYS,monthlyOk,absent,getRetry,gotoRetry};
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,400):''));if(!c)F.push(n)};
// bizDays = NYSE trading days after the observation date, up to and including today (UTC): ONE calendar shared/nyse.js (also inlined in index.html for the ETF line, Python twin scripts/nyse.py for the stale alarm).
// etfFresh: each fund (btc, eth) is judged on its own last complete day; pass only if EVERY fund is <= 2 NYSE trading days (the older date decides). Same rule as runs_log.py / data_age.py.
const NYSE=require('../shared/nyse.js'),DAY=864e5,now=Date.now(),bizDays=(t,n=now)=>NYSE.bizDays(t,n),etfLast=(E,a)=>NYSE.etfLast(E,a);
const etfFresh=(E,n=now)=>{const L=etfLast(E),lim=2,fund=a=>{const f=L.funds[a];if(!f||!f.last)return{last:null,held:f?f.held:null,biz:null,ok:false};const biz=bizDays(Date.parse(f.last+'T00:00:00Z'),n);return{last:f.last,held:f.held,biz,ok:biz<=lim}};
 const funds={btc:fund('btc'),eth:fund('eth')};return{last:L.last,held:L.held,biz:L.last?bizDays(Date.parse(L.last+'T00:00:00Z'),n):null,pass:funds.btc.ok&&funds.eth.ok,funds}};
// 25 Nov ruling: SP500 is judged like the ETF, in NYSE trading days after its last_date through today (UTC), limit shared/freshness.json sp500_trading_days (3); not 5 calendar days. Same rule as runs_log.py / data_age.py / the app.
const SP500_DAYS=require('../shared/freshness.json').sp500_trading_days,sp500Fresh=(last,n=now)=>{const biz=last?bizDays(Date.parse(String(last).slice(0,10)+'T00:00:00Z'),n):null;return{last:last||null,biz,limit:SP500_DAYS,ok:biz!=null&&biz<=SP500_DAYS}};
Object.assign(module.exports,{bizDays,etfLast,etfFresh,NYSE,sp500Fresh,SP500_DAYS});
{const T=x=>Date.parse(x);const c=[[T('2026-10-05'),T('2026-10-07T10:30:00Z'),2],[T('2026-10-05'),T('2026-10-07T23:59:00Z'),2],[T('2026-10-05'),T('2026-10-08T00:01:00Z'),3],[T('2026-10-02'),T('2026-10-05T12:00:00Z'),1],[T('2026-10-02'),T('2026-10-04T12:00:00Z'),0]].map(([a,b,w])=>[bizDays(a,b),w]);ok(c.every(([g,w])=>g===w),'bizDays counts weekdays after the date through today (Fri->Mon=1, Mon->Wed=2)',c)}
if(require.main===module)(async()=>{
 const g=async u=>{const r=await fetch(URL+u+'?v='+now,{cache:'no-store'});return r};
 {const a=await absent(g,'india.json'),b=await absent(g,'data/india.json');ok(a.absent&&b.absent,'india.json and data/india.json serve no content (no 2xx; 5xx retried)',[a,b])}
 const J={},RAW={};for(const n of ['derivs','market','etf','macro','calendar']){const r=await getRetry(g,'data/'+n+'.json');ok(r.ok,`data/${n}.json served`,r.status);if(r.ok){RAW[n]=Buffer.from(await r.arrayBuffer());try{J[n]=JSON.parse(RAW[n].toString('utf8'))}catch(e){ok(false,`data/${n}.json is JSON`,String(e))}}}
 const h=u=>(now-Date.parse(u))/36e5;
 if(J.derivs)ok(h(J.derivs.updated)<=36,'derivs.json under 36h',J.derivs.updated);if(J.market)ok(h(J.market.updated)<=36,'market.json under 36h',J.market.updated);
 // each fund's last COMPLETE day (newest non-pending row); a held-back pending row is not published. Fails if EITHER fund is past 2 NYSE trading days. Same rule as the stale alarm (runs_log.py / data_age.py).
 if(J.etf){const f=etfFresh(J.etf);ok(f.pass,'etf.json each fund last complete day within 2 NYSE trading days',f)}
 if(J.macro){const S=J.macro.series,age=id=>S[id]?(now-Date.parse(S[id].last_date+'T00:00:00Z'))/DAY:Infinity,lim={daily:['DGS10','DGS2','DFII10','T10Y2Y'],fx:['DEXUSEU','DEXJPUS','DEXCHUS','DTWEXBGS'],weekly:['WALCL','WDTGAL','WTREGEN'],monthly:['M2SL']};
  /* daily Fed series are checked in-page below with the app's FEDD limit and usBizDays (one shared limit) */
  /* H.10 FX: daily values published weekly (Monday ~21:15 UTC, through the prior Friday; Tuesday after a Monday holiday), so a Friday value is legitimately up to ~11 days old just before the next release */lim.fx.forEach(id=>ok(age(id)<=H10_DAYS,`macro ${id} within ${H10_DAYS} days (H.10 weekly release)`,S[id]?.last_date));lim.weekly.forEach(id=>ok(age(id)<=12,`macro ${id} within 12 days`,S[id]?.last_date));
  {const f=sp500Fresh(S.SP500&&S.SP500.last_date);ok(f.ok,`macro SP500 within ${SP500_DAYS} NYSE trading days`,f)}
  lim.monthly.forEach(id=>ok(monthlyOk(age(id)),`macro ${id} within ${MONTHLY_DAYS} days of month start`,S[id]?.last_date))}
 const b=await require('../qa/_launch.js').launchRetry(o=>p.launch(o),{executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});/* 24 Nov: one launch retry, longer timeout (run 44847233870) */const pg=await b.newPage();await pg.setViewport({width:412,height:915});
 const errs=[];pg.on('pageerror',e=>errs.push('pageerror '+e.message));pg.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|net::ERR|CORS|status of 4\d\d|status of 5\d\d/.test(m.text()))errs.push('console '+m.text())});
 const gr=await gotoRetry(u=>pg.goto(u,{waitUntil:'domcontentloaded',timeout:60000}),URL+'?v='+now);const gst=gr&&(typeof gr.status==='function'?gr.status():gr.status);ok(gst&&gst>=200&&gst<300,`index.html loaded (${gst||0})`,gst);if(!(gst&&gst>=200&&gst<300)){await b.close();writeOut(F,RAW);console.log('\nSMOKE FAILS:',F.length,JSON.stringify(F));process.exit(1)}
 await new Promise(r=>setTimeout(r,8000));
 for(const t of ['today','markets','chart','signals','macro','news','studio']){await pg.evaluate(t=>tab(t),t);await new Promise(r=>setTimeout(r,t==='signals'||t==='macro'?12000:5000));
  const r=await pg.evaluate(t=>{const s=document.getElementById('s-'+t);return s?{vis:s.classList.contains('on'),len:s.innerText.trim().length}:null},t);ok(r&&r.vis&&r.len>40,`tab ${t} renders`,r)}
 const fed=await pg.evaluate(()=>{const T=x=>Date.parse(x);if(typeof usBizDays!=='function'||!window.FEDD&&typeof FEDD==='undefined')return{err:'app lacks FEDD/usBizDays'};
  const cases=[['2026-10-05','2026-10-07T10:30:00Z',2],['2026-10-05','2026-10-07T23:59:00Z',2],['2026-10-05','2026-10-08T00:01:00Z',3],['2026-10-02','2026-10-05T12:00:00Z',1],['2026-10-09','2026-10-13T12:00:00Z',1],['2026-10-09','2026-10-14T12:00:00Z',2],['2026-11-10','2026-11-12T12:00:00Z',1],['2026-12-24','2026-12-28T12:00:00Z',1]].map(([a,b,w])=>[a,b,usBizDays(a,T(b)),w]);
  const S=MAC.M?.series||{};return{lim:FEDD.lim,cases,rows:FEDD.ids.map(id=>({id,last:S[id]?.last_date,bd:S[id]?usBizDays(S[id].last_date):null,st:fresh(id).st})),sp:(()=>{const f=fresh('SP500');return{lim:typeof NYSED!=='undefined'?NYSED.lim:null,bd:f.bd,unit:f.unit,st:f.st}})()}});
 if(fed.err)ok(false,fed.err);else{ok(fed.cases.every(c=>c[2]===c[3]),'usBizDays: Mon 5 Oct->Wed 7 Oct = 2; Columbus Day 12 Oct and Veterans Day 11 Nov skipped',fed.cases);
  fed.rows.forEach(r=>ok(r.last&&r.bd<=fed.lim&&!r.st,`macro ${r.id} within ${fed.lim} US business days (app limit, card not stale)`,r));
  ok(fed.sp.lim===SP500_DAYS&&fed.sp.unit==='NYSE trading days'&&fed.sp.bd!=null&&fed.sp.bd<=SP500_DAYS&&!fed.sp.st,`macro SP500 app limit = ${SP500_DAYS} NYSE trading days, card not stale`,fed.sp)}
 ok(!errs.length,'no page errors or app console errors',errs);await b.close();
 writeOut(F,RAW);console.log('\nSMOKE FAILS:',F.length,JSON.stringify(F));process.exit(F.length?1:0)})().catch(e=>{console.error(e);process.exit(1)});
// Narrow no-rollback ruling (12 Nov): with SMOKE_OUT=<dir>, a completed run writes <dir>/summary.json {complete, fails:[{name, fresh, file}]} and the exact
// bytes of every data file it judged (<dir>/data/<file>.json). fresh=true + file only for a data-age check; everything else is fresh=false.
// .github/scripts/stale_only.py reads it: rollback is skipped only when every fail is fresh AND each stale file is byte-identical to pre-deploy live.
// A crash (no summary, or complete:false) always rolls back.
function freshFile(name){const R=[[/^derivs\.json under \d+h$/,'derivs.json'],[/^market\.json under \d+h$/,'market.json'],[/^etf\.json .*\bwithin /,'etf.json'],[/^macro [A-Z0-9]+ within /,'macro.json']];for(const [re,f] of R)if(re.test(name))return f;return null}
function classify(F){return F.map(name=>{const file=freshFile(name);return{name,fresh:!!file,file}})}
function writeOut(F,RAW){const D=process.env.SMOKE_OUT;if(!D)return;const fs=require('fs'),path=require('path');fs.mkdirSync(path.join(D,'data'),{recursive:true});
 for(const [n,b] of Object.entries(RAW||{}))fs.writeFileSync(path.join(D,'data',n+'.json'),b);
 fs.writeFileSync(path.join(D,'summary.json'),JSON.stringify({complete:true,url:URL,fails:classify(F)},null,1))}
Object.assign(module.exports,{freshFile,classify,writeOut});

