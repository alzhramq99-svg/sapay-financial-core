import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import * as assert from 'node:assert/strict';

const read=(path:string)=>readFileSync(join(__dirname,'..','public',path),'utf8');
const until=async(test:()=>unknown,msg:string)=>{for(let i=0;i<100;i++){if(test())return; await new Promise(r=>setTimeout(r,10));}throw new Error(msg);};
async function run(lang:'ar'|'en'){
  const wallet='00000000-0000-4000-8000-000000000001';
  let balance=1000n, loseReply=true;
  const journal:unknown[]=[], sent:string[]=[], counted=new Map<string,unknown>(), errors:Error[]=[];
  const vconsole=new VirtualConsole();
  vconsole.on('jsdomError',e=>errors.push(e));
  const {window:w}=new JSDOM(read('index.html'),{url:'https://qa.example.test',runScripts:'outside-only',virtualConsole:vconsole});
  try {
    Object.defineProperty(w,'crypto',{value:webcrypto});
    w.TextEncoder=TextEncoder;
    w.scrollTo=()=>{};
    w.fetch=async(url,options)=>{
      const opt=options as {headers:Record<string,string>,body:string};
      const path=new URL(String(url)).pathname;
      const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
      if(path==='/api/auth/login')return json({accessToken:'fixture',user:{email:'qa@example.test'}});
      if(path==='/api/demo/wallets')return json([{id:wallet}]);
      if(path==='/api/demo/wallets/'+wallet)return json({id:wallet,currency:'SDG',status:'ACTIVE',balanceMinor:String(balance)});
      if(path==='/api/ledger/journals')return json(journal);
      if(path==='/api/demo/payments'){
        assert.equal(opt.headers.Authorization,'Bearer fixture');
        const req=JSON.parse(opt.body), key=opt.headers['Idempotency-Key'];
        assert.equal(typeof key,"string");
        if(!key)throw Error("Missing payment key");
        assert.match(key,/^[\da-f-]{36}$/i);
        const telecom=req.kind==='telecom';
        assert.deepEqual(req,telecom
          ? {walletId:wallet,kind:'telecom',provider:'زين',amountMinor:'125',phoneSuffix:'6789'}
          : {walletId:wallet,kind:'electricity',provider:'فاتورة كهرباء تجريبية',amountMinor:'125'});
        assert.doesNotMatch(opt.body,/0901236789/);
        sent.push(key);
        if(!counted.has(key)){
          balance-=125n;
          const result={status:'COMPLETED',amountMinor:'125',remainingMinor:String(balance),journalEntryId:telecom?'QA-TEL-125':'QA-BILL-125',createdAt:'2026-12-14T04:00:00Z'};
          counted.set(key,result);
          journal.push({id:result.journalEntryId,type:'DEMO_BILL',status:'POSTED',createdAt:result.createdAt,postings:[{side:'CREDIT',amountMinor:'125',currency:'SDG'}]});
        }
        if(loseReply){loseReply=false;return json({},503);}
        return json(counted.get(key));
      }
      throw Error('Unexpected fixture request: '+path);
    };
    w.localStorage.setItem('sapay_ui_locale',lang);
    w.eval(read('handoff-locale.js'));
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
    go('history');
    await until(()=>$('history').textContent!.includes('125'),'missing payment in history');
    go('transfers');D.querySelector<HTMLElement>('[data-transfer-mode="external"]')!.click();
    submit();
    await until(()=>review.querySelector<HTMLButtonElement>('button.primary')!,'missing preview button');
    review.querySelector<HTMLButtonElement>('button.primary')!.click();assert.equal(sent.length,2);
    assert.equal(errors.length,0,errors.map(e=>e.message).join('\n'));
    go('services');D.querySelector<HTMLElement>('[data-bill="telecom"]')!.click();
    const phone=$<HTMLInputElement>('simPhone');
    assert.equal(phone.disabled,false);
    submit();
    assert.equal(review.querySelector('button.primary'),null);
    assert.equal(sent.length,2);
    phone.value='0901236789';
    submit();
    await until(()=>review.querySelector('button.primary'),'missing telecom confirmation');
    assert.doesNotMatch(review.textContent!,/0901236789/);
    review.querySelector<HTMLButtonElement>('button.primary')!.click();
    await until(()=>review.textContent!.includes('QA-TEL-125')&&$('totalBalance').textContent!.includes('750'),'missing telecom receipt / balance');
    assert.equal(balance,750n);
    assert.equal(journal.length,2);
    assert.equal(sent.length,3);
    assert.match(review.textContent!,/6789/);
    assert.doesNotMatch(review.textContent!,/0901236789/);
    assert.equal(phone.value,'');
    go('services');D.querySelector<HTMLElement>('[data-bill="electricity"]')!.click();
    assert.equal(phone.disabled,true);
  } finally {w.close();}
}
describe('demo bill payment on the review UI',()=>{
  it.each(['ar','en'] as const)('debits only after confirmation; recovers an ambiguous response with one receipt (%s)',run);
});
