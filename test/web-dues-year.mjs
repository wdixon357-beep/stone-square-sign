import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const file = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
const app = await file('app.js');
const html = await file('index.html');
const payment = { externalId: 'sample-23456789', rosterId: 1, name: 'Bro. Alex Example',
  dateISO: '2026-09-03', amountCents: 17500, campaign: 'annual',
  originalYear: '2026-2027', assignedYear: '2026-2027', revision: 0 };
const ledger = p => {
  const active = p.assignedYear === p.originalYear;
  return {
    duesYear: p.originalYear, rateCents: 17500, zeffyPayments: [{ ...p }], unmatched: [],
    rows: [{ rosterId: 1, name: p.name, status: active ? 'paid' : 'unpaid', assessedCents: 17500,
      paidCents: active ? 17500 : 0, remainingCents: active ? 0 : 17500, payments: active ? [{ ...p }] : [] }],
    totals: { collectedCents: active ? 17500 : 0, outstandingCents: active ? 0 : 17500,
      paidCount: Number(active), unpaidCount: Number(!active) },
  };
};
const elements = {};
const $ = id => elements[id] ||= {
  value: '', options: [], classList: { toggle() {} }, addEventListener(type, handler) { this[type] = handler; },
  add(option) { this.options.push(option); }, replaceChildren(...options) { this.options = options; },
  setCustomValidity(message) { this.error = message; }, reportValidity() { return !$('duesYearReason').error; },
  focus() {}, scrollIntoView() {},
};
const state = { activeSection: 'dues', duesLedger: ledger(payment) };
let allowed = true;
const writes = [];
const context = {
  $, state, can: () => true, canManageDues: () => allowed, money: n => '$' + (n / 100).toFixed(2),
  Option: class { constructor(text, value) { Object.assign(this, {text, value}); } },
  setMessage: (el, text, error) => Object.assign(el, {text, error}), hide() {}, show() {}, crypto,
  apiFetch: async (path, init) => {
    assert.equal(path, '/api/dues/zeffy-year');
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    writes.push(body);
    return { message: 'Recorded' };
  },
  renderDues: async () => {
    state.duesLedger = ledger({ ...payment, assignedYear: writes.at(-1).toYear, revision: writes.length });
    state.duesLoaded = true;
  },
};
vm.runInNewContext(app.slice(app.indexOf('const canAssignDuesYear ='), app.indexOf('let duesExportBusy =')), context);
for (const id of Object.keys(elements)) assert.ok(html.includes('id="' + id + '"'), id);
const select = () => {
  $('duesYearOpen').click();
  $('duesYearPayment').value = payment.externalId;
  $('duesYearPayment').change();
};
const submit = () => $('duesYearForm').submit({ preventDefault() {}, currentTarget: $('duesYearForm') });
select();
assert.equal($('duesYearTarget').value, '2025-2026');
assert.equal($('duesYearTarget').options.length, 101);
assert.equal($('duesYearTarget').options.at(-1).value, '2000-2001');
assert.equal($('duesYearTarget').options[1].value, '2099-2100');
assert.equal($('duesYearTarget').options.find(o => o.value === payment.originalYear).disabled, true);
assert.match($('duesYearConfirmation').textContent, /Alex Example.*175\.00.*Thu, Sep 3, 2026.*2026-2027.*2025-2026/);
$('duesYearReason').value = '    a ';
await submit();
assert.equal(writes.length, 0);
$('duesYearReason').value = '  Correct prior year  ';
$('duesYearReason').input();
allowed = false;
await submit();
assert.equal(writes.length, 0);
allowed = true;
await Promise.all([submit(), submit()]);
assert.equal(writes.length, 1);
const { clientSubmissionId, ...body } = writes[0];
assert.match(clientSubmissionId, /^[\da-f-]{36}$/);
assert.deepEqual(body, { externalId: payment.externalId, rosterId: 1, dateISO: payment.dateISO,
  amountCents: 17500, revision: 0, fromYear: payment.originalYear, toYear: '2025-2026', reason: 'Correct prior year' });
assert.equal($('duesYearMessage').text, 'Recorded');
select();
assert.equal($('duesYearTarget').value, payment.originalYear);
state.duesLedger.zeffyPayments[0].revision++;
$('duesYearReason').value = 'Restore credit';
await submit();
assert.match($('duesYearMessage').text, /changed while/);
assert.equal(writes.length, 1);
console.log('PASS: manager gate, year range, review, reason, single submission, restored default and stale selection.');

// Optional end-to-end check. Set WEB_DUES_BROWSER to an installed Playwright browser or chrome channel.
if (process.env.WEB_DUES_BROWSER) {
  const playwright = createRequire(import.meta.url)('playwright');
  const channel = process.env.WEB_DUES_BROWSER;
  const browser = channel === 'chrome' ? await playwright.chromium.launch({ channel }) : await playwright[channel].launch({ headless: true, executablePath: process.env.WEB_DUES_EXECUTABLE });
  await mkdir('output/year-web', { recursive: true });
  try {
    for (const [width, height] of [[1440, 960], [820, 1180], [390, 844], [320, 568]]) {
      const page = await browser.newPage({ viewport: {width, height}, reducedMotion: 'reduce' });
      page.setDefaultTimeout(5000);
      const errors = [], posts = [];
      page.on('pageerror', error => errors.push(error.message));
      let current = { ...payment }, manager = true, stale = false;
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://ledger.invalid') return route.abort();
        const path = url.pathname;
        if (!path.startsWith('/api/')) {
          if (path === "/pdfjs/build/pdf.mjs") return route.fulfill({ contentType: "text/javascript", body: await file("../node_modules/pdfjs-dist/build/pdf.mjs") });
          const type = path.endsWith('.js') ? 'text/javascript' : 'text/css';
          if (path === '/') return route.fulfill({contentType: 'text/html', body: html.replaceAll('__APP_VERSION__', 'preview')});
          if (!/^\/[\w-]+\.(css|js)$/.test(path)) return route.abort();
          return route.fulfill({contentType: type, body: await file(path.slice(1))});
        }
        const json = (value, status = 200) => route.fulfill({ status, json: value });
        if (path === '/api/setup') return json({ emailDeliveryReady: true });
        if (path === '/api/auth/me') return json({ user: { id: 3, name: 'Test Officer', role: manager ? 'treasurer' : 'warden',
          permissions: ['dues.ledger', 'dues.manage'], hasSignature: true }, session: { lifetimeDays: 90 } });
        if (path === '/api/version') return json({version:'preview'});
        if (path === '/api/dues') return json(ledger(current));
        if (path === '/api/dues/zeffy-year') {
          const post = route.request().postDataJSON();
          posts.push(post);
          if (stale) return json({error: 'Another officer changed this payment.'}, 409);
          current = { ...current, revision: current.revision + 1, assignedYear: post.toYear };
          return json({message: 'Credit verified for ' + current.assignedYear});
        }
        return json({documents: [], profiles: [], alerts: [], events: [], users: []});
      });
      const shot = name => page.screenshot({path: 'output/year-web/' + channel + '-' + width + '-' + name + '.png'});
      await page.goto('https://ledger.invalid/?section=dues');
      await page.waitForSelector('#duesYearOpen:enabled');
      await shot('ledger');
      const prepare = async () => {
        await page.fill('#duesYearReason', 'Correct the year shown on the receipt.');
        await page.check('#duesYearConfirmed');
      };
      await page.click('#duesYearOpen');
      await page.selectOption('#duesYearPayment', payment.externalId);
      await page.click('#duesYearSubmit');
      assert.equal(posts.length, 0);
      await prepare();
      await page.selectOption('#duesYearTarget', '2024-2025');
      assert.equal(await page.isChecked('#duesYearConfirmed'), false);
      await page.keyboard.press('Escape');
      assert.equal(posts.length, 0);
      await page.click('.dues-activity-button');
      await page.click('#duesDetailPanel .dues-correct-button');
      assert.equal(await page.inputValue('#duesYearTarget'), '2025-2026');
      await prepare();
      await shot('review');
      assert.ok(await page.evaluate(() => ['body', '#duesYearModal', '#duesYearModal .modal-body', '#duesYearForm'].every(
        selector => { const el = document.querySelector(selector); return el.scrollWidth <= el.clientWidth + 1; })));
      await page.click('#duesYearSubmit');
      await page.waitForSelector('#duesYearCancel:text("Done")');
      assert.equal(await page.textContent('#duesCollected'), '$0.00');
      await page.click('#duesYearCancel');
      await page.click('#duesYearOpen');
      await page.selectOption('#duesYearPayment', payment.externalId);
      assert.equal(await page.inputValue('#duesYearTarget'), payment.originalYear);
      await prepare();
      await shot('restore');
      stale = true;
      await page.click('#duesYearSubmit');
      await page.waitForSelector('#duesYearReload:visible');
      await shot('conflict');
      stale = false;
      await page.click('#duesYearReload');
      await page.waitForSelector('#duesYearPayment:enabled');
      await page.selectOption('#duesYearPayment', payment.externalId);
      await prepare();
      await page.click('#duesYearSubmit');
      await page.waitForSelector('#duesYearCancel:text("Done")');
      assert.equal(await page.textContent('#duesCollected'), '$175.00');
      assert.equal(posts.length, 3);
      manager = false;
      await page.evaluate(() => refreshSessionPermissions());
      assert.equal(await page.isVisible('#duesYearOpen'), false);
      assert.equal(await page.isVisible('#duesYearModal'), false);
      assert.equal(await page.isVisible('#duesDetailPanel .dues-correct-button'), false);
      assert.deepEqual(errors, []);
      console.log('PASS: ' + channel + ' ' + width + 'px move, cancel, conflict, restore and revoked access.');
      await page.close();
    }
  } finally { await browser.close(); }
}
