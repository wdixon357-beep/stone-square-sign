import AppKit
import SwiftUI

// MARK: - Shared assistant contract

indirect enum AssistantJSON: Codable, Equatable {
    case object([String: AssistantJSON]), array([AssistantJSON]), string(String), number(Double), bool(Bool), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode([String: AssistantJSON].self) { self = .object(v) }
        else { self = .array(try c.decode([AssistantJSON].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
    var formatted: String {
        let encoder = JSONEncoder(); encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? String(decoding: encoder.encode(displayValue()), as: UTF8.self)) ?? "Unavailable"
    }

    private func displayValue(key: String? = nil) -> AssistantJSON {
        switch self {
        case .object(let values):
            return .object(Dictionary(uniqueKeysWithValues: values.map { ($0.key, $0.value.displayValue(key: $0.key)) }))
        case .array(let values):
            return .array(values.map { $0.displayValue(key: key) })
        case .string(let value):
            if value.range(of: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$"#, options: .regularExpression) != nil {
                let time = LodgeDateTime.display(value, format: "EEE, MMM d, yyyy h:mm:ss.SSS a z", fallback: "Timestamp unavailable")
                return .string(time)
            }
            let clockKeys = ["start", "end", "time", "starttime", "endtime", "eventtime", "openingtime", "closingtime", "scheduledtime"]
            if let key, clockKeys.contains(key.lowercased().replacingOccurrences(of: "_", with: "")) {
                return .string(LodgeDateTime.displayFreeFormClock(value))
            }
            return self
        default: return self
        }
    }
}

func assistantStatusLabel(_ status: String) -> String {
    switch status {
    case "awaiting_master_attestation": return "Awaiting your Master review"
    case "awaiting_preparer": return "Awaiting the preparing officer"
    case "personal": return "Your own review required"
    case "completed_personally": return "Completed in owner session"
    case "authorized": return "Authorized through Muse, awaiting execution"
    case "uncertain": return "Outcome needs verification"
    default: return status.replacingOccurrences(of: "_", with: " ").capitalized
    }
}

struct AssistantIdentity: Decodable, Identifiable {
    let id: String
    let name: String
    let enabled: Bool
    let expiresAt: String?
    let permissions: [String]
    let createdAt: String?
    let updatedAt: String?
    let commandExecution: Bool?
    let signatureExecution: Bool?
}
func assistantRemainingAccessDays(_ expiresAt: String?, now: Date = Date()) -> Int {
    guard let expiresAt else { return 7 }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var expiry = formatter.date(from: expiresAt)
    if expiry == nil { formatter.formatOptions = [.withInternetDateTime]; expiry = formatter.date(from: expiresAt) }
    guard let expiry, expiry > now else { return 7 }
    return min(365, max(1, Int(ceil(expiry.timeIntervalSince(now) / 86400))))
}
struct AssistantCapability: Decodable, Identifiable {
    let id: String
    let label: String
    let group: String
    let mode: String
    let description: String
    let effects: [String]
    var canGrant: Bool { mode == "standing" || mode == "approval" }
    var supportsSignatureInstruction: Bool {
        ["documents.sign", "owner.minutes-preparer", "owner.minutes-master", "owner.treasury-attest", "owner.dispensation-sign"].contains(id)
    }
    var modeLabel: String {
        switch mode {
        case "standing": return "Granted preparation and reading"
        case "approval": return "Your approval for each change"
        case "personal": return "Owner review"
        default: return "Unavailable to the connector"
        }
    }
}
struct AssistantNavigation: Decodable {
    let section: String
    let recordId: String?
    var buildingDecision: AssistantBuildingDecisionReview? = nil
    var buildingSubmission: AssistantBuildingSubmissionReview? = nil
    private enum CodingKeys: String, CodingKey { case section, recordId }
}

struct AssistantBuildingSubmissionReview: Equatable {
    struct Slot: Equatable {
        let date: String
        let start: String
        let end: String
    }

    let requestID: String
    let submissionID: String
    let bookings: [Slot]
    let spaces: [String]
    let bathroomAccess: Bool?
    let phone: String
    let details: String

    init?(requestID: String, body: AssistantJSON?) {
        guard case .object(let values) = body,
              Set(values.keys).isSubset(of: ["submissionId", "bookings", "spaces", "bathroomAccess", "phone", "purpose"]),
              case .string(let submissionID) = values["submissionId"], UUID(uuidString: submissionID) != nil,
              case .array(let slots) = values["bookings"], (1...12).contains(slots.count),
              case .array(let proposedSpaces) = values["spaces"], !proposedSpaces.isEmpty,
              case .string(let phone) = values["phone"], phone.utf16.count <= 40,
              case .string(let details) = values["purpose"], details.utf16.count <= 1000 else { return nil }
        var bookings: [Slot] = []
        for slot in slots {
            guard case .object(let fields) = slot, Set(fields.keys) == ["date", "start", "end"],
                  case .string(let date) = fields["date"],
                  case .string(let start) = fields["start"], LodgeDateTime.canonicalClock(start) == start,
                  case .string(let end) = fields["end"], LodgeDateTime.canonicalClock(end) == end else { return nil }
            bookings.append(Slot(date: date, start: start, end: end))
        }
        var spaces: [String] = []
        for space in proposedSpaces {
            guard case .string(let value) = space, !spaces.contains(value) else { return nil }
            spaces.append(value)
        }
        let bathroomAccess: Bool?
        if spaces == ["Front yard"] {
            guard case .bool(let value) = values["bathroomAccess"] else { return nil }
            bathroomAccess = value
        } else {
            guard values["bathroomAccess"] == nil else { return nil }
            bathroomAccess = nil
        }
        self.requestID = requestID; self.submissionID = submissionID; self.bookings = bookings; self.spaces = spaces
        self.bathroomAccess = bathroomAccess; self.phone = phone; self.details = details
    }
}

struct AssistantBuildingDecisionReview: Equatable {
    let recordID: String
    let revision: String
    let decision: String
    let note: String
    let authorization: [String: String]?

    init?(recordID: String, body: AssistantJSON?) {
        guard case .object(let values) = body,
              Set(values.keys).isSubset(of: ["decision", "note", "revision", "authorization"]),
              case .string(let decision) = values["decision"],
              ["approved", "denied"].contains(decision) else { return nil }
        let revision: String
        switch values["revision"] {
        case .string(let value) where !value.isEmpty && value.utf8.count <= 512: revision = value
        case .number(let value) where value >= 0 && value <= 9_007_199_254_740_991 && value.rounded() == value:
            revision = String(Int64(value))
        default: return nil
        }
        let note: String
        switch values["note"] {
        case .none: note = ""
        case .string(let value) where value.count <= 3000: note = value
        default: return nil
        }
        guard decision != "denied" || !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let authorization: [String: String]?
        switch values["authorization"] {
        case .none, .null: authorization = nil
        case .object(let fields) where decision == "approved":
            var parsed: [String: String] = [:]
            for (key, field) in fields {
                guard ["date", "record", "fee", "insurance", "conditions"].contains(key),
                      case .string(let value) = field else { return nil }
                parsed[key] = value
            }
            authorization = parsed
        default: return nil
        }
        self.recordID = recordID; self.revision = revision; self.decision = decision; self.note = note
        self.authorization = authorization
    }
}
struct AssistantRequest: Decodable, Identifiable {
    let id: String
    let actionId: String
    let title: String
    let method: String
    let path: String
    let body: AssistantJSON?
    let files: [AssistantJSON]?
    let mode: String?
    let status: String
    let fingerprint: String
    let createdAt: String?
    let expiresAt: String?
    let decidedAt: String?
    let decisionNote: String?
    let effects: [String]
    let navigation: AssistantNavigation?
    let receipt: AssistantJSON?
    let authorization: AssistantJSON?

    var hasCurrentExpiry: Bool {
        guard let expiresAt else { return true }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let expiry = formatter.date(from: expiresAt) { return expiry > Date() }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: expiresAt).map { $0 > Date() } ?? false
    }
}
struct AssistantAttestation: Decodable, Identifiable {
    let id: String
    let kind: String
    let recordId: String?
    let title: String
    let status: String
    let section: String
    let actionLabel: String
    let attestationText: String
    let consentTextSource: String?
    let reviewGuidance: String?
    let effects: [String]
    let revision: AssistantJSON?
    let requestId: String?
    let ready: Bool
    let reason: String?
}
struct AssistantWorkspacePayload: Decodable {
    let assistant: AssistantIdentity?
    let capabilities: [AssistantCapability]
    let requests: [AssistantRequest]
    let attestations: [AssistantAttestation]
    let activity: [AssistantJSON]
}
private struct AssistantAccessPayload: Decodable { let assistant: AssistantIdentity }
private struct AssistantTokenPayload: Decodable { let assistant: AssistantIdentity; let token: String }
private struct AssistantRequestPayload: Decodable { let request: AssistantRequest }
private struct AssistantAttestationsPayload: Decodable { let attestations: [AssistantAttestation] }
private struct AssistantOK: Decodable { let ok: Bool }
struct IssuedAssistantToken: Identifiable { let id = UUID(); let value: String }

// Every result belongs to one authenticated account, service and operation. In
// particular, a late token response cannot populate another account's sheet.
@MainActor final class AssistantWorkspace: ObservableObject {
    @Published private(set) var assistant: AssistantIdentity?
    @Published private(set) var capabilities: [AssistantCapability] = []
    @Published private(set) var requests: [AssistantRequest] = []
    @Published private(set) var attestations: [AssistantAttestation] = []
    @Published private(set) var activity: [AssistantJSON] = []
    @Published private(set) var busy = false
    @Published private(set) var loaded = false
    @Published private(set) var revision = 0
    @Published var message = ""
    @Published var issuedToken: IssuedAssistantToken?
    @Published var selectedRequest: AssistantRequest?
    @Published var accessName = "Muse"
    @Published var accessPermissions: Set<String> = []
    @Published var accessDays = 7
    @Published var accessEnabled = true
    @Published var accessCommandExecution = false
    @Published var accessSignatureExecution = false
    private var savedAccessName = "Muse"
    private var savedAccessPermissions: Set<String> = []
    private var savedAccessDays = 7
    private var savedAccessEnabled = true
    private var savedAccessCommandExecution = false
    private var savedAccessSignatureExecution = false
    var accessDirty: Bool {
        accessName != savedAccessName || accessPermissions != savedAccessPermissions
        || accessDays != savedAccessDays || accessEnabled != savedAccessEnabled
        || accessCommandExecution != savedAccessCommandExecution || accessSignatureExecution != savedAccessSignatureExecution
    }
    private weak var model: AppModel?
    private var context = ""
    private var operation: UInt64 = 0

    func configure(_ model: AppModel) {
        self.model = model
        if context != model.assistantAccountContext {
            context = model.assistantAccountContext; operation &+= 1
            assistant = nil; capabilities = []; requests = []; attestations = []; activity = []
            issuedToken = nil; selectedRequest = nil; message = ""; busy = false; loaded = false
            resetAccessForm(nil)
        }
    }
    private func begin(_ model: AppModel) -> (String, UInt64)? {
        configure(model)
        guard model.user?.role == "owner", !busy else { return nil }
        operation &+= 1; busy = true; message = ""
        return (context, operation)
    }
    private func current(_ stamp: (String, UInt64), _ model: AppModel) -> Bool {
        context == stamp.0 && operation == stamp.1 && model.assistantAccountContext == stamp.0 && model.user?.role == "owner"
    }
    private func finish(_ stamp: (String, UInt64), _ model: AppModel) {
        if current(stamp, model) { busy = false }
    }
    func leave() {
        // Ignore late presentation results. An already submitted mutation is
        // still verified from its saved state when this workspace is reopened.
        operation &+= 1; busy = false; issuedToken = nil; selectedRequest = nil
    }
    private func resetAccessForm(_ identity: AssistantIdentity?, days: Int? = nil) {
        accessName = identity?.name ?? "Muse"; accessPermissions = Set(identity?.permissions ?? [])
        accessDays = days ?? assistantRemainingAccessDays(identity?.expiresAt); accessEnabled = identity?.enabled ?? true
        accessCommandExecution = identity?.commandExecution == true; accessSignatureExecution = identity?.signatureExecution == true
        savedAccessName = accessName; savedAccessPermissions = accessPermissions
        savedAccessDays = accessDays; savedAccessEnabled = accessEnabled
        savedAccessCommandExecution = accessCommandExecution; savedAccessSignatureExecution = accessSignatureExecution
    }
    func load(_ model: AppModel, discardAccessDraft: Bool = false) async {
        guard let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        let preserveAccessDraft = accessDirty && !discardAccessDraft
        do {
            let response: AssistantWorkspacePayload = try await model.request("/api/assistant/workspace")
            guard current(stamp, model) else { return }
            assistant = response.assistant; capabilities = response.capabilities; requests = response.requests
            attestations = response.attestations; activity = response.activity; loaded = true; revision += 1
            if !preserveAccessDraft { resetAccessForm(response.assistant) }
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func save(_ model: AppModel, name: String, permissions: Set<String>, days: Int, enabled: Bool) async {
        guard (1...365).contains(days), !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            message = "Enter a name and an expiry between 1 and 365 days."; return
        }
        guard let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        do {
            let allowed = Set(capabilities.filter(\.canGrant).map(\.id))
            let body = try JSONSerialization.data(withJSONObject: ["name": name, "permissions": Array(permissions.intersection(allowed)).sorted(), "expiresInDays": days, "enabled": enabled, "commandExecution": accessCommandExecution, "signatureExecution": accessSignatureExecution])
            let response: AssistantAccessPayload = try await model.request("/api/assistant/access", method: "PUT", body: body)
            guard current(stamp, model) else { return }
            assistant = response.assistant; revision += 1; message = "Muse access saved. Create a token only when you are ready to connect it."
            resetAccessForm(response.assistant, days: days)
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func createToken(_ model: AppModel) async {
        guard !accessDirty else { message = "Save or reload your access changes before creating a token."; return }
        guard let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        issuedToken = nil
        do {
            let response: AssistantTokenPayload = try await model.request("/api/assistant/access/token", method: "POST", body: Data("{}".utf8))
            guard current(stamp, model) else { return }
            assistant = response.assistant; issuedToken = IssuedAssistantToken(value: response.token)
            message = "Token created. Connection has not been verified. Any earlier token is now invalid."
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func revoke(_ model: AppModel) async {
        guard let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        issuedToken = nil
        do {
            let _: AssistantOK = try await model.request("/api/assistant/access", method: "DELETE")
            guard current(stamp, model) else { return }
            assistant = nil; revision += 1; message = "Muse access revoked."
            resetAccessForm(nil)
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func inspect(_ request: AssistantRequest, model: AppModel) async {
        guard let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        do {
            let response: AssistantRequestPayload = try await model.request("/api/assistant/requests/\(Self.routeID(request.id))")
            guard current(stamp, model), response.request.id == request.id else { return }
            selectedRequest = response.request
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func inspectLinked(requestID: String, model: AppModel) async {
        guard MuseReviewLink.isRequestID(requestID), let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        do {
            let overview: AssistantWorkspacePayload = try await model.request("/api/assistant/workspace")
            guard current(stamp, model) else { return }
            let response: AssistantRequestPayload = try await model.request("/api/assistant/requests/\(Self.routeID(requestID))")
            guard current(stamp, model), response.request.id == requestID else { return }
            assistant = overview.assistant; capabilities = overview.capabilities; attestations = overview.attestations
            selectedRequest = response.request
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    func canApprove(_ request: AssistantRequest) -> Bool {
        assistant?.enabled == true && request.status == "pending" && (request.mode ?? capabilities.first(where: { $0.id == request.actionId })?.mode) == "approval" && request.hasCurrentExpiry
    }
    func isPersonal(_ request: AssistantRequest) -> Bool { (request.mode ?? capabilities.first(where: { $0.id == request.actionId })?.mode) == "personal" }
    private func sameReview(_ a: AssistantAttestation, _ b: AssistantAttestation) -> Bool {
        a.id == b.id && a.kind == b.kind && a.recordId == b.recordId && a.section == b.section
        && a.status == b.status && a.revision == b.revision && a.actionLabel == b.actionLabel
        && a.attestationText == b.attestationText && a.effects == b.effects && a.ready == b.ready
        && a.reason == b.reason && a.reviewGuidance == b.reviewGuidance && a.consentTextSource == b.consentTextSource
    }
    func review(_ item: AssistantAttestation, model: AppModel) async -> AssistantNavigation? {
        guard let stamp = begin(model) else { return nil }
        defer { finish(stamp, model) }
        do {
            let response: AssistantAttestationsPayload = try await model.request("/api/assistant/attestations")
            guard current(stamp, model) else { return nil }
            attestations = response.attestations
            guard let fresh = response.attestations.first(where: { $0.id == item.id }) else {
                message = "This item is no longer in your queue. Close this review to see the current work."; return nil
            }
            guard sameReview(item, fresh) else {
                message = "This record changed. Close this review and read its current wording and effects before opening it."; return nil
            }
            return AssistantNavigation(section: fresh.section, recordId: fresh.recordId)
        } catch { if current(stamp, model) { message = error.localizedDescription }; return nil }
    }
    func reviewPersonalRequest(_ request: AssistantRequest, model: AppModel) async -> AssistantNavigation? {
        guard isPersonal(request), let stamp = begin(model) else { return nil }
        defer { finish(stamp, model) }
        let reviewedItem = attestations.first(where: { $0.requestId == request.id })
        do {
            let response: AssistantRequestPayload = try await model.request("/api/assistant/requests/\(Self.routeID(request.id))")
            guard current(stamp, model) else { return nil }
            let fresh = response.request
            selectedRequest = fresh
            guard fresh.id == request.id, fresh.status == "personal", fresh.fingerprint == request.fingerprint,
                  fresh.hasCurrentExpiry, isPersonal(fresh) else {
                message = "This request changed or is no longer waiting for your personal action. Review its current receipt."; return nil
            }
            let queue: AssistantAttestationsPayload = try await model.request("/api/assistant/attestations")
            guard current(stamp, model) else { return nil }
            attestations = queue.attestations
            guard let item = queue.attestations.first(where: { $0.requestId == fresh.id }) else {
                message = "No current personal review is available for this request. Refresh My Attestations."; return nil
            }
            guard let reviewedItem, sameReview(reviewedItem, item) else {
                message = "This personal review changed. Open My Attestations and read its current wording and effects first."; return nil
            }
            var navigation = AssistantNavigation(section: item.section, recordId: item.recordId)
            if fresh.actionId == "building.decide" {
                guard item.ready, item.section == "building", let id = item.recordId, fresh.method == "POST",
                      fresh.path == "/api/building/requests/\(Self.routeID(id))/decision",
                      let decision = AssistantBuildingDecisionReview(recordID: id, body: fresh.body) else {
                    message = "This request is missing an exact building decision and revision. Review the current record in Building Requests."; return nil
                }
                navigation.buildingDecision = decision
            } else if fresh.actionId == "building.request", item.ready, item.section == "building", item.recordId == nil,
                      fresh.method == "POST", fresh.path == "/api/building/requests", fresh.receipt == nil || fresh.receipt == .null {
                navigation.buildingSubmission = AssistantBuildingSubmissionReview(requestID: fresh.id, body: fresh.body)
            }
            return navigation
        } catch { if current(stamp, model) { message = error.localizedDescription }; return nil }
    }
    func decide(_ request: AssistantRequest, decision: String, note: String, model: AppModel) async {
        guard decision == "decline" || (decision == "approve" && canApprove(request)) else {
            message = "This action requires your review in its own workspace."; return
        }
        guard ["pending", "personal", "authorized"].contains(request.status), let stamp = begin(model) else { return }
        defer { finish(stamp, model) }
        do {
            let body = try JSONSerialization.data(withJSONObject: ["decision": decision, "fingerprint": request.fingerprint, "note": note])
            let response: AssistantRequestPayload = try await model.request("/api/assistant/requests/\(Self.routeID(request.id))/decision", method: "POST", body: body)
            guard current(stamp, model) else { return }
            selectedRequest = response.request
            if let index = requests.firstIndex(where: { $0.id == request.id }) { requests[index] = response.request }
            message = decision == "approve" ? "This exact change was approved. Check its execution receipt before treating it as complete." : "Request declined."
        } catch { if current(stamp, model) { message = error.localizedDescription } }
    }
    static func routeID(_ id: String) -> String { id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? "" }
}

// MARK: - Native views

struct AssistantCorrespondenceRecordsPayload: Decodable { let drafts: [CorrespondenceRecord] }

struct MuseAssistantView: View {
    @EnvironmentObject private var model: AppModel
    @ObservedObject var workspace: AssistantWorkspace
    let openReview: (AssistantNavigation) -> Void
    @State private var confirmingToken = false
    @State private var confirmingRevoke = false
    @State private var confirmingRefresh = false

    var body: some View {
        VStack(spacing: 0) {
            NativeWorkspaceHeader(title: "Muse Assistant", subtitle: "Choose Muse's access and review proposed changes", symbol: "person.badge.key.fill") {
                Button("Refresh", systemImage: "arrow.clockwise") {
                    if workspace.accessDirty { confirmingRefresh = true }
                    else { Task { await workspace.load(model) } }
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("Choose whether Muse may carry out granted changes and supported signatures when you explicitly instruct it. Each action records Muse as the executor under your saved delegation. Other officers' authority and document checks still apply.")
                        .fixedSize(horizontal: false, vertical: true)
                    accessForm
                    if let assistant = workspace.assistant {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Connection").font(.title3.weight(.semibold))
                            Text("Access \(assistant.enabled ? "enabled" : "disabled"). Expires \(LodgeDateTime.display(assistant.expiresAt)).")
                            Text("Creating a token configures access. It does not establish that Muse is connected.").font(.callout).foregroundStyle(.secondary)
                            ViewThatFits(in: .horizontal) {
                                HStack { tokenButton; revokeButton }
                                VStack(alignment: .leading) { tokenButton; revokeButton }
                            }
                        }.assistantCard()
                    }
                    actionCatalog
                    AssistantSignatureQueue()
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Requests and receipts").font(.title3.weight(.semibold))
                        if workspace.requests.isEmpty { Text(workspace.loaded ? "No assistant requests are recorded." : "Load the workspace to see requests.").foregroundStyle(.secondary) }
                        ForEach(workspace.requests) { request in
                            Button { Task { await workspace.inspect(request, model: model) } } label: {
                                HStack { VStack(alignment: .leading, spacing: 4) { Text(request.title).fontWeight(.medium); Text(assistantStatusLabel(request.status)).font(.caption).foregroundStyle(.secondary) }; Spacer(); Image(systemName: "chevron.right") }
                            }.buttonStyle(.plain).padding(.vertical, 6)
                        }
                    }.assistantCard()
                    if !workspace.activity.isEmpty {
                        DisclosureGroup("Recent activity") {
                            ForEach(Array(workspace.activity.enumerated()), id: \.offset) { _, value in Text(value.formatted).font(.system(.caption, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6) }
                        }.assistantCard()
                    }
                }.padding(24).frame(maxWidth: 1000, alignment: .leading).frame(maxWidth: .infinity)
            }
            AssistantStatus(message: workspace.message)
        }
        .background(SignTheme.page)
        .disabled(workspace.busy)
        .task(id: model.assistantAccountContext) { await workspace.load(model) }
        .onDisappear { workspace.leave() }
        .confirmationDialog("Create a new Muse token?", isPresented: $confirmingToken) {
            Button("Create token") { Task { await workspace.createToken(model) } }
        } message: { Text("Any earlier token stops working immediately. The new token will be shown once.") }
        .confirmationDialog("Revoke Muse access?", isPresented: $confirmingRevoke) {
            Button("Revoke access", role: .destructive) { Task { await workspace.revoke(model) } }
        } message: { Text("Muse will immediately lose access. This does not alter any Lodge record.") }
        .confirmationDialog("Discard unsaved access changes?", isPresented: $confirmingRefresh) {
            Button("Discard and refresh", role: .destructive) { Task { await workspace.load(model, discardAccessDraft: true) } }
        } message: { Text("The saved access settings will replace the edits in this form.") }
        .sheet(item: $workspace.issuedToken) { token in AssistantTokenSheet(token: token.value, close: { workspace.issuedToken = nil }) }
        .sheet(item: $workspace.selectedRequest) { request in
            AssistantRequestSheet(request: request, workspace: workspace, openReview: { navigation in workspace.selectedRequest = nil; openReview(navigation) })
                .environmentObject(model)
        }
    }
    private var tokenButton: some View { Button("Create or rotate token") { confirmingToken = true }.disabled(workspace.accessDirty || !workspace.accessEnabled || workspace.assistant?.enabled != true) }
    private var revokeButton: some View { Button("Revoke access", role: .destructive) { confirmingRevoke = true } }
    private var accessForm: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Access settings").font(.title3.weight(.semibold))
            TextField("Assistant name", text: $workspace.accessName).textFieldStyle(.roundedBorder)
            Toggle("Enable Muse access", isOn: $workspace.accessEnabled)
            HStack {
                Text("Access duration in days")
                TextField("Days", value: $workspace.accessDays, format: .number)
                    .textFieldStyle(.roundedBorder).frame(width: 80)
                    .accessibilityLabel("Access duration in days")
                Stepper("Adjust access duration", value: $workspace.accessDays, in: 1...365).labelsHidden()
            }
            Text("The duration starts with your remaining access time. Saving renews access for the displayed number of days.").font(.caption).foregroundStyle(.secondary)
            Divider()
            Text("Act on my instructions").font(.headline)
            Toggle("Carry out granted changes when I instruct Muse", isOn: $workspace.accessCommandExecution)
            Text("Muse can execute an exact change under your saved delegation without another Dashboard approval. When this is off, each change still needs your approval here.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Toggle("Apply my saved signature when I instruct Muse to sign", isOn: $workspace.accessSignatureExecution)
            Text("Covers dispensations assigned to you, official dispensation creation, minutes you prepared, your Master attestation, and treasury reports assigned to you. Each instruction is tied to the exact document. It cannot supply another officer's signature or missing review evidence.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Text("Muse relays your instruction. The record identifies that source; it does not claim a separate Dashboard confirmation. These settings take effect after you save. Granted Building approvals cover eligible pending requests. Special agreements and required officer attestations remain in their existing workflows.").font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if workspace.accessDirty { Text("Access edits are not saved. Save or reload them before creating a token.").font(.callout).foregroundStyle(.secondary) }
            Button("Save access") { Task { await workspace.save(model, name: workspace.accessName, permissions: workspace.accessPermissions, days: workspace.accessDays, enabled: workspace.accessEnabled) } }
                .buttonStyle(.borderedProminent).disabled(!workspace.loaded)
        }.assistantCard()
    }
    private var actionCatalog: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Worshipful Master capabilities").font(.title3.weight(.semibold))
            ForEach(Array(Set(workspace.capabilities.map(\.group))).sorted(), id: \.self) { group in
                VStack(alignment: .leading, spacing: 12) {
                    Text(group).font(.headline)
                    ForEach(workspace.capabilities.filter { $0.group == group }) { capability in
                        VStack(alignment: .leading, spacing: 5) {
                            Toggle(capability.label, isOn: Binding(get: { workspace.accessPermissions.contains(capability.id) || (capability.supportsSignatureInstruction && workspace.assistant?.signatureExecution == true) }, set: { if $0 { workspace.accessPermissions.insert(capability.id) } else { workspace.accessPermissions.remove(capability.id) } }))
                                .disabled(!capability.canGrant)
                            Text(effectiveModeLabel(capability)).font(.caption.weight(.semibold)).foregroundStyle(capability.mode == "personal" ? SignTheme.navy : .secondary)
                            Text(effectiveDescription(capability)).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                            AssistantEffects(effects: capability.effects)
                        }.padding(.vertical, 5)
                    }
                }
                Divider()
            }
        }.assistantCard()
    }
    private func effectiveModeLabel(_ capability: AssistantCapability) -> String {
        if capability.mode == "approval" && workspace.assistant?.commandExecution == true { return "Runs on your instruction when granted" }
        if capability.supportsSignatureInstruction && workspace.assistant?.signatureExecution == true { return "Signature on your instruction" }
        if capability.id == "candidates.edit" { return "Owner Tracker interface on instruction" }
        return capability.modeLabel
    }
    private func effectiveDescription(_ capability: AssistantCapability) -> String {
        if capability.supportsSignatureInstruction && workspace.assistant?.signatureExecution == true {
            return "Muse may apply your saved signature to an eligible exact document when you instruct it. Your assigned role and all required review evidence must already be valid."
        }
        if capability.mode == "approval" && workspace.assistant?.commandExecution == true {
            return "Muse may carry out this granted change after your explicit instruction. The exact proposed change and resulting receipt remain available here."
        }
        return capability.description
    }
}

struct MyAttestationsView: View {
    @EnvironmentObject private var model: AppModel
    @ObservedObject var workspace: AssistantWorkspace
    let openReview: (AssistantNavigation) -> Void
    @State private var selected: AssistantAttestation?
    var body: some View {
        VStack(spacing: 0) {
            NativeWorkspaceHeader(title: "My Attestations", subtitle: "Your pending reviews, signatures and personal confirmations", symbol: "checkmark.seal") {
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await workspace.load(model) } }
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    Text("Open an item to review its exact statement and effects. Ordinary attestations continue in the record's normal review screen. Muse signature requests have one secure confirmation below. Opening this queue does not sign or attest anything.").fixedSize(horizontal: false, vertical: true)
                    AssistantSignatureQueue()
                    if workspace.loaded && workspace.attestations.isEmpty { ContentUnavailableView("No other pending personal reviews", systemImage: "checkmark.seal", description: Text("Record-specific reviews will appear here when they use the authenticated owner interface.")) }
                    ForEach(workspace.attestations) { item in
                        Button { selected = item } label: {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack { Text(item.title).font(.headline); Spacer(); Image(systemName: "chevron.right") }
                                Text(item.actionLabel).font(.callout)
                                Text(assistantStatusLabel(item.status)).font(.caption).foregroundStyle(.secondary)
                                if let reason = item.reason, !reason.isEmpty { Text(reason).font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
                            }.frame(maxWidth: .infinity, alignment: .leading).assistantCard()
                        }.buttonStyle(.plain)
                    }
                }.padding(24).frame(maxWidth: 1000, alignment: .leading).frame(maxWidth: .infinity)
            }
            AssistantStatus(message: workspace.message)
        }.background(SignTheme.page)
        .disabled(workspace.busy)
        .task(id: model.assistantAccountContext) { selected = nil; await workspace.load(model) }
        .onDisappear { selected = nil; workspace.leave() }
        .sheet(item: $selected) { item in
            AssistantAttestationReview(item: item, close: { selected = nil }, openReview: { _ in
                Task { if let navigation = await workspace.review(item, model: model) { selected = nil; openReview(navigation) } }
            }, message: workspace.message, busy: workspace.busy)
        }
    }
}

struct AssistantAttestationReview: View {
    let item: AssistantAttestation
    let close: () -> Void
    let openReview: (AssistantNavigation) -> Void
    var message = ""
    var busy = false
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack { Text(item.title).font(.title2.weight(.semibold)); Spacer(); Button("Close", action: close) }
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(item.actionLabel).font(.headline)
                    if let guidance = item.reviewGuidance { Text(guidance).font(.callout).foregroundStyle(.secondary) }
                    if item.consentTextSource == "existing_action_label" { Text("Action to review").font(.caption.weight(.semibold)).foregroundStyle(.secondary) }
                    Text(item.attestationText.isEmpty ? "Review the current record and its required confirmation in the next screen." : item.attestationText).textSelection(.enabled)
                    AssistantEffects(effects: item.effects)
                    if let reason = item.reason { Text(reason).foregroundStyle(.orange) }
                    if let revision = item.revision { Text("Reviewed revision: \(revision.formatted)").font(.caption).foregroundStyle(.secondary) }
                    Text("The current document and preview load in its normal workspace. If anything has changed, review it again. Follow the required owner review and confirmation for this record.").font(.callout).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            AssistantStatus(message: message)
            Button("Open review") { openReview(AssistantNavigation(section: item.section, recordId: item.recordId)) }.buttonStyle(.borderedProminent).disabled(busy)
        }.padding(24).frame(minWidth: 500, idealWidth: 650, minHeight: 390, idealHeight: 520)
    }
}

struct MuseLinkedReviewSheet: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var requestWorkspace = AssistantWorkspace()
    @StateObject private var signatureWorkspace = AssistantSignatureWorkspace()
    @State private var loading = true
    let link: MuseReviewLink
    let openReview: (AssistantNavigation) -> Void

    var body: some View {
        Group {
            if link.kind == .signature, signatureWorkspace.selected != nil {
                AssistantSignatureConfirmation(workspace: signatureWorkspace, close: { dismiss() })
            } else if link.kind == .review, let request = requestWorkspace.selectedRequest {
                AssistantRequestSheet(request: request, workspace: requestWorkspace, openReview: { navigation in
                    dismiss()
                    openReview(navigation)
                }, close: { dismiss() })
            } else {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Muse request review").font(.title2.weight(.semibold))
                        Spacer()
                        Button("Close") { dismiss() }
                    }
                    if loading {
                        ProgressView("Opening your saved request…")
                    } else {
                        let message = link.kind == .signature ? signatureWorkspace.message : requestWorkspace.message
                        Text(message.isEmpty ? "The request is unavailable for this account." : message)
                    }
                }
                .padding(24).frame(minWidth: 450, minHeight: 160)
            }
        }
        .task {
            switch link.kind {
            case .review: await requestWorkspace.inspectLinked(requestID: link.requestID, model: model)
            case .signature: await signatureWorkspace.inspectLinked(requestID: link.requestID, model: model)
            }
            loading = false
        }
        .onChange(of: model.assistantAccountContext) { _, _ in
            requestWorkspace.leave(); signatureWorkspace.leave(); dismiss()
        }
        .onDisappear { requestWorkspace.leave(); signatureWorkspace.leave() }
    }
}

private struct AssistantRequestSheet: View {
    @EnvironmentObject private var model: AppModel
    let request: AssistantRequest
    private var currentRequest: AssistantRequest { workspace.selectedRequest ?? request }
    @ObservedObject var workspace: AssistantWorkspace
    let openReview: (AssistantNavigation) -> Void
    var close: (() -> Void)? = nil
    @State private var note = ""
    @State private var confirmingApproval = false
    @State private var showingExactChange = true
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack { Text(currentRequest.title).font(.title2.weight(.semibold)); Spacer(); Button("Close") { workspace.selectedRequest = nil; close?() } }
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Status: \(assistantStatusLabel(currentRequest.status))").font(.headline)
                    AssistantEffects(effects: currentRequest.effects)
                    if workspace.isPersonal(currentRequest) { Text("This queue item opens the owner interface. Follow the required owner review and confirmation for this record. Supported signatures can also use a separate document-specific Muse request under your saved signature setting.").fontWeight(.semibold) }
                    Text("Expires \(LodgeDateTime.display(currentRequest.expiresAt))").font(.caption).foregroundStyle(.secondary)
                    DisclosureGroup("Exact proposed change", isExpanded: $showingExactChange) {
                        Text("\(currentRequest.method) \(currentRequest.path)").font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                        if let files = currentRequest.files, !files.isEmpty { Text("Files and retained digests").font(.caption.weight(.semibold)); ForEach(Array(files.enumerated()), id: \.offset) { _, file in Text(file.formatted).font(.system(.caption, design: .monospaced)).textSelection(.enabled) } }
                        if let body = currentRequest.body { Text(body.formatted).font(.system(.caption, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                    }
                    if let receipt = currentRequest.receipt { Text("Execution receipt").font(.headline); Text(receipt.formatted).font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                    if let authorization = currentRequest.authorization { Text("Authorization record").font(.headline); Text(authorization.formatted).font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                    if let decisionNote = currentRequest.decisionNote, !decisionNote.isEmpty { Text(decisionNote) }
                    if ["pending", "personal", "authorized"].contains(currentRequest.status) { TextField("Decision note (optional)", text: $note, axis: .vertical).textFieldStyle(.roundedBorder) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            ViewThatFits(in: .horizontal) {
                HStack { decisionButtons }
                VStack(alignment: .leading) { decisionButtons }
            }
            AssistantStatus(message: workspace.message)
        }.padding(24).frame(minWidth: 510, idealWidth: 690, minHeight: 440, idealHeight: 600).disabled(workspace.busy)
        .confirmationDialog("Approve this exact change?", isPresented: $confirmingApproval) {
            Button("Approve change") { Task { await workspace.decide(currentRequest, decision: "approve", note: note, model: model) } }
        } message: { Text("This permits one execution of the displayed change before it expires. Verify its receipt afterward. It does not grant a signature or personal attestation.") }
    }
    @ViewBuilder private var decisionButtons: some View {
        if workspace.canApprove(currentRequest) { Button("Approve change") { confirmingApproval = true }.buttonStyle(.borderedProminent) }
        if let navigation = currentRequest.navigation,
           !workspace.isPersonal(currentRequest) || (currentRequest.status == "personal" && currentRequest.hasCurrentExpiry) {
            Button("Open review") {
                if workspace.isPersonal(currentRequest) {
                    Task { if let currentNavigation = await workspace.reviewPersonalRequest(currentRequest, model: model) { openReview(currentNavigation) } }
                } else { openReview(navigation) }
            }
        }
        if ["pending", "personal", "authorized"].contains(currentRequest.status) { Button("Decline", role: .destructive) { Task { await workspace.decide(currentRequest, decision: "decline", note: note, model: model) } } }
    }
}
private struct AssistantTokenSheet: View {
    let token: String
    let close: () -> Void
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Muse connection token").font(.title2.weight(.semibold))
            Text("This token is shown once. Confirm Muse supports remote MCP with Streamable HTTP and Bearer authentication, then enter it only in secure connection setup. Anyone holding it can use the access you granted until expiry or revocation.").fixedSize(horizontal: false, vertical: true)
            Text("MCP address: https://stone-square-sign.onrender.com/api/assistant/mcp").font(.callout).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            SecureField("Token", text: .constant(token)).textFieldStyle(.roundedBorder)
            HStack {
                Button(copied ? "Copied" : "Copy token") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(token, forType: .string); copied = true }
                Spacer(); Button("Done", action: close).buttonStyle(.borderedProminent)
            }
        }.padding(24).frame(width: 540)
    }
}
struct AssistantEffects: View {
    let effects: [String]
    var body: some View {
        if !effects.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(effects.enumerated()), id: \.offset) { _, effect in Label(effect, systemImage: "arrow.turn.down.right").font(.caption).fixedSize(horizontal: false, vertical: true) }
            }
        }
    }
}
private struct AssistantStatus: View {
    let message: String
    var body: some View {
        if !message.isEmpty { Text(message).font(.callout).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(14).background(.bar) }
    }
}
extension View {
    func assistantCard() -> some View {
        padding(18).background(SignTheme.surface, in: RoundedRectangle(cornerRadius: 12)).overlay { RoundedRectangle(cornerRadius: 12).stroke(SignTheme.cardLine) }
    }
}
