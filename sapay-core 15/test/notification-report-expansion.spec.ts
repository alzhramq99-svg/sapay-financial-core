import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('notification filters and monthly reports use actual journal records, clear on logout',async()=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;const row=(id:string,type:string,metadata:object,side:string,amountMinor:string,day:string)=>({id,type,metadata,status:'POSTED',createdAt:day+'T06:44:00Z',postings:[{side,amountMinor,currency:'SDG'}]});
  const journal=[row('POS-588','DEMO_POS',{walletId:B,method:'qr'},'CREDIT','588','2026-12-30'),
    row('TR-5850','TRANSFER',{fromWalletId:A,toWalletId:B},'CREDIT','5850','2026-12-29'),
    row('TOPUP-800K','DEMO_CREDIT',{walletId:A},'DEBIT','800000','2026-12-29')];
  try {
    w.scrollTo=()=>{};Object.defineProperty(w.HTMLDialogElement.prototype,'showModal',{value:function(this:HTMLDialogElement){this.open=true;}});Object.defineProperty(w.HTMLDialogElement.prototype,'close',{value:function(this:HTMLDialogElement){this.open=false;this.dispatchEvent(new w.Event('close'));}});w.fetch=async(url)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
      if(p==='/api/demo/wallets')return resp([{id:A},{id:B}]);
      if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B){const id=p.endsWith(A)?A:B;return resp({id,currency:'SDG',status:'ACTIVE',balanceMinor:id===A?'794150':'5262'})}
      if(p==='/api/ledger/journals')return resp(journal);throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('799,412'));
    (d.querySelector('.app-nav [data-page="account"]') as HTMLButtonElement).click();
    (d.querySelector('[data-view="account"] [data-go="notifications"]') as HTMLButtonElement).click();
    expect($('demoNotifications').querySelectorAll('.history-item')).toHaveLength(3);
    const filter=$('notificationFilter') as HTMLSelectElement;filter.value='pos';filter.dispatchEvent(new w.Event('change'));
    expect($('demoNotifications').querySelectorAll('.history-item')).toHaveLength(1);
    ($('demoNotifications').querySelector('[data-journal-receipt]') as HTMLButtonElement).click();
    expect($('journalReceiptDetails').textContent).toContain('POS-588');
    ($('journalReceiptDialog') as HTMLDialogElement).close();
    (d.querySelector('.app-nav [data-page="account"]') as HTMLButtonElement).click();
    (d.querySelector('[data-view="account"] [data-go="statistics"]') as HTMLButtonElement).click();
    (d.querySelector('[data-view="statistics"] [data-go="monthly-stats"]') as HTMLButtonElement).click();
    const month=$('reportMonth') as HTMLSelectElement;
    expect(Array.from(month.options).map(o=>o.value)).toContain('2026-12');
    month.value='2026-12';month.dispatchEvent(new w.Event('change'));
    expect($('monthlyStatsBody').querySelector('.sa-month-donut strong')?.textContent).toBe('3');
    $('logoutBtn').click();
    expect($('demoNotifications').textContent).not.toContain('POS-588');
    expect(filter.value).toBe('all');expect(month.options.length).toBe(0);
    expect(errors).toEqual([]);
  }finally{dom.window.close()}
},30000);
