// tdeskguard.js (17 Dec 2026): run 49965027866 smoke failed with pageerror "DeskValidate is not defined" at deskCard (index.html:2313)
// when shared/desk-validate.js did not load. The page must never throw when the validator is missing, late or fails once:
//   404 (every try): one cache-busted retry, then the Post tab shows "Validator unavailable" and the cards read-only as unvalidated;
//   404 once (transient): the retry loads the validator and the cards render validated as usual;
//   slow (4 s): no error, cards render validated.
// Every case: no pageerror, and the other tabs (Today) still render. Serves the repo itself on 127.0.0.1 (free port 8790-8799, never 8796).
// node tests/tdeskguard.js
const p=require('puppeteer-core'),fs=require('fs'),path=require('path'),http=require('http'),net=require('net');
const ROOT=process.env.ROOT||path.join(__dirname,'..');
const F=[];const ok=(c,n,x)=>{console.log((c?'PASS ':'FAIL ')+n+(x!==undefined&&!c?' :: '+JSON.stringify(x).slice(0,600):''));if(!c)F.push(n)};
const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.css':'text/css'};
const free=port=>new Promise(res=>{const s=net.createServer();s.once('error',()=>res(false));s.once('listening',()=>s.close(()=>res(true)));s.listen(port,'127.0.0.1')});
(async()=>{
  let port=0;for(const q of [8790,8791,8792,8793,8794,8795,8797,8798,8799])if(await free(q)){port=q;break}
  if(!port){console.log('FAIL no free port in 8790-8799 (not 8796)');process.exit(1)}
  const srv=http.createServer((req,res)=>{let u=decodeURIComponent(req.url.split('?')[0]);if(u.endsWith('/'))u+='index.html';const f=path.join(ROOT,u);
    if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nf')}
    res.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream','cache-control':'no-store'});fs.createReadStream(f).pipe(res)});
  await new Promise(r=>srv.listen(port,'127.0.0.1',r));
  const base=`http://127.0.0.1:${port}/index.html`;
  const b=await p.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
  const run=async mode=>{const pg=await b.newPage();const errs=[],vreq=[];let n=0;
    pg.on('pageerror',e=>errs.push(e.message.split('\n')[0]+' @ '+((e.stack||'').split('\n')[1]||'').trim()));
    await pg.setRequestInterception(true);
    pg.on('request',r=>{if(/\/shared\/desk-validate\.js/.test(r.url())){n++;vreq.push(r.url().replace(/.*\/shared/,'shared'));
        if(mode==='404'||(mode==='transient'&&n===1))return r.respond({status:404,contentType:'text/html',body:'not found'});
        if(mode==='slow')return setTimeout(()=>r.continue().catch(()=>{}),4000);}
      r.continue().catch(()=>{})});
    await pg.setViewport({width:412,height:915});
    await pg.goto(base+'?v='+Date.now(),{waitUntil:'domcontentloaded',timeout:90000});
    await pg.waitForFunction(()=>window.RP_READY,{timeout:60000}).catch(()=>{});
    await pg.evaluate(()=>{localStorage.removeItem('rptDesk');tab('studio')});
    await pg.waitForSelector('#desk article.dk, #desk .emp',{timeout:30000}).catch(()=>{});
    await new Promise(r=>setTimeout(r,1500));
    const s=await pg.evaluate(()=>({dv:typeof window.DeskValidate,today:(document.getElementById('s-today')?.innerText||'').trim().length,
      cards:document.querySelectorAll('#desk article.dk').length,unv:document.querySelectorAll('#desk article.dk[data-unvalidated]').length,
      copies:document.querySelectorAll('#desk [data-dcp], #desk [data-dx]').length,notice:/Validator unavailable/.test(document.getElementById('desk')?.innerText||''),
      loading:/Loading cards/.test(document.getElementById('desk')?.innerText||'')}));
    await pg.evaluate(()=>tab('today'));await new Promise(r=>setTimeout(r,500));
    const t2=await pg.evaluate(()=>(document.getElementById('s-today')?.innerText||'').trim().length);
    await pg.close();return{errs,vreq,s,t2}};
  try{
    const a=await run('404');
    ok(!a.errs.length,'validator 404: no pageerror',a.errs);
    ok(a.vreq.length===2&&/\?retry=/.test(a.vreq[1]||''),'validator 404: retried once with a cache-buster',a.vreq);
    ok(a.s.dv==='undefined'&&a.s.notice,'validator 404: Post tab says "Validator unavailable"',a.s);
    ok(a.s.cards>0&&a.s.unv===a.s.cards&&!a.s.loading,'validator 404: desk cards still render, all marked unvalidated',a.s);
    ok(a.s.copies===0,'validator 404: no Copy / Open in X on unvalidated cards',a.s);
    ok(a.s.today>40&&a.t2>40,'validator 404: Today tab still renders',{today:a.s.today,after:a.t2});
    const t=await run('transient');
    ok(!t.errs.length,'validator 404 once: no pageerror',t.errs);
    ok(t.s.dv==='object'&&t.vreq.length===2,'validator 404 once: retry loaded the validator',{vreq:t.vreq,dv:t.s.dv});
    ok(t.s.cards>0&&t.s.unv===0&&!t.s.notice&&t.s.copies>0,'validator 404 once: cards render validated as usual',t.s);
    ok(t.s.today>40,'validator 404 once: Today tab still renders',t.s.today);
    const s=await run('slow');
    ok(!s.errs.length,'validator slow (4 s): no pageerror',s.errs);
    ok(s.s.dv==='object'&&s.s.cards>0&&s.s.unv===0&&!s.s.notice,'validator slow (4 s): cards render validated',s.s);
    ok(s.s.today>40,'validator slow (4 s): Today tab still renders',s.s.today);
    const n=await run('normal');
    ok(!n.errs.length&&n.s.dv==='object'&&n.s.cards>0&&n.s.unv===0&&n.vreq.length===1,'validator loads normally: unchanged, no retry',{errs:n.errs,vreq:n.vreq,s:n.s});
  }finally{await b.close();srv.close()}
  console.log('\nFAILS:',F.length,JSON.stringify(F));process.exit(F.length?1:0)})().catch(e=>{console.error(e);process.exit(1)});
