import assert from 'node:assert/strict';
import { extractDexstaPostedTransactions } from '../treasury-dexsta.js';

const statement = `Statement Period
11/01/2026 - 11/30/2026
STATEMENT OF ACCOUNT
Deposit Accounts Balance Forward Deposits Withdrawals Ending Balance
1234 - PRIME SHARE 10.00 1.00 0.00 11.00
1235 - NO-INTEREST SHARE DRAFT 190.00 25.12 -20.35 194.77
1235 - NO-INTEREST SHARE DRAFT
Balance Forward 190.00
11/19 11/19 Deposit ACH outside this report 5.00 195.00
11/20 11/19 Deposit ACH Community partner
Number: 3217
20.12 215.12
11/30 11/29 Withdrawal Bill Payment 0000009876
SYNTHETIC PROVIDER ACCOUNT
-10.15 204.97
11/30 11/30 Draft 100 Tracer 123 -5.10 199.87
11/30 11/30 Draft 100 Tracer 123 -5.10 194.77
Ending Balance 194.77
Post Eff Transaction Description Amount Balance
CHECKING ACCOUNT DETAIL: CHECKS PAID
11/30 11/30 Withdrawal cleared detail duplicate -5.10 194.77
1234 - PRIME SHARE
Post Eff Transaction Description Amount Balance
Balance Forward 10.00
11/30 11/30 Deposit Dividend Dividend Posting Annual Percentage Yield Earned 0.050% from
11/01/26 through 11/30/26
1.00 11.00
Ending Balance 11.00`;
const window = {periodStart:'2026-11-20', periodEnd:'2026-12-01'};
const rows = extractDexstaPostedTransactions(statement, window);
assert.deepEqual(rows.map(({transaction:t}) => [t.date,t.account,t.kind,t.amount,t.reference,t.postedDateConfirmed]), [
  ['2026-11-20', 'checking', 'receipt', '20.12', '', true],
  ['2026-11-30', 'checking', 'payment', '10.15', '', true],
  ['2026-11-30', 'checking', 'payment', '5.10', '100', true],
  ['2026-11-30', 'checking', 'payment', '5.10', '100', true],
  ['2026-11-30', 'savings', 'receipt', '1.00', '', true],
]);
assert.deepEqual(rows.map(({firstLine,lastLine})=>[firstLine,lastLine]), [[10,12],[13,15],[16,16],[17,17],[25,27]]);
assert.equal(rows[0].transaction.description,'Deposit ACH Community partner Number: 3217');
assert.equal(rows[4].transaction.description,'Deposit Dividend Dividend Posting Annual Percentage Yield Earned 0.050% from 11/01/26 through 11/30/26');
assert.deepEqual(extractDexstaPostedTransactions(statement, {periodStart:'2026-12-01',periodEnd:'2026-12-01'}), []);
assert.deepEqual(extractDexstaPostedTransactions(statement.replace('11/01/2026 - 11/30/2026','11/01 - 11/30'), window), []);
assert.deepEqual(extractDexstaPostedTransactions(statement.replaceAll('Post Eff Transaction Description Amount Balance','Transaction Description Amount Balance'), window), []);
assert.deepEqual(extractDexstaPostedTransactions(statement.replaceAll('Balance Forward 190.00','Ending Balance 190.00').replaceAll('Balance Forward 10.00','Ending Balance 10.00'), window), []);
assert.deepEqual(extractDexstaPostedTransactions('Checking account\n' + statement.split('\n').slice(6).join('\n'), window), []);

const ambiguous = `DEXSTA
Statement Period: 12/20/2026 through 01/03/2027
1235 - SHARE DRAFT
Post Eff Transaction Description Amount Balance
Balance Forward 200.00
01/01 12/30 Withdrawal Debit Card 12/30/2026 Synthetic transaction -5.10 194.90
01/01 01/01 Withdrawal No amount available
01/01 01/01
0.10 204.40
01/02 01/02 Deposit ACH Valid next transaction 10.00 204.90
01/02 01/02 Transfer into unclear account -8.20 196.70
01/02 01/02 Deposit inconsistent signed amount -1.10 195.60
01/02 01/02 Adjustment without direction 1.00 196.60
01/02 01/02 Deposit extra amount columns 1.00 2.00 199.60
01/03 01/03 Withdrawal Transfer to Savings (0.60) 199.00
Ending Balance 199.00`;
const selected = extractDexstaPostedTransactions(ambiguous,{periodStart:'2027-01-01',periodEnd:'2027-01-03'});
assert.deepEqual(selected.map(({transaction:t})=>[t.date,t.kind,t.amount]), [
  ['2027-01-01','payment','5.10'],
  ['2027-01-02','receipt','10.00'],
  ['2027-01-03','transfer_out','0.60'],
]);
console.log('DEXSTA posted dates, wrapped rows, amounts, source lines, repeated rows, and conservative exclusions passed.');
