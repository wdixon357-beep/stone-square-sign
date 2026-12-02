import { dollars, money, validDate } from './treasury.js';

const productHeading = /^(?:[\d*Xx]+\s*[-–]\s*)?(NO-INTEREST SHARE DRAFT|SHARE DRAFT|PRIME SHARE)$/i;
const ledgerColumns = /^Post\s+Eff\s+Transaction Description\s+Amount\s+Balance$/i;
const statementLabel = /^Statement Period\s*[:.]?\s*/i;
const dateRange = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})\s*(?:[-–—]|to|through)\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})$/i;
const dualDates = /^\d{1,2}\/\d{1,2}\s+\d{1,2}\/\d{1,2}(?:\s|$)/;
const postedRow = /^(\d{1,2})\/(\d{1,2})\s+(\d{1,2})\/(\d{1,2})\s+(.+)$/;
const amountPattern = '(?:\\(\\$?\\d[\\d,]*\\.\\d{2}\\)|[-+]?\\$?\\d[\\d,]*\\.\\d{2})';
const ledgerAmounts = new RegExp(`\\s+(${amountPattern})\\s+(${amountPattern})$`);
const moneyTokenAtEnd = new RegExp(`(?:^|\\s)${amountPattern}$`);
const endOfActivity = /^(?:Ending Balance|Total(?:s)?\b|(?:Checking|Savings) Account Detail\b|Pending(?: Activity| Transactions?)\b)/i;
const continuationBoundary = /^(?:--\s*\d+\s+of\s+\d+\s*--|Page\s+\d+\b|Statement of Account\b|Balance Forward\b)/i;
const asDate = (year, month, day) => validDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);

function readStatementPeriod(lines, index) {
  let dateText = lines[index].replace(statementLabel, '');
  if (!dateText) {
    // One blank line can be introduced when the PDF separates text boxes.
    dateText = lines[index + 1] || lines[index + 2] || '';
  }
  const match = dateRange.exec(dateText);
  if (!match) return null;
  const start = asDate(match[3], match[1], match[2]);
  const end = asDate(match[6], match[4], match[5]);
  if (!start || !end || start > end || Number(end.slice(0, 4)) - Number(start.slice(0, 4)) > 1) return null;
  return {start, end};
}

function movement(description) {
  if (/\b(?:transfer|xfer)\b/i.test(description)) {
    const type = description.match(/\b(?:transfer|xfer)\s+(from|to)\b/i)?.[1]?.toLowerCase();
    return type === 'from' ? 'transfer_in' : type === 'to' ? 'transfer_out' : '';
  }
  if (/^(?:Deposit|Dividend)\b/i.test(description)) return 'receipt';
  if (/^(?:Withdrawal|Draft|Check)\b/i.test(description)) return 'payment';
  return '';
}

function readAccountRows(lines, start, end, account, statement, window) {
  const section = lines.slice(start, end);
  if (!section.some(line => ledgerColumns.test(line))) return [];
  const opening = section.findIndex(line => /^Balance Forward\b/i.test(line));
  if (opening === -1) return [];
  const years = new Set([statement.start.slice(0, 4), statement.end.slice(0, 4)]);
  const posted = [];
  for (let first = start + opening + 1; first < end && !endOfActivity.test(lines[first]); first++) {
    const row = postedRow.exec(lines[first]);
    if (!row || !asDate(2000, row[3], row[4])) continue;
    const dates = [...years].map(year => asDate(year, row[1], row[2]))
      .filter(date => date && date >= statement.start && date <= statement.end);
    if (dates.length !== 1 || dates[0] < window.periodStart || dates[0] > window.periodEnd) continue;
    let text = row[5];
    let pair = ledgerAmounts.exec(text);
    let last = first;
    while (!pair && last < Math.min(first + 6, end - 1)) {
      const continuation = lines[last + 1];
      if (dualDates.test(continuation) || ledgerColumns.test(continuation) || endOfActivity.test(continuation)
        || continuationBoundary.test(continuation)) break;
      last++;
      text = `${text} ${continuation}`.trim();
      pair = ledgerAmounts.exec(text);
    }
    if (!pair) continue;
    const description = text.slice(0, pair.index).trim().replace(/\s+/g, ' ');
    const kind = movement(description);
    const amount = money(pair[1].replace(/^\+/, ''));
    const balance = money(pair[2].replace(/^\+/, ''));
    if (!kind || !description || amount === null || balance === null || moneyTokenAtEnd.test(description)) continue;
    if (amount < 0 && (kind === 'receipt' || kind === 'transfer_in')) continue;
    const reference = /^(?:Draft|Check)\s*#?\s*(\d+)\b/i.exec(description)?.[1] || '';
    // Keep repeated rows: two identical posted transactions may both be real.
    posted.push({transaction:{date:dates[0],postedDateConfirmed:true,account,kind,description,
      amount:dollars(Math.abs(amount)),reference},firstLine:first + 1,lastLine:last + 1});
    first = last;
  }
  return posted;
}

// Recognize the credit union's dual-date, signed-amount and running-balance
// table before treating its first date column as bank posting evidence.
export function extractDexstaPostedTransactions(source, {periodStart, periodEnd} = {}) {
  if (!validDate(periodStart) || !validDate(periodEnd) || periodStart > periodEnd) return [];
  const lines = String(source || '').split(/\r?\n/).map(line => line.trim().replace(/−/g, '-'));
  if (!/\b(?:DEXSTA|dex-\d+)\b/i.test(source)
    && !(lines.some(line => /^Statement of Account$/i.test(line))
      && lines.some(line => /^Deposit Accounts\s+Balance Forward\s+Deposits\s+Withdrawals\s+Ending Balance$/i.test(line)))) return [];
  const rows = [];
  let statement = null;
  let section = null;
  for (let index = 0; index <= lines.length; index++) {
    const line = lines[index] || '';
    const product = productHeading.exec(line);
    const newStatement = statementLabel.test(line);
    if (!product && !newStatement && index !== lines.length) continue;
    if (section && statement) rows.push(...readAccountRows(lines, section.start, index, section.account, statement, {periodStart, periodEnd}));
    if (newStatement) statement = readStatementPeriod(lines, index);
    section = product ? {start:index + 1,account:/^prime share$/i.test(product[1]) ? 'savings' : 'checking'} : null;
  }
  return rows;
}
