import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const wait=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not load');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test.each(['ar','en'])('settings reference options work without bank or payment requests (%s)',async lang=>{
 const errors:Error[]=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let posts=0;
 try{
  w.scrollTo=()=>{};w.localStorage.setItem('sapay_ui_locale',lang);
  w.fetch=async(url,opt)=>{const p=new URL(String(url)).pathname;const response=(x:unknown)=>new Response(JSON.stringify(x),{status:200});if(p==='/api/auth/login')return response({accessToken:'fixture',user:{email:'fixture@example.invalid'}});if(opt?.method==='POST')posts++;if(p==='/api/demo/wallets')return response([{id:A},{id:B}]);if(p==='/api/demo/wallets/'+A||p==='/api/demo/wallets/'+B)return response({id:p.endsWith(A)?A:B,currency:'SDG',status:'ACTIVE',balanceMinor:'1000'});if(p==='/api/ledger/journals')return response([]);throw Error('Unexpected '+p);};
  w.eval(read('handoff-locale.js'));w.eval(read('app.js'));
  ($('email') as HTMLInputElement).value='fixture@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';$('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>$('totalBalance').textContent!.includes('2,000'));
  const click=(s:string)=>{const x=d.querySelector<HTMLButtonElement>(s);expect(x).not.toBeNull();x!.click();};
  const go=(k:string)=>{click('.page-view.active [data-go="'+k+'"]:not(.sa-ref-head button)');expect($('appView').dataset.currentPage).toBe(k)};
  const back=()=>click('.page-view.active .sa-ref-head button');const submit=(id:string)=>$(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  click('.app-nav [data-page="account"]');go('settings');expect(d.querySelectorAll('[data-view="settings"] [data-go="beneficiaries"]')).toHaveLength(1);
  $('settingsGlow').click();expect(d.documentElement.hasAttribute('data-sapay-reduced-glow')).toBe(true);$('settingsGlow').click();expect(d.documentElement.hasAttribute('data-sapay-reduced-glow')).toBe(false);
  expect(($('faceIdSettingsAction') as HTMLButtonElement).disabled).toBe(true);
  go('edit-profile');($('demoProfileAlias') as HTMLInputElement).value='Sample alias';submit('demoProfileForm');back();expect(d.querySelector('[data-view="account"] .sa-reference-person h3')!.textContent).toBe('Sample alias');
  go('bank-accounts');submit('demoBankForm');submit('demoBankForm');expect($('demoBankList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(1);click('#demoBankList button');expect($('demoBankList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(0);submit('demoBankForm');back();
  go('beneficiaries');($('demoBeneficiarySelect') as HTMLSelectElement).value=B;submit('demoBeneficiaryForm');expect($('demoBeneficiaryList').textContent).toContain('…bbbbbb');expect($('demoBeneficiaryList').textContent).not.toContain(B);click('#demoBeneficiaryList button');expect($('appView').dataset.currentPage).toBe('transfers');expect(($('inlineDestination') as HTMLInputElement).value).toBe(B);expect(posts).toBe(0);back();back();
  go('bank-request');submit('demoBankRequestForm');expect($('demoRequestResult').querySelectorAll('button')).toHaveLength(2);click('#demoRequestResult button.primary');expect($('demoRequestResult').textContent).toMatch(lang==='en'?/Nothing was sent/:/لم يُرسل الطلب/);back();
  go('electric-meters');submit('demoMeterForm');expect($('demoMeterList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(1);back();
  go('locations');expect($('demoLocationResult').textContent).toMatch(lang==='en'?/No verified/:/لا توجد مواقع خدمة موثقة/);back();
  go('exchange-rates');($('demoFxAmount') as HTMLInputElement).value='10';($('demoFxRate') as HTMLInputElement).value='42';submit('demoFxForm');expect($('demoFxResult').textContent).toContain('420 SDG');back();
  go('demo-terms');back();go('about');back();
  expect(posts).toBe(0);$('logoutBtn').click();expect($('demoBankList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(0);expect($('demoMeterList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(0);expect($('demoBeneficiaryList').querySelectorAll('.sa-settings-managed-row')).toHaveLength(0);expect(($('demoProfileAlias') as HTMLInputElement).value).toBe('');expect(errors).toEqual([]);
 }finally{w.close();}
},30000);
