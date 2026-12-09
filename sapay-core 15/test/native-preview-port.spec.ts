import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInContext } from 'node:vm';
import { loadApp } from './helpers/browser-harness';

const show = (app: ReturnType<typeof loadApp>, key: string) => {
  app.byId('appView').dataset.currentPage = key;
  app.byId('appView').dispatchEvent(new Event('sapay:data'));
};

test('dashboard, statistics, and customer card use the same authenticated wallet totals', async () => {
  const app = loadApp();
  await app.login('demo@example.test', 'test-token', 'test-user');
  await app.serveDashboard('test-token', [
    { id: 'a', currency: 'SDG', balanceMinor: '2150' },
    { id: 'b', currency: 'SDG', balanceMinor: '50' },
    { id: 'c', currency: 'USD', balanceMinor: '5' },
  ]);
  const main = app.byId('totalBalance');
  assert.match(main.innerHTML, /2,200/);
  assert.match(main.innerHTML, /USD/);
  assert.doesNotMatch(main.innerHTML, /2,205/);
  show(app, 'statistics');
  assert.equal(app.byId('statisticsBalance').innerHTML, main.innerHTML);
  show(app, 'customer-card');
  assert.equal(app.byId('customerCardBalance').innerHTML, main.innerHTML);
  main.hidden = true;
  show(app, 'statistics');
  assert.equal(app.byId('statisticsBalance').textContent, 'الرصيد مخفي');
});

test('after a read failure the activity screen stops loading and offers a read-only retry', async () => {
  const app = loadApp();
  await app.login('demo@example.test', 'test-token', 'test-user');
  show(app, 'notifications');
  app.take('/demo/wallets', 'test-token').resolve({ status: 503, body: {} });
  await app.flush();
  const outlet = app.byId('demoNotifications');
  assert.doesNotMatch(outlet.innerHTML, /جارٍ تحميل الإشعارات/);
  const retry = app.created.find((el) => el.className.includes('sa-journal-retry'));
  assert.ok(retry);
  await retry.dispatch('click');
  await app.flush();
  const request = app.take('/demo/wallets', 'test-token');
  assert.ok(!request.init.method || request.init.method === 'GET');
  request.resolve({ status: 200, body: [] });
  await app.flush();
  app.take('/ledger/journals', 'test-token').resolve({ status: 200, body: [] });
  await app.flush();
  assert.match(outlet.innerHTML, /لا توجد إشعارات/);
});

test('completed transfer receipt masks both wallet identifiers and requires a confirmed reference', () => {
  const app = loadApp();
  runInContext("showReceipt({status:'PENDING'}, 'destination-5678', 'source-1234')", app.context);
  assert.equal(app.byId('receiptDialog').open, false);
  runInContext("showReceipt({status:'COMPLETED',journalEntryId:'test-reference',amountMinor:'125',currency:'SDG'}, 'destination-5678', 'source-1234')", app.context);
  assert.equal(app.byId('receiptDialog').open, true);
  assert.equal(app.byId('receiptSource').textContent, '•••• 1234');
  assert.equal(app.byId('receiptDestination').textContent, '•••• 5678');
  assert.equal(app.byId('receiptReference').textContent, 'test-reference');
});

test('statement counts only the selected wallet and preserves transfer direction and integer precision', () => {
  const app=loadApp();
  const result=runInContext(`
    (() => {
      const entry=(id,type,metadata,postings,createdAt='2026-12-06T12:00:00Z',status='POSTED')=>
        ({id,type,metadata,postings,createdAt,status});
      const post=(side,amountMinor,currency='SDG')=>({side,amountMinor,currency});
      const data=[
        entry('topup','DEMO_CREDIT',{walletId:'own-a'},[post('DEBIT','9007199254740993')]),
        entry('moved','TRANSFER',{fromWalletId:'own-a',toWalletId:'own-b'},[post('CREDIT','200'),post('DEBIT','200')]),
        entry('arrived','TRANSFER',{fromWalletId:'another',toWalletId:'own-a'},[post('DEBIT','10')]),
        entry('wrong-side','TRANSFER',{fromWalletId:'own-a',toWalletId:'another'},[post('DEBIT','720')]),
        entry('wrong-currency','DEMO_CREDIT',{walletId:'own-a'},[post('DEBIT','999','USD')]),
        entry('old','DEMO_CREDIT',{walletId:'own-a'},[post('DEBIT','300')],'2026-12-05T21:59:59Z'),
        entry('pending','DEMO_CREDIT',{walletId:'own-a'},[post('DEBIT','300')],'2026-12-06T12:00:00Z','PENDING'),
        entry('other','DEMO_CREDIT',{walletId:'another'},[post('DEBIT','300')]),
        entry('other-type','EXTERNAL_TRANSFER',{walletId:'own-a'},[post('DEBIT','300')]),
        entry('no-date','DEMO_CREDIT',{walletId:'own-a'},[post('DEBIT','300')],'invalid'),
      ];
      data.push(data[0]);
      const a=buildWalletStatement(data,{id:'own-a',currency:'SDG'},'2026-12-06','2026-12-06');
      const b=buildWalletStatement(data,{id:'own-b',currency:'SDG'},'2026-12-06','2026-12-06');
      const bad=buildWalletStatement(data,{id:'own-a',currency:'SDG'},'2026-12-07','2026-12-06');
      return [a.deposits,a.charges,a.entries.length,b.deposits,b.charges,b.entries.length,bad.entries.length].join(',');
    })()
  `,app.context);
  assert.equal(result,'9007199254741003,200,3,200,0,1,0');
});

test('A4 and reopening use the same posted receipt without another transfer', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  const posted={id:'journal-test',type:'TRANSFER',status:'POSTED',createdAt:'2026-12-06T12:34:56Z',
    metadata:{fromWalletId:'source-1234',toWalletId:'destination-5678'},
    postings:[{side:'CREDIT',amountMinor:'125',currency:'SDG'}]};
  runInContext("showReceipt({status:'COMPLETED',journalEntryId:'journal-test',amountMinor:'125',currency:'SDG'}, 'destination-5678', 'source-1234')",app.context);
  assert.equal(app.byId('receiptDate').innerHTML,'غير متوفر');
  app.take('/demo/wallets','test-token').resolve({status:200,body:[{id:'source-1234',currency:'SDG'}]});
  await app.flush();
  app.take('/demo/wallets/source-1234','test-token').resolve({status:200,body:{id:'source-1234',currency:'SDG',balanceMinor:'875'}});
  await app.flush();
  app.take('/ledger/journals','test-token').resolve({status:200,body:[posted]});
  await app.flush();
  const date=app.byId('receiptDate').innerHTML;
  assert.match(date,/2026-12-06T12:34:56.000Z/);
  const amount=app.byId('receiptAmount').textContent;
  const balance=app.byId('totalBalance').innerHTML;
  assert.equal(app.pending.length,0);
  await app.byId('receiptA4').dispatch('click');
  assert.equal(app.byId('receiptPaperTools').hidden,false);
  await app.byId('receiptDialog').dispatch('cancel');
  assert.equal(app.byId('receiptPaperTools').hidden,true);
  assert.equal(app.byId('receiptDialog').open,true);
  app.byId('receiptDialog').close();
  await app.byId('receiptDialog').dispatch('close');
  runInContext("openReceipt(receiptFromJournal(journalRows[0]))",app.context);
  assert.equal(app.byId('receiptDate').innerHTML,date);
  assert.equal(app.byId('receiptReference').textContent,'journal-test');
  assert.equal(app.byId('receiptAmount').textContent,amount);
  assert.equal(app.byId('receiptSource').textContent,'•••• 1234');
  assert.equal(app.byId('receiptDestination').textContent,'•••• 5678');
  assert.equal(app.byId('totalBalance').innerHTML,balance);
  assert.equal(app.pending.length,0);
  assert.equal(runInContext('journalRows[0].postings.length',app.context),1);
  assert.equal(runInContext("receiptFromJournal({...journalRows[0],status:'PENDING'})",app.context),null);
});

test('bill simulations only deduct after approval and record one masked receipt per confirmation', () => {
  const app=loadApp();
  const result=runInContext(`
    (() => {
      let i=0;
      const bill=makeBillSimulation(()=>String(++i),()=>new Date('2026-12-07T06:00:00Z'));
      const invalid=bill.review('telecom','زين','125','123');
      const {draft}=bill.review('telecom','زين','125','0900001234');
      const before=bill.balance;
      const receipt=bill.confirm(draft);
      const duplicate=bill.confirm(draft);
      const insufficient=bill.review('water','المياه','10000');
      return [Boolean(invalid.error),before,bill.balance,receipt.phoneSuffix,receipt.reference,
        receipt.recordedAt,bill.receipts.length,duplicate===null,Boolean(insufficient.error),
        !Object.values(receipt).includes('0900001234')].join(',');
    })()
  `,app.context);
  assert.equal(result,'true,10000,9875,1234,BILL-DEMO-1,2026-12-07T06:00:00.000Z,1,true,true,true');
  assert.equal(app.pending.length,0);
});
test('bill categories are isolated from external transfers; stale and cancelled approvals do not deduct', () => {
  const app=loadApp();
  const result=runInContext(`
    (() => {
      let i=0;
      const bill=makeBillSimulation(()=>String(++i));
      const allowed=['electricity','water','telecom','internet','government','education'];
      const approved=allowed.map(kind=>bill.confirm(bill.review(kind,kind,'1','0900000000').draft));
      const denied=['bank','international'].every(kind=>!!bill.review(kind,kind,'1').error);
      const cancelled=bill.review('education','جامعة الخرطوم','125').draft;
      bill.cancel();
      const effect=bill.confirm(cancelled);
      const stale=bill.review('education','جامعة الخرطوم','100').draft;
      const current=bill.review('internet','زين','80').draft;
      const staleEffect=bill.confirm(stale);
      bill.confirm(current);
      const beforeReset=bill.balance;
      bill.reset();
      return [approved.every(Boolean),denied,effect===null,staleEffect===null,beforeReset,bill.balance,bill.receipts.length].join(',');
    })()
  `,app.context);
  assert.equal(result,'true,true,true,true,9914,10000,0');
  assert.equal(app.pending.length,0);
});

test('bill payment form confirms once and writes a local receipt without touching the wallet API', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[{id:'source-1234',currency:'SDG',balanceMinor:'875'}]);
  const simulation=app.created.find(el=>el.className==='directory-panel sa-simulation');
  assert.ok(simulation);
  app.byId('appView').dataset.currentPage='bill-detail';
  app.byId('simType').value='telecom';
  app.byId('simProvider').value='زين';
  app.byId('simPhone').value='0900001234';
  app.byId('simAmount').value='125';
  const walletBalance=app.byId('totalBalance').innerHTML;
  await app.byId('serviceSimulation').dispatch('submit');
  const confirm=app.created.find(el=>el.textContent==='تأكيد خصم تجريبي');
  assert.ok(confirm);
  assert.match(app.byId('billSimulationBalance').innerHTML,/10,000/);
  await confirm.dispatch('click');
  await confirm.dispatch('click');
  assert.match(app.byId('billSimulationBalance').innerHTML,/9,875/);
  assert.match(app.byId('simReview').innerHTML,/BILL-DEMO-/);
  assert.match(app.byId('simReview').innerHTML,/•••• 1234/);
  assert.doesNotMatch(app.byId('simReview').innerHTML,/0900001234/);
  assert.equal(app.byId('totalBalance').innerHTML,walletBalance);
  assert.equal(app.pending.length,0);
});


test('bill history shows one session receipt even when the wallet journal cannot load', async () => {
  const app=loadApp();
  await app.login('fixture@example.test','token-test','fixture');
  await app.serveDashboard('token-test',[{id:'wallet-1234',currency:'SDG',balanceMinor:'875'}]);
  const billFilter=app.created.find(el=>el.dataset.historyFilter==='bill');
  assert.ok(billFilter);
  await billFilter.dispatch('click');
  assert.match(app.byId('history').innerHTML,/لا توجد إيصالات فواتير في هذه الجلسة/);
  const root=app.byId('appView');
  root.dataset.currentPage='bill-detail';
  app.byId('simType').value='telecom';
  app.byId('simProvider').value='زين';
  app.byId('simPhone').value='0900004321';
  app.byId('simAmount').value='125';
  const unchanged=app.byId('totalBalance').innerHTML;
  await app.byId('serviceSimulation').dispatch('submit');
  await billFilter.dispatch('click');
  assert.doesNotMatch(app.byId('history').innerHTML,/BILL-DEMO-/);
  const confirm=app.created.find(el=>el.textContent==='تأكيد خصم تجريبي');
  assert.ok(confirm);
  await confirm.dispatch('click');
  await confirm.dispatch('click');
  runInContext("void loadHistory()",app.context);
  assert.match(app.byId('history').innerHTML,/BILL-DEMO-/);
  app.take('/ledger/journals','token-test').resolve({status:503,body:{}});
  await app.flush();
  const history=app.byId('history').innerHTML;
  const receipt=app.byId('simReview').innerHTML.match(/BILL-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(receipt);
  assert.equal(history.split(receipt).length-1,1);
  assert.match(history,/زين/);
  assert.match(history,/125 SDG/);
  assert.match(history,/•••• 4321/);
  assert.doesNotMatch(history,/0900004321|جارٍ تحميل السجل/);
  assert.equal(app.byId('totalBalance').innerHTML,unchanged);
  assert.equal(runInContext("buildWalletStatement(journalRows,state.wallets[0]).entries.length",app.context),0);
  assert.equal(app.pending.length,0);
  runInContext('logout(false)',app.context);
  assert.doesNotMatch(app.byId('history').innerHTML,/BILL-DEMO-/);
});

test('POS debits and credits once and keeps cancelled or pending sales out of the statement', () => {
  const app=loadApp();
  const result=runInContext(`
    (()=>{let i=0;let time='2026-12-07T21:59:00Z';
      const pos=makePosSimulation(()=>String(++i),()=>new Date(time));
      const first=pos.create('qr','100').sale;
      const pendingRows=pos.statement().rows.length;
      const firstRecord=pos.confirm(first);
      const repeat=pos.confirm(first);
      const wrongNumber=pos.create('number','8','0900000001');
      const cancelled=pos.create('number','100','0900000000').sale;
      pos.cancel();
      const denied=pos.confirm(cancelled);
      time='2026-12-07T22:00:00Z';
      const second=pos.confirm(pos.create('nfc','25').sale);
      const day1=pos.statement('2026-12-07','2026-12-07');
      const day2=pos.statement('2026-12-08','2026-12-08');
      const bad=pos.statement('2026-12-08','2026-12-07');
      const snapshot=[pendingRows,firstRecord.ref,second.ref,repeat===null,Boolean(wrongNumber.error),denied===null,
        pos.customer,pos.merchant,day1.sales,day2.sales,bad.rows.length,pos.statement().rows.length];
      pos.reset();
      return snapshot.concat(pos.customer,pos.merchant,pos.statement().rows.length).join(',');
    })()
  `,app.context);
  assert.equal(result,'0,POS-DEMO-1,POS-DEMO-3,true,true,true,9875,125,100,25,0,2,10000,0,0');
  assert.equal(app.pending.length,0);
});

test('merchant sale form follows QR review and approval, then exposes the same receipt in the merchant statement', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[{id:'source-1234',currency:'SDG',balanceMinor:'875'}]);
  runInContext(readFileSync(join(__dirname,'../public/pos-qrcode.js'),'utf8'),app.context);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='125';
  app.byId('posMethod').value='qr';
  const walletBalance=app.byId('totalBalance').innerHTML;
  await app.byId('posForm').dispatch('submit');
  assert.match(app.byId('posResult').innerHTML,/بانتظار تأكيد/);
  assert.match(app.byId('posBalances').innerHTML,/مبيعات اليوم<\/dt><dd><bdi dir="ltr">0 SDG/);
  const qr=app.created.find(el=>el.className==='sa-pos-qr');
  assert.ok(qr);
  assert.match(qr.innerHTML,/<svg /);
  const pendingMarkup=app.byId('posResult').innerHTML;
  const pendingRef=pendingMarkup.match(/POS-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(pendingRef);
  assert.ok(pendingMarkup.includes('<details class="sa-pos-reference"><summary><bdi dir="ltr">…'+pendingRef.slice(-6)+'</bdi></summary><bdi dir="ltr">'+pendingRef+'</bdi></details>'));
  assert.ok(app.created.some(el=>el.className==='sa-pos-paper-panel'&&el.innerHTML.includes('A4')&&el.innerHTML.includes(pendingRef)));
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.match(app.byId('posStatement').innerHTML,/لا توجد عمليات مكتملة/);
  const review=app.created.find(el=>el.textContent==='محاكاة مسح QR');
  assert.ok(review);
  await review.dispatch('click');
  assert.match(app.byId('posResult').innerHTML,/125 SDG/);
  const confirm=app.created.find(el=>el.textContent==='تأكيد البيع التجريبي');
  assert.ok(confirm);
  await confirm.dispatch('click');
  await confirm.dispatch('click');
  const receipt=app.byId('posResult').innerHTML;
  const ref=receipt.match(/POS-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(ref);
  assert.match(app.byId('posBalances').innerHTML,/9,875 SDG/);
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.equal(ref,pendingRef);
  assert.match(app.byId('posBalances').innerHTML,/مبيعات اليوم<\/dt><dd><bdi dir="ltr">125 SDG/);
  assert.match(app.byId('posBalances').innerHTML,/عمليات البيع المكتملة اليوم<\/dt><dd><bdi dir="ltr">1<\/bdi>/);
  assert.ok(app.byId('posStatement').innerHTML.includes(ref));
  assert.ok(app.byId('posStatement').innerHTML.includes('…'+ref.slice(-6)));
  assert.equal((app.byId('posStatement').innerHTML.match(/data-pos-receipt="/g)||[]).length,1);
  assert.equal(app.byId('totalBalance').innerHTML,walletBalance);
  assert.equal(app.pending.length,0);
});

test('native A4 cancellation keeps the same masked transfer receipt and makes no API request', async () => {
  const app=loadApp({capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{}}});
  runInContext(`
    let printJobs=[];
    window.Capacitor.Plugins.SapayPrint={printA4:async ({document})=>{
      printJobs.push(JSON.parse(document));return {completed:false};
    }};
    showReceipt({status:'COMPLETED',journalEntryId:'test-ref',amountMinor:'125',currency:'SDG'},'destination-5678','source-1234');
  `,app.context);
  await app.byId('receiptA4').dispatch('click');
  assert.equal(app.byId('receiptPrint').hidden,false);
  await app.byId('receiptPrint').dispatch('click');
  await app.flush();
  assert.equal(runInContext('printJobs.length',app.context),1);
  const json:string=runInContext('JSON.stringify(printJobs[0])',app.context);
  assert.match(json,/test-ref/);
  assert.match(json,/•••• 1234/);
  assert.doesNotMatch(json,/destination-5678|source-1234/);
  assert.equal(app.byId('receiptPrintStatus').textContent,'');
  assert.equal(app.byId('receiptDialog').open,true);
  assert.equal(app.byId('receiptReference').textContent,'test-ref');
  assert.equal(app.pending.length,0);
  await app.byId('receiptBack').dispatch('click');
  assert.equal(app.byId('receiptPaperTools').hidden,true);
});

test('merchant A4 print preview sends the exact pending QR and cancellation never completes the sale', async () => {
  const app=loadApp({capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{}}});
  runInContext(`
    let printJobs=[];
    window.Capacitor.Plugins.SapayPrint={printA4:async ({document})=>{
      printJobs.push(JSON.parse(document));return {completed:false};
    }};
  `,app.context);
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  runInContext(readFileSync(join(__dirname,'../public/pos-qrcode.js'),'utf8'),app.context);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='125';
  await app.byId('posForm').dispatch('submit');
  const paper=app.created.find(el=>el.className==='sa-pos-paper-panel');
  const button=app.created.find(el=>el.textContent==='طباعة A4');
  assert.ok(paper&&button);
  paper.open=true;
  await button.dispatch('click');
  await app.flush();
  const payload=runInContext('printJobs[0].qr',app.context);
  assert.match(payload,/^SAPAY-DEMO:700001:POS-DEMO-[0-9a-f-]{36}$/);
  assert.ok(app.byId('posResult').innerHTML.includes(payload.split(':')[2]));
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.match(app.byId('posStatement').innerHTML,/لا توجد عمليات مكتملة/);
  assert.match(app.byId('posBalances').innerHTML,/10,000 SDG/);
  assert.equal(app.pending.length,0);
});

test('POS receipt time and merchant statement select the same day across midnight', () => {
  const app=loadApp();
  const result=runInContext(`
    (()=>{let time='2026-12-07T21:59:00.999Z',i=0;
      const pos=makePosSimulation(()=>String(++i),()=>new Date(time));
      const first=pos.confirm(pos.create('qr','100').sale);
      time='2026-12-07T22:00:00.000Z';
      const second=pos.confirm(pos.create('nfc','125').sale);
      return [localDate(first.recordedAt,'merchant-receipt'),localDate(second.recordedAt,'merchant-receipt'),
        pos.statement('2026-12-07','2026-12-07').rows[0].ref,
        pos.statement('2026-12-08','2026-12-08').rows[0].ref].join('|');
    })()
  `,app.context);
  assert.equal(result,'07/12/2026 23:59 (UTC+02)|08/12/2026 00:00 (UTC+02)|POS-DEMO-1|POS-DEMO-2');
});

test('POS rejects pasted separators and signs rather than changing the intended amount', () => {
  const app=loadApp();
  const result=runInContext(`
    ['١,٢٣','-١٢٣','١٢٫٥','٠','١٢أ'].map(amount=>Boolean(makePosSimulation().create('qr',amount).error)).join(',')
  `,app.context);
  assert.equal(result,'true,true,true,true,true');
});

test('POS accepts Arabic digits and stale controls do not affect the current review', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='١٢٥';
  app.byId('posCustomer').value='۰۹۰۰۰۰۰۰۰۰';
  app.byId('posMethod').value='number';
  await app.byId('posForm').dispatch('submit');
  const start=app.created.find(el=>el.textContent==='عرض العملية للعميل التجريبي');
  const oldCancel=[...app.created].reverse().find(el=>el.textContent==='إلغاء');
  assert.ok(start&&oldCancel);
  await start.dispatch('click');
  await start.dispatch('click');
  await oldCancel.dispatch('click');
  const confirmations=app.created.filter(el=>el.textContent==='تأكيد البيع التجريبي');
  assert.equal(confirmations.length,1);
  const confirmation=confirmations[0];
  assert.ok(confirmation);
  await confirmation.dispatch('click');
  await confirmation.dispatch('click');
  assert.match(app.byId('posResult').innerHTML,/تم البيع التجريبي/);
  assert.match(app.byId('posResult').innerHTML,/data-sa-date-style="merchant-receipt"/);
  assert.match(app.byId('posBalances').innerHTML,/9,875 SDG/);
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.equal((app.byId('posStatement').innerHTML.match(/data-pos-receipt="/g)||[]).length,1);
  assert.match(app.byId('posStatement').innerHTML,/125 SDG/);
  assert.equal(app.pending.length,0);
});

test('merchant statement shows a calendar and keeps the last applied period if new dates are invalid', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  const markup=app.created.find(el=>el.dataset.view==='merchant-statement')?.innerHTML ?? '';
  assert.match(markup,/<label for="posFrom"><svg/);
  assert.match(markup,/<label for="posTo"><svg/);
  app.byId('posFrom').value='2026-12-01';
  app.byId('posTo').value='2026-12-07';
  await app.byId('merchantStatementForm').dispatch('submit');
  const previous=app.byId('posStatement').innerHTML;
  assert.match(previous,/01\/12\/2026/);
  assert.match(previous,/07\/12\/2026/);
  assert.match(previous,/sa-statement-empty/);
  app.byId('posTo').value='2026-11-30';
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.equal(app.byId('posDateError').hidden,false);
  assert.equal(app.byId('posTo').getAttribute('aria-invalid'),'true');
  assert.equal(app.byId('posStatement').innerHTML,previous);
  app.byId('posTo').value='';
  await app.byId('posTo').dispatch('input');
  assert.equal(app.byId('posDateError').hidden,true);
  assert.equal(app.byId('posTo').getAttribute('aria-invalid'),'false');
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.doesNotMatch(app.byId('posStatement').innerHTML,/07\/12\/2026/);
  assert.equal(app.pending.length,0);
});

test('POS daily totals use only completed sales in the same date as the merchant statement', () => {
  const app=loadApp();
  const observed=runInContext(`
    (()=>{let time='2026-12-07T21:59:59Z',i=0;
      const pos=makePosSimulation(()=>String(++i),()=>new Date(time));
      pos.confirm(pos.create('qr','5000').sale);
      pos.create('nfc','125');
      const previous=pos.today();
      pos.cancel();
      time='2026-12-07T22:00:00Z';
      const empty=pos.today();
      const sale=pos.create('qr','700').sale;
      pos.confirm(sale);pos.confirm(sale);
      const today=pos.today(), selected=pos.statement('2026-12-08','2026-12-08');
      return [previous.sales,previous.rows.length,empty.sales,empty.rows.length,
        today.sales,today.rows.length,selected.sales,selected.rows.length,today.balance].join(',');
    })()
  `,app.context);
  assert.equal(observed,'5000,1,0,0,700,1,700,1,5700');
});

test('a confirmed POS sale prints its A4 receipt with the same statement reference without another sale', async () => {
  const app=loadApp({capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{}}});
  runInContext(`
    let salePrintJobs=[];
    window.Capacitor.Plugins.SapayPrint={printA4:async ({document})=>{
      salePrintJobs.push(JSON.parse(document));return {completed:false};
    }};
  `,app.context);
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='125';
  app.byId('posMethod').value='nfc';
  await app.byId('posForm').dispatch('submit');
  assert.ok(!app.created.some(el=>el.className.includes('sa-pos-sale-paper')));
  await app.created.find(el=>el.textContent==='محاكاة لمس NFC')!.dispatch('click');
  await app.created.find(el=>el.textContent==='تأكيد البيع التجريبي')!.dispatch('click');
  const ref=app.byId('posResult').innerHTML.match(/POS-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(ref);
  const paper=app.created.find(el=>el.className.includes('sa-pos-sale-paper'));
  const print=app.created.find(el=>el.textContent==='طباعة A4');
  assert.ok(paper&&print);
  assert.ok(paper.innerHTML.includes(ref));
  await print.dispatch('click');
  assert.equal(runInContext('salePrintJobs.length',app.context),0);
  paper.open=true;
  await print.dispatch('click');
  await app.flush();
  const [job]=JSON.parse(runInContext('JSON.stringify(salePrintJobs)',app.context));
  assert.equal(job.title,'إيصال بيع تجريبي');
  assert.ok(job.rows.some((row:{value:string})=>row.value===ref));
  assert.ok(job.rows.some((row:{value:string})=>row.value==='125 SDG'));
  assert.equal(job.qr,undefined);
  await app.byId('merchantStatementForm').dispatch('submit');
  assert.ok(app.byId('posStatement').innerHTML.includes(ref));
  assert.equal((app.byId('posStatement').innerHTML.match(/data-pos-receipt="/g)||[]).length,1);
  await app.created.find(el=>el.textContent==='عملية جديدة')!.dispatch('click');
  await print.dispatch('click');
  assert.equal(runInContext('salePrintJobs.length',app.context),1);
  assert.equal(app.pending.length,0);
});

test('merchant statement reopens the selected completed sale without creating a new operation', async () => {
  const app=loadApp({capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{}}});
  runInContext(`
    let reopenedJobs=[];
    window.Capacitor.Plugins.SapayPrint={printA4:async ({document})=>{
      reopenedJobs.push(JSON.parse(document));return {completed:false};
    }};
  `,app.context);
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='250';
  app.byId('posMethod').value='nfc';
  await app.byId('posForm').dispatch('submit');
  await [...app.created].reverse().find(el=>el.textContent==='محاكاة لمس NFC')!.dispatch('click');
  await [...app.created].reverse().find(el=>el.textContent==='تأكيد البيع التجريبي')!.dispatch('click');
  const ref=app.byId('posResult').innerHTML.match(/POS-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(ref);
  app.byId('appView').dataset.currentPage='merchant-statement';
  await app.byId('merchantStatementForm').dispatch('submit');
  const statement=app.byId('posStatement');
  assert.ok(statement.innerHTML.includes('data-pos-receipt="'+ref+'"'));
  const host=app.byId('mockReceiptSlot');
  const event=(reference:string)=>({target:{closest:()=>({dataset:{posReceipt:reference},
    closest:()=>({querySelector:()=>host})})}});
  const count=()=>app.created.filter(el=>el.className.includes('sa-pos-sale-paper')).length;
  await statement.dispatch('click',event('POS-DEMO-unknown'));
  assert.equal(count(),1);
  await statement.dispatch('click',event(ref));
  assert.equal(count(),2);
  const reopened=[...app.created].reverse().find(el=>el.className.includes('sa-pos-sale-paper'))!;
  assert.equal(reopened.open,true);
  assert.ok(reopened.innerHTML.includes(ref));
  const print=[...app.created].reverse().find(el=>el.textContent==='طباعة A4')!;
  await print.dispatch('click');
  await app.flush();
  const [job]=JSON.parse(runInContext('JSON.stringify(reopenedJobs)',app.context));
  assert.ok(job.rows.some((row:{value:string})=>row.value===ref));
  assert.equal((statement.innerHTML.match(/data-pos-receipt="/g)||[]).length,1);
  app.byId('posFrom').value='2099-01-01';
  await app.byId('merchantStatementForm').dispatch('submit');
  await statement.dispatch('click',event(ref));
  assert.equal(count(),2);
  await print.dispatch('click');
  assert.equal(runInContext('reopenedJobs.length',app.context),1);
  assert.equal(app.pending.length,0);
});

test('web A4 print sends only the chosen merchant sheet and clears it after printing', async () => {
  const app=loadApp();
  runInContext(`
    let webPrints=[],afterPrint;
    document.body=document.getElementById('mockPrintBody');
    window.addEventListener=(type,callback)=>{if(type==='afterprint')afterPrint=callback;};
    window.print=()=>{webPrints.push({markup:posWebSheet.innerHTML,active:document.body.classList.contains('sa-pos-printing')});afterPrint();};
  `,app.context);
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  runInContext(readFileSync(join(__dirname,'../public/pos-qrcode.js'),'utf8'),app.context);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='125';
  await app.byId('posForm').dispatch('submit');
  const pendingPaper=app.created.find(el=>el.className==='sa-pos-paper-panel')!;
  const printQR=app.created.find(el=>el.textContent==='طباعة A4')!;
  assert.ok(pendingPaper&&printQR);
  const content=(paper:typeof pendingPaper)=>{
    const inner=paper.innerHTML.split('<div class="sa-pos-paper">')[1];
    assert.ok(inner);
    return inner.slice(0,-'</div>'.length);
  };
  pendingPaper.querySelector('.sa-pos-paper').innerHTML=content(pendingPaper);
  await printQR.dispatch('click');
  assert.equal(runInContext('webPrints.length',app.context),0);
  pendingPaper.open=true;
  await printQR.dispatch('click');
  assert.equal(runInContext('posWebSheet.innerHTML',app.context),'');
  assert.equal(app.byId('mockPrintBody').classList.contains('sa-pos-printing'),false);
  await app.created.find(el=>el.textContent==='محاكاة مسح QR')!.dispatch('click');
  await printQR.dispatch('click');
  assert.equal(runInContext('webPrints.length',app.context),1);
  await app.created.find(el=>el.textContent==='تأكيد البيع التجريبي')!.dispatch('click');
  const salePaper=app.created.find(el=>el.className.includes('sa-pos-sale-paper'))!;
  const printSale=[...app.created].reverse().find(el=>el.textContent==='طباعة A4')!;
  salePaper.open=true;
  salePaper.querySelector('.sa-pos-paper').innerHTML=content(salePaper);
  await printSale.dispatch('click');
  const [qr,sale]=JSON.parse(runInContext('JSON.stringify(webPrints)',app.context));
  assert.equal(qr.active,true);
  assert.equal(sale.active,true);
  assert.match(qr.markup,/<svg /);
  assert.match(sale.markup,/إيصال بيع تجريبي/);
  assert.doesNotMatch(sale.markup,/<summary|<button|<svg/);
  assert.equal(app.byId('mockPrintBody').classList.contains('sa-pos-printing'),false);
  assert.equal(app.pending.length,0);
});

test('merchant reference copies the full verified ID while showing only the last six by default', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[]);
  runInContext(`let copied=[]; navigator.clipboard.writeText=async text=>{copied.push(text)};`,app.context);
  app.byId('appView').dataset.currentPage='merchant-sale';
  app.byId('posAmount').value='5000';
  app.byId('posMethod').value='nfc';
  await app.byId('posForm').dispatch('submit');
  const root=app.byId('posResult');
  const ref=root.innerHTML.match(/POS-DEMO-[0-9a-f-]+/)?.[0];
  assert.ok(ref);
  assert.ok(root.innerHTML.includes('<bdi dir="ltr">…'+ref.slice(-6)+'</bdi>'));
  assert.ok(root.innerHTML.includes('data-copy-pos-ref="'+ref+'"'));
  const event=(r:string)=>({target:{closest:()=>({dataset:{copyPosRef:r}})}});
  await root.dispatch('click',event('POS-DEMO-missing'));
  await root.dispatch('click',event(ref));
  assert.equal(runInContext('copied.join(",")',app.context),ref);
  await [...app.created].reverse().find(el=>el.textContent==='إلغاء')!.dispatch('click');
  await root.dispatch('click',event(ref));
  assert.equal(runInContext('copied.length',app.context),1);
});

test('history coalesces route reads, removes identical IDs and marks actual incoming and outgoing movements', async () => {
  const app=loadApp();
  await app.login('demo@example.test','test-token','user-demo');
  await app.serveDashboard('test-token',[{id:'my-wallet',currency:'SDG',balanceMinor:'1000'}]);
  runInContext(`void loadHistory(state.session,{reuse:true});void loadHistory(state.session,{reuse:true});`,app.context);
  assert.equal(app.pending.filter(call=>call.url.endsWith('/ledger/journals')).length,1);
  const record=(id:string,from:string,to:string,side:string)=>({
    id,type:'TRANSFER',status:'POSTED',createdAt:'2026-12-01T08:00:00Z',
    metadata:{fromWalletId:from,toWalletId:to},postings:[{side,currency:'SDG',amountMinor:'125'}]
  });
  const incoming=record('incoming','them','my-wallet','DEBIT');
  app.take('/ledger/journals','test-token').resolve({status:200,body:[incoming,incoming,record('outgoing','my-wallet','them','CREDIT')]});
  await app.flush();
  for(const page of ['homeHistory','history']){
    const html=app.byId(page).innerHTML;
    assert.equal((html.match(/class="history-item"/g)||[]).length,2);
    assert.match(html,/history-amount credit.*إيداع/);
    assert.match(html,/history-amount debit.*خصم/);
    assert.match(html,/01\/12\/2026/);
  }
});

test('profile uses titled groups and preserves the navigation and sign-out controls', () => {
  const app=loadApp();
  const page=app.created.find(el=>el.dataset.view==='account');
  assert.ok(page);
  for(const title of ['الحساب','الخدمات','التقارير','الدعم'])assert.ok(page.innerHTML.includes('>'+title+'</h3>'));
  for(const key of ['wallets','cards','merchant-sale','statistics','support'])assert.ok(page.innerHTML.includes('data-go="'+key+'"'));
  assert.match(page.innerHTML,/id="accountLogout"[^>]*><svg[^>]*aria-hidden="true"/);
});

test('wallet receipt, merchant receipt, and wallet statement agree on Sudan midnight', () => {
  const app=loadApp();
  const result=runInContext(`
    (()=>{
      const before='2026-12-07T21:59:59.999Z', after='2026-12-07T22:00:00.000Z';
      const entry=(id,createdAt)=>({id,createdAt,type:'DEMO_CREDIT',status:'POSTED',metadata:{walletId:'wallet-a'},
        postings:[{side:'DEBIT',amountMinor:'125',currency:'SDG'}]});
      const rows=[entry('before',before),entry('after',after)];
      const wallet={id:'wallet-a',currency:'SDG'};
      const oneDay=day=>buildWalletStatement(rows,wallet,day,day).entries.map(x=>x.reference).join(',');
      return [
        localDate(before,'receipt'),localDate(after,'receipt'),
        localDate(before,'merchant-receipt'),localDate(after,'merchant-receipt'),
        oneDay('2026-12-07'),oneDay('2026-12-08'),
        statementDay(new Date('2026-12-31T21:59:59Z')),
        statementDay(new Date('2026-12-31T22:00:00Z'))
      ].join('|');
    })()
  `,app.context);
  assert.equal(result,'07/12/2026 23:59|08/12/2026 00:00|07/12/2026 23:59 (UTC+02)|08/12/2026 00:00 (UTC+02)|before|after|2026-12-31|2027-01-01');
});

test('a demo sender name is captured once for the 125 SDG receipt and cannot leak to another account', async () => {
  const app=loadApp({capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{}}});
  const from='11111111-1111-4111-8111-111111111111',to='22222222-2222-4222-8222-222222222222';
  const token='demo-token',name='صاحب حساب تجريبي للاختبار';
  await app.login('demo@example.test',token,'demo-user');
  await app.serveDashboard(token,[{id:from,currency:'SDG',balanceMinor:'1000'}]);
  runInContext(`let jobs=[]; window.Capacitor.Plugins.SapayPrint={printA4:async ({document})=>jobs.push(JSON.parse(document))}; openAction('transfer', '${from}');`,app.context);
  app.byId('actionType').value='transfer';
  app.byId('sourceWallet').value=from;
  app.byId('destinationWallet').value=to;
  app.byId('actionAmount').value='125';
  app.byId('transferSenderName').value='  '+name+'  ';
  void app.byId('actionForm').dispatch('submit');
  await app.flush();
  void app.byId('actionForm').dispatch('submit');
  await app.flush();
  assert.equal(app.pending.filter(r=>r.url.endsWith('/transfers')).length,1);
  const request=app.take('/transfers',token);
  assert.deepEqual(JSON.parse(request.init.body),{fromWalletId:from,toWalletId:to,amountMinor:'125',currency:'SDG'});
  request.resolve({status:201,body:{status:'COMPLETED',journalEntryId:'holder-ref',amountMinor:'125',currency:'SDG'}});
  await app.flush();
  assert.equal(app.byId('receiptSenderName').textContent,name);
  await app.serveDashboard(token,[{id:from,currency:'SDG',balanceMinor:'875'}]);
  await app.byId('receiptA4').dispatch('click');
  await app.byId('receiptPrint').dispatch('click');
  await app.flush();
  assert.match(runInContext('JSON.stringify(jobs[0])',app.context),new RegExp(name));
  assert.equal(app.byId('receiptReference').textContent,'holder-ref');
  await app.byId('receiptBack').dispatch('click');
  const row={id:'holder-ref',type:'TRANSFER',status:'POSTED',createdAt:'2026-12-09T12:34:56Z',
    metadata:{fromWalletId:from,toWalletId:to},postings:[{side:'CREDIT',amountMinor:'125',currency:'SDG'}]};
  app.context.namedRow=row;
  runInContext('openReceipt(receiptFromJournal(namedRow))',app.context);
  assert.equal(app.byId('receiptSenderName').textContent,name);
  runInContext("openReceipt(receiptFromJournal({...namedRow,id:'legacy'}))",app.context);
  assert.equal(app.byId('receiptSenderName').textContent,'غير متوفر');
  assert.match(app.byId('totalBalance').innerHTML,/875/);
  assert.equal(app.pending.length,0);
  runInContext("state.wallets=[{id:namedRow.metadata.toWalletId,currency:'SDG'}]; openReceipt(receiptFromJournal({...namedRow,postings:[{side:'DEBIT',amountMinor:'125',currency:'SDG'}]}))",app.context);
  assert.equal(app.byId('receiptSenderName').textContent,'غير متوفر');
  runInContext('logout(false)',app.context);
  assert.equal(app.byId('receiptSenderName').textContent,'');
  assert.ok(![...app.storage.values()].some(value=>value.includes(name)));
});
