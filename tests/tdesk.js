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
const PU='https://www.okx.com/api/v5/public/open-interest';const BASE=clone(RF.stories.s4);BASE.primary_source_url=PU;BASE.reply='Source: OKX open interest '+PU;/* test-only: the shipped samples carry no primary_source_url yet */const card=f=>{const c=clone(BASE);f&&f(c);return c};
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
const RE=Object.fromEntries(Object.entries(R).map(([k,r])=>[k,r.errors.map(e=>e.field+': '+e.msg)]));
ok(Object.values(R).every(r=>!r.ok)&&Object.values(RE).every(e=>e.includes('sources: no primary_source_url')),'fixture: all 5 samples blocked, each for no primary_source_url (source-link rule of 30 Nov)',RE);
ok(['s3','s4','s5'].every(k=>RE[k].length===1)&&RE.s1.filter(e=>/"sell"/.test(e)).length===2&&RE.s1.length===3&&RE.s2.length===2&&RE.s2.some(e=>/angle1: buy\/sell wording \("sell"\)/.test(e)),'fixture: s1 and s2 are also blocked for "sell" in own wording (house rule of 8 Oct); nothing else fails',RE);
ok(Object.values(RF.stories).every(s=>V.namesSource(s.angles[0].text,s)),'fixture: every angle 1 names its source in words');
// --- dashes, hashtags, emojis, flags
rej('em dash',A1('BTC fell 4% \u2014 again.'),/dash/);rej('en dash',A2('Down 4% \u2013 again.'),/dash/);rej('em dash in the reply',RP('Down 4%\u2014again. '+PU),/reply.*dash/);
rej('hashtag',A2('BTC down 4% today #bitcoin'),/hashtag/);rej('emoji',A2('BTC down 4% today \u{1F680}'),/emoji/);rej('flag emoji',A2('BTC down 4% in the US \u{1F1FA}\u{1F1F8}'),/emoji/);rej('emoji with variation selector',A2('BTC down 4% \u2764\uFE0F'),/emoji/);
// --- BREAKING (supervisor ruling 30 Nov)
const FH=c=>{c.first_hand=true;c.primary_source_url=PU};
pass('BREAKING: as the first word of angle 1 on a first-hand card',c=>{FH(c);c.angles[0].text='BREAKING: '+c.angles[0].text});
rej('BREAKING without first_hand',c=>{c.angles[0].text='BREAKING: '+c.angles[0].text},/BREAKING/);
rej('BREAKING with first_hand but no primary_source_url',c=>{c.first_hand=true;delete c.primary_source_url;c.angles[0].text='BREAKING: '+c.angles[0].text},/BREAKING/);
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
pass('angle 1 at 500 with a short hook',A1('OKX: up 14% in coin terms.\n\n'+'y'.repeat(500-28)));
rej('hook past 280',A1('A'.repeat(285)+' up 14%.\n\nOI: 31,973 BTC'),/hook/);
rej('single-line angle 1 whose first sentence runs past 280',A1('B'.repeat(300)+' 14%'),/hook/);
rej('angle 2 over 280',A2('Up 14%. '+'z'.repeat(280)),/angle2.*over 280/);
rej('angle 2 over 256 on a quote card',c=>{c.quote={url:'https://x.com/okx/status/123',by:'@okx',text:'x'};c.angles[1].text='Up 14%. '+'z'.repeat(250)},/over 256/);
rej('reply over 180',RP('Up 14%. '+'r'.repeat(160)+' '+PU),/reply.*over 180/);
ok(V.xLen('see https://example.com/a/very/long/path/that/x/shortens')===4+23,'X length counts a link as 23');
// --- sources, primary source, number, image, QC, score
rej('no source',c=>{c.sources=[]},/no source/);rej('source without https link',c=>{c.sources[0].url='http://x.y'},/https/);
// --- source rule (supervisor, 30 Nov): source named in angle 1, primary_source_url in the reply, no link in the post unless ab_link_in_post
rej('no primary_source_url',c=>{delete c.primary_source_url},/no primary_source_url/);
rej('primary_source_url not https',c=>{c.primary_source_url='http://okx.com/x';c.reply='Source: http://okx.com/x'},/primary_source_url/);
rej('primary_source_url missing from the reply',c=>{c.reply='Source: OKX open interest history.'},/reply: primary_source_url is not in the reply/);
rej('angle 1 does not name the source',A1('$BTC is down 27% since late September. Positions went the other way.\n\nSep 29: 28,094 BTC\nNov 29: 31,973 BTC'),/source in words/);
pass('angle 1 names the source via source_name',c=>{c.source_name='Open interest desk';c.angles[0].text='Open interest desk numbers: up 14% in coin terms.'});
rej('source_name given but not in angle 1',c=>{c.source_name='Glassnode'},/source in words/);
rej('URL in angle 1',A1('OKX open interest: up 14% in coin terms. '+PU),/link in the post/);
rej('bare domain link in angle 1',A1('OKX open interest: up 14% in coin terms. okx.com/api/v5'),/link in the post/);
rej('URL in angle 2',A2('Up 14% on OKX. '+PU),/angle2: link in the post/);
pass('A/B link-in-post arm: URL in angle 1 allowed',c=>{c.ab_link_in_post=true;c.angles[0].text+=' '+PU;c.reply='Chart and data on OKX.'});
rej('A/B link-in-post arm: URL in angle 2 still fails',c=>{c.ab_link_in_post=true;c.angles[0].text+=' '+PU;c.angles[1].text+=' '+PU},/angle2.*angle 1 only/);
rej('A/B link-in-post arm: primary_source_url in neither angle 1 nor the reply',c=>{c.ab_link_in_post=true;c.reply='Chart and data on OKX.'},/not in angle 1/);
rej('ab_link_in_post: "true" (string) is not the A/B arm',c=>{c.ab_link_in_post='true';c.angles[0].text+=' '+PU},/link in the post/);
ok(V.abArm(card())==='reply'&&V.abArm(card(c=>{c.ab_link_in_post=true}))==='post','A/B arm: link in reply by default, link in post with ab_link_in_post: true');
rej('no hard number in the first 280 characters of angle 1',A1('OKX open interest went the other way while price fell, and that is the whole point of this long opening line which keeps going without any figure at all so the hook has no number in it, which the signature style does not allow for a stack post like this one here today ok.'+' and more'.repeat(10)+'\n\nUp 14%.'),/first 280/);
ok(V.validateCard(card(),W).signature.length===5&&V.validateCard(card(),W).signature.every(x=>x.st==='ok'),'signature checklist (CNG template): 5 lines, all ok on a clean card',V.validateCard(card(),W).signature);
ok(V.validateCard(card(c=>{c.angles[0].text=c.angles[0].text.replace('$BTC','BTC')}),W).signature.find(x=>x.k==='tag').st==='warn','signature: no cashtag in angle 1 is a warning');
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
// FIXED = a test-only copy of the fixture that passes QC (primary_source_url + a "Source:" first reply, "sell" lines reworded); never shipped.
const FIXED=clone(FIX);{const S=FIXED.refills[0].stories;Object.values(S).forEach(x=>{x.primary_source_url=x.sources[0].url;x.reply='Source: '+x.sources[0].url});
 S.s1.angles[2].text=S.s1.angles[2].text.replace('may have to sell $MSTR shares','may have to trim $MSTR');S.s2.angles[0].text=S.s2.angles[0].text.replace(/ to sell from\./,'.')}
const ORDER=['link-fidelity-horn-linknyc-20261129','btc-strategy-saylor-tracker-20261129','btc-okx-oi-coins-20261129','btc-etf-outflow-streak-pace-20261127','macro-fed-blackout-hike-pricing-20261128'];
ok(Object.values(FIXED.refills[0].stories).every(x=>V.validateCard(x,W).ok),'test copy FIXED passes QC (so the feed can be exercised)',Object.values(FIXED.refills[0].stories).map(x=>V.validateCard(x,W).errors));
(async()=>{const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
const open=async(w,h,fix)=>{const pg=await b.newPage();const pe=[];pg.on('pageerror',e=>pe.push(e.message));await pg.setViewport({width:w,height:h});
 if(fix){await pg.setRequestInterception(true);pg.on('request',q=>{if(/\/desk\/cards\.json/.test(q.url()))return q.respond({status:200,contentType:'application/json',body:JSON.stringify(fix)});q.continue()})}
 await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});
 await pg.evaluate(()=>{localStorage.removeItem('rptDesk');tab('studio')});await pg.waitForSelector('#desk .fl',{timeout:30000}).catch(()=>{});await pg.evaluate(()=>DESKP);return{pg,pe}};
const feed=pg=>pg.evaluate(()=>[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey));
for(const [w,h] of [[390,844],[1280,900]]){
 // (1) the shipped fixture: every sample is blocked, so the feed is empty and the QC-failed panel holds the full cards
 {const {pg,pe}=await open(w,h);const Q=await pg.evaluate(()=>{const d=document.querySelector('#desk'),q=d.querySelector('#deskQcf');const bc=[...d.querySelectorAll('.qcf .dk')];
  return{sw:document.documentElement.scrollWidth,iw:innerWidth,feed:d.querySelectorAll('#deskFeed .dk').length,emp:d.querySelector('#deskFeed .emp')?.textContent||'',open:!!q?.open,qcf:[...d.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf),
   tabs:[...d.querySelectorAll('[data-dt]')].map(e=>e.dataset.dt),banner:!!d.querySelector('.sbn'),
   per:bc.map(c=>({sam:/Sample · 29 Nov data · not for posting as is/i.test(c.querySelector('.sam')?.textContent||''),blk:/primary_source_url/.test(c.querySelector('.blk')?.textContent||''),ab:/A\/B: link in reply/.test(c.querySelector('.tg.ab')?.textContent||''),sig:c.querySelectorAll('.sg .qc .s').length,img:!!c.querySelector('.img img'),dl:!!c.querySelector('a[download]'),ro:[...c.querySelectorAll('textarea')].every(t=>t.readOnly),nocopy:!c.querySelector('[data-dcp],[data-dmk],[data-dx]'),fr:/First reply/.test(c.textContent),qc:c.querySelectorAll('.bx:not(.sg) .qc .s').length})),
   nav:document.querySelector('nav button[data-t=studio]').getAttribute('aria-label'),studio:!!document.querySelector('#stCv')&&!!document.querySelector('#capCard')}});
  ok(!pe.length,`${w}px: no page errors`,pe);ok(Q.sw<=Q.iw,`${w}px: no sideways scroll`,{sw:Q.sw,iw:Q.iw});
  ok(Q.feed===0&&/all 5 are blocked/.test(Q.emp)&&Q.open&&Q.qcf.length===5,`${w}px: shipped samples: feed empty, QC-failed panel open with all 5`,Q);
  ok(Q.tabs.join()==='link,btc,macro,breaking,etf,research,all',`${w}px: LINK is the first filter tab`,Q.tabs);
  ok(Q.banner&&Q.per.length===5&&Q.per.every(x=>x.sam&&x.blk&&x.ab&&x.sig===5&&x.img&&x.dl&&x.ro&&x.nocopy&&x.fr&&x.qc===4),`${w}px: each blocked card shows in full (sample band, reasons, A/B arm, signature, QC, image + download), read only, with no copy or mark buttons`,Q.per);
  ok(Q.nav==='Post'&&Q.studio,`${w}px: POST tab keeps the chart studio and captions below the post room`,Q);await pg.close()}
 // (2) the test copy that passes QC: the feed itself
 {const {pg,pe}=await open(w,h,FIXED);const Q=await pg.evaluate(()=>{const cards=[...document.querySelectorAll('#deskFeed .dk')];return{sw:document.documentElement.scrollWidth,iw:innerWidth,keys:cards.map(c=>c.dataset.dkey),link:getComputedStyle(cards[0]).boxShadow,btc:getComputedStyle(cards[1]).boxShadow,
   per:cards.map(c=>({score:c.querySelector('.sc')?.textContent,an:c.querySelectorAll('textarea.tx').length,cp:c.querySelectorAll('[data-dcp]').length,meter:!!c.querySelector('.mtr u'),img:!!c.querySelector('.img img'),dl:!!c.querySelector('a[download]'),src:c.querySelectorAll('ol.src li').length,pri:/https:\/\//.test(c.querySelector('.pri')?.textContent||''),qc:c.querySelectorAll('.bx:not(.sg) .qc .s').length,sig:c.querySelectorAll('.sg .qc .s').length,ab:/A\/B: link in reply/.test(c.querySelector('.tg.ab')?.textContent||''),rep:/72h/.test(c.querySelector('.tg.rp')?.textContent||''),mk:!!c.querySelector('[data-dmk=posted]')&&!!c.querySelector('[data-dmk=skipped]'),xoff:c.querySelector('.b.x')?.getAttribute('aria-disabled')==='true',sam:!!c.querySelector('.sam'),brk:!!c.querySelector('.tg.brk')}))}});
  ok(!pe.length&&Q.sw<=Q.iw,`${w}px feed: no page errors, no sideways scroll`,{pe,sw:Q.sw});
  ok(JSON.stringify(Q.keys)===JSON.stringify(ORDER),`${w}px feed: LINK first, then BTC by score then recency, then macro`,Q.keys);
  ok(Q.link!=='none'&&Q.link!==Q.btc,`${w}px feed: LINK cards carry their own accent`,{link:Q.link,btc:Q.btc});
  ok(Q.per.every(x=>x.an===4&&x.cp===4&&x.meter&&x.img&&x.dl&&x.src>0&&x.pri&&x.qc===4&&x.sig===5&&x.ab&&x.rep&&x.mk&&x.xoff&&x.sam&&/\/10/.test(x.score)),`${w}px feed: every card has score, 3 angles + first reply with copy, 280 marker, image + download, sources + primary link, QC, signature, A/B arm, 72h badge, Mark posted / Skip; Open in X off on samples`,Q.per);
  ok(Q.per[1].brk&&Q.per.filter(x=>x.brk).length===1,`${w}px feed: BREAKING shows as a desk label on the breaking-lane card only`,Q.per.map(x=>x.brk));
  if(w===390){
   const f=await pg.evaluate(()=>{const c=s=>document.querySelector(s).click(),n=()=>[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey);const o={};
    c('[data-dt=link]');o.link=n();c('[data-dt=macro]');o.macro=n();c('[data-dt=research]');o.research=n();c('[data-dt=etf]');o.etf=n();c('[data-dt=breaking]');o.breaking=n();c('[data-dt=all]');
    document.querySelector('#deskFeed .dk [data-dmk=posted]').click();o.afterPost=n();o.ls=JSON.parse(localStorage.rptDesk).m;c('[data-ds=posted]');o.posted=n();c('[data-ds=new]');
    document.querySelector('#deskFeed .dk [data-dmk=skipped]').click();c('[data-ds=skipped]');o.skipped=n();c('[data-ds=any]');o.any=n().length;return o});
   ok(f.link.join()==='link-fidelity-horn-linknyc-20261129'&&f.macro.join()==='macro-fed-blackout-hike-pricing-20261128'&&f.research.join()==='btc-etf-outflow-streak-pace-20261127'&&f.etf.join()==='link-fidelity-horn-linknyc-20261129,btc-etf-outflow-streak-pace-20261127'&&f.breaking.join()==='btc-strategy-saylor-tracker-20261129','filters: LINK, macro, research, ETF / flows, breaking',f);
   ok(f.afterPost.length===4&&f.ls['link-fidelity-horn-linknyc-20261129']?.st==='posted'&&f.posted.join()==='link-fidelity-horn-linknyc-20261129'&&f.skipped.join()==='btc-strategy-saylor-tracker-20261129'&&f.any===5,'Mark posted / Skip: stored in localStorage, status filters follow',f);
   await pg.reload({waitUntil:'domcontentloaded'});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});await pg.evaluate(()=>tab('studio'));await pg.waitForSelector('#desk .fl',{timeout:30000}).catch(()=>{});await pg.evaluate(()=>DESKP);
   const r=await pg.evaluate(()=>({f:JSON.parse(localStorage.rptDesk).f,keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey+':'+e.dataset.st)}));
   ok(r.f.st==='any'&&r.keys.includes('link-fidelity-horn-linknyc-20261129:posted')&&r.keys.includes('btc-strategy-saylor-tracker-20261129:skipped'),'marks and filters survive a reload',r);
   const e=await pg.evaluate(()=>{const ta=document.querySelector('#deskFeed .dk textarea.tx'),w=ta.closest('[data-dan]');ta.value='BTC up 14% \u2014 '+'q'.repeat(520);ta.dispatchEvent(new Event('input',{bubbles:true}));
    const o={n:w.querySelector('[data-dn]').textContent,bad:w.querySelector('[data-dn]').classList.contains('bad'),le:w.querySelector('[data-dle]').textContent,reset:!w.querySelector('[data-drs]').hidden};w.querySelector('[data-drs]').click();o.back=w.querySelector('[data-dle]').textContent===''&&w.querySelector('[data-drs]').hidden;return o});
   ok(/\/500$/.test(e.n)&&e.bad&&/dash/.test(e.le)&&/over 500/.test(e.le)&&e.reset&&e.back,'angle 1 edit: live counter, inline lint, Reset restores the card text',e);
  }
  await pg.close()}
 // (3) one card broken in the served file: hidden from the feed, reasons listed
 if(w===390){const bad=clone(FIXED);const s3=bad.refills[0].stories.s3;s3.angles[1].text='Rates up #macro';delete s3.visual.img;
  const {pg}=await open(w,h,bad);const g=await pg.evaluate(()=>({keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),qcf:[...document.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf+' '+e.textContent)}));
  ok(JSON.stringify(g.keys)===JSON.stringify(ORDER.slice(0,4))&&g.qcf.length===1&&/^macro-fed/.test(g.qcf[0])&&/hashtag/.test(g.qcf[0])&&/no chart image/.test(g.qcf[0]),'a failing card is hidden from the feed and its reasons listed in the QC-failed panel',g);await pg.close()}
}
await b.close();console.log('FAILS: '+F.length);process.exit(F.length?1:0)})().catch(e=>{console.log('FAIL crashed: '+e.message);console.log('FAILS: 1');process.exit(1)});
