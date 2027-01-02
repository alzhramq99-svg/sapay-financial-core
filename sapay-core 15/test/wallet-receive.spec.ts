import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('receive shortcut creates only an owned demo-wallet address and QR, then clears on logout',async()=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let copied='',writes=0;
  try{
    w.scrollTo=()=>{};Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async(v:string)=>{copied=v}}});
    w.fetch=async(url,opts)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
      if(opts?.method==='POST')writes++;
      if(p==='/api/demo/wallets')return resp([{id:A},{id:B}]);
      if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B){const id=p.endsWith(A)?A:B;return resp({id,currency:'SDG',status:'ACTIVE',balanceMinor:id===A?'1000':'200'})}
      if(p==='/api/ledger/journals')return resp([]);throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('pos-qrcode.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('1,200'));
    (d.querySelector('.cyan-quick-grid [data-go="receive"]') as HTMLButtonElement).click();
    expect($('appView').dataset.currentPage).toBe('receive');const numA=$('receiveWalletId').textContent!;expect(numA).toMatch(/^[0-9]{8}$/);expect($('wallets').querySelector('[data-copy-wallet="'+A+'"]')!.closest('.wallet-card')!.querySelector('.wallet-id-value')!.textContent).toBe(numA);expect($('receiveFullId').textContent).toBe(A);expect(($('receiveFullDetails') as HTMLDetailsElement).open).toBe(false);
    expect($('receiveQr').querySelector('svg')).not.toBeNull();
    const select=$('receiveWallet') as HTMLSelectElement;select.value=B;select.dispatchEvent(new w.Event('change'));
    const numB=$('receiveWalletId').textContent!;expect(numB).toMatch(/^[0-9]{8}$/);expect(numB).not.toBe(numA);expect($('receiveFullId').textContent).toBe(B);expect($('receiveQr').querySelector('svg')).not.toBeNull();
    $('receiveCopy').click();await waitFor(()=>copied===B);expect(writes).toBe(0);
    // Forged selection can't yield another wallet's QR or address.
    const fake=d.createElement('option');fake.value='cccccccc-cccc-4ccc-8ccc-cccccccccccc';select.append(fake);select.value=fake.value;select.dispatchEvent(new w.Event('change'));
    expect($('receiveWalletId').textContent).toBe('—');expect($('receiveFullId').textContent).toBe('');expect($('receiveQr').querySelector('svg')).toBeNull();
    $('logoutBtn').click();expect($('receiveWalletId').textContent).toBe('—');expect($('receiveFullId').textContent).toBe('');expect($('receiveQr').querySelector('svg')).toBeNull();expect(errors).toEqual([]);
  }finally{dom.window.close()}
},30000);
