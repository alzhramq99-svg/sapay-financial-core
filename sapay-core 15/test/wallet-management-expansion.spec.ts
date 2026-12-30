import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',U='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
test('identical balance wallets are identifiable and own transfers select recipient without submitting',async()=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let posts=0;
  try {
    w.scrollTo=()=>{};Object.defineProperty(w.HTMLDialogElement.prototype,'showModal',{value:function(this:HTMLDialogElement){this.open=true;}});
    w.fetch=async(url,opt)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
      if(opt?.method==='POST')posts++;
      if(p==='/api/demo/wallets')return resp([{id:A},{id:B},{id:U}]);
      if([A,B,U].some(id=>p==='/api/demo/wallets/'+id)){const id=p.split('/').at(-1);return resp({id,currency:id===U?'USD':'SDG',status:'ACTIVE',balanceMinor:'500'});}
      if(p==='/api/ledger/journals')return resp([]);throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('pos-qrcode.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('1,000'));
    (d.querySelector('[data-view="home"] [data-go="transfers"]') as HTMLButtonElement).click();
    const source=$('inlineSource') as HTMLSelectElement,owned=$('inlineOwnDestination') as HTMLSelectElement,dest=$('inlineDestination') as HTMLInputElement;
    expect(source.options[0]?.textContent).toContain('aaaaaa');expect(source.options[1]?.textContent).toContain('bbbbbb');
    source.value=A;source.dispatchEvent(new w.Event('change'));
    expect(Array.from(owned.options).map(o=>o.value)).toEqual(['',B]);
    owned.value=B;owned.dispatchEvent(new w.Event('change'));
    expect(dest.value).toBe(B);
    source.value=B;source.dispatchEvent(new w.Event('change'));expect(dest.value).toBe('');
    owned.value=A;owned.dispatchEvent(new w.Event('change'));
    ($('inlineAmount') as HTMLInputElement).value='25';
    $('inlineTransfer').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    expect(($('destinationWallet') as HTMLInputElement).value).toBe(A);
    expect(($('sourceWallet') as HTMLSelectElement).selectedOptions[0]?.textContent).toContain('bbbbbb');
    ($('actionDialog') as HTMLDialogElement).open=false;
    (d.querySelector('.app-nav [data-page="account"]') as HTMLButtonElement).click();
    (d.querySelector('[data-view="account"] [data-go="digital-id"]') as HTMLButtonElement).click();
    $('identityDemoPreview').click();
    expect($('identityDemoResult').textContent).toContain('SAPAY-DEMO-ID-');
    expect($('identityDemoResult').textContent).not.toContain('fixture@example.invalid');
    expect($('identityDemoQr').querySelector('svg')).not.toBeNull();
    $('logoutBtn').click();expect($('identityDemoResult').textContent).not.toContain('SAPAY-DEMO-ID-');
    expect(posts).toBe(0);expect(errors).toEqual([]);
  }finally{dom.window.close()}
},30000);
