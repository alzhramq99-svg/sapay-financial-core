import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('search, wallet and POS filters, pagination and read-only bill/POS receipts',async()=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;
  const row=(id:string,type:string,metadata:object,side:string,amountMinor:string)=>({id,type,metadata,status:'POSTED',createdAt:'2026-12-30T06:44:00Z',postings:[{side,amountMinor,currency:'SDG'}]});
  const journal=[row('POS-588-EXACT','DEMO_POS',{walletId:B,kind:'pos',method:'qr',remainingMinor:'5262'},'CREDIT','588'),
    row('BILL-GEZIRA-125','DEMO_BILL',{walletId:A,kind:'education',provider:'جامعة الجزيرة',remainingMinor:'794150'},'CREDIT','125'),
    ...Array.from({length:25},(_,i)=>row('CREDIT-'+i,'DEMO_CREDIT',{walletId:A},'DEBIT','800'))];
  let writes=0;
  try {
    w.scrollTo=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
    w.fetch=async(url,opts)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'test',user:{email:'fixture@example.invalid'}});
      if(opts?.method==='POST')writes++;
      if(p==='/api/demo/wallets')return resp([{id:A},{id:B}]);
      if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B){const id=p.endsWith(A)?A:B;return resp({id,currency:'SDG',status:'ACTIVE',balanceMinor:id===A?'794150':'5262'})}
      if(p==='/api/ledger/journals')return resp(journal);throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('799,412'));
    (d.querySelector('.app-nav [data-page="history"]') as HTMLButtonElement).click();
    await waitFor(()=>$('history').querySelectorAll('.history-item').length===20);
    $('historyMore').click();expect($('history').querySelectorAll('.history-item')).toHaveLength(27);
    const search=$('historySearch') as HTMLInputElement;search.value='الجزيرة';search.dispatchEvent(new w.Event('input'));
    expect($('history').querySelectorAll('.history-item')).toHaveLength(1);
    (d.querySelector('[data-journal-receipt="BILL-GEZIRA-125"]') as HTMLButtonElement).click();
    expect(($('journalReceiptDialog') as HTMLDialogElement).open).toBe(true);
    expect($('journalReceiptDetails').textContent).toContain('BILL-GEZIRA-125');
    expect($('journalReceiptDetails').textContent).toContain('794,150 SDG');
    ($('journalReceiptDialog') as HTMLDialogElement).close();
    search.value='';search.dispatchEvent(new w.Event('input'));
    const wallet=$('historyWallet') as HTMLSelectElement;wallet.value=B;wallet.dispatchEvent(new w.Event('change'));
    (d.querySelector('[data-history-filter="pos"]') as HTMLButtonElement).click();
    expect($('history').querySelectorAll('.history-item')).toHaveLength(1);
    (d.querySelector('[data-journal-receipt="POS-588-EXACT"]') as HTMLButtonElement).click();
    expect($('journalReceiptDetails').textContent).toContain('POS-588-EXACT');
    expect($('journalReceiptDetails').textContent).toContain('588 SDG');
    expect(writes).toBe(0);expect(errors).toEqual([]);
    $('logoutBtn').click();expect(($('journalReceiptDialog') as HTMLDialogElement).open).toBe(false);
    expect($('journalReceiptDetails').textContent).not.toContain('POS-588-EXACT');
  } finally{dom.window.close()}
},30000);
