import AppKit
import SwiftUI
import PDFKit
import UniformTypeIdentifiers

struct TreasuryAccount: Codable, Equatable, Identifiable {
    var id = UUID().uuidString; var name = "Account"; var activityComplete = false
    var openingBalance: String?; var statementBalance: String?; var bookBalance: String?
    var receipts: String?; var disbursements: String?; var transfersIn: String?; var transfersOut: String?
    var depositsInTransit: String?; var outstandingChecks: String?; var bankHold: String?
}
struct TreasuryTransaction: Codable, Equatable { var date = ""; var postedDateConfirmed: Bool?; var account = ""; var kind = "review"; var description = ""; var amount: String?; var reference = ""; var category = "" }
struct TreasuryFund: Codable, Equatable { var name = ""; var account = ""; var amount: String?; var restriction = "" }
struct TreasuryObligation: Codable, Equatable { var name = ""; var dueDate = ""; var amount: String?; var note = "" }
struct TreasuryDraft: Codable, Equatable {
    var version: Int; var previousMeetingDate: String?; var periodStart: String; var periodEnd: String; var presentedOn: String; var bankName: String
    var accounts: [TreasuryAccount]; var transactions: [TreasuryTransaction]; var funds: [TreasuryFund]; var obligations: [TreasuryObligation]
    var fundsReviewed: Bool; var obligationsReviewed: Bool; var sourceReviewed: Bool
    var remarks: String; var unmappedLines: [String]; var sourceNames: [String]; var extractionNotes: [String]
    var fieldReviews: [String:String]? = nil
}
extension TreasuryDraft {
    mutating func invalidateTransactionReview(accounts ids: Set<String>) {
        for index in accounts.indices where ids.contains(accounts[index].id) { accounts[index].activityComplete = false }
        sourceReviewed = false
    }

    mutating func removeReviewRow(collection: String, index removed: Int) {
        let prefix = "\(collection)."
        fieldReviews = fieldReviews?.reduce(into: [:]) { result, entry in
            let (key, value) = entry
            let tail = key.dropFirst(prefix.count).split(separator: ".", maxSplits: 1)
            guard key.hasPrefix(prefix), tail.count == 2, let index = Int(tail[0]) else { result[key] = value; return }
            guard index != removed else { return }
            result[index > removed ? "\(prefix)\(index - 1).\(tail[1])" : key] = value
        }
        let evidencePrefix = "Source evidence: \(collection)["
        extractionNotes = extractionNotes.compactMap { note in
            let kept = note.components(separatedBy: "\n").compactMap { line -> String? in
                guard let start = line.range(of: evidencePrefix), let end = line[start.upperBound...].firstIndex(of: "]"),
                      let index = Int(line[start.upperBound..<end]) else { return line }
                guard index != removed else { return nil }
                if index < removed { return line }
                return line.replacingCharacters(in: start.upperBound..<end, with: String(index - 1))
            }
            return kept.isEmpty ? nil : kept.joined(separator: "\n")
        }
    }

    func postedTransactionsCSV() -> Data? {
        guard LodgeCalendarDates.valid(periodStart), LodgeCalendarDates.valid(periodEnd) else { return nil }
        let rows = transactions.enumerated().filter { _, row in row.postedDateConfirmed == true && row.date >= periodStart && row.date <= periodEnd && LodgeCalendarDates.valid(row.date) }
            .sorted { ($0.element.date, $0.offset) < ($1.element.date, $1.offset) }
        func cell(_ value: String, numeric: Bool = false) -> String {
            let trimmed = value.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
            let needsProtection = !numeric && (trimmed.first.map { "=+-@".contains($0) } == true
                || value.first.map { "\t\r\n".contains($0) } == true)
            return "\"" + (needsProtection ? "'" : "") + value.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        func amount(_ transaction: TreasuryTransaction, outflow: Bool) -> String {
            let raw = (transaction.amount ?? "").replacingOccurrences(of: #"[$,\s]"#, with: "", options: .regularExpression)
            guard raw.range(of: #"^[0-9]+(?:\.[0-9]{1,2})?$"#, options: .regularExpression) != nil else { return "" }
            let parts = raw.split(separator: ".")
            guard let dollars = Int(parts[0]), dollars <= 10_000_000_000 else { return "" }
            let fraction = parts.count == 2 ? String(parts[1]) : ""
            let remainder = fraction.padding(toLength: 2, withPad: "0", startingAt: 0)
            guard dollars < 10_000_000_000 || remainder == "00" else { return "" }
            return (outflow && (dollars > 0 || remainder != "00") ? "-" : "") + String(dollars) + "." + remainder
        }
        let types = ["receipt": "Receipt", "payment": "Disbursement", "transfer_in": "Transfer in", "transfer_out": "Transfer out"]
        let lines = rows.compactMap { _, row -> String? in
            guard let name = accounts.first(where: { $0.id == row.account })?.name, !name.isEmpty, let type = types[row.kind] else { return nil }
            let signedAmount = amount(row, outflow: ["payment", "transfer_out"].contains(row.kind))
            guard !signedAmount.isEmpty else { return nil }
            return ([row.date, name, row.description, type, row.reference].map { cell($0) } + [cell(signedAmount, numeric: true)]).joined(separator: ",")
        }
        guard !lines.isEmpty else { return nil }
        let header = ["Posted date", "Account", "Description", "Type", "Reference", "Amount"].map { cell($0) }.joined(separator: ",")
        return Data(([header] + lines).joined(separator: "\r\n").appending("\r\n").utf8)
    }
}
struct TreasuryCalculationStatus: Codable { var ready: Bool; var issues: [String] }
struct TreasuryRecord: Codable, Identifiable {
    var id: String; var status: String; var revision: Int; var createdByUserId: Int; var preparerUserId: Int?
    var supersededByReportId: String? = nil; var uploadedBy: String; var createdBy: String; var preparerRole: String; var draft: TreasuryDraft
    var calculation: TreasuryCalculationStatus? = nil; var submittedDraft: TreasuryDraft? = nil; var preparerAttestedAt: String? = nil
}
extension TreasuryRecord {
    func canOpen(for user: User?) -> Bool {
        user?.can("treasury.prepare") == true || (user?.can("treasury.view") == true && ["ready_for_distribution", "distributed"].contains(status))
    }
}
struct TreasuryPayload: Decodable { var report: TreasuryRecord; var notificationWarnings: [String]?; var organizationWarning: String? }
struct TreasuryList: Decodable { var reports: [TreasuryRecord] }
struct ReorganizedTreasuryPayload: Decodable { var draft: TreasuryDraft }
struct RecoveredTreasuryPayload: Decodable { var draft: TreasuryDraft; var recoveredCount: Int }

struct TreasuryPreparer: Codable, Identifiable { var id: Int; var name: String; var role: String }
struct TreasuryPreparers: Codable { var preparers: [TreasuryPreparer] }
struct TreasurySourceFile: Codable, Identifiable { var id: String; var name: String; var mime: String; var accountLabel: String? }
struct TreasurySourcePayload: Codable { var text: String; var files: [TreasurySourceFile] }
struct TreasuryAccessUser: Codable, Identifiable { var id: Int; var name: String; var role: String; var canPrepare: Bool; var uploadEnabled: Bool }
struct TreasuryAccessPayload: Codable { var users: [TreasuryAccessUser] }
enum TreasuryAlertOpenResult { case opened, noLongerPending, notOpened }

@MainActor final class TreasuryWorkspace: ObservableObject {
    @Published var records: [TreasuryRecord] = []; @Published var selected: TreasuryRecord?; @Published var draft: TreasuryDraft?
    @Published var uploadIntent = "save"
    @Published var bankingSource = ""; @Published var bankingFiles: [URL] = []; @Published var messageIsWarning = false; @Published var message = "" { didSet { messageIsWarning = false } }; @Published var busy = false { didSet { if !busy { Task { await consumePendingRefresh() } } } }
    @Published var pdf: Data?; @Published var previewMessage = ""; @Published var dirty = false { didSet { if !dirty { Task { await consumePendingRefresh() } } } }
    @Published var preparers: [TreasuryPreparer] = []; @Published var selectedPreparer = 0
    @Published var originalText = ""; @Published var sourceFiles: [TreasurySourceFile] = []; @Published var accessUsers: [TreasuryAccessUser] = []
    @Published var serviceUpdateRequired = false
    @Published var generationStatus: GenerationStatus?
    @Published private(set) var saving = false
    private var owner = false
    let transport: MinutesWorkspace
    private var previewTask: Task<Void,Never>?; private var generation = 0; private var refreshInFlight = false; private var refreshPending = false
    private var editorSession = UUID()
    init(session: URLSession = .shared) { transport = MinutesWorkspace(session: session) }
    func configure(_ model: AppModel) { transport.configure(model); owner = model.user?.role == "owner" }
    func requestLiveRefresh() async { refreshPending = true; await consumePendingRefresh() }
    func consumePendingRefresh() async {
        guard refreshPending, !refreshInFlight, !busy, !dirty, selected == nil else { return }
        refreshPending = false
        await refresh()
    }
    func refresh() async {
        if refreshInFlight { refreshPending = true; return }
        refreshInFlight = true
        defer { refreshInFlight = false; if refreshPending { Task { await self.consumePendingRefresh() } } }
        await refreshGenerationStatus()
        do {
            records = try JSONDecoder().decode(TreasuryList.self, from: await transport.request("/api/treasury")).reports
            serviceUpdateRequired = false
        } catch ClientError.serviceUpdateRequired(let detail) {
            serviceUpdateRequired = true; message = detail
        } catch { message = error.localizedDescription }
    }
    func refreshGenerationStatus() async { generationStatus = await GenerationStatus.load(using: transport) }
    func openPendingReportFromAlert(id: String, remainsCurrent: () -> Bool = { true }) async -> TreasuryAlertOpenResult {
        guard remainsCurrent(), !Task.isCancelled, mayOpenBankingAlert() else { return .notOpened }
        let editor = editorSession, token = transport.token, baseURL = transport.baseURL, openedRevision = selected?.revision, openedID = selected?.id
        func sameEditor() -> Bool {
            remainsCurrent() && !Task.isCancelled && editorSession == editor && transport.token == token && transport.baseURL == baseURL
                && selected?.id == openedID && selected?.revision == openedRevision
        }
        do {
            let loaded = try JSONDecoder().decode(TreasuryList.self, from: await transport.request("/api/treasury")).reports
            guard sameEditor(), mayOpenBankingAlert() else { return .notOpened }
            records = loaded
            serviceUpdateRequired = false
            guard let report = loaded.first(where: { $0.id == id && $0.status == "awaiting_preparer" && $0.preparerUserId == nil }) else {
                message = "These banking records are no longer waiting for a preparer."
                return .noLongerPending
            }
            open(report)
            message = ""
            return .opened
        } catch {
            guard sameEditor(), mayOpenBankingAlert() else { return .notOpened }
            message = "Could not open the banking records. The alert is still available. \(error.localizedDescription)"
            return .notOpened
        }
    }
    private func mayOpenBankingAlert() -> Bool {
        if busy || saving {
            message = "Finish the current Treasurer Report action, then open this alert again."
            return false
        }
        if dirty || draft != selected?.draft || !bankingSource.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !bankingFiles.isEmpty {
            message = "Save or discard the Treasurer Report work already open, then open this alert again."
            return false
        }
        return true
    }
    func open(_ report: TreasuryRecord) {
        editorSession = UUID()
        selectedPreparer=report.preparerUserId ?? 0; originalText="";sourceFiles=[]
        Task { await loadSources(report.id); await refreshGenerationStatus() }
        var opened=report.draft;opened.fieldReviews = opened.fieldReviews ?? [:]
        let accountFields=["openingBalance","statementBalance","bookBalance","receipts","disbursements","transfersIn","transfersOut","depositsInTransit","outstandingChecks"]
        let transactionFields=["date","account","kind","amount","description","reference"]
        let fundFields=["name","account","amount","restriction"], obligationFields=["name","amount","dueDate","note"]
        for index in opened.accounts.indices { for name in accountFields { addReviewPath(&opened,"accounts.\(index).\(name)") } }
        for index in opened.transactions.indices { for name in transactionFields { addReviewPath(&opened,"transactions.\(index).\(name)") } }
        for index in opened.funds.indices { for name in fundFields { addReviewPath(&opened,"funds.\(index).\(name)") } }
        for index in opened.obligations.indices { for name in obligationFields { addReviewPath(&opened,"obligations.\(index).\(name)") } }
        // Missing review statuses count as unresolved both on-screen and when saved.
        // Keep this normalized editor baseline so opening a clean report is not an unsaved edit.
        var baseline = report
        baseline.draft = opened
        selected = baseline; draft = opened; dirty = false; pdf = nil; preview()
    }
    private func addReviewPath(_ draft: inout TreasuryDraft,_ path:String) { if draft.fieldReviews?[path] == nil { draft.fieldReviews?[path]="unresolved" } }
    func loadSources(_ id: String) async {
        do {
            let source=try JSONDecoder().decode(TreasurySourcePayload.self,from:await transport.request("/api/treasury/\(id)/source"))
            let options=try JSONDecoder().decode(TreasuryPreparers.self,from:await transport.request("/api/treasury/preparers"))
            guard selected?.id == id else { return };originalText=source.text;sourceFiles=source.files;preparers=options.preparers
        } catch { if selected?.id == id { message=error.localizedDescription } }
    }
    func assign() async {
        guard !busy, !saving, let current=selected else { return };busy=true;defer {busy=false}
        if dirty { guard await save() else {return} }
        guard let selected, selected.id == current.id else { return }
        do {
            let data=try await transport.request("/api/treasury/\(current.id)/assign",method:"POST",body:JSONSerialization.data(withJSONObject:["revision":selected.revision,"preparerUserId":selectedPreparer]))
            let payload=try JSONDecoder().decode(TreasuryPayload.self,from:data);let report=payload.report;open(report);await refresh();message=payload.organizationWarning?.isEmpty == false ? payload.organizationWarning! : "Assigned to \(report.createdBy). The original records were organized into the prefilled report."
        } catch {message=error.localizedDescription}
    }
    func downloadSource(_ file: TreasurySourceFile) async {
        guard let selected else {return}
        do {let data=try await transport.request("/api/treasury/\(selected.id)/sources/\(file.id)");saveDocument(data,name:file.name,type:UTType(filenameExtension:URL(fileURLWithPath:file.name).pathExtension) ?? .data)} catch {message=error.localizedDescription}
    }
    func downloadFinalPDF() async {
        guard let selected, ["ready_for_distribution", "distributed"].contains(selected.status) else { return }
        do {
            let data = try await transport.request("/api/treasury/\(selected.id)/pdf")
            guard PDFDocument(data: data) != nil else { throw ClientError.invalidResponse }
            saveDocument(data, name: "Treasurer Report.pdf", type: .pdf)
        } catch { message = error.localizedDescription }
    }
    func loadAccess() async {
        guard owner, !serviceUpdateRequired else {return};do{accessUsers=try JSONDecoder().decode(TreasuryAccessPayload.self,from:await transport.request("/api/treasury/access")).users}catch{message=error.localizedDescription}
    }
    func setUploadAccess(_ user: TreasuryAccessUser) async {
        do {
            _ = try await transport.request("/api/treasury/access/\(user.id)", method: "PUT", body: JSONSerialization.data(withJSONObject: ["enabled": !user.uploadEnabled]))
            await loadAccess()
            message = user.uploadEnabled ? "Bank record upload access removed for \(user.name)." : "Bank record upload access enabled for \(user.name)."
        } catch { message = error.localizedDescription }
    }
    func close() { editorSession = UUID(); previewTask?.cancel(); generation += 1; selected = nil; draft = nil; pdf = nil; dirty = false; Task { await consumePendingRefresh() } }
    func createBlank() async {
        guard !busy else { return }; busy = true; defer { busy = false }
        do {
            let bytes = try await transport.request("/api/treasury/drafts", method: "POST")
            let report = try JSONDecoder().decode(TreasuryPayload.self, from: bytes).report
            open(report); await refresh(); message = "Blank report created. Enter the reporting details and amounts."
        } catch { message = error.localizedDescription }
    }
    func generate() async {
        guard !busy else { return }; busy = true; defer { busy = false }
        message = "Reading banking information. Scanned pages may take a minute."
        do {
            let boundary = "Treasury-\(UUID().uuidString)"; var data = Data()
            func append(_ value: String) { data.append(Data(value.utf8)) }
            append("--\(boundary)\r\nContent-Disposition: form-data; name=\"intent\"\r\n\r\n\(uploadIntent)\r\n")
            append("--\(boundary)\r\nContent-Disposition: form-data; name=\"sourceText\"\r\n\r\n\(bankingSource)\r\n")
            if bankingFiles.count > 5 { throw ClientError.server("Choose no more than five files total.") }
            var total = 0
            for file in bankingFiles {
                let bytes = try Data(contentsOf: file); total += bytes.count
                if bytes.count > 12*1024*1024 || total > 20*1024*1024 { throw ClientError.server("Use files under 12 MB each and 20 MB combined.") }
                let name = file.lastPathComponent.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
                append("--\(boundary)\r\nContent-Disposition: form-data; name=\"files\"; filename=\"\(name)\"\r\nContent-Type: application/octet-stream\r\n\r\n"); data.append(bytes); append("\r\n")
            }
            append("--\(boundary)--\r\n")
            let result = try await transport.request("/api/treasury/generate", method: "POST", body: data, contentType: "multipart/form-data; boundary=\(boundary)")
            let report = try JSONDecoder().decode(TreasuryPayload.self, from: result).report
            await refresh(); bankingSource = ""; bankingFiles = []
            if report.status == "awaiting_preparer" {close();message="Banking information saved. The Dashboard alert closes when a preparer claims it or a signed report covers that reporting period."}
            else {open(report);message="Review the prefilled information and complete your report."}
        } catch { message = error.localizedDescription }
        await refreshGenerationStatus()
    }
    func reorganize() async {
        guard !busy, !saving, let record = selected, record.status == "draft" else { return }
        busy = true; defer { busy = false }
        do {
            let data = try await transport.request("/api/treasury/\(record.id)/organize", method: "POST", body: JSONEncoder().encode(["revision": record.revision]))
            let replacement = try JSONDecoder().decode(ReorganizedTreasuryPayload.self, from: data).draft
            guard selected?.id == record.id, selected?.revision == record.revision else { await refreshGenerationStatus(); return }
            draft = replacement; dirty = true; preview()
            message = "Reorganized from the original banking records. Review the draft before saving."
        } catch { message = error.localizedDescription }
        await refreshGenerationStatus()
    }
    func recoverTransactions() async {
        guard !busy, !saving, let record = selected, record.status == "draft", let original = draft,
              original.transactions.isEmpty, !original.sourceNames.isEmpty || !sourceFiles.isEmpty || !originalText.isEmpty else { return }
        busy = true; defer { busy = false }
        let session = editorSession, token = transport.token, baseURL = transport.baseURL
        do {
            let bytes = try await transport.request("/api/treasury/\(record.id)/recover-transactions", method: "POST", body: JSONEncoder().encode(["revision": record.revision]))
            let recovery = try JSONDecoder().decode(RecoveredTreasuryPayload.self, from: bytes)
            guard editorSession == session, selected?.revision == record.revision, transport.token == token, transport.baseURL == baseURL, draft == original else { return }
            guard recovery.recoveredCount > 0, !recovery.draft.transactions.isEmpty else { return }
            var merged = original
            let recoveredAccounts = Set(recovery.draft.transactions.map(\.account))
            guard recoveredAccounts.isSubset(of: Set(original.accounts.map(\.id))) else {
                throw ClientError.server("The recovered rows use a different account list. Restore the saved accounts or add the transactions manually.")
            }
            merged.transactions = recovery.draft.transactions
            merged.fieldReviews = merged.fieldReviews?.filter { !$0.key.hasPrefix("transactions.") } ?? [:]
            for (path, state) in recovery.draft.fieldReviews ?? [:] where path.hasPrefix("transactions.") { merged.fieldReviews?[path] = state }
            merged.invalidateTransactionReview(accounts: recoveredAccounts)
            func transactionEvidence(_ line: String) -> Bool {
                line.hasPrefix("Source evidence: transactions[") || line.hasPrefix("Source evidence: transactions.")
            }
            merged.extractionNotes = merged.extractionNotes.compactMap { note in
                let kept = note.components(separatedBy: "\n").filter { !transactionEvidence($0) }
                return kept.isEmpty ? nil : kept.joined(separator: "\n")
            }
            for note in recovery.draft.extractionNotes {
                let activityNotes = note.components(separatedBy: "\n").filter { transactionEvidence($0) || $0.hasPrefix("Posted activity was recovered from") }.joined(separator: "\n")
                if !activityNotes.isEmpty, !merged.extractionNotes.contains(activityNotes) { merged.extractionNotes.append(activityNotes) }
            }
            draft = merged; dirty = true
            message = "Recovered \(recovery.recoveredCount) posted transactions for review. Compare them with the bank record, then save the report."
        } catch {
            if editorSession == session, transport.token == token, transport.baseURL == baseURL { message = error.localizedDescription }
        }
    }
    func save() async -> Bool {
        guard !saving, let selected, let draft else { return false }
        saving = true; defer { saving = false }
        let session = editorSession, token = transport.token, baseURL = transport.baseURL
        func sameEditor() -> Bool { session == editorSession && token == transport.token && baseURL == transport.baseURL && self.selected?.id == selected.id }
        struct Save: Encodable { let draft: TreasuryDraft; let revision: Int }
        do {
            let bytes = try await transport.request("/api/treasury/\(selected.id)", method: "PUT", body: JSONEncoder().encode(Save(draft:draft,revision:selected.revision)))
            let saved = try JSONDecoder().decode(TreasuryPayload.self, from: bytes).report
            guard sameEditor(), self.selected?.revision == selected.revision else { return false }
            self.selected = saved
            if self.draft == draft { self.draft = saved.draft }
            dirty = self.draft != saved.draft
            if let index = records.firstIndex(where: { $0.id == saved.id }) { records[index] = saved }
            message = dirty ? "Earlier edits saved. Your latest edits are still open." : "Corrections saved."
            return !dirty
        } catch { if sameEditor() { message = error.localizedDescription }; return false }
    }
    func action(_ action: String) async {
        guard !busy, !saving else { return }; busy = true; defer { busy = false }
        if action != "mark-distributed" { let saved = await save(); if !saved { return } }
        guard let selected else { return }
        if action == "preparer-attest", selected.calculation?.ready == false {
            message = "The draft is saved. Resolve the items in the signing checklist before signing."
            return
        }
        let session = editorSession, token = transport.token, baseURL = transport.baseURL
        func sameEditor() -> Bool { session == editorSession && token == transport.token && baseURL == transport.baseURL && self.selected?.id == selected.id }
        do {
            let data = try await transport.request("/api/treasury/\(selected.id)/\(action)", method:"POST", body:JSONSerialization.data(withJSONObject:["revision":selected.revision]))
            let payload = try JSONDecoder().decode(TreasuryPayload.self, from:data)
            guard sameEditor() else { return }
            open(payload.report); await refresh()
            message = ([action == "preparer-attest" ? "Report signed and saved." : "Report marked as distributed."] + (payload.notificationWarnings ?? [])).joined(separator:" ")
            messageIsWarning = payload.notificationWarnings?.isEmpty == false
        } catch {
            let detail = error.localizedDescription
            guard sameEditor() else { return }
            if action == "preparer-attest" {
                let reports = try? JSONDecoder().decode(TreasuryList.self, from: await transport.request("/api/treasury")).reports
                guard sameEditor() else { return }
                if let verified = reports?.first(where: {
                    $0.id == selected.id && $0.revision > selected.revision && $0.preparerUserId == selected.preparerUserId
                        && $0.preparerAttestedAt != nil && ["ready_for_distribution", "distributed"].contains($0.status)
                        && $0.submittedDraft == selected.draft
                }) {
                    open(verified); message = "Report signed and saved. Email delivery could not be verified."; messageIsWarning = true; return
                }
            }
            message = detail
        }
    }
    func remove(_ record: TreasuryRecord) async { do { _ = try await transport.request("/api/treasury/\(record.id)",method:"DELETE"); await refresh(); message = "Unsigned draft deleted." } catch { message = error.localizedDescription } }
    func preview() {
        previewTask?.cancel(); generation += 1; let expected = generation
        guard let selected, let draft else { return }
        let finalized = ["ready_for_distribution", "distributed"].contains(selected.status)
        previewMessage = "Updating preview…"
        previewTask = Task {
            do {
                try await Task.sleep(for:.milliseconds(700))
                let bytes: Data
                if finalized { bytes = try await transport.request("/api/treasury/\(selected.id)/pdf") }
                else { bytes = try await transport.request("/api/treasury/\(selected.id)/preview",method:"POST",body:JSONEncoder().encode(["draft":draft]),cancellationPolicy:.supersededTreasuryPreview) }
                guard !Task.isCancelled, expected == generation, self.selected?.id == selected.id else { return }
                guard PDFDocument(data:bytes) != nil else { throw ClientError.invalidResponse }
                pdf = bytes; previewMessage = finalized ? "Signed report" : "Preview matches the current fields."
            } catch { if !Task.isCancelled && !(error is CancellationError) && expected == generation { previewMessage = error.localizedDescription } }
        }
    }
}

struct TreasuryView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var workspace: TreasuryWorkspace
    @State private var deleting: TreasuryRecord?; @State private var leave = false
    @State private var editorSection = 0
    @State private var confirmReorganize = false
    @State private var readonlyReport: TreasuryRecord?
    @State private var showingHistory = false
    @State private var pendingWorkflowAction: String?
    @State private var pendingAccessUser: TreasuryAccessUser?
    @State private var confirmingAssignment = false
    @State private var editorPane = 0
    private enum EntryTarget: Hashable { case transaction(Int), fund(Int) }
    @State private var entryTarget: EntryTarget?
    var editable: Bool { guard model.user?.can("treasury.prepare") == true, let r = workspace.selected else { return false }; return r.status == "draft" && r.preparerUserId == model.user?.id }
    func text(_ path: WritableKeyPath<TreasuryDraft,String>) -> Binding<String> { Binding(get:{workspace.draft?[keyPath:path] ?? ""},set:{workspace.draft?[keyPath:path]=$0}) }
    func flag(_ path: WritableKeyPath<TreasuryDraft,Bool>) -> Binding<Bool> { Binding(get:{workspace.draft?[keyPath:path] ?? false},set:{workspace.draft?[keyPath:path]=$0}) }
    var body: some View {
        VStack(alignment:.leading,spacing:0) {
            NativeWorkspaceHeader(title: "Treasurer Reports", subtitle: workspace.selected == nil ? "Prepare a report from banking records" : "Review entries and the formatted report", symbol: "chart.bar.doc.horizontal.fill") {
                if workspace.selected != nil { Button("All reports") { if workspace.dirty { leave = true } else { workspace.close() } } }
                else { Button("Historical reports") { showingHistory = true } }
            }
            if workspace.serviceUpdateRequired {
                VStack(spacing: 16) {
                    ContentUnavailableView("Shared service update needed", systemImage: "arrow.triangle.2.circlepath", description: Text("The Mac workspace is ready. Banking records and reports will appear after the shared Lodge service is updated."))
                    Button("Check again") { Task { await workspace.refresh(); if !workspace.serviceUpdateRequired { workspace.message = ""; await workspace.loadAccess() } } }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if workspace.draft == nil { sourceView } else { editor }
            if !workspace.message.isEmpty {
                Group {
                    if workspace.messageIsWarning { Label(workspace.message, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                    else { Text(workspace.message) }
                }.font(.callout).padding(14)
            }
        }.background(Color(nsColor:.windowBackgroundColor)).disabled(workspace.busy)
        .task { workspace.configure(model); await workspace.refresh(); await workspace.loadAccess() }
        .onChange(of: model.treasuryRecordsRevision) { _, _ in
            Task { await workspace.requestLiveRefresh() }
        }
        .sheet(item: $readonlyReport) { report in FinalReportBrowserView(kind: .treasury, initialSelection: report.id, onClose: { readonlyReport = nil }).environmentObject(model).frame(minWidth: 620, idealWidth: 900, minHeight: 540, idealHeight: 700) }
        .sheet(isPresented: $showingHistory) { FinalReportBrowserView(kind: .treasury, onClose: { showingHistory = false }).environmentObject(model).frame(minWidth: 620, idealWidth: 900, minHeight: 540, idealHeight: 700) }
        .onChange(of:workspace.draft) { old,new in if old != nil && new != nil { workspace.dirty = new != workspace.selected?.draft; workspace.preview() } }
        .onChange(of: workspace.selected?.status) { _, status in
            editorSection = status == "awaiting_preparer" || workspace.draft?.transactions.isEmpty != false ? 0 : 2
        }
        .alert("Delete this unsigned report?",isPresented:Binding(get:{deleting != nil},set:{if !$0 { deleting = nil }})) { Button("Delete",role:.destructive) { if let record = deleting { Task { await workspace.remove(record) } } }; Button("Cancel",role:.cancel) {} }
        .alert("Leave unsaved changes?",isPresented:$leave) { Button("Leave changes",role:.destructive) { workspace.close() }; Button("Keep editing",role:.cancel) {} }
        .alert("Replace unsaved report entries?", isPresented: $confirmReorganize) {
            Button("Reorganize original source") { Task { await workspace.reorganize() } }
            Button("Keep editing", role: .cancel) {}
        } message: { Text("This replaces your unsaved entries with a new draft from the original banking records. Review the result before saving.") }
        .alert(pendingWorkflowAction == "preparer-attest" ? "Sign and finalize this Treasurer Report?" : "Record this report as distributed?", isPresented: Binding(
            get: { pendingWorkflowAction != nil },
            set: { if !$0 { pendingWorkflowAction = nil } }
        )) {
            Button(pendingWorkflowAction == "preparer-attest" ? "Sign and finalize" : "Record distribution") {
                let action = pendingWorkflowAction
                pendingWorkflowAction = nil
                if let action { Task { await workspace.action(action) } }
            }
            Button("Cancel", role: .cancel) { pendingWorkflowAction = nil }
        } message: {
            Text(pendingWorkflowAction == "preparer-attest"
                 ? "This saves the current entries and applies the preparing officer's attestation to the final report."
                 : "Use this only after the finalized report has been distributed to the Lodge.")
        }
        .alert(item: $pendingAccessUser) { user in
            Alert(
                title: Text(user.uploadEnabled ? "Remove bank record upload access?" : "Allow bank record uploads?"),
                message: Text(user.uploadEnabled
                    ? "\(user.name) will no longer be able to supply banking records for a Treasurer Report."
                    : "\(user.name) will be able to upload banking records for a Treasurer Report. This does not grant bank login or report editing access."),
                primaryButton: .default(Text(user.uploadEnabled ? "Remove access" : "Allow uploads")) { Task { await workspace.setUploadAccess(user) } },
                secondaryButton: .cancel()
            )
        }
        .alert("Assign this Treasurer Report?", isPresented: $confirmingAssignment) {
            Button("Assign report") { Task { await workspace.assign() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The selected officer will receive the source records and prefilled report for completion.")
        }
    }
    var sourceView: some View {
        Form {
            if model.user?.can("treasury.prepare") == true { Section { Button("Create blank report") { Task { await workspace.createBlank() } }.buttonStyle(.borderedProminent) } }
            if model.user?.can("treasury.upload") == true { Section {
            GroupBox("Banking records") { VStack(alignment:.leading,spacing:12) {
                GenerationStatusView(status: workspace.generationStatus)
                Text("Add the banking records once. Account names and statement headings are used to separate checking, savings and any additional accounts automatically.").font(.callout).foregroundStyle(.secondary)
                Button("Choose banking files") { let panel=NSOpenPanel();panel.allowsMultipleSelection=true;panel.allowedContentTypes=[.pdf,.png,.jpeg,.plainText];if panel.runModal() == .OK { workspace.bankingFiles=panel.urls } }
                ForEach(workspace.bankingFiles,id:\.self) { Text($0.lastPathComponent).font(.caption) }
                if !workspace.bankingFiles.isEmpty { Button("Clear banking files") { workspace.bankingFiles=[] } }
                Text("Upload statements, transaction screenshots or exported records, or paste transactions, balances and banking notes below. Include the account or product name when typing information.").font(.callout).foregroundStyle(.secondary)
                TextEditor(text:$workspace.bankingSource).font(.body).frame(minHeight:160).border(Color.gray.opacity(0.25))
            }.padding(12) }
            GroupBox("Report handoff") { VStack(alignment:.leading,spacing:12) {
                Text("Report dates are set automatically. Add bank-posted dates for transactions. Use no more than five files total.").font(.callout).foregroundStyle(.secondary)
                Picker("What would you like to do?",selection:$workspace.uploadIntent) {
                    Text("Save banking information for a report").tag("save")
                    if model.user?.can("treasury.prepare") == true {Text("I’m completing the report").tag("complete")}
                }.pickerStyle(.radioGroup)
                Text("The uploaded banking information is organized into a prefilled report. Save it for another authorized preparer, or open the prefilled report and complete it yourself.").font(.caption)
                Button("Continue") { Task { await workspace.generate() } }.buttonStyle(.borderedProminent).disabled(workspace.bankingSource.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && workspace.bankingFiles.isEmpty)
            }.padding(12) } }
            if model.user?.role == "owner" { DisclosureGroup("Bank record upload access") { Text("Allow an account to supply records for another preparing officer. This does not grant bank login or other Lodge permissions.").font(.caption)
                ForEach(workspace.accessUsers.filter { !$0.canPrepare }) { user in HStack { Text(user.name); Spacer(); Button(user.uploadEnabled ? "Remove upload access" : "Allow bank record uploads") { pendingAccessUser = user } } }
            } }
            ForEach(workspace.records) { record in HStack { VStack(alignment:.leading) { Text(record.draft.periodEnd.isEmpty ? "Reporting date needs review" : LodgeCalendarDates.displayDate(record.draft.periodEnd)).font(.headline);Text("\(record.preparerUserId == model.user?.id ? "Assigned to you" : record.createdBy.isEmpty ? "Available for a preparer" : record.createdBy) · Uploaded by \(record.uploadedBy) · \((record.status == "awaiting_preparer" ? "Banking information saved for a report" : record.status == "superseded" ? "Covered period, source retained for review" : record.status.replacingOccurrences(of:"_",with:" ")))").font(.caption) }; Spacer();if record.canOpen(for: model.user) { Button("Review") { if model.user?.can("treasury.prepare") != true && ["ready_for_distribution", "distributed"].contains(record.status) { readonlyReport = record } else { workspace.open(record) } } }; if model.user?.can("treasury.prepare") == true && ["draft","awaiting_preparer"].contains(record.status) && (model.user?.role == "owner" || record.createdByUserId == model.user?.id || record.preparerUserId == model.user?.id) { Button("Delete",role:.destructive) { deleting=record } } }.padding(14).background(.background,in:RoundedRectangle(cornerRadius:12)) }
        } }.formStyle(.grouped)
    }
    var editor: some View {
        AdaptiveWorkspaceSplit(primaryTitle: "Report entries", secondaryTitle: "Document preview", compactPane: $editorPane) {
            VStack(spacing: 0) {
                Picker("Report section", selection: $editorSection) {
                    Text("Details").tag(0); Text("Accounts").tag(1); Text("Fenced Money").tag(4); Text("Transactions").tag(2); Text("Review").tag(3)
                }.pickerStyle(.segmented).padding(16)
                Divider()
                ScrollViewReader { scroll in
                    editorForm.onChange(of: entryTarget) { _, target in
                        guard let target else { return }
                        scroll.scrollTo(target, anchor: .top)
                        entryTarget = nil
                    }
                }
            }
        } secondary: {
            VStack(alignment: .leading, spacing: 10) {
                AdaptiveControlBar {
                    HStack { Text("Document preview").font(.headline); Spacer(); previewControls }
                } compact: {
                    VStack(alignment: .leading) { Text("Document preview").font(.headline); previewControls }
                }
                Text(workspace.previewMessage).font(.caption).foregroundStyle(.secondary)
                LodgeDocumentPreview(data: workspace.pdf)
            }.padding(16)
        }
    }
    var previewControls: some View {
        HStack {
            Button("Retry preview") { workspace.preview() }.disabled(workspace.previewMessage == "Updating preview…")
            if let status = workspace.selected?.status, ["ready_for_distribution", "distributed"].contains(status) {
                Button("Download signed PDF") { Task { await workspace.downloadFinalPDF() } }
            } else {
                Button("Save PDF") { if let pdf = workspace.pdf { saveDocument(pdf, name: "Treasurer Report.pdf", type: .pdf) } }.disabled(workspace.pdf == nil || workspace.previewMessage != "Preview matches the current fields.")
            }
        }
    }
    var editorForm: some View {
                Form {
                    Section {
                        GenerationStatusView(status: workspace.generationStatus)
                        if editable {
                            Button("Reorganize original source") {
                                if workspace.dirty { confirmReorganize = true }
                                else { Task { await workspace.reorganize() } }
                            }
                            Button("Confirm all prefilled values") { confirmPrefilledValues() }
                            Text("Green values are matched, confirmed or corrected. Gold values were prefilled and await confirmation. Red fields need information.").font(.caption).foregroundStyle(.secondary)
                            Button(workspace.saving ? "Saving corrections…" : "Save corrections") { Task { _ = await workspace.save() } }.disabled(workspace.saving)
                        }
                    }
                    if editorSection == 0 {
                        Section { handoff }
                        Section("Source records") {
                            DisclosureGroup("Original banking records and notes") {
                                Text(workspace.originalText).font(.caption).textSelection(.enabled)
                                ForEach(workspace.sourceFiles) { file in Button("Save \(file.accountLabel.map { $0 + ": " } ?? "")\(file.name)") { Task { await workspace.downloadSource(file) } } }
                            }
                            importReview
                        }
                        Section { metadata }.disabled(!editable)
                    } else if editorSection == 1 {
                        Section { accounts }.disabled(!editable)
                    } else if editorSection == 2 {
                        Section { activity }
                        Section { obligations }.disabled(!editable)
                    } else if editorSection == 4 {
                        Section { funds }.disabled(!editable)
                    } else {
                        Section("Treasurer’s remarks") { TextEditor(text: text(\.remarks)).font(.body).frame(minHeight: 130) }.disabled(!editable)
                        Section { Toggle("I checked the source, amounts, classifications and unmapped lines.", isOn: flag(\.sourceReviewed)) }.disabled(!editable)
                        Section("Complete the report") { workflow }
                    }
                }.formStyle(.grouped).textFieldStyle(.roundedBorder)
    }
    var handoff: some View { VStack(alignment:.leading,spacing:12) {
        if let record=workspace.selected {
            Text("Uploaded by \(record.uploadedBy)").font(.caption)
            if record.status == "awaiting_preparer" {
                Text("Prefilled report ready").font(.headline)
                Text("The uploaded banking information has been organized into this report. Claim it to confirm or correct the values and finish the report. The claim prevents another officer from working on the same report.").font(.callout)
                if model.user?.can("treasury.prepare") == true { Button("Claim this prefilled report") { workspace.selectedPreparer = model.user?.id ?? 0; confirmingAssignment = true }.buttonStyle(.borderedProminent) }
            } else {Text("Preparing officer: \(record.createdBy)").font(.headline)}
            if (record.status == "awaiting_preparer" && (record.createdByUserId == model.user?.id || model.user?.role == "owner")) || (record.status == "draft" && model.user?.role == "owner") {
                DisclosureGroup(record.status == "awaiting_preparer" ? "Assign a preparing officer (optional)" : "Change preparing officer") { assignmentPicker }
            }
        }
    } }
    var assignmentPicker: some View { VStack(alignment:.leading,spacing:12) {
        Text("Select yourself to continue, or hand the records and prefilled draft to another officer.").font(.callout)
        Picker("Preparing officer",selection:$workspace.selectedPreparer) { Text("Choose an officer").tag(0);ForEach(workspace.preparers) { person in Text(person.name + (person.id == model.user?.id ? " (I will prepare it)" : "")).tag(person.id) } }
        Button("Continue with selected officer") { confirmingAssignment = true }.buttonStyle(.borderedProminent).disabled(workspace.selectedPreparer == 0)
    } }
    var metadata: some View { GroupBox("Report details") { VStack(alignment:.leading) { Text("Only bank-posted activity from \(workspace.draft?.periodStart.isEmpty == false ? workspace.draft?.periodStart ?? "" : "the first included date") through \(workspace.draft?.periodEnd.isEmpty == false ? workspace.draft?.periodEnd ?? "" : "the report preparation date") is included. PDFs, screenshots, pasted activity and typed notes are all limited to these dates.").font(.caption).foregroundStyle(.secondary);TextField("First included date (YYYY-MM-DD)",text:text(\.periodStart)).disabled(true);TextField("Report prepared through (YYYY-MM-DD)",text:text(\.periodEnd)).disabled(true);TextField("Date actually presented (YYYY-MM-DD)",text:text(\.presentedOn));TextField("Bank or credit union",text:text(\.bankName)) }.padding(10) } }
    var importReview: some View { DisclosureGroup("Source and import review") { Text(workspace.draft?.sourceNames.joined(separator:", ") ?? "");Text(workspace.draft?.extractionNotes.joined(separator:"\n") ?? "");Text("Review these lines that did not map to a financial field:").font(.caption);Text(workspace.draft?.unmappedLines.joined(separator:"\n") ?? "").font(.caption).textSelection(.enabled) } }
    func reviewState(_ path:String) -> String { workspace.draft?.fieldReviews?[path] ?? "unresolved" }
    func reviewed(_ path:String,_ value:Binding<String>) -> Binding<String> { Binding(get:{value.wrappedValue},set:{newValue in
        guard newValue != value.wrappedValue else { return }
        value.wrappedValue=newValue
        var reviews = workspace.draft?.fieldReviews ?? [:]
        reviews[path] = newValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || newValue == "review" ? "unresolved" : "corrected"
        workspace.draft?.fieldReviews = reviews
    }) }
    func reviewedField(_ label:String,_ path:String,_ value:Binding<String>) -> some View { HStack { TextField(label,text:reviewed(path,value));reviewButton(path) } }
    func reviewedAccountPicker(_ path:String,_ value:Binding<String>) -> some View { HStack { accountPicker(reviewed(path,value));reviewButton(path) } }
    func clearCollectionReviews(_ collection:String) {
        workspace.draft?.fieldReviews = workspace.draft?.fieldReviews?.filter { !$0.key.hasPrefix("\(collection).") }
        workspace.draft?.extractionNotes = workspace.draft?.extractionNotes.flatMap { note in
            note.components(separatedBy:"\n").filter { !$0.contains("Source evidence: \(collection)[") }
        } ?? []
    }
    func accountAmount(_ index:Int,_ key:WritableKeyPath<TreasuryAccount,String?>,_ field:String) -> Binding<String> { Binding(get:{workspace.draft?.accounts[index][keyPath:key] ?? ""},set:{value in workspace.draft?.accounts[index][keyPath:key]=value;workspace.draft?.fieldReviews?["accounts.\(index).\(field)"]=value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ? "unresolved" : "corrected"}) }
    func reviewValue(_ path:String) -> String {
        let parts=path.split(separator:".").map(String.init)
        guard parts.count == 3, let index=Int(parts[1]), let draft=workspace.draft else { return "" }
        switch parts[0] {
        case "accounts" where draft.accounts.indices.contains(index):
            let account=draft.accounts[index]
            switch parts[2] { case "openingBalance":return account.openingBalance ?? "";case "statementBalance":return account.statementBalance ?? "";case "bookBalance":return account.bookBalance ?? "";case "receipts":return account.receipts ?? "";case "disbursements":return account.disbursements ?? "";case "transfersIn":return account.transfersIn ?? "";case "transfersOut":return account.transfersOut ?? "";case "depositsInTransit":return account.depositsInTransit ?? "";case "outstandingChecks":return account.outstandingChecks ?? "";default:return "" }
        case "transactions" where draft.transactions.indices.contains(index):
            let row=draft.transactions[index]
            switch parts[2] { case "date":return row.date;case "account":return row.account;case "kind":return row.kind;case "amount":return row.amount ?? "";case "description":return row.description;case "reference":return row.reference;default:return "" }
        case "funds" where draft.funds.indices.contains(index):
            let row=draft.funds[index]
            switch parts[2] { case "name":return row.name;case "account":return row.account;case "amount":return row.amount ?? "";case "restriction":return row.restriction;default:return "" }
        case "obligations" where draft.obligations.indices.contains(index):
            let row=draft.obligations[index]
            switch parts[2] { case "name":return row.name;case "amount":return row.amount ?? "";case "dueDate":return row.dueDate;case "note":return row.note;default:return "" }
        default:return ""
        }
    }
    func confirmPrefilledValues() {
        guard var reviews=workspace.draft?.fieldReviews else { return }
        var confirmed=0
        for path in reviews.keys where reviews[path] == "unresolved" && !reviewValue(path).trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && reviewValue(path) != "review" { reviews[path]="confirmed";confirmed += 1 }
        workspace.draft?.fieldReviews=reviews;workspace.draft?.sourceReviewed=true;workspace.dirty=true
        workspace.message=confirmed == 0 ? "The uploaded information was marked reviewed. Empty fields still need information." : "\(confirmed) prefilled \(confirmed == 1 ? "value was" : "values were") confirmed. Empty fields still need information."
        workspace.preview()
    }
    func reviewButton(_ path:String) -> some View {
        let state=reviewState(path),good=["matched","confirmed","corrected"].contains(state),hasValue = !reviewValue(path).trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && reviewValue(path) != "review"
        return Button {
            if good { workspace.draft?.fieldReviews?[path] = "unresolved";workspace.message = "Check this value against the uploaded banking information, then confirm it or enter the correction." }
            else if hasValue { workspace.draft?.fieldReviews?[path] = "confirmed";workspace.message = "Value confirmed against the uploaded banking information." }
            else { workspace.message = "This information was not found in the upload. Enter the correct value." }
            workspace.dirty=true;workspace.preview()
        } label: {
            Label(state == "matched" ? "Matched to uploaded source" : state == "confirmed" ? "Officer confirmed" : state == "corrected" ? "Officer correction recorded" : hasValue ? "Confirm this value" : "Needs information", systemImage: good ? "checkmark.circle.fill" : hasValue ? "questionmark.circle.fill" : "xmark.circle.fill")
                .labelStyle(.iconOnly).foregroundStyle(good ? Color.green : hasValue ? Color.orange : Color.red).font(.title3)
        }.buttonStyle(.plain).help(good ? "Matched, confirmed or corrected. Select if this value is incorrect." : hasValue ? "Select to confirm this prefilled value." : "Enter the missing information in this field.")
    }
    var accounts: some View {
        VStack(alignment:.leading,spacing:16) {
            ForEach(Array((workspace.draft?.accounts ?? []).enumerated()),id:\.element.id) { index,account in
                GroupBox(account.name) { VStack(alignment:.leading,spacing:10) {
                    TextField("Account label",text:Binding(get:{workspace.draft?.accounts[index].name ?? ""},set:{workspace.draft?.accounts[index].name=$0}))
                    Text("Before signing, compare this account with its source records and confirm that every bank-posted transaction in the report period is listed under Transactions.")
                        .font(.callout)
                        .fontWeight(.medium)
                    accountFields(index)
                    Toggle("I checked this account: all current-period transactions are listed.",isOn:Binding(get:{workspace.draft?.accounts[index].activityComplete ?? false},set:{workspace.draft?.accounts[index].activityComplete=$0}))
                    Text("If there was no activity, confirm that against the bank record before checking this box. Blank totals are calculated from the listed entries only after confirmation.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("Remove account",role:.destructive) { clearCollectionReviews("accounts");workspace.draft?.accounts.remove(at:index) }
                }.padding(10) }
            }
            Button("Add account") { clearCollectionReviews("accounts");workspace.draft?.accounts.append(TreasuryAccount()) }
        }
    }
    func accountFields(_ index:Int) -> some View {
        let entries:[(String,String,WritableKeyPath<TreasuryAccount,String?>)] = [("Beginning Balance","openingBalance",\.openingBalance),("Total Receipts","receipts",\.receipts),("Total Disbursements","disbursements",\.disbursements),("Transfers In","transfersIn",\.transfersIn),("Transfers Out","transfersOut",\.transfersOut),("Bank Statement Ending Balance","statementBalance",\.statementBalance),("Deposits in Transit","depositsInTransit",\.depositsInTransit),("Outstanding Checks","outstandingChecks",\.outstandingChecks),("Treasurer’s Book Balance","bookBalance",\.bookBalance)]
        return ForEach(entries.indices,id:\.self) { i in HStack { Text(entries[i].0).frame(maxWidth:.infinity,alignment:.leading);TextField("Enter correct value",text:accountAmount(index,entries[i].2,entries[i].1)).frame(width:140);reviewButton("accounts.\(index).\(entries[i].1)") } }
    }
    func accountPicker(_ value:Binding<String>) -> some View { Picker("Account",selection:value) { Text("Choose account").tag("");ForEach(workspace.draft?.accounts ?? []) { a in Text(a.name).tag(a.id) } } }
    func tx(_ i:Int,_ key:WritableKeyPath<TreasuryTransaction,String>) -> Binding<String> { Binding(get:{workspace.draft?.transactions[i][keyPath:key] ?? ""},set:{value in
        guard var draft = workspace.draft, draft.transactions.indices.contains(i), draft.transactions[i][keyPath:key] != value else { return }
        let prior = draft.transactions[i].account
        draft.transactions[i][keyPath:key] = value
        if key == \.date { draft.transactions[i].postedDateConfirmed = false }
        if key == \.date || key == \.account || key == \.kind { draft.invalidateTransactionReview(accounts: [prior, draft.transactions[i].account]) }
        workspace.draft = draft
    }) }
    func txAmount(_ i:Int) -> Binding<String> { Binding(get:{workspace.draft?.transactions[i].amount ?? ""},set:{value in
        guard var draft = workspace.draft, draft.transactions.indices.contains(i), draft.transactions[i].amount ?? "" != value else { return }
        draft.transactions[i].amount = value
        draft.invalidateTransactionReview(accounts: [draft.transactions[i].account])
        workspace.draft = draft
    }) }
    func txDateConfirmed(_ i: Int) -> Binding<Bool> { Binding(get:{workspace.draft?.transactions[i].postedDateConfirmed == true},set:{value in
        guard var draft = workspace.draft, draft.transactions.indices.contains(i), draft.transactions[i].postedDateConfirmed != value else { return }
        draft.transactions[i].postedDateConfirmed = value
        draft.invalidateTransactionReview(accounts: [draft.transactions[i].account])
        workspace.draft = draft
    }) }
    func addTransaction() {
        guard editable, var draft = workspace.draft, draft.transactions.count < 500 else { return }
        let account = draft.accounts.count == 1 ? draft.accounts.first?.id ?? "" : ""
        let target = draft.transactions.count
        draft.transactions.append(TreasuryTransaction(postedDateConfirmed: false, account: account))
        draft.invalidateTransactionReview(accounts: [account])
        workspace.draft = draft
        entryTarget = .transaction(target)
    }
    func removeTransaction(_ i: Int) {
        guard editable, var draft = workspace.draft, draft.transactions.indices.contains(i) else { return }
        let removed = draft.transactions.remove(at: i)
        draft.removeReviewRow(collection: "transactions", index: i)
        draft.invalidateTransactionReview(accounts: [removed.account])
        workspace.draft = draft
    }
    func fundField<T>(_ i: Int, _ key: WritableKeyPath<TreasuryFund, T>, read: @escaping (T) -> String, write: @escaping (String) -> T) -> Binding<String> {
        Binding(get: { workspace.draft.map { read($0.funds[i][keyPath: key]) } ?? "" }, set: { value in
            guard var draft = workspace.draft, draft.funds.indices.contains(i), read(draft.funds[i][keyPath: key]) != value else { return }
            draft.funds[i][keyPath: key] = write(value)
            draft.fundsReviewed = false
            workspace.draft = draft
        })
    }
    func fundText(_ i: Int, _ key: WritableKeyPath<TreasuryFund, String>) -> Binding<String> { fundField(i, key, read: { $0 }, write: { $0 }) }
    func addFund() {
        guard editable, var draft = workspace.draft, draft.funds.count < 50 else { return }
        let target = draft.funds.count
        draft.funds.append(TreasuryFund(account: draft.accounts.count == 1 ? draft.accounts.first?.id ?? "" : ""))
        draft.fundsReviewed = false
        workspace.draft = draft
        entryTarget = .fund(target)
    }
    func removeFund(_ i: Int) {
        guard editable, var draft = workspace.draft, draft.funds.indices.contains(i) else { return }
        draft.funds.remove(at: i)
        draft.removeReviewRow(collection: "funds", index: i)
        draft.fundsReviewed = false
        workspace.draft = draft
    }
    func transactionKind(_ kind: String) -> String {
        switch kind {
        case "receipt": return "Receipt"
        case "payment": return "Disbursement"
        case "transfer_in": return "Transfer in"
        case "transfer_out": return "Transfer out"
        default: return "Type needs confirmation"
        }
    }
    func transactionAccount(_ id: String) -> String {
        workspace.draft?.accounts.first(where: { $0.id == id })?.name ?? "Account needs confirmation"
    }
    func transactionAmount(_ transaction: TreasuryTransaction) -> String {
        guard let value = transaction.amount?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return "Amount needs confirmation" }
        let unsigned = value.trimmingCharacters(in: CharacterSet(charactersIn: "+-$− "))
        let direction = ["payment", "transfer_out"].contains(transaction.kind) ? "−" : "+"
        return "\(direction)$\(unsigned)"
    }
    var transactionSummary: some View {
        let entries = workspace.draft?.transactions ?? []
        return VStack(alignment: .leading, spacing: 0) {
            Text("Current-period activity at a glance")
                .font(.headline)
                .padding(.bottom, 8)
            ForEach(entries.indices, id: \.self) { index in
                let entry = entries[index]
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(entry.date.isEmpty ? "Date needs confirmation" : LodgeCalendarDates.displayDate(entry.date))
                            .font(.subheadline.weight(.semibold))
                        Spacer(minLength: 8)
                        Text(transactionAmount(entry))
                            .font(.subheadline.monospacedDigit().weight(.semibold))
                    }
                    Text(entry.description.isEmpty ? "Description needs confirmation" : entry.description)
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("\(transactionAccount(entry.account)) · \(transactionKind(entry.kind))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 9)
                if index < entries.count - 1 { Divider() }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background, in: RoundedRectangle(cornerRadius: 10))
    }
    var activity: some View {
        GroupBox { VStack(alignment:.leading,spacing:14) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("BANK-POSTED HISTORY").font(.caption2).fontWeight(.bold).foregroundStyle(.secondary)
                    Text("Transactions").font(.title3).fontWeight(.semibold)
                }
                Spacer()
                Text("\(workspace.draft?.transactions.count ?? 0)").font(.headline).padding(.horizontal, 12).padding(.vertical, 7).background(Color.accentColor.opacity(0.12), in: Capsule())
            }
            Text("Check the uploaded PDF, screenshot, pasted activity or typed notes against this list. Confirm each posting date, account, description, type and amount. These entries make up the Receipts, Disbursements and Transfers sections of the report.").font(.callout).foregroundStyle(.secondary)
            if editable {
                Button("Add transaction manually", action: addTransaction).buttonStyle(.borderedProminent).disabled((workspace.draft?.transactions.count ?? 0) >= 500)
                if let draft = workspace.draft, draft.transactions.isEmpty, !draft.sourceNames.isEmpty || !workspace.sourceFiles.isEmpty || !workspace.originalText.isEmpty {
                    Button("Recover posted activity from saved records") { Task { await workspace.recoverTransactions() } }.disabled(workspace.saving)
                }
            }
            let postedCSV = workspace.draft?.postedTransactionsCSV()
            Button("Download transactions (CSV)") {
                if let postedCSV { saveDocument(postedCSV, name: "Treasurer Transactions.csv", type: .commaSeparatedText) }
            }.disabled(postedCSV == nil)
            Text("The CSV includes in-period rows with a confirmed bank-posted date, account, type and amount.").font(.caption).foregroundStyle(.secondary)
            if workspace.draft?.transactions.isEmpty != false {
                Text("No current-period transactions are listed in this report. Check the bank records for \(workspace.draft?.periodStart ?? "the first included date") through \(workspace.draft?.periodEnd ?? "the report preparation date"). If they show activity, add each transaction here before signing. An empty list alone does not establish that there was no activity.").font(.callout).fontWeight(.semibold).foregroundStyle(.orange)
            } else if let count=workspace.draft?.transactions.count {
                Text("\(count) \(count == 1 ? "transaction" : "transactions") listed for review.").font(.callout).fontWeight(.semibold)
                transactionSummary
            }
            ForEach((workspace.draft?.transactions ?? []).indices,id:\.self) { i in VStack(alignment:.leading, spacing: 10) {
                HStack { Text("Transaction \(i + 1)").font(.headline); Spacer(); Text(workspace.draft?.transactions[i].date.isEmpty == false ? LodgeCalendarDates.displayDate(workspace.draft?.transactions[i].date ?? "") : "Date not found").font(.caption).foregroundStyle(.secondary) }
                reviewedField("Bank-posted date (YYYY-MM-DD)","transactions.\(i).date",tx(i,\.date));reviewedAccountPicker("transactions.\(i).account",tx(i,\.account))
                HStack { Picker("Entry type",selection:reviewed("transactions.\(i).kind",tx(i,\.kind))) { Text("Needs correction").tag("review");Text("Receipt").tag("receipt");Text("Disbursement").tag("payment");Text("Transfer into this account").tag("transfer_in");Text("Transfer out of this account").tag("transfer_out") };reviewButton("transactions.\(i).kind") }
                reviewedField("Amount","transactions.\(i).amount",txAmount(i))
                reviewedField("Description used on the report","transactions.\(i).description",tx(i,\.description))
                reviewedField("Check number or reference","transactions.\(i).reference",tx(i,\.reference))
                Toggle("Bank-posted date confirmed",isOn:txDateConfirmed(i))
                Button("Remove transaction",role:.destructive) { removeTransaction(i) }
                Divider()
            }.disabled(!editable).id(EntryTarget.transaction(i)) }
        }.padding(10) }
    }
    var funds: some View { GroupBox("Fenced Money") { VStack(alignment:.leading,spacing:12) {
        Text("List the amounts set aside for a specific use or restricted to a designated fund. Choose the account that holds each amount.").font(.callout).foregroundStyle(.secondary)
        Button("Add fenced money", action: addFund).buttonStyle(.borderedProminent).disabled((workspace.draft?.funds.count ?? 0) >= 50)
        ForEach((workspace.draft?.funds ?? []).indices,id:\.self) { i in VStack(alignment:.leading, spacing: 10) {
            Text("Fenced item \(i + 1)").font(.headline)
            reviewedField("Fund name","funds.\(i).name",fundText(i,\.name))
            reviewedAccountPicker("funds.\(i).account",fundText(i,\.account))
            reviewedField("Amount","funds.\(i).amount",fundField(i,\.amount,read:{ $0 ?? "" },write:{ $0 }))
            reviewedField("Restriction / designation","funds.\(i).restriction",fundText(i,\.restriction))
            Button("Remove fenced item",role:.destructive) { removeFund(i) }
            Divider()
        }.id(EntryTarget.fund(i)) }
        Toggle("I confirmed all Fenced Money. If none is listed, none applies.",isOn:flag(\.fundsReviewed))
    }.padding(10) } }
    var obligations: some View { GroupBox("Outstanding Obligations") { VStack(alignment:.leading,spacing:12) {
        ForEach((workspace.draft?.obligations ?? []).indices,id:\.self) { i in VStack {
            reviewedField("Payee / bill","obligations.\(i).name",Binding(get:{workspace.draft?.obligations[i].name ?? ""},set:{workspace.draft?.obligations[i].name=$0}));reviewedField("Amount","obligations.\(i).amount",Binding(get:{workspace.draft?.obligations[i].amount ?? ""},set:{workspace.draft?.obligations[i].amount=$0}));reviewedField("Due date (YYYY-MM-DD)","obligations.\(i).dueDate",Binding(get:{workspace.draft?.obligations[i].dueDate ?? ""},set:{workspace.draft?.obligations[i].dueDate=$0}));reviewedField("Note","obligations.\(i).note",Binding(get:{workspace.draft?.obligations[i].note ?? ""},set:{workspace.draft?.obligations[i].note=$0}));Button("Remove obligation",role:.destructive) { clearCollectionReviews("obligations");workspace.draft?.obligations.remove(at:i) }
        } }
        Button("Add obligation") { clearCollectionReviews("obligations");workspace.draft?.obligations.append(TreasuryObligation()) };Toggle("I confirmed all Outstanding Obligations. If none are listed, none applies.",isOn:flag(\.obligationsReviewed))
    }.padding(10) } }
    var workflow: some View { VStack(alignment:.leading,spacing:10) {
        if let r=workspace.selected {
            if model.user?.role == "owner" && r.status == "draft" && r.preparerUserId != model.user?.id {Button("Prepare this report as WM"){workspace.selectedPreparer = model.user?.id ?? 0; confirmingAssignment = true}.buttonStyle(.borderedProminent)}
            if model.user?.can("treasury.prepare") == true && r.status == "draft" && r.preparerUserId == model.user?.id {
                if workspace.dirty {
                    Text("Save corrections to refresh the signing checklist.").font(.callout).foregroundStyle(.secondary)
                } else if let calculation = r.calculation, !calculation.ready {
                    Text("Signing checklist").font(.headline)
                    ForEach(Array(calculation.issues.enumerated()), id: \.offset) { _, item in
                        Label(item, systemImage: "exclamationmark.circle").font(.callout).fixedSize(horizontal: false, vertical: true)
                    }
                } else {
                    Text("Use your saved signature to sign the finalized report. The PDF preview is optional.").font(.caption).foregroundStyle(.secondary)
                }
                if model.user?.hasSignature == false { Text("Create a signature in Signature Profile before signing this report.").font(.callout).foregroundStyle(.secondary) }
                Button("Sign and finalize report") {
                    if workspace.dirty || r.calculation?.ready != false { pendingWorkflowAction = "preparer-attest" }
                }
                    .buttonStyle(.borderedProminent)
                    .disabled(workspace.saving || model.user?.hasSignature == false || (!workspace.dirty && r.calculation?.ready == false))
            }
            if r.status == "ready_for_distribution" && ["owner","secretary"].contains(model.user?.role ?? "") { Button("Mark as distributed") { pendingWorkflowAction = "mark-distributed" } }
        }
    } }
}
