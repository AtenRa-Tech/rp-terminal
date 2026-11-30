// tdesk.js (30 Nov 2026): the post room. Blocking validator shared/desk-validate.js (unit cases, node) + the POST tab in the app (browser).
// A card with any error is hidden from the feed and listed under "QC failed". Rules: em/en dash, '#', emoji (flags too), BREAKING except as the
// first word of angle 1 on a first-hand card (first_hand: true + primary_source_url, never a recap), price targets, buy/sell wording, India/INR/₹,
// angle 1 over 500, hook past 280, angles 2-3 over 280 (256 with a quote), reply over 180, no source, no primary source link, no hard number,
// no chart image, missing QC field, score under 7. Word rules come only from shared/banned-words.json. URL=... node tests/tdesk.js
const p=require('puppeteer-core'),fs=require('fs'),path=require('path');const URL=process.env.URL||'http://localhost:8765/index.html',ROOT=process.env.ROOT||path.join(__dirname,'..');
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,700):''));if(!c)F.push(n)};
const V=require(path.join(ROOT,'shared/desk-validate.js')),W=JSON.parse(fs.readFileSync(path.join(ROOT,'shared/banned-words.json'),'utf8'));
const FIX=JSON.parse(fs.readFileSync(path.join(ROOT,'desk/cards.json'),'utf8')),RF=FIX.refills[0],H=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
const clone=o=>JSON.parse(JSON.stringify(o));
// a clean base card (s4 of the fixture passes every rule)
const BASE=clone(RF.stories.s4);const card=f=>{const c=clone(BASE);f&&f(c);return c};
const errs=c=>V.validateCard(c,W).errors.map(e=>e.field+': '+e.msg);
const rej=(name,f,re)=>{const e=errs(card(f));ok(e.length>0&&(!re||e.some(x=>re.test(x))),'rejects: '+name,e)};
const pass=(name,f)=>{const e=errs(card(f));ok(!e.length,'passes: '+name,e)};
const A1=t=>c=>{c.angles[0].text=t},A2=t=>c=>{c.angles[1].text=t},RP=t=>c=>{c.reply=t};
// --- static: one word source, fixture outside data/, no post text rewritten
ok(W.desk&&['never_used','price_target','advice','rule1_labels'].every(k=>W.desk[k]),'shared/banned-words.json has the desk section');
const m=H.match(/^const BANNED_WORDS=(\{.*\});$/m);ok(m&&JSON.stringify(JSON.parse(m[1]))===JSON.stringify(W),'app inlines the same BANNED_WORDS (desk section included)');
ok(/<script src="shared\/desk-validate\.js"><\/script>/.test(H),'app loads shared/desk-validate.js (one validator for app and tests)');
ok(!fs.existsSync(path.join(ROOT,'data/desk.json'))&&!fs.existsSync(path.join(ROOT,'data/cards.json'))&&/'\.\/desk\/cards\.json'/.test(H),'cards load from desk/cards.json; nothing under data/');
ok(RF.sample===true&&Object.values(RF.stories).every(s=>s.visual&&s.visual.img&&fs.existsSync(path.join(ROOT,s.visual.img))),'fixture: sample refill, every card has a served chart image');
// --- base case and the fixture
pass('clean card (fixture s4)');
const R=Object.fromEntries(Object.entries(RF.stories).map(([k,s])=>[k,V.validateCard(s,W)]));
ok(R.s3.ok&&R.s4.ok&&R.s5.ok,'fixture: s3, s4, s5 pass',Object.fromEntries(Object.entries(R).map(([k,r])=>[k,r.errors])));
ok(!R.s1.ok&&R.s1.errors.every(e=>/buy\/sell wording \("sell"\)/.test(e.msg))&&!R.s2.ok&&R.s2.errors.every(e=>/buy\/sell wording \("sell"\)/.test(e.msg)),'fixture: s1 and s2 blocked only for "sell" in own wording (house rule of 8 Oct)',{s1:R.s1.errors,s2:R.s2.errors});
// --- dashes, hashtags, emojis, flags
rej('em dash',A1('BTC fell 4% \u2014 again.'),/dash/);rej('en dash',A2('Down 4% \u2013 again.'),/dash/);rej('em dash in the reply',RP('Down 4%\u2014again.'),/reply.*dash/);
rej('hashtag',A2('BTC down 4% today #bitcoin'),/hashtag/);rej('emoji',A2('BTC down 4% today \u{1F680}'),/emoji/);rej('flag emoji',A2('BTC down 4% in the US \u{1F1FA}\u{1F1F8}'),/emoji/);rej('emoji with variation selector',A2('BTC down 4% \u2764\uFE0F'),/emoji/);
// --- BREAKING (supervisor ruling 30 Nov)
const FH=c=>{c.first_hand=true;c.primary_source_url='https://www.okx.com/api/v5/public/open-interest'};
pass('BREAKING: as the first word of angle 1 on a first-hand card',c=>{FH(c);c.angles[0].text='BREAKING: '+c.angles[0].text});
rej('BREAKING without first_hand',c=>{c.angles[0].text='BREAKING: '+c.angles[0].text},/BREAKING/);
rej('BREAKING with first_hand but no primary_source_url',c=>{c.first_hand=true;c.angles[0].text='BREAKING: '+c.angles[0].text},/BREAKING/);
rej('BREAKING with first_hand: "true" (string)',c=>{FH(c);c.first_hand='true';c.angles[0].text='BREAKING: '+c.angles[0].text},/BREAKING/);
rej('BREAKING not the first word of angle 1',c=>{FH(c);c.angles[0].text='Big one. BREAKING: '+c.angles[0].text},/BREAKING/);
rej('BREAKING without the colon',c=>{FH(c);c.angles[0].text='BREAKING '+c.angles[0].text},/BREAKING/);
rej('BREAKING twice in angle 1',c=>{FH(c);c.angles[0].text='BREAKING: '+c.angles[0].text+' BREAKING'},/BREAKING/);
rej('BREAKING in angle 2 on a first-hand card',c=>{FH(c);c.angles[1].text='BREAKING: '+c.angles[1].text},/angle2.*BREAKING/);
rej('BREAKING in the reply on a first-hand card',c=>{FH(c);c.reply='BREAKING: '+c.reply},/reply.*BREAKING/);
rej('BREAKING on a recap card (recap: true)',c=>{FH(c);c.recap=true;c.angles[0].text='BREAKING: '+c.angles[0].text},/recap/);
rej('BREAKING on a recap card (title says weekly recap)',c=>{FH(c);c.title='Weekly recap: '+c.title;c.angles[0].text='BREAKING: '+c.angles[0].text},/recap/);
pass('"breaking" as an ordinary lowercase verb',A2('BTC breaking below 31,000 BTC of OI would be news. Up 14% for now.'));
ok(V.breakingAllowed(card(FH))&&!V.breakingAllowed(card(c=>{FH(c);c.recap=true})),'breakingAllowed: first-hand yes, recap no');
// --- price targets, buy/sell, India/INR
rej('price target',A2('Price target $120K by March. Up 14%.'),/price target/);rej('"PT" target',A2('PT $95,000 on BTC. Up 14%.'),/price target/);rej('"going to $"',A2('BTC going to $100K. Up 14%.'),/price target/);rej('"will hit"',A2('BTC will hit 70K soon. Up 14%.'),/price call|banned/);
rej('"sell" in own wording',A2('Funds may sell 2% of supply.'),/buy\/sell/);rej('"buy now"',A2('Buy now, BTC is 21% under cost.'),/buy/);rej('"buy the dip"',A2('Time to buy the dip at 59K.'),/buy/);rej('"I\'m buying"',A2("I'm buying more at 59K."),/trade call|buy/);rej('"accumulate"',A2('Accumulate under 60K.'),/buy\/sell|accumulate/);
pass('"bond sell-off" as a noun naming a market move',A2('The bond sell-off took the 2-year to 4.69%.'));
pass('a purchase reported as fact ("Strategy buys 457 BTC")',A2('Strategy buys 457 BTC, now 851,305.'));
rej('India',A2('BTC volume in India up 14%.'),/India/);rej('INR',A2('BTC at 50 lakh INR.'),/India/);rej('rupee sign',A2('BTC at \u20B950,00,000.'),/India/);
// --- lengths and hook
rej('angle 1 over 500',A1('Up 14% in coin terms.\n\n'+'x'.repeat(490)),/over 500/);
pass('angle 1 at 500 with a short hook',A1('Up 14% in coin terms.\n\n'+'y'.repeat(500-23)));
rej('hook past 280',A1('A'.repeat(285)+' up 14%.\n\nOI: 31,973 BTC'),/hook/);
rej('single-line angle 1 whose first sentence runs past 280',A1('B'.repeat(300)+' 14%'),/hook/);
rej('angle 2 over 280',A2('Up 14%. '+'z'.repeat(280)),/angle2.*over 280/);
rej('angle 2 over 256 on a quote card',c=>{c.quote={url:'https://x.com/okx/status/123',by:'@okx',text:'x'};c.angles[1].text='Up 14%. '+'z'.repeat(250)},/over 256/);
rej('reply over 180',RP('Up 14%. '+'r'.repeat(180)),/reply.*over 180/);
ok(V.xLen('see https://example.com/a/very/long/path/that/x/shortens')===4+23,'X length counts a link as 23');
// --- sources, primary source, number, image, QC, score
rej('no source',c=>{c.sources=[]},/no source/);rej('source without https link',c=>{c.sources[0].url='http://x.y'},/https/);
rej('no primary source link',c=>{c.qc.sources='Second: Bybit only';delete c.primary_source_url},/primary/);
pass('primary source via primary_source_url',c=>{c.qc.sources='Second: Bybit only';c.primary_source_url='https://www.okx.com/'});
pass('primary source via a source marked primary: true',c=>{c.qc.sources='Second: Bybit only';c.sources[2].primary=true});
rej('no hard number in any angle',c=>{c.angles.forEach((a,i)=>a.text=['Open interest went the other way on OKX since Sep 29.','OKX positions grew in Nov 2026.','Depends where you look. $BTC'][i])},/hard number/);
ok(V.hasFigure('Up 14%')&&V.hasFigure('$59,452')&&V.hasFigure('3 days')&&!V.hasFigure('On Nov 29 2026, $BTC')&&!V.hasFigure('29 Nov'),'hard number: amounts, percents and counts count; dates, years and cashtags do not');
rej('no chart image',c=>{delete c.visual.img},/image/);rej('no visual at all',c=>{delete c.visual},/image/);
for(const k of ['numbers','narrative','sources'])rej('missing QC field '+k,c=>{delete c.qc[k]},new RegExp('QC field: '+k));
rej('missing QC flags list',c=>{delete c.qc.flags},/flags/);rej('no QC record',c=>{delete c.qc},/QC/);
rej('score under the gate of 7',c=>{c.score.total=6;c.score.pull=0;c.score.proof=0},/under the gate/);rej('score parts that do not add up',c=>{c.score.total=10},/add up/);rej('no score',c=>{delete c.score},/score/);
rej('two angles only',c=>{c.angles.pop()},/exactly 3/);rej('bad key',c=>{c.key='BTC OI'},/key/);
rej('never-used voice phrase',A2("Here's the thing: OI is up 14%."),/voice/);
// --- 72h repeat check
const at=Date.parse('2026-11-29T21:40:00Z'),mk=(k,s,t)=>({id:k,at:t,story:s});
ok(V.repeatCheck(mk('a',BASE,at),[mk('b',card(c=>{c.title='Other';c.sources=[{url:'https://n.example/x',title:'x'}]}),at-3600e3)],at).length===1,'72h: same event key an hour earlier is a repeat');
ok(V.repeatCheck(mk('a',BASE,at),[mk('b',card(c=>{c.key='btc-other-20261129'}),at-3600e3)],at).some(r=>/source/.test(r.why)),'72h: a shared source link is a repeat');
ok(!V.repeatCheck(mk('a',BASE,at),[mk('b',BASE,at-73*3600e3)],at).length,'72h: older than 72 hours is not a repeat');
ok(!V.repeatCheck(mk('a',BASE,at),[mk('mark:'+BASE.key,BASE,at+60e3)],at).length,'72h: a card\'s own posted mark is not a repeat of itself');
// --- browser: the POST tab
(async()=>{const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
for(const [w,h] of [[390,844],[1280,900]]){const pg=await b.newPage();const pe=[];pg.on('pageerror',e=>pe.push(e.message));await pg.setViewport({width:w,height:h});
 await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});
 await pg.evaluate(()=>{localStorage.removeItem('rptDesk');tab('studio')});await pg.waitForSelector('#deskFeed .dk',{timeout:30000}).catch(()=>{});
 const Q=await pg.evaluate(()=>{const d=document.querySelector('#desk');const cards=[...d.querySelectorAll('#deskFeed .dk')];
  return{keys:cards.map(c=>c.dataset.dkey),topics:cards.map(c=>c.dataset.topic),sw:document.documentElement.scrollWidth,iw:innerWidth,banner:!!d.querySelector('.sbn')&&cards.every(c=>/Sample · 29 Nov data · not for posting as is/i.test(c.querySelector('.sam')?.textContent||'')),
   qcf:[...d.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf),tabs:[...d.querySelectorAll('[data-dt]')].map(e=>e.dataset.dt),
   per:cards.map(c=>({score:c.querySelector('.sc')?.textContent,an:c.querySelectorAll('textarea.tx').length,cp:c.querySelectorAll('[data-dcp]').length,meter:!!c.querySelector('.mtr u'),img:!!c.querySelector('.img img'),dl:!!c.querySelector('a[download]'),src:c.querySelectorAll('ol.src li').length,qc:c.querySelectorAll('.qc .s').length,rep:/72h/.test(c.querySelector('.tg.rp')?.textContent||''),mk:!!c.querySelector('[data-dmk=posted]')&&!!c.querySelector('[data-dmk=skipped]'),brk:/BREAKING/.test(c.querySelector('textarea')?.value||''),xoff:c.querySelector('.b.x')?.getAttribute('aria-disabled')==='true'})),
   nav:document.querySelector('nav button[data-t=studio]').getAttribute('aria-label'),studio:!!document.querySelector('#stCv')&&!!document.querySelector('#capCard')}});
 ok(!pe.length,`${w}px: no page errors`,pe);
 ok(Q.sw<=Q.iw,`${w}px: no sideways scroll`,{sw:Q.sw,iw:Q.iw});
 ok(JSON.stringify(Q.keys)===JSON.stringify(['btc-okx-oi-coins-20261129','btc-etf-outflow-streak-pace-20261127','macro-fed-blackout-hike-pricing-20261128']),`${w}px: feed shows the 3 passing cards, LINK > BTC > macro, then score, then recency`,Q.keys);
 ok(JSON.stringify(Q.qcf)===JSON.stringify(['btc-strategy-saylor-tracker-20261129','link-fidelity-horn-linknyc-20261129']),`${w}px: QC-failed panel lists the 2 blocked cards`,Q.qcf);
 ok(Q.tabs[0]==='link'&&Q.tabs.join()==='link,btc,macro,breaking,etf,research,all',`${w}px: LINK is the first filter tab`,Q.tabs);
 ok(Q.banner,`${w}px: sample banner on the page and on every card`);
 ok(Q.per.every(x=>x.an===4&&x.cp===4&&x.meter&&x.img&&x.dl&&x.src>0&&x.qc===4&&x.rep&&x.mk&&x.xoff&&/\/10/.test(x.score)),`${w}px: every card has score, 3 angles + reply with copy, 280 marker, image + download, sources, 4 QC lines, 72h badge, Mark posted / Skip; Open in X off on samples`,Q.per);
 ok(Q.nav==='Post'&&Q.studio,`${w}px: POST tab keeps the chart studio and captions below the post room`,Q);
 if(w===390){
  // filters
  const f=await pg.evaluate(async()=>{const c=s=>document.querySelector(s).click(),n=()=>[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey);const o={};
   c('[data-dt=macro]');o.macro=n();c('[data-dt=research]');o.research=n();c('[data-dt=etf]');o.etf=n();c('[data-dt=link]');o.link=n();o.linkEmpty=!!document.querySelector('#deskFeed .emp');c('[data-dt=all]');
   // mark posted / skip, persisted
   document.querySelector('#deskFeed .dk [data-dmk=posted]').click();o.afterPost=n();o.ls=JSON.parse(localStorage.rptDesk).m;c('[data-ds=posted]');o.posted=n();c('[data-ds=new]');
   document.querySelector('#deskFeed .dk [data-dmk=skipped]').click();c('[data-ds=skipped]');o.skipped=n();c('[data-ds=any]');o.any=n().length;return o});
  ok(f.macro.join()==='macro-fed-blackout-hike-pricing-20261128'&&f.research.join()==='btc-etf-outflow-streak-pace-20261127'&&f.etf.join()==='btc-etf-outflow-streak-pace-20261127'&&!f.link.length&&f.linkEmpty,'filters: type filters (macro, research, ETF/flows, LINK empty state)',f);
  ok(f.afterPost.length===2&&f.ls['btc-okx-oi-coins-20261129']?.st==='posted'&&f.posted.join()==='btc-okx-oi-coins-20261129'&&f.skipped.join()==='btc-etf-outflow-streak-pace-20261127'&&f.any===3,'Mark posted / Skip: stored in localStorage, status filters follow',f);
  await pg.reload({waitUntil:'domcontentloaded'});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});await pg.evaluate(()=>tab('studio'));await pg.waitForSelector('#desk .fl',{timeout:30000}).catch(()=>{});
  const r=await pg.evaluate(()=>({f:JSON.parse(localStorage.rptDesk).f,keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey+':'+e.dataset.st)}));
  ok(r.f.st==='any'&&r.keys.includes('btc-okx-oi-coins-20261129:posted')&&r.keys.includes('btc-etf-outflow-streak-pace-20261127:skipped'),'marks and filters survive a reload',r);
  // live counter and lint while editing angle 1
  const e=await pg.evaluate(()=>{const ta=document.querySelector('#deskFeed .dk textarea.tx'),w=ta.closest('[data-dan]');ta.value='BTC up 14% \u2014 '+'q'.repeat(520);ta.dispatchEvent(new Event('input',{bubbles:true}));
   const o={n:w.querySelector('[data-dn]').textContent,bad:w.querySelector('[data-dn]').classList.contains('bad'),le:w.querySelector('[data-dle]').textContent,reset:!w.querySelector('[data-drs]').hidden};w.querySelector('[data-drs]').click();o.back=w.querySelector('[data-dle]').textContent===''&&w.querySelector('[data-drs]').hidden;return o});
  ok(/\/500$/.test(e.n)&&e.bad&&/dash/.test(e.le)&&/over 500/.test(e.le)&&e.reset&&e.back,'angle 1 edit: live counter, inline lint, Reset restores the card text',e);
  // a served cards file with a bad card: hidden from the feed, listed as failed
  const bad=JSON.parse(JSON.stringify(require(path.join(ROOT,'desk/cards.json'))));const s3=bad.refills[0].stories.s3;s3.angles[1].text='Rates up #macro';delete s3.visual.img;const s2=bad.refills[0].stories.s2;s2.angles[0].text=s2.angles[0].text.replace(/ to sell from\./,'.');/* test-only copy: lets the LINK card pass so the sort can be checked */
  await pg.setRequestInterception(true);pg.on('request',q=>{if(/\/desk\/cards\.json/.test(q.url()))return q.respond({status:200,contentType:'application/json',body:JSON.stringify(bad)});q.continue()});
  const g=await pg.evaluate(async()=>{localStorage.removeItem('rptDesk');DESKP=null;DESK.loaded=false;await deskLoad(true);return{keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),qcf:[...document.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf+' '+e.textContent)}});
  ok(g.keys[0]==='link-fidelity-horn-linknyc-20261129'&&g.keys.indexOf('btc-strategy-saylor-tracker-20261129')<0&&g.keys.slice(1).join()==='btc-okx-oi-coins-20261129,btc-etf-outflow-streak-pace-20261127','sort: a passing LINK card (score 9) leads the BTC cards; topic priority, then score, then recency',g.keys);
  ok(!g.keys.includes('macro-fed-blackout-hike-pricing-20261128')&&g.qcf.some(x=>/^macro-fed/.test(x)&&/hashtag/.test(x)&&/no chart image/.test(x)),'a failing card is hidden from the feed and its reasons listed in the QC-failed panel',g);
 }
 await pg.close()}
await b.close();console.log('FAILS: '+F.length);process.exit(F.length?1:0)})().catch(e=>{console.log('FAIL crashed: '+e.message);console.log('FAILS: 1');process.exit(1)});
