import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const waitFor=async(f:()=>boolean)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI state did not arrive');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
test.each(['ar','en'])('account and merchant onboarding are navigable, private demo only (%s)',async(lang)=>{
  const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
  const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let posts=0;
  try {
    w.scrollTo=()=>{};w.localStorage.setItem('sapay_ui_locale',lang);
    w.fetch=async(url,opt)=>{const p=new URL(String(url)).pathname;const resp=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
      if(p==='/api/auth/login')return resp({accessToken:'fixture',user:{email:'fixture@example.invalid'}});
      if(opt?.method==='POST')posts++;
      if(p==='/api/demo/wallets')return resp([{id:A}]);
      if(p==='/api/demo/wallets/'+A)return resp({id:A,currency:'SDG',status:'ACTIVE',balanceMinor:'1000'});
      if(p==='/api/ledger/journals')return resp([]);throw Error('Unexpected '+p);
    };
    w.eval(read('handoff-locale.js'));w.eval(read('app.js'));
    ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
    $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>$('totalBalance').textContent!.includes('1,000'));
    const go=(key:string)=>(d.querySelector('.page-view.active [data-go="'+key+'"]:not(.sa-ref-head button)') as HTMLButtonElement).click();
    const tab=(key:string)=>(d.querySelector('.app-nav [data-page="'+key+'"]') as HTMLButtonElement).click();
    tab('account');expect(d.querySelectorAll('[data-view="account"] .sa-account-section')).toHaveLength(4);
    go('merchant-profile');
    expect($('merchantProfileResult').textContent).not.toContain('DEMO-LIC');
    $('merchantProfileForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    expect($('merchantProfileResult').textContent).toContain('DEMO-LIC');
    $('merchantProfileSave').click();
    await waitFor(()=>(lang==='en'?/Saved for this session/:/حُفظ للجلسة/).test($('merchantProfileStatus').textContent!));
    go('merchant-sale');expect(d.querySelector('[data-view="merchant-sale"]')!.textContent).toContain('700001');expect(posts).toBe(0);
    tab('account');go('settings');await waitFor(()=>$('faceIdSettingsStatus').textContent!.includes(lang==='en'?'iOS':'iOS'));
    $('settingsBalanceVisibility').click();expect($('totalBalance').hidden).toBe(true);
    $('settingsBalanceVisibility').click();expect($('totalBalance').hidden).toBe(false);
    tab('account');
    const routes=Array.from(d.querySelectorAll('[data-view="account"] [data-go]:not(.sa-ref-head button)')).map(x=>(x as HTMLElement).dataset.go!);
    expect(routes).toHaveLength(new Set(routes).size);
    for(const route of routes){
      go(route);expect($('appView').dataset.currentPage).toBe(route);
      expect(d.querySelectorAll('.page-view.active')).toHaveLength(1);
      (d.querySelector('.page-view.active .sa-ref-head button') as HTMLButtonElement).click();
      expect($('appView').dataset.currentPage).toBe('account');
    }
    expect(posts).toBe(0);
    $('logoutBtn').click();expect($('merchantProfileResult').textContent).not.toContain('DEMO-LIC');
    expect(errors).toEqual([]);
  }finally{dom.window.close()}
},30000);
