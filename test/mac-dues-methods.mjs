import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.log('Native dues method checks require macOS.');
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(path.join(tmpdir(), 'sign-dues-methods-'));
try {
  const source = path.join(scratch, 'main.swift');
  const binary = path.join(scratch, 'dues-methods');
  writeFileSync(source, String.raw`
import Foundation

func payment(_ method: String? = nil, _ campaign: String = "manual", type: String? = "payment",
             cents: Int = 100, id: Int? = nil, reverses: Int? = nil) -> DuesPayment {
    DuesPayment(dateISO: "2026-10-01", amountCents: cents, campaign: campaign, matchedVia: "fixture",
                adjustmentId: id, transactionType: type, paymentMethod: method, sourceReference: nil,
                note: nil, enteredBy: nil, reversesAdjustmentId: reverses)
}

func row(_ entries: [DuesPayment]) -> DuesRow {
    DuesRow(rosterId: 1, name: "Fixture", title: nil, assessedCents: 17500, paidCents: 0,
            remainingCents: 17500, creditCents: 0, status: "unpaid", payments: entries, lastPaymentISO: nil)
}

let mixed = row([payment(nil, "custom", type: nil), payment(" Check "), payment("cash", type: nil),
                 payment("Cash"), payment(nil, "annual", type: nil)])
precondition(mixed.paymentMethodLabel == "Cash, Check, Zeffy")
precondition(row([payment(nil, "annual", type: nil)]).paymentMethodLabel == "Zeffy")
precondition(row([payment(nil, "custom", type: nil)]).paymentMethodLabel == "Zeffy")
let manual = row([payment("unknown"), payment("Bank transfer"), payment("Money order"), payment(nil)])
precondition(manual.paymentMethodLabel == "Money Order, Bank Transfer, Other")
let reversed = payment("Cash", id: 14)
let reversal = payment("Cash", type: "reversal", cents: -100, id: 17, reverses: 14)
precondition(row([reversal, payment("Check"), reversed]).paymentMethodLabel == "Check")
precondition(row([reversed, reversal, payment("Cash", id: 15)]).paymentMethodLabel == "Cash")
let excluded = row([reversed, reversal, payment("Cash", type: "credit"), payment("Check", type: "refund"),
                    payment("Cash", type: "chargeback"), payment("Check", type: "correction"),
                    payment("Cash", type: "reversal"), payment("Check", reverses: 16),
                    payment(nil, "annual", cents: 0), payment(nil, "custom", cents: -1),
                    payment("Cash", cents: -100), payment("Cash", "unknown")])
precondition(excluded.paymentMethodLabel == "No Payments")
let empty = row([])
let rows = [mixed, empty, excluded, manual]
precondition(rows.filter(DuesMethodFilter.all.matches) == rows)
precondition(rows.filter(DuesMethodFilter.noPayments.matches) == [empty, excluded])
for method in [DuesMethodFilter.cash, .check, .zeffy] {
    precondition(rows.filter(method.matches) == [mixed])
}
for method in [DuesMethodFilter.moneyOrder, .bankTransfer, .other] {
    precondition(rows.filter(method.matches) == [manual])
}
precondition([mixed].filter(DuesMethodFilter.other.matches).isEmpty)
print("Native dues payment method labels and filters passed.")
`);
  execFileSync('swiftc', ['macos/Sources/StoneSquareSign/Models.swift', source, '-o', binary], { cwd: root, stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
