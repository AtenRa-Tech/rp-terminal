// texport.js: 8-item "Card 8K" exports (17 Dec, RP: every visual has an export option).
// Watchlist, Global market, Most searched, Macro liquidity and rates, Macro forces, Today tab, Upcoming macro calendar, News headlines.
// Each new button must download a 7680x4320 PNG with no page errors; drawn text must carry a source + as-of stamp and have no em/en dashes,
// hashtags, emoji or buy/sell wording; the watchlist export must never draw holdings, quantities, portfolio value or P&L.
// URL=... node tests/texport.js
const p=require('puppeteer-core'),fs=require('fs'),path=require('path'),os=require('os');
const URL=process.env.URL||'http://localhost:8765/index.html';
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,600):''));if(!c)F.push(n)};
const ITEMS=[['wl','markets','watchlist'],['glob','markets','global-market'],['trend','markets','most-searched'],['mac','macro','macro-liquidity-rates'],
  ['forces','macro','macro-forces'],['today','today','today'],['cal','news','macro-calendar'],['news','news','news-headlines']];
const sleep=ms=>new Promise(z=>setTimeout(z,ms));
(async()=>{const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
 const pg=await b.newPage();await pg.setViewport({width:412,height:915});const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 const dl=path.join(os.tmpdir(),'xall-dl-'+Date.now());fs.mkdirSync(dl);
 const cdp=await pg.target().createCDPSession();await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dl,eventsEnabled:true}).catch(async()=>{await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dl})});
 await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
 await pg.waitForFunction(()=>window.RP_READY,{timeout:150000}).catch(()=>{});
 await sleep(10000);
 // give the watchlist holdings so a leak would show up in the export
 await pg.evaluate(()=>document.querySelector('nav [data-t="markets"]').click());await sleep(1500);
 await pg.click('#editBtn');await sleep(500);
 await pg.evaluate(()=>{const q=document.querySelector('#wl input[data-q]'),a=document.querySelector('#wl input[data-a]');if(q){q.value='3.25';q.dispatchEvent(new Event('change',{bubbles:true}))}if(a){a.value='4.5';a.dispatchEvent(new Event('change',{bubbles:true}))}});
 await pg.click('#editBtn');await sleep(1500);
 const pf=await pg.evaluate(()=>document.getElementById('pf').innerText);
 ok(/portfolio value/i.test(pf),'holdings set for the privacy check (portfolio tiles visible on screen)',pf);
 for(const [k,tab,name] of ITEMS){
  await pg.evaluate(t=>document.querySelector('nav [data-t="'+t+'"]').click(),tab);await sleep(4500);
  const btn=await pg.$('[data-xe="'+k+'"]');
  ok(!!btn&&(await pg.evaluate(e=>!!e.offsetParent&&/Card 8K/.test(e.textContent),btn)),k+': Card 8K export button present on the '+tab+' tab');
  if(!btn)continue;
  const drawn=await pg.evaluate(k=>{const logs=[];const o=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...a){logs.push(String(t));return o.call(this,t,...a)};
   try{const cv=document.createElement('canvas');cv.width=7680;cv.height=4320;drawXCard(cv.getContext('2d'),7680,4320,k)}catch(e){logs.push('THROW '+e.message+' '+e.stack)}finally{CanvasRenderingContext2D.prototype.fillText=o}return logs},k);
  ok(!drawn.some(t=>/^THROW/.test(t)),k+': export draws without throwing',drawn.filter(t=>/^THROW/.test(t)));
  ok(drawn.some(t=>/^Data: [A-Za-z]/.test(t)&&/as of \d{1,2} [A-Z][a-z]{2} \d\d:\d\d UTC/.test(t)&&/USD/.test(t)),k+': footer stamp names the source and an as-of time in UTC',drawn.slice(0,6));
  ok(drawn.some(t=>/^@/.test(t)),k+': card template carries the handle');
  const bad=drawn.filter(t=>/[\u2012-\u2015]/.test(t)||/#/.test(t)||/\p{Extended_Pictographic}/u.test(t)||/\b(buy|buys|buying|bought|sell|sells|selling|sold)\b/i.test(t)||/\u20B9|\bINR\b/i.test(t));
  ok(bad.length===0,k+': drawn text has no em/en dashes, hashtags, emoji or buy/sell wording',bad);
  if(k==='wl'){const leak=drawn.filter(t=>/portfolio|p&l|qty|quantity|holding|unrealised|avg/i.test(t));
   ok(leak.length===0&&drawn.some(t=>/^\$[\d,.]+/.test(t)),'wl: prices and sparklines only, no holdings, quantities, portfolio value or P&L',drawn)}
  if(k==='today'){const need=['Market state','Altseason','Charts worth checking today','Signal clusters','Important news','Next event'];
   ok(need.every(n=>drawn.some(t=>t.startsWith(n))),'today: export covers all six Today cards',need.filter(n=>!drawn.some(t=>t.startsWith(n))))}
  for(const f of fs.readdirSync(dl))fs.unlinkSync(path.join(dl,f));
  await pg.evaluate(e=>e.click(),btn);
  let f=null;for(let i=0;i<90&&!f;i++){await sleep(500);f=fs.readdirSync(dl).find(x=>/\.png$/.test(x))}
  let dim=null;if(f){const b2=fs.readFileSync(path.join(dl,f));dim=[b2.readUInt32BE(16),b2.readUInt32BE(20)];
   if(process.env.XALL_SHOTS&&fs.existsSync(process.env.XALL_SHOTS))fs.copyFileSync(path.join(dl,f),path.join(process.env.XALL_SHOTS,name+'.png'))}
  ok(f&&f.startsWith(name+'-7680x4320')&&dim&&dim[0]===7680&&dim[1]===4320,k+': button downloads an 8K PNG ('+name+')',[f,dim]);
 }
 ok(errs.length===0,'no page errors',errs);
 await b.close();console.log(F.length?'FAILS: '+F.length:'ALL PASS');process.exit(F.length?1:0)})().catch(e=>{console.log('FAIL crashed',e);process.exit(1)});
