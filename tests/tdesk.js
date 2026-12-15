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
const PU='https://www.okx.com/api/v5/public/open-interest';const BASE=clone(JSON.parse(fs.readFileSync(path.join(ROOT,'tests/fixtures/desk-base-card.json'),'utf8')).card);/* test-only base card (29 Nov OKX OI card), see tests/fixtures */const card=f=>{const c=clone(BASE);f&&f(c);return c};
const errs=c=>V.validateCard(c,W).errors.map(e=>e.field+': '+e.msg);
const rej=(name,f,re)=>{const e=errs(card(f));ok(e.length>0&&(!re||e.some(x=>re.test(x))),'rejects: '+name,e)};
const pass=(name,f)=>{const e=errs(card(f));ok(!e.length,'passes: '+name,e)};
const A1=t=>c=>{c.angles[0].text=t},A2=t=>c=>{c.angles[1].text=t},RP=t=>c=>{c.reply=t};
// --- static: one word source, fixture outside data/, no post text rewritten
ok(W.desk&&['never_used','price_target','advice','politics','rule1_labels'].every(k=>W.desk[k]),'shared/banned-words.json has the desk section');
const m=H.match(/^const BANNED_WORDS=(\{.*\});$/m);ok(m&&JSON.stringify(JSON.parse(m[1]))===JSON.stringify(W),'app inlines the same BANNED_WORDS (desk section included)');
ok(/<script src="shared\/desk-validate\.js"><\/script>/.test(H),'app loads shared/desk-validate.js (one validator for app and tests)');
ok(!fs.existsSync(path.join(ROOT,'data/desk.json'))&&!fs.existsSync(path.join(ROOT,'data/cards.json'))&&/'\.\/desk\/cards\.json'/.test(H),'cards load from desk/cards.json; nothing under data/');
ok(RF.sample===true&&Object.values(RF.stories).every(s=>s.visual&&s.visual.img&&fs.existsSync(path.join(ROOT,s.visual.img))),'fixture: sample refill, every card has a served chart image');
// --- base case and the fixture (15 Dec cards from Crypto News GOD, s1 to s5 approved)
pass('clean card (test base card)');
const R=Object.fromEntries(Object.entries(RF.stories).map(([k,s])=>[k,V.validateCard(s,W)]));
const RE=Object.fromEntries(Object.entries(R).map(([k,r])=>[k,r.errors.map(e=>e.field+': '+e.msg)]));
console.log('INFO fixture validator results (politics rule included): '+Object.entries(R).map(([k,r])=>k+' '+RF.stories[k].topic+' '+(r.ok?'PASS':'FAIL '+RE[k].join('; '))).join(' | '));
ok(Object.keys(RF.stories).length===5&&Object.values(R).every(r=>r.ok),'fixture: all 5 cards pass the validator (word rules, politics, primary_source_url, QC)',RE);
ok(Object.values(RF.stories).every(s=>/^https:\/\//.test(s.primary_source_url||'')&&!/\bsell(s|ing)?\b/i.test(s.angles.map(a=>a.text).join(' ')+(s.reply||''))),'fixture: every card has a primary_source_url and no sell wording in the post text');
ok(Object.values(RF.stories).every(s=>V.namesSource(s.angles[0].text,s)),'fixture: every angle 1 names its source in words');
ok(!/[\u2013\u2014]/.test(fs.readFileSync(path.join(ROOT,'desk/cards.json'),'utf8')),'fixture: no em or en dash anywhere in desk/cards.json');
ok(RF.order===undefined&&RF.held_off_post_tab===undefined&&FIX.refills.length===1,'fixture: the source order list and held_off_post_tab are dropped (hiding is per card, by held)');
ok(Object.values(RF.stories).every(s=>s.held!==true&&s.hold_reason===undefined)&&RF.stories.s5.held===false&&RF.stories.s5.topic==='MACRO','fixture: nothing is held on 15 Dec (s5, the 2-year yield card, is released: held false)',Object.values(RF.stories).map(s=>[s.key,s.held]));
ok(typeof RF.sample_band==='string'&&/15 Dec/.test(RF.sample_band)&&/Approved cards/.test(RF.sample_banner)&&/re-read/.test(RF.sample_banner)&&!/[\u2013\u2014]/.test(RF.sample_band+RF.sample_banner),'fixture: band and banner say approved cards, 15 Dec data, re-read before posting',[RF.sample_band,RF.sample_banner]);
ok(/42 bps/.test(RF.stories.s5.angles.map(a=>a.text).join(' '))&&!/2s10s|2-year.{0,30}10-year|10-year/i.test(RF.stories.s5.angles.map(a=>a.text).join(' ')+RF.stories.s5.reply+RF.stories.s5.visual.image_text.stat1_sub+RF.stories.s5.title),'fixture: s5 carries only the 42 bp gap to the 4.25% top, no 2s10s spread (supervisor, 15 Dec)');
// --- held (supervisor ruling, 10 Dec; no card is held in the 15 Dec set): held: true needs a non-empty hold_reason; the app drops held cards (browser tests below)
pass('held: true with a hold_reason',c=>{c.held=true;c.hold_reason='awaiting CPI refresh and number check'});
rej('held: true without a hold_reason',c=>{c.held=true},/hold_reason/);rej('held: true with an empty hold_reason',c=>{c.held=true;c.hold_reason=''},/hold_reason/);rej('held: true with a blank hold_reason',c=>{c.held=true;c.hold_reason='   '},/hold_reason/);
rej('held: "true" (string)',c=>{c.held='true';c.hold_reason='x'},/held/);pass('held: false needs no reason',c=>{c.held=false});pass('a hold_reason on a card that is not held is harmless',c=>{c.hold_reason='old note'});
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
// --- politics (RP WIRE blueprint: no parties, candidates, elections or partisan framing; only the market effect)
rej('politics: a party',A2('Republicans want a vote on it. Up 14%.'),/politics/);rej('politics: a party, other side',A2('Democrats and BTC: up 14%.'),/politics/);rej('politics: GOP',A2('The GOP plan and BTC at 14% up.'),/politics/);
rej('politics: an election',A2('Election week and OI up 14%.'),/politics/);rej('politics: midterms',A2('Ahead of the midterms OI is up 14%.'),/politics/);rej('politics: a candidate',A2('A candidate for president backs BTC. Up 14%.'),/politics/);
rej('politics: a named politician',A2('Trump comments sent BTC up 14%.'),/politics/);rej('politics: partisan framing',A2('A bipartisan bill and OI up 14%.'),/politics/);rej('politics: geopolitics',A2('Geopolitical risk and OI up 14%.'),/politics/);
rej('politics: in the reply',RP('Election odds moved. '+PU),/reply.*politics/);rej('politics: in angle 1',A1('OKX: election week, up 14% in coin terms.'),/angle1.*politics/);
pass('politics: market effect only ("the Fed vote", "Senate", "CFTC nominees")',A2('The Fed vote is Dec 10 and CFTC nominees went to the Senate. OI up 14%.'));
pass('politics: no false hit on Warren Buffett, "primary source", "conservative estimate", "democratic finance"',A2('Warren Buffett, a primary source and a conservative estimate: OI up 14%. Democratic finance is a DeFi phrase.'));
// --- header (the TYPEFORGE image headline) follows the word rules; it is optional
rej('header with an em dash',c=>{c.header='Dots \u2014 before MSCI'},/header.*dash/);rej('header with a hashtag',c=>{c.header='Dots #before MSCI'},/header.*hashtag/);rej('header with politics',c=>{c.header='Election day for BTC'},/header.*politics/);
pass('header: clean',c=>{c.header='Leverage stayed'});pass('header: absent',c=>{delete c.header});
ok(V.validateCard(card(c=>{c.header='Election day for BTC'}),W).checks.find(x=>x.k==='voice').st==='fail','voice line fails on a bad header');
ok(Object.values(RF.stories).every(s=>!/[\u2013\u2014]/.test(JSON.stringify(s.visual)+(s.header||''))),'fixture: no em or en dash in any chart text, desc or header');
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
// --- browser: the POST tab. The shipped fixture is served as is: all five 15 Dec cards in the feed (s5, the 2-year yield card, is released).
const KL='link-etf-assets-fidelity-s1-20261215',KS='btc-strategy-8k-853500-20261214',KO='btc-okx-oi-coins-20261215',KE='btc-etf-outflow-streak-pace-20261201',KF='macro-fed-hike-2y-gap-20261209';
// feed order = deskSort: topic LINK, BTC, macro, rest; score within a topic (desc), then recency, then the card's own order. The streak (9) outscores Strategy (8) and OI (7).
const ORDER=[KL,KE,KS,KO,KF];
ok(JSON.stringify(Object.values(RF.stories).filter(s=>!s.held).sort((a,b)=>({LINK:0,BTC:1,MACRO:2}[a.topic]??9)-({LINK:0,BTC:1,MACRO:2}[b.topic]??9)||b.score.total-a.score.total||a.order-b.order).map(s=>s.key))===JSON.stringify(ORDER),'sort rule applied to the fixture gives LINK, then BTC by score, then macro',ORDER);
(async()=>{const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
const KVU='https://wire.example.test/rpt-wire/refills.json';
const open=async(w,h,fix,kv)=>{const pg=await b.newPage();const pe=[];pg.kvReq=[];pg.fileReq=[];if(kv)await pg.evaluateOnNewDocument(u=>{window.RP_DESK_KV=u},KVU);pg.on('pageerror',e=>pe.push(e.message));await pg.setViewport({width:w,height:h});
 if(fix||kv){await pg.setRequestInterception(true);pg.on('request',q=>{if(q.url().startsWith('https://wire.example.test/')){pg.kvReq.push(q.url());if(kv.mode==='abort')return q.abort();return q.respond({status:kv.status||200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:typeof kv.body==='string'?kv.body:JSON.stringify(kv.body)})}if(/\/desk\/cards\.json/.test(q.url())){pg.fileReq.push(q.url());if(fix)return q.respond({status:200,contentType:'application/json',body:JSON.stringify(fix)})}q.continue()})}
 await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});
 await pg.evaluate(()=>{localStorage.removeItem('rptDesk');tab('studio')});await pg.waitForSelector('#desk .fl',{timeout:30000}).catch(()=>{});await pg.evaluate(()=>DESKP);return{pg,pe}};
for(const [w,h] of [[390,844],[1280,900]]){
 // (1) the shipped fixture: the feed itself
 {const {pg,pe}=await open(w,h);const Q=await pg.evaluate(()=>{const d=document.querySelector('#desk'),cards=[...d.querySelectorAll('#deskFeed .dk')];return{sw:document.documentElement.scrollWidth,iw:innerWidth,keys:cards.map(c=>c.dataset.dkey),link:getComputedStyle(cards[0]).boxShadow,btc:getComputedStyle(cards[1]).boxShadow,
   qcf:!!d.querySelector('#deskQcf'),status:d.querySelector('.dst')?.textContent||'',
   banner:d.querySelector('.sbn span')?.textContent||'',tabs:[...d.querySelectorAll('[data-dt]')].map(e=>e.dataset.dt),
   nav:document.querySelector('nav button[data-t=studio]').getAttribute('aria-label'),studio:!!document.querySelector('#stCv')&&!!document.querySelector('#capCard'),
   per:cards.map(c=>({score:c.querySelector('.sc')?.textContent,an:c.querySelectorAll('textarea.tx').length,cp:c.querySelectorAll('[data-dcp]').length,meter:!!c.querySelector('.mtr u'),img:!!c.querySelector('.img img'),dl:!!c.querySelector('a[download]'),src:c.querySelectorAll('ol.src li').length,pri:/https:\/\//.test(c.querySelector('.pri')?.textContent||''),qc:c.querySelectorAll('.bx:not(.sg) .qc .s').length,sig:c.querySelectorAll('.sg .qc .s').length,ab:/A\/B: link in reply/.test(c.querySelector('.tg.ab')?.textContent||''),rep:/72h/.test(c.querySelector('.tg.rp')?.textContent||''),mk:!!c.querySelector('[data-dmk=posted]')&&!!c.querySelector('[data-dmk=skipped]'),xoff:c.querySelector('.b.x')?.getAttribute('aria-disabled')==='true',band:c.querySelector('.sam')?.textContent||'',brk:!!c.querySelector('.tg.brk')}))}});
  ok(!pe.length&&Q.sw<=Q.iw,`${w}px feed: no page errors, no sideways scroll`,{pe,sw:Q.sw});
  ok(JSON.stringify(Q.keys)===JSON.stringify(ORDER),`${w}px feed: LINK first, then BTC by score (streak, Strategy, OI), then macro (the 2-year yield card)`,Q.keys);
  ok(!Q.qcf&&Q.keys.length===5&&Q.status.match(/(\d+) ready/)?.[1]==='5',`${w}px feed: every card passes QC (no QC-failed panel), nothing is held, status counts 5 ready`,Q.status);
  ok(Q.link!=='none'&&Q.link!==Q.btc,`${w}px feed: LINK cards carry their own accent`,{link:Q.link,btc:Q.btc});
  ok(Q.per.every(x=>x.an===4&&x.cp===4&&x.meter&&x.img&&x.dl&&x.src>0&&x.pri&&x.qc===4&&x.sig===5&&x.ab&&x.rep&&x.mk&&x.xoff&&x.band===RF.sample_band&&/\/10/.test(x.score)&&!x.brk),`${w}px feed: every card has score, 3 angles + first reply with copy, 280 marker, image + download, sources + primary link, QC, signature, A/B arm, 72h badge, Mark posted / Skip, the preview band from the file; Open in X off on the preview`,Q.per);
  ok(Q.banner===RF.sample_banner&&/15 Dec/.test(Q.banner)&&!/10 Dec/.test(Q.banner),`${w}px feed: the banner comes from the file (approved cards, 15 Dec data, re-read before posting)`,Q.banner);
  ok(Q.tabs.join()==='link,btc,macro,crypto,breaking,etf,research,all',`${w}px: LINK is the first filter tab`,Q.tabs);
  ok(Q.nav==='Post'&&Q.studio,`${w}px: POST tab keeps the chart studio and captions below the post room`,Q);
  if(w===390){
   const f=await pg.evaluate(()=>{const c=s=>document.querySelector(s).click(),n=()=>[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),cn=()=>[...document.querySelectorAll('#desk [data-dt]')].map(e=>e.dataset.dt+':'+e.querySelector('em').textContent).join();const o={};o.chips=cn();
    c('[data-dt=link]');o.link=n();c('[data-dt=macro]');o.macro=n();o.macroEmp=document.querySelector('#deskFeed .emp')?.textContent;c('[data-dt=research]');o.research=n();c('[data-dt=etf]');o.etf=n();c('[data-dt=breaking]');o.breaking=n();c('[data-dt=all]');
    document.querySelector('#deskFeed .dk [data-dmk=posted]').click();o.afterPost=n();o.ls=JSON.parse(localStorage.rptDesk).m;c('[data-ds=posted]');o.posted=n();c('[data-ds=new]');
    document.querySelector('#deskFeed .dk [data-dmk=skipped]').click();c('[data-ds=skipped]');o.skipped=n();c('[data-ds=any]');o.any=n().length;return o});
   ok(f.chips==='link:1,btc:3,macro:1,crypto:0,breaking:0,etf:2,research:2,all:5','filter counts: LINK 1, BTC 3, macro 1, ETF 2, research 2, all 5',f.chips);
   ok(f.link.join()===KL&&f.macro.join()===KF&&f.research.join()===[KL,KE].join()&&f.etf.join()===[KL,KE].join()&&f.breaking.length===0,'filters: LINK, macro (the 2-year yield card), research, ETF / flows, breaking',f);
   ok(f.afterPost.length===4&&f.ls[KL]?.st==='posted'&&f.posted.join()===KL&&f.skipped.join()===KE&&f.any===5,'Mark posted / Skip: stored in localStorage, status filters follow',f);
   await pg.reload({waitUntil:'domcontentloaded'});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});await pg.evaluate(()=>tab('studio'));await pg.waitForSelector('#desk .fl',{timeout:30000}).catch(()=>{});await pg.evaluate(()=>DESKP);
   const r=await pg.evaluate(()=>({f:JSON.parse(localStorage.rptDesk).f,keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey+':'+e.dataset.st)}));
   ok(r.f.st==='any'&&r.keys.includes(KL+':posted')&&r.keys.includes(KE+':skipped'),'marks and filters survive a reload',r);
   const e=await pg.evaluate(()=>{const ta=document.querySelector('#deskFeed .dk textarea.tx'),w=ta.closest('[data-dan]');ta.value='BTC up 14% \u2014 '+'q'.repeat(520);ta.dispatchEvent(new Event('input',{bubbles:true}));
    const o={n:w.querySelector('[data-dn]').textContent,bad:w.querySelector('[data-dn]').classList.contains('bad'),le:w.querySelector('[data-dle]').textContent,reset:!w.querySelector('[data-drs]').hidden};w.querySelector('[data-drs]').click();o.back=w.querySelector('[data-dle]').textContent===''&&w.querySelector('[data-drs]').hidden;return o});
   ok(/\/500$/.test(e.n)&&e.bad&&/dash/.test(e.le)&&/over 500/.test(e.le)&&e.reset&&e.back,'angle 1 edit: live counter, inline lint, Reset restores the card text',e);
  }
  await pg.close()}
 // (2) served-file variants: a broken card is hidden and listed; held cards are hidden; held without a reason is blocked
 if(w===390){const bad=clone(FIX);const s3=bad.refills[0].stories.s3;s3.angles[1].text='Rates up #macro';delete s3.visual.img;
  const {pg}=await open(w,h,bad);const g=await pg.evaluate(()=>({keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),qcf:[...document.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf+' '+e.textContent)}));
  ok(JSON.stringify(g.keys)===JSON.stringify([KL,KE,KS,KF])&&g.qcf.length===1&&g.qcf[0].startsWith(KO)&&/hashtag/.test(g.qcf[0])&&/no chart image/.test(g.qcf[0]),'a failing card is hidden from the feed and its reasons listed in the QC-failed panel',g);await pg.close()}
 if(w===390){const hf=clone(FIX);const S=hf.refills[0].stories;S.s2.held=true;S.s2.hold_reason='test hold';S.s3.held=true;delete S.s3.hold_reason;
  const {pg}=await open(w,h,hf);const g=await pg.evaluate(()=>({keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),qcf:[...document.querySelectorAll('.qcf .qi')].map(e=>e.dataset.qcf+' '+e.textContent),all:document.querySelector('#desk').textContent.includes('test hold')}));
  ok(JSON.stringify(g.keys)===JSON.stringify([KL,KE,KF])&&g.qcf.length===1&&g.qcf[0].startsWith(KO)&&/hold_reason/.test(g.qcf[0])&&!g.all,'held cards are hidden from the feed; a held card without a hold_reason fails QC and is listed as blocked',g);await pg.close()}

 // (2b) live refills from the Worker KV path (window.RP_DESK_KV, edge-cached about 60 s) with a fallback to desk/cards.json
 if(w===390){const T0=Date.parse(RF.run_at)||Date.now(),mkS=(s,f)=>{const c=clone(s);f&&f(c);return c},S=FIX.refills[0].stories;
  const kvRefill=(ts,stories)=>Object.assign(clone(FIX.refills[0]),{ts,run_at:new Date(ts).toISOString(),sample:false,sample_band:undefined,sample_banner:undefined,stories});
  const KB='btc-recency-new-20261216',KA='btc-recency-old-20261215',KH='btc-held-test-20261216';
  const old=kvRefill(T0-3600e3,{s1:S.s1,a:mkS(S.s2,c=>{c.key=KA;c.order=50}),dup:mkS(S.s2,c=>{c.title='OLD duplicate of Strategy'})});
  const nw=kvRefill(T0,{s4:S.s4,s3:S.s3,s5:S.s5,b:mkS(S.s2,c=>{c.key=KB;c.order=99}),dupnew:S.s2,h:mkS(S.s3,c=>{c.key=KH;c.held=true;c.hold_reason='test hold'})});
  const feed=async(kv)=>{const {pg,pe}=await open(w,h,FIX,kv);const g=await pg.evaluate(()=>({keys:[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey),src:document.querySelector('.dst')?.dataset.src,st:document.querySelector('.dst')?.textContent,all:document.querySelector('#desk').textContent,band:!!document.querySelector('.sam'),t:[...document.querySelectorAll('#deskFeed .dk h3,#deskFeed .dk .ttl')].map(e=>e.textContent).join('|')}));const o={g,pe,kvReq:pg.kvReq,fileReq:pg.fileReq};await pg.close();return o};
  const a=await feed({body:{schema:'rp-wire-desk/1',refills:[old,nw]}});
  ok(a.g.src==='kv'&&a.fileReq.length===0&&a.kvReq.length===1&&a.kvReq[0]===KVU&&!a.pe.length,'KV: with RP_DESK_KV set the live refills are read once, with no cache-busting query, and desk/cards.json is not fetched',{src:a.g.src,kvReq:a.kvReq,fileReq:a.fileReq,pe:a.pe});
  ok(JSON.stringify(a.g.keys)===JSON.stringify([KL,KE,KS,KB,KA,KO,KF]),'KV: sorted LINK, BTC (score, then recency, then order), macro; held card dropped; a key in two refills shown once, from the newest',a.g.keys);
  ok(!a.g.all.includes('OLD duplicate')&&!a.g.all.includes('test hold')&&!a.g.band&&!/live feed unavailable/.test(a.g.st),'KV: the held card and its reason are not shown; no sample band on live refills; no fallback notice',a.g.st);
  const bad=[['HTTP 500',{status:500,body:'oops'}],['not JSON',{body:'<html>nope'}],['no refills',{body:{refills:[]}}],['bad shape',{body:{refills:[{stories:'x'}]}}],['network error',{mode:'abort'}]];
  for(const [n,k] of bad){const r=await feed(k);
   ok(r.g.src==='file'&&r.fileReq.length===1&&JSON.stringify(r.g.keys)===JSON.stringify(ORDER)&&/live feed unavailable/.test(r.g.st)&&!r.pe.length,`KV fallback (${n}): the app shows desk/cards.json (all 5 cards) with a notice`,{src:r.g.src,keys:r.g.keys,st:r.g.st,pe:r.pe})}
  const nk=await open(w,h,FIX);ok(nk.pg.kvReq.length===0&&(await nk.pg.evaluate(()=>document.querySelector('.dst')?.dataset.src))==='file','KV: with RP_DESK_KV unset (the shipped default) only desk/cards.json is read',nk.pg.kvReq);await nk.pg.close()}
 // (3) card controls on a live (non-preview) refill: Crypto chip, Lead tag, Find on X, header Copy, Open in X, Mark posted text
 if(w===390){const LV=clone(FIX),rf=LV.refills[0];rf.sample=false;delete rf.sample_band;delete rf.sample_banner;
  const cs=clone(rf.stories.s3);cs.key='crypto-eth-etf-flows-20261210';cs.topic='CRYPTO';cs.title='Other crypto control card';cs.order=6;cs.search='ether ETF flows Farside';cs.header='Ether funds';cs.sources=[{url:'https://example.org/eth',title:'OKX example feed'}];cs.primary_source_url='https://example.org/eth';cs.reply='Source: https://example.org/eth';rf.stories.s6=cs;
  const qc=clone(rf.stories.s2);qc.key='btc-quote-control-20261210';qc.title='Quote control card';qc.order=7;qc.quote={url:'https://x.com/okx/status/123',by:'@okx',text:'OKX example quote'};rf.stories.s7=qc;
  ok(V.validateCard(cs,W).ok&&V.validateCard(qc,W).ok,'control test fixture: the CRYPTO card and the quote card pass QC',[V.validateCard(cs,W).errors,V.validateCard(qc,W).errors]);
  const {pg,pe}=await open(w,h,LV);await pg.evaluate(()=>{window.__opened=[];window.open=u=>{window.__opened.push(u);return null};Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.__clip=t}},configurable:true})});
  const Z=await pg.evaluate(()=>{const c=s=>document.querySelector(s).click(),n=()=>[...document.querySelectorAll('#deskFeed .dk')].map(e=>e.dataset.dkey);const o={};
   o.chips=[...document.querySelectorAll('#desk .fl:not(.st) button')].map(e=>e.dataset.dt+':'+e.querySelector('em').textContent);o.banner=!!document.querySelector('.sbn');o.band=!!document.querySelector('.sam');
   c('[data-dt=crypto]');o.crypto=n();c('[data-dt=all]');o.all=n().length;
   o.lead=[...document.querySelectorAll('#deskFeed .dk')].filter(e=>e.querySelector('.tg.ld')).map(e=>e.dataset.dkey);o.leadText=document.querySelector('.tg.ld')?.textContent;
   o.fx=[...document.querySelectorAll('#deskFeed .dk')].map(e=>({k:e.dataset.dkey,q:!!e.querySelector('.qt a[href*="x.com/okx"]'),f:e.querySelector('[data-dfx] a')?.getAttribute('href')||null,t:e.querySelector('[data-dfx] a')?.textContent||null,tg:e.querySelector('[data-dfx] a')?.target}));
   o.hl=[...document.querySelectorAll('#deskFeed .dk')].map(e=>({k:e.dataset.dkey,h:e.querySelector('[data-dht]')?.textContent,cp:!!e.querySelector('[data-dch]')}));return o});
  ok(!pe.length,'controls: no page errors',pe);
  ok(Z.chips.join()==='link:1,btc:4,macro:1,crypto:1,breaking:0,etf:3,research:2,all:7'&&!Z.banner&&!Z.band,'Crypto filter chip: after Macro, counts per type (the control card key says etf flows, so it also counts under ETF / flows); no preview banner or band on a live refill',Z);
  ok(Z.crypto.join()==='crypto-eth-etf-flows-20261210'&&Z.all===7,'Crypto filter shows only the other-crypto card',Z);
  ok(Z.lead.join()===KL&&Z.leadText==='Lead','Lead tag on the order 1 story only',Z);
  const SRC=Object.fromEntries(Object.values(LV.refills[0].stories).map(x=>[x.key,x]));
  ok(Z.fx.every(x=>SRC[x.k].quote?.url?(x.f===null&&x.q):(x.f==='https://x.com/search?q='+encodeURIComponent(SRC[x.k].search)+'&src=typed_query&f=live'&&x.t==='Find on X'&&x.tg==='_blank'))&&Z.fx.filter(x=>x.f).length===6,'Find on X: an x.com search URL built from the card search line, only when there is no confirmed quote',Z.fx);
  ok(Z.hl.length===7&&Z.hl.every(x=>x.cp&&x.h===SRC[x.k].header),'header: shown on every card with its own Copy',Z.hl);
  const K='btc-quote-control-20261210',K3=KL;
  const X=await pg.evaluate(async(K,K3)=>{const q=(k,s)=>document.querySelector('#deskFeed .dk[data-dkey="'+k+'"] '+s),o={};
   q(K,'[data-dch]').click();await new Promise(r=>setTimeout(r,50));o.hdrClip=window.__clip;
   o.before=q(K,'[data-dmk=posted]').classList.contains('rdy');
   const ta=q(K,'textarea.tx');ta.value='EDITED '+ta.value;ta.dispatchEvent(new Event('input',{bubbles:true}));o.edited=ta.value;
   q(K,'[data-dx]').click();o.opened=window.__opened.slice();o.after=q(K,'[data-dmk=posted]').classList.contains('rdy');o.xo=JSON.parse(localStorage.rptDesk).xo;
   o.other=q(K3,'[data-dmk=posted]').classList.contains('rdy');
   q(K,'[data-dmk=posted]').click();o.m=JSON.parse(localStorage.rptDesk).m[K];o.xoGone=!(JSON.parse(localStorage.rptDesk).xo||{})[K];
   // second card: copy angle 2, edit it, then mark posted: the saved angle and text follow the last Copy
   const ta2=q(K3,'textarea.tx[data-dtx$="|1"]');ta2.value=ta2.value+' EDIT2';ta2.dispatchEvent(new Event('input',{bubbles:true}));q(K3,'[data-dcp$="|1"]').click();q(K3,'[data-dmk=posted]').click();o.m3=JSON.parse(localStorage.rptDesk).m[K3];o.ta2=ta2.value;
   document.querySelector('[data-ds=any]').click();q(K,'[data-dmk=undo]')?.click();o.undone=!JSON.parse(localStorage.rptDesk).m[K];return o},K,K3);
  ok(X.hdrClip===SRC[K].header,'header Copy puts the headline on the clipboard',X.hdrClip);
  ok(X.before===false&&X.other===false&&X.after===true&&X.opened.length===1&&/^https:\/\/x\.com\/intent\/post\?text=EDITED/.test(X.opened[0])&&X.opened[0].includes('&url='+encodeURIComponent(SRC[K].quote.url))&&X.xo&&X.xo[K],'Open in X: composer opened with the edited text and the quote, Mark posted turns green (and only on that card)',X);
  ok(X.m&&X.m.st==='posted'&&X.m.a===0&&X.m.text===X.edited&&typeof X.m.at==='number'&&X.xoGone,'Mark posted saves the status, the angle, the final text in the box and the time; the green reminder clears',X.m);
  ok(X.m3&&X.m3.a===1&&X.m3.text===X.ta2&&/EDIT2$/.test(X.m3.text),'Mark posted after copying angle 2 saves angle 2 and its edited text',X.m3);
  ok(X.undone,'Undo removes the mark',X);
  // the green state survives a reload; Skip clears it
  const R2=await pg.evaluate(K=>{const o=JSON.parse(localStorage.rptDesk);o.xo={[K]:Date.now()};localStorage.rptDesk=JSON.stringify(o)},K);
  await pg.reload({waitUntil:'domcontentloaded'});await pg.waitForFunction(()=>window.RP_READY,{timeout:120000}).catch(()=>{});await pg.evaluate(()=>tab('studio'));await pg.waitForSelector('#deskFeed .dk',{timeout:30000}).catch(()=>{});
  const G=await pg.evaluate(()=>({rdy:[...document.querySelectorAll('#deskFeed .dk')].filter(e=>e.querySelector('[data-dmk=posted].rdy')).map(e=>e.dataset.dkey)}));
  ok(G.rdy.join()===K,'green Mark posted survives a reload',G);await pg.close()}
}
await b.close();console.log('FAILS: '+F.length);process.exit(F.length?1:0)})().catch(e=>{console.log('FAIL crashed: '+e.message);console.log('FAILS: 1');process.exit(1)});
