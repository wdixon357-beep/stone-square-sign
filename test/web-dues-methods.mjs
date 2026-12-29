import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const region = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
};
const filter = html.match(/<select id="duesMethodFilter"[^>]*>([\s\S]*?)<\/select>/)[1];
const options = [...filter.matchAll(/<option[^>]*>([^<]+)<\/option>/g)].map(m => m[1]);
assert.deepEqual(options, ['All Methods', 'Cash', 'Check', 'Zeffy', 'Money Order', 'Bank Transfer', 'Other', 'No Payments']);
assert.match(html, /<th [^>]*>Payment Method<\/th>/);
const handlers = {};
const elements = Object.fromEntries(['duesMethodFilter', 'duesMethodCount', 'duesMethodReset', 'duesDetailClose', 'duesDetailPanel', 'duesLedgerFrame', 'duesDetailMessage'].map(id => [id, {
  value: '', addEventListener(event, fn) { handlers[id + event] = fn; },
  focus() {}, classList: { add() {}, toggle() {} },
}]));
const visible = [];
elements.duesRows = {
  replaceChildren() { visible.length = 0; }, append(item) { visible.push(item.innerHTML); },
  get childElementCount() { return visible.length; },
};
const manual = (paymentMethod, adjustmentId, transactionType = 'payment', amountCents = 100) =>
  ({ campaign: 'manual', paymentMethod, adjustmentId, transactionType, amountCents });
const reversal = { ...manual('Check', 3, 'reversal', -100), reversesAdjustmentId: 2 };
const member = (name, payments) => ({ name, payments, status: 'partial', assessedCents: 17500, paidCents: 100, remainingCents: 17400 });
const rows = [
  member('Corrected', [reversal, manual('Check', 2), manual('Cash', 1)]),
  member('Mixed', [{ campaign: 'custom', amountCents: 200 }, manual(' CHECK ', 4), { campaign: 'annual', amountCents: 100 }, manual('cash', 5), manual('Cash', 6)]),
  member('Adjustments', ['correction','refund','credit','chargeback','reversal'].map((type,i) => manual('Check', 10+i, type))),
  member('Empty', []),
  member('Legacy', [manual('Bank transfer', 20, null), manual('Money order', 21), manual('Check', 22, 'payment', 0)]),
];
const state = { duesLedger: { rows }, duesDetailRosterId: 1 };
const saved = structuredClone(rows);
const context = vm.createContext({
  state, $: id => elements[id], can: permission => permission === 'dues.ledger',
  money: String, duesDate: String, escapeMarkup: String,
  document: { createElement: () => ({ setAttribute() {}, querySelector: () => ({ addEventListener() {} }) }) },
});
vm.runInContext(region('const duesMethodNames =', 'const renderDues = async') +
  region('const closeDuesDetail =', "$('duesRefresh').addEventListener") +
  'globalThis.methods = duesPaymentMethods;', context);
const methods = payments => Array.from(context.methods(payments));
assert.deepEqual(methods([manual('Unknown', 24), manual(null, 25)]), ['Other']);
assert.deepEqual(methods([manual('Check', 2), reversal]), ['No Payments']);
assert.deepEqual(methods([manual('Check', 2), reversal, manual('Check', 26)]), ['Check']);
assert.deepEqual(methods(rows[1].payments), ['Cash','Check','Zeffy']);
assert.deepEqual(methods(rows[4].payments), ['Money Order','Bank Transfer']);
for (const [value, names] of Object.entries({
  Cash: ['Corrected','Mixed'], Check: ['Mixed'], Zeffy: ['Mixed'], 'Money Order': ['Legacy'],
  'Bank Transfer': ['Legacy'], Other: [], 'No Payments': ['Adjustments','Empty'],
})) {
  elements.duesMethodFilter.value = value;
  handlers.duesMethodFilterchange();
  assert.deepEqual(visible.map(item => item.match(/<strong>([^<]+)/)[1]), names);
  assert.equal(state.duesDetailRosterId, null);
  assert.equal(elements.duesMethodReset.disabled, false);
  if (!names.length) assert.match(elements.duesMethodCount.textContent, /No Brothers/);
}
handlers.duesMethodResetclick();
assert.equal(visible.length, rows.length);
assert.equal(elements.duesMethodReset.disabled, true);
assert.deepEqual(rows, saved);
elements.duesMethodFilter.value = 'Check';
rows[1].rosterId = 77;
state.duesDetailRosterId = 77;
vm.runInContext('renderDuesRows()', context);
assert.equal(state.duesDetailRosterId, 77);
rows[1].payments.push({ ...reversal, reversesAdjustmentId: 4 });
vm.runInContext('renderDuesRows()', context);
assert.equal(visible.length, 0);
assert.equal(state.duesDetailRosterId, null);
console.log('PASS: Dues Ledger filters, split payments, reversals, no results, reset and original activity.');
