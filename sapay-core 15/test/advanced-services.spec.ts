import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const wait=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not load');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test.each(['ar','en'])('advanced demo journeys are navigable, local only and journal-based (%s)',async lang=>{
 const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let posts=0;
 try{
  Object.defineProperty(w,'crypto',{value:webcrypto});w.scrollTo=()=>{};w.localStorage.setItem('sapay_ui_locale',lang);
  const now=new Date().toISOString();const rows=[
   {id:'BILL-MOCK-125',type:'DEMO_BILL',status:'POSTED',createdAt:now,metadata:{walletId:A,kind:'education',provider:'جامعة الجزيرة'},postings:[{side:'DEBIT',currency:'SDG',amountMinor:'125'},{side:'CREDIT',currency:'SDG',amountMinor:'125'}]},
   {id:'POS-MOCK-75',type:'DEMO_POS',status:'POSTED',createdAt:now,metadata:{walletId:A,kind:'pos',method:'qr'},postings:[{side:'DEBIT',currency:'SDG',amountMinor:'75'},{side:'CREDIT',currency:'SDG',amountMinor:'75'}]},
   {id:'TRANSFER-MOCK',type:'TRANSFER',status:'POSTED',createdAt:now,metadata:{fromWalletId:A,toWalletId:B},postings:[{side:'DEBIT',currency:'SDG',amountMinor:'300'}]},
  ];
  w.fetch=async(url,opt)=>{const p=new URL(String(url)).pathname;const response=(x:unknown)=>new Response(JSON.stringify(x),{status:200});if(p==='/api/auth/login')return response({accessToken:'fixture',user:{email:'fixture@example.invalid'}});if(opt?.method==='POST')posts++;if(p==='/api/demo/wallets')return response([{id:A},{id:B}]);if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B)return response({id:p.endsWith(A)?A:B,currency:'SDG',status:'ACTIVE',balanceMinor:'1000'});if(p==='/api/ledger/journals')return response(rows);throw Error('Unexpected '+p);};
  w.eval(read('handoff-locale.js'));w.eval(read('pos-qrcode.js'));w.eval(read('app.js'));
  ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';$('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>$('totalBalance').textContent!.includes('2,000'));
  const click=(s:string)=>{const x=d.querySelector<HTMLButtonElement>(s);expect(x).not.toBeNull();x!.click();};
  const go=(k:string)=>{click('.page-view.active [data-go="'+k+'"]:not(.sa-ref-head button)');expect($('appView').dataset.currentPage).toBe(k)};
  const back=()=>click('.page-view.active .sa-ref-head button');const submit=(id:string)=>$(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));const value=(id:string,v:string)=>{($(id) as HTMLInputElement).value=v;};
  click('.app-nav [data-page="account"]');go('advanced-services');
  go('payment-request');value('advancedRequestAmount','١٠٠');expect(($('advancedRequestAmount') as HTMLInputElement).checkValidity()).toBe(true);click('#advancedRequestCreate');expect($('advancedRequestResult').textContent).toContain('100 SDG');expect($('advancedRequestQr').querySelector('svg')).not.toBeNull();expect(posts).toBe(0);$('advancedRequestCancel').click();expect($('advancedRequestResult').textContent).toBe('');back();
  go('cash-preview');value('advancedCashAmount','1001');submit('advancedCashForm');expect($('advancedCashResult').querySelector('button')).toBeNull();value('advancedCashAmount','۱۰۰');click('#advancedCashReview');click('#advancedCashResult .primary');expect($('advancedCashResult').textContent).toContain('DEMO-CASH-');expect($('totalBalance').textContent).toContain('2,000');back();
  go('saved-billers');submit('advancedBillerForm');submit('advancedBillerForm');await wait(()=>(lang==='ar'?/موجود بالفعل/:/already in the list/).test(d.querySelector('#advancedBillerForm [data-action-feedback]')?.textContent||''));expect($('advancedBillerList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(1);click('#advancedBillerList button');expect($('appView').dataset.currentPage).toBe('bill-detail');back();back();
  go('scheduled-payments');value('advancedScheduleAmount','١٢٥');value('advancedScheduleDate','2099-01-01');click('#advancedScheduleForm button[type=submit]');expect($('advancedScheduleList').textContent).toContain('125 SDG');click('#advancedScheduleList button');expect(($('simAmount') as HTMLInputElement).value).toBe('125');back();back();
  go('spending-analysis');expect($('advancedSpendResult').textContent).toContain('200 SDG');expect($('advancedSpendResult').textContent).not.toContain('500 SDG');value('advancedBudget','۱۵۰');click('#advancedBudgetForm button[type=submit]');expect($('advancedSpendResult').textContent).toContain('50 SDG');back();
  go('card-controls');expect($('advancedCardOptions').querySelectorAll('button')).toHaveLength(4);click('#advancedCardOptions button');expect($('advancedCardOptions').querySelector('button')!.getAttribute('aria-pressed')).toBe('true');back();
  go('service-requests');submit('advancedCaseForm');submit('advancedCaseForm');await wait(()=>(lang==='ar'?/موجود بالفعل/:/already in the list/).test(d.querySelector('#advancedCaseForm [data-action-feedback]')?.textContent||''));expect($('advancedCaseList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(1);expect(posts).toBe(0);back();
  $('logoutBtn').click();for(const id of ['advancedRequestResult','advancedCashResult','advancedBillerList','advancedScheduleList','advancedSpendResult','advancedCardOptions','advancedCaseList'])expect($(id).textContent).toBe('');expect(errors).toEqual([]);
 }finally{w.close();}
},30000);
