import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const read=(file:string)=>readFileSync(join(__dirname,'..','public',file),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const row=(id:string,type:string,metadata:object,side:string,amountMinor:string,minute:string)=>({
  id,type,metadata,status:'POSTED',createdAt:'2026-12-30T06:'+minute+':00Z',
  postings:[{side,amountMinor,currency:'SDG'}],
});
test('history navigation refreshes every wallet and the journal together; no stale total',async()=>{
  const errors:Error[]=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;
  let balances=['800000','0'],journal=[row('topup-800k','DEMO_CREDIT',{walletId:a},'DEBIT','800000','42')];
  let holdJournal=false,releaseJournal:(()=>void)|undefined;
  try {
    w.scrollTo=()=>{};
    w.fetch=async(url,opts)=>{
      const path=new URL(String(url)).pathname;
      const respond=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      expect(opts?.cache).toBe('no-store');
      if(path==='/api/auth/login')return respond({accessToken:'fixture-token',user:{email:'qa@example.invalid'}});
      if(path==='/api/demo/wallets')return respond([{id:a},{id:b}]);
      if(path==='/api/demo/wallets/'+a||path==='/api/demo/wallets/'+b){
        const id=path.endsWith(a)?a:b;return respond({id,currency:'SDG',status:'ACTIVE',balanceMinor:balances[id===a?0:1]});
      }
      if(path==='/api/ledger/journals'){
        if(holdJournal)await new Promise<void>(resolve=>{releaseJournal=resolve;});
        return respond(journal);
      }
      throw Error('Unexpected fixture request '+path);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('app.js')+'\nwindow.__qaRefresh = refreshData;');
    const refresh=(w as unknown as {__qaRefresh:(ref?:string)=>Promise<boolean>}).__qaRefresh;
    ($('email') as HTMLInputElement).value='qa@example.invalid';
    ($('password') as HTMLInputElement).value='fixture-password';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('800,000'));
    balances=['794150','5262'];
    journal=[
      row('sale-588','DEMO_POS',{walletId:b,kind:'pos',method:'qr'},'CREDIT','588','44'),
      row('transfer-5850','TRANSFER',{fromWalletId:a,toWalletId:b},'CREDIT','5850','43'),
      ...journal,
    ];
    holdJournal=true;
    (d.querySelector('.app-nav [data-page="history"]') as HTMLButtonElement).click();
    await waitFor(()=>Boolean(releaseJournal));
    expect($('totalBalance').textContent).not.toContain('800,000');
    expect($('totalBalance').textContent).not.toContain('799,412');
    releaseJournal!();holdJournal=false;
    await waitFor(()=>$('totalBalance').textContent!.includes('799,412'));
    expect($('history').textContent).toContain('−588 SDG');
    expect($('history').textContent).toContain('5,850 SDG');
    expect($('history').textContent).toContain('+800,000 SDG');
    expect($('history').textContent).toContain($('wallets').querySelector('[data-copy-wallet="'+b+'"]')!.closest('.wallet-card')!.querySelector('.wallet-id-value')!.textContent!);
    expect($('posBalances').textContent).toContain('588 SDG');
    expect($('cyanPlot').getAttribute('aria-label')).toContain('800000, 800000, 799412 SDG');
    expect($('wallets').textContent).toContain('794,150 SDG');
    expect($('wallets').textContent).toContain('5,262 SDG');
    expect($('wallets').querySelector('[data-copy-wallet="'+b+'"]')).not.toBeNull();
    // A confirmed reference missing from the server journal may not be
    // reported as synchronized or silently fabricated.
    expect(await refresh('missing-confirmed-ref')).toBe(false);
    expect($('totalBalance').textContent).toBe('الرصيد غير متاح حاليًا');
    expect($('history').textContent).not.toContain('missing-confirmed-ref');
    expect(await refresh()).toBe(true);
    expect($('totalBalance').textContent).toContain('799,412');
    expect(errors).toEqual([]);
  } finally {dom.window.close();}
},30000);
