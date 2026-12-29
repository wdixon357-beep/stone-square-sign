import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import vm from 'node:vm';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import { buildDuesPdf, buildDuesXlsx, duesExportFileName } from '../dues-export.js';

const rows = Array.from({ length: 48 }, (_, index) => ({
  name: `Bro. Example Member ${index + 1}`,
  assessedCents: 17500,
  paidCents: index === 0 ? 5000 : 0,
  remainingCents: index === 0 ? 12500 : 17500,
  creditCents: 0,
  status: index === 0 ? 'partial' : 'unpaid',
  lastPaymentISO: index === 0 ? '2026-09-20' : null,
  payments: index === 0 ? [{ dateISO: '2026-09-20', amountCents: 5000, campaign: 'manual',
    transactionType: 'payment', paymentMethod: 'Check', sourceReference: 'TEST-1', enteredBy: 'Test Officer' }] : [],
}));
// A reversal can come first in the history. Credits affect balances but aren't payments.
const manual = (adjustmentId, paymentMethod, amountCents, transactionType = 'payment') =>
  ({ campaign: 'manual', adjustmentId, paymentMethod, amountCents, transactionType, dateISO: '2026-09-20' });
rows[1].payments = [{ ...manual(3, 'Check', -5000, 'reversal'), reversesAdjustmentId: 2 }, manual(2, 'Check', 5000)];
rows[1].lastPaymentISO = '2026-09-20';
rows[2].lastPaymentISO = '2026-09-20';
rows[2].payments = [manual(4, 'Cash', 300, 'credit'), manual(5, 'Check', -300, 'refund')];
rows[3].payments = [manual(6, 'cash', 600), manual(7, ' CASH ', 400), manual(8, 'Check', 1000),
  { campaign: 'annual', amountCents: 500 }, { campaign: 'custom', amountCents: 500 },
  manual(9, 'Money order', 500), manual(10, 'Bank transfer', 500), manual(11, 'Other', 1000)];
rows[3].name = 'Bro. Example Member With A Particularly Long Name For Layout';
Object.assign(rows[3], { paidCents: 5000, remainingCents: 12500, status: 'partial', lastPaymentISO: '2026-09-20' });
const allMethods = 'Cash, Check, Zeffy, Money Order, Bank Transfer, Other';
const ledger = {
  duesYear: '2026-2027', rateCents: 17500, rows,
  totals: { assessedCents: 840000, collectedCents: 10000, outstandingCents: 830000,
    paidCount: 0, partialCount: 2, unpaidCount: 46 },
  unmatched: [{ dateISO: '2026-09-21', amountCents: 2000, buyerName: 'Unknown Buyer', buyerEmail: 'test@example.invalid' }],
  staleCampaign: { count: 2, totalCents: 7500 },
};
const date = new Date('2026-09-23T14:42:00Z');
assert.equal(duesExportFileName(ledger, date, 'pdf'), 'Stone-Square-Dues-Ledger-2026-2027-2026-09-23_10-42-ET.pdf');
assert.throws(() => duesExportFileName(ledger, date, 'html'));

const original = structuredClone(ledger);
const pdfBytes = await buildDuesPdf(ledger, date);
assert.equal(pdfBytes.subarray(0, 4).toString(), '%PDF');
const pdf = await PDFDocument.load(pdfBytes);
assert.ok(pdf.getPages().length >= 2, 'all 48 Brothers need multiple legible pages');
assert.ok(pdf.getPages().every(page => page.getSize().width === 792 && page.getSize().height === 612));

const printed = await getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true }).promise;
const labels = [];
for (let i = 1; i <= printed.numPages; i++) {
  const { items } = await (await printed.getPage(i)).getTextContent();
  const heading = items.find(item => item.str === 'Payment Method');
  const dateHeading = items.find(item => item.str === 'Last Activity');
  assert.ok(heading && dateHeading, 'every page has the method and date headers');
  for (const item of items.filter(item => item.str?.trim() && item.transform[5] < heading.transform[5]
    && item.transform[5] > 40 && Math.abs(item.transform[4] - heading.transform[4]) < 1)) {
    assert.ok(item.transform[4] + item.width < dateHeading.transform[4], 'method stays inside its column');
    labels.push(item.str);
  }
}
await printed.destroy();
assert.equal(labels.join(' '), ['Check', 'No Payments', 'No Payments', allMethods, ...Array(44).fill('No Payments')].join(' '));

const xlsxBytes = await buildDuesXlsx(ledger, date);
assert.equal(xlsxBytes.subarray(0, 2).toString(), 'PK');
const book = await JSZip.loadAsync(xlsxBytes);
const workbook = await book.file('xl/workbook.xml').async('string');
assert.match(workbook, /sheet name="Ledger"/);
assert.match(workbook, /sheet name="Payments"/);
assert.match(workbook, /sheet name="Unmatched"/);
assert.match(workbook, /Ledger!\$1:\$9/);
assert.match(workbook, /Payments!\$1:\$5/);
const sheet1 = await book.file('xl/worksheets/sheet1.xml').async('string');
const sheet2 = await book.file('xl/worksheets/sheet2.xml').async('string');
const sheet3 = await book.file('xl/worksheets/sheet3.xml').async('string');
assert.match(sheet1, /Snapshot generated September 23, 2026 at 10:42 AM EDT/);
assert.match(sheet1, /Bro\. Example Member 48/);
assert.match(sheet1, /<autoFilter ref="A9:H57"\/>/);
assert.match(sheet1, /<v>8300\.00<\/v>/);
assert.match(sheet1, /<dimension ref="A1:H58"/);
assert.match(sheet1, /<mergeCell ref="A7:H7"/);
const textAt = ref => sheet1.match(new RegExp(`<c r="${ref}"[^>]*><is><t[^>]*>([^<]+)</t>`))?.[1];
assert.equal(textAt('G9'), 'Payment Method');
assert.equal(textAt('H9'), 'Last Activity');
assert.equal(textAt('G10'), 'Check');
assert.equal(textAt('H10'), '2026-09-20');
assert.equal(textAt('G11'), 'No Payments');
assert.equal(textAt('H11'), '2026-09-20', 'reversal date shows as activity');
assert.equal(textAt('G12'), 'No Payments');
assert.equal(textAt('G13'), allMethods);
assert.equal(textAt('G57'), 'No Payments');
assert.equal(textAt('G58'), undefined);
assert.match(sheet1, /<row r="13" ht="54" customHeight="1">/);
assert.match(await book.file('xl/styles.xml').async('string'), /wrapText="1"/);
const web = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const methodScript = web.slice(web.indexOf('const duesMethodNames ='), web.indexOf('const renderDuesRows ='));
const onScreen = vm.runInNewContext(methodScript + '\nduesPaymentMethods');
for (const [i, row] of ledger.rows.entries()) {
  assert.equal(textAt(`G${i + 10}`), onScreen(row.payments).join(', '), 'export agrees with Member Balances');
}
assert.match(sheet2, /TEST-1/);
assert.match(sheet2, /Lodge reversal/);
assert.deepEqual(ledger, original);
assert.match(sheet3, /Unknown Buyer/);
assert.match(sheet3, /test@example\.invalid/);
assert.doesNotMatch(sheet1, /#REF!|#VALUE!/);
if (process.env.DUES_EXPORT_SAMPLE_DIR) {
  await fs.mkdir(process.env.DUES_EXPORT_SAMPLE_DIR, { recursive: true });
  await fs.writeFile(path.join(process.env.DUES_EXPORT_SAMPLE_DIR, 'dues-sample.pdf'), pdfBytes);
  await fs.writeFile(path.join(process.env.DUES_EXPORT_SAMPLE_DIR, 'dues-sample.xlsx'), xlsxBytes);
}
console.log('Timestamped dues PDF and Excel export checks passed.');
