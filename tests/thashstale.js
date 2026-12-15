// thashstale.js (16 Dec, data runs 49536381664 and 49611052259): the hashrate ("hash") card must never vanish. blockchain.com sometimes answers with no usable
// points; the card then used to be in neither SIG nor SIGSTALE and the live smoke (qa/card-presence.js, unchanged) rolled the deploy back
// ("FAIL hash: missing from SIG and SIGSTALE"). Now: empty/short hashrate = the source failed; a saved copy makes the card stale ("Hashrate data delayed,
// last update <UTC time>"), no previous value lists it as "Hashrate data unavailable". Never a number. Cases: NORMAL (unchanged), EMPTY (no saved copy),
// EMPTY_SAVED (a copy from an earlier load), and card-presence on NORMAL and on two builds (a copy of index.html whose hashrate URL answers empty / 503; before the fix the 503 build lost the card).
const p=require('puppeteer-core'),fs=require('fs'),path=require('path'),http=require('http'),net=require('net'),{execFile}=require('child_process');
const URL=process.env.URL||'http://localhost:8765/index.html',ROOT=path.join(__dirname,'..');
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,900):''));if(!c)F.push(n)};
const HASH=/api\.blockchain\.info\/charts\/hash-rate/;
const freePort=async()=>{for(const q of (process.env.HASHSTALE_PORTS||'8790,8791,8792,8793,8794,8795,8797,8798,8799').split(',').map(Number)){const f=await new Promise(r=>{const s=net.createServer();s.once('error',()=>r(false));s.listen(q,'127.0.0.1',()=>s.close(()=>r(true)))});if(f)return q}throw new Error('no free port')};
// mode: 'normal' = the app's own request goes through (frozen recording); 'empty' = blockchain.com answers 200 with no points; 'down' = the request fails
async function run(name,steps){const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
 const pg=await b.newPage();await pg.setViewport({width:412,height:915});const errs=[];pg.on('pageerror',e=>errs.push(e.message));let mode='normal';
 await pg.setRequestInterception(true);
 pg.on('request',q=>{if(HASH.test(q.url())){if(mode==='empty')return q.respond({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({status:'ok',name:'Hash Rate',unit:'Hash Rate TH/s',period:'day',values:[]})});if(mode==='down')return q.abort('failed')}q.continue()});
 const load=async m=>{mode=m;await pg.goto(URL+(URL.includes('?')?'&':'?')+'v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
  await pg.waitForFunction(()=>{try{return SIG&&SIG.length>3&&document.documentElement.dataset.ready==='1'}catch(e){return false}},{timeout:150000}).catch(()=>{});await new Promise(r=>setTimeout(r,1500))};
 const read=()=>pg.evaluate(async()=>{const c=SIG.find(x=>x.id==='hash'),s=SIGSTALE.filter(x=>x.id==='hash'),sv=JSON.parse(localStorage.rp_sigd||'null');
  await renderSignals().catch(()=>{});const el=document.querySelector('[data-sid="hash"]');
  return{live:c?{read:c.read,score:c.score}:null,stale:s.map(x=>({stale:x.stale,score:x.score,read:x.read,used:x.usedDate,unavail:!!x.unavailable,why:x.staleWhy})),
   card:el?{stale:el.dataset.stale==='1',text:el.innerText.replace(/\s+/g,' ')}:null,inPost:SIG.some(x=>x.id==='hash'&&x.score>=70),
   savedLast:sv&&sv.H&&sv.H.t?sv.H.t.at(-1):null,hasH:!!(SIGD&&SIGD.H),fmt:SIGD&&SIGD.H&&SIGD.H.t?dU(SIGD.H.t.at(-1))+' '+hmU(SIGD.H.t.at(-1)):null,ids:SIG.map(x=>x.id),staleIds:SIGSTALE.map(x=>x.id),text:document.body.innerText}});
 try{return await steps({load,read,pg,errs})}finally{await b.close()}}
function serveEmptyBuild(kind){const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),re=/https:\/\/api\.blockchain\.info\/charts\/hash-rate\?[^'"`]*/g;
 const n=(html.match(re)||[]).length;const body=n===1?html.replace(re,'/hash-empty.json'):null;const T={'.html':'text/html','.json':'application/json','.js':'text/javascript','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
 const srv=http.createServer((rq,rs)=>{const u=rq.url.split('?')[0];if(u==='/hash-empty.json'){if(kind==='503'){rs.writeHead(503);return rs.end('Service Unavailable')}rs.writeHead(200,{'content-type':'application/json'});return rs.end('{"status":"ok","values":[]}')}
  if(u==='/'||u==='/index.html'){rs.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});return rs.end(body)}
  const f=path.join(ROOT,path.normalize(u));if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){rs.writeHead(404);return rs.end()}rs.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(rs)});
 return{srv,found:n}}
const gate=(url)=>new Promise(res=>execFile('node',['-r','./freeze/preload.js','../qa/card-presence.js',url],{cwd:__dirname,env:{...process.env,QA_READY_MS:'120000',QA_GATE_TIMEOUT:'400'},timeout:420000},(e,so,se)=>res({code:e?e.code:0,out:so+se})));
(async()=>{
 // NORMAL: the recorded hashrate is there; nothing changes
 const N=await run('NORMAL',async({load,read,errs})=>{await load('normal');return{...await read(),errs}});
 ok(N.live&&/EH\/s/.test(N.live.read)&&typeof N.live.score==='number','NORMAL_hash_is_a_live_card_with_its_reading',N.live);
 ok(!N.stale.length&&!N.staleIds.includes('hash')&&N.card&&!N.card.stale&&!/Hashrate data (delayed|unavailable)/.test(N.text),'NORMAL_no_stale_notice',{stale:N.stale,card:N.card&&N.card.text.slice(0,200)});
 ok(!N.errs.length,'NORMAL_no_page_errors',N.errs);
 // EMPTY, no saved copy: listed in SIGSTALE as unavailable, visible, no number
 const E=await run('EMPTY',async({load,read,errs})=>{await load('empty');return{...await read(),errs}});
 ok(!E.live&&E.stale.length===1,'EMPTY_hash_is_in_SIGSTALE_not_SIG',{live:E.live,stale:E.stale});
 const es=E.stale[0]||{};
 ok(es.stale===true&&es.score===null&&es.read==='—'&&es.unavail&&/^Hashrate data unavailable/.test(es.why||''),'EMPTY_stale_unavailable_no_previous_value',es);
 ok(E.card&&E.card.stale&&/UNAVAILABLE/.test(E.card.text)&&/Hashrate data unavailable/.test(E.card.text)&&!/EH\/s|\d+\s*EH/.test(E.card.text),'EMPTY_card_visible_with_notice_and_no_number',E.card);
 ok(!E.inPost&&!E.ids.includes('hash'),'EMPTY_not_a_post_now_or_scored_card',E.ids);
 ok(!E.errs.length,'EMPTY_no_page_errors',E.errs);
 // EMPTY_SAVED: a normal load saves the series; the next load gets nothing from blockchain.com -> stale with the real last-update time, no number
 for(const m of ['empty','down']){const S=await run('EMPTY_SAVED_'+m,async({load,read,errs})=>{await load('normal');const a=await read();await load(m);return{a,...await read(),errs}});
  const s=S.stale[0]||{};const want=S.fmt;
  ok(S.a.savedLast!=null&&!S.live&&S.stale.length===1&&S.hasH,'EMPTY_SAVED_'+m+'_hash_in_SIGSTALE_using_the_saved_copy',{saved:S.a.savedLast,live:S.live,stale:S.stale,hasH:S.hasH});
  ok(s.stale===true&&s.score===null&&s.read==='—'&&!s.unavail&&!!want&&s.why&&s.why.startsWith('Hashrate data delayed, last update '+want),'EMPTY_SAVED_'+m+'_notice_names_the_last_update_UTC_time',{want,why:s.why});
  ok(s.why&&!/\d\s*EH|\$|\d{3,}/.test(s.why.replace(want,'').replace(/\d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d UTC/g,'')),'EMPTY_SAVED_'+m+'_no_number_invented_in_the_notice',s.why);
  ok(S.card&&S.card.stale&&/Hashrate data delayed, last update/.test(S.card.text)&&!/EH\/s/.test(S.card.text),'EMPTY_SAVED_'+m+'_card_visible_with_notice',S.card);
  ok(!S.inPost&&!S.ids.includes('hash'),'EMPTY_SAVED_'+m+'_not_scored_or_post_now',S.ids);ok(!S.errs.length,'EMPTY_SAVED_'+m+'_no_page_errors',S.errs)}
 // card-presence (qa/card-presence.js, unchanged): passes on the normal build and on a build whose hashrate answer is empty
 const g1=await gate(URL);ok(g1.code===0&&/0 failures/.test(g1.out)&&!/FAIL hash/.test(g1.out),'NORMAL_card_presence_passes',g1.out.slice(-400));
 for(const kind of ['empty','503']){const {srv,found}=serveEmptyBuild(kind);ok(found===1,'BUILD_'+kind+'_patched_exactly_one_hashrate_url',found);
  if(found===1){const port=await freePort();await new Promise(r=>srv.listen(port,'127.0.0.1',r));
   try{const g2=await gate('http://127.0.0.1:'+port+'/index.html');ok(g2.code===0&&/ 0 failures/.test(g2.out)&&!/FAIL hash/.test(g2.out),'BUILD_'+kind+'_card_presence_passes_with_hash_in_SIGSTALE',g2.out.slice(-400))}finally{srv.close()}}}
 console.log('FAILS: '+F.length);process.exit(F.length?1:0)})().catch(e=>{console.error(e);console.log('FAILS: 1');process.exit(1)});

