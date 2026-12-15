// tcardretry.js (16 Dec supervisor ruling, runs 49536381664 / 49611052259): the live smoke's card-presence gate looks once more, after a wait
// (default 60 s, QA_CARD_RETRY_MS here shortened) on a FRESH page load, before it fails and rolls the site back. Cases against a stub page served locally:
//  RECOVER   hash missing on the first load, present (in SIGSTALE with stale:true + staleWhy) on the second -> exit 0, retried once, a second page load happened
//  GONE      hash missing on both loads -> exit 1, "FAIL hash: missing from SIG and SIGSTALE", exactly two page loads (one retry, no more)
//  CLEAN     everything live on the first load -> exit 0, no retry, one page load
//  STALE_OK  hash only as a stale placeholder on the first load -> counts as present: exit 0, no retry
//  BADSTALE  hash in SIGSTALE without stale:true -> still a failure after the retry (the retry never loosens the rules)
const fs=require('fs'),path=require('path'),http=require('http'),net=require('net'),{execFile}=require('child_process');
const ROOT=path.join(__dirname,'..'),CP=path.join(ROOT,'qa','card-presence.js');
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,900):''));if(!c)F.push(n)};
const src=fs.readFileSync(CP,'utf8');ok(/QA_CARD_RETRY_MS[^\n]*:60000/.test(src),'default wait before the retry is 60 s');
const BASE=['mayer','rainbow','ethbtc','2y','wrsi','fundBTC','hash','halv','gold','pi','dd','stable','fundETH','oicapBTC','oicapETH'];
const freePort=async()=>{for(const q of (process.env.CARDRETRY_PORTS||'8792,8793,8794,8795,8797,8798,8799,8790').split(',').map(Number)){const f=await new Promise(r=>{const s=net.createServer();s.once('error',()=>r(false));s.listen(q,'127.0.0.1',()=>s.close(()=>r(true)))});if(f)return q}throw new Error('no free port')};
// per load: 'live' (hash a normal card), 'missing' (hash in neither list), 'stale' (placeholder, stale:true + staleWhy), 'badstale' (in SIGSTALE without stale:true)
const page=m=>{const live=BASE.filter(id=>id!=='hash'||m==='live'),st=m==='stale'?[{id:'hash',stale:true,staleWhy:'Hashrate data unavailable: stub'}]:m==='badstale'?[{id:'hash',staleWhy:'x'}]:[];
 return '<!doctype html><html data-ready="1"><body><script>var SIG='+JSON.stringify(live.map(id=>({id})))+';var SIGSTALE='+JSON.stringify(st)+';var SIGT={}<\/script></body></html>'};
async function run(name,modes){let loads=0;const srv=http.createServer((rq,rs)=>{if(rq.url.split('?')[0]!=='/index.html'){rs.writeHead(404);return rs.end()}
  const m=modes[Math.min(loads,modes.length-1)];loads++;rs.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});rs.end(page(m))});
 const port=await freePort();await new Promise(r=>srv.listen(port,'127.0.0.1',r));const t0=Date.now();
 const env={...process.env,QA_NET:'block',QA_CARD_RETRY_MS:'1500',QA_READY_MS:'30000',QA_GATE_TIMEOUT:'200'};delete env.FREEZE_T0;
 const r=await new Promise(res=>execFile('node',[CP,'http://127.0.0.1:'+port+'/index.html'],{env,timeout:240000},(e,so,se)=>res({code:e?e.code:0,out:so+se})));srv.close();return{name,...r,loads,s:(Date.now()-t0)/1000}}
(async()=>{
 const A=await run('RECOVER',['missing','stale']);
 ok(A.code===0&&A.loads===2&&/retrying once after 1\.5s on a fresh page load/.test(A.out)&&/attempt 2 passed/.test(A.out)&&/ 0 failures/.test(A.out)&&!/^FAIL /m.test(A.out.split('attempt 2 passed')[1]||''),'RECOVER_passes_on_the_second_try_after_a_fresh_page_load',{code:A.code,loads:A.loads,out:A.out.slice(-500)});
 ok(/attempt 1: .*FAIL|attempt 1: .*hash: missing from SIG and SIGSTALE/.test(A.out),'RECOVER_first_miss_is_reported_not_hidden',A.out.slice(0,500));
 const G=await run('GONE',['missing']);
 ok(G.code===1&&G.loads===2&&/FAIL hash: missing from SIG and SIGSTALE/.test(G.out)&&/attempt 2 also failed/.test(G.out),'GONE_fails_when_absent_on_both_tries_after_exactly_one_retry',{code:G.code,loads:G.loads,out:G.out.slice(-500)});
 const C=await run('CLEAN',['live']);ok(C.code===0&&C.loads===1&&!/retrying/.test(C.out)&&/ 0 failures/.test(C.out),'CLEAN_passes_first_try_with_no_retry_and_no_wait',{code:C.code,loads:C.loads,out:C.out.slice(-300)});
 const S=await run('STALE_OK',['stale']);ok(S.code===0&&S.loads===1&&!/retrying/.test(S.out),'STALE_placeholder_counts_as_present_no_retry',{code:S.code,loads:S.loads,out:S.out.slice(-300)});
 const B=await run('BADSTALE',['badstale']);ok(B.code===1&&B.loads===2&&/FAIL hash: in SIGSTALE without stale:true/.test(B.out),'BADSTALE_still_fails_after_the_retry',{code:B.code,loads:B.loads,out:B.out.slice(-300)});
 console.log('FAILS: '+F.length);process.exit(F.length?1:0)})().catch(e=>{console.error(e);console.log('FAILS: 1');process.exit(1)});

