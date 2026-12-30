import AppKit
import Foundation
import CryptoKit

import LocalAuthentication
import Security

/// The hosted service. This used to default to localhost, which only worked while a
/// server happened to be running on this Mac and left the app dead for everyone else.
let defaultServerAddress = "https://stone-square-sign.onrender.com"

enum ClientError: LocalizedError {
    case invalidServer
    case invalidResponse
    case server(String)
    case rejected(String)
    case conflict(String)
    case unauthorized(String)
    case serviceUpdateRequired(String)

    var errorDescription: String? {
        switch self {
        case .invalidServer: return "Enter a valid signing service address."
        case .invalidResponse: return "The signing service returned an invalid response."
        case .server(let message), .rejected(let message), .conflict(let message), .unauthorized(let message), .serviceUpdateRequired(let message): return message
        }
    }
}

enum ReliabilityPresentation { case foreground, background }
enum ReliableCancellationPolicy { case reportFailure, supersededMinutesPreview, supersededTreasuryPreview, supersededAgendaPreview }

struct ReliabilityNotice: Identifiable {
    let id = UUID()
    let title: String
    let message: String
    let recovered: Bool
    var path: String? = nil
    var background = false
    var requestKey: String? = nil
    var retryReference: String? = nil
}

@MainActor
final class ReliabilityCenter: ObservableObject {
    static let shared = ReliabilityCenter()
    @Published var notice: ReliabilityNotice?
    private var dismissal: Task<Void, Never>?
    private struct Failure {
        var notice: ReliabilityNotice
        var references: Set<String>
        let reference: String
        var backgroundNetworkReference: String?
        var dismissed = false
        let order: Int
    }
    private var failures: [String: Failure] = [:]
    private var sequence = 0
    private var activeContext: String?
    private var sessionScoped = false
    private var contextEpoch = 0

    func resetSession(context: String?) {
        dismissal?.cancel()
        failures.removeAll(); notice = nil
        activeContext = context; sessionScoped = true; contextEpoch += 1
    }
    func begin(context: String) -> Int? {
        if sessionScoped { return activeContext == context ? contextEpoch : nil }
        if activeContext != context {
            dismissal?.cancel(); failures.removeAll(); notice = nil
            activeContext = context; contextEpoch += 1
        }
        return contextEpoch
    }
    func isCurrent(context: String, epoch: Int?) -> Bool {
        epoch != nil && activeContext == context && contextEpoch == epoch
    }

    static func area(for path: String?) -> String {
        let path = path?.split(separator: "?").first.map(String.init) ?? ""
        switch path {
        case "/api/building/alerts": return "Building Request reminders"
        case "/api/minutes/review-alerts", "/api/minutes/completion-alerts": return "Meeting Minutes reminders"
        case "/api/treasury/alerts": return "Treasurer Report reminders"
        case "/api/activity/heartbeat", "/api/activity/interaction": return "Activity tracking"
        default:
            if path.hasPrefix("/api/building") { return "Building Requests" }
            if path.hasPrefix("/api/minutes") { return "Meeting Minutes" }
            if path.hasPrefix("/api/treasury") { return "Treasurer Reports" }
            if path.hasPrefix("/api/agendas") { return "Agenda Creator" }
            if path.hasPrefix("/api/check-orders") { return "Check Orders" }
            return "Dashboard"
        }
    }
    static func presentation(for path: String, requested: ReliabilityPresentation) -> ReliabilityPresentation {
        let endpoint = path.split(separator: "?").first.map(String.init) ?? path
        // Timer heartbeats and passive interaction telemetry are not failed
        // document actions, even if a caller leaves the default presentation.
        return ["/api/activity/heartbeat", "/api/activity/interaction"].contains(endpoint) ? .background : requested
    }
    private func key(path: String?, method: String, reference: String?) -> String? {
        if let path { return "\(method.uppercased()) \(path.split(separator: "?").first.map(String.init) ?? path)" }
        return reference.map { "incident \($0)" }
    }
    private func showNextFailure() {
        notice = failures.values.filter { !$0.dismissed }.sorted {
            if $0.notice.background != $1.notice.background { return !$0.notice.background }
            return $0.order < $1.order
        }.first?.notice
    }

    func retrying(reference: String, path: String? = nil, method: String = "GET", presentation: ReliabilityPresentation = .foreground) {
        let background = presentation == .background
        let requestKey = key(path: path, method: method, reference: reference)
        // A passive poll must not replace an outstanding action failure or keep
        // reopening a reminder outage that the user has already dismissed.
        if background, requestKey.flatMap({ failures[$0] }) != nil { return }
        if background, let notice, !notice.recovered { return }
        dismissal?.cancel()
        notice = ReliabilityNotice(
            title: background ? "Refreshing \(Self.area(for: path))" : "Oops, something went wrong.",
            message: "The dashboard is reconnecting now. Incident \(reference).", recovered: false,
            path: path, background: background, requestKey: requestKey, retryReference: reference)
    }

    func cancelRetry(reference: String?) {
        guard let reference, notice?.retryReference == reference else { return }
        showNextFailure()
    }

    func backgroundNetworkReference(path: String, method: String) -> String? {
        guard let requestKey = key(path: path, method: method, reference: nil) else { return nil }
        return failures[requestKey]?.backgroundNetworkReference
    }

    func failed(reference: String, queued: Bool = false, path: String? = nil, method: String = "GET",
                presentation: ReliabilityPresentation = .foreground, networkFailure: Bool = false, relatedReferences: Set<String> = []) {
        let background = presentation == .background
        let requestKey = key(path: path, method: method, reference: reference)!
        if background, var previous = failures[requestKey] {
            previous.references.insert(reference)
            previous.references.formUnion(relatedReferences)
            if networkFailure { previous.backgroundNetworkReference = reference }
            failures[requestKey] = previous
            return
        }
        dismissal?.cancel()
        let detail = queued
            ? "The incident is saved on this Mac and will be reported when the connection returns."
            : "The incident was recorded. The hosted monitor checks the service again within 30 minutes."
        let failureNotice = ReliabilityNotice(
            title: background ? "\(Self.area(for: path)) could not refresh." : "This action could not be completed.",
            message: "\(background ? "Previously loaded information is retained. " : "")Incident \(reference). \(detail)", recovered: false,
            path: path, background: background, requestKey: requestKey)
        var references = failures[requestKey]?.references ?? []
        references.insert(reference)
        references.formUnion(relatedReferences)
        sequence += 1
        let networkReference = background && networkFailure ? reference : failures[requestKey]?.backgroundNetworkReference
        failures[requestKey] = Failure(notice: failureNotice, references: references, reference: reference,
                                       backgroundNetworkReference: networkReference, order: sequence)
        if !background || notice == nil || notice?.recovered == true || notice?.requestKey == requestKey {
            notice = failureNotice
        }
    }

    func reportRecorded(reference: String, path: String, method: String, context: String, epoch: Int?) {
        guard isCurrent(context: context, epoch: epoch), let requestKey = key(path: path, method: method, reference: reference),
              var previous = failures[requestKey], previous.reference == reference else { return }
        let original = previous.notice
        let queued = "The incident is saved on this Mac and will be reported when the connection returns."
        guard original.message.contains(queued) else { return }
        let updated = ReliabilityNotice(title: original.title,
            message: original.message.replacingOccurrences(of: queued, with: "The incident was recorded. The hosted monitor checks the service again within 30 minutes."),
            recovered: false, path: original.path, background: original.background, requestKey: original.requestKey)
        previous.notice = updated; failures[requestKey] = previous
        if notice?.id == original.id { notice = updated }
    }

    @discardableResult
    func recovered(reference: String? = nil, path: String? = nil, method: String = "GET",
                   presentation: ReliabilityPresentation = .foreground, relatedReferences: Set<String> = []) -> [String] {
        guard let requestKey = key(path: path, method: method, reference: reference) else { return [] }
        let previous = failures.removeValue(forKey: requestKey)
        var references = previous?.references ?? []
        references.formUnion(relatedReferences)
        if let reference { references.insert(reference) }
        // Success on another path cannot establish recovery of this failure.
        guard notice?.requestKey == requestKey, previous?.dismissed != true else { return references.sorted() }
        dismissal?.cancel()
        let background = previous?.notice.background ?? (presentation == .background)
        let recoveredNotice = ReliabilityNotice(
            title: background ? "\(Self.area(for: path)) refreshed successfully." : "\(Self.area(for: path)) connection restored.",
            message: "\(background ? "This area refreshed successfully." : "You can continue in this area.") Incident \(reference ?? previous?.reference ?? "recorded") recovered automatically.",
            recovered: true, path: path, background: background, requestKey: requestKey)
        notice = recoveredNotice
        dismissal = Task {
            try? await Task.sleep(for: .seconds(6))
            if !Task.isCancelled, self.notice?.id == recoveredNotice.id { self.showNextFailure() }
        }
        return references.sorted()
    }

    func dismiss() {
        dismissal?.cancel()
        if let requestKey = notice?.requestKey, var failure = failures[requestKey] {
            failure.dismissed = true
            failures[requestKey] = failure
        }
        showNextFailure()
    }
}

@MainActor
enum ReliableTransport {
    private struct PendingIncident: Codable, Equatable {
        let reference: String
        let path: String
        let method: String
        let status: Int
        let state: String
        let category: String
        var context: String? = nil
    }
    private static let pendingKey = "ss22-pending-incidents-v1"
    private struct DeliveryContext {
        let session: URLSession
        let request: URLRequest
        let token: String
        let fingerprint: String
        let epoch: Int?
    }
    private static var deliveryTask: Task<Void, Never>?
    private static var scheduledDelivery: DeliveryContext?
    private static var activeDelivery: DeliveryContext?
    private static let deliveryBatchSize = 25

    static func contextFingerprint(url: URL?, token: String?) -> String? {
        guard let url, let host = url.host?.lowercased() else { return nil }
        let scheme = url.scheme?.lowercased() ?? "https"
        let origin = "\(scheme)://\(host):\(url.port ?? (scheme == "https" ? 443 : 80))"
        return SHA256.hash(data: Data("\(origin)\n\(token ?? "anonymous")".utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func permitsExpectedCancellation(_ policy: ReliableCancellationPolicy, request: URLRequest, path: String) -> Bool {
        // Only an explicitly superseded, read-only draft preview may opt out.
        // Mutation requests keep their normal failure and uncertain-outcome audit.
        let endpoint = path.split(separator: "?").first.map(String.init) ?? path
        guard request.httpMethod?.uppercased() == "POST", request.url?.path == endpoint else { return false }
        switch policy {
        case .reportFailure: return false
        case .supersededMinutesPreview: return endpoint.range(of: #"^/api/minutes/[^/?#]+/preview$"#, options: .regularExpression) != nil
        case .supersededTreasuryPreview: return endpoint.range(of: #"^/api/treasury/[^/?#]+/preview$"#, options: .regularExpression) != nil
        case .supersededAgendaPreview: return endpoint.range(of: #"^/api/agendas/[^/?#]+/preview$"#, options: .regularExpression) != nil
        }
    }

    private static func isExpectedCancellation(_ error: Error) -> Bool {
        Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled
            || ((error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCancelled)
    }

    static func perform(session: URLSession, request: URLRequest, path: String, token: String?, presentation: ReliabilityPresentation = .foreground,
                        cancellationPolicy: ReliableCancellationPolicy = .reportFailure) async throws -> (Data, HTTPURLResponse) {
        let presentation = ReliabilityCenter.presentation(for: path, requested: presentation)
        let method = request.httpMethod?.uppercased() ?? "GET"
        let mayRetry = method == "GET" || method == "HEAD"
        let expectsCancellation = permitsExpectedCancellation(cancellationPolicy, request: request, path: path)
        if expectsCancellation { try Task.checkCancellation() }
        let productionService = request.url?.host == URL(string: defaultServerAddress)?.host
        let context = contextFingerprint(url: request.url, token: token) ?? "invalid-origin"
        let epoch = ReliabilityCenter.shared.begin(context: context)
        var reference: String?
        var serverReferences: Set<String> = []
        for attempt in 1...(mayRetry ? 2 : 1) {
            do {
                if mayRetry { try Task.checkCancellation() }
                let (data, response) = try await session.data(for: request)
                if expectsCancellation { try Task.checkCancellation() }
                if mayRetry { try Task.checkCancellation() }
                guard let http = response as? HTTPURLResponse else { throw ClientError.invalidResponse }
                if (200..<300).contains(http.statusCode) {
                    let recoveredReferences = ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch)
                        ? ReliabilityCenter.shared.recovered(reference: reference, path: path, method: method,
                                                           presentation: presentation, relatedReferences: serverReferences) : []
                    if productionService {
                        for recoveredReference in recoveredReferences {
                            queue(PendingIncident(reference: recoveredReference, path: path, method: method, status: http.statusCode, state: "recovered", category: "temporary_connection", context: context))
                        }
                    }
                    if productionService { scheduleQueuedReports(session: session, request: request, token: token, epoch: epoch) }
                    return (data, http)
                }
                let payload = try? JSONDecoder().decode(APIError.self, from: data)
                let retryable = http.statusCode >= 500 || http.statusCode == 408 || http.statusCode == 429 || payload?.retryable == true
                if retryable, let serverReference = payload?.incidentReference { serverReferences.insert(serverReference) }
                reference = reference ?? payload?.incidentReference ?? newReference()
                if mayRetry && retryable && attempt == 1 {
                    if ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch) {
                        ReliabilityCenter.shared.retrying(reference: reference!, path: path, method: method, presentation: presentation)
                    }
                    try? await Task.sleep(for: .seconds(2))
                    continue
                }
                if retryable, let reference {
                    if productionService {
                        queue(PendingIncident(reference: reference, path: path, method: method, status: http.statusCode, state: "open", category: "service_response", context: context))
                    }
                    if ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch) {
                        ReliabilityCenter.shared.failed(reference: reference, queued: productionService, path: path, method: method,
                                                        presentation: presentation, relatedReferences: serverReferences)
                    }
                    if productionService {
                        scheduleQueuedReports(session: session, request: request, token: token, epoch: epoch)
                    }
                }
                return (data, http)
            } catch let client as ClientError {
                throw client
            } catch {
                // A cancelled view or polling task is not a failed read. URL
                // cancellation without task cancellation keeps its prior audit.
                if (mayRetry && Task.isCancelled) || (expectsCancellation && isExpectedCancellation(error)) {
                    if ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch) {
                        ReliabilityCenter.shared.cancelRetry(reference: reference)
                    }
                    throw CancellationError()
                }
                let current = ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch)
                let networkReference = current && presentation == .background
                    ? ReliabilityCenter.shared.backgroundNetworkReference(path: path, method: method) : nil
                reference = reference ?? networkReference ?? newReference()
                if mayRetry && attempt == 1 {
                    if ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch) {
                        ReliabilityCenter.shared.retrying(reference: reference!, path: path, method: method, presentation: presentation)
                    }
                    try? await Task.sleep(for: .seconds(2))
                    continue
                }
                if serverReferences.isEmpty, let networkReference, reference != networkReference {
                    // Another passive read may have established the same
                    // outage while this attempt waited to retry.
                    ReliabilityCenter.shared.cancelRetry(reference: reference)
                    reference = networkReference
                }
                if current {
                    ReliabilityCenter.shared.failed(reference: reference!, queued: productionService, path: path, method: method,
                                                    presentation: presentation, networkFailure: serverReferences.isEmpty,
                                                    relatedReferences: serverReferences)
                }
                if productionService {
                    queue(PendingIncident(reference: reference!, path: path, method: method, status: 0, state: "open", category: "network_error", context: context))
                    // Keep passive connection reports queued until a real
                    // response gives the worker a usable connection.
                    if presentation == .foreground {
                        scheduleQueuedReports(session: session, request: request, token: token, epoch: epoch)
                    }
                }
                throw ClientError.server("The dashboard could not connect. Incident \(reference!).")
            }
        }
        throw ClientError.invalidResponse
    }

    private static func newReference() -> String {
        "SS22-" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8).uppercased()
    }

    private static func send(session: URLSession, request: URLRequest, token: String?, incident: PendingIncident) async -> Bool {
        guard let token, let context = incident.context,
              context == contextFingerprint(url: request.url, token: token),
              let base = request.url, let url = URL(string: "/api/activity/incidents", relativeTo: base) else { return false }
        var report = URLRequest(url: url)
        report.httpMethod = "POST"
        report.timeoutInterval = 12
        report.setValue("application/json", forHTTPHeaderField: "Content-Type")
        report.setValue("mac", forHTTPHeaderField: "X-Stone-Square-Client")
        report.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        report.httpBody = try? JSONSerialization.data(withJSONObject: ["reference": incident.reference, "path": incident.path.split(separator: "?").first.map(String.init) ?? incident.path, "method": incident.method, "status": incident.status, "category": incident.category, "state": incident.state, "area": ReliabilityCenter.area(for: incident.path)])
        guard let (_, response) = try? await session.data(for: report), let http = response as? HTTPURLResponse else { return false }
        return (200..<300).contains(http.statusCode)
    }

    private static func queue(_ incident: PendingIncident) {
        var pending = queued().filter { $0.reference != incident.reference || $0.state != incident.state || $0.context != incident.context }
        pending.append(incident)
        if let data = try? JSONEncoder().encode(pending) { UserDefaults.standard.set(data, forKey: pendingKey) }
    }

    private static func queued() -> [PendingIncident] {
        guard let data = UserDefaults.standard.data(forKey: pendingKey) else { return [] }
        return (try? JSONDecoder().decode([PendingIncident].self, from: data)) ?? []
    }

    // Auditing must never delay an already completed user request or sign-in.
    // One worker owns delivery across requests, and only a genuine request can
    // restart a failed pass. There is no timer polling an unavailable service.
    private static func scheduleQueuedReports(session: URLSession, request: URLRequest, token: String?, epoch: Int?) {
        guard let token, let context = contextFingerprint(url: request.url, token: token),
              ReliabilityCenter.shared.isCurrent(context: context, epoch: epoch) else { return }
        // Requests arriving during the same flight need no additional pass:
        // new entries are picked up by its next batch, while a failed pass
        // waits for a later genuine request instead of immediately retrying.
        if let active = activeDelivery, active.fingerprint == context, active.epoch == epoch { return }
        scheduledDelivery = DeliveryContext(session: session, request: request, token: token, fingerprint: context, epoch: epoch)
        guard deliveryTask == nil else { return }
        deliveryTask = Task {
            defer { activeDelivery = nil; deliveryTask = nil }
            while let delivery = scheduledDelivery {
                scheduledDelivery = nil
                guard ReliabilityCenter.shared.isCurrent(context: delivery.fingerprint, epoch: delivery.epoch) else { continue }
                activeDelivery = delivery
                let hasMore = await flushQueuedReportBatch(delivery)
                activeDelivery = nil
                if hasMore, scheduledDelivery == nil,
                   ReliabilityCenter.shared.isCurrent(context: delivery.fingerprint, epoch: delivery.epoch) {
                    scheduledDelivery = delivery
                }
                await Task.yield()
            }
        }
    }

    private static func flushQueuedReportBatch(_ delivery: DeliveryContext) async -> Bool {
        // Unknown legacy and other-account entries remain quarantined, intact.
        let batch = Array(queued().filter { $0.context == delivery.fingerprint }.prefix(deliveryBatchSize))
        for incident in batch {
            guard !Task.isCancelled,
                  ReliabilityCenter.shared.isCurrent(context: delivery.fingerprint, epoch: delivery.epoch) else { return false }
            guard await send(session: delivery.session, request: delivery.request, token: delivery.token, incident: incident) else { return false }
            // Persist each acknowledgment before the next network operation.
            // Exact equality protects a newer replacement queued during await.
            let remaining = queued().filter { $0 != incident }
            if let data = try? JSONEncoder().encode(remaining) { UserDefaults.standard.set(data, forKey: pendingKey) }
            if incident.state == "open" {
                ReliabilityCenter.shared.reportRecorded(reference: incident.reference, path: incident.path, method: incident.method,
                                                       context: delivery.fingerprint, epoch: delivery.epoch)
            }
        }
        return !batch.isEmpty && queued().contains { $0.context == delivery.fingerprint }
    }

}

private struct TrackerHandoffResponse: Decodable {
    let url: String
}

enum TokenStore {
    private static var fileURL: URL? {
        guard let applicationSupport = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first else { return nil }
        let directory = applicationSupport.appendingPathComponent("Stone Square Sign", isDirectory: true)
        try? FileManager.default.createDirectory(
            at: directory,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        return directory.appendingPathComponent("session", isDirectory: false)
    }

    static func save(_ token: String) {
        guard let fileURL else { return }
        try? Data(token.utf8).write(to: fileURL, options: [.atomic, .completeFileProtection])
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
    }

    static func load() -> String? {
        guard let fileURL, let data = try? Data(contentsOf: fileURL) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete() {
        guard let fileURL else { return }
        try? FileManager.default.removeItem(at: fileURL)
    }
}

enum BiometricCredentialError: LocalizedError {
    case unavailable
    case storage(OSStatus)
    case missing

    var errorDescription: String? {
        switch self {
        case .unavailable: return "Touch ID is not available on this Mac."
        case .storage: return "The secure Keychain login could not be saved."
        case .missing: return "No Touch ID login is saved. Sign in with your password and enable it again."
        }
    }
}

enum BiometricCredentialStore {
    private static let service = "com.dstechnology.stonesquare.sign.biometric.v2"
    private static let legacyService = "com.dstechnology.stonesquare.sign.biometric.v1"
    private static let account = "session-token"

    static var isAvailable: Bool {
        let context = LAContext()
        var error: NSError?
        return context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    }

    static func save(_ token: String) throws {
        delete(service: service)
        var accessError: Unmanaged<CFError>?
        guard let accessControl = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            .biometryCurrentSet,
            &accessError
        ) else {
            throw BiometricCredentialError.storage(errSecParam)
        }
        var query = baseQuery(service: service)
        query[kSecAttrAccessControl as String] = accessControl
        query[kSecValueData as String] = Data(token.utf8)
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw BiometricCredentialError.storage(status) }
    }

    static func load() async throws -> String {
        let context = LAContext()
        context.localizedCancelTitle = "Use Password"
        let authenticated = try await context.evaluatePolicy(
            .deviceOwnerAuthenticationWithBiometrics,
            localizedReason: "Sign in to Stone Square Sign"
        )
        guard authenticated else { throw BiometricCredentialError.unavailable }
        do {
            return try read(service: service, context: context)
        } catch BiometricCredentialError.missing {
            // Existing installations stored the token in the v1 item. Read it only
            // after successful Touch ID, then migrate it to a biometry-bound item.
            let token = try read(service: legacyService, context: context)
            do {
                try save(token)
                delete(service: legacyService)
            } catch {
                // Preserve the authenticated legacy item when migration cannot be
                // completed so an existing owner is not locked out mid-upgrade.
            }
            return token
        }
    }

    private static func read(service: String, context: LAContext) throws -> String {
        var query = baseQuery(service: service)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecUseAuthenticationContext as String] = context
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { throw BiometricCredentialError.missing }
        guard status == errSecSuccess,
              let data = result as? Data,
              let token = String(data: data, encoding: .utf8) else {
            throw BiometricCredentialError.storage(status)
        }
        return token
    }

    static func delete() {
        delete(service: service)
        delete(service: legacyService)
    }

    private static func delete(service: String) {
        SecItemDelete(baseQuery(service: service) as CFDictionary)
    }

    private static func baseQuery(service: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}

/// Signed-in devices shown in My Settings. Revocation only happens after a view
/// explicitly calls one of the actions, following its own confirmation prompt.
@MainActor
final class AccountSessionsWorkspace: ObservableObject {
    @Published private(set) var sessions: [DeviceSession] = []
    @Published private(set) var message = ""
    @Published private(set) var isLoading = false
    @Published private(set) var isError = false
    private var loadedAccountID: Int?

    func load(using model: AppModel) async {
        guard !isLoading else { return }
        await refresh(using: model)
    }

    func revoke(id: Int, using model: AppModel) async {
        guard !isLoading else { return }
        guard let accountID = model.user?.id, loadedAccountID == accountID else {
            message = "Refresh the device list for this account before signing out a device."
            isError = true
            return
        }
        guard sessions.contains(where: { $0.id == id && !$0.current }) else {
            message = "Choose another signed-in device."
            isError = true
            return
        }
        isLoading = true
        defer { isLoading = false }
        do {
            let _: EmptyResponse = try await model.request("/api/auth/sessions/\(id)", method: "DELETE")
        } catch {
            message = error.localizedDescription
            isError = true
            return
        }
        sessions.removeAll { $0.id == id }
        do {
            try await fetch(using: model)
            message = "That device has been signed out."
            isError = false
        } catch {
            message = "That device was signed out, but the device list could not refresh: \(error.localizedDescription)"
            isError = true
        }
    }

    func revokeOthers(using model: AppModel) async {
        guard !isLoading else { return }
        guard let accountID = model.user?.id, loadedAccountID == accountID else {
            message = "Refresh the device list for this account before signing out other devices."
            isError = true
            return
        }
        isLoading = true
        defer { isLoading = false }
        do {
            let _: EmptyResponse = try await model.request("/api/auth/sessions/revoke-others", method: "POST")
        } catch {
            message = error.localizedDescription
            isError = true
            return
        }
        sessions.removeAll { !$0.current }
        do {
            try await fetch(using: model)
            message = "All other devices have been signed out."
            isError = false
        } catch {
            message = "Other devices were signed out, but the device list could not refresh: \(error.localizedDescription)"
            isError = true
        }
    }

    private func refresh(using model: AppModel) async {
        isLoading = true
        defer { isLoading = false }
        message = "Reading signed-in devices…"
        isError = false
        do {
            try await fetch(using: model)
            message = sessions.isEmpty
                ? "No active device sessions were returned."
                : "\(sessions.count) signed-in device\(sessions.count == 1 ? "" : "s")."
        } catch {
            sessions = []
            loadedAccountID = nil
            message = error.localizedDescription
            isError = true
        }
    }

    private func fetch(using model: AppModel) async throws {
        let credential = model.webSessionToken
        let accountID = model.user?.id
        let response: DeviceSessionsResponse = try await model.request("/api/auth/sessions")
        // A delayed response from the prior account must not appear after sign-out.
        guard credential == model.webSessionToken, accountID != nil, accountID == model.user?.id else {
            sessions = []
            loadedAccountID = nil
            throw ClientError.unauthorized("Sign in to see your devices.")
        }
        sessions = response.sessions
        loadedAccountID = accountID
    }
}

@MainActor
final class AppModel: ObservableObject {
    @Published var buildingAlerts: [BuildingAlert] = []
    @Published var requestedBuildingRequestID: String?
    @Published var requestedBuildingDecisionReview: AssistantBuildingDecisionReview?
    @Published var requestedBuildingSubmissionReview: AssistantBuildingSubmissionReview?
    @Published var minutesReviewAlerts: [MinutesReviewAlert] = []
    @Published var minutesRecordsRevision = 0
    @Published var correspondenceRecordsRevision = 0
    @Published var treasuryAlerts: [TreasuryAlert] = []
    @Published var treasuryRecordsRevision = 0
    @Published var checkOrderRecordsRevision = 0
    @Published var user: User? {
        didSet {
            // A manager's ledger includes receipt IDs and assignment history.
            if oldValue?.id != user?.id || oldValue?.canManageDues != user?.canManageDues
                || oldValue?.canReadDues != user?.canReadDues {
                duesRequestID = nil
                dues = nil
                duesError = nil
                duesLoading = false
            }
        }
    }
    @Published var signInSession: SignInSession?
    @Published var showSignInNotice = false
    @Published var restoringSession = false
    @Published var sessionConnectionError: String?
    var hasSavedSession: Bool { token != nil }
    @Published var documents: [LodgeDocument] = []
    @Published var officers: [Officer] = []
    @Published var pendingInvitations: [PendingInvitation] = []
    @Published var approvals: [DispensationApproval] = []
    @Published var approvalsLoading = false
    @Published var approvalsError = ""
    @Published var proposals: [WardenProposal] = []
    @Published var proposalsLoading = false
    @Published var proposalsError = ""
    @Published var submissionProfiles: [SubmissionProfile] = []
    @Published var candidateRecords: [CandidateRecord] = []
    @Published var candidateTrackerLoading = false
    @Published var isBusy = false
    @Published var isLive = false
    @Published var dues: DuesLedger?
    @Published var duesLoading = false
    @Published var duesError: String?
    @Published var myDues: MyDuesResponse?
    @Published var myDuesError: String?
    @Published var biometricLoginEnabled: Bool
    @Published var biometricLoginAvailable: Bool
    @Published var emailDeliveryReady: Bool?
    @Published var messageIsWarning = false
    @Published var message = "" { didSet { messageIsWarning = false } }
    @Published var isError = false
    @Published var requestedSection: AppSection?
    @Published var requestedMinutesRecordID: String?
    @Published var requestedDocumentReviewID: String?
    @Published var requestedProposalReviewID: String?
    #if DEBUG
    @Published var serverAddress: String {
        didSet {
            UserDefaults.standard.set(serverAddress, forKey: "server-address")
            ReliabilityCenter.shared.resetSession(context: ReliableTransport.contextFingerprint(url: baseURL, token: token))
        }
    }
    #else
    @Published private(set) var serverAddress = defaultServerAddress
    #endif

    private let session: URLSession
    private var token: String? {
        didSet {
            if oldValue != token {
                ReliabilityCenter.shared.resetSession(context: ReliableTransport.contextFingerprint(url: baseURL, token: token))
            }
        }
    }
    private var liveTask: Task<Void, Never>?
    private var heartbeatTask: Task<Void, Never>?
    private var liveCycle: UUID?
    private var passiveRefresh: UUID?
    private var pollDelaySeconds = 20
    private var candidateTrackerAuthenticated = false
    private let candidateTrackerBaseURL = URL(string: "https://tracker.stonesquare22pha.org/")!
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    init(session: URLSession = .shared, savedSessionToken: String? = TokenStore.load()) {
        self.session = session
        #if DEBUG
        serverAddress = UserDefaults.standard.string(forKey: "server-address") ?? defaultServerAddress
        #endif
        biometricLoginEnabled = UserDefaults.standard.bool(forKey: "biometric-login-enabled")
        biometricLoginAvailable = BiometricCredentialStore.isAvailable
        emailDeliveryReady = nil
        /* Always restore the session. Throwing it away when Touch ID is on meant every quit
         * became a fresh sign in, and the Keychain read that was supposed to replace it fails
         * whenever the app is rebuilt, because an ad hoc signature changes every build and the
         * Keychain no longer recognises the app that owns the item. Touch ID is now a convenience
         * on top of a session that persists, not the only way back in. */
        token = savedSessionToken
        ReliabilityCenter.shared.resetSession(context: ReliableTransport.contextFingerprint(url: baseURL, token: token))
    }

    var baseURL: URL? {
        #if DEBUG
        let cleaned = serverAddress.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return URL(string: cleaned)
        #else
        return URL(string: defaultServerAddress)
        #endif
    }

    var webSessionToken: String? { token }
    var assistantAccountContext: String {
        "\(user?.id ?? -1)|\(user?.role ?? "")|\(ReliableTransport.contextFingerprint(url: baseURL, token: token) ?? "signed-out")"
    }

    private func sessionNoticeDismissalKey(for user: User) -> String {
        "session-notice-dismissed.v1.\(user.id)"
    }

    private func applyAuthenticatedSession(_ session: SignInSession?, user: User, freshLogin: Bool) {
        if self.user?.id != user.id {
            ReliabilityCenter.shared.resetSession(context: ReliableTransport.contextFingerprint(url: baseURL, token: token))
        }
        let key = sessionNoticeDismissalKey(for: user)
        if freshLogin { UserDefaults.standard.removeObject(forKey: key) }
        signInSession = session
        self.user = user
        showSignInNotice = session != nil && !UserDefaults.standard.bool(forKey: key)
    }

    func dismissSignInNotice() {
        if let user { UserDefaults.standard.set(true, forKey: sessionNoticeDismissalKey(for: user)) }
        showSignInNotice = false
    }

    var meetingMinutesURL: URL? {
        guard let baseURL else { return nil }
        return URL(string: "/?section=minutes", relativeTo: baseURL)
    }

    func request<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: Data? = nil,
        contentType: String = "application/json",
        presentation: ReliabilityPresentation = .foreground
    ) async throws -> T {
        guard let baseURL, let url = URL(string: path, relativeTo: baseURL) else {
            throw ClientError.invalidServer
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue("mac", forHTTPHeaderField: "X-Stone-Square-Client")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, http) = try await ReliableTransport.perform(session: session, request: request, path: path, token: token, presentation: presentation)
        guard (200..<300).contains(http.statusCode) else {
            let payload = try? decoder.decode(APIError.self, from: data)
            let message = [payload?.error ?? "Request failed with status \(http.statusCode).", payload?.incidentReference.map { "Incident \($0)." }].compactMap { $0 }.joined(separator: " ")
            if http.statusCode == 400 || http.statusCode == 422 { throw ClientError.rejected(message) }
            if http.statusCode == 409 { throw ClientError.conflict(message) }
            if http.statusCode == 401 || http.statusCode == 403 { throw ClientError.unauthorized(message) }
            throw ClientError.server(message)
        }
        return try decoder.decode(T.self, from: data)
    }

    func signatureAuthorizationPreview(requestID: String) async throws -> Data {
        guard user?.role == "owner", let baseURL else { throw ClientError.unauthorized("Only the Worshipful Master can authorize a signature request.") }
        let safeID = requestID.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? ""
        let path = "/api/assistant/signature-requests/\(safeID)/preview"
        guard let url = URL(string: path, relativeTo: baseURL) else { throw ClientError.invalidServer }
        var request = URLRequest(url: url)
        request.setValue("application/pdf", forHTTPHeaderField: "Accept")
        request.setValue("mac", forHTTPHeaderField: "X-Stone-Square-Client")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await ReliableTransport.perform(session: session, request: request, path: path, token: token)
        guard (200..<300).contains(response.statusCode), response.mimeType?.lowercased() == "application/pdf" else {
            throw ClientError.server("The frozen signature document could not be loaded. Nothing was signed by this check.")
        }
        return data
    }

    func checkOrderPDF(id: String, supportingDocument: Bool) async throws -> Data {
        guard user?.canUseCheckOrders == true, UUID(uuidString: id) != nil, let baseURL else {
            throw ClientError.unauthorized("This check order is unavailable.")
        }
        let document = supportingDocument ? "supporting-document" : "pdf"
        let path = "/api/check-orders/\(id)/\(document)"
        guard let url = URL(string: path, relativeTo: baseURL) else { throw ClientError.invalidServer }
        var request = URLRequest(url: url)
        request.setValue("application/pdf", forHTTPHeaderField: "Accept")
        request.setValue("mac", forHTTPHeaderField: "X-Stone-Square-Client")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await ReliableTransport.perform(session: session, request: request, path: path, token: token)
        guard (200..<300).contains(response.statusCode), response.mimeType?.lowercased() == "application/pdf" else {
            throw ClientError.server("The check order PDF could not be opened. Refresh Check Orders and try again.")
        }
        return data
    }

    private var duesRequestID: UUID?

    @MainActor
    func loadDues() async {
        guard user?.canReadDues == true else { return }
        let requestID = UUID()
        duesRequestID = requestID
        duesError = nil
        duesLoading = true
        defer { if duesRequestID == requestID { duesLoading = false } }
        do {
            let ledger: DuesLedger = try await request("/api/dues")
            guard duesRequestID == requestID else { return }
            dues = ledger
        } catch {
            guard duesRequestID == requestID else { return }
            duesError = error.localizedDescription
        }
    }

    @MainActor
    func loadMyDues() async {
        myDuesError = nil
        do { myDues = try await request("/api/dues/me") }
        catch { myDuesError = error.localizedDescription }
    }

    func restoreSession() async {
        guard let restoringToken = token, !restoringSession else { return }
        let restoringOrigin = baseURL
        restoringSession = true
        sessionConnectionError = nil
        defer { restoringSession = false }
        do {
            let response: MeResponse = try await request("/api/auth/me")
            guard token == restoringToken, baseURL == restoringOrigin, !Task.isCancelled else { return }
            applyAuthenticatedSession(response.session, user: response.user, freshLogin: false)
            await refresh(silent: true)
            guard token == restoringToken, baseURL == restoringOrigin, !Task.isCancelled else { return }
            startLiveQueue()
        } catch ClientError.unauthorized(let message) {
            guard token == restoringToken, baseURL == restoringOrigin, !Task.isCancelled else { return }
            // Only an explicit rejection from the service invalidates this Mac's login.
            signOut(localOnly: true)
            self.message = message
            isError = true
        } catch {
            guard token == restoringToken, baseURL == restoringOrigin, !Task.isCancelled else { return }
            // An outage or sleeping host is not a sign-out. Retain the local credential.
            sessionConnectionError = "Stone Square Sign could not connect. Your automatic login is still saved."
        }
    }

    func signIn(email: String, password: String) async {
        await perform {
            let body = try JSONSerialization.data(withJSONObject: ["email": email, "password": password])
            let response: AuthResponse = try await self.request("/api/auth/login", method: "POST", body: body)
            self.token = response.token
            try self.saveLogin(response.token)
            self.applyAuthenticatedSession(response.session, user: response.user, freshLogin: true)
            await self.refresh(silent: true)
            self.startLiveQueue()
        }
    }

    func signInWithBiometrics() async {
        await perform {
            guard self.biometricLoginEnabled else { throw BiometricCredentialError.missing }
            do {
                self.token = try await BiometricCredentialStore.load()
            } catch {
                /* Usually the app was rebuilt and the Keychain no longer trusts the new
                 * signature, which is what produces the "enter your login keychain password"
                 * box. Clear the dead item so it stops asking on every launch. */
                BiometricCredentialStore.delete()
                self.biometricLoginEnabled = false
                UserDefaults.standard.set(false, forKey: "biometric-login-enabled")
                throw ClientError.server(
                    "Touch ID could not be used and has been switched off. Sign in with your password, then turn Touch ID back on in Service Settings.")
            }
            let response: MeResponse = try await self.request("/api/auth/me")
            self.applyAuthenticatedSession(response.session, user: response.user, freshLogin: true)
            await self.refresh(silent: true)
            self.startLiveQueue()
        }
    }

    func setBiometricLogin(enabled: Bool) async {
        await perform {
            if enabled {
                guard self.biometricLoginAvailable else { throw BiometricCredentialError.unavailable }
                guard let token = self.token else { throw BiometricCredentialError.missing }
                try BiometricCredentialStore.save(token)
                self.biometricLoginEnabled = true
                UserDefaults.standard.set(true, forKey: "biometric-login-enabled")
                self.message = "Touch ID and Keychain login are enabled."
            } else {
                if let token = self.token { TokenStore.save(token) }
                BiometricCredentialStore.delete()
                self.biometricLoginEnabled = false
                UserDefaults.standard.set(false, forKey: "biometric-login-enabled")
                self.message = "Touch ID and Keychain login are disabled."
            }
        }
    }

    func createOwner(name: String, email: String, password: String) async {
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "name": name, "email": email, "password": password,
            ])
            let response: AuthResponse = try await self.request("/api/auth/register", method: "POST", body: body)
            self.token = response.token
            try self.saveLogin(response.token)
            self.applyAuthenticatedSession(response.session, user: response.user, freshLogin: true)
            await self.refresh(silent: true)
            self.startLiveQueue()
        }
    }

    func requestReset(email: String) async {
        await perform {
            let body = try JSONSerialization.data(withJSONObject: ["email": email])
            let response: MessageResponse = try await self.request("/api/auth/forgot-password", method: "POST", body: body)
            self.message = response.message
        }
    }

    func loadServiceSetup() async {
        do {
            let response: SetupResponse = try await request("/api/setup")
            emailDeliveryReady = response.emailDeliveryReady
        } catch {
            emailDeliveryReady = nil
        }
    }

    func resetPassword(email: String, code: String, password: String) async {
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "email": email, "code": code, "newPassword": password,
            ])
            let response: MessageResponse = try await self.request("/api/auth/reset-password", method: "POST", body: body)
            self.message = response.message
        }
    }

    func refreshMinutesReviewAlerts() async {
        guard let user, user.can("minutes.view") else { minutesReviewAlerts = []; return }
        let currentToken = token
        do {
            var alerts: [MinutesReviewAlert] = []
            if user.role == "owner" {
                let review: MinutesReviewAlertsPayload = try await request("/api/minutes/review-alerts", presentation: .background)
                alerts.append(contentsOf: review.alerts)
            }
            let completion: MinutesReviewAlertsPayload = try await request("/api/minutes/completion-alerts", presentation: .background)
            alerts.append(contentsOf: completion.alerts)
            guard token == currentToken, self.user?.id == user.id else { return }
            minutesReviewAlerts = alerts
        } catch { /* Preserve pending alerts if connectivity is temporarily unavailable. */ }
    }

    func markMinutesAlertSeen(_ alert: MinutesReviewAlert) async {
        guard alert.kind == "preparer_completion" else { return }
        do {
            let _: EmptyResponse = try await request("/api/minutes/\(alert.id)/completion-alert-seen", method: "POST")
            minutesReviewAlerts.removeAll { $0.id == alert.id }
        } catch { show(error) }
    }

    func refreshTreasuryAlerts() async {
        guard let user, user.can("treasury.prepare") else { treasuryAlerts = []; return }
        let currentToken = token
        do {
            let response: TreasuryAlertsPayload = try await request("/api/treasury/alerts", presentation: .background)
            guard token == currentToken, self.user?.id == user.id else { return }
            treasuryAlerts = response.alerts
        } catch { /* Preserve waiting alerts if connectivity is temporarily unavailable. */ }
    }

    func refreshBuildingAlerts() async {
        guard let user, user.can("building.view") else { buildingAlerts = []; return }
        let currentToken = token
        do {
            let response: BuildingAlertsResponse = try await request("/api/building/alerts", presentation: .background)
            guard token == currentToken, self.user?.id == user.id else { return }
            buildingAlerts = response.alerts
        } catch { /* Preserve action reminders during temporary connectivity loss. */ }
    }

    func dismissTreasuryAlert(_ alert: TreasuryAlert) async {
        do {
            let _: EmptyResponse = try await request("/api/treasury/alerts/\(alert.id)/dismiss", method: "POST")
            treasuryAlerts.removeAll { $0.id == alert.id }
        } catch { show(error) }
    }

    func refresh(silent: Bool = false) async {
        let refreshID = UUID()
        if silent {
            // The fallback timer and live updates can arrive together.
            guard passiveRefresh == nil else { return }
            passiveRefresh = refreshID
        }
        defer { if passiveRefresh == refreshID { passiveRefresh = nil } }
        let currentToken = token, currentOrigin = baseURL
        func isCurrent() -> Bool {
            !Task.isCancelled && token == currentToken && baseURL == currentOrigin
        }
        if currentToken != nil {
            do {
                let account: MeResponse = try await request("/api/auth/me", presentation: silent ? .background : .foreground)
                guard isCurrent() else { return }
                pollDelaySeconds = 20
                user = account.user
            } catch {
                guard isCurrent() else { return }
                if silent { pollDelaySeconds = min(120, pollDelaySeconds * 2) }
                else { show(error) }
                return
            }
        }
        await refreshMinutesReviewAlerts()
        guard isCurrent() else { return }
        await refreshTreasuryAlerts()
        guard isCurrent() else { return }
        await refreshBuildingAlerts()
        guard isCurrent() else { return }
        if user?.canPrepareCorrespondence == true { correspondenceRecordsRevision += 1 }
        if user?.canUseCheckOrders == true { checkOrderRecordsRevision += 1 }
        guard user?.can("documents.status") == true else {
            documents = []
            return
        }
        do {
            let response: DocumentsResponse = try await request("/api/documents", presentation: silent ? .background : .foreground)
            guard isCurrent(), user?.can("documents.status") == true else { return }
            documents = response.documents
            if user?.role == "owner" {
                let officerResponse: OfficersResponse = try await request("/api/officers", presentation: silent ? .background : .foreground)
                guard isCurrent(), user?.role == "owner" else { return }
                officers = officerResponse.officers
                pendingInvitations = officerResponse.pending ?? []
                let profileResponse: SubmissionProfilesResponse = try await request("/api/submission-profiles", presentation: silent ? .background : .foreground)
                guard isCurrent(), user?.role == "owner" else { return }
                submissionProfiles = profileResponse.profiles
            }
        } catch {
            if !silent, isCurrent() { show(error) }
        }
    }

    func startLiveQueue() {
        // Keep a fallback poll for entitlement and record changes that a
        // particular account may not receive through the live stream.
        let cycle = UUID()
        liveCycle = cycle
        pollDelaySeconds = 20
        heartbeatTask?.cancel()
        heartbeatTask = Task { [weak self] in
            while !Task.isCancelled {
                let delay = self?.pollDelaySeconds ?? 20
                try? await Task.sleep(for: .seconds(delay))
                guard let self, self.token != nil, self.liveCycle == cycle, !Task.isCancelled else { return }
                await self.refresh(silent: true)
            }
        }
        liveTask?.cancel()
        liveTask = Task { [weak self] in
            guard let self else { return }
            var reconnectDelaySeconds = 3
            @MainActor func isCurrent() -> Bool {
                !Task.isCancelled && self.liveCycle == cycle && self.token != nil
            }
            while isCurrent() {
                do {
                    guard let baseURL = self.baseURL,
                          let url = URL(string: "/api/events", relativeTo: baseURL) else {
                        throw ClientError.invalidServer
                    }
                    var request = URLRequest(url: url)
                    if let token = self.token {
                        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                    }
                    let (bytes, response) = try await self.session.bytes(for: request)
                    guard isCurrent() else { return }
                    guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                        throw ClientError.invalidResponse
                    }
                    self.isLive = true
                    await self.refreshMinutesReviewAlerts()
                    guard isCurrent() else { return }
                    await self.refreshTreasuryAlerts()
                    guard isCurrent() else { return }
                    await self.refreshBuildingAlerts()
                    guard isCurrent() else { return }
                    if self.user?.canPrepareCorrespondence == true { self.correspondenceRecordsRevision += 1 }
                    if self.user?.canUseCheckOrders == true { self.checkOrderRecordsRevision += 1 }
                    for try await line in bytes.lines {
                        guard isCurrent() else { return }
                        if line.hasPrefix(": heartbeat") { reconnectDelaySeconds = 3 }
                        if line == "event: minutes_review_changed" || line == "event: minutes_completion_changed" {
                            await self.refreshMinutesReviewAlerts()
                        }
                        if line == "event: minutes_records_changed" {
                            self.minutesRecordsRevision += 1
                        }
                        if line == "event: treasury_changed" {
                            self.treasuryRecordsRevision += 1
                            await self.refreshTreasuryAlerts()
                        }
                        if line == "event: correspondence_changed" {
                            self.correspondenceRecordsRevision += 1
                        }
                        if line == "event: check_orders_changed", self.user?.canUseCheckOrders == true {
                            self.checkOrderRecordsRevision += 1
                        }
                        if line == "event: queue_changed" || line == "event: profile_changed" {
                            await self.refresh(silent: true)
                        }
                    }
                } catch { /* Both refused and ended streams use the same backoff. */ }
                guard isCurrent() else { return }
                self.isLive = false
                try? await Task.sleep(for: .seconds(reconnectDelaySeconds))
                reconnectDelaySeconds = min(60, reconnectDelaySeconds * 2)
            }
        }
    }

    func upload(url: URL) async {
        guard user?.role == "owner" else {
            message = "This account has status-only document access."
            isError = true
            return
        }
        await perform {
            let accessed = url.startAccessingSecurityScopedResource()
            defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            let fileData = try Data(contentsOf: url)
            let boundary = "Boundary-\(UUID().uuidString)"
            var body = Data()
            func add(_ string: String) { body.append(Data(string.utf8)) }
            add("--\(boundary)\r\nContent-Disposition: form-data; name=\"title\"\r\n\r\n\(url.deletingPathExtension().lastPathComponent)\r\n")
            add("--\(boundary)\r\nContent-Disposition: form-data; name=\"document\"; filename=\"\(url.lastPathComponent)\"\r\nContent-Type: application/pdf\r\n\r\n")
            body.append(fileData)
            add("\r\n--\(boundary)--\r\n")
            let response: UploadResponse = try await self.request(
                "/api/documents",
                method: "POST",
                body: body,
                contentType: "multipart/form-data; boundary=\(boundary)"
            )
            self.message = (["Dispensation added to the live queue."] + (response.notificationWarnings ?? [])).joined(separator: " ")
            self.messageIsWarning = response.notificationWarnings?.isEmpty == false
            await self.refresh(silent: true)
        }
    }

    /* Opens a document already waiting on one Secretary to the other one as well.
     * Needed for anything sent before the Master could choose, and for the case where
     * the man it went to is away and the Lodge needs it signed today. */
    func offerToBothSecretaries(documentId: String) async -> Bool {
        guard user?.role == "owner" else {
            message = "This account cannot change who may sign a document."
            isError = true
            return false
        }
        var success = false
        await perform {
            let response: MessageResponse = try await self.request(
                "/api/documents/\(documentId)/offer-to-both", method: "POST", body: Data("{}".utf8))
            self.message = ([response.message] + (response.notificationWarnings ?? [])).joined(separator: " ")
            self.messageIsWarning = response.notificationWarnings?.isEmpty == false
            await self.refresh(silent: true)
            success = true
        }
        return success
    }

    /* Retries only a definitively failed, immutable two-attachment packet. */
    func submitToDistrictDeputy(documentId: String) async -> Bool {
        guard user?.role == "owner" else {
            message = "This account cannot submit documents."
            isError = true
            return false
        }
        var success = false
        await perform {
            let body = Data("{}".utf8)
            let response: MessageResponse = try await self.request(
                "/api/documents/\(documentId)/submit", method: "POST", body: body)
            self.message = ([response.message] + (response.notificationWarnings ?? [])).joined(separator: " ")
            self.messageIsWarning = response.notificationWarnings?.isEmpty == false
            await self.refresh(silent: true)
            success = true
        }
        return success
    }

    func createDispensation(
        title: String,
        requestDate: String,
        signerRoles: [String],
        requestDetails: String,
        eventDate: String,
        eventTime: String,
        locationName: String,
        streetAddress: String,
        cityState: String,
        worshipfulMasterAddress: String,
        personalInfoConfirmed: Bool
    ) async -> Bool {
        guard user?.role == "owner" else {
            message = "This account cannot create dispensations."
            isError = true
            return false
        }
        var success = false
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "title": title,
                "requestDate": requestDate,
                "signerRoles": signerRoles,
                "requestDetails": requestDetails,
                "eventDate": eventDate,
                "eventTime": eventTime,
                "locationName": locationName,
                "streetAddress": streetAddress,
                "cityState": cityState,
                "worshipfulMasterAddress": worshipfulMasterAddress,
                "personalInfoConfirmed": personalInfoConfirmed,
            ])
            let response: UploadResponse = try await self.request("/api/dispensations", method: "POST", body: body)
            self.message = (["Dispensation created from the official template and added to the queue."] + (response.notificationWarnings ?? [])).joined(separator: " ")
            self.messageIsWarning = response.notificationWarnings?.isEmpty == false
            await self.refresh(silent: true)
            success = true
        }
        return success
    }

    func previewDispensation(
        title: String,
        requestDate: String,
        signerRoles: [String],
        requestDetails: String,
        eventDate: String,
        eventTime: String,
        locationName: String,
        streetAddress: String,
        cityState: String,
        worshipfulMasterAddress: String,
        personalInfoConfirmed: Bool
    ) async -> Data? {
        var previewData: Data?
        await perform {
            guard let baseURL = self.baseURL,
                  let url = URL(string: "/api/dispensations/preview", relativeTo: baseURL) else {
                throw ClientError.invalidServer
            }
            let body = try JSONSerialization.data(withJSONObject: [
                "title": title,
                "requestDate": requestDate,
                "signerRoles": signerRoles,
                "requestDetails": requestDetails,
                "eventDate": eventDate,
                "eventTime": eventTime,
                "locationName": locationName,
                "streetAddress": streetAddress,
                "cityState": cityState,
                "worshipfulMasterAddress": worshipfulMasterAddress,
                "personalInfoConfirmed": personalInfoConfirmed,
            ])
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if let token = self.token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                throw ClientError.server(object?["error"] as? String ?? "The PDF preview could not be created.")
            }
            previewData = data
        }
        return previewData
    }

    func parseDispensationText(_ text: String) async -> ParsedDispensationResponse? {
        var result: ParsedDispensationResponse?
        await perform {
            let body = try JSONSerialization.data(withJSONObject: ["text": text])
            result = try await self.request("/api/dispensations/parse", method: "POST", body: body)
        }
        return result
    }

    func searchLocation(name: String, cityState: String) async -> LocationMatch? {
        var match: LocationMatch?
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "locationName": name,
                "cityState": cityState,
            ])
            let response: LocationSearchResponse = try await self.request(
                "/api/locations/search", method: "POST", body: body
            )
            guard let first = response.matches.first else {
                throw ClientError.server("No matching address was found. Add a city or ZIP code and try again.")
            }
            match = first
        }
        return match
    }

    func candidateTrackerSignInURL() async -> URL? {
        do {
            let response: TrackerHandoffResponse = try await request(
                "/api/tracker/handoff",
                method: "POST"
            )
            guard let url = URL(string: response.url) else {
                throw ClientError.invalidResponse
            }
            return url
        } catch {
            show(error)
            return nil
        }
    }

    func loadCandidateRecords(silent: Bool = false) async {
        if silent && candidateTrackerLoading { return }
        if !silent { candidateTrackerLoading = true }
        defer { if !silent { candidateTrackerLoading = false } }
        do {
            let data = try await candidateTrackerRequest(path: "/api/records")
            candidateRecords = try decoder.decode(CandidateRecordsResponse.self, from: data).records
        } catch {
            if !silent { show(error) }
        }
    }

    func saveCandidateRecord(_ record: CandidateRecord, isNew: Bool) async -> Bool {
        guard user?.can("candidates.edit") == true else {
            message = "Candidate Tracker is read only for this account."
            isError = true
            return false
        }
        var saved = false
        candidateTrackerLoading = true
        defer { candidateTrackerLoading = false }
        do {
            let body = try JSONEncoder().encode(record)
            _ = try await candidateTrackerRequest(
                path: "/api/records",
                method: isNew ? "POST" : "PATCH",
                body: body
            )
            let refreshed = try await candidateTrackerRequest(path: "/api/records")
            candidateRecords = try decoder.decode(CandidateRecordsResponse.self, from: refreshed).records
            message = isNew ? "Candidate record added." : "Candidate record updated."
            isError = false
            saved = true
        } catch {
            show(error)
        }
        return saved
    }

    private func candidateTrackerRequest(
        path: String,
        method: String = "GET",
        body: Data? = nil,
        mayRetry: Bool = true
    ) async throws -> Data {
        if !candidateTrackerAuthenticated {
            guard let signInURL = await candidateTrackerSignInURL() else {
                throw ClientError.server(message.isEmpty ? "Candidate Tracker sign-in could not be completed." : message)
            }
            let (_, response) = try await URLSession.shared.data(from: signInURL)
            guard let http = response as? HTTPURLResponse, (200..<400).contains(http.statusCode) else {
                throw ClientError.server("Candidate Tracker sign-in could not be completed.")
            }
            candidateTrackerAuthenticated = true
        }
        guard let url = URL(string: path, relativeTo: candidateTrackerBaseURL) else {
            throw ClientError.invalidResponse
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ClientError.invalidResponse }
        if http.statusCode == 401, mayRetry {
            candidateTrackerAuthenticated = false
            return try await candidateTrackerRequest(path: path, method: method, body: body, mayRetry: false)
        }
        guard (200..<300).contains(http.statusCode) else {
            let error = try? decoder.decode(APIError.self, from: data)
            throw ClientError.server(error?.error ?? "Candidate Tracker request failed.")
        }
        return data
    }

    func invite(name: String, email: String, role: String) async -> InviteResponse? {
        var result: InviteResponse?
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "name": name, "email": email, "role": role,
            ])
            result = try await self.request("/api/officers/invite", method: "POST", body: body)
            self.message = result?.emailSent == true ? "Invitation emailed." : "Invitation created. Copy the private link."
            self.messageIsWarning = result?.emailSent != true
        }
        return result
    }

    func revokeAccess(email: String) async {
        await perform {
            let body = try JSONSerialization.data(withJSONObject: ["email": email])
            let response: MessageResponse = try await self.request(
                "/api/officers/revoke",
                method: "POST",
                body: body
            )
            self.message = response.message
            await self.refresh(silent: true)
        }
    }

    func saveSignature(dataURL: String, type: String, style: String) async -> Bool {
        guard user?.isSignatureProfileLocked != true else {
            message = "Your approved handwritten signature is protected and cannot be replaced here."
            isError = true
            return false
        }
        var success = false
        await perform {
            let body = try JSONSerialization.data(withJSONObject: [
                "signatureData": dataURL, "signatureType": type, "styleName": style,
            ])
            let response: SignatureResponse = try await self.request("/api/profile/signature", method: "PUT", body: body)
            self.user = response.user
            self.message = response.message
            success = true
        }
        return success
    }

    func signatureImage() async throws -> NSImage {
        guard let baseURL, let url = URL(string: "/api/profile/signature", relativeTo: baseURL) else {
            throw ClientError.invalidServer
        }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode),
              let image = NSImage(data: data) else {
            throw ClientError.server("The saved signature could not be loaded.")
        }
        return image
    }

    func signingProfile() async throws -> SubmissionProfile? {
        let response: SubmissionProfilesResponse = try await request("/api/submission-profiles")
        return response.profiles.first(where: { $0.role == user?.role })
    }

    func sign(document: LodgeDocument) async -> Bool {
        guard user?.role != "viewer" else {
            message = "This account has status-only document access."
            isError = true
            return false
        }
        var success = false
        await perform {
            let body = try JSONSerialization.data(withJSONObject: ["consent": true])
            let response: MessageResponse = try await self.request(
                "/api/documents/\(document.id)/sign", method: "POST", body: body
            )
            self.message = response.message
            success = true
            await self.refresh(silent: true)
        }
        return success
    }

    func pdfData(document: LodgeDocument) async throws -> Data {
        guard user?.role != "viewer" else {
            throw ClientError.server("This account has status-only document access.")
        }
        guard let baseURL,
              let url = URL(string: "/api/documents/\(document.id)/file", relativeTo: baseURL) else {
            throw ClientError.invalidServer
        }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw ClientError.server("The PDF could not be loaded.")
        }
        return data
    }

    func submissionPacket(documentId: String) async throws -> DispensationSubmissionPacket {
        guard user?.role == "owner" else {
            throw ClientError.server("Only the Worshipful Master can manage the submission packet.")
        }
        let response: DispensationSubmissionPacketResponse = try await request(
            "/api/documents/\(documentId)/submission-packet")
        return response.packet
    }

    func resolveSubmission(documentId: String, outcome: String, note: String, expectedAttemptedAt: String?) async throws -> DispensationSubmissionPacket {
        guard user?.role == "owner" else {
            throw ClientError.server("Only the Worshipful Master can resolve uncertain delivery.")
        }
        let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ["delivered", "not_delivered"].contains(outcome), (10...600).contains(note.count) else {
            throw ClientError.rejected("Record how delivery was checked in 10 to 600 characters.")
        }
        guard let expectedAttemptedAt, !expectedAttemptedAt.isEmpty else {
            throw ClientError.rejected("Refresh delivery status before resolving this packet.")
        }
        let body = try JSONSerialization.data(withJSONObject: ["outcome": outcome, "note": note, "expectedAttemptedAt": expectedAttemptedAt])
        let response: DispensationSubmissionPacketResponse = try await request(
            "/api/documents/\(documentId)/submission-resolution", method: "POST", body: body)
        await refresh(silent: true)
        return response.packet
    }

    func attachSupportingReport(documentId: String, url: URL, sourceLabel: String) async throws -> DispensationSubmissionPacket {
        guard user?.role == "owner" else {
            throw ClientError.server("Only the Worshipful Master can attach the supporting report.")
        }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let size = values.fileSize,
              size > 0, size <= 12 * 1024 * 1024 else {
            throw ClientError.server("Choose a PDF of 12 MB or less.")
        }
        let report = try Data(contentsOf: url)
        let boundary = "Boundary-\(UUID().uuidString)"
        var body = Data()
        func add(_ value: String) { body.append(Data(value.utf8)) }
        // Prevent a selected filename from changing the multipart headers.
        let filename = url.lastPathComponent.replacingOccurrences(of: "\\", with: "_")
            .replacingOccurrences(of: "\"", with: "_")
            .replacingOccurrences(of: "\r", with: "_")
            .replacingOccurrences(of: "\n", with: "_")
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"sourceLabel\"\r\n\r\n\(sourceLabel)\r\n")
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"report\"; filename=\"\(filename)\"\r\nContent-Type: application/pdf\r\n\r\n")
        body.append(report)
        add("\r\n--\(boundary)--\r\n")
        let response: DispensationSubmissionPacketResponse = try await request(
            "/api/documents/\(documentId)/supporting-report", method: "PUT", body: body,
            contentType: "multipart/form-data; boundary=\(boundary)")
        await refresh(silent: true)
        return response.packet
    }

    func supportingReportData(documentId: String) async throws -> Data {
        guard user?.role == "owner" else {
            throw ClientError.server("Only the Worshipful Master can view the submission packet.")
        }
        guard let baseURL, let url = URL(string: "/api/documents/\(documentId)/supporting-report", relativeTo: baseURL) else {
            throw ClientError.invalidServer
        }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await ReliableTransport.perform(session: session, request: request,
            path: "/api/documents/\(documentId)/supporting-report", token: token)
        guard (200..<300).contains(response.statusCode) else {
            throw ClientError.server("The supporting report could not be loaded.")
        }
        return data
    }

    /* Where a seat stands. Mirrors the same three way test the web page makes, so the two
     * clients never tell the Master different things about the same man. */
    func seatState(role: String) -> OfficerSeatState {
        if officers.contains(where: { $0.role == role }) { return .active }
        if pendingInvitations.contains(where: { $0.role == role }) { return .pending }
        return .none
    }

    func seatName(role: String, fallback: String) -> String {
        officers.first { $0.role == role }?.name
            ?? pendingInvitations.first { $0.role == role }?.name
            ?? fallback
    }

    /* What the District Deputy has ruled on. Read on demand rather than with every refresh,
     * because it changes about once a month. */
    func loadApprovals() async {
        approvalsLoading = true
        approvalsError = ""
        defer { approvalsLoading = false }
        do {
            let response: ApprovalsResponse = try await request("/api/approvals")
            approvals = response.approvals
        } catch {
            approvals = []
            approvalsError = (error as? ClientError).map { "\($0)" } ?? error.localizedDescription
        }
    }

    /* Warden proposals waiting on the Master. Read on demand, the same as approvals. */
    func loadProposals() async {
        proposalsLoading = true
        proposalsError = ""
        defer { proposalsLoading = false }
        do {
            let response: ProposalsResponse = try await request("/api/proposals")
            proposals = response.proposals
        } catch {
            proposals = []
            proposalsError = (error as? ClientError).map { "\($0)" } ?? error.localizedDescription
        }
    }

    func submitProposal(_ draft: DispensationProposalDraft) async -> Bool {
        guard user?.canProposeDispensation == true, draft.isReady else {
            proposalsError = "Enter the event date and request details before submitting."
            return false
        }
        proposalsLoading = true; proposalsError = ""; messageIsWarning = false
        defer { proposalsLoading = false }
        do {
            let response: ProposalCreatedResponse = try await request("/api/proposals", method: "POST", body: JSONEncoder().encode(draft))
            await loadProposals()
            message = (["Proposal submitted to the Worshipful Master for review."] + (response.notificationWarnings ?? [])).joined(separator: " ")
            isError = false
            messageIsWarning = response.notificationWarnings?.isEmpty == false
            return true
        } catch {
            proposalsError = error.localizedDescription
            return false
        }
    }

    /* approve | decline | changes. The Master may correct any field before approving; the
     * server creates the real dispensation through the same path his own builder uses. */
    func decideProposal(id: String, decision: String, wmNote: String, editedFields: [String: String] = [:]) async -> Bool {
        messageIsWarning = false
        do {
            var payload = editedFields
            payload["decision"] = decision
            payload["wmNote"] = wmNote
            let body = try JSONSerialization.data(withJSONObject: payload)
            let response: ProposalDecisionResponse = try await request(
                "/api/proposals/\(id)/decision",
                method: "POST",
                body: body
            )
            await loadProposals()
            message = (["Proposal decision recorded."] + (response.notificationWarnings ?? [])).joined(separator: " ")
            isError = false
            messageIsWarning = response.notificationWarnings?.isEmpty == false
            return true
        } catch {
            proposalsError = (error as? ClientError).map { "\($0)" } ?? error.localizedDescription
            return false
        }
    }

    func signOut(localOnly: Bool = false) {
        ReliabilityCenter.shared.resetSession(context: ReliableTransport.contextFingerprint(url: baseURL, token: nil))
        signInSession = nil
        showSignInNotice = false
        liveCycle = nil
        passiveRefresh = nil
        liveTask?.cancel()
        heartbeatTask?.cancel()
        isLive = false
        if !localOnly, let token, let baseURL, let url=URL(string:"/api/auth/logout",relativeTo:baseURL) {
            var logout=URLRequest(url:url);logout.httpMethod="POST";logout.setValue("Bearer \(token)",forHTTPHeaderField:"Authorization");logout.setValue("mac",forHTTPHeaderField:"X-Stone-Square-Client")
            Task { _ = try? await session.data(for:logout) }
        }
        token = nil
        TokenStore.delete()
        BiometricCredentialStore.delete()
        biometricLoginEnabled = false
        UserDefaults.standard.set(false, forKey: "biometric-login-enabled")
        user = nil
        minutesReviewAlerts = []
        requestedMinutesRecordID = nil
        requestedDocumentReviewID = nil
        requestedProposalReviewID = nil
        treasuryAlerts = []
        buildingAlerts = []
        requestedBuildingRequestID = nil
        requestedBuildingDecisionReview = nil
        requestedBuildingSubmissionReview = nil
        documents = []
        officers = []
        pendingInvitations = []
        approvals = []
        submissionProfiles = []
        candidateRecords = []
        candidateTrackerAuthenticated = false
    }

    private func saveLogin(_ token: String) throws {
        /* The file copy is what survives a quit. The Keychain copy is what Touch ID unlocks.
         * Keeping both means force quitting the app does not sign him out. */
        TokenStore.save(token)
        if biometricLoginEnabled {
            try BiometricCredentialStore.save(token)
        }
    }

    private func perform(_ work: @escaping () async throws -> Void) async {
        isBusy = true
        message = ""
        isError = false
        messageIsWarning = false
        defer { isBusy = false }
        do { try await work() } catch { show(error) }
    }

    private func show(_ error: Error) {
        message = error.localizedDescription
        isError = true
        messageIsWarning = false
    }
}
