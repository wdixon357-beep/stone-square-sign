import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.log('Native dues year checks require macOS.');
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(path.join(tmpdir(), 'sign-dues-year-'));
try {
  const source = path.join(scratch, 'main.swift');
  const binary = path.join(scratch, 'dues-year');
  writeFileSync(source, String.raw`
import Foundation

func ledger(year: String? = nil, revision: Int = 0, cents: Int = 8100) throws -> DuesLedger {
    var data: [String: Any] = [
        "duesYear": "2026-2027", "rateCents": 17500, "rows": [], "unmatched": [],
        "totals": ["assessedCents": 0, "collectedCents": 0, "outstandingCents": 0,
                   "paidCount": 0, "partialCount": 0, "unpaidCount": 0]
    ]
    if let year {
        data["zeffyPayments"] = [[
            "externalId": "fixture", "rosterId": 42, "name": "Fixture",
            "dateISO": "2026-10-01", "amountCents": cents, "campaign": "custom",
            "originalYear": "2026-2027", "assignedYear": year, "revision": revision
        ]]
    }
    return try JSONDecoder().decode(DuesLedger.self, from: JSONSerialization.data(withJSONObject: data))
}

let ordinary = try ledger()
precondition(ordinary.zeffyPayments == nil)
let current = try ledger(year: "2026-2027")
let payment = current.zeffyPayments!.first!
let previous = payment.suggestedYear(for: current.duesYear)
precondition(previous == "2025-2026")
precondition(payment.displayDate == "Thursday, October 1, 2026")
precondition(ZeffyDuesPayment.years.count == 100)
for year in ["1999-2000", "2100-2101", "2023-2025", "2026-2027", ""] {
    precondition(ZeffyYearChange(payment: payment, toYear: year, reason: "Fixture") == nil)
}
for reason in ["", "   abcd   ", String(repeating: "x", count: 501)] {
    precondition(ZeffyYearChange(payment: payment, toYear: previous, reason: reason) == nil)
}
for year in ["2000-2001", "2099-2100"] {
    precondition(ZeffyYearChange(payment: payment, toYear: year, reason: String(repeating: "x", count: 500)) != nil)
}
let change = ZeffyYearChange(payment: payment, toYear: previous, reason: "  abcde  ")!
let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(change)) as! NSDictionary
precondition(UUID(uuidString: change.clientSubmissionId) != nil)
precondition(encoded.isEqual(to: [
    "externalId": "fixture", "rosterId": 42, "dateISO": "2026-10-01", "amountCents": 8100,
    "revision": 0, "fromYear": "2026-2027", "toYear": previous, "reason": "abcde",
    "clientSubmissionId": change.clientSubmissionId
]))
let moved = try ledger(year: previous, revision: 1)
let stale = try ledger(year: previous)
let mismatch = try ledger(year: previous, revision: 1, cents: 8200)
precondition(!change.verified(in: ordinary) && !change.verified(in: current))
precondition(!change.verified(in: stale) && !change.verified(in: mismatch))
precondition(change.verified(in: moved))
let reassigned = moved.zeffyPayments!.first!
let restore = ZeffyYearChange(payment: reassigned, toYear: reassigned.suggestedYear(for: moved.duesYear), reason: "Restore credit")!
precondition(restore.fromYear == previous && restore.toYear == current.duesYear && restore.revision == 1)
precondition(restore.clientSubmissionId != change.clientSubmissionId)
print("Mac Zeffy year selection, request, readback and restoration checks passed.")
`);
  execFileSync('swiftc', ['macos/Sources/StoneSquareSign/Models.swift', source, '-o', binary], { cwd: root, stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
