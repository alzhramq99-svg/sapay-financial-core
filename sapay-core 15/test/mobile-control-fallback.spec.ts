import {JSDOM,VirtualConsole} from 'jsdom';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ref='demo-transfer-reference';
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
test('wallet and receipt controls remain usable if native clipboard/share are denied; close works without form submission',async()=>{
 const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid/',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;
 try{
   w.scrollTo=()=>{};w.prompt=jest.fn(()=>null);
   Object.defineProperty(w.HTMLDialogElement.prototype,'showModal',{value:function(this:HTMLDialogElement){this.open=true;}});
   Object.defineProperty(w.HTMLDialogElement.prototype,'close',{value:function(this:HTMLDialogElement){this.open=false;}});
   Object.defineProperty(w.navigator,'clipboard',{value:{writeText:jest.fn(async()=>{throw new w.DOMException('Denied','NotAllowedError');})}});
   Object.defineProperty(w.navigator,'share',{value:jest.fn(async()=>{throw new w.DOMException('Denied','NotAllowedError');}),configurable:true});
   w.fetch=async(url,opt)=>{
    const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
    if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
    if(p==='/api/demo/wallets')return resp([{id:A},{id:B}]);
    if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B)return resp({id:p.split('/').at(-1),currency:'SDG',status:'ACTIVE',balanceMinor:'500'});
    if(p==='/api/ledger/journals')return resp([{id:ref,type:'TRANSFER',status:'POSTED',createdAt:'2026-12-31T12:00:00Z',metadata:{fromWalletId:A,toWalletId:B},postings:[{side:'DEBIT',amountMinor:'25',currency:'SDG'},{side:'CREDIT',amountMinor:'25',currency:'SDG'}]}]);
    throw Error('Unexpected '+p);
   };
   for(const f of ['handoff-locale.js','pos-qrcode.js','app.js'])w.eval(read(f));
   ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';$('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
   await waitFor(()=>$('totalBalance').textContent!.includes('1,000'));
   (d.querySelector('[data-view=home] [data-go=wallets]') as HTMLButtonElement).click();
   const card=d.querySelector('.wallet-card')!;
   (card.querySelector('[data-copy-wallet]') as HTMLButtonElement).click();
   await waitFor(()=>Boolean(card.querySelector('details[open]')));
   const field=card.querySelector('details[open] input') as HTMLInputElement;
   expect(field.value).toBe(A);expect(field.readOnly).toBe(true);expect(w.prompt).not.toHaveBeenCalled();
   $('createWalletBtn').click();expect(($('walletDialog') as HTMLDialogElement).open).toBe(true);
   ($('walletDialog').querySelector('.close-btn') as HTMLButtonElement).click();expect(($('walletDialog') as HTMLDialogElement).open).toBe(false);
   (d.querySelector('.app-nav [data-page=history]') as HTMLButtonElement).click();
   await waitFor(()=>Boolean(d.querySelector('[data-transfer-receipt]')));
   (d.querySelector('[data-transfer-receipt]') as HTMLButtonElement).click();
   $('shareReceiptBtn').click();await waitFor(()=>Boolean(d.querySelector('#receiptShareFallback:not([hidden])')));
   const fallback=$('receiptShareText') as HTMLTextAreaElement;expect(fallback.readOnly).toBe(true);expect(fallback.value).toContain(ref);expect(fallback.value).toContain('25 SDG');
   ($('receiptDialog').querySelector('.close-btn') as HTMLButtonElement).click();expect(($('receiptDialog') as HTMLDialogElement).open).toBe(false);
   $('logoutBtn').click();expect(fallback.value).toBe('');expect($('receiptShareFallback').hidden).toBe(true);
   expect(errors).toEqual([]);
 }finally{w.close()}
},30000);
