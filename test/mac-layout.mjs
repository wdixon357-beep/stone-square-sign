import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../macos/Sources/StoneSquareSign/StoneSquareSignApp.swift');
const updater = read('../macos/Sources/StoneSquareSign/AppUpdater.swift');
const received = read('../macos/Sources/StoneSquareSign/ReceivedReports.swift');
const views = read('../macos/Sources/StoneSquareSign/Views.swift');
const treasury = read('../macos/Sources/StoneSquareSign/Treasury.swift');
const minutes = read('../macos/Sources/StoneSquareSign/MeetingMinutes.swift');
const agenda = read('../macos/Sources/StoneSquareSign/AgendaCreator.swift');
const reportGenerator = read('../macos/Sources/StoneSquareSign/ReportGenerator.swift');
const finalBrowser = read('../macos/Sources/StoneSquareSign/FinalReportBrowser.swift');
const buildingCalendar = read('../macos/Sources/StoneSquareSign/BuildingCalendar.swift');
const activity = read('../macos/Sources/StoneSquareSign/Activity.swift');
const api = read('../macos/Sources/StoneSquareSign/APIClient.swift');
const allWorkspaceSources = [views, received, treasury, minutes, agenda, reportGenerator, finalBrowser, buildingCalendar].join('\n');
const memberAccess = views.slice(views.indexOf('struct MemberAccessView: View'));

assert.match(app, /minWidth:\s*720/, 'the app must fit smaller Mac displays and split-screen windows');
assert.doesNotMatch(app, /minWidth:\s*1120/, 'the former oversized minimum must not return');
assert.match(updater, /visibleFrame/, 'restored windows must use the current screen bounds');
assert.match(updater, /didChangeScreenParametersNotification/, 'windows must be corrected after display changes');
assert.match(updater, /window\.setFrame\(frame, display: true, animate: false\)/, 'off-screen windows must be moved fully into view');
assert.match(received, /available\.size\.width < 760/, 'Received Reports must switch to a compact layout');
assert.doesNotMatch(received, /HSplitView/, 'Received Reports must not use the nested split control that displaces report titles');
assert.match(received, /reportList\.frame\(width: min\(max\(available\.size\.width \* 0\.32, 260\), 380\)\)/, 'the report list must have a bounded responsive width');
assert.match(received, /\.frame\(width: available\.size\.width, height: available\.size\.height\)[\s\S]*\.clipped\(\)/, 'Received Reports must stay inside its assigned pane');
assert.doesNotMatch(received, /LodgeDocumentPreview\(data: model\.pdf\)\.frame\(minWidth: 500\)/, 'the PDF preview must not force the workspace off-screen');
assert.match(views, /GeometryReader \{ available in[\s\S]*\.clipped\(\)/, 'every workspace page must remain bounded by the shared detail area');
assert.doesNotMatch(allWorkspaceSources, /HSplitView/, 'no Dashboard workspace may use the split control that can displace content under the sidebar');
assert.match(views, /struct AdaptiveWorkspaceSplit/, 'all two-pane workspaces must share one responsive layout');
assert.match(views, /available\.size\.width < 820/, 'the shared layout must change to one pane at compact widths');
assert.match(views, /struct AdaptiveControlBar/, 'dense action and filter rows must have a compact fallback');
assert.match(views, /LazyVGrid\(columns: \[GridItem\(\.adaptive\(minimum: 260\)/, 'dues summary tiles must wrap instead of clipping');
assert.match(views, /DuesPendingAttemptStore[\s\S]*byAccount:\[Int:DuesPendingAttempt\]/, 'uncertain native dues submissions must retain their attempt per account');
assert.match(views, /\.onAppear \{ restoreUnresolvedAttempt\(\) \}/, 'reopening the native dues form must restore an unresolved submission');
assert.match(views, /attemptedFingerprint=fingerprint[\s\S]*rememberAttempt\(\)[\s\S]*model\.request\("\/api\/dues\/adjustments"/, 'the native dues attempt must be saved before its POST');
assert.match(views, /catch ClientError\.rejected\(let detail\)[\s\S]*clearAttempt\(\)/, 'definitive validation errors must release the pending attempt for correction');
assert.doesNotMatch(views, /frame\(minWidth: 920/, 'document previews must be allowed to fit smaller Mac windows');
assert.match(buildingCalendar, /AdaptiveControlBar[\s\S]*calendarNavigation[\s\S]*scopePicker/, 'the calendar toolbar must stack at compact widths');
assert.doesNotMatch(buildingCalendar, /frame\(width: 790, height: 760\)/, 'the building request sheet must not force a fixed oversized window');
for (const [name, source] of Object.entries({ treasury, minutes, agenda, reportGenerator, finalBrowser, buildingCalendar })) {
  assert.match(source, /AdaptiveWorkspaceSplit/, `${name} must use the bounded shared workspace layout`);
}
assert.match(minutes, /AdaptiveControlBar[\s\S]*recordSummary\(record\)[\s\S]*recordActions\(record\)/, 'minutes handoff rows must reflow at compact widths');
assert.match(minutes, /recordActions[\s\S]*ViewThatFits\(in: \.horizontal\)[\s\S]*recordActionControls/, 'minutes status and claim controls must stack before they clip');
assert.match(views, /treasuryAlertButtons[\s\S]*HStack\(alignment: \.top[\s\S]*xmark\.circle\.fill/, 'Mac banking alerts must keep a compact dismiss control beside wrapped alert text');
assert.match(views, /if alertCount > 0 \{[\s\S]*minutesReviewAlertButtons[\s\S]*treasuryAlertButtons[\s\S]*buildingAlertButtons/, 'individual review alerts must remain reachable in the redesigned dashboard');
assert.match(views, /switch outcome \{\s*case \.opened: await model\.dismissTreasuryAlert\(alert\)\s*case \.noLongerPending: await model\.refreshTreasuryAlerts\(\)\s*case \.notOpened: break/, 'a blocked native Treasury Home alert must not be auto-dismissed');
assert.match(views, /@State private var alertsExpanded = false[\s\S]*Button \{\s*alertsExpanded\.toggle\(\)/, 'alerts must start compact and remain expandable so destination pages have room to load');
assert.match(views, /ScrollViewReader \{ scroll in[\s\S]*scroll\.scrollTo\("allDashboardTools", anchor: \.top\)/, 'Open Lodge Tools must move the visible page to the tool list');
assert.match(views, /allToolsExpanded = true\s*toolJump \+= 1/, 'Open Lodge Tools must reveal the list before moving to it');
assert.match(views, /struct DocumentRow[\s\S]*ViewThatFits\(in: \.horizontal\)[\s\S]*compactRow/, 'Live Queue rows must switch to a compact card before signer names collapse');
assert.match(views, /ScrollView \{[\s\S]*LazyVStack\(spacing: 9\)[\s\S]*ForEach\(filteredRecords\)[\s\S]*Text\("Next Step:/, 'Candidate Tracker must show readable record cards and full next steps at every window width');
assert.match(views, /TextField\("What is being asked"[\s\S]*editedFields:/, 'the native Warden review must allow the Worshipful Master to correct proposal wording');
assert.doesNotMatch(views, /use the web page\. This decides it as written/, 'the Mac app must not send the Worshipful Master to the website to edit a proposal');
assert.match(treasury, /Text\("Transactions"\)\.tag\(2\)/, 'the Mac treasurer editor must label its banking-history page clearly');
assert.ok(treasury.includes('Text("Transaction \\(i + 1)")'), 'each Mac transaction row must have a numbered heading');
assert.match(treasury, /LodgeCalendarDates\.displayDate[\s\S]*"Date not found"/, 'each Mac transaction row must show a readable bank date or a clear missing-date label');
assert.match(activity, /Dashboard Activity[\s\S]*Time by area/, 'the Mac administrator view must show activity for every account and time by work area');
assert.match(api, /treasuryRecordsRevision[\s\S]*event: treasury_changed/, 'the Mac report archive must receive live treasury revisions');
assert.match(memberAccess, /if model\.user\?\.role == "owner"[\s\S]*Text\(privateLink\)[\s\S]*\.textSelection\(\.enabled\)/,
  'a newly created private member link must be visible and selectable only in the owner workspace');
assert.match(memberAccess, /\.task\(id: model\.user\?\.id\)[\s\S]*clearPrivateLink\(\)[\s\S]*\.onDisappear \{ clearPrivateLink\(\) \}/,
  'the native private member link must clear when the account or workspace changes');
assert.match(memberAccess, /Picker\("Invitation email"[\s\S]*Choose an address[\s\S]*invitationEmail\(for: member\) == nil/,
  'multiple roster addresses must require an explicit email choice before inviting');
assert.match(finalBrowser, /onChange\(of: model\.treasuryRecordsRevision\)/, 'an open native treasury history must refresh after finalization');
assert.match(treasury, /requestLiveRefresh\(\)[\s\S]*refreshPending = true[\s\S]*consumePendingRefresh/, 'native treasury changes must be queued while the workspace is busy');
assert.match(treasury, /refreshInFlight[\s\S]*defer \{ refreshInFlight = false[\s\S]*consumePendingRefresh/, 'the Mac treasury workspace must replay a live refresh after an in-flight request');

console.log('PASS: every Mac split workspace remains on-screen, bounded, and usable at compact widths.');
