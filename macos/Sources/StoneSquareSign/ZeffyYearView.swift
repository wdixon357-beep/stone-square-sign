import SwiftUI

struct ZeffyYearView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let completed: (String, Bool) -> Void

    @State private var search = ""
    @State private var selected: ZeffyDuesPayment?
    @State private var destination = ""
    @State private var reason = ""
    @State private var review: ZeffyYearChange?
    @State private var working = false
    @State private var errorMessage: String?

    init(payment: ZeffyDuesPayment?, ledgerYear: String, completed: @escaping (String, Bool) -> Void) {
        _selected = State(initialValue: payment)
        _destination = State(initialValue: payment?.suggestedYear(for: ledgerYear) ?? "")
        self.completed = completed
    }

    private var payments: [ZeffyDuesPayment] {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let all = (model.dues?.zeffyPayments ?? []).sorted {
            if $0.name != $1.name { return $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            if $0.dateISO != $1.dateISO { return $0.dateISO > $1.dateISO }
            return $0.externalId < $1.externalId
        }
        if query.isEmpty { return all }
        return all.filter { payment in
            [payment.name, payment.dateISO, payment.assignedYear, payment.externalId, lodgeMoney(payment.amountCents)]
                .contains { $0.localizedCaseInsensitiveContains(query) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(review == nil ? "Change Zeffy Payment Year" : "Confirm Masonic Year")
                    .font(.title2.weight(.semibold))
                Spacer()
                if working { ProgressView().controlSize(.small) }
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).disabled(working)
            }
            if model.user?.canManageDues != true {
                Text("You no longer have access to manage dues.")
                Spacer()
            } else if let selected {
                editor(selected).disabled(working)
            } else {
                paymentList.disabled(working)
            }
        }
        .padding(22)
        .frame(minWidth: 480, idealWidth: 560, minHeight: 410, idealHeight: 490)
        .interactiveDismissDisabled(working)
    }

    private var paymentList: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Choose a payment to change or restore its Masonic year. The original Zeffy receipt stays the same.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("Search by name, amount, date, year or payment ID", text: $search)
                .textFieldStyle(.roundedBorder)
            if let errorMessage { Text(errorMessage).foregroundStyle(.red) }
            if let error = model.duesError {
                Text(error).foregroundStyle(.red)
                Button("Refresh Ledger") {
                    Task {
                        working = true
                        await model.loadDues()
                        working = false
                    }
                }
                Spacer()
            } else if payments.isEmpty {
                Text(search.isEmpty ? "No matched Zeffy payments are available." : "No payments match this search.")
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(payments) { payment in
                            Button {
                                selected = payment
                                destination = payment.suggestedYear(for: model.dues?.duesYear ?? "")
                                reason = ""
                                errorMessage = nil
                            } label: {
                                HStack {
                                    summary(payment)
                                    Image(systemName: "chevron.right").foregroundStyle(.secondary).accessibilityHidden(true)
                                }
                                .padding(12)
                                .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 10))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Choose a new Masonic year for this payment.")
                        }
                    }
                }
            }
        }
    }

    private func summary(_ payment: ZeffyDuesPayment) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(payment.name).font(.headline)
                Spacer()
                Text(lodgeMoney(payment.amountCents)).font(.headline.monospacedDigit()).fixedSize()
            }
            Text("\(payment.displayDate) · \(payment.campaign.capitalized) dues")
                .font(.callout)
            Text("Credited to \(payment.assignedYear)")
                .font(.callout.weight(.semibold))
            Text("Payment ID \(payment.externalId)").font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func editor(_ payment: ZeffyDuesPayment) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    summary(payment)
                    Divider()
                    if let review {
                        Text("Move this payment from \(review.fromYear) to \(review.toYear)?")
                            .font(.headline)
                        Text("Only the dues credit will move. The payment date and amount will stay the same.")
                            .foregroundStyle(.secondary)
                        Text("Reason").font(.headline)
                        Text(review.reason)
                    } else {
                        Picker("New Masonic year", selection: $destination) {
                            if destination.isEmpty { Text("Select a year").tag("") }
                            ForEach(ZeffyDuesPayment.years, id: \.self) { year in
                                if year != payment.assignedYear {
                                    Text(year).tag(year)
                                }
                            }
                        }
                        if payment.originalYear != payment.assignedYear {
                            if destination == payment.originalYear {
                                Text("This selection restores the original Masonic year.")
                                    .font(.callout).foregroundStyle(.secondary)
                            } else {
                                Button("Restore original year (\(payment.originalYear))") {
                                    destination = payment.originalYear
                                }
                            }
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Reason for the change").font(.headline)
                            TextField("Required, 5 to 500 characters", text: $reason, axis: .vertical)
                                .lineLimit(3...5)
                                .accessibilityLabel("Reason for the change, 5 to 500 characters")
                            let count = reason.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
                            Text("\(count) of 500 characters, minimum 5")
                                .font(.caption).foregroundStyle(count > 500 ? Color.red : .secondary)
                        }
                    }
                    if let errorMessage { Text(errorMessage).foregroundStyle(.red) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 5)
            }
            HStack {
                if let review {
                    Button("Edit") { self.review = nil }
                    Spacer()
                    Button("Confirm Year Change") { Task { await save(review, payment: payment) } }
                        .buttonStyle(.borderedProminent)
                } else {
                    Button("Back to Payments") { selected = nil; errorMessage = nil }
                    Spacer()
                    let draft = ZeffyYearChange(payment: payment, toYear: destination, reason: reason)
                    Button("Review Change") { errorMessage = nil; review = draft }
                        .buttonStyle(.borderedProminent)
                        .disabled(draft == nil)
                }
            }
        }
    }

    @MainActor private func save(_ change: ZeffyYearChange, payment: ZeffyDuesPayment) async {
        guard !working, model.user?.canManageDues == true, review?.clientSubmissionId == change.clientSubmissionId else { return }
        working = true
        defer { working = false }
        guard model.duesError == nil, model.dues?.zeffyPayments?.contains(payment) == true else {
            await refreshSelection("This payment changed. Select it again to review its current year.")
            return
        }
        do {
            let _: MessageResponse = try await model.request(
                "/api/dues/zeffy-year", method: "POST", body: JSONEncoder().encode(change)
            )
            await model.loadDues()
            if model.duesError == nil, change.verified(in: model.dues) {
                completed("The ledger now credits \(lodgeMoney(change.amountCents)) to \(change.toYear) for \(payment.name).", false)
            } else {
                completed("The service accepted the year change. Refresh the ledger to verify the payment before making another change.", true)
            }
        } catch ClientError.rejected(let message) {
            review = nil
            errorMessage = message
        } catch ClientError.conflict(let message) {
            await refreshSelection("\(message) Review the latest payment before trying again.")
        } catch {
            await refreshSelection("\(error.localizedDescription) Check the credited year before trying again.")
        }
    }

    @MainActor private func refreshSelection(_ message: String) async {
        review = nil
        selected = nil
        search = ""
        errorMessage = message
        await model.loadDues()
    }
}
