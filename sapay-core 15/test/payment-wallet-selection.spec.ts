import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('bill and POS debit only the selected owned wallet and reject insufficient balance',async()=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;const balances=new Map([[A,1000n],[B,100n]]);const journal:any[]=[];const posted:any[]=[];
  try{
    w.scrollTo=()=>{};Object.defineProperty(w,'crypto',{value:webcrypto});w.TextEncoder=TextEncoder;
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
    w.fetch=async(url,opts)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
      if(p==='/api/demo/wallets')return resp([{id:A},{id:B}]);
      if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B){const id=p.endsWith(A)?A:B;return resp({id,currency:'SDG',status:'ACTIVE',createdAt:id===A?'2026-12-01':'2026-12-02',balanceMinor:String(balances.get(id))})}
      if(p==='/api/ledger/journals')return resp(journal);
      if(p==='/api/demo/payments'){
        const body=JSON.parse(String(opts?.body));posted.push(body);const id=body.walletId,amount=BigInt(body.amountMinor);
        expect(balances.has(id)).toBe(true);expect(balances.get(id)!>=amount).toBe(true);
        balances.set(id,balances.get(id)!-amount);const ref='PAY-'+posted.length,createdAt=new Date().toISOString();
        journal.unshift({id:ref,type:body.kind==='pos'?'DEMO_POS':'DEMO_BILL',status:'POSTED',createdAt,metadata:{...body,remainingMinor:String(balances.get(id))},postings:[{side:'CREDIT',amountMinor:body.amountMinor,currency:'SDG'}]});
        return resp({status:'COMPLETED',amountMinor:body.amountMinor,remainingMinor:String(balances.get(id)),journalEntryId:ref,createdAt});
      }
      throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('pos-qrcode.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('1,100'));
    const go=(route:string)=>{const b=d.createElement('button');b.dataset.go=route;$('appView').append(b);b.click();b.remove()};
    const select=(id:string,value:string)=>{const e=$(id) as HTMLSelectElement;e.value=value;e.dispatchEvent(new w.Event('change',{bubbles:true}));};
    const input=(id:string,val:string)=>{const e=$(id) as HTMLInputElement;e.value=val;e.dispatchEvent(new w.Event('input',{bubbles:true}));};
    const submit=(id:string)=>$(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    go('services');(d.querySelector('[data-bill="electricity"]') as HTMLButtonElement).click();
    select('simWallet',B);input('simAmount','125');submit('serviceSimulation');
    await waitFor(()=>$('simReview').textContent!.includes('غير كافٍ'));expect(posted).toHaveLength(0);
    select('simWallet',A);submit('serviceSimulation');await waitFor(()=>!!$('simReview').querySelector('button.primary'));
    ($('simReview').querySelector('button.primary') as HTMLButtonElement).click();
    await waitFor(()=>$('totalBalance').textContent!.includes('975'));expect(posted[0].walletId).toBe(A);
    go('merchant-sale');select('posWallet',B);input('posAmount','150');submit('posForm');
    await waitFor(()=>$('posResult').textContent!.includes('غير كافٍ'));expect(posted).toHaveLength(1);
    input('posAmount','50');submit('posForm');await waitFor(()=>($('posQrDialog') as HTMLDialogElement).open);
    ($('posQrDialog').querySelector('button.primary') as HTMLButtonElement).click();
    await waitFor(()=>!!$('posResult').querySelector('button.primary'));
    ($('posResult').querySelector('button.primary') as HTMLButtonElement).click();
    await waitFor(()=>$('totalBalance').textContent!.includes('925'));expect(posted[1].walletId).toBe(B);
    expect(balances.get(A)).toBe(875n);expect(balances.get(B)).toBe(50n);expect(posted).toHaveLength(2);expect(errors).toEqual([]);
  }finally{dom.window.close()}
},30000);
