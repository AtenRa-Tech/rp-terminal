// tahr999.js: AHR999 chart (17 Dec). Checks the hourly job's math (1-day blockchain.info date shift, geometric 200-day cost, formula),
// the locked checkpoints, the chart card on the Chart tab (1Y/4Y/All, caption), and the clean "AHR999 data pending" state when
// data/ahr999.json is missing. URL=... node tests/tahr999.js
const p=require('puppeteer-core'),fs=require('fs'),path=require('path'),cp=require('child_process');
const URL=process.env.URL||'http://localhost:8765/index.html',ROOT=path.join(__dirname,'..');
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,600):''));if(!c)F.push(n)};
const CAP='The growth curve was fitted to early data, so readings tend to run lower each cycle.';
const pySrc=`
import sys, json, math, datetime as dt
sys.path.insert(0, ${JSON.stringify(path.join(ROOT,'scripts'))})
import fetch_ahr999 as A
o = {}
raw = [{"x": 1299283200, "y": 0.93}, {"x": 1230940800, "y": 0.0}, {"x": 1796774400, "y": 47253.44}]
sh = A.shift_blockchain(raw)
o["shift"] = sorted([d.isoformat(), v] for d, v in sh.items())
b = A.load_baseline()
o["baseline"] = [min(b).isoformat(), max(b).isoformat(), len(b)]
o["geo_const"] = math.exp(sum(math.log(5.0) for _ in range(200))/200)
s = {dt.date(2020,1,1)+dt.timedelta(days=i): float(i+1) for i in range(250)}
r = A.compute(s)
g = math.exp(sum(math.log(float(k)) for k in range(1,201))/200)
o["geo"] = [r["dca200"][0], round(g,2), r["price"][0], len(r["t"])]
d0 = dt.date(2020,1,1)+dt.timedelta(days=199)
gr = 10 ** (5.84*math.log10((d0-A.GENESIS).days)-17.01)
o["formula"] = [r["ahr"][0], round(200/g*200/gr, 4)]
U = dt.timezone.utc
o["finished"] = [A.last_finished_day(dt.datetime(2026,12,17,0,5,tzinfo=U)).isoformat(), A.last_finished_day(dt.datetime(2026,12,17,0,10,tzinfo=U)).isoformat(), A.last_finished_day(dt.datetime(2026,12,17,12,0,tzinfo=U)).isoformat()]
ser = dict(b); cb = {dt.date(2026,12,9): 50438.99, dt.date(2026,12,11): 46934.52}
ser, notes = A.append(ser, cb, dt.date(2026,12,12))
o["gap"] = [max(ser).isoformat(), notes]
print(json.dumps(o))
`;
const py=cp.spawnSync('python3',['-c',pySrc]);const pyo=py.status===0?JSON.parse(py.stdout.toString()):{err:py.stderr.toString().slice(-500)};
ok(!pyo.err,'job module imports',pyo.err);
if(!pyo.err){
 ok(JSON.stringify(pyo.shift)===JSON.stringify([["2011-03-04",0.93],["2026-12-08",47253.44]]),'1-day date shift: blockchain.info point dated D becomes the close of D-1, zero prices dropped',pyo.shift);
 ok(pyo.baseline[0]==='2010-08-17'&&pyo.baseline[1]==='2026-12-08'&&pyo.baseline[2]===5958,'baseline: 2010-08-17 to 2026-12-08, 5958 daily closes, no gaps',pyo.baseline);
 ok(Math.abs(pyo.geo_const-5)<1e-12&&pyo.geo[0]===pyo.geo[1]&&pyo.geo[2]===200&&pyo.geo[3]===51,'geometric mean of the last 200 closes (window includes the current day)',pyo.geo);
 ok(pyo.formula[0]===pyo.formula[1],'AHR999 = (price / dca200) * (price / growth)',pyo.formula);
 ok(JSON.stringify(pyo.finished)===JSON.stringify(['2026-12-15','2026-12-16','2026-12-16']),'finished candles only: before 00:10 UTC the just-closed day waits, the open candle is never used',pyo.finished);
 ok(pyo.gap[0]==='2026-12-09'&&/no Coinbase close/.test(pyo.gap[1].join()),'append stops at a missing day, nothing guessed',pyo.gap);
}
const base=JSON.parse(fs.readFileSync(path.join(ROOT,'scripts/ahr999_baseline.json'),'utf8'));
ok(Array.isArray(base.closes)&&base.closes.length>5900,'baseline committed outside data/ (scripts/ahr999_baseline.json)');
const allTracked=cp.spawnSync('git',['-C',ROOT,'ls-files']).stdout.toString().split('\n').filter(Boolean);
const baseTracked=allTracked.includes('scripts/ahr999_baseline.json'),baseInData=allTracked.filter(f=>f.startsWith('data/')&&/baseline/i.test(f)&&/ahr/i.test(f));
ok(baseTracked&&baseInData.length===0,'static AHR999 baseline (scripts/ahr999_baseline.json) is tracked outside data/, and no AHR999 baseline file is under data/',{baseTracked,baseInData});
const wf=fs.readFileSync(path.join(ROOT,'.github/workflows/data.yml'),'utf8');
ok(/python scripts\/fetch_ahr999\.py/.test(wf),'hourly data job runs scripts/fetch_ahr999.py');
ok(/group: pages/.test(wf),'pages concurrency group unchanged');
const H=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
ok(H.includes(CAP),'caption text present');
const a0=H.indexOf('id="ahrCard"');ok(!/harmonic/i.test(H.slice(a0,a0+1500)),'card has no harmonic switch');
// the series is rebuilt here from the committed baseline + a saved Coinbase tail (no network, no data/ file needed in CI)
const bser=cp.spawnSync('python3',['-c',`
import sys, json, datetime as dt
sys.path.insert(0, ${JSON.stringify(path.join(ROOT,'scripts'))})
import fetch_ahr999 as A
s = A.load_baseline()
cb = {dt.date.fromisoformat(d): float(v) for d, v in json.load(open(${JSON.stringify(path.join(__dirname,'fixtures/ahr999/coinbase_tail.json'))}))["closes"].items()}
s, notes = A.append(s, cb, A.last_finished_day(dt.datetime(2026,12,17,12,0,tzinfo=dt.timezone.utc)))
r = A.compute(s)
r.update({"schema": 1, "source": A.SOURCE, "method": "geometric", "last_ok": "2026-12-17T12:00:00Z", "last_close_date": max(s).isoformat(), "bands": [0.45, 1.2]})
print(json.dumps(r))
`]);
ok(bser.status===0,'series rebuilt offline from scripts/ahr999_baseline.json + saved Coinbase tail',bser.stderr.toString().slice(-400));
const local=bser.status===0?JSON.parse(bser.stdout.toString()):{t:[0],price:[0],dca200:[0],ahr:[0],bands:[]};
const f=t=>new Date(t*1000).toISOString().slice(0,10);
const i16=local.t.map(f).indexOf('2026-12-16');
ok(i16>=0&&local.ahr[i16]===0.1487&&local.price[i16]===43982.33&&local.dca200[i16]===68424.77,'16 Dec 2026 close: AHR999 0.1487, price 43982.33, dca200 68424.77',i16>=0&&[local.ahr[i16],local.price[i16],local.dca200[i16]]);
let mi=0;local.ahr.forEach((v,i)=>{if(v<local.ahr[mi])mi=i});
ok(f(local.t[mi])==='2026-12-05'&&local.ahr[mi]===0.1399,'all-time low 0.1399 on 5 Dec 2026',[f(local.t[mi]),local.ahr[mi]]);
ok(f(local.t[0])==='2011-03-04','first AHR999 day 4 Mar 2011',f(local.t[0]));
ok(JSON.stringify(local.bands)==='[0.45,1.2]'&&['t','price','dca200','ahr','source','last_ok','bands'].every(k=>k in local),'schema fields t, price, dca200, ahr, source, last_ok, bands [0.45, 1.2]',Object.keys(local));
(async()=>{const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
 const open=async(missing)=>{const pg=await b.newPage();await pg.setViewport({width:412,height:915});const errs=[];pg.on('pageerror',e=>errs.push(e.message));
  await pg.evaluateOnNewDocument(()=>{try{localStorage.removeItem('rpd_ahr999')}catch(e){}});
  await pg.setRequestInterception(true);pg.on('request',r=>{if(/\/data\/ahr999\.json/.test(r.url())){if(missing)return r.respond({status:404,contentType:'text/plain',body:'missing'});return r.respond({status:200,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify(local)})}r.continue()});
  await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
  await pg.waitForFunction(()=>window.RP_READY,{timeout:150000}).catch(()=>{});
  await pg.click('nav button[data-t=chart]');await pg.waitForFunction(()=>{const c=document.getElementById('ahrCard');return c&&c.dataset.state},{timeout:30000}).catch(()=>{});
  return {pg,errs}};
 {const {pg,errs}=await open(false);
  const r=await pg.evaluate(()=>{const c=document.getElementById('ahrCard'),s=document.getElementById('s-chart');return{inChart:!!(c&&s.contains(c)),state:c&&c.dataset.state,btns:[...document.querySelectorAll('#ahrRng button')].map(x=>x.textContent),cap:document.getElementById('ahrCap').textContent,asof:document.getElementById('ahrAsOf').textContent,now:document.getElementById('ahrNow').textContent,drawn:AHR999.drawn,cv:document.getElementById('ahrCv').width}});
  ok(r.inChart&&r.state==='ok','AHR999 card is on the Chart tab and drawn',r);
  ok(JSON.stringify(r.btns)===JSON.stringify(['1Y','4Y','All']),'range toggles 1Y, 4Y, All',r.btns);
  ok(r.cap===CAP,'caption under the panel',r.cap);
  ok(/As of 16 Dec 2026 daily close \(UTC\)/.test(r.asof)&&/USD/.test(r.asof)&&!/INR|\u20B9/.test(r.asof),'as of line: last daily close, UTC, USD',r.asof);
  ok(r.now==='AHR999 0.15','header shows the latest AHR999',r.now);
  ok(r.drawn&&r.drawn.range==='All'&&r.drawn.first==='2011-03-04'&&r.cv>0,'default range All starts 2011-03-04',r.drawn);
  const txt=await pg.evaluate(()=>document.getElementById('ahrCard').innerText);
  ok(!/\b(buy|sell|accumulat\w*|bottom)\b/i.test(txt),'no buy/sell/accumulate/bottom wording',txt);
  ok(!/[\u2013\u2014]/.test(txt),'no en or em dashes in the card',txt);
  for(const [k,days] of [['1Y',365],['4Y',1461]]){await pg.click(`#ahrRng button[data-ahr="${k}"]`);await new Promise(z=>setTimeout(z,300));
   const d=await pg.evaluate(()=>AHR999.drawn);const span=(Date.parse(d.last)-Date.parse(d.first))/864e5;
   ok(d.range===k&&span<=days&&span>=days-2&&d.last==='2026-12-16',`${k} toggle shows the last ${days} days`,d)}
  ok(errs.length===0,'no page errors with data',errs);
  await pg.close()}
 {const {pg,errs}=await open(true);
  const r=await pg.evaluate(()=>{const c=document.getElementById('ahrCard');return{state:c&&c.dataset.state,asof:document.getElementById('ahrAsOf').textContent,chart:!!document.getElementById('chart')}});
  ok(r.state==='pending'&&r.asof==='AHR999 data pending','missing data/ahr999.json: neutral "AHR999 data pending" state',r);
  ok(r.chart,'rest of the Chart tab still renders',r);
  await pg.evaluate(()=>{const b=document.querySelector('#ahrRng button[data-ahr="1Y"]');b&&b.click()}).catch(()=>{});
  await new Promise(z=>setTimeout(z,500));
  ok(errs.length===0,'missing data/ahr999.json: no page errors',errs);
  await pg.close()}
 // 17 Dec (RP): coin cards show exactly ONE price, the live watchlist price (D.mk current_price) with its UTC time; footer "RSI, EMA, MACD, volatility: <date> UTC close"
 {const pg=await b.newPage();await pg.setViewport({width:412,height:915});const errs=[];pg.on('pageerror',e=>errs.push(e.message));
  await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
  await pg.waitForFunction(()=>window.RP_READY,{timeout:150000}).catch(()=>{});
  await pg.evaluate(()=>tab('markets'));
  await pg.waitForFunction(()=>document.querySelectorAll('#ins .card .stat').length>0&&S.watch.every(w=>D.mk[w.id]&&D.mk[w.id].current_price!=null),{timeout:120000}).catch(()=>{});
  const read=()=>pg.evaluate(()=>{const out=[];for(const c of document.querySelectorAll('#ins .card')){const px=c.querySelector('[data-px]');if(!px)continue;const id=px.dataset.px,a=D.ins[id],mk=D.mk[id]||{};
    const stats=[...c.querySelectorAll('.stat')];const priceStats=stats.filter(e=>/^Price|close \(UTC\)$/.test(e.querySelector('.k').textContent.trim()));
    const P=coinPx(id,a);out.push({id,cells:priceStats.length,label:px.querySelector('.k').textContent.trim(),val:px.querySelector('.v').textContent.trim(),live:mk.current_price??null,wantLive:mk.current_price!=null?money(mk.current_price*R()):null,
     close:a?money(a.last*R()):null,closeTxt:a&&a.last!=null?String(+(a.last*R()).toPrecision(8)):null,livePx:P.live,ind:(c.querySelector('[data-ind]')||{}).textContent||null,wantInd:a&&a.asof?'RSI, EMA, MACD, volatility: '+dShort(a.asof)+' UTC close':null,
     closedDay:a&&a.asof?a.asof+864e5<=Date.now():null,text:c.innerText})}
   // watchlist prices on screen
   const wl={};S.watch.forEach(w=>{wl[w.id]=D.mk[w.id]&&D.mk[w.id].current_price!=null?money(D.mk[w.id].current_price*R()):null});return{out,wl}});
  let r=await read();
  ok(r.out.length>0&&r.out.every(x=>x.cells===1),'coin cards: exactly one price cell per card',r.out.map(x=>[x.id,x.cells]));
  ok(r.out.length>0&&r.out.every(x=>x.livePx&&x.val===x.wantLive&&x.val===r.wl[x.id]),'coin cards: the price is the live watchlist price (D.mk current_price)',r.out.map(x=>[x.id,x.val,x.wantLive,r.wl[x.id]]));
  ok(r.out.every(x=>/^Price · \d{1,2} \w{3} \d{2}:\d{2} UTC$/.test(x.label)),'coin cards: live price labelled with its UTC time',r.out.map(x=>x.label));
  ok(r.out.every(x=>x.val===x.close||!x.text.includes(x.close)),'coin cards: the closed day price is not shown next to the live price',r.out.map(x=>[x.val,x.close]));
  ok(r.out.length>0&&r.out.every(x=>x.wantInd&&x.ind===x.wantInd&&x.closedDay===true),'coin cards: footer "RSI, EMA, MACD, volatility: <date> UTC close" uses the date of the closed candle used',r.out.map(x=>[x.ind,x.wantInd]));
  console.log('coin cards',JSON.stringify(r.out.map(x=>[x.id,x.label,x.val,x.close,x.ind])));
  // exported insight card uses the same single price
  const ex=await pg.evaluate(()=>{const logs=[];const o=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...a){logs.push(String(t));return o.call(this,t,...a)};
   const res={};try{for(const w of S.watch){logs.length=0;const cv=document.createElement('canvas');cv.width=1600;cv.height=900;drawCard(cv.getContext('2d'),1600,900,'insight',w);const a=D.ins[w.id],P=coinPx(w.id,a);
    res[w.id]={drawn:logs.slice(),price:P.v==null?null:money(P.v*R()),label:P.k,close:a?money(a.last*R()):null,ind:a&&a.asof?'RSI, EMA, MACD, volatility: '+dShort(a.asof)+' UTC close':null}}}finally{CanvasRenderingContext2D.prototype.fillText=o}return res});
  const exv=Object.entries(ex);
  ok(exv.length>0&&exv.every(([,x])=>x.price&&x.drawn.includes(x.price)&&x.drawn.some(t=>t.includes(x.label))),'insight card export: shows the same single live price and its UTC time label',exv.map(([k,x])=>[k,x.price,x.label,x.drawn.filter(t=>/\$/.test(t)).slice(0,6)]));
  ok(exv.every(([,x])=>x.price===x.close||!x.drawn.includes(x.close)),'insight card export: closed day price not shown as a second price',exv.map(([k,x])=>[k,x.price,x.close]));
  ok(exv.every(([,x])=>x.ind&&x.drawn.some(t=>t.includes(x.ind))),'insight card export: carries "RSI, EMA, MACD, volatility: <date> UTC close"',exv.map(([k,x])=>x.ind));
  // live price unavailable: the close with its date label is the single price
  const fb=await pg.evaluate(async()=>{const save={};S.watch.forEach(w=>{save[w.id]=D.mk[w.id]});S.watch.forEach(w=>{if(D.mk[w.id])D.mk[w.id]={...D.mk[w.id],current_price:null}});await renderInsights();
   const out=[];for(const c of document.querySelectorAll('#ins .card')){const px=c.querySelector('[data-px]');if(!px)continue;const a=D.ins[px.dataset.px];out.push({label:px.querySelector('.k').textContent.trim(),val:px.querySelector('.v').textContent.trim(),want:a?dShort(a.asof)+' close (UTC)':null,wantV:a?money(a.last*R()):null,cells:[...c.querySelectorAll('.stat')].filter(e=>/^Price|close \(UTC\)$/.test(e.querySelector('.k').textContent.trim())).length})}
   S.watch.forEach(w=>{D.mk[w.id]=save[w.id]});await renderInsights();return out});
  ok(fb.length>0&&fb.every(x=>x.cells===1&&x.label===x.want&&x.val===x.wantV),'live price unavailable: the close with its date label is the single price',fb);
  // 17 Dec (CRYPTO GOD): live price drives 30D, From 52w high, bias 30d and price vs 200-day EMA; fallback uses closes
  const lv=await pg.evaluate(()=>{const out=[];for(const c of document.querySelectorAll('#ins .card')){const px=c.querySelector('[data-px]');if(!px)continue;const id=px.dataset.px,a=D.ins[id];if(!a)continue;
   const st=[...c.querySelectorAll('.stat')];const g=k=>{const e=st.find(e=>e.querySelector('.k').textContent.trim()===k);return e?e.querySelector('.v').textContent.trim():null};
   const L=D.mk[id].current_price,cv=a.cl.v,ct=a.cl.t,base=cv[cv.length-30],w30=base>0?(L/base-1)*100:null,wHi=a.hi52>0?(L/Math.max(a.hi52,L)-1)*100:null;
   const ema=(c.innerText.match(/Price is [\d.]+% (above|below) the 200-day EMA/)||[null])[0],wE=a.ema200>0?`Price is ${Math.abs((L/a.ema200-1)*100).toFixed(1)}% ${L>=a.ema200?'above':'below'} the 200-day EMA`:null;
   out.push({id,d30:g('30d'),w30:w30==null?null:pct(w30,1),hi:g('From 52w high'),wHi:wHi==null?null:pct(wHi,1),bias:(c.querySelector('.bias')||{}).textContent,wBias:w30==null?'30d \u2014':`30d ${w30>=0?'up':'down'}, ${pct(w30,1)}`,ema,wE,c30:a.c30,c30live:a.c30live,base,baseT:ct[ct.length-30],old31:cv[cv.length-31],lastT:ct[ct.length-1],lastV:cv[cv.length-1],ch30:a.ch30,ema200:a.ema200})}
   return out});
  ok(lv.length>0&&lv.every(x=>x.base>0&&x.d30===x.w30),'coin cards (live): 30D = live / close 30 days before today - 1',lv.map(x=>[x.id,x.d30,x.w30]));
  // pins the index: live 30D base is c[N-30] (29 days before the last close, e.g. 17 Nov for a 16 Dec last close), closed 30D base stays c[N-31]
  ok(lv.length>0&&lv.every(x=>x.c30live===x.base&&x.c30===x.old31&&x.baseT===x.lastT-29*864e5&&Math.abs(x.ch30-((x.lastV/x.old31-1)*100))<1e-9),'coin cards (live): 30D divisor is c[N-30], 29 days before the last close; closed-candle c30 stays c[N-31]',lv.map(x=>[x.id,x.c30live,x.base,x.c30,x.old31,new Date(x.baseT).toISOString().slice(0,10),new Date(x.lastT).toISOString().slice(0,10)]));
  ok(lv.every(x=>x.hi===x.wHi),'coin cards (live): From 52w high = live / max(52w high, live) - 1',lv.map(x=>[x.id,x.hi,x.wHi]));
  ok(lv.every(x=>x.bias===x.wBias),'coin cards (live): bias badge 30d uses the live price',lv.map(x=>[x.id,x.bias,x.wBias]));
  ok(lv.every(x=>x.ema===x.wE),'coin cards (live): price vs 200-day EMA line uses the live price',lv.map(x=>[x.id,x.ema,x.wE]));
  const exl=await pg.evaluate(()=>{const logs=[];const o=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...a){logs.push(String(t));return o.call(this,t,...a)};
   const res={};try{for(const w of S.watch){const a=D.ins[w.id];if(!a)continue;logs.length=0;const cv=document.createElement('canvas');cv.width=1600;cv.height=900;drawCard(cv.getContext('2d'),1600,900,'insight',w);const V=coinView(w.id,a);const i=logs.indexOf(V.P.live?'From 52w high':'From 52w high (close)');
    res[w.id]={bias:V.bias,hasBias:logs.includes(V.bias),hi:pct(V.fromHi,1),d30:pct(V.ch30,1),hiDrawn:i>=0?logs[i+1]:null,has30:logs.includes(pct(V.ch30,1)),ema:V.pts.find(t=>/^Price is /.test(t))||null,drawn:logs.slice()}}}finally{CanvasRenderingContext2D.prototype.fillText=o}return Object.entries(res)});
  ok(exl.length>0&&exl.every(([,x])=>x.hasBias&&x.has30&&x.hiDrawn===x.hi&&(!x.ema||x.drawn.some(t=>t.includes(x.ema)))),'insight card export: bias, 30d, From 52w high and EMA line use the same live-price values',exl.map(([k,x])=>[k,x.hasBias,x.has30,x.hiDrawn,x.hi]));
  const fbl=await pg.evaluate(async()=>{const save={};S.watch.forEach(w=>{save[w.id]=D.mk[w.id]});S.watch.forEach(w=>{if(D.mk[w.id])D.mk[w.id]={...D.mk[w.id],current_price:null}});await renderInsights();
   const out=[];for(const c of document.querySelectorAll('#ins .card')){const px=c.querySelector('[data-px]');if(!px)continue;const a=D.ins[px.dataset.px];if(!a)continue;const st=[...c.querySelectorAll('.stat')];const g=k=>{const e=st.find(e=>e.querySelector('.k').textContent.trim()===k);return e?e.querySelector('.v').textContent.trim():null};
    out.push({d30:g('30d'),w30:pct(a.ch30,1),hi:g('From 52w high'),wHi:pct(a.fromHi,1),bias:(c.querySelector('.bias')||{}).textContent,wBias:a.bias})}
   S.watch.forEach(w=>{D.mk[w.id]=save[w.id]});await renderInsights();return out});
  ok(fbl.length>0&&fbl.every(x=>x.d30===x.w30&&x.hi===x.wHi&&x.bias===x.wBias),'live price unavailable: 30D, From 52w high and bias stay on the close',fbl);
  ok(errs.length===0,'coin cards: no page errors',errs);
  await pg.close()}
 // AHR999 export button
 {const pg=await b.newPage();await pg.setViewport({width:412,height:915});const errs=[];pg.on('pageerror',e=>errs.push(e.message));
  await pg.setRequestInterception(true);pg.on('request',q=>{if(/\/data\/ahr999\.json/.test(q.url()))return q.respond({status:200,contentType:'application/json',body:JSON.stringify(local)});q.continue()});
  const dl=path.join(require('os').tmpdir(),'ahr-dl-'+Date.now());fs.mkdirSync(dl);
  const cdp=await pg.target().createCDPSession();await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dl,eventsEnabled:true}).catch(async()=>{await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dl})});
  await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
  await pg.waitForFunction(()=>window.RP_READY,{timeout:150000}).catch(()=>{});
  await pg.click('nav button[data-t=chart]');await pg.waitForFunction(()=>{const c=document.getElementById('ahrCard');return c&&c.dataset.state==='ok'},{timeout:30000}).catch(()=>{});
  ok(await pg.$('#ahrCard #ahrExp')!==null,'AHR999 card has its own export button');
  const drawn=await pg.evaluate(()=>{const logs=[];const o=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...a){logs.push(String(t));return o.call(this,t,...a)};
   try{const cv=document.createElement('canvas');cv.width=7680;cv.height=4320;drawAHR999Card(cv.getContext('2d'),7680,4320)}finally{CanvasRenderingContext2D.prototype.fillText=o}return logs});
  ok(['BTC AHR999 index','< 0.45','0.45 to 1.2','> 1.2','BTC price (USD)','200-day cost average'].every(t=>drawn.includes(t))&&drawn.some(t=>/as of 16 Dec 2026 daily close \(UTC\)/.test(t)),'AHR999 export draws title, both legends, band labels and the as of close',drawn);
  ok(!drawn.some(t=>/[\u2013\u2014]/.test(t)||/\b(buy|sell|accumulat)/i.test(t)),'AHR999 export text: no dashes, no buy/sell wording');
  await pg.click('#ahrExp');
  let f=null;for(let i=0;i<60&&!f;i++){await new Promise(z=>setTimeout(z,500));f=fs.readdirSync(dl).find(x=>/\.png$/.test(x))}
  let dim=null;if(f){const b2=fs.readFileSync(path.join(dl,f));dim=[b2.readUInt32BE(16),b2.readUInt32BE(20)];process.env.AHR_SHOTS&&fs.existsSync(process.env.AHR_SHOTS)&&fs.copyFileSync(path.join(dl,f),path.join(process.env.AHR_SHOTS,'ahr999-export.png'))}
  ok(f&&/^ahr999-/.test(f)&&dim&&dim[0]===7680&&dim[1]===4320,'AHR999 export button downloads an 8K PNG',[f,dim]);
  ok(errs.length===0,'AHR999 export: no page errors',errs);
  await pg.close()}
 await b.close();console.log(F.length?`FAILS: ${F.length}`:'ALL PASS');process.exit(F.length?1:0)})().catch(e=>{console.log('FAIL crashed',e);process.exit(1)});
