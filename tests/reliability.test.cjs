const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),crypto=require('node:crypto'),vm=require('node:vm');
const createRequire=require('node:module').createRequire;
const dep=process.env.MANABI_TEST_DEPS?createRequire(process.env.MANABI_TEST_DEPS):require;
const {chromium}=dep('playwright-core');
const html=fs.readFileSync(process.env.MANABI_HTML||'index.html','utf8');
let server,browser,base;
test.before(async()=>{
 const portable=process.env.CHROMIUM_PATH?null:dep('@sparticuz/chromium').default;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||await portable.executablePath(),headless:true,args:portable?.args.filter(x=>x!=='--single-process')||[]});
 server=http.createServer((q,r)=>{if(q.url!=='/')return r.writeHead(404).end();r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port+'/';
});
test.after(async()=>{await browser?.close();if(server)await new Promise(ok=>server.close(ok));});
async function flow(fn,options={}){
 const c=await browser.newContext(options);
 try{const p=await c.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));await fn(p,c);assert.deepEqual(errors,[]);}finally{await c.close();}
}
const ready=p=>p.waitForFunction(()=>document.documentElement.dataset.manabiReady==='true');const boot=async p=>{await p.goto(base);await ready(p);};
test('all executable scripts parse; authored curriculum and protected papers are byte-identical',()=>{
 let count=0;const hashes={r15protected:'880c073f319066cba77f7ad5709c8ac33b2de5c21b18f363c327ea339ba7ce4b',r5data:'a77f67c061b0147318b78e1446c157685fe83a2c2c3bd03aeea6a99137c337bf',data:'077e5524c7d4826599199ae9b3b54a3ec9ac7ea138f88f442a8a9bcdbce20a6f'};
 for(const [,attributes,body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
  if(attributes.includes('application/json')){const id=/id="([^"]+)"/.exec(attributes)[1];assert.equal(crypto.createHash('sha256').update(body).digest('hex'),hashes[id],id);delete hashes[id];}
  else {new vm.Script(body);count++;}
 }
 assert.equal(count,22);assert.deepEqual(hashes,{});
});
test('reviewed EN and DE glosses accept individual answers without cross-sense matching',async()=>flow(async p=>{
 await boot(p);const result=await p.evaluate(()=>{
 const g=(l,id,a,dir='recognition')=>ML6.grade(ML6.vocabularyQuestion(l,id,dir),a);
 return [g('en',30,'to begin'),g('en',64,'can do'),g('en',70,'I'),g('de',20,'Klassenzimmer'),g('de',70,'mir'),g('en',150,'early'),g('de',248,'schnell'),g('en',229,'to draw'),g('de',749,'schreiben'),g('en',30,'to begin','production'),g('en',30,'はじめます','production')];});
 assert.deepEqual(result,[true,true,true,true,true,false,false,false,false,false,true]);
}));
test('grading in the practice dialog commits the answer once and survives reload',async()=>flow(async p=>{
 await boot(p);
 assert.equal(await p.evaluate(()=>ML6.openQueue('en',['v30:recognition'])),true);
 await p.locator('[data-ml6-answer]').fill('to begin');await p.locator('[data-ml6-check]').click();
 assert.match(await p.locator('[data-ml6-feedback]').innerText(),/correct/i);
 const n=()=>p.evaluate(()=>Object.values(JSON.parse(localStorage.getItem(KEY)).ml.evidence.en).filter(x=>x.subject==='v30:recognition'&&x.ok).length);
 await p.waitForFunction(()=>Object.values(JSON.parse(localStorage.getItem(KEY)).ml.evidence.en).some(x=>x.subject==='v30:recognition'&&x.ok));
 assert.equal(await n(),1);await p.reload();await ready(p);assert.equal(await n(),1);
}));
test('a stale tab cannot overwrite the other tab or start a misleading session',async()=>flow(async(p,c)=>{
 await boot(p);const q=await c.newPage();await boot(q);
 await p.evaluate(()=>{S.settings.daily=55;save();});
 await q.evaluate(()=>{S.settings.newWords=8;save();});
 assert.equal(await q.evaluate(()=>ML6.openQueue('en',['v30:recognition'])),false);
 assert.match(await q.locator('#manabiStorageConflict').textContent(),/Reload/);
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem(KEY)).settings.daily),55);
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem(KEY)).settings.newWords),15);
 await q.reload();await ready(q);await q.evaluate(()=>{S.settings.newWords=8;save();});
 assert.deepEqual(await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem(KEY)).settings;return [s.daily,s.newWords];}),[55,8]);
}));
test('debounced draft and Save & pause resume on the same question after reload',async()=>flow(async p=>{
 await boot(p);assert.equal(await p.evaluate(()=>ML6.openQueue('en',['v30:recognition','v64:recognition'])),true);
 await p.locator('[data-ml6-answer]').fill('to begin');
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem(KEY)).ml6Resume?.en?.draft==='to begin');
 await p.locator('[data-ml6-pause]').click();
 await p.waitForFunction(()=>!document.querySelector('.ml6-dialog[open]'));await p.reload();await ready(p);
 await p.evaluate(()=>ML6.open('en'));assert.match(await p.locator('.ml6-dialog').innerText(),/same language/i);
 await p.locator('[data-ml6-resume]').click();assert.equal(await p.locator('[data-ml6-answer]').inputValue(),'to begin');
}));
test('backup import rejects bad data and failed writes, then restores validated data',async()=>flow(async p=>{
 await boot(p);await p.locator('.ml-preview-chrome.settings-icon').click();
 const before=await p.evaluate(()=>localStorage.getItem(KEY));
 const incoming=JSON.parse(before);incoming.settings.daily=55;
 const upload=async(bytes,accept=false)=>{if(accept)p.once('dialog',d=>d.accept());await p.locator('#mlPreviewContent [data-import-file]').setInputFiles({name:'manabi-backup.json',mimeType:'application/json',buffer:Buffer.from(bytes)});};
 await upload('{"version":99}');
 await p.waitForFunction(()=>!!document.querySelector('#mlPreviewGate')?.textContent);
 assert.equal(await p.evaluate(()=>localStorage.getItem(KEY)),before);
 await p.evaluate(()=>{window.originalStorageWrite=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===KEY)throw new DOMException('Injected quota failure with no fallback','UnknownError');return originalStorageWrite.call(this,k,v);};});
 await upload(JSON.stringify(incoming),true);
 await p.waitForFunction(()=>!!document.querySelector('#mlPreviewGate')?.textContent);
 assert.deepEqual(await p.evaluate(()=>[S.settings.daily,localStorage.getItem(KEY)]),[40,before]);
 await p.evaluate(()=>{Storage.prototype.setItem=originalStorageWrite;});await p.reload();await ready(p);await p.locator('.ml-preview-chrome.settings-icon').click();
 await upload(JSON.stringify(incoming),true);
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem(KEY)).settings.daily===55);
 await p.reload();await ready(p);assert.equal(await p.evaluate(()=>S.settings.daily),55);
}));
test('no local voice: ordinary listening cannot start and general practice queues text',async()=>flow(async p=>{
 await p.addInitScript(()=>Object.defineProperty(SpeechSynthesis.prototype,'getVoices',{value:()=>[],configurable:true}));
 await boot(p);assert.equal(await p.evaluate(()=>ML6.open('en')),true);
 await p.locator('[data-ml6-mode]').selectOption('listening');
 assert.equal(await p.locator('[data-ml6-start]').isDisabled(),true);
 assert.match(await p.locator('[data-ml6-count]').textContent(),/not assessed/);
 await p.locator('[data-ml6-mode]').selectOption('static');
 await p.locator('[data-ml6-start]').click();
 assert.equal(await p.evaluate(()=>S.ml6Resume.en.ids.every(id=>!ML6.resolve('en',id).audio)),true);
}));
test('ordinary vocabulary listening excludes ambiguous isolated homophones even if a voice is available',async()=>flow(async p=>{
 await p.addInitScript(()=>{Object.defineProperty(SpeechSynthesis.prototype,'getVoices',{value:()=>[{lang:'ja-JP',localService:true,name:'Test voice'}],configurable:true}); Math.random=()=>0.5;});
 await boot(p);assert.equal(await p.evaluate(()=>ML6.open('en')),true);
 await p.locator('[data-ml6-mode]').selectOption('listening');
 let n=await p.evaluate(()=>ML6.collect('en','listening').length);
 assert.match(await p.locator('[data-ml6-count]').textContent(),new RegExp(String(n-6)));
 await p.locator('[data-ml6-start]').click();
 assert.equal(await p.evaluate(()=>S.ml6Resume.en.ids.every(id=>!['はやい','かきます','いま'].includes(ML6.resolve('en',id).audio))),true);
}));
test('protected exam starts empty, hides solution, and resumes without changing the source paper',async()=>flow(async p=>{
 await boot(p);await p.evaluate(()=>{MLApp.openExam('en');r5Start('r5form1',R5.sections,false,false,40);});
 const state=()=>p.evaluate(()=>({id:S.r5.active?.id,responses:Object.keys(S.r5.active?.answers||{}).length,page,forms:R5Forms.size}));
 const a=await state();assert.equal(a.page,'R5Exam');assert.equal(a.responses,0);assert.equal(a.forms,13);
 assert.equal(await p.locator('[data-ml6-reveal]').count(),0);
 await p.reload();await ready(p);const after=await state();assert.ok(a.id);assert.equal(after.id,a.id);assert.equal(after.responses,0);
}));
test('320px bilingual layout: one visible skip link in both languages',async()=>flow(async p=>{
 await boot(p);assert.equal(await p.locator('a[href="#mlPreviewContent"]:visible').count(),1);assert.equal(await p.locator('a[href="#app"]:visible').count(),0);
 assert.equal(await p.evaluate(()=>MLApp.select('de')),true);
 await p.waitForFunction(()=>MLApp.locale()==='de');
 assert.equal(await p.locator('a[href="#mlPreviewContent"]:visible').count(),1);
 assert.equal(await p.locator('a[href="#app"]:visible').count(),0);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.equal(await p.evaluate(()=>MLApp.select('en')),true);
},{viewport:{width:320,height:780},isMobile:true,hasTouch:true}));

test('a saved ambiguous audio item can be skipped without earning or losing mastery',async()=>flow(async p=>{
 await boot(p);assert.equal(await p.evaluate(()=>ML6.openQueue('en',['v150:listening','v30:recognition'])),true);
 assert.match(await p.locator('[data-ml6-audio]').textContent(),/more than one meaning/);
 assert.equal(await p.locator('[data-ml6-check]').isDisabled(),true);
 assert.equal(await p.locator('[data-ml6-play]').isDisabled(),true);
 await p.locator('[data-ml6-skip]').click();
 assert.deepEqual(await p.evaluate(()=>[S.ml6Resume.en.index,S.ml6Resume.en.skipped,Object.values(S.ml.evidence.en).filter(e=>e.subject==='v150:listening').length]),[1,1,0]);
}));

test('MANABI survives an actually full shared localStorage without removing other app data',async()=>flow(async p=>{
 await boot(p);
 const before=await p.evaluate(()=>{
  S.settings.daily=55;save();
  const original=localStorage.getItem(KEY);
  // Fill the real Chromium per-origin quota with a sibling app key.
  let lo=0,hi=5500000;
  while(lo<hi){const mid=Math.ceil((lo+hi)/2);try{localStorage.setItem('test-other-app','x'.repeat(mid));lo=mid;}catch(e){if(e.name!=='QuotaExceededError')throw e;hi=mid-1;}}
  localStorage.setItem('test-other-app','x'.repeat(lo));
  return {original, bytes:lo};
 });
 assert.ok(before.bytes>1000000);
 await p.evaluate(async()=>{S.drafts['1']='New journal draft '.repeat(60);save();await manabiStorage.flush();});
 assert.equal(await p.evaluate(()=>manabiStorage.issue),'fallback');
 assert.equal(await p.evaluate(()=>localStorage.getItem(KEY)),before.original);
 assert.equal(await p.evaluate(()=>localStorage.getItem('test-other-app').length),before.bytes);
 await p.reload();await ready(p);
 assert.equal(await p.evaluate(()=>S.settings.daily),55);
 assert.match(await p.evaluate(()=>S.drafts['1']),/^New journal draft/);
 assert.equal(await p.evaluate(()=>localStorage.getItem('test-other-app').length),before.bytes);
 assert.match(await p.locator('#storageStatus').textContent(),/browser database/i);
}));
test('fallback survives reload and rejects edits in a second stale fallback tab',async()=>flow(async(p,c)=>{
 await p.addInitScript(()=>{const storage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='jp-a11-mastery-v2')throw new DOMException('Injected storage limit','QuotaExceededError');return storage.call(this,k,v);};});
 await boot(p);await p.evaluate(async()=>{S.settings.daily=55;save();await manabiStorage.flush();});
 const q=await c.newPage();await boot(q);
 assert.equal(await q.evaluate(()=>S.settings.daily),55);
 await p.evaluate(async()=>{S.settings.daily=60;save();await manabiStorage.flush();});
 await q.evaluate(async()=>{S.settings.newWords=8;save();try{await manabiStorage.flush();}catch(_){}});
 await q.waitForSelector('#manabiStorageConflict');
 await q.reload();await ready(q);
 assert.deepEqual(await q.evaluate(()=>[S.settings.daily,S.settings.newWords]),[60,15]);
}));
test('successful import also waits for the fallback database before changing the active profile',async()=>flow(async p=>{
 await p.addInitScript(()=>{const orig=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='jp-a11-mastery-v2')throw new DOMException('Storage exhausted','QuotaExceededError');return orig.call(this,k,v);};});
 await boot(p);await p.evaluate(()=>manabiStorage.flush());await p.locator('.ml-preview-chrome.settings-icon').click();
 const x=await p.evaluate(()=>JSON.parse(manabiStorage.getItem(KEY)));x.settings.daily=55;
 p.once('dialog',d=>d.accept());
 await p.locator('#mlPreviewContent [data-import-file]').setInputFiles({name:'restore.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(x))});
 await p.waitForFunction(()=>S.settings.daily===55);
 assert.equal(await p.evaluate(()=>manabiStorage.pending),0);
 await p.reload();await ready(p);assert.equal(await p.evaluate(()=>S.settings.daily),55);
}));

test('a browser denying all localStorage reads can save and reopen with IndexedDB',async()=>flow(async p=>{
 await p.addInitScript(()=>Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new DOMException('Disabled by test','SecurityError');}}));
 await boot(p);
 await p.evaluate(async()=>{S.settings.daily=55;save();await manabiStorage.flush();});
 await p.reload();await ready(p);
 assert.equal(await p.evaluate(()=>S.settings.daily),55);
 assert.equal(await p.evaluate(()=>manabiStorage.issue),'fallback');
}));

function nav(p,r){return p.locator('[data-preview-route="'+r+'"]').click();}
const sharedStructure=p=>p.locator('#mlPreviewContent').evaluate(root=>[...root.querySelectorAll('h1,h2,h3,button,input,select,details,summary,[role=progressbar]')].map(e=>[e.tagName,e.className,e.type||'',e.hasAttribute('disabled'),e.getAttribute('aria-disabled')||'']));
test('both locales render the same dashboard, course, practice, library and settings structure',async()=>flow(async p=>{
 await boot(p);
 for(const route of ['Today','Learn','Practice','Library','Settings']){
  if(route==='Settings')await p.locator('.ml-preview-chrome.settings-icon').click();else await nav(p,route);
  const title=await p.locator('#mlPreviewContent h1').first().textContent(),sig=await sharedStructure(p);
  assert.equal(await p.evaluate(()=>MLApp.select('de')),true);
  assert.equal(await p.locator('#mlPreviewContent').getAttribute('data-route'),route);
  assert.deepEqual(await sharedStructure(p),sig,route);
  assert.notEqual(await p.locator('#mlPreviewContent h1').first().textContent(),title,route);
  assert.equal(await p.evaluate(()=>MLApp.select('en')),true);
 }
}));
test('wordbook filters and context-library tabs stay in place when the locale changes',async()=>flow(async p=>{
 await boot(p);await nav(p,'Library');await p.locator('#mlPreviewContent .play-book').first().click();
 await p.locator('#ml3Search').fill('はじめます');const sig=await sharedStructure(p);
 assert.equal(await p.evaluate(()=>MLApp.select('de')),true);assert.equal(await p.locator('#ml3Search').inputValue(),'はじめます');
 assert.deepEqual(await sharedStructure(p),sig);
 await p.locator('#mlPreviewContent [data-ml3-word="30"]').first().click();
 assert.ok(await p.locator('[data-ml3-practice="30"]').isVisible());
 await p.locator('[data-ml3-practice="30"]').click();
 assert.equal(await p.locator('.ml6-dialog').getAttribute('lang'),'de');
 await p.locator('[data-ml6-pause]').click();
 await nav(p,'Library');await p.locator('#mlPreviewContent .play-book').nth(2).click();
 await p.locator('[data-ml5-tab=Reading]').click();await p.locator('[data-ml5-lesson]').selectOption('2');
 assert.equal(await p.evaluate(()=>MLApp.select('en')),true);
 assert.equal(await p.locator('#mlPreviewContent').getAttribute('data-route'),'Reading');
 assert.equal(await p.locator('[data-ml5-lesson]').inputValue(),'2');
}));
test('protected exam hub and configuration share a layout; a running attempt keeps its language',async()=>flow(async p=>{
 await boot(p);await nav(p,'Practice');await p.locator('[data-ml7-exam]').click();
 const examShape=()=>p.locator('#app').evaluate(root=>[...root.querySelectorAll('h1,h2,button,select,input')].map(e=>[e.tagName,e.className,e.id,e.type,e.disabled]));
 const hub=await examShape(); assert.equal(await p.evaluate(()=>MLApp.select('de')),true);assert.deepEqual(await examShape(),hub);
 await p.locator('.r5papergrid button').first().click();await p.locator('#r5time').selectOption('20');await p.locator('[data-r5sec]').first().uncheck();
 const cfg=await examShape();assert.equal(await p.evaluate(()=>MLApp.select('en')),true);assert.deepEqual(await examShape(),cfg);
 assert.equal(await p.locator('#r5time').inputValue(),'20');assert.equal(await p.locator('[data-r5sec]').first().isChecked(),false);
 await p.locator('#r5Start').click();assert.equal(await p.evaluate(()=>MLApp.select('de')),false);
 assert.equal(await p.evaluate(()=>ML7.protectedLocale(S.r5.active)),'en');
}));

test('German paper submits and the results view keeps the same structure in English',async()=>flow(async p=>{
 await boot(p);assert.equal(await p.evaluate(()=>MLApp.select('de')),true);
 await nav(p,'Practice');await p.locator('[data-ml7-exam]').click();
 await p.locator('.r5papergrid button').first().click();await p.locator('#r5Start').click();
 assert.equal(await p.evaluate(()=>ML7.protectedLocale(S.r5.active)),'de');
 await p.evaluate(()=>r5Submit(true));
 await p.waitForFunction(()=>page==='R5Results'&&!S.r5.active);
 const state=()=>p.evaluate(()=>JSON.stringify(S.r5.history));
 const shape=()=>p.locator('#app').evaluate(root=>[...root.querySelectorAll('h1,h2,details,summary,th,button')].map(e=>[e.tagName,e.className,e.type||'']));
 const de=await shape(),saved=await state();
 assert.equal(await p.evaluate(()=>MLApp.select('en')),true);
 assert.deepEqual(await shape(),de);
 assert.equal(await state(),saved);
}));
