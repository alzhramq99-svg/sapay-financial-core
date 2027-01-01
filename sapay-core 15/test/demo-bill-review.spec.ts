import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import * as assert from 'node:assert/strict';

const read=(path:string)=>readFileSync(join(__dirname,'..','public',path),'utf8');
const until=async(test:()=>unknown,msg:string)=>{for(let i=0;i<100;i++){if(test())return; await new Promise(r=>setTimeout(r,10));}throw new Error(msg);};
async function run(lang:'ar'|'en',native=false){
  const wallet='00000000-0000-4000-8000-000000000001';
  const destination='00000000-0000-4000-8000-000000000022';
  const demoSender='مرسل تجريبي SApay';
  let balance=1000n, loseReply=true, activeWallet=wallet, transferPosts=0;
  const journal:unknown[]=[], sent:string[]=[], counted=new Map<string,unknown>(), errors:Error[]=[];
  const vconsole=new VirtualConsole();
  vconsole.on('jsdomError',e=>errors.push(e));
  const {window:w}=new JSDOM(read('index.html'),{url:'https://qa.example.test',runScripts:'outside-only',virtualConsole:vconsole});
  try {
    Object.defineProperty(w,'crypto',{value:webcrypto});
    w.TextEncoder=TextEncoder;
    w.scrollTo=()=>{};
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;};
    const printed:string[]=[];
    const bridgeWindow=w as typeof w & {Capacitor?:unknown;SAPAY_CONFIG?:unknown};
    if(native){
      bridgeWindow.SAPAY_CONFIG={apiBaseUrl:'https://qa.example.test'};
      bridgeWindow.Capacitor={
        isNativePlatform:()=>true,getPlatform:()=>'ios',
        Plugins:{SapayPrint:{printA4:async(job:{document:string})=>{printed.push(job.document);}}}
      };
    }else{
      w.print=()=>{printed.push(w.document.getElementById('sapayPosPrintPage')!.textContent!);};
    }
    w.fetch=async(url,options)=>{
      const opt=options as {headers:Record<string,string>,body:string};
      const path=new URL(String(url)).pathname;
      const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
      if(path==='/api/auth/login')return json({accessToken:'fixture',user:{email:'qa@example.test'}});
      if(path==='/api/demo/wallets')return json([{id:activeWallet}]);
      if(path==='/api/demo/wallets/'+activeWallet)return json({id:activeWallet,currency:'SDG',status:'ACTIVE',balanceMinor:String(balance)});
      if(path==='/api/ledger/journals')return json(journal);
      if(path==='/api/transfers'){
        transferPosts++;
        assert.deepEqual(JSON.parse(opt.body),{fromWalletId:wallet,toWalletId:destination,amountMinor:'125',currency:'SDG'});
        assert.ok(opt.headers['Idempotency-Key']);
        assert.doesNotMatch(opt.body,/مرسل تجريبي/);
        balance-=125n;
        const result={status:'COMPLETED',fromWalletId:wallet,toWalletId:destination,amountMinor:'125',currency:'SDG',journalEntryId:'QA-TRANSFER-125'};
        journal.push({id:result.journalEntryId,type:'TRANSFER',status:'POSTED',createdAt:'2026-12-14T22:04:00Z',
          metadata:{fromWalletId:wallet,toWalletId:destination},postings:[{side:'CREDIT',currency:'SDG',amountMinor:'125'}]});
        return json(result);
      }
      if(path==='/api/demo/payments'){
        assert.equal(opt.headers.Authorization,'Bearer fixture');
        const req=JSON.parse(opt.body), key=opt.headers['Idempotency-Key'];
        assert.equal(typeof key,"string");
        if(!key)throw Error("Missing payment key");
        assert.match(key,/^[\da-f-]{36}$/i);
        const pos=req.kind==='pos';
        const telecom=req.kind==='telecom';
        const education=req.kind==='education';
        assert.deepEqual(req,pos ? {walletId:wallet,kind:'pos',method:'qr',amountMinor:'250'} : telecom
          ? {walletId:wallet,kind:'telecom',provider:'زين',amountMinor:'125',phoneSuffix:'6789'}
          : education ? {walletId:wallet,kind:'education',provider:'جامعة الجزيرة',amountMinor:'125'}
          : {walletId:wallet,kind:'electricity',provider:'فاتورة كهرباء تجريبية',amountMinor:'125'});
        assert.doesNotMatch(opt.body,/0901236789/);
        sent.push(key);
        if(!counted.has(key)){
          const amount=pos?'250':'125';
          balance-=BigInt(amount);
          const result={status:'COMPLETED',amountMinor:amount,remainingMinor:String(balance),journalEntryId:pos?'QA-POS-250':telecom?'QA-TEL-125':education?'QA-EDU-125':'QA-BILL-125',createdAt:'2026-12-14T04:00:00Z'};
          counted.set(key,result);
          journal.push({id:result.journalEntryId,type:pos?'DEMO_POS':'DEMO_BILL',status:'POSTED',createdAt:result.createdAt,metadata:{walletId:wallet,kind:req.kind,provider:req.provider,method:pos?'qr':undefined},postings:[{side:'CREDIT',amountMinor:amount,currency:'SDG'}]});
        }
        if(loseReply){loseReply=false;return json({},503);}
        return json(counted.get(key));
      }
      throw Error('Unexpected fixture request: '+path);
    };
    w.localStorage.setItem('sapay_ui_locale',lang);
    w.eval(read('handoff-locale.js'));
    w.eval(read('pos-qrcode.js'));
    w.eval(read('app.js'));
    const D=w.document, $=<T extends HTMLElement=HTMLElement>(id:string)=>D.getElementById(id)! as T;
    assert.equal(D.documentElement.dir,lang==='en'?'ltr':'rtl');
    $<HTMLInputElement>('email').value='qa@example.test';$<HTMLInputElement>('password').value='demo-fixture-password';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>$('totalBalance').textContent!.includes('1,000'),'login/balance');
    const go=(name:string)=>{const b=D.createElement('button');b.dataset.go=name;$('appView').append(b);b.click();b.remove();};
    go('services');D.querySelector<HTMLElement>('[data-bill="electricity"]')!.click();
    const review=$('simReview');
    function submit(amount='125'){
      $<HTMLInputElement>('simAmount').value=amount;
      $('simAmount').dispatchEvent(new w.Event('input',{bubbles:true}));
      $('serviceSimulation').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    }
    submit('0');await new Promise(r=>setTimeout(r,20));assert.equal(sent.length,0);
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing review confirmation');
    assert.equal(sent.length,0);
    assert.match(review.querySelector<HTMLButtonElement>('button.primary')!.textContent!,lang==='en'?/Confirm demo debit/:/تأكيد خصم تجريبي/);
    review.querySelector<HTMLButtonElement>('button.outline-btn')!.click();assert.equal(sent.length,0);
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing repeat review confirmation');
    const b=review.querySelector<HTMLButtonElement>('button.primary')!;
    assert.match(review .textContent!,/125/);
    b.click();b.click();
    await until(()=>sent.length===1&&!b.disabled,'missing controlled error after debit');
    assert.equal(balance,875n);
    assert.doesNotMatch(review .textContent!,/QA-BILL-125/);
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing retry review');
    review.querySelector<HTMLButtonElement>('button.primary')!.click();
    await until(()=>review.textContent!.includes('QA-BILL-125')&&$('totalBalance').textContent!.includes('875'),'missing bill receipt / balance');
    assert.deepEqual(sent,[sent[0],sent[0]]);assert.equal(journal.length,1);assert.equal(balance,875n);
    assert.match(review.textContent!,lang==='en'?/Demo bill receipt/:/إيصال فاتورة تجريبي/);
    assert.match(review.textContent!,/14\/12\/2026 06:00 \(UTC\+02\)/);
    const compact=review.querySelector<HTMLDetailsElement>('.sa-operation-more')!;
    assert.equal(compact.open,false);assert.ok(compact.textContent!.includes('QA-BILL-125'));
    compact.querySelector('summary')!.click();assert.equal(compact.open,true);

    assert.match(review.textContent!,lang==='en'?/Demo electricity bill/:/فاتورة كهرباء تجريبية/);
    go('history');
    await until(()=>$('history').textContent!.includes('125'),'missing payment in history');
    go('transfers');D.querySelector<HTMLElement>('[data-transfer-mode="external"]')!.click();
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing preview button');
    assert.match(review.textContent!,/125 SDG/);
    const cancelled=review.querySelector<HTMLButtonElement>('button.primary')!;
    review.querySelector<HTMLButtonElement>('button.outline-btn')!.click();
    cancelled.click();assert.equal(review.textContent,'');
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing preview button');
    review.querySelector<HTMLButtonElement>('button.primary')!.click();
    assert.match(review.textContent!,/DEMO-PREVIEW-/);assert.equal(sent.length,2);
    const localMore=review.querySelector<HTMLDetailsElement>('.sa-operation-more')!;
    assert.equal(localMore.open,false);assert.match(localMore.textContent!,/DEMO-PREVIEW-/);
    localMore.querySelector('summary')!.click();assert.equal(localMore.open,true);

    assert.equal(balance,875n);assert.equal(transferPosts,0);assert.equal(journal.length,1);
    assert.equal(errors.length,0,errors.map(e=>e.message).join('\n'));
    go('services');D.querySelector<HTMLElement>('[data-bill="telecom"]')!.click();
    const phone=$<HTMLInputElement>('simPhone');
    assert.equal(phone.disabled,false);
    submit();
    assert.equal(review.querySelector('button.primary'),null);
    assert.equal(sent.length,2);
    phone.value='٠٩٠١٢٣٦٧٨٩';
    submit('۱۲۵');
    await until(()=>review.querySelector('button.primary'),'missing telecom confirmation');
    assert.doesNotMatch(review.textContent!,/0901236789/);
    review.querySelector<HTMLButtonElement>('button.primary')!.click();
    await until(()=>review.textContent!.includes('QA-TEL-125')&&$('totalBalance').textContent!.includes('750'),'missing telecom receipt / balance');
    assert.equal(balance,750n);
    assert.equal(journal.length,2);
    assert.equal(sent.length,3);
    assert.match(review.textContent!,/6789/);
    assert.match(review.textContent!,lang==='en'?/Zain/:/زين/);
    assert.doesNotMatch(review.textContent!,/0901236789/);
    assert.equal(phone.value,'');
    go('services');D.querySelector<HTMLElement>('[data-bill="electricity"]')!.click();
    assert.equal(phone.disabled,true);
    go('services');D.querySelector<HTMLElement>('[data-bill="education"]')!.click();
    const provider=$<HTMLSelectElement>('simProvider'), search=$<HTMLInputElement>('institutionSearch');
    const directory=D.querySelector<HTMLDetailsElement>('[data-view="bill-detail"] .sa-ref-directory')!;
    directory.open=true;
    const chips=(id:string)=>Array.from($(id).querySelectorAll<HTMLButtonElement>('button'));
    const keys=(id:string)=>chips(id).map(button=>button.dataset.institution);
    const publicKeys=keys('publicInstitutions');
    assert.equal(publicKeys.length,29);
    assert.equal(keys('privateInstitutions').length,50);
    assert.ok(publicKeys.indexOf('جامعة الجزيرة')<publicKeys.indexOf('جامعة الخرطوم'),'reviewed university order');
    assert.deepEqual(Array.from(provider.options,option=>option.value),[
      'جامعة الجزيرة','جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا'
    ]);
    const query=(value:string)=>{search.value=value;search.dispatchEvent(new w.Event('input',{bubbles:true}));};
    query(lang==='ar'?'ام درمان':'Omdurman');
    assert.deepEqual(keys('publicInstitutions'),['جامعة أم درمان الإسلامية']);
    assert.equal(keys('privateInstitutions').length,2);
    provider.value='جامعة الخرطوم';
    submit();
    await until(()=>review.querySelector('button.primary'),'missing review before unsupported selection');
    chips('publicInstitutions')[0]!.click();
    assert.equal(review.querySelector('button.primary'),null);
    assert.equal(provider.value,'جامعة أم درمان الإسلامية');
    assert.equal($<HTMLSelectElement>('simWallet').disabled,true);
    submit();
    await until(()=>review.querySelector('button.primary'),'missing local university preview');
    review.querySelector<HTMLButtonElement>('button.primary')!.click();
    assert.match(review.textContent!,/DEMO-PREVIEW-/);
    assert.equal(balance,750n);
    assert.equal(sent.length,3);
    assert.equal(journal.length,2);
    query(lang==='ar'?'الجزيرة':'Gezira');
    assert.deepEqual(keys('publicInstitutions'),['جامعة الجزيرة']);
    chips('publicInstitutions')[0]!.click();
    assert.equal(provider.value,'جامعة الجزيرة');
    assert.equal(D.activeElement,$('simAmount'));
    assert.equal($<HTMLInputElement>('simAmount').value,'');
    submit('١٢٥');
    await until(()=>review.querySelector('button.primary'),'missing education confirmation');
    const gezira=lang==='en'?/University of Gezira/:/جامعة الجزيرة/;
    assert.match(review.textContent!,gezira);
    assert.equal(sent.length,3);
    const educationConfirm=review.querySelector<HTMLButtonElement>('button.primary')!;
    educationConfirm.click();educationConfirm.click();
    await until(()=>review.textContent!.includes('QA-EDU-125')&&$('totalBalance').textContent!.includes('625'),'missing university receipt / balance');
    assert.match(review.textContent!,gezira);
    assert.equal(balance,625n);
    assert.equal(sent.length,4);
    go('history');
    await until(()=>$('history').querySelector('bdi[title="QA-EDU-125"]'),'missing matching university reference in history');
    const educationHistory=Array.from($('history').querySelectorAll('.history-item')).filter(row=>row.querySelector('bdi[title="QA-EDU-125"]'));
    assert.equal(educationHistory.length,1);
    assert.match(educationHistory[0]!.textContent!,gezira);
    assert.match(educationHistory[0]!.textContent!,/125 SDG/);
    assert.match(educationHistory[0]!.textContent!,/14\/12\/2026 06:00 \(UTC\+02\)/);
    assert.doesNotMatch(educationHistory[0]!.textContent!,/POSTED/);
    assert.match(educationHistory[0]!.textContent!,lang==='en'?/Completed/:/مكتمل/);
    D.querySelector<HTMLButtonElement>('[data-history-filter="bill"]')!.click();
    const billRows=Array.from($('history').querySelectorAll('.history-item'));
    assert.equal(billRows.length,3);
    for(const name of ['QA-BILL-125','QA-TEL-125','QA-EDU-125'])assert.ok(billRows.some(row=>row.querySelector('bdi[title="'+name+'"]')));
    D.querySelector<HTMLButtonElement>('[data-history-filter="all"]')!.click();
    go('account');
    D.querySelector<HTMLElement>('[data-go="merchant-sale"]')!.click();
    assert.equal($('appView').dataset.currentPage,'merchant-sale');
    const form=$('posForm'),results=$('posResult');
    assert.match($('posCustomerWrap').textContent!,/0900000000/);
    const amountField=$<HTMLInputElement>('posAmount');
    amountField.value='0';
    form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    assert.equal($('posTerminal').dataset.terminalTone,'error');
    assert.equal(amountField.getAttribute('aria-invalid'),'true');
    amountField.value='9000';
    amountField.dispatchEvent(new w.Event('input',{bubbles:true}));
    assert.equal(results.textContent,'');assert.equal(amountField.hasAttribute('aria-invalid'),false);
    form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>$('posTerminal').dataset.terminalTone==='error','missing insufficient-balance feedback');
    assert.equal(sent.length,4);
    amountField.value='٢٥٠';
    amountField.dispatchEvent(new w.Event('input',{bubbles:true}));
    assert.equal(results.textContent,'');
    form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>$('posTerminalQr').querySelector('svg'),'missing terminal QR');
    assert.equal(sent.length,4);
    const qrModal=$<HTMLDialogElement>('posQrDialog');
    assert.equal(qrModal.open,true);
    qrModal.querySelector<HTMLButtonElement>('button.outline-btn')!.click();
    assert.equal(qrModal.open,false);
    assert.equal(amountField.value,'250');
    assert.equal(sent.length,4);
    amountField.value='٢٥٠';
    form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>$('posTerminalQr').querySelector('svg')&&$('posQrDialog').querySelector('svg'),'missing simulated payment QR');
    assert.equal(sent.length,4);
    results.querySelector<HTMLButtonElement>('button.primary')!.click();
    assert.equal(sent.length,4,'preview must not debit');
    const confirm=results.querySelector<HTMLButtonElement>('button.primary')!;
    confirm.click();confirm.click();
    await until(()=>results.textContent!.includes('QA-POS-250')&&$('totalBalance').textContent!.includes('375'),'missing merchant receipt / shared balance');
    assert.equal(results.querySelectorAll('.sa-pos-sale-paper').length,1);
    assert.equal($('posTerminal').dataset.terminalTone,'success');
    assert.match($('posTerminalPaper').textContent!,/250 SDG/);
    assert.match($('posTerminalPaper').textContent!,/OS-250/);
    assert.equal(sent.length,5);assert.equal(journal.length,4);
    go('merchant-statement');
    const statement=$('posStatement');
    assert.equal(statement.querySelectorAll('.sa-pos-record').length,1);
    assert.match(statement.textContent!,/QA-POS-250/);
    statement.querySelector<HTMLButtonElement>('[data-pos-receipt]')!.click();
    const paper=statement.querySelector<HTMLDetailsElement>('.sa-pos-sale-paper')!;
    assert.equal(paper.open,true);
    const print=paper.querySelector<HTMLButtonElement>('button.outline-btn')!;
    print.click();
    await until(()=>printed.length===1,'missing A4 printing request');
    assert.match(printed[0]!,/QA-POS-250/);
    if(native){
      const doc=JSON.parse(printed[0]!);
      assert.equal(doc.rtl,lang==='ar');
      assert.ok(doc.rows.some((row:{value:string})=>row.value==='250 SDG'));
    }else{
      assert.ok(D.body.classList.contains('sa-pos-printing'));
      w.dispatchEvent(new w.Event('afterprint'));
      assert.equal(D.body.classList.contains('sa-pos-printing'),false);
      assert.equal($('sapayPosPrintPage').textContent,'');
    }
    assert.equal(balance,375n);assert.equal(sent.length,5);
    const dialog=$<HTMLDialogElement>('receiptDialog');
    dialog.showModal=()=>{dialog.open=true;};
    dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new w.Event('close'));};
    const transferModal=$<HTMLDialogElement>('actionDialog');
    transferModal.showModal=()=>{transferModal.open=true;};
    transferModal.close=()=>{transferModal.open=false;};
    go('transfers');
    $<HTMLInputElement>('inlineDestination').value=destination;
    $<HTMLInputElement>('inlineAmount').value=lang==='ar'?'١٢٥':'۱۲۵';
    D.querySelector<HTMLButtonElement>('#inlineTransfer button[type=submit]')!.click();
    assert.equal($<HTMLInputElement>('actionAmount').value,'125');
    assert.equal(transferPosts,0);
    $<HTMLInputElement>('transferSenderName').value=demoSender;
    $<HTMLInputElement>('actionAmount').value=lang==='ar'?'۱۲۵':'١٢٥';
    $('actionSubmit').click();
    await until(()=>dialog.open&&$('totalBalance').textContent!.includes('250'),'named transfer did not complete');
    assert.equal($('receiptSender').textContent,demoSender);
    assert.equal(transferPosts,1);
    assert.equal($<HTMLInputElement>('transferSenderName').value,'');
    dialog.close();
    const posting={side:'CREDIT',currency:'SDG',amountMinor:'125'};
    journal.push({id:'QA-TRANSFER-ALIEN',type:'TRANSFER',status:'POSTED',createdAt:'2026-12-14T22:04:00Z',
      metadata:{fromWalletId:destination,toWalletId:'someone-else'},postings:[posting]});
    go('history');
    const toggle=()=>D.querySelector<HTMLButtonElement>('[data-transfer-receipt="QA-TRANSFER-125"]');
    await until(toggle,'missing posted transfer receipt action');
    assert.equal(D.querySelector('[data-transfer-receipt="QA-TRANSFER-ALIEN"]'),null);
    const sentRow=toggle()!.closest('.history-item')!;
    assert.match(sentRow.querySelector('.history-amount.debit')!.textContent!,/−125 SDG/);
    assert.match(sentRow.querySelector('.history-title')!.textContent!,lang==='en'?/Outgoing transfer/:/تحويل صادر/);

    toggle()!.click();
    assert.equal(dialog.open,true);
    assert.match($('receiptDate').textContent!,/15\/12\/2026 00:04/);
    assert.equal($('receiptReference').textContent,'QA-TRANSFER-125');
    assert.equal($('receiptSender').textContent,demoSender);
    assert.match($('receiptDestination').textContent!,/0022/);
    $<HTMLDetailsElement>('transferPaper').open=true;
    $('transferPrint').click();
    await until(()=>printed.length===2,'missing transfer A4 preview print');
    assert.match(printed[1]!,/QA-TRANSFER-125/);
    assert.ok(printed[1]!.includes(demoSender));
    assert.match(printed[1]!,/15\/12\/2026 00:04/);
    assert.doesNotMatch(printed[1]!,/QA-POS-250/);
    if(!native)w.dispatchEvent(new w.Event('afterprint'));
    dialog.close();
    toggle()!.click();
    assert.equal($('receiptReference').textContent,'QA-TRANSFER-125');
    assert.equal($<HTMLDetailsElement>('transferPaper').open,false);
    assert.equal(balance,250n);assert.equal(sent.length,5);assert.equal(transferPosts,1);
    $('accountLogout').click();
    assert.equal(w.sessionStorage.getItem('sapay_demo_transfer_senders_v1'),null);
    assert.equal($('receiptSender').textContent,'');
    activeWallet=destination;
    $<HTMLInputElement>('email').value='other@example.test';
    $<HTMLInputElement>('password').value='demo-fixture-password';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await until(()=>$('totalBalance').textContent!.includes('250'),'other demo login');
    go('history');
    await until(toggle,'missing incoming receipt');
    const receivedRow=toggle()!.closest('.history-item')!;
    assert.match(receivedRow.querySelector('.history-amount.credit')!.textContent!,/\+125 SDG/);
    assert.match(receivedRow.querySelector('.history-title')!.textContent!,lang==='en'?/Incoming transfer/:/تحويل وارد/);

    toggle()!.click();
    assert.equal($('receiptReference').textContent,'QA-TRANSFER-125');
    assert.doesNotMatch($('receiptSender').textContent!,/مرسل تجريبي/);
    assert.equal(transferPosts,1);



  } finally {w.close();}
}
describe('demo bill payment on the review UI',()=>{
  it.each(['ar','en'] as const)('debits only on confirmation and prints the matching receipt (%s web)',lang=>run(lang),30000);
  it('passes the matching A4 receipt to the mocked iOS bridge',()=>run('ar',true),30000);
});
