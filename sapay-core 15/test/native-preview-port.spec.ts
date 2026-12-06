import { strict as assert } from 'node:assert';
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
