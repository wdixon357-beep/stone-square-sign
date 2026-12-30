const CLIENT_BUILD_VERSION = (() => {
  try {
    return new URL(document.currentScript.src).searchParams.get('v') || 'development';
  } catch {
    return 'development';
  }
})();

let easternTime;
const easternTimeReady = import(`/eastern-time.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`).then(module => { easternTime = module; });
let minutesDates;
const minutesDatesReady = import(`/minutes-dates.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`).then(module => { minutesDates = module; });
let minutesAttendance;
const minutesAttendanceReady = import(`/minutes-attendance.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`).then(module => { minutesAttendance = module; });
let minutesMeetingDetails;
const minutesMeetingDetailsReady = import(`/minutes-meeting-details.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`).then(module => { minutesMeetingDetails = module; });

const state = {
  legacyToken: localStorage.getItem('stone-square-sign-token') || '',
  authEpoch: 0,
  user: null,
  signingDocumentId: null,
  signingPdfObjectUrl: null,
  invitationToken: new URLSearchParams(window.location.search).get('invite') || '',
  invitationUrl: '',
  signatureRequired: false,
  signatureMode: 'drawn',
  selectedTypedStyle: 0,
  profileHasInk: false,
  realtimeAbort: null,
  refreshTimer: null,
  signatureObjectUrl: '',
  pdfObjectUrl: '',
  submissionProfiles: {},
  parsedDispensation: null,
  locationMatch: null,
  dispensationPreviewUrl: '',
  pendingReviewDocument: null,
  minutes: [],
  editingMinutesId: null,
  editingMinutesUpdatedAt: null,
  minutesPreviewUrl: '',
  minutesEditorDirty: false,
  minutesOfficerAttendanceEdited: false,
  minutesRecordsRefreshPending: false,
  reportHandoffExpiresAt: 0,
  reportHandoff: null,
  receivedReports: [],
  receivedReportObjectUrl: '',
  proposalDirty: false,
  dispensationDirty: false,
  minutesSourceDirty: false,
  emailDeliveryReady: null,
  duesLedger: null,
};
let treasuryWorkspace;
let checkOrdersWorkspace;
let checkOrdersWorkspaceLoading;
let assistantWorkspace;
let assistantWorkspaceLoading;
let signatureAuthorization;
let signatureAuthorizationLoading;
let pendingSignatureRequest = new URLSearchParams(window.location.search).get('signatureRequest');
let agendaWorkspace;
let correspondenceWorkspace;
let buildingCalendarWorkspace;
let activityWorkspace,activityTracker;
const requestedWorkspaceSection = new URLSearchParams(window.location.search).get('section');

const $ = (id) => document.getElementById(id);
const resetWorkspaceScroll = () => document.querySelector('.content')?.scrollTo?.({ top: 0, left: 0, behavior: 'auto' });
const modalFocusOrigins = new WeakMap();
const modalFocusSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const show = (element) => {
  element.classList.remove('hidden');
  if (element.classList.contains('modal')) {
    modalFocusOrigins.set(element, document.activeElement);
    element.setAttribute('aria-hidden', 'false');
    element.querySelector('.modal-body')?.scrollTo?.({ top: 0 });
    window.requestAnimationFrame(() => element.querySelector(modalFocusSelector)?.focus());
  }
};
const hide = (element) => {
  element.classList.add('hidden');
  if (element.classList.contains('modal')) {
    element.setAttribute('aria-hidden', 'true');
    const origin = modalFocusOrigins.get(element);
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    modalFocusOrigins.delete(element);
  }
};
const authMessage = $('authMessage');
const docMessage = $('docMessage');
const delay = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));
let memberWelcomeTimer;
const brotherSurname = name => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  while (parts.length > 1 && /^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i.test(parts.at(-1))) parts.pop();
  return parts.at(-1) || 'Brother';
};
const showMemberWelcome = user => {
  if (user?.role !== 'member') return;
  window.clearTimeout(memberWelcomeTimer);
  $('memberWelcomeName').textContent = `Welcome, Bro. ${brotherSurname(user.name)}`;
  show($('memberWelcome'));
  memberWelcomeTimer = window.setTimeout(() => hide($('memberWelcome')), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1600 : 2800);
};

const setMessage = (element, text, isError = false) => {
  element.textContent = text || '';
  element.classList.toggle('error', isError);
  element.classList.toggle('success', Boolean(text) && !isError);
  element.classList.remove('warning');
};
const escapeMarkup = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const notificationMessage = (success, payload) => {
  const warnings = Array.isArray(payload?.notificationWarnings) ? payload.notificationWarnings.filter(Boolean) : [];
  return [success, ...warnings].join(' ');
};
const setNotificationMessage = (element, success, payload) => {
  const warnings = Array.isArray(payload?.notificationWarnings) ? payload.notificationWarnings.filter(Boolean) : [];
  setMessage(element, notificationMessage(success, payload));
  element.classList.toggle('warning', warnings.length > 0);
  element.classList.toggle('success', warnings.length === 0);
};
const draftStorageKey = (name, userId = state.user?.id) => userId ? `ss22-web-draft:${userId}:${name}` : '';
const writeSessionDraft = (name, fields, userId = state.user?.id) => {
  const key = draftStorageKey(name, userId);
  if (!key) return;
  try { sessionStorage.setItem(key, JSON.stringify(Object.fromEntries(fields.map(id => [id, $(id).value])))); } catch {}
};
const clearSessionDraft = name => {
  const key = draftStorageKey(name);
  if (key) try { sessionStorage.removeItem(key); } catch {}
};
const restoreSessionDraft = (name, fields) => {
  const key = draftStorageKey(name);
  if (!key) return false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!saved || typeof saved !== 'object') return false;
    let restored = false;
    fields.forEach(id => { if (typeof saved[id] === 'string' && saved[id]) { $(id).value = saved[id]; restored = true; } });
    return restored;
  } catch { return false; }
};

const PROPOSAL_DRAFT_FIELDS = ['propTitle','propDetails','propEventDate','propEventTime','propLocation','propStreet','propCityState','propNote'];
const DISPENSATION_DRAFT_FIELDS = ['dispPasteDetails','dispTitle','dispRequestDate','dispRequestDetails','dispEventDate','dispEventTime','dispLocationName','dispStreet','dispCityState'];
const MINUTES_MEETING_DETAIL_SUFFIXES = ['MeetingDate','MeetingType','MeetingTypeOther','Degree','OpeningTime','ClosingTime','Presiding','Quorum','NextMeeting'];
const minutesMeetingDetailFieldIds = prefix => MINUTES_MEETING_DETAIL_SUFFIXES.map(suffix => `${prefix}${suffix}`);
const MINUTES_SOURCE_DRAFT_FIELDS = ['minutesSourceType','minutesTranscriptText', ...minutesMeetingDetailFieldIds('minutesIntake')];
const minutesIntakeSuggestions = new Map();
const untouchedSuggestion = controls => controls.every(([control, value]) => control.value === value);
const rememberMinutesSourceDraft = userId => {
  const unreviewed = new Set([...minutesIntakeSuggestions.values()].filter(untouchedSuggestion)
    .flatMap(controls => controls.map(([control]) => control.id)));
  writeSessionDraft('minutes-source', MINUTES_SOURCE_DRAFT_FIELDS.filter(id => !unreviewed.has(id)), userId);
};

const collectMinutesMeetingDetails = prefix => ({
  meetingDate: minutesDates.minutesDateValue($(`${prefix}MeetingDate`).value),
  meetingType: $(`${prefix}MeetingType`).value === 'other'
    ? $(`${prefix}MeetingTypeOther`).value.trim() : $(`${prefix}MeetingType`).value,
  degree: $(`${prefix}Degree`).value,
  openingTime: minutesMeetingDetails.formatMinutesClock($(`${prefix}OpeningTime`).value),
  closingTime: minutesMeetingDetails.formatMinutesClock($(`${prefix}ClosingTime`).value),
  presiding: $(`${prefix}Presiding`).value.trim(),
  quorum: $(`${prefix}Quorum`).value,
  nextMeeting: minutesDates.minutesDateValue($(`${prefix}NextMeeting`).value),
});

const validateMinutesMeetingDetails = (prefix, message) => {
  const details = collectMinutesMeetingDetails(prefix);
  const issues = minutesMeetingDetails.minutesMeetingDetailsIssues(details);
  if (issues.length) {
    setMessage(message, `Complete the meeting details before creating the draft. ${issues.join(' ')}`, true);
    const invalid = minutesMeetingDetailFieldIds(prefix).map(id => $(id)).find(control => !control.classList.contains('hidden') && !control.value.trim());
    (invalid || $(`${prefix}MeetingDate`)).focus();
    return null;
  }
  return minutesMeetingDetails.normalizeMinutesMeetingDetails(details);
};

const clearMinutesMeetingDetails = prefix => {
  minutesMeetingDetailFieldIds(prefix).forEach(id => { $(id).value = ''; });
  for (const suffix of ['MeetingDate','NextMeeting']) $(`${prefix}${suffix}Calendar`).value = '';
  $(`${prefix}MeetingTypeOther`).classList.add('hidden');
};

const reflectMinutesMeetingDetails = prefix => {
  $(`${prefix}MeetingTypeOther`).classList.toggle('hidden', $(`${prefix}MeetingType`).value !== 'other');
  for (const suffix of ['OpeningTime','ClosingTime']) {
    const control = $(`${prefix}${suffix}`);
    control.value = minutesMeetingDetails.formatMinutesClock(control.value);
  }
  for (const suffix of ['MeetingDate','NextMeeting']) {
    const control = $(`${prefix}${suffix}`);
    control.value = minutesDates.formatMinutesDate(control.value);
    $(`${prefix}${suffix}Calendar`).value = minutesDates.minutesDateParts(control.value)?.iso || '';
  }
};

const bindMinutesMeetingDetails = (prefix, draftName) => {
  const remember = editedId => {
    if (prefix === 'minutesIntake') {
      state.minutesSourceDirty = true;
      for (const [key, controls] of minutesIntakeSuggestions) {
        if (controls.some(([control]) => control.id === editedId)) minutesIntakeSuggestions.delete(key);
      }
      rememberMinutesSourceDraft();
      return;
    }
    const name = typeof draftName === 'function' ? draftName() : draftName;
    if (name) writeSessionDraft(name, minutesMeetingDetailFieldIds(prefix));
  };
  for (const id of minutesMeetingDetailFieldIds(prefix)) {
    $(id).addEventListener('input', () => remember(id));
    $(id).addEventListener('change', () => {
      if (id.endsWith('OpeningTime') || id.endsWith('ClosingTime')) $(id).value = minutesMeetingDetails.formatMinutesClock($(id).value);
      remember(id);
    });
  }
  $(`${prefix}MeetingType`).addEventListener('change', () => {
    const other = $(`${prefix}MeetingType`).value === 'other';
    $(`${prefix}MeetingTypeOther`).classList.toggle('hidden', !other);
    if (other) $(`${prefix}MeetingTypeOther`).focus();
  });
  for (const suffix of ['MeetingDate','NextMeeting']) {
    const id = `${prefix}${suffix}`;
    $(id).addEventListener('change', () => {
      $(id).value = minutesDates.formatMinutesDate($(id).value);
      $(`${id}Calendar`).value = minutesDates.minutesDateParts($(id).value)?.iso || '';
      remember(id);
    });
    $(`${id}Calendar`).addEventListener('change', () => {
      $(id).value = $(`${id}Calendar`).value ? minutesDates.formatMinutesDate($(`${id}Calendar`).value) : '';
      remember(id);
    });
  }
};

const restoreWebDrafts = () => {
  if (restoreSessionDraft('proposal', PROPOSAL_DRAFT_FIELDS)) {
    $('propEventTime').value = easternTime.formatEasternClockRange($('propEventTime').value);
    state.proposalDirty = true;
    setMessage($('proposalMessage'), 'An unfinished proposal from this tab has been restored.');
  }
  if (restoreSessionDraft('dispensation', DISPENSATION_DRAFT_FIELDS)) {
    const time = $('dispEventTime');
    time.value = easternTime.formatEasternClock(time.value) || time.value;
    state.dispensationDirty = true;
    setMessage($('builderMessage'), 'An unfinished dispensation from this tab has been restored.');
  }
  if (restoreSessionDraft('minutes-source', MINUTES_SOURCE_DRAFT_FIELDS)) {
    state.minutesSourceDirty = true;
    reflectMinutesMeetingDetails('minutesIntake');
    setMessage($('minutesMessage'), 'Your unfinished meeting source from this tab has been restored.');
  }
  restoreDuesEntryDraft();
};

const hasUnsavedWorkspace = section => ({
  proposals: state.proposalDirty,
  proposalReview: state.proposalReviewDirty,
  builder: state.dispensationDirty,
  minutes: state.minutesSourceDirty,
  treasury: Boolean(treasuryWorkspace?.dirty),
  checkOrders: typeof checkOrdersWorkspace !== 'undefined' && Boolean(checkOrdersWorkspace?.dirty),
  agenda: Boolean(typeof agendaWorkspace !== 'undefined' && agendaWorkspace?.dirty),
  correspondence: Boolean(correspondenceWorkspace?.dirty),
  calendar: Boolean(buildingCalendarWorkspace?.calendarDirty),
  building: Boolean(buildingCalendarWorkspace?.hasUnsavedRequest?.()),
  queue: Boolean($('accessControls')?.dirtyAccessKeys?.size),
  assistant: typeof assistantWorkspace !== 'undefined' && Boolean(assistantWorkspace?.dirty),
}[section] || false);

document.addEventListener('keydown', event => {
  const modal = [...document.querySelectorAll('.modal:not(.hidden)')].at(-1);
  if (!modal) return;
  if (event.key === 'Escape') {
    const close = modal.querySelector('.modal-close');
    if (close) { event.preventDefault(); close.click(); }
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...modal.querySelectorAll(modalFocusSelector)].filter(element => element.getClientRects().length);
  if (!focusable.length) { event.preventDefault(); modal.tabIndex = -1; modal.focus({ preventScroll: true }); return; }
  const first = focusable[0], last = focusable.at(-1);
  if (!modal.contains(document.activeElement) || !focusable.includes(document.activeElement)) {
    event.preventDefault(); (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

// Website updates must never replace entered report text or interrupt a request.
let webUpdateHasEntries = false;
let webUpdateLastActivity = Date.now();
let webUpdateRequests = 0;
let webUpdateCheckBusy = false;
let webUpdateDeferred = false;
try { webUpdateDeferred = sessionStorage.getItem('stone-square-web-update-deferred') === '1'; } catch {}
$('deferWebUpdate').addEventListener('click', () => {
  webUpdateDeferred = true;
  $('webUpdateBanner').classList.add('hidden');
  try { sessionStorage.setItem('stone-square-web-update-deferred', '1'); } catch {}
});
const noteWebActivity = () => { webUpdateLastActivity = Date.now(); };
const noteWebEntries = () => { webUpdateHasEntries = true; noteWebActivity(); };
document.addEventListener('input', noteWebEntries, true);
document.addEventListener('change', noteWebEntries, true);
document.addEventListener('pointerdown', event => {
  noteWebActivity();
  if (event.target.closest?.('canvas, [contenteditable="true"]')) noteWebEntries();
}, true);
document.addEventListener('keydown', noteWebActivity, true);
const webUpdateIsBusy = () => webUpdateRequests > 0 || Boolean(
  state.editingMinutesId || state.signingDocumentId || treasuryWorkspace?.busy || (typeof checkOrdersWorkspace !== 'undefined' && checkOrdersWorkspace?.busy) || buildingCalendarWorkspace?.requestBusy ||
  document.querySelector('.modal:not(.hidden)') ||
  [...document.querySelectorAll('button[disabled]')].some(button => button.getClientRects().length)
);
const checkForWebUpdate = async () => {
  if (webUpdateCheckBusy || webUpdateDeferred) return;
  webUpdateCheckBusy = true;
  try {
    const response = await fetch('/api/version', { cache: 'no-store' });
    if (!response.ok) return;
    const { version } = await response.json();
    if (webUpdateDeferred) return;
    const available = Boolean(version && version !== CLIENT_BUILD_VERSION);
    const banner = $('webUpdateBanner');
    banner.classList.toggle('hidden', !available);
    if (!available) return;
    const fieldFocused = document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]');
    if (!webUpdateHasEntries && !webUpdateIsBusy() && !fieldFocused && Date.now() - webUpdateLastActivity >= 30000) {
      window.location.reload();
      return;
    }
    banner.querySelector('span').textContent = webUpdateHasEntries
      ? 'Your current work stays open. Save it before updating, or get the update on your next visit.'
      : 'The website will update automatically when you are not working.';
  } catch {
    // A temporary connection interruption is handled by the live queue indicator.
  } finally { webUpdateCheckBusy = false; }
};

$('applyWebUpdate').addEventListener('click', () => {
  if (webUpdateIsBusy()) {
    $('webUpdateBanner').querySelector('span').textContent = 'Your current work is still open. Choose Later to keep working, or finish and close the editor before updating.';
    return;
  }
  if (webUpdateHasEntries && !window.confirm('Reload for the website update? Any entries you have not saved will be lost. Select Cancel to return and save your work.')) return;
  window.location.reload();
});
window.setTimeout(checkForWebUpdate, 1500);
window.setInterval(checkForWebUpdate, 30000);

const newIncidentReference = () => `SS22-${Array.from(crypto.getRandomValues(new Uint8Array(4)), value => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
let reliabilityNoticeTimer;
let reliabilityNoticeSourceKey = '';
const showReliabilityNotice = ({ title, message, recovered = false, dismissAfter = 0, sourceKey = '' }) => {
  reliabilityNoticeSourceKey = sourceKey;
  window.clearTimeout(reliabilityNoticeTimer);
  $('reliabilityNoticeTitle').textContent = title;
  $('reliabilityNoticeMessage').textContent = message;
  $('reliabilityNoticeIcon').textContent = recovered ? '✓' : '!';
  $('reliabilityNotice').classList.toggle('recovered', recovered);
  show($('reliabilityNotice'));
  if (dismissAfter) reliabilityNoticeTimer = window.setTimeout(() => {
    reliabilityNoticeSourceKey = ''; hide($('reliabilityNotice'));
  }, dismissAfter);
};
$('dismissReliabilityNotice')?.addEventListener?.('click', () => {
  reliabilityNoticeSourceKey = ''; hide($('reliabilityNotice'));
});
const incidentActor = () => ({
  actorUserId: state.user?.id == null ? null : String(state.user.id),
  actorOrigin: typeof location.origin === 'string' && location.origin !== 'null' ? location.origin : null,
});
const incidentMatchesCurrentActor = incident => {
  const current = incidentActor();
  return current.actorUserId !== null && current.actorOrigin !== null
    && incident.actorUserId != null && String(incident.actorUserId) === current.actorUserId
    && incident.actorOrigin === current.actorOrigin;
};
const incidentQueueKey = 'ss22-pending-incidents-v1';
const queuedIncidents = () => { try { return JSON.parse(localStorage.getItem(incidentQueueKey) || '[]'); } catch { return []; } };
const queueIncidents = incidents => {
  try {
    const pending = new Map(queuedIncidents().map(item => [item.reference, item]));
    for (const incident of incidents) {
      const previous = pending.get(incident.reference);
      // Retrying or closing an existing incident never changes its originating
      // actor. Legacy entries without identity remain unattributed.
      const actor = previous
        ? {actorUserId: previous.actorUserId ?? null, actorOrigin: previous.actorOrigin ?? null}
        : Object.hasOwn(incident, 'actorUserId') || Object.hasOwn(incident, 'actorOrigin')
          ? {actorUserId: incident.actorUserId ?? null, actorOrigin: incident.actorOrigin ?? null}
          : incidentActor();
      pending.delete(incident.reference);
      pending.set(incident.reference, {...incident, ...actor});
    }
    localStorage.setItem(incidentQueueKey, JSON.stringify([...pending.values()]));
  } catch {}
};
const queueIncident = incident => queueIncidents([incident]);
const sendIncident = async incident => {
  try {
    return await fetch('/api/activity/incidents', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Stone-Square-Client': 'web', ...(state.legacyToken ? { Authorization: `Bearer ${state.legacyToken}` } : {}) },
      body: JSON.stringify(Object.fromEntries(Object.entries(incident).filter(([key]) => key !== 'actorOrigin'))),
    });
  } catch { return null; }
};
let flushingIncidents = false;
let incidentDeliveryPausedUntil = 0;
const flushQueuedIncidents = async () => {
  if (flushingIncidents || !state.user || navigator.onLine === false || Date.now() < incidentDeliveryPausedUntil) return;
  flushingIncidents = true;
  try {
    const pending = queuedIncidents(), delivered = new Map();
    // Recoveries from a long interruption may queue many references. Avoid a
    // burst of writes and leave the remainder for the next successful check.
    let attempted = 0;
    for (const incident of pending) {
      if (attempted >= 16 || navigator.onLine === false) break;
      if (!incidentMatchesCurrentActor(incident)) continue;
      attempted += 1;
      const response = await sendIncident(incident);
      if (response?.ok) delivered.set(incident.reference, JSON.stringify(incident));
      else if (!response || response.status !== 409) {
        if (response?.status === 429 || response?.status === 503) {
          incidentDeliveryPausedUntil = Date.now() + (retryAfterSeconds(response.headers.get('retry-after')) || 30) * 1000;
        }
        break;
      }
    }
    // A successful request may queue recovery while its earlier failure is
    // still being delivered. Remove only the exact events this flush sent.
    const latest = queuedIncidents();
    const remaining = latest.filter(incident => delivered.get(incident.reference) !== JSON.stringify(incident));
    localStorage.setItem(incidentQueueKey, JSON.stringify(remaining));
  } catch {} finally { flushingIncidents = false; }
};
const incidentPayload = ({ reference, path, method, status, category, state: incidentState, area, actor }) => ({
  reference, path: String(path || location.pathname).split('?')[0], method, status: Number(status) || 0,
  category, state: incidentState, area: area || state.activeSection || 'home',
  ...(actor ?? incidentActor()),
});


// One background incident per route and login survives poll retries. A later
// successful poll for that route resolves its incident without touching work on screen.
const backgroundIncidentAreas = {
  'GET /api/building/alerts': 'building',
  'GET /api/minutes/review-alerts': 'minutes',
  'GET /api/minutes/completion-alerts': 'minutes',
  'GET /api/correspondence/alerts': 'correspondence',
  'GET /api/treasury/alerts': 'treasury',
  'POST /api/activity/heartbeat': 'activity',
  'POST /api/activity/interaction': 'activity',
};
const backgroundIncidents = new Map();
let backgroundIncidentSession;
const syncBackgroundIncidentSession = () => {
  const session = JSON.stringify([state.authEpoch, state.user?.id, location.origin]);
  if (session === backgroundIncidentSession) return;
  backgroundIncidents.clear();
  if (reliabilityNoticeSourceKey) {
    window.clearTimeout(reliabilityNoticeTimer);
    reliabilityNoticeSourceKey = '';
    hide($('reliabilityNotice'));
  }
  backgroundIncidentSession = session;
};
const retryAfterSeconds = (header, fallback) => {
  if (header) {
    const seconds = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
    if (Number.isFinite(seconds)) return Math.max(0, seconds);
  }
  const seconds = Number(fallback);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
};
const beginBackgroundIncidentCheck = key => {
  let feed = backgroundIncidents.get(key);
  if (!feed) {
    feed = { requests: 0, latestResult: 0, incident: null, serviceReferences: new Set(), retryAt: 0 };
    backgroundIncidents.set(key, feed);
  }
  return { feed, request: ++feed.requests };
};
const showBuildingReminderFailure = (key, incident) => {
  const anotherNoticeIsVisible = !$('reliabilityNotice').classList.contains('hidden')
    && reliabilityNoticeSourceKey !== key;
  if (incident.notified || anotherNoticeIsVisible) return;
  incident.notified = true;
  showReliabilityNotice({
    title: 'Building Requests reminders are unavailable.',
    message: `The background reminder check could not refresh. Any previously loaded reminders are retained. Incident ${incident.reference} was recorded.`,
    sourceKey: key,
  });
};

const apiFetch = async (path, init = {}, onSuccessResponse) => {
  syncBackgroundIncidentSession();
  webUpdateRequests += 1;
  try {
  const { background = false, ...requestInit } = init;
  const method = String(requestInit.method || 'GET').toUpperCase();
  const mayRetry = method === 'GET' || method === 'HEAD';
  const route = String(path).split('?')[0];
  const routeKey = `${method} ${route}`;
  const passiveBuildingReminders = routeKey === 'GET /api/building/alerts';
  // Periodic access verification is quiet, while manual sign-in still explains
  // connection failures and keeps its existing retry behavior.
  const backgroundArea = backgroundIncidentAreas[routeKey]
    || (background && routeKey === 'GET /api/auth/me' ? 'settings' : null);
  const showGenericNotice = !backgroundArea;
  const observation = backgroundArea ? beginBackgroundIncidentCheck(routeKey) : null;
  const cooldown = observation?.feed;
  if (cooldown?.retryAt > Date.now()) {
    throw Object.assign(new Error('This background check will resume when the service is ready.'), {status: 503, incidentReference: cooldown.incident?.reference});
  }
  const requestUserId = state.user?.id, requestAuthEpoch = state.authEpoch;
  const requestActor = incidentActor();
  const isCurrent = () => state.user?.id === requestUserId && state.authEpoch === requestAuthEpoch
    && incidentActor().actorOrigin === requestActor.actorOrigin;
  const observeBackground = () => {
    if (!isCurrent() || observation.request < observation.feed.latestResult) return null;
    observation.feed.latestResult = observation.request;
    return observation.feed;
  };
  let incidentReference = '';
  let serviceIncidentReference = '';
  const serviceReferences = observation?.feed.serviceReferences || new Set();
  const recordFailure = (status, category) => {
    if (!observation) {
      queueIncident(incidentPayload({reference: incidentReference, path, method, status, category, state:'open', actor: requestActor}));
      return true;
    }
    const feed = observeBackground();
    if (!feed) return false;
    const incident = feed.incident ??= {reference: incidentReference, notified: false};
    incidentReference = incident.reference;
    // Keep recurring observations on the same reference. Report a different
    // failure type once so an HTTP error is visible after an earlier disconnect.
    if (incident.category !== category || incident.status !== status) {
      incident.category = category;
      incident.status = status;
      queueIncident(incidentPayload({reference: incidentReference, path, method, status, category, state:'open', actor: requestActor, area: backgroundArea}));
    }
    if (passiveBuildingReminders) showBuildingReminderFailure(routeKey, incident);
    return true;
  };
  const recordSuccess = status => {
    const latest = observation ? observeBackground() : null;
    if (observation && !latest) return;
    const previous = latest?.incident;
    if (latest) {
      latest.incident = null;
      latest.retryAt = 0;
    }
    const reference = previous?.reference || incidentReference;
    const resolvedReferences = new Set(serviceReferences);
    serviceReferences.clear();
    if (reference) resolvedReferences.add(reference);
    if (!resolvedReferences.size) return;
    queueIncidents([...resolvedReferences].map(reference => incidentPayload({
      reference, path, method, status, category:'temporary_connection', state:'recovered', actor:requestActor, area:backgroundArea,
    })));
    if (passiveBuildingReminders && previous && reliabilityNoticeSourceKey === routeKey && !$('reliabilityNotice').classList.contains('hidden')) {
      showReliabilityNotice({
        title: 'Building Requests reminders are available again.',
        message: `The reminder check completed successfully. Incident ${reference} recovered.`,
        recovered: true, dismissAfter: 6000, sourceKey: routeKey,
      });
    } else if (showGenericNotice && isCurrent()) {
      showReliabilityNotice({ title: 'The dashboard is back online.', message: `You can continue. Incident ${reference} recovered automatically.`, recovered: true, dismissAfter: 6000 });
    }
  };
  for (let attempt = 1; attempt <= (mayRetry ? 2 : 1); attempt += 1) {
    requestInit.signal?.throwIfAborted();
    if (attempt > 1 && !isCurrent()) throw Object.assign(new Error('Your sign-in changed while the dashboard was reconnecting.'), {status: 409});
    try {
      const response = await fetch(path, {
        ...requestInit,
        credentials: 'same-origin',
        headers: {
          ...(requestInit.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          'X-Stone-Square-Client': 'web',
          ...(state.legacyToken ? { Authorization: `Bearer ${state.legacyToken}` } : {}),
          ...(requestInit.headers || {}),
        },
      });
      const type = response.headers.get('content-type') || '';
      const payload = type.includes('application/json') ? await response.json() : await response.blob();
      if (response.ok) {
        if (onSuccessResponse) onSuccessResponse(response);
        recordSuccess(response.status);
        if (isCurrent()) void flushQueuedIncidents();
        return payload;
      }
      const retryable = response.status >= 500 || response.status === 408 || response.status === 429 || payload?.retryable === true;
      incidentReference ||= payload?.incidentReference || newIncidentReference();
      if (retryable && typeof payload?.incidentReference === 'string') {
        serviceIncidentReference = payload.incidentReference;
        // A route warning is deduplicated locally, but each reference returned by
        // the server names a separate record. Retain those references for recovery.
        if ((!observation || isCurrent()) && /^SS22-[A-Z0-9]{6,16}$/.test(serviceIncidentReference)) {
          serviceReferences.add(serviceIncidentReference);
        }
      }
      const retryAfter = retryAfterSeconds(response.headers.get('retry-after'), payload?.retryAfterSeconds);
      // Never defeat a longer Retry-After with an immediate retry or the next scheduled poll.
      if (retryable && observation && retryAfter > 3) {
        const feed = observeBackground();
        if (feed) feed.retryAt = Date.now() + retryAfter * 1000;
      }
      if (mayRetry && retryable && attempt === 1 && isCurrent() && retryAfter <= 3) {
        if (showGenericNotice) showReliabilityNotice({ title: 'Oops, something went wrong.', message: `The dashboard is retrying now. Incident ${incidentReference}.` });
        await delay(Math.min(3000, Math.max(1000, (retryAfter || 2) * 1000)));
        continue;
      }
      if (retryable && recordFailure(response.status, 'service_response') && isCurrent()) {
        void flushQueuedIncidents();
        if (showGenericNotice) showReliabilityNotice({ title: 'This action could not be completed.', message: `Incident ${incidentReference} was recorded. The hosted monitor checks the service again within 30 minutes.` });
      }
      throw Object.assign(new Error(payload?.error || 'The request could not be completed.'), { status: response.status, incidentReference, serviceIncidentReference });
    } catch (error) {
      if (requestInit.signal?.aborted || Number.isInteger(error?.status)) throw error;
      incidentReference ||= newIncidentReference();
      if (mayRetry && attempt === 1 && isCurrent() && navigator.onLine) {
        if (showGenericNotice) showReliabilityNotice({ title: 'Oops, something went wrong.', message: `The dashboard is reconnecting now. Incident ${incidentReference}.` });
        await delay(1800);
        continue;
      }
      if (recordFailure(0, navigator.onLine ? 'network_error' : 'offline') && showGenericNotice && isCurrent()) {
        showReliabilityNotice({ title: navigator.onLine ? 'This action could not be completed.' : 'This device is offline.', message: `Incident ${incidentReference} is saved. The dashboard will report it when the connection returns; the hosted monitor checks again within 30 minutes.` });
      }
      throw Object.assign(new Error(`The dashboard could not connect. Incident ${incidentReference}.`), { incidentReference });
    }
  }
  } finally { webUpdateRequests -= 1; }
};

window.addEventListener('online', () => { void flushQueuedIncidents(); });
window.addEventListener('error', event => {
  if (!state.user) return;
  const reference = newIncidentReference();
  queueIncident(incidentPayload({ reference, path: location.pathname, method: 'UI', status: 0, category: 'interface_error', state: 'open' }));
  void flushQueuedIncidents();
  showReliabilityNotice({ title: 'Oops, something went wrong.', message: `The problem was recorded as ${reference}. You can keep working or refresh this screen.` });
});
window.addEventListener('unhandledrejection', () => {
  if (!state.user) return;
  const reference = newIncidentReference();
  queueIncident(incidentPayload({ reference, path: location.pathname, method: 'UI', status: 0, category: 'interface_task_error', state: 'open' }));
  void flushQueuedIncidents();
  showReliabilityNotice({ title: 'Oops, something went wrong.', message: `The problem was recorded as ${reference}. You can keep working or refresh this screen.` });
});

const setActiveTab = (which) => {
  const mapping = {
    login: ['showLogin', 'loginForm'],
    register: ['showRegister', 'registerForm'],
    reset: ['showReset', 'forgotForm'],
  };
  Object.values(mapping).forEach(([buttonId, formId]) => {
    $(buttonId).classList.remove('active');
    $(buttonId).setAttribute('aria-selected', 'false');
    $(buttonId).tabIndex = -1;
    hide($(formId));
  });
  $(mapping[which][0]).classList.add('active');
  $(mapping[which][0]).setAttribute('aria-selected', 'true');
  $(mapping[which][0]).tabIndex = 0;
  show($(mapping[which][1]));
  setMessage(authMessage, '');
};

const roleLabel = (role) => ({
  owner: 'Worshipful Master / Administrator',
  secretary: 'Secretary',
  assistant_secretary: 'Assistant Secretary',
  treasurer: 'Treasurer',
  assistant_treasurer: 'Assistant Treasurer',
  treasury_preparer: 'Treasury Report Preparer',
  officer: 'Lodge Officer',
  member: 'Lodge Member',
  viewer: 'Lodge Viewer',
  warden: 'Warden',
}[role] || 'Signer');

const initials = (name) => name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
const formatDate = value => easternTime.formatEasternTimestamp(value, 'Date unavailable');

/* An event date is a calendar day, not an instant. Parsing "2026-10-10" with new Date()
 * reads it as UTC midnight and shows the day before to anyone east of Greenwich, so build
 * the day from its own parts. */
const eventDayLabel = (value) => {
  const [y, m, d] = String(value || '').split('-').map(Number);
  if (!y || !m || !d) return value || '';
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    .format(new Date(y, m - 1, d));
};

const monthDayYearLabel = (value) => {
  const [y, m, d] = String(value || '').split('-').map(Number);
  if (!y || !m || !d) return value || 'Date needs review';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    .format(new Date(y, m - 1, d));
};

const easternGreeting = () => {
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    hour: '2-digit', hourCycle: 'h23', timeZone: 'America/New_York',
  }).format(new Date()));
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
};

/* Who is ever asked for a saved signature. An allowlist, so a new role is never trapped
 * behind the forced signature modal that has no dismiss control. */
const can = (permission, user = state.user) => user?.role === 'owner' || Boolean(user?.permissions?.includes(permission));
const signatureProfileLocked = (user = state.user) => user?.role === 'owner' && user?.signatureProfileLocked === true;
const approvedSignatureExplanation = 'Your approved blue handwritten signature is saved and will be used when you review and sign a document. It cannot be replaced here.';
const DUES_MANAGEMENT_ROLES = new Set(['owner', 'secretary', 'assistant_secretary', 'treasurer', 'assistant_treasurer']);
const canManageDues = (user = state.user) => DUES_MANAGEMENT_ROLES.has(user?.role) && can('dues.manage', user);
const canOpenCheckOrders = (user = state.user) => ['owner', 'secretary', 'assistant_secretary', 'treasurer', 'assistant_treasurer'].includes(user?.role);

const applyWorkspacePermissions = user => {
  if (!canManageDues(user) || !can('dues.ledger', user)) {
    if (!$('duesYearModal').classList.contains('hidden')) closeDuesYear();
    if (state.duesLedger) delete state.duesLedger.zeffyPayments;
  }
  $('minutesPageDescription').textContent = can('minutes.prepare', user) ? 'Prepare and review meeting minutes. The preparing officer attests, and the Worshipful Master reviews and authorizes distribution.' : 'Read finalized meeting minutes.';
  $('minutesMenuDescription').textContent = can('minutes.prepare', user) ? 'Prepare, review and attest to meeting records' : 'Read finalized meeting minutes';
  $('treasuryMenuDescription').textContent = can('treasury.prepare', user) ? (can('treasury.upload', user) ? 'Upload records, prepare and review reports' : 'Prepare reports and review assigned banking records') : (can('treasury.upload', user) ? 'Provide banking records and read finalized reports' : 'Read finalized treasurer reports');
  document.querySelectorAll('.building-only').forEach(element => element.classList.toggle('hidden', !(can('building.view', user) || can('building.request', user))));
  document.querySelectorAll('.calendar-only').forEach(element => element.classList.toggle('hidden', !can('calendar.view', user)));
  const maySeeTreasury = can('treasury.view', user) || can('treasury.prepare', user) || can('treasury.upload', user);
  document.querySelectorAll('.treasury-only').forEach(el => el.classList.toggle('hidden', !maySeeTreasury));
  document.querySelectorAll('.check-orders-only').forEach(el => el.classList.toggle('hidden', !canOpenCheckOrders(user)));
  if (!canOpenCheckOrders(user)) checkOrdersWorkspace?.dispose();
  ['reportsNav','reportsMenuCard'].forEach(id => $(id).classList.toggle('hidden', !can('reports.create', user)));
  const mayPrepareCorrespondence = ['owner', 'secretary', 'assistant_secretary'].includes(user.role) && can('reports.create', user);
  ['correspondenceNav','correspondenceMenuCard'].forEach(id => $(id).classList.toggle('hidden', !mayPrepareCorrespondence));
  $('settingsNav').classList.toggle('hidden', !can('settings.manage', user));
  $('settingsName').textContent = user.name; $('settingsEmail').textContent = user.email;
  $('settingsSignature').classList.toggle('hidden', !can('signature.manage', user));
  $('settingsSignature').textContent = signatureProfileLocked(user) ? 'View my saved signature' : 'Manage my signature';
  $('changeSignatureFromSign').classList.toggle('hidden', signatureProfileLocked(user));
  $('candidateMenuDescription').textContent = can('candidates.edit', user) ? 'View and update candidate records' : 'View candidate records';
  $('profileButton').classList.toggle('hidden',!can('signature.manage', user));
  $('whoami').textContent = user.name;
  $('userRole').textContent = roleLabel(user.role);
  $('userInitials').textContent = initials(user.name);
  $('builderMasterName').textContent = user.name;
  $('landingGreeting').textContent = `${easternGreeting()}, ${user.name}`;
  $('landingRole').textContent = roleLabel(user.role);
  if (user.role !== 'owner') { assistantWorkspace?.dispose(); signatureAuthorization?.dispose(); }
  document.querySelectorAll('.owner-only').forEach((element) => {
    element.classList.toggle('hidden', user.role !== 'owner');
  });
  /* Wardens can read Lodge status and submit their own proposals. Administrative
   * decisions remain restricted by the server and the owner controls. */
  document.querySelectorAll('.warden-only').forEach((element) => {
    element.classList.toggle('hidden', user.role === 'owner' || !can('proposals.create', user));
  });
  const line = document.querySelector('.landing-head p:not(.eyebrow)');
  if (line) line.textContent = user.role === 'warden' ? 'View Lodge status, prepare reports, and follow your dispensation proposals.' : 'Review what needs attention and open your Lodge tools.';
  document.querySelectorAll('.signer-only').forEach((element) => {
    element.classList.toggle('hidden', !can('documents.status', user));
  });
  /* Dues names the men who are behind, so a viewer is not shown the tile at all.
   * The server refuses him regardless; this avoids dangling a locked door. */
  document.querySelectorAll('.candidate-only').forEach(element => element.classList.toggle('hidden', !can('candidates.view', user)));
  $('approvalsNav').classList.toggle('hidden', !can('documents.status', user) || !['owner','secretary','assistant_secretary','signer','viewer'].includes(user.role));
  const maySeeDues = can('dues.ledger', user);
  const maySeeOwnDues = can('dues.self', user);
  const maySeeMinutes = can('minutes.view', user) || can('minutes.prepare', user);
  document.querySelectorAll('.dues-ledger-only').forEach((element) => {
    element.classList.toggle('hidden', !maySeeDues);
  });
  document.querySelectorAll('.dues-self-only').forEach(element => element.classList.toggle('hidden', !maySeeOwnDues));
  document.querySelectorAll('.dues-manage-only').forEach(element => element.classList.toggle('hidden', !canManageDues(user)));
  document.querySelectorAll('.suggestions-only').forEach(element => element.classList.toggle('hidden', !can('suggestions.create', user)));
  document.querySelectorAll('.minutes-only').forEach((element) => {
    element.classList.toggle('hidden', !maySeeMinutes);
  });
  document.querySelectorAll('.preparer-only').forEach((element) => {
    element.classList.toggle('hidden', !can('minutes.prepare', user));
  });
  if (typeof refreshDashboardNavigation === 'function') refreshDashboardNavigation();
  return { maySeeTreasury, maySeeMinutes };
};

const clearMemberAccessInvite = () => {
  $('memberAccessInviteUrl').value = '';
  hide($('memberAccessInviteResult'));
};

const enterWorkspace = async (user, session, { freshLogin = false } = {}) => {
  assistantWorkspace?.dispose();
  signatureAuthorization?.dispose();
  checkOrdersWorkspace?.dispose();
  state.user = user;
  state.duesLedger = null;
  state.duesLoaded = false;
  $('duesYearOpen').disabled = true;
  closeDuesDetail();
  legacyReportBridge.request();
  clearMemberAccessInvite();
  homeAlertsLoaded = false;
  clearHomeDrafts();
  const sessionDays = Number(session?.lifetimeDays);
  const hasSessionPolicy = Number.isFinite(sessionDays) && sessionDays >= 1;
  $('sessionNotice').classList.toggle('hidden', !hasSessionPolicy);
  $('sessionDetails').classList.toggle('hidden', !hasSessionPolicy);
  if (hasSessionPolicy) {
    const olderSession = session?.expiresAt?.startsWith('9999-');
    $('sessionNoticeTitle').textContent = olderSession
      ? 'Your older sign-in is still active on this device.'
      : `You will stay signed in for ${sessionDays} days on this device.`;
    $('sessionNoticeBody').textContent = olderSession
      ? 'This sign-in follows an earlier expiration policy. Your browser may ask you to sign in again. Sign out when you are finished on a shared device.'
      : 'Your sign-in renews automatically when you use this device near the end of that period. Sign out when you are finished on a shared device.';
  }
  if(!activityWorkspace){const {ActivityWorkspace,ActivityTracker}=await import('/activity.js');activityWorkspace=new ActivityWorkspace({api:apiFetch,user:()=>state.user});activityTracker=new ActivityTracker({api:apiFetch,signedIn:()=>Boolean(state.user)});}
  if (!buildingCalendarWorkspace) { const { BuildingCalendarWorkspace } = await import('/building-calendar.js'); buildingCalendarWorkspace = new BuildingCalendarWorkspace({api: apiFetch, user: () => state.user}); }
  if (!treasuryWorkspace) { const { TreasuryWorkspace } = await import('/treasury.js'); treasuryWorkspace = new TreasuryWorkspace({ api: apiFetch, user: () => state.user }); }
  if (!agendaWorkspace && user.role === 'owner') { const { AgendaWorkspace } = await import('/agenda.js'); agendaWorkspace = new AgendaWorkspace({ api: apiFetch, user: () => state.user }); }
  if (!correspondenceWorkspace && ['owner', 'secretary', 'assistant_secretary'].includes(user.role) && can('reports.create', user)) {
    const { CorrespondenceWorkspace } = await import('/correspondence.js');
    correspondenceWorkspace = new CorrespondenceWorkspace({ api: apiFetch, user: () => state.user });
  }
  applyWorkspacePermissions(user);
  if (user.role === 'owner' && state.emailDeliveryReady === false) {
    $('serviceHealthAlert').innerHTML = '<strong>Email delivery needs attention.</strong><p>Invitations, password reset codes, and record notifications are saved, but email cannot leave the dashboard until the mail service is connected.</p>';
    show($('serviceHealthAlert'));
  } else hide($('serviceHealthAlert'));
  resetMinutesPreparationContext();
  restoreWebDrafts();
  const supportedDeepLinks = new Set(['home','building','calendar','reports','correspondence','minutes','treasury','checkOrders','dues','myDues','suggestions','queue','proposals','settings','agenda','activity','receivedReports','assistant','attestations']);
  showWorkspaceSection(supportedDeepLinks.has(requestedWorkspaceSection) ? requestedWorkspaceSection : 'home');
  hide($('authCard'));
  show($('appCard'));
  if (freshLogin) showMemberWelcome(user);
  await refreshMinutesReviewAlerts();
  await refreshBuildingAlerts();
  await refreshCorrespondenceAlerts();
  await refreshTreasuryAlerts();
  homeAlertsLoaded = true;
  renderHomeAlertSummary();
  const [documents] = await Promise.all([
    renderDocuments(),
    user.role === 'owner' ? renderOfficers() : Promise.resolve(),
    user.role === 'owner' ? loadSubmissionProfiles() : Promise.resolve(),
  ]);
  if (user.hasSignature || !can('signature.manage', user)) showPendingSignatureNotice(user, documents || []);
  startRealtime();
  /* Only roles that actually sign are asked for a signature. This modal has no close button
   * when forced, so a role that can never sign would be trapped behind it with no way out. */
  if (pendingSignatureRequest) {
    const id = pendingSignatureRequest; pendingSignatureRequest = null;
    void openSignatureAuthorization(id);
  } else if (!user.hasSignature && can('signature.manage', user) && !signatureProfileLocked(user)) window.setTimeout(() => openSignatureSetup(true), 150);
};

// Refresh access without rebuilding forms, clearing drafts, or restarting the workspace.
let permissionRefreshBusy = false;
const refreshSessionPermissions = async () => {
  if (permissionRefreshBusy || !state.user) return;
  permissionRefreshBusy = true;
  const userId = state.user.id;
  const authEpoch = state.authEpoch;
  try {
    const { user } = await apiFetch('/api/auth/me', { background: true });
    if (!state.user || !user || state.authEpoch !== authEpoch || user.id !== userId || user.id !== state.user.id) return;
    const roleChanged = state.user.role !== user.role;
    const before = JSON.stringify([state.user.role, [...(state.user.permissions || [])].sort(), signatureProfileLocked(state.user), state.user.hasSignature]);
    const after = JSON.stringify([user.role, [...(user.permissions || [])].sort(), signatureProfileLocked(user), user.hasSignature]);
    state.user = user;
    legacyReportBridge.request();
    if (before === after) return;
    if (roleChanged && typeof checkOrdersWorkspace !== 'undefined') checkOrdersWorkspace?.dispose();
    applyWorkspacePermissions(user);
    showWorkspaceSection(state.activeSection || 'home', { skipLoad: true });
    if (roleChanged && state.activeSection === 'checkOrders') void openCheckOrdersWorkspace();
    clearHomeDrafts();
    if (state.activeSection === 'home') {
      void refreshHomeCalendar();
      void refreshHomeDrafts();
    }
    treasuryWorkspace?.refreshPermissions();
    buildingCalendarWorkspace?.refreshPermissions();
    if (can('documents.status')) void renderDocuments();
    if (!can('documents.sign')) hide($('signModal'));
    if (!can('minutes.prepare') || !can('minutes.view')) {
      clearMinutesSavedSource();
      hide($('minutesEditorModal'));
      hide($('minutesClaimModal'));
    }
    if (!can('signature.manage')) hide($('signatureSetupModal'));
    else if (signatureProfileLocked(user) && !$('signatureSetupModal').classList.contains('hidden')) void openSignatureSetup(false);
    $('permissionRefreshNotice').textContent = 'Your access has been updated. Entries on this page have been kept.';
    show($('permissionRefreshNotice'));
  } catch(error) {
    if ((error.status === 401 || error.status === 403) && state.authEpoch === authEpoch && state.user?.id === userId) {
      state.realtimeAbort?.abort();
      state.authEpoch += 1;
      state.user = null;
      legacyReportBridge.clear();
      clearHomeDrafts();
      if (typeof assistantWorkspace !== 'undefined') assistantWorkspace?.dispose();
      signatureAuthorization?.dispose();
      if (typeof checkOrdersWorkspace !== 'undefined') checkOrdersWorkspace?.dispose();
      clearMemberAccessInvite();
      clearMinutesSavedSource();
      hide($('appCard')); document.querySelectorAll('.modal').forEach(hide); show($('authCard'));
      setMessage(authMessage, 'Your session is no longer authorized. Sign in again to continue.', true);
    }
  } finally { permissionRefreshBusy = false; }
};
window.setInterval(refreshSessionPermissions, 30000);
window.addEventListener('focus', refreshSessionPermissions);

const applySubmissionProfiles = () => {
  const owner = state.submissionProfiles.worshipful_master;
  $('dispMasterAddress').value = owner?.address || '';
  $('confirmSubmissionProfiles').checked = false;
  $('submissionProfilePrompt').textContent = owner
    ? `Yes, use ${owner.address} as my Worshipful Master address for this submission.`
    : 'Yes, use this Worshipful Master address for this submission.';
};

const fillFormFromParsedDispensation = () => {
  const fields = state.parsedDispensation?.fields;
  if (!fields) return;
  $('dispTitle').value = fields.title;
  $('dispRequestDate').value = fields.requestDate || easternTime.easternDateKey();
  $('dispRequestDetails').value = fields.requestDetails;
  $('dispEventDate').value = fields.eventDate;
  $('dispEventTime').value = easternTime.formatEasternClock(fields.eventTime);
  $('dispLocationName').value = fields.locationName;
  $('dispStreet').value = fields.streetAddress;
  $('dispCityState').value = fields.cityState;
  applySubmissionProfiles();
  if (fields.worshipfulMasterAddress) $('dispMasterAddress').value = fields.worshipfulMasterAddress;
  $('confirmSubmissionProfiles').checked = false;
  const parsedFields = [
    'dispTitle', 'dispRequestDate', 'dispRequestDetails', 'dispEventDate',
    'dispEventTime', 'dispLocationName', 'dispStreet', 'dispCityState',
  ];
  parsedFields.forEach((id) => {
    const input = $(id);
    input.closest('.parsed-covered')?.classList.toggle('hidden', Boolean(input.value.trim()));
  });
  $('remainingQuestionsIntro').classList.remove('hidden');
  const missing = [
    ['dispRequestDetails', 'request details'], ['dispEventDate', 'event date'],
    ['dispEventTime', 'event time'], ['dispLocationName', 'location name'],
    ['dispStreet', 'street and number'], ['dispCityState', 'city, state, and ZIP'],
  ].filter(([id]) => !$(id).value.trim()).map(([, label]) => label);
  setMessage(
    $('builderMessage'),
    missing.length
      ? `Complete the missing required fields before review: ${missing.join(', ')}.`
      : 'The pasted details are ready. Complete the remaining Lodge questions.',
    missing.length > 0,
  );
  state.dispensationDirty = true;
  writeSessionDraft('dispensation', DISPENSATION_DRAFT_FIELDS);
  hide($('pasteReviewModal'));
};

const loadSubmissionProfiles = async () => {
  const { profiles } = await apiFetch('/api/submission-profiles');
  state.submissionProfiles = Object.fromEntries(profiles.map((profile) => [profile.role, profile]));
  applySubmissionProfiles();
};

const REPORT_GENERATOR_ORIGIN = 'https://request.stonesquare22pha.org';

// Legacy draft recovery stays in memory and is bound to this authenticated account.
// Only the original report window can offer content; restoring it still needs a click.
const legacyReportBridge = (() => {
  const enabled = new URL(window.location?.href || 'https://stone-square-sign.onrender.com').searchParams.get('legacyReport') === '1';
  let request = null;
  let candidate = null;
  let deliveredConnection = null;
  const account = () => state.user && can('reports.create') ? {
    userId: state.user.id,
    email: String(state.user.email || '').trim().toLowerCase(),
    epoch: state.authEpoch,
  } : null;
  const matches = current => Boolean(current && request && current.email
    && current.userId === request.userId && current.email === request.email && current.epoch === request.epoch);
  const clear = () => { request = null; candidate = null; deliveredConnection = null; };
  const sanitize = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || !['officer', 'committee', 'event', 'formal'].includes(value.type)
      || !value.fields || typeof value.fields !== 'object' || Array.isArray(value.fields)
      || (value.phone !== undefined && (typeof value.phone !== 'string' || value.phone.length > 40))) return null;
    const entries = Object.entries(value.fields);
    if (!entries.length || entries.length > 40 || entries.some(([key, text]) => !/^[a-zA-Z][a-zA-Z0-9]{0,19}$/.test(key)
      || typeof text !== 'string' || text.length > 20000)
      || entries.reduce((length, [key, text]) => length + key.length + text.length, 0) > 120000
      || !entries.some(([, text]) => text.trim())) return null;
    return { type: value.type, fields: Object.fromEntries(entries), phone: value.phone || '',
      ...(/^[a-z0-9-]{8,64}$/i.test(String(value.clientId || '')) ? { clientId: value.clientId } : {}),
      ...(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value.deliveryIntent || ''))
        ? { deliveryIntent: value.deliveryIntent } : {}),
    };
  };
  const deliver = connection => {
    if (!candidate || !matches(account())) { if (candidate) clear(); return; }
    if (!connection?.target || connection !== state.reportHandoff || connection.stagedAssertion
      || connection.expiresAt <= Date.now() || deliveredConnection === connection) return;
    connection.target.postMessage({ kind: 'stone-square-report-recovery', email: request.email, draft: candidate }, REPORT_GENERATOR_ORIGIN);
    deliveredConnection = connection;
  };
  return {
    clear,
    request() {
      const current = account();
      if (!enabled || !window.opener || !current?.email) { clear(); return; }
      if (matches(current)) return;
      clear();
      request = { ...current, requestId: crypto.randomUUID() };
      try {
        window.opener.postMessage({ kind: 'stone-square-legacy-report-request', email: current.email, requestId: request.requestId }, REPORT_GENERATOR_ORIGIN);
      } catch { clear(); }
    },
    receive(event) {
      if (!enabled || !window.opener || event.source !== window.opener || event.origin !== REPORT_GENERATOR_ORIGIN
        || event.data?.kind !== 'stone-square-legacy-report-draft' || !matches(account())
        || event.data.requestId !== request.requestId || candidate) return;
      candidate = sanitize(event.data.draft);
      if (candidate) deliver(state.reportHandoff);
    },
    deliver,
  };
})();
const secureReportUrl = value => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== REPORT_GENERATOR_ORIGIN || url.searchParams.has('assertion')) {
    throw new Error('The secure Report Generator address could not be verified.');
  }
  return url.href;
};

const validateReportHandoff = handoff => {
  const url = secureReportUrl(handoff?.url);
  const expiresAt = Number(handoff?.expiresAt) * 1000;
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new Error('The secure Report Generator connection expired before it could open. Try again.');
  if (typeof handoff?.assertion !== 'string' || !handoff.assertion) throw new Error('The secure Report Generator connection could not be verified.');
  return { url, assertion: handoff.assertion, expiresAt };
};

const postReportAssertion = (connection, assertion, expiresAt) => {
  connection.target.postMessage({ kind: 'stone-square-report-assertion', assertion }, REPORT_GENERATOR_ORIGIN);
  connection.expiresAt = expiresAt;
  state.reportHandoffExpiresAt = expiresAt;
  if (connection.embedded) $('reportGeneratorFrame').dataset.connected = 'true';
  setMessage($('reportGeneratorMessage'), 'Report Generator connected.');
  legacyReportBridge.deliver(connection);
};

const renewReportHandoff = connection => {
  if (connection.refreshPromise) return connection.refreshPromise;
  setMessage($('reportGeneratorMessage'), 'Renewing the secure Report Generator connection…');
  connection.refreshPromise = (async () => {
    try {
      const handoff = validateReportHandoff(await apiFetch('/api/reports/handoff', { method: 'POST' }));
      if (state.reportHandoff !== connection) return;
      postReportAssertion(connection, handoff.assertion, handoff.expiresAt);
    } catch (error) {
      if (state.reportHandoff === connection) {
        setMessage($('reportGeneratorMessage'), error.message || 'The Report Generator could not reconnect.', true);
      }
    } finally {
      if (state.reportHandoff === connection) connection.refreshPromise = null;
    }
  })();
  return connection.refreshPromise;
};

const saveReceivedReport = async report => {
  try {
    await apiFetch('/api/officer-reports', { method: 'POST', body: JSON.stringify(report) });
    if (state.user?.role === 'owner') {
      setMessage($('receivedReportsMessage'), 'The submitted report was added to Received Reports.');
      if (state.activeSection === 'receivedReports') await renderReceivedReports();
    }
  } catch (error) {
    if (state.user?.role === 'owner') setMessage($('receivedReportsMessage'), error.message || 'The submitted report could not be added to Received Reports.', true);
  }
};

window.addEventListener('message', event => {
  legacyReportBridge.receive(event);
  const connection = state.reportHandoff;
  if (!connection || event.origin !== REPORT_GENERATOR_ORIGIN || event.source !== connection.target) return;
  if (event.data?.kind === 'stone-square-report-submitted') {
    void saveReceivedReport(event.data.report);
    return;
  }
  if (event.data?.kind !== 'stone-square-report-ready') return;
  if (connection.stagedAssertion && connection.expiresAt > Date.now()) {
    const assertion = connection.stagedAssertion;
    connection.stagedAssertion = '';
    postReportAssertion(connection, assertion, connection.expiresAt);
    return;
  }
  connection.stagedAssertion = '';
  void renewReportHandoff(connection);
});

const loadReportGenerator = async ({ separate = false } = {}) => {
  const message = $('reportGeneratorMessage');
  const frame = $('reportGeneratorFrame');
  const stillFresh = frame.dataset.connected === 'true' && state.reportHandoffExpiresAt > Date.now() + 60_000;
  if (!separate && stillFresh) return;
  let popup = null;
  if (separate) {
    popup = window.open('about:blank', 'stone-square-report-generator');
    if (!popup) {
      setMessage(message, 'Your browser blocked the Report Generator window. Allow pop-ups for this website, then try again.', true);
      return;
    }
  }
  setMessage(message, separate ? 'Opening a secure Report Generator…' : 'Connecting securely to the Report Generator…');
  try {
    const handoff = validateReportHandoff(await apiFetch('/api/reports/handoff', { method: 'POST' }));
    state.reportHandoffExpiresAt = handoff.expiresAt;
    if (separate) {
      state.reportHandoff = { target: popup, stagedAssertion: handoff.assertion, expiresAt: handoff.expiresAt, refreshPromise: null, embedded: false };
      popup.location.replace(handoff.url);
    } else {
      delete frame.dataset.connected;
      state.reportHandoff = { target: frame.contentWindow, stagedAssertion: handoff.assertion, expiresAt: handoff.expiresAt, refreshPromise: null, embedded: true };
      frame.src = handoff.url;
    }
    setMessage(message, 'Waiting for the secure Report Generator to finish connecting…');
  } catch (error) {
    state.reportHandoff = null;
    state.reportHandoffExpiresAt = 0;
    popup?.close();
    setMessage(message, error.message || 'The Report Generator could not be opened.', true);
  }
};

const closeReceivedReport = () => {
  if (state.receivedReportObjectUrl) URL.revokeObjectURL(state.receivedReportObjectUrl);
  state.receivedReportObjectUrl = '';
  $('receivedReportFrame').removeAttribute('src');
  $('receivedReportPreview').classList.add('hidden');
};

const openReceivedReport = async report => {
  try {
    const pdf = await apiFetch(`/api/officer-reports/${encodeURIComponent(report.id)}/pdf`);
    closeReceivedReport();
    state.receivedReportObjectUrl = URL.createObjectURL(pdf);
    $('receivedReportPreviewTitle').textContent = report.title;
    $('receivedReportFrame').src = state.receivedReportObjectUrl;
    $('receivedReportPreview').classList.remove('hidden');
  } catch (error) { setMessage($('receivedReportsMessage'), error.message || 'The report could not be opened.', true); }
};

const renderReceivedReports = async () => {
  if (state.user?.role !== 'owner') return;
  const list = $('receivedReportsList');
  list.replaceChildren();
  setMessage($('receivedReportsMessage'), 'Loading received reports…');
  try {
    const payload = await apiFetch('/api/officer-reports');
    state.receivedReports = payload.reports || [];
    if (!state.receivedReports.length) {
      const empty = document.createElement('p'); empty.className = 'helper'; empty.textContent = 'No submitted reports have been received yet.'; list.append(empty);
    } else state.receivedReports.forEach(report => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'received-report-row';
      const heading = document.createElement('strong'); heading.textContent = report.title;
      const details = document.createElement('span'); details.textContent = `${report.preparedBy} · ${report.office} · ${formatDate(report.submittedAt)}`;
      const type = document.createElement('small'); type.textContent = `${report.type.charAt(0).toUpperCase()}${report.type.slice(1)} report`;
      button.append(heading, details, type); button.addEventListener('click', () => void openReceivedReport(report)); list.append(button);
    });
    setMessage($('receivedReportsMessage'), `${state.receivedReports.length} received report${state.receivedReports.length === 1 ? '' : 's'}.`);
  } catch (error) { setMessage($('receivedReportsMessage'), error.message || 'Received reports could not be loaded.', true); }
};

const CANDIDATE_TRACKER_ORIGIN = 'https://tracker.stonesquare22pha.org';
const secureCandidateTrackerUrl = value => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== CANDIDATE_TRACKER_ORIGIN || url.pathname !== '/api/sso'
      || url.username || url.password) {
    throw new Error('The secure Candidate Tracker address could not be verified.');
  }
  return url.href;
};

const openCandidateTracker = async () => {
  const message = $('candidateTrackerMessage');
  setMessage(message, 'Opening the Candidate Tracker securely…');
  try {
    const { url } = await apiFetch('/api/tracker/handoff', { method: 'POST' });
    window.location.assign(secureCandidateTrackerUrl(url));
  } catch (error) {
    setMessage(message, error.message || 'The Candidate Tracker could not be opened.', true);
  }
};

const dashboardGroups = {
  home: { title: 'Home', description: 'Your Lodge work and useful links.' },
  meetings: { title: 'Meetings And Reports', description: 'Calendar, minutes, agendas, and Lodge reports.' },
  documents: { title: 'Documents And Approvals', description: 'Prepare, review, sign, and follow Lodge documents.' },
  dues: { title: 'Dues And Finance', description: 'Your dues and authorized Lodge finance records.' },
  people: { title: 'People And Lodge', description: 'Member access, candidates, suggestions, and building requests.' },
  account: { title: 'Account', description: 'Your settings, signature, and permitted activity records.' },
  more: { title: 'More', description: 'All the other tools available to your account.' },
};

const visibleDashboardItems = group => [...document.querySelectorAll(`.nav-group[data-group="${group}"] .nav-item`)]
  .filter(item => !item.classList.contains('hidden'));

const dashboardGroupForSection = section => ({
  home: 'home', calendar: 'meetings', minutes: 'meetings', agenda: 'meetings', reports: 'meetings', receivedReports: 'meetings',
  correspondence: 'documents', queue: 'documents', builder: 'documents', approvals: 'documents', proposals: 'documents', proposalReview: 'documents',
  dues: 'dues', myDues: 'dues', treasury: 'dues', checkOrders: 'dues',
  access: 'people', memberAccess: 'people', suggestions: 'people', building: 'people', assistant: 'people', attestations: 'documents',
  activity: 'account', settings: 'account',
})[section] || 'more';

const setSidebarGroupExpanded = group => {
  document.querySelectorAll('.nav-group').forEach(item => {
    const expanded = item.dataset.group === group;
    item.classList.toggle('expanded', expanded);
    item.querySelector('.nav-group-title')?.setAttribute('aria-expanded', String(expanded));
  });
};

let dashboardGroupLanding = null;
const setPhoneNavActive = group => {
  const selected = ['home', 'meetings', 'documents', 'dues'].includes(group) ? group : 'more';
  document.querySelectorAll('#phoneSections [data-phone-group]').forEach(button => {
    const active = button.dataset.phoneGroup === selected;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
};

const refreshDashboardNavigation = () => {
  document.querySelectorAll('.nav-group').forEach(group => {
    const visible = [...group.querySelectorAll('.nav-item')].some(item => !item.classList.contains('hidden'));
    group.classList.toggle('hidden', !visible);
  });
  document.querySelectorAll('#phoneSections [data-phone-group]').forEach(button => {
    const group = button.dataset.phoneGroup;
    if (group === 'home' || group === 'more') return;
    button.classList.toggle('hidden', !visibleDashboardItems(group).length);
  });
  if (dashboardGroupLanding) renderDashboardGroupLanding(dashboardGroupLanding);
  renderHomeQuickLinks();
  renderHomeToolSearch();
};

const renderDashboardGroupLanding = group => {
  const groups = group === 'more' ? ['people', 'account', 'home'] : [group];
  const links = $('groupLandingLinks');
  links.replaceChildren();
  for (const groupName of groups) {
    const items = visibleDashboardItems(groupName).filter(item => item.id !== 'homeNav');
    if (!items.length) continue;
    const section = document.createElement('section');
    section.className = 'group-link-section';
    if (group === 'more') {
      const heading = document.createElement('h2');
      heading.textContent = groupName === 'home' ? 'Grand Lodge' : dashboardGroups[groupName].title;
      section.append(heading);
    }
    for (const item of items) {
      if (item.tagName === 'A') {
        const link = document.createElement('a');
        link.href = item.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.referrerPolicy = 'no-referrer';
        link.textContent = item.textContent.trim();
        section.append(link);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = item.textContent.trim();
        button.addEventListener('click', () => item.click());
        section.append(button);
      }
    }
    links.append(section);
  }
  if (!links.children.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No tools in this section are available to your account.';
    links.append(empty);
  }
  $('groupLandingTitle').textContent = dashboardGroups[group].title;
  $('groupLandingDescription').textContent = dashboardGroups[group].description;
};

const openDashboardGroup = group => {
  if (group === 'home') { if (showWorkspaceSection('home')) dashboardGroupLanding = null; return; }
  if (!showWorkspaceSection('home', { skipLoad: true })) return;
  setSidebarGroupExpanded(group);
  dashboardGroupLanding = group;
  renderDashboardGroupLanding(group);
  $('workspaceTitle').textContent = dashboardGroups[group].title;
  $('landingSection').classList.add('hidden');
  $('groupLandingSection').classList.remove('hidden');
  setPhoneNavActive(group);
};

const renderHomeQuickLinks = () => {
  const links = $('homeQuickLinks');
  if (!links) return;
  links.replaceChildren();
  const prioritized = ['calendarNav', 'myDuesNav', 'minutesNav', 'queueNav', 'reportsNav', 'suggestionsNav', 'duesNav', 'candidateTrackerSidebar'];
  for (const id of prioritized) {
    const item = $(id);
    if (item.classList.contains('hidden')) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.textContent.trim();
    button.addEventListener('click', () => item.click());
    links.append(button);
    if (links.children.length >= 4) break;
  }
  if (!links.children.length) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Browse Available Tools';
    button.addEventListener('click', () => openDashboardGroup('more'));
    links.append(button);
  }
};

const renderHomeToolSearch = () => {
  const search = $('homeToolSearch');
  const results = $('homeToolResults');
  const query = search.value.trim().toLocaleLowerCase();
  results.replaceChildren();
  results.classList.toggle('hidden', query.length < 2);
  if (query.length < 2) return;
  const matches = [...document.querySelectorAll('#workspaceSections .nav-item')]
    .filter(item => !item.classList.contains('hidden'))
    .filter(item => item.textContent.toLocaleLowerCase().includes(query))
    .slice(0, 8);
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No matching tools are available to your account.';
    results.append(empty);
    return;
  }
  for (const item of matches) {
    const group = item.closest('.nav-group')?.dataset.group;
    const label = item.textContent.replace(item.querySelector('span')?.textContent || '', '').trim();
    const result = document.createElement(item.tagName === 'A' ? 'a' : 'button');
    if (result.tagName === 'A') {
      result.href = item.href;
      result.target = '_blank';
      result.rel = 'noopener noreferrer';
      result.referrerPolicy = 'no-referrer';
    } else {
      result.type = 'button';
      result.addEventListener('click', () => { item.click(); search.value = ''; renderHomeToolSearch(); });
    }
    result.textContent = label;
    const category = document.createElement('small');
    category.textContent = dashboardGroups[group]?.title || 'Dashboard';
    result.append(category);
    results.append(result);
  }
};
$('homeToolSearch').addEventListener('input', renderHomeToolSearch);

const homeAlertSources = [
  ['minutesReviewAlerts', 'Meeting Minutes'], ['buildingAlerts', 'Building Requests'],
  ['correspondenceAlerts', 'Correspondence'], ['treasuryAlerts', 'Treasurer Reports'],
];
let homeAlertsLoaded = false;
const renderHomeAlertSummary = () => {
  const list = $('homeAlertList');
  list.replaceChildren();
  let total = 0;
  for (const [id, label] of homeAlertSources) {
    const source = $(id);
    const permitted = id === 'minutesReviewAlerts' ? can('minutes.view')
      : id === 'buildingAlerts' ? can('building.view')
      : id === 'correspondenceAlerts' ? ['owner', 'secretary', 'assistant_secretary'].includes(state.user?.role) && can('reports.create')
      : id === 'treasuryAlerts' ? can('treasury.prepare')
      : false;
    if (!permitted) continue;
    if (source.classList.contains('hidden')) continue;
    const count = id === 'treasuryAlerts'
      ? source.querySelectorAll('.treasury-alert-row').length
      : source.querySelectorAll('button').length || 1;
    total += count;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${label} · ${count} ${count === 1 ? 'notice' : 'notices'}`;
    button.addEventListener('click', () => { source.scrollIntoView({ behavior: 'smooth', block: 'start' }); source.querySelector('button')?.focus({ preventScroll: true }); });
    list.append(button);
  }
  $('homeAlertCount').textContent = `${total} ${total === 1 ? 'notice' : 'notices'}`;
  $('homeAlertCount').classList.toggle('hidden', !total);
  $('homePrimaryActionLabel').textContent = total ? 'Review What Needs Attention' : 'Open Lodge Tools';
  if (!total) {
    const message = document.createElement('p');
    message.textContent = homeAlertsLoaded ? 'No new notices.' : 'Checking Lodge records…';
    list.append(message);
  }
};

const homeDraftSources = [
  {section:'minutes', path:'/api/minutes?drafts=1', key:'minutes', allowed:() => can('minutes.view') && can('minutes.prepare')},
  {section:'treasury', path:'/api/treasury?drafts=1', key:'reports', allowed:() => can('treasury.prepare')},
  {section:'agenda', path:'/api/agendas', key:'agendas', allowed:() => state.user?.role === 'owner'},
  {section:'correspondence', path:'/api/correspondence?drafts=1', key:'drafts',
    allowed:() => ['owner','secretary','assistant_secretary'].includes(state.user?.role) && can('reports.create')},
];
let homeDraftLoad = 0;
let homeDraftOpen = 0;
const clearHomeDrafts = () => {
  ++homeDraftLoad;
  ++homeDraftOpen;
  hide($('homeDraftPanel'));
  $('homeDraftList').replaceChildren();
  setMessage($('homeDraftMessage'), '');
};

const refreshHomeDrafts = async () => {
  const load = ++homeDraftLoad, userId = state.user?.id, epoch = state.authEpoch;
  const sources = homeDraftSources.filter(source => source.allowed());
  if (!userId || !sources.length) { clearHomeDrafts(); return; }
  show($('homeDraftPanel'));
  const list = $('homeDraftList'), message = $('homeDraftMessage');
  if (!list.childElementCount) setMessage(message, 'Checking your saved drafts…');
  const isCurrent = () => load === homeDraftLoad && userId === state.user?.id && epoch === state.authEpoch && state.activeSection === 'home';
  const [cards, agendaReview, ...results] = await Promise.allSettled([
    import(`/home-drafts.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`),
    sources.some(source => source.section === 'agenda') ? import('/agenda-review.js') : null,
    ...sources.map(source => apiFetch(source.path, {cache:'no-store'})),
  ]);
  if (!isCurrent()) return;
  if (cards.status === 'rejected') { setMessage(message, 'Continue Draft could not load. Reopen Home to try again.', true); return; }
  const entries = results.flatMap((result,index) => {
    const source = sources[index];
    if (result.status !== 'fulfilled' || !source.allowed()) return [];
    if (source.section === 'agenda' && !agendaReview.value) return [];
    return (result.value[source.key] || []).filter(record => source.section === 'agenda' ? record.status === 'draft' : Array.isArray(record.continueIssues)).map(record => {
      const {section} = source;
      const isLocalAgenda = section === 'agenda' && agendaWorkspace?.record?.id === record.id && agendaWorkspace.workspaceUserId === userId;
      const isLocalTreasury = section === 'treasury' && treasuryWorkspace?.record?.id === record.id && treasuryWorkspace.workspaceUserId === userId;
      const agenda = isLocalAgenda && agendaWorkspace.dirty ? agendaWorkspace.draft : record.draft;
      const date = section === 'minutes' ? record.meetingDate : section === 'agenda' ? agenda?.meetingDate : record.periodEnd || record.draft?.periodEnd;
      const label = {minutes:'Meeting minutes',treasury:'Treasurer report',agenda:'Agenda',correspondence:'Letter'}[section];
      const detail = section === 'correspondence' ? record.subject : date && minutesDates.formatMinutesDate(date);
      const readyLabel = {minutes:'Review and attest to the draft.',treasury:'Review and sign the report.',agenda:'Review the agenda and preview the PDF.'}[section];
      return {section,record, title:detail ? `${label} · ${detail}` : label, readyLabel,
        savedLabel:record.updatedAt ? `Last saved ${formatDate(record.updatedAt)}` : '',
        workingLabel:isLocalTreasury && treasuryWorkspace.dirty ? 'Unsaved edits in this tab. The checklist reflects your last save.'
          : isLocalAgenda && agendaWorkspace.dirty ? 'Unsaved edits in this tab.' : '',
        issues:section === 'agenda' ? agendaReview.value.agendaContinueIssues(agenda) : record.continueIssues,
      };
    });
  }).sort((a,b) => String(b.record.updatedAt || '').localeCompare(String(a.record.updatedAt || '')));
  cards.value.renderHomeDraftCards(list, entries, openHomeDraft);
  const incomplete = agendaReview.status === 'rejected' || results.some(result => result.status === 'rejected');
  setMessage(message, incomplete ? 'Some saved drafts could not be loaded.' : entries.length ? '' : 'No saved drafts to continue.', incomplete);
};

const openHomeDraft = async ({section,record}, target) => {
  const attempt = ++homeDraftOpen, userId = state.user?.id, epoch = state.authEpoch;
  const source = homeDraftSources.find(entry => entry.section === section);
  const isCurrent = () => homeDraftOpen === attempt && state.user?.id === userId && state.authEpoch === epoch && source?.allowed();
  const message = $('homeDraftMessage');
  if (!isCurrent()) return;
  setMessage(message, 'Opening your draft…');
  try {
    if (section === 'minutes') {
      if (state.minutesEditorDirty && state.editingMinutesId !== record.id) throw new Error('Save your open minutes draft before opening another.');
      if (!state.minutesEditorDirty && !await renderMinutes()) throw new Error('The minutes list could not be refreshed. Try opening the draft again.');
      if (!isCurrent() || state.activeSection !== 'home') return;
      const current = state.minutes.find(item => item.id === record.id);
      if (!canAttestMinutesDraft(current)) throw new Error('This draft has moved to another stage. Open Meeting Minutes to see its latest status.');
      if (!state.minutesEditorDirty && current.updatedAt !== record.updatedAt) {
        await refreshHomeDrafts();
        throw new Error('This draft was updated. Choose an item from its refreshed checklist.');
      }
      if (!showWorkspaceSection(section, {skipLoad:true})) return;
      if (!state.minutesEditorDirty) openMinutesEditor(record.id);
      window.requestAnimationFrame(() => { if (isCurrent() && state.editingMinutesId === record.id) focusMinutesDraftTarget(target); });
    } else if (section === 'agenda' || section === 'treasury') {
      const workspace = section === 'agenda' ? agendaWorkspace : treasuryWorkspace;
      if (workspace.busy || workspace.dirty && workspace.record?.id !== record.id) throw new Error('Save or finish your open draft before opening another.');
      const current = section === 'agenda' ? (await apiFetch(`/api/agendas/${encodeURIComponent(record.id)}`)).agenda
        : (await apiFetch('/api/treasury?drafts=1', {cache:'no-store'})).reports?.find(report => report.id === record.id);
      if (!isCurrent() || state.activeSection !== 'home') return;
      if (!current) throw new Error('This draft has moved to another stage. Open the report list to see its latest status.');
      const stillCurrent = current.revision === record.revision || (section === 'agenda' && workspace.dirty && workspace.record?.id === record.id);
      if (showWorkspaceSection(section, {skipLoad:true})) await workspace.continueDraft(current, stillCurrent ? target : undefined);
    } else if (showWorkspaceSection(section, {skipLoad:true})) await correspondenceWorkspace.continueDraft(record, target);
    if (isCurrent()) setMessage(message, '');
  } catch (error) {
    if (isCurrent()) setMessage(message, error.message, true);
  }
};

const refreshHomeCalendar = async () => {
  const list = $('homeUpcomingEvents');
  if (!state.user || !can('calendar.view')) { list.replaceChildren(); return; }
  const userId = state.user.id;
  const easternDate = easternTime.easternDateKey();
  const until = new Date(`${easternDate}T12:00:00Z`);
  until.setUTCDate(until.getUTCDate() + 60);
  const endDate = until.toISOString().slice(0, 10);
  try {
    const { events = [], warnings = [] } = await apiFetch(`/api/lodge-calendar?from=${easternDate}&to=${endDate}`);
    if (state.user?.id !== userId || !can('calendar.view')) return;
    list.replaceChildren();
    const upcoming = events.filter(event => event.endDate >= easternDate && event.status !== 'cancelled').slice(0, 3);
    if (!upcoming.length) {
      const message = document.createElement('p');
      message.textContent = 'No upcoming events are listed in the next 60 days.';
      list.append(message);
    }
    for (const event of upcoming) {
      const button = document.createElement('button');
      button.type = 'button';
      const title = document.createElement('strong');
      title.textContent = event.title;
      const details = document.createElement('small');
      const day = new Date(`${event.startDate}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const clock = easternTime.formatEasternClock(event.startTime);
      details.textContent = [day, clock ? `${clock} ET` : '', event.location || '', event.status !== 'scheduled' ? event.status : ''].filter(Boolean).join(' · ');
      button.append(title, details);
      button.addEventListener('click', () => showWorkspaceSection('calendar'));
      list.append(button);
    }
    if (warnings.length) {
      const warning = document.createElement('p');
      warning.className = 'helper';
      warning.textContent = 'Some building calendar updates are unavailable. Open the calendar for details.';
      list.append(warning);
    }
  } catch {
    if (state.user?.id !== userId) return;
    list.textContent = 'The calendar could not load. Open the calendar to try again.';
  }
};

if (typeof MutationObserver !== 'undefined') {
  for (const [id] of homeAlertSources) {
    new MutationObserver(renderHomeAlertSummary).observe($(id), { childList: true, attributes: true, attributeFilter: ['class'] });
  }
}

const openCheckOrdersWorkspace = async () => {
  const authEpoch = state.authEpoch;
  const stillOpen = () => state.authEpoch === authEpoch && state.activeSection === 'checkOrders' && canOpenCheckOrders();
  if (!checkOrdersWorkspace) {
    const load = checkOrdersWorkspaceLoading ||= import(`/check-orders.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`);
    try {
      const { CheckOrdersWorkspace } = await load;
      if (!stillOpen()) return;
      checkOrdersWorkspace ||= new CheckOrdersWorkspace({ api: apiFetch, user: () => state.user });
    } catch {
      if (stillOpen()) $('checkOrdersSection').textContent = 'Check Orders could not be opened. Return to Home and try again.';
      return;
    } finally {
      if (checkOrdersWorkspaceLoading === load) checkOrdersWorkspaceLoading = null;
    }
  }
  if (stillOpen()) await checkOrdersWorkspace.open();
};

const showWorkspaceSection = (section, { skipLoad = false } = {}) => {
  if (state.activeSection && section !== state.activeSection && hasUnsavedWorkspace(state.activeSection)
      && !window.confirm('Leave this unfinished work? It will stay in this browser tab so you can return to it.')) return false;
  state.assistantReviewEpoch = (state.assistantReviewEpoch || 0) + 1;
  const sectionPermissions = { building: ['building.view','building.request'], calendar: ['calendar.view'], reports: ['reports.create'], correspondence: ['reports.create'], minutes: ['minutes.view','minutes.prepare'], treasury: ['treasury.view','treasury.prepare','treasury.upload'], dues: ['dues.ledger'], myDues: ['dues.self'], suggestions: ['suggestions.create'], queue: ['documents.status'], proposals: ['proposals.create'], settings: ['settings.manage'] };
  if (sectionPermissions[section] && !sectionPermissions[section].some(permission => can(permission))) section = 'home';
  if (section === 'correspondence' && !['owner', 'secretary', 'assistant_secretary'].includes(state.user?.role)) section = 'home';
  if (section === 'checkOrders' && !canOpenCheckOrders()) section = 'home';
  $('buildingSection').classList.toggle('hidden', section !== 'building');
  $('calendarSection').classList.toggle('hidden', section !== 'calendar');
  $('buildingNav').classList.toggle('active', section === 'building');
  $('calendarNav').classList.toggle('active', section === 'calendar');
  if (section === 'building' && !skipLoad) buildingCalendarWorkspace?.building();
  if (section === 'calendar' && !skipLoad) buildingCalendarWorkspace?.calendar();
  $('settingsSection').classList.toggle('hidden', section !== 'settings');
  $('settingsNav').classList.toggle('active', section === 'settings');
  if(['activity','memberAccess','builder','proposalReview','agenda','receivedReports','assistant','attestations'].includes(section)&&state.user?.role!=='owner')section='home';
  if (state.activeSection !== section) assistantWorkspace?.leave();
  state.activeSection = section;
  $('assistantSection').classList.toggle('hidden', section !== 'assistant');
  $('attestationsSection').classList.toggle('hidden', section !== 'attestations');
  $('assistantNav').classList.toggle('active', section === 'assistant');
  $('attestationsNav').classList.toggle('active', section === 'attestations');
  if (['assistant', 'attestations'].includes(section) && !skipLoad) void renderAssistantWorkspace(section);
  resetWorkspaceScroll();
  activityTracker?.visit(section);
  $('activitySection').classList.toggle('hidden',section!=='activity');
  $('activityNav').classList.toggle('active',section==='activity');
  if(section==='activity'&&!skipLoad)activityWorkspace?.load();
  $('memberAccessSection').classList.toggle('hidden',section!=='memberAccess');
  $('memberAccessNav').classList.toggle('active',section==='memberAccess');
  if(section==='memberAccess'&&!skipLoad)renderMemberAccess();
  $('agendaSection').classList.toggle('hidden', section !== 'agenda');
  $('agendaNav').classList.toggle('active', section === 'agenda');
  if (section === 'agenda' && !skipLoad) agendaWorkspace?.resumeOrList();
  $('treasurySection').classList.toggle('hidden', section !== 'treasury');
  $('treasuryNav').classList.toggle('active', section === 'treasury');
  if (section === 'treasury' && !skipLoad) treasuryWorkspace?.resumeOrList();
  $('checkOrdersSection').classList.toggle('hidden', section !== 'checkOrders');
  $('checkOrdersNav').classList.toggle('active', section === 'checkOrders');
  if (section === 'checkOrders' && !skipLoad) void openCheckOrdersWorkspace();
  const reports = section === 'reports';
  $('reportsSection').classList.toggle('hidden', !reports);
  $('reportsNav').classList.toggle('active', reports);
  if (reports && !skipLoad) void loadReportGenerator();
  const correspondence = section === 'correspondence';
  $('correspondenceSection').classList.toggle('hidden', !correspondence);
  $('correspondenceNav').classList.toggle('active', correspondence);
  if (correspondence && !skipLoad) void correspondenceWorkspace?.load();
  const receivedReports = section === 'receivedReports';
  $('receivedReportsSection').classList.toggle('hidden', !receivedReports);
  $('receivedReportsNav').classList.toggle('active', receivedReports);
  if (receivedReports && !skipLoad) void renderReceivedReports();
  const home = section === 'home';
  const builder = section === 'builder';
  const queue = section === 'queue';
  const dues = section === 'dues';
  const myDues = section === 'myDues';
  const suggestions = section === 'suggestions';
  const approvals = section === 'approvals' && can('documents.status') && ['owner','secretary','assistant_secretary','signer','viewer'].includes(state.user?.role);
  const minutes = section === 'minutes';
  const proposals = section === 'proposals';
  const proposalReview = section === 'proposalReview';
  $('landingSection').classList.toggle('hidden', !home);
  $('queueSection').classList.toggle('hidden', !queue);
  $('builderSection').classList.toggle('hidden', !builder);
  $('duesSection').classList.toggle('hidden', !dues);
  $('myDuesSection').classList.toggle('hidden', !myDues);
  $('suggestionsSection').classList.toggle('hidden', !suggestions);
  $('approvalsSection').classList.toggle('hidden', !approvals);
  $('minutesSection').classList.toggle('hidden', !minutes);
  $('proposalsSection').classList.toggle('hidden', !proposals);
  $('proposalReviewSection').classList.toggle('hidden', !proposalReview);
  $('homeNav').classList.toggle('active', home);
  $('queueNav').classList.toggle('active', queue);
  $('builderNav').classList.toggle('active', builder);
  $('duesNav').classList.toggle('active', dues);
  $('myDuesNav').classList.toggle('active', myDues);
  $('suggestionsNav').classList.toggle('active', suggestions);
  $('approvalsNav').classList.toggle('active', approvals);
  $('minutesNav').classList.toggle('active', minutes);
  $('proposalsNav').classList.toggle('active', proposals);
  $('proposalReviewNav').classList.toggle('active', proposalReview);
  if (dues && !skipLoad) renderDues();
  if (myDues && !skipLoad) renderMyDues();
  if (suggestions && !skipLoad) renderSuggestions();
  if (approvals && !skipLoad) renderApprovals();
  if (minutes && !skipLoad) renderMinutes();
  if ((proposals || proposalReview) && !skipLoad && !(proposalReview && state.proposalReviewDirty)) renderProposals();
  /* Zeffy payments arrive from outside the app, so no in-app event can announce
   * them. While the dues page is the one on screen, re-read it on a timer so two
   * officers looking at once see the same figures. */
  window.clearInterval(state.duesTimer);
  if (dues) state.duesTimer = window.setInterval(() => renderDues(true), 60000);
  dashboardGroupLanding = null;
  $('groupLandingSection').classList.add('hidden');
  setPhoneNavActive(dashboardGroupForSection(section));
  setSidebarGroupExpanded(dashboardGroupForSection(section));
  if (home && !skipLoad) {
    void refreshHomeCalendar();
    void refreshHomeDrafts();
  }
  if (home) renderHomeAlertSummary();
  const sidebarNav = $('workspaceSections');
  if (window.innerWidth <= 1100) {
    sidebarNav.classList.remove('open');
    $('sidebarToggle').setAttribute('aria-expanded', 'false');
  }
  const sectionTitles = {
    home: 'Home', calendar: 'Lodge Calendar', minutes: 'Meeting Minutes', agenda: 'Agenda Creator',
    reports: 'Report Generator', receivedReports: 'Received Reports', correspondence: 'Lodge Correspondence',
    queue: 'Live Queue', builder: 'Create Dispensation', approvals: 'Approvals',
    proposals: 'My Dispensation Proposals', proposalReview: 'Warden Proposals',
    dues: 'Dues Ledger', myDues: 'My Dues', treasury: 'Treasurer Reports', checkOrders: 'Check Orders',
    access: 'Officer Access', memberAccess: 'Member Access', suggestions: 'Suggestion Box',
    building: 'Building Requests', activity: 'Dashboard Activity', settings: 'My Settings',
    assistant: 'Muse Assistant', attestations: 'My Attestations',
  };
  $('workspaceTitle').textContent = sectionTitles[section] || 'Lodge Dashboard';
  return true;
};

// Queue navigation only opens current, record-specific review. It never submits an action.
const openAssistantReview = async item => {
  const userId = state.user?.id, epoch = state.authEpoch;
  state.assistantReviewEpoch = (state.assistantReviewEpoch || 0) + 1;
  let reviewEpoch = state.assistantReviewEpoch;
  const current = () => state.user?.role === 'owner' && state.user?.id === userId && state.authEpoch === epoch && state.assistantReviewEpoch === reviewEpoch;
  const navigate = (section, options) => { const result = showWorkspaceSection(section, options); reviewEpoch = state.assistantReviewEpoch; return result; };
  if (!current() || !item || (!item.recordId && !['profile','createDispensation'].includes(item.section))) return;
  const ensureClean = () => {
  if (state.minutesEditorDirty) throw new Error('Save or close your open minutes corrections before opening another review.');
  if (item.section === 'minutes' && state.minutesSourceDirty) throw new Error('Save or finish the meeting source already open before opening another review.');
  if (item.section === 'treasury' && (treasuryWorkspace?.dirty || treasuryWorkspace?.busy)) throw new Error('Save or finish the banking work already open before opening another review.');
  if (item.section === 'correspondence' && (correspondenceWorkspace?.dirty || correspondenceWorkspace?.busy)) throw new Error('Save or finish the letter already open before opening another review.');
  if (item.section === 'building' && buildingCalendarWorkspace?.hasUnsavedRequest?.()) throw new Error('Finish the building request already open before opening another review.');
  if (item.section === 'proposalReview' && state.proposalReviewDirty) throw new Error('Finish your open proposal review before opening another review.');
  };
  ensureClean();
  const section = item.section;
  const targetRoot = $(({minutes:'minutesSection',documents:'queueSection',queue:'queueSection',treasury:'treasurySection',correspondence:'correspondenceSection',building:'buildingSection',proposalReview:'proposalReviewSection'})[section]);
  const wasInert = Boolean(targetRoot?.inert);
  if (targetRoot) targetRoot.inert = true;
  try {
  if (section === 'minutes') {
    if (!navigate('minutes', { skipLoad: true })) return;
    const { minutes = [] } = await apiFetch('/api/minutes');
    if (!current()) return;
    ensureClean();
    const record = minutes.find(record => record.id === item.recordId);
    if (!record) throw new Error('These minutes are no longer available to your account. Refresh My Attestations.');
    state.minutes = minutes;
    await Promise.all([minutesDatesReady, minutesAttendanceReady, minutesMeetingDetailsReady]);
    if (current()) { ensureClean(); openMinutesEditor(record.id); }
  } else if (['documents', 'queue'].includes(section)) {
    if (!navigate('queue', { skipLoad: true })) return;
    const { document: record } = await apiFetch(`/api/documents/${encodeURIComponent(item.recordId)}`);
    if (!current()) return;
    ensureClean();
    const assignedUnsigned = record?.signers?.some(signer => !signer.signed_at && !signer.superseded_at && (signer.user_id === userId || (!signer.user_id && signer.signer_role === state.user.role)));
    if (!assignedUnsigned || ['completed', 'rescinded'].includes(record.status)) throw new Error('This document is not currently waiting for your signature. Refresh My Attestations.');
    await openSignerModal(record.id, record.title || record.original_name);
  } else if (section === 'treasury') {
    if (!navigate('treasury', { skipLoad: true })) return;
    const { reports = [] } = await apiFetch('/api/treasury');
    if (!current()) return;
    ensureClean();
    const record = reports.find(record => record.id === item.recordId);
    if (!record) throw new Error('This report is no longer available to your account. Refresh My Attestations.');
    treasuryWorkspace?.open(record);
  } else if (section === 'correspondence') {
    if (!navigate('correspondence', { skipLoad: true })) return;
    const [available, response] = await Promise.all([apiFetch('/api/correspondence/signers'), apiFetch('/api/correspondence')]);
    if (!current()) return;
    ensureClean();
    const record = response.drafts?.find(record => record.id === item.recordId);
    if (!record) throw new Error('This letter is no longer available to your account. Refresh My Attestations.');
    correspondenceWorkspace.signers = available.signers || [];
    correspondenceWorkspace.drafts = response.drafts || [];
    correspondenceWorkspace.bind();
    await correspondenceWorkspace.open(record);
  } else if (section === 'createDispensation') {
    if (state.dispensationDirty) throw new Error('Save or finish the dispensation already open before opening another review.');
    navigate('builder');
  } else if (section === 'proposalReview') {
    if (!navigate('proposalReview', { skipLoad: true })) return;
    await renderProposals();
    if (!current()) return;
    ensureClean();
    const record = [...$('proposalReviewList').querySelectorAll('[data-proposal-id]')].find(element => element.dataset.proposalId === item.recordId);
    if (!record) throw new Error('This proposal is no longer available. Refresh My Attestations.');
    record.tabIndex = -1; record.focus({ preventScroll: true }); record.scrollIntoView({ behavior: 'auto', block: 'start' });
  } else if (section === 'profile') {
    if (!navigate('settings', { skipLoad: true })) return;
    if (current()) await openSignatureSetup(false);
  } else if (section === 'building') {
    if (!navigate('building', { skipLoad: true })) return;
    await buildingCalendarWorkspace?.building();
    if (!current()) return;
    ensureClean();
    const control = [...$('buildingSection').querySelectorAll('[data-id]')].find(element => element.dataset.id === item.recordId);
    const record = control?.closest('.building-request');
    if (!record) throw new Error('This agreement has changed or is no longer waiting for your action. Refresh My Attestations.');
    record.tabIndex = -1; record.focus({ preventScroll: true }); record.scrollIntoView({ behavior: 'auto', block: 'start' });
  } else throw new Error('This personal action must be opened from its original Dashboard tool. No action has been submitted.');
  } finally { if (targetRoot) targetRoot.inert = wasInert; }
};

const renderAssistantWorkspace = async section => {
  if (state.user?.role !== 'owner') return;
  const userId = state.user.id, epoch = state.authEpoch;
  const current = () => state.user?.role === 'owner' && state.user?.id === userId && state.authEpoch === epoch && state.activeSection === section;
  try {
    if (!assistantWorkspace) {
      assistantWorkspaceLoading ||= import(`/assistant-access.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`);
      const { AssistantWorkspace } = await assistantWorkspaceLoading;
      if (!current()) return;
      assistantWorkspace ||= new AssistantWorkspace({ api: apiFetch, user: () => state.user, context: () => `${state.user?.id}:${state.authEpoch}`, accessRoot: $('assistantSection'), attestationsRoot: $('attestationsSection'), openReview: openAssistantReview, openSignatureRequest: openSignatureAuthorization });
    }
    if (current()) await assistantWorkspace.show(section === 'assistant' ? 'access' : 'attestations');
  } catch (error) {
    if (!current()) return;
    assistantWorkspaceLoading = null;
    const root = $(section === 'assistant' ? 'assistantSection' : 'attestationsSection');
    root.replaceChildren(); const message = document.createElement('p'); message.setAttribute('role', 'status'); message.textContent = error.message || 'This workspace could not load. Open it again to retry.'; root.append(message);
  }
};

// A request link opens a separate owner confirmation without changing open forms or drafts.
const openSignatureAuthorization = async id => {
  const userId = state.user?.id, epoch = state.authEpoch;
  try {
    signatureAuthorizationLoading ||= import(`/signature-authorization.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`);
    const { SignatureAuthorization } = await signatureAuthorizationLoading;
    if (!state.user || state.user.id !== userId || state.authEpoch !== epoch) return;
    signatureAuthorization ||= new SignatureAuthorization({
      api: apiFetch, user: () => state.user, context: () => `${state.user?.id}:${state.authEpoch}`,
      root: $('signatureAuthorizationModal'), onOpen: () => show($('signatureAuthorizationModal')),
      onClose: () => hide($('signatureAuthorizationModal')),
    });
    await signatureAuthorization.open(id);
  } catch (error) {
    if (state.user?.id !== userId || state.authEpoch !== epoch) return;
    signatureAuthorizationLoading = null;
    const root = $('signatureAuthorizationModal'); root.replaceChildren();
    const body = document.createElement('div'); body.className = 'modal-body signature-authorization-body';
    const heading = document.createElement('h2'); heading.id = 'signatureAuthorizationTitle'; heading.textContent = 'Signature authorization';
    const message = document.createElement('p'); message.setAttribute('role', 'status'); message.textContent = error.message || 'The confirmation could not load. No signature has been authorized.';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'secondary'; close.textContent = 'Close'; close.addEventListener('click', () => hide(root));
    body.append(heading, message, close); root.append(body); show(root);
  }
};

const MINUTES_STATUS = {
  awaiting_preparer: 'Awaiting Adrian or McDuffie',
  organizing: 'Organizing source',
  draft: 'Working draft',
  awaiting_master_attestation: 'Waiting for the Worshipful Master',
  ready_for_distribution: 'Signed and available in the Dashboard',
  distributed: 'Distributed by the Secretary or Assistant Secretary',
  approved_by_lodge: 'Approved by the Lodge',
};

const currentMinutes = () => state.minutes.find((item) => item.id === state.editingMinutesId);

const collectMinutesFinance = (id) => [...$(id).querySelectorAll('.minutes-finance-row')].map((row) => ({
  date: row.querySelector('[data-field="date"]').value.trim() || null,
  reference: row.querySelector('[data-field="reference"]').value.trim() || null,
  party: row.querySelector('[data-field="party"]').value.trim() || null,
  description: row.querySelector('[data-field="description"]').value.trim() || null,
  amount: row.querySelector('[data-field="amount"]').value.trim() || null,
})).filter((row) => Object.values(row).some(Boolean));

const collectMinutesOfficerAttendance = () => [...$('minutesOfficerAttendance').querySelectorAll('.minutes-officer-row')].map((row) => {
  const coverageChoice = row.querySelector('[data-field="stationCoverage"]').value;
  const entry = {
  name: row.querySelector('[data-field="name"]').value.trim(),
  title: row.querySelector('[data-field="title"]').value.trim(),
  status: row.querySelector('[data-field="status"]').value,
  stationCoverage: coverageChoice === 'assistant' ? 'filled' : coverageChoice || null,
  ...(coverageChoice === 'assistant' && row.querySelector('[data-field="actingRole"]').value
    ? { actingRole: row.querySelector('[data-field="actingRole"]').value } : {}),
  actingName: row.querySelector('[data-field="actingName"]').value.trim() || null,
  actingWholeMeeting: row.querySelector('[data-field="actingWholeMeeting"]').value === '' ? null
    : row.querySelector('[data-field="actingWholeMeeting"]').value === 'true',
  };
  return { ...entry, ...minutesAttendance.normalizeOfficerCoverage(entry) };
}).filter((row) => row.name);

// A preparer completes the new attendance review. Opening an older attested record
// for the Master's review must not silently replace its original review standard.
const minutesOfficerAttendanceVersion = () => Number(currentMinutes()?.draft.officerAttendanceVersion) >= 2
  || currentMinutes()?.status === 'draft' || state.minutesOfficerAttendanceEdited ? 2 : 1;

const collectMinutesDraft = () => ({
  organizerVersion: currentMinutes()?.draft.organizerVersion || 2,
  sourceType: currentMinutes()?.draft.sourceType || 'transcript',
  ...(currentMinutes()?.draft.meetingDetailsVersion ? { meetingDetailsVersion: currentMinutes().draft.meetingDetailsVersion } : {}),
  officerAttendanceVersion: minutesOfficerAttendanceVersion(),
  closingFormatVersion: currentMinutes()?.status === 'draft' ? 4 : currentMinutes()?.draft.closingFormatVersion,
  meetingDate: minutesDates.minutesDateValue($('minutesMeetingDate').value) || null,
  meetingType: $('minutesMeetingType').value === 'other'
    ? $('minutesMeetingTypeOther').value.trim()
    : $('minutesMeetingType').value,
  degree: $('minutesDegree').value.trim() || null,
  openingTime: minutesMeetingDetails.formatMinutesClock($('minutesOpeningTime').value) || null,
  closingTime: minutesMeetingDetails.formatMinutesClock($('minutesClosingTime').value) || null,
  prayerRequested: currentMinutes()?.draft.prayerRequested ?? null,
  closingPrayerGiven: $('minutesClosingPrayerGiven').value === '' ? null : $('minutesClosingPrayerGiven').value === 'true',
  presiding: $('minutesPresiding').value.trim() || null,
  quorum: $('minutesQuorum').value.trim() || null,
  nextMeeting: $('minutesNextMeeting').value.trim() || null,
  present: $('minutesPresent').value.split('\n').map((name) => name.trim()).filter(Boolean),
  excused: $('minutesExcused').value.split('\n').map((name) => name.trim()).filter(Boolean),
  visitors: $('minutesVisitors').value.split('\n').map((name) => name.trim()).filter(Boolean),
  attendanceReview: {
    officerRoll: $('minutesOfficerRollConfirmed').checked,
    otherPresent: $('minutesOtherPresentConfirmed').checked,
    otherExcused: $('minutesOtherExcusedConfirmed').checked,
  },
  officerAttendance: collectMinutesOfficerAttendance(),
  income: collectMinutesFinance('minutesIncome'),
  expenses: collectMinutesFinance('minutesExpenses'),
  sections: [...$('minutesSections').querySelectorAll('.minutes-section-card')].map((card) => ({
    heading: card.querySelector('input').value.trim(),
    body: card.querySelector('textarea').value.trim(),
  })).filter((section) => section.heading || section.body),
  warnings: currentMinutes()?.draft.warnings || [],
  sensitiveReview: currentMinutes()?.draft.sensitiveReview || [],
  actionItems: currentMinutes()?.draft.actionItems || [],
});

const minutesDateLabel = (item) => item.meetingDate ? monthDayYearLabel(item.meetingDate) : 'Date needs review';
const minutesDocumentTitle = (item) => `Meeting Minutes, ${minutesDateLabel(item)}`;

const prepareSignedMinutesFile = async (item) => {
  const blob = await apiFetch(`/api/minutes/${item.id}/pdf`);
  const name = `${minutesDocumentTitle(item)}.pdf`;
  return new File([blob], name, { type: 'application/pdf' });
};

// Call navigator.share directly in the button's click task. Fetching first can expire
// the transient user activation that mobile browsers require to open the share sheet.
const shareSignedMinutesFile = (item, file, report = (message, isError) => setMessage($('minutesReadMessage'), message, isError)) => {
  try {
    if (!navigator.share || (navigator.canShare && !navigator.canShare({ files: [file] }))) {
      report('This browser cannot share a PDF attachment. Use Download signed PDF below.');
      return;
    }
    Promise.resolve(navigator.share({
      title: minutesDocumentTitle(item),
      text: 'WM review complete. Attached are the signed meeting minutes for distribution to the Craft.',
      files: [file],
    })).catch((error) => {
      report(error?.name === 'AbortError'
        ? 'Sharing was canceled. The signed PDF is ready to share again or download below.'
        : 'The email share did not open. Try another mail app, or download the signed PDF below and attach it manually.', error?.name !== 'AbortError');
    });
  } catch (error) {
    report('The email share did not open. Download the signed PDF below and attach it manually.', true);
  }
};

const setMinutesMeetingType = (value) => {
  const stated = value === 'Stated Communication' || value === 'Regular Stated Communication';
  $('minutesMeetingType').value = !value ? '' : stated ? 'Stated Communication' : 'other';
  $('minutesMeetingTypeOther').value = stated ? '' : value;
  $('minutesMeetingTypeOther').classList.toggle('hidden', !value || stated);
};

const refreshMinutesReviewAlerts = async () => {
  const container = $('minutesReviewAlerts');
  const isMaster = state.user?.role === 'owner';
  if (!can('minutes.view')) { container.replaceChildren(); hide(container); return; }
  const userId = state.user.id;
  try {
    const payloads = isMaster
      ? await Promise.all([apiFetch('/api/minutes/review-alerts'), apiFetch('/api/minutes/completion-alerts')])
      : [await apiFetch('/api/minutes/completion-alerts')];
    const alerts = payloads.flatMap(payload => payload.alerts || []);
    if (state.user?.id !== userId) return;
    container.replaceChildren(...alerts.map((alert) => {
      const button = document.createElement('button');
      button.className = 'secondary';
      button.style.cssText = 'display:block;width:100%;text-align:left;white-space:normal;margin-bottom:12px';
      button.textContent = `${alert.title}. ${alert.message || `Submitted by ${alert.submittedBy}. Open for review.`}`;
      button.addEventListener('click', async () => {
        if (state.minutesEditorDirty) {
          setMessage($('minutesEditorMessage'), 'Save your open draft before opening another minutes record.', true);
          return;
        }
        if (!showWorkspaceSection('minutes', { skipLoad: true }) || !await renderMinutes()) return;
        if (state.user?.id !== userId || state.activeSection !== 'minutes' || state.minutesEditorDirty) return;
        const record = state.minutes.find(item => item.id === alert.id);
        if (!record) {
          setMessage($('minutesMessage'), 'The reviewed minutes could not be opened. The alert will remain until the record loads successfully.', true);
          return;
        }
        if (alert.kind === 'preparer_completion') {
          try {
            const pdf = await apiFetch(`/api/minutes/${record.id}/pdf`);
            if (state.user?.id !== userId || state.activeSection !== 'minutes' || state.minutesEditorDirty) return;
            showPdfBlob(pdf, minutesDocumentTitle(record));
          }
          catch (error) { setMessage($('minutesMessage'), error.message, true); return; }
          try { await apiFetch(`/api/minutes/${alert.id}/completion-alert-seen`, { method: 'POST' }); }
          catch { /* The record is open. Keep the alert visible so acknowledgment can be retried. */ }
        } else {
          openMinutesEditor(record.id);
        }
        await refreshMinutesReviewAlerts();
      });
      return button;
    }));
    container.classList.toggle('hidden', !alerts.length);
  } catch { /* Keep existing alerts visible until the next successful refresh. */ }
};
setInterval(() => { if (can('minutes.view')) refreshMinutesReviewAlerts(); }, 20000);

const refreshBuildingAlerts = async () => {
  const container = $('buildingAlerts');
  if (!state.user || !can('building.view')) {
    container.replaceChildren(); container.dataset.alerts = ''; hide(container); $('buildingMenuCard').classList.remove('awaiting');
    return;
  }
  const userId = state.user.id;
  try {
    const { alerts } = await apiFetch('/api/building/alerts');
    if (state.user?.id !== userId) return;
    const nextAlerts = alerts || [];
    const fingerprint = JSON.stringify(nextAlerts.map(({ id, title, message, requestId }) => [id, title, message, requestId]));
    if (container.dataset.alerts === fingerprint) return;
    const focusedRequest = container.contains(document.activeElement) ? document.activeElement.dataset.requestId : null;
    container.replaceChildren(...nextAlerts.map(alert => {
      const button = document.createElement('button');
      button.className = 'secondary';
      button.dataset.requestId = alert.requestId;
      button.textContent = `${alert.title}. ${alert.message}`;
      button.addEventListener('click', async () => {
        if (!showWorkspaceSection('building', { skipLoad: true })) return;
        await buildingCalendarWorkspace.building();
        if (state.user?.id !== userId || state.activeSection !== 'building') return;
        const card = [...$('buildingSection').querySelectorAll('[data-request-id]')]
          .find(element => element.dataset.requestId === alert.requestId);
        if (card) { card.scrollIntoView({ block: 'start', behavior: 'smooth' }); card.focus({ preventScroll: true }); }
      });
      return button;
    }));
    container.dataset.alerts = fingerprint;
    if (focusedRequest) [...container.querySelectorAll('button')].find(button => button.dataset.requestId === focusedRequest)?.focus({ preventScroll: true });
    container.classList.toggle('hidden', !alerts?.length);
    $('buildingMenuCard').classList.toggle('awaiting', Boolean(alerts?.length));
  } catch { /* Preserve the last visible alerts until the service returns. */ }
};
setInterval(() => { if (can('building.view')) refreshBuildingAlerts(); }, 20000);
window.addEventListener('buildingWorkflowChanged', () => { void refreshBuildingAlerts(); });

const refreshCorrespondenceAlerts = async () => {
  const container = $('correspondenceAlerts');
  if (!correspondenceWorkspace || !state.user) { container.replaceChildren(); hide(container); return; }
  const userId = state.user.id;
  try {
    const { alerts } = await apiFetch('/api/correspondence/alerts');
    if (state.user?.id !== userId) return;
    container.replaceChildren(...(alerts || []).map(alert => {
      const button = document.createElement('button');
      button.className = 'secondary';
      button.textContent = `${alert.title}. ${alert.message}`;
      button.addEventListener('click', async () => {
        if (!showWorkspaceSection('correspondence', { skipLoad: true })) return;
        await correspondenceWorkspace.load();
        if (state.user?.id !== userId || state.activeSection !== 'correspondence' || correspondenceWorkspace.dirty) return;
        const letter = correspondenceWorkspace.drafts.find(item => item.id === alert.id);
        if (letter) await correspondenceWorkspace.open(letter);
      });
      return button;
    }));
    container.classList.toggle('hidden', !alerts?.length);
    $('correspondenceMenuCard').classList.toggle('awaiting', Boolean(alerts?.length));
  } catch { /* Keep the existing assignment alert until a refresh succeeds. */ }
};
setInterval(() => { if (correspondenceWorkspace) refreshCorrespondenceAlerts(); }, 20000);

const refreshTreasuryAlerts = async () => {
  const container = $('treasuryAlerts');
  const card = $('treasuryMenuCard');
  if (!can('treasury.prepare')) {
    container.replaceChildren(); hide(container); card.classList.remove('awaiting');
    return;
  }
  const userId = state.user.id;
  try {
    const { alerts } = await apiFetch('/api/treasury/alerts');
    if (state.user?.id !== userId) return;
    container.replaceChildren(...alerts.map(alert => {
      const row = document.createElement('div');
      row.className = 'treasury-alert-row';
      const button = document.createElement('button');
      button.className = 'secondary';
      button.textContent = `${alert.title}. ${alert.message}`;
      button.addEventListener('click', async () => {
        if (!showWorkspaceSection('treasury', { skipLoad: true })) return;
        if (treasuryWorkspace.dirty || treasuryWorkspace.busy) {
          treasuryWorkspace.message('Save or finish the open report before opening this banking information.', true);
          return;
        }
        await treasuryWorkspace.list();
        const record = treasuryWorkspace.records?.find(item => item.id === alert.id);
        if (record?.status === 'awaiting_preparer' && !record.preparerUserId) {
          treasuryWorkspace.open(record);
          try { await apiFetch(`/api/treasury/alerts/${alert.id}/dismiss`, { method: 'POST' }); }
          catch { /* The record is open. Keep the reminder if acknowledgment could not be saved. */ }
        }
        else treasuryWorkspace.message('This banking information has already been claimed. The report list is current.');
        await refreshTreasuryAlerts();
      });
      const dismiss = document.createElement('button');
      dismiss.className = 'treasury-alert-dismiss';
      dismiss.type = 'button';
      dismiss.textContent = 'Dismiss';
      dismiss.setAttribute('aria-label', `Dismiss banking information alert from ${alert.uploadedBy || 'an authorized officer'}`);
      dismiss.addEventListener('click', async () => {
        dismiss.disabled = true;
        try {
          await apiFetch(`/api/treasury/alerts/${alert.id}/dismiss`, { method: 'POST' });
          await refreshTreasuryAlerts();
        } catch (error) {
          dismiss.disabled = false;
          dismiss.textContent = 'Try again';
          dismiss.title = error.message;
          dismiss.setAttribute('aria-label', `Could not dismiss this banking information alert. ${error.message}. Try again`);
        }
      });
      row.append(button, dismiss);
      return row;
    }));
    container.classList.toggle('hidden', !alerts.length);
    card.classList.toggle('awaiting', alerts.length > 0);
    if (alerts.length) $('treasuryMenuDescription').textContent = `${alerts.length} banking record${alerts.length === 1 ? '' : 's'} awaiting a preparer`;
    else $('treasuryMenuDescription').textContent = can('treasury.upload') ? 'Upload records, prepare and review reports' : 'Prepare reports and review assigned banking records';
  } catch { /* Keep an existing alert visible until the next successful refresh. */ }
};
setInterval(() => { if (can('treasury.prepare')) refreshTreasuryAlerts(); }, 20000);

const refreshGenerationStatus = async element => {
  const userId = state.user?.id, epoch = state.authEpoch, role = state.user?.role;
  const current = () => state.user?.id === userId && state.authEpoch === epoch && state.user?.role === role;
  element.textContent = 'Checking generation connection…';
  try {
    const { generationStatusText } = await import('/generation-status.js');
    if (!current()) return;
    const status = await apiFetch('/api/generation/status');
    if (current()) element.textContent = generationStatusText(status, role);
  } catch {
    if (current()) element.textContent = 'Generation status unavailable. Refresh before creating a draft.';
  }
};
const renderMinutes = async () => {
  const userId = state.user?.id, epoch = state.authEpoch;
  state.minutesRecordsRefreshPending = false;
  if (can('minutes.prepare')) void refreshGenerationStatus($('minutesGenerationStatus'));
  try {
    const [payload, archivePayload] = await Promise.all([
      apiFetch('/api/minutes'),
      apiFetch('/api/archives/minutes'),
    ]);
    if (state.user?.id !== userId || state.authEpoch !== epoch) return false;
    state.minutes = payload.minutes || [];
    const archive = archivePayload.records || [];
    const list = $('minutesList');
    list.replaceChildren();
    if (!state.minutes.length && !archive.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const title = document.createElement('h3');
      title.textContent = 'No meeting minutes yet';
      const note = document.createElement('p');
      note.textContent = can('minutes.prepare') ? 'Upload meeting notes or a transcript above to create the first draft.' : 'Finalized minutes will appear here when available.';
      empty.append(title, note);
      list.append(empty);
      return true;
    }
    const finalizedStatuses = new Set(['ready_for_distribution', 'distributed', 'approved_by_lodge']);
    const activeMinutes = state.minutes.filter(item => !finalizedStatuses.has(item.status));
    const finalizedMinutes = state.minutes.filter(item => finalizedStatuses.has(item.status));
    if (finalizedMinutes.length) {
      const newest = finalizedMinutes[0];
      const notice = document.createElement('section');
      notice.className = 'minutes-available-notice';
      const noticeCopy = document.createElement('div');
      const noticeTitle = document.createElement('strong');
      const mayDistribute = ['owner', 'secretary', 'assistant_secretary'].includes(state.user?.role)
        && newest.status === 'ready_for_distribution';
      noticeTitle.textContent = mayDistribute
        ? 'WM review complete, ready to send to the Craft'
        : 'Meeting minutes are available to view';
      const noticeDetail = document.createElement('p');
      noticeDetail.textContent = `${minutesDocumentTitle(newest)} is signed and filed below in Historical meeting minutes.${mayDistribute ? ' Use the controls beside the record to share the PDF and record distribution.' : ''}`;
      noticeCopy.append(noticeTitle, noticeDetail);
      const noticeOpen = document.createElement('button');
      noticeOpen.type = 'button'; noticeOpen.className = 'primary small'; noticeOpen.textContent = 'View signed minutes';
      noticeOpen.addEventListener('click', async () => {
        try { showPdfBlob(await apiFetch(`/api/minutes/${newest.id}/pdf`), minutesDocumentTitle(newest)); }
        catch(error) { setMessage($('minutesReadMessage'), error.message, true); }
      });
      notice.append(noticeCopy, noticeOpen); list.append(notice);
    }
    if (activeMinutes.length) {
      const heading = document.createElement('h2');
      heading.className = 'archive-heading';
      heading.textContent = 'Active drafts and reviews';
      list.append(heading);
    }
    const appendCurrentMinutes = (item, historical = false) => {
      const row = document.createElement('article');
      row.className = 'minutes-row';
      const icon = document.createElement('div');
      icon.className = 'doc-icon';
      icon.textContent = 'MIN';
      const main = document.createElement('div');
      const heading = document.createElement('h3');
      heading.textContent = minutesDocumentTitle(item);
      const detail = document.createElement('p');
      detail.textContent = item.status === 'awaiting_preparer'
        ? `Uploaded by ${item.sourceUploadedBy || item.createdBy}. Adrian Reese or William McDuffie may claim it.`
        : item.status === 'organizing'
        ? `Claimed by ${item.preparer || item.createdBy}. The organized draft is being created.`
        : historical
        ? `Signed Lodge record. Prepared by ${item.createdBy}.`
        : `Prepared by ${item.createdBy}. Last saved by ${item.updatedBy}, ${formatDate(item.updatedAt)}.`;
      main.append(heading, detail);
      const status = document.createElement('span');
      status.className = `status ${item.status === 'approved_by_lodge' ? 'completed' : ''}`;
      status.textContent = MINUTES_STATUS[item.status] || item.status;
      const actions = document.createElement('div');
      actions.className = 'minutes-row-actions';
      if (item.status === 'awaiting_preparer' && ['secretary', 'assistant_secretary'].includes(state.user?.role)) {
        const claim = document.createElement('button');
        claim.className = 'primary small'; claim.type = 'button'; claim.textContent = 'Claim and create draft';
        claim.addEventListener('click', () => openMinutesClaim(item));
        actions.append(claim);
      } else if (item.status !== 'awaiting_preparer' && item.status !== 'organizing') {
        const open = document.createElement('button');
        open.className = 'secondary small';
        open.type = 'button';
        const mayReview = !historical && can('minutes.prepare') && (state.user?.role === 'owner' || item.preparerUserId === state.user?.id || item.createdByUserId === state.user?.id);
        open.textContent = mayReview ? 'Review' : 'View PDF';
        open.addEventListener('click', async () => {
          if (mayReview) return openMinutesEditor(item.id);
          try { showPdfBlob(await apiFetch(`/api/minutes/${item.id}/pdf`), minutesDocumentTitle(item)); }
          catch(error) { setMessage($('minutesReadMessage'), error.message, true); }
        });
        actions.append(open);
      }
      if (historical && item.status === 'ready_for_distribution' && ['owner', 'secretary', 'assistant_secretary'].includes(state.user?.role)) {
        let preparedFile = null;
        const shareStatus = document.createElement('p');
        shareStatus.className = 'minutes-share-feedback';
        shareStatus.setAttribute('role', 'status');
        main.append(shareStatus);
        const reportShareStatus = (message, isError = false) => {
          shareStatus.textContent = message;
          shareStatus.classList.toggle('is-error', isError);
          setMessage($('minutesReadMessage'), message, isError);
        };
        const share = document.createElement('button');
        share.className = 'secondary small'; share.type = 'button'; share.textContent = 'Share signed PDF';
        share.addEventListener('click', () => {
          if (preparedFile) { shareSignedMinutesFile(item, preparedFile, reportShareStatus); return; }
          share.disabled = true;
          share.textContent = 'Preparing PDF…';
          prepareSignedMinutesFile(item).then((file) => {
            preparedFile = file;
            share.textContent = 'Share prepared PDF';
            reportShareStatus('PDF ready. Tap Share prepared PDF, then choose Email. You can also use Download signed PDF.');
          }).catch((error) => {
            share.textContent = 'Share signed PDF';
            reportShareStatus(error.message, true);
          }).finally(() => { share.disabled = false; });
        });
        const download = document.createElement('a');
        download.className = 'secondary small button-link';
        download.href = `/api/minutes/${encodeURIComponent(item.id)}/pdf?download=1`;
        download.download = `${minutesDocumentTitle(item)}.pdf`;
        download.textContent = 'Download signed PDF';
        download.addEventListener('click', () => reportShareStatus('Your browser is opening the signed PDF download. On iPhone, use Save to Files if it opens as a preview.'));
        const distributed = document.createElement('button');
        distributed.className = 'secondary small'; distributed.type = 'button'; distributed.textContent = 'Mark as sent to the Craft';
        distributed.addEventListener('click', async () => {
          if (!confirm(`Confirm that ${minutesDocumentTitle(item)} was sent to the Craft?`)) return;
          distributed.disabled = true;
          try {
            await apiFetch(`/api/minutes/${item.id}/mark-distributed`, { method: 'POST' });
            await renderMinutes(); await refreshMinutesReviewAlerts();
            setMessage($('minutesMessage'), 'Distribution to the Craft has been recorded.');
          } catch (error) { setMessage($('minutesReadMessage'), error.message, true); distributed.disabled = false; }
        });
        actions.append(share, download, distributed);
      }
      if (can('minutes.prepare') && ['awaiting_preparer', 'draft'].includes(item.status) && (state.user.role === 'owner' || item.preparerUserId === state.user.id || item.createdByUserId === state.user.id)) {
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'secondary small danger-text'; remove.textContent = 'Delete';
        remove.addEventListener('click', async () => {
          if (!confirm(item.status === 'awaiting_preparer' ? 'Delete this unclaimed meeting source? It will be removed from the Secretary\'s Office queue.' : `Delete the unsigned draft for ${minutesDateLabel(item)}? It will be removed from this list. Signed records cannot be deleted.`)) return;
          remove.disabled = true;
          try { await apiFetch(`/api/minutes/${item.id}`, { method: 'DELETE' }); await renderMinutes(); }
          catch (error) { setMessage($('minutesMessage'), error.message, true); remove.disabled = false; }
        });
        actions.append(remove);
      }
      row.append(icon, main, status, actions);
      list.append(row);
    };
    activeMinutes.forEach(item => appendCurrentMinutes(item));
    if (finalizedMinutes.length || archive.length) {
      const heading = document.createElement('h2');
      heading.className = 'archive-heading';
      heading.textContent = 'Historical meeting minutes';
      list.append(heading);
      finalizedMinutes.forEach(item => appendCurrentMinutes(item, true));
      archive.forEach((item) => {
        const row = document.createElement('article'); row.className = 'minutes-row';
        const icon = document.createElement('div'); icon.className = 'doc-icon'; icon.textContent = 'MIN';
        const main = document.createElement('div');
        const title = document.createElement('h3'); title.textContent = item.title;
        const detail = document.createElement('p'); detail.textContent = 'Historical Lodge archive';
        main.append(title, detail);
        const status = document.createElement('span'); status.className = 'status completed'; status.textContent = 'Archive';
        const actions = document.createElement('div'); actions.className = 'minutes-row-actions';
        const open = document.createElement('button'); open.className = 'secondary small'; open.type = 'button'; open.textContent = 'View PDF';
        open.addEventListener('click', async () => {
          try { showPdfBlob(await apiFetch(`/api/archives/minutes/${item.id}/pdf`), item.title); }
          catch(error) { setMessage($('minutesReadMessage'), error.message, true); }
        });
        actions.append(open); row.append(icon, main, status, actions); list.append(row);
      });
    }
    return true;
  } catch (error) {
    setMessage($('minutesMessage'), error.message, true);
    return false;
  }
};

const renumberMinutesSections = () => {
  $('minutesSections').querySelectorAll('.minutes-section-card').forEach((card, index) => {
    card.querySelector('label').textContent = `Agenda section ${index + 1}`;
    card.querySelector('input').setAttribute('aria-label', `Section ${index + 1} heading`);
    card.querySelector('textarea').setAttribute('aria-label', `Section ${index + 1} content`);
  });
};

const sectionEditor = (section, index) => {
  const card = document.createElement('div');
  card.className = 'minutes-section-card';
  const label = document.createElement('label');
  label.textContent = `Agenda section ${index + 1}`;
  const heading = document.createElement('input');
  heading.type = 'text';
  heading.value = section.heading || '';
  const body = document.createElement('textarea');
  body.rows = 6;
  body.value = section.body || '';
  heading.setAttribute('aria-label', `Section ${index + 1} heading`);
  body.setAttribute('aria-label', `Section ${index + 1} content`);
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'text-button danger-text remove-section'; remove.textContent = 'Remove section';
  remove.addEventListener('click', () => { card.remove(); markMinutesEditorEdited(); renumberMinutesSections(); scheduleMinutesPreview(); });
  card.append(label, heading, body, remove);
  return card;
};

// Attendance confirmation belongs to the officer preparing the working draft.
// The Master's review shows recorded attendance without creating a second roll call.
const minutesAttendanceNeedsPreparerConfirmation = (item = currentMinutes()) => item?.status === 'draft'
  && (item.preparerUserId || item.createdByUserId) === state.user?.id;
const minutesAttendanceIsReview = (item = currentMinutes()) => Boolean(item) && !minutesAttendanceNeedsPreparerConfirmation(item);
const minutesCanEditAttendance = (item = currentMinutes()) => Boolean(item) && (item.status === 'draft'
  || item.status === 'awaiting_master_attestation' && state.user?.role === 'owner');

const minutesAttendanceDisplayWarnings = (draft, item = currentMinutes()) => (draft.warnings || []).flatMap(text => {
  if (!minutesAttendanceIsReview(item)) return [text];
  const attendanceWarning = /^Confirm attendance for (.+): the source mentions the officer but does not establish an attendance status\.$/.exec(text);
  if (!attendanceWarning) return [text];
  if ((draft.officerAttendance || []).some(officer => officer.status !== 'not_recorded'
    && minutesAttendance.sameAttendancePerson(officer.name, attendanceWarning[1]))) return [];
  return [`The preparing officer still needs to record attendance for ${attendanceWarning[1]}.`];
});

const renderMinutesAttendanceSummary = (draft) => {
  const summary = $('minutesAttendanceSummary');
  summary.replaceChildren();
  const officers = document.createElement('div'); officers.className = 'minutes-attendance-summary-officers';
  (draft.officerAttendance || []).forEach(officer => {
    const row = document.createElement('div'); row.className = 'minutes-attendance-summary-officer';
    const identity = document.createElement('strong'); identity.textContent = [officer.title, officer.name].filter(Boolean).join(': ');
    const status = document.createElement('span'); status.className = 'minutes-attendance-status';
    status.textContent = minutesAttendance.attendanceLabel(officer);
    row.append(identity, status);
    let coverage = minutesAttendance.stationCoverageText(officer).replace('Duration not yet confirmed.', 'Duration not recorded.');
    if (officer.stationCoverage === 'filled' && officer.actingWholeMeeting === false && officer.status !== 'arrived_late') {
      coverage = `${officer.actingName ? officer.actingName + ' served pro tem. ' : 'Covering Brother not recorded. '}Partial coverage is recorded, but the regular officer's arrival is not recorded.`;
    }
    if (coverage) { const text = document.createElement('p'); text.textContent = coverage; row.append(text); }
    officers.append(row);
  });
  if (!officers.children.length) { const empty = document.createElement('p'); empty.textContent = 'No officer attendance recorded.'; officers.append(empty); }
  summary.append(officers);
  const lists = document.createElement('div'); lists.className = 'minutes-attendance-summary-lists';
  for (const [label, entries, emptyMessage = 'No names recorded.'] of [
    ['Other Brothers excused', draft.excused],
    [minutesAttendance.OTHER_STONE_SQUARE_BROTHERS_PRESENT, minutesAttendance.otherStoneSquareBrothersPresent(draft), minutesAttendance.NO_ADDITIONAL_STONE_SQUARE_BROTHERS],
    ['Visitors', draft.visitors],
  ]) {
    const group = document.createElement('div'); const heading = document.createElement('h4'); heading.textContent = label;
    const names = document.createElement('p'); names.textContent = entries?.length ? entries.join(', ') : emptyMessage;
    group.append(heading, names); lists.append(group);
  }
  summary.append(lists);
};

const updateMinutesAttendancePresentation = (item, draft = item.draft) => {
  const review = minutesAttendanceIsReview(item);
  const editable = minutesCanEditAttendance(item);
  const editing = review && editable && state.minutesAttendanceEditing === true;
  $('minutesAttendanceReview').classList.toggle('minutes-required-review', !review);
  $('minutesAttendanceEyebrow').textContent = review ? 'RECORDED ATTENDANCE' : 'REQUIRED BEFORE SUBMISSION';
  $('minutesAttendanceTitle').textContent = review ? 'Attendance' : 'Attendance review';
  $('minutesAttendanceBadge').textContent = review ? item.status === 'draft' ? 'Secretary preparing' : 'Recorded in minutes' : 'Secretary confirmation';
  $('minutesAttendanceReviewNote').textContent = !editable ? 'Attendance from the saved minutes is shown below.' : item.status === 'draft'
    ? "The Secretary's Office is completing attendance. You can read what is recorded or make a correction."
    : 'Attendance is recorded below. You can edit it if a correction is needed.';
  $('minutesAttendanceReviewNote').classList.toggle('hidden', !review);
  for (const id of ['minutesAttendancePreparerInstructions', 'minutesOfficerAttendanceInstructions', 'minutesOfficerRollConfirmation', 'minutesOtherPresentConfirmation', 'minutesOtherExcusedConfirmation']) {
    $(id).classList.toggle('hidden', review);
  }
  $('minutesAttendanceFields').classList.toggle('hidden', review && !editing);
  $('minutesAttendanceSummary').classList.toggle('hidden', !review || editing);
  const toggle = $('toggleMinutesAttendanceEdit');
  toggle.classList.toggle('hidden', !review || !editable);
  toggle.textContent = editing ? 'Done editing attendance' : 'Edit attendance';
  toggle.setAttribute('aria-expanded', String(editing));
  renderMinutesAttendanceSummary(draft);
};

const officerAttendanceEditor = (entry) => {
  const normalized = { ...entry, ...minutesAttendance.normalizeOfficerCoverage(entry) };
  const row = document.createElement('div');
  row.className = 'minutes-officer-row';
  const identity = document.createElement('div');
  identity.className = 'minutes-officer-identity';
  const field = (text, control) => {
    const label = document.createElement('label');
    label.className = 'minutes-officer-field';
    const caption = document.createElement('span');
    caption.textContent = text;
    label.append(caption, control);
    return label;
  };
  const input = (key, placeholder, value) => {
    const control = document.createElement('input');
    control.type = 'text'; control.dataset.field = key;
    control.placeholder = placeholder; control.value = value || '';
    return control;
  };
  const picker = (key, choices, selected) => {
    const control = document.createElement('select'); control.dataset.field = key;
    choices.forEach(([value, text]) => {
      const option = document.createElement('option');
      option.value = value; option.textContent = text;
      option.selected = value === selected; control.append(option);
    });
    control.value = selected;
    return control;
  };
  const name = input('name', 'Officer name', normalized.name);
  const title = input('title', 'Office or pro tem role', normalized.title);
  const status = picker('status', [
    ['not_recorded', minutesAttendanceIsReview() ? 'Not recorded' : 'Needs confirmation'], ['present', 'Present'],
    ['arrived_late', 'Arrived later'], ['excused', 'Excused'], ['absent', 'Absent'],
  ], normalized.status || 'not_recorded');
  const nameField = field('Regular officer', name);
  nameField.classList.add('minutes-officer-name');
  identity.append(nameField, field('Office', title), field('Attendance', status));

  const coverage = document.createElement('div');
  coverage.className = 'minutes-officer-coverage';
  const assistantRole = minutesAttendance.assistantCoverageRoleForStation(normalized) || '';
  const assistant = assistantRole ? currentMinutes()?.draft.officerAttendance?.find(officer => officer.title === assistantRole && officer.name?.trim()) : null;
  const selectedAssistant = assistantRole && normalized.actingRole === assistantRole;
  const stationCoverage = picker('stationCoverage', [
    ['', 'Choose station coverage'],
    ...(assistantRole ? [['assistant', `Covered by the ${assistantRole}${assistant ? ` (${assistant.name})` : ''}`]] : []),
    ['filled', 'Covered by another Brother'], ['vacant', 'Left vacant'],
  ], selectedAssistant ? 'assistant' : normalized.stationCoverage || '');
  const actingRole = input('actingRole', '', selectedAssistant ? assistantRole : '');
  actingRole.type = 'hidden';
  const actingName = input('actingName', "Brother's name", normalized.actingName);
  const assistantHint = document.createElement('p');
  assistantHint.className = 'minutes-officer-hint';
  assistantHint.textContent = 'Select the assistant only if he actually covered this station. Confirm his name and whether he served the whole meeting.';
  const actingWholeMeeting = picker('actingWholeMeeting', [
    ['', 'Choose Yes or No'], ['true', 'Yes'], ['false', 'No, officer arrived'],
  ], typeof normalized.actingWholeMeeting === 'boolean' ? String(normalized.actingWholeMeeting) : '');
  const replacement = document.createElement('div');
  replacement.className = 'minutes-officer-replacement';
  const arrivalHint = document.createElement('p');
  arrivalHint.className = 'minutes-officer-hint';
  arrivalHint.textContent = 'Select No only when the regular officer arrived and took over. First choose Arrived later above.';
  replacement.append(field('Brother who filled the station', actingName), field('Served the whole meeting?', actingWholeMeeting), arrivalHint);
  const conflict = document.createElement('div');
  conflict.className = 'minutes-officer-conflict';
  const conflictNote = document.createElement('p');
  conflictNote.className = 'minutes-officer-hint';
  conflictNote.textContent = 'These station details conflict with this attendance choice. Confirm the correct attendance above, or clear the station details.';
  const clearCoverage = document.createElement('button');
  clearCoverage.type = 'button'; clearCoverage.className = 'secondary small minutes-officer-clear';
  clearCoverage.textContent = 'Clear conflicting coverage';
  conflict.append(conflictNote, clearCoverage);
  coverage.append(conflict, field('While this officer was not in the station', stationCoverage), actingRole, assistantHint, replacement);
  const updateCoverage = () => {
    const coverageApplies = ['arrived_late', 'absent', 'excused'].includes(status.value);
    const hasCoverage = Boolean(stationCoverage.value || actingName.value.trim() || actingWholeMeeting.value !== '');
    coverage.classList.toggle('hidden', !coverageApplies && !hasCoverage);
    conflict.classList.toggle('hidden', coverageApplies || !hasCoverage);
    replacement.classList.toggle('hidden', !coverageApplies || !['filled', 'assistant'].includes(stationCoverage.value));
    assistantHint.classList.toggle('hidden', stationCoverage.value !== 'assistant');
    // The No option records a specific fact, rather than inferring a late arrival.
    actingWholeMeeting.querySelector('option[value="false"]').disabled = status.value !== 'arrived_late';
    arrivalHint.classList.toggle('hidden', status.value === 'arrived_late');
  };
  const changed = () => {
    $('minutesOfficerRollConfirmed').checked = false;
    state.minutesOfficerAttendanceEdited = true;
  };
  [name, title, actingName].forEach(control => control.addEventListener('input', changed));
  status.addEventListener('change', () => {
    if (!['arrived_late', 'absent', 'excused'].includes(status.value)) {
      stationCoverage.value = ''; actingName.value = ''; actingWholeMeeting.value = ''; actingRole.value = '';
    } else if (status.value !== 'arrived_late' && actingWholeMeeting.value === 'false') {
      actingWholeMeeting.value = '';
    }
    changed(); updateCoverage();
  });
  stationCoverage.addEventListener('change', () => {
    actingName.value = ''; actingWholeMeeting.value = '';
    actingRole.value = stationCoverage.value === 'assistant' ? assistantRole : '';
    if (stationCoverage.value === 'assistant') {
      const editedAssistant = [...$('minutesOfficerAttendance').querySelectorAll('.minutes-officer-row')]
        .find(officer => officer.querySelector('[data-field="title"]').value.trim() === assistantRole);
      actingName.value = editedAssistant?.querySelector('[data-field="name"]').value.trim() || assistant?.name.trim() || '';
    }
    changed(); updateCoverage();
  });
  actingWholeMeeting.addEventListener('change', changed);
  clearCoverage.addEventListener('click', () => {
    stationCoverage.value = ''; actingName.value = ''; actingWholeMeeting.value = ''; actingRole.value = '';
    changed(); updateCoverage();
    markMinutesEditorEdited();
    scheduleMinutesPreview();
  });
  row.append(identity, coverage);
  updateCoverage();
  return row;
};

const minutesAttendanceIssues = (draft = collectMinutesDraft()) => [
  draft.warnings?.includes('Confirm the presiding officer before attestation: the generated name had no source reference and has been left unconfirmed.')
    && !String(draft.presiding || '').trim()
    && 'Enter and verify the presiding officer from the meeting record before attesting.',
  !draft.attendanceReview?.officerRoll && 'Confirm that you reviewed the complete officer roll.',
  draft.officerAttendance?.some((officer) => officer.status === 'not_recorded')
    && 'Choose Present, Arrived later, Excused or Absent for every officer.',
  ...(Number(draft.officerAttendanceVersion) >= 2 ? minutesAttendance.attendanceCoverageIssues(draft) : []),
  !draft.attendanceReview?.otherPresent && 'Confirm the Other Stone Square Brothers Present list, including when it is blank.',
  !draft.attendanceReview?.otherExcused && 'Confirm the Other Brothers Excused list, including when it is blank.',
].filter(Boolean);

const canAttestMinutesDraft = item => item?.status === 'draft'
  && can('minutes.prepare') && item.createdByUserId === state.user?.id;

const minutesPreparationIssues = draft => ({
  details: minutesMeetingDetails.minutesMeetingDetailsIssues(draft),
  attendance: minutesAttendanceIssues(draft),
});

const refreshMinutesPrepChecklist = (item = currentMinutes()) => {
  const visible = canAttestMinutesDraft(item);
  $('minutesPrepChecklist').classList.toggle('hidden', !visible);
  if (!visible) return;
  const checks = minutesPreparationIssues(collectMinutesDraft());
  for (const [name, issues, done] of [
    ['Details', checks.details, 'Fields filled'],
    ['Attendance', checks.attendance, 'Review recorded'],
  ]) {
    $(`minutesPrep${name}State`).textContent = issues.length ? 'Needs review' : done;
  }
  const remaining = Object.values(checks).filter(issues => issues.length).length;
  const message = remaining ? 'Choose a section below to finish the required checks.'
    : 'The required fields are filled. Review the draft and any flagged notes before attesting.';
  if ($('minutesPrepStatus').textContent !== message) $('minutesPrepStatus').textContent = message;
  $('minutesPrepGoToAttest').classList.toggle('hidden', remaining > 0);
};

const focusMinutesPrepField = field => {
  setMinutesView(false);
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: 'center' });
};

const focusMinutesDraftTarget = ({field, officerIndex, officerName} = {}) => {
  const fields = {
    meetingDate:'minutesMeetingDate', meetingType:'minutesMeetingType', degree:'minutesDegree', openingTime:'minutesOpeningTime',
    closingTime:'minutesClosingTime', presiding:'minutesPresiding', quorum:'minutesQuorum', nextMeeting:'minutesNextMeeting',
    officerRoll:'minutesOfficerRollConfirmed', otherPresent:'minutesOtherPresentConfirmed',
    otherExcused:'minutesOtherExcusedConfirmed', notes:'addMinutesSection',
  };
  const target = fields[field] ? $(fields[field]) : $('submitMinutesReview');
  if (officerName && ['status','stationCoverage','actingName','actingWholeMeeting'].includes(field)) {
    const rows = [...$('minutesOfficerAttendance').querySelectorAll('.minutes-officer-row')];
    const matches = entry => entry?.querySelector('[data-field="name"]').value === officerName;
    const row = matches(rows[officerIndex]) ? rows[officerIndex] : rows.find(matches);
    const control = row?.querySelector(`[data-field="${field}"]`);
    focusMinutesPrepField(control && !control.closest('.hidden') ? control : row?.querySelector('[data-field="status"]') || $('addMinutesOfficer'));
  } else focusMinutesPrepField(target);
};

const minutesAttendanceTarget = () => {
  const board = $('minutesOfficerAttendance');
  const rows = [...board.querySelectorAll('select[data-field="status"]')];
  const missingStatus = rows.find(input => input.value === 'not_recorded');
  if (missingStatus) return missingStatus;
  for (const status of rows) {
    if (!['excused', 'absent', 'arrived_late'].includes(status.value)) continue;
    const row = status.closest('.minutes-officer-row');
    const coverage = row.querySelector('[data-field="stationCoverage"]');
    if (!coverage.value) return coverage;
    if (coverage.value === 'vacant') continue;
    const name = row.querySelector('[data-field="actingName"]');
    if (!name.value.trim()) return name;
    const duration = row.querySelector('[data-field="actingWholeMeeting"]');
    if (!duration.value) return duration;
  }
  return ['minutesOfficerRollConfirmed', 'minutesOtherPresentConfirmed', 'minutesOtherExcusedConfirmed']
    .map(id => $(id)).find(input => !input.checked) || rows[0] || $('addMinutesOfficer');
};

const financeEditor = (entry = {}) => {
  const row = document.createElement('div');
  row.className = 'minutes-finance-row';
  const fields = [
    ['date', 'Date'], ['reference', 'Check or reference'], ['party', 'Brother or payee'],
    ['amount', 'Amount'], ['description', 'Description'],
  ];
  fields.forEach(([field, placeholder]) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.field = field;
    input.placeholder = placeholder;
    input.value = entry[field] || '';
    row.append(input);
  });
  return row;
};

const fillFinanceEditor = (id, entries = []) => {
  const values = entries.length ? entries : [{}];
  $(id).replaceChildren(...values.map(financeEditor));
};

let minutesPreviewTimer;
let minutesPreviewRevision = 0;
let minutesPdfViewer;
let minutesPdfModule;
const setMinutesView = (preview) => {
  $('minutesEditorModal').classList.toggle('minutes-preview-only', preview);
  $('minutesEditView').setAttribute('aria-pressed', String(!preview));
  $('minutesPreviewView').setAttribute('aria-pressed', String(preview));
  $('minutesEditorModal').scrollTop = 0;
  $('minutesEditorModal').querySelector('.modal-body').scrollTop = 0;
};
const scheduleMinutesPreview = () => {
  refreshMinutesPrepChecklist();
  clearTimeout(minutesPreviewTimer);
  ++minutesPreviewRevision;
  $('minutesPreviewState').textContent = 'Updating preview…';
  minutesPreviewTimer = setTimeout(refreshMinutesPreview, 700);
};
const refreshMinutesPreview = async () => {
  clearTimeout(minutesPreviewTimer);
  if (!state.editingMinutesId) return;
  const revision = ++minutesPreviewRevision;
  const id = state.editingMinutesId;
  $('minutesPreviewState').textContent = 'Updating preview…';
  try {
    const blob = await apiFetch(`/api/minutes/${id}/preview`, {
      method: 'POST', body: JSON.stringify({ draft: collectMinutesDraft() }),
    });
    if (revision !== minutesPreviewRevision || id !== state.editingMinutesId) return;
    minutesPdfModule ||= import('/minutes-preview.js');
    const { MinutesPreview } = await minutesPdfModule;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (revision !== minutesPreviewRevision || id !== state.editingMinutesId) return;
    minutesPdfViewer ||= new MinutesPreview($('minutesPreviewFrame'));
    const previous = state.minutesPreviewUrl;
    state.minutesPreviewUrl = URL.createObjectURL(blob);
    $('minutesPreviewDownload').href = state.minutesPreviewUrl;
    show($('minutesPreviewDownload'));
    if (previous) URL.revokeObjectURL(previous);
    const pageCount = await minutesPdfViewer.show(bytes);
    if (revision === minutesPreviewRevision && id === state.editingMinutesId) $('minutesPreviewState').textContent = `${pageCount} pages. Preview matches the current fields. Unsaved changes are included.`;
  } catch (error) {
    if (revision === minutesPreviewRevision) $('minutesPreviewState').textContent = `Preview could not update: ${error.message}`;
  }
};

const updateMinutesEditorControls = (item) => {
  void refreshGenerationStatus($('minutesEditorGenerationStatus'));
  const role = state.user?.role;
  const editable = item.status === 'draft' || (item.status === 'awaiting_master_attestation' && role === 'owner');
  $('minutesEditorStatus').textContent = `${MINUTES_STATUS[item.status] || item.status} · ${item.draft.sourceType === 'compiled_notes' ? 'Compiled meeting notes' : 'Transcript'}`;
  $('reorganizeMinutes').classList.toggle('hidden', item.status !== 'draft');
  document.querySelectorAll('.remove-section, .minutes-officer-clear').forEach(button => { button.disabled = !editable; });
  $('saveMinutes').classList.toggle('hidden', !editable);
  $('saveMinutesAtTop').classList.toggle('hidden', !editable);
  $('minutesDraftSaveState').classList.toggle('hidden', !editable);
  $('saveExitMinutes').classList.toggle('hidden', !editable);
  $('submitMinutesReview').classList.toggle('hidden', !canAttestMinutesDraft(item));
  refreshMinutesPrepChecklist(item);
  $('authorizeMinutes').classList.toggle('hidden', role !== 'owner' || item.status !== 'awaiting_master_attestation');
  $('markMinutesDistributed').classList.toggle('hidden', item.status !== 'ready_for_distribution'
    || !['owner', 'secretary', 'assistant_secretary'].includes(role));
  $('reopenMinutes').classList.toggle('hidden', role !== 'owner'
    || ['draft', 'approved_by_lodge'].includes(item.status));
  $('minutesApprovalPanel').classList.toggle('hidden',
    !['owner', 'secretary', 'assistant_secretary'].includes(role) || !['ready_for_distribution', 'distributed'].includes(item.status));
  $('downloadMinutes').textContent = item.status === 'approved_by_lodge' ? 'Download official Word record' : 'Download saved Word draft';
  $('minutesEditorForm').querySelectorAll('input, textarea, select').forEach((field) => {
    if (!['minutesApprovalDate', 'minutesApprovalNote'].includes(field.id)) field.disabled = !editable;
  });
  ['addMinutesOfficer', 'addMinutesIncome', 'addMinutesExpense', 'addMinutesSection'].forEach((id) => {
    $(id).classList.toggle('hidden', !editable);
  });
  $('addMinutesSection').disabled = !editable;
  updateMinutesAttendancePresentation(item);
};

const canReadMinutesSavedSource = item => Boolean(item?.sourceName) && can('minutes.view') && can('minutes.prepare')
  && ['draft', 'awaiting_master_attestation'].includes(item.status)
  && (state.user.role === 'owner' || (item.preparerUserId ?? item.createdByUserId) === state.user.id);

let minutesSavedSourceRequest = null;
const clearMinutesSavedSource = () => {
  minutesSavedSourceRequest = null;
  $('minutesSavedSource').open = false;
  hide($('minutesSavedSource'));
  $('minutesSavedSourceText').textContent = '';
  hide($('minutesSavedSourceText'));
  setMessage($('minutesSavedSourceStatus'), '');
};

$('minutesSavedSource').addEventListener('toggle', async () => {
  const panel = $('minutesSavedSource');
  const item = currentMinutes();
  if (!panel.open || minutesSavedSourceRequest || !canReadMinutesSavedSource(item)) return;
  const request = { id: item.id, userId: state.user.id, epoch: state.authEpoch };
  minutesSavedSourceRequest = request;
  const isCurrent = () => minutesSavedSourceRequest === request && state.editingMinutesId === request.id
    && state.user?.id === request.userId && state.authEpoch === request.epoch && canReadMinutesSavedSource(currentMinutes());
  setMessage($('minutesSavedSourceStatus'), 'Loading the saved source…');
  try {
    const { sourceName, sourceText } = await apiFetch(`/api/minutes/${encodeURIComponent(item.id)}/source`, { cache: 'no-store' });
    if (!isCurrent()) return;
    if (typeof sourceText !== 'string' || !sourceText.trim()) throw new Error('Saved meeting source not found.');
    // Generation trims exterior whitespace before numbering the same text.
    $('minutesSavedSourceText').textContent = sourceText.trim().split('\n').map((line, index) => `${index + 1}  ${line}`).join('\n');
    show($('minutesSavedSourceText'));
    setMessage($('minutesSavedSourceStatus'), sourceName || 'Saved meeting source');
  } catch (error) {
    if (!isCurrent()) return;
    minutesSavedSourceRequest = null;
    setMessage($('minutesSavedSourceStatus'), `${error.message} Close and reopen this section to try again.`, true);
  }
});

const openMinutesEditor = (id, { recoveryNotice } = {}) => {
  if (!can('minutes.prepare')) return;
  setMinutesView(false);
  const item = state.minutes.find((entry) => entry.id === id);
  if (!item) return;
  clearMinutesSavedSource();
  const canReadSource = canReadMinutesSavedSource(item);
  if (canReadSource) show($('minutesSavedSource'));
  const notice = $('minutesRecoveryNotice');
  notice.textContent = recoveryNotice
    ? recoveryNotice + (canReadSource ? ' Open “Check the saved notes or transcript” below to write your draft.' : '')
    : '';
  notice.classList.toggle('hidden', !recoveryNotice);
  state.editingMinutesId = id;
  state.editingMinutesUpdatedAt = item.updatedAt;
  state.minutesOfficerAttendanceEdited = false;
  state.minutesAttendanceEditing = false;
  const draft = item.draft;
  $('minutesMeetingDate').value = minutesDates.formatMinutesDate(draft.meetingDate);
  $('minutesMeetingDateCalendar').value = minutesDates.minutesDateParts(draft.meetingDate)?.iso || '';
  setMinutesMeetingType(draft.meetingType || (draft.meetingDetailsVersion ? '' : 'Stated Communication'));
  const legacyDegrees = {
    'Entered Apprentice': 'First Degree',
    'Entered Apprentice Degree': 'First Degree',
    Fellowcraft: 'Second Degree',
    'Fellow Craft': 'Second Degree',
    'Fellow Craft Degree': 'Second Degree',
    'Master Mason': 'Third Degree',
    'Master Mason Degree': 'Third Degree',
    'Third Degree of Masonry': 'Third Degree',
  };
  $('minutesDegree').value = legacyDegrees[draft.degree] || draft.degree || '';
  $('minutesOpeningTime').value = minutesMeetingDetails.formatMinutesClock(draft.openingTime);
  $('minutesClosingTime').value = minutesMeetingDetails.formatMinutesClock(draft.closingTime);
  const closingPrayerGiven = draft.closingPrayerGiven ?? (item.status === 'draft' ? true : null);
  $('minutesClosingPrayerGiven').value = closingPrayerGiven === null ? '' : String(closingPrayerGiven);
  $('minutesPresiding').value = draft.presiding || '';
  $('minutesQuorum').value = /^(yes|quorum present|established)$/i.test(draft.quorum || '') ? 'Yes'
    : /^(no|no quorum)$/i.test(draft.quorum || '') ? 'No' : '';
  $('minutesNextMeeting').value = minutesDates.formatMinutesDate(draft.nextMeeting);
  $('minutesNextMeetingCalendar').value = minutesDates.minutesDateParts(draft.nextMeeting)?.iso || '';
  $('minutesPresent').value = (draft.present || []).join('\n');
  $('minutesExcused').value = (draft.excused || []).join('\n');
  $('minutesVisitors').value = (draft.visitors || []).join('\n');
  $('minutesOfficerRollConfirmed').checked = draft.attendanceReview?.officerRoll === true;
  $('minutesOtherPresentConfirmed').checked = draft.attendanceReview?.otherPresent === true;
  $('minutesOtherExcusedConfirmed').checked = draft.attendanceReview?.otherExcused === true;
  $('minutesOfficerAttendance').replaceChildren(...(draft.officerAttendance || []).map(officerAttendanceEditor));
  fillFinanceEditor('minutesIncome', draft.income || []);
  fillFinanceEditor('minutesExpenses', draft.expenses || []);
  $('minutesApprovalDate').value = item.approvedByLodgeOn || '';
  $('minutesApprovalNote').value = item.approvalNote || '';
  $('minutesSections').replaceChildren(...draft.sections.map(sectionEditor));
  const reviewItems = [
    ...minutesAttendanceDisplayWarnings(draft, item).map((text) => `Check: ${text}`),
    ...(draft.sensitiveReview || []).map((text) => `Private review: ${text}`),
  ];
  const warnings = $('minutesReviewWarnings');
  warnings.replaceChildren();
  warnings.classList.toggle('hidden', !reviewItems.length);
  if (reviewItems.length) {
    const label = document.createElement('strong');
    label.textContent = 'Items that need officer review';
    const list = document.createElement('ul');
    reviewItems.forEach((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      list.append(li);
    });
    warnings.append(label, list);
  }
  const changePanel = $('minutesMasterChanges');
  changePanel.replaceChildren();
  const changes = item.masterChanges || [];
  changePanel.classList.toggle('hidden', !changes.length);
  if (changes.length) {
    const title = document.createElement('h3'); title.textContent = "Worshipful Master's corrections"; changePanel.append(title);
    changes.forEach(change => {
      const detail = document.createElement('details');
      const heading = document.createElement('summary'); heading.textContent = change.field;
      const before = document.createElement('pre'); before.textContent = `Submitted:\n${change.before || '(blank)'}`;
      const after = document.createElement('pre'); after.textContent = `Reviewed:\n${change.after || '(removed)'}`;
      detail.append(heading, before, after); changePanel.append(detail);
    });
  }
  setMessage($('minutesEditorMessage'), '');
  updateMinutesEditorControls(item);
  state.minutesEditorDirty = false;
  setMinutesSaveState(item.updatedAt ? `Last saved ${formatDate(item.updatedAt)}` : 'Saved draft');
  show($('minutesEditorModal'));
  refreshMinutesPreview();
};

const refreshOpenMinutes = async (message) => {
  const id = state.editingMinutesId;
  const epoch = state.authEpoch;
  await renderMinutes();
  if (state.editingMinutesId !== id || state.authEpoch !== epoch) return;
  const item = state.minutes.find((entry) => entry.id === id);
  if (item) {
    openMinutesEditor(id);
    setMessage($('minutesEditorMessage'), message);
  }
};

let minutesActionInFlight = false;
const minutesAction = async (path, body, message) => {
  if (minutesActionInFlight || minutesSaveOperation || !state.editingMinutesId) return;
  const id = state.editingMinutesId, epoch = state.authEpoch;
  minutesActionInFlight = true;
  $('minutesEditorForm').inert = true;
  try {
    const result = await apiFetch(`/api/minutes/${id}/${path}`, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
    if (state.editingMinutesId !== id || state.authEpoch !== epoch) return;
    const finalMessage = [message, ...(result.notificationWarnings || [])].join(' ');
    if (path === 'master-attest') {
      clearMinutesSavedSource();
      hide($('minutesEditorModal'));
      clearTimeout(minutesPreviewTimer); ++minutesPreviewRevision; state.editingMinutesId = null;
      state.minutesEditorDirty = false;
      if (state.minutesPreviewUrl) URL.revokeObjectURL(state.minutesPreviewUrl);
      state.minutesPreviewUrl = '';
      minutesPdfViewer?.clear();
      $('minutesPreviewDownload').removeAttribute('href');
      hide($('minutesPreviewDownload'));
      await renderMinutes();
      setMessage($('minutesMessage'), finalMessage);
    } else {
      await refreshOpenMinutes(finalMessage);
    }
  } catch (error) {
    if (state.editingMinutesId === id && state.authEpoch === epoch) setMessage($('minutesEditorMessage'), error.message, true);
  } finally {
    $('minutesEditorForm').inert = false;
    minutesActionInFlight = false;
  }
};

let minutesSaveOperation = null;
const setMinutesSaveState = value => { $('minutesDraftSaveState').textContent = value; };
const markMinutesEditorEdited = () => {
  state.minutesEditorDirty = true;
  if (!minutesSaveOperation) setMinutesSaveState('Unsaved changes');
};

const saveMinutesCorrections = async () => {
  if (minutesSaveOperation || minutesActionInFlight) throw new Error('Wait for the current minutes update to finish.');
  const id = state.editingMinutesId, epoch = state.authEpoch;
  const draft = collectMinutesDraft(), snapshot = JSON.stringify(draft);
  const operation = { id, epoch };
  const isOpen = () => state.editingMinutesId === id && state.authEpoch === epoch;
  minutesSaveOperation = operation;
  setMinutesSaveState('Saving draft…');
  try {
    const { minutes } = await apiFetch(`/api/minutes/${id}`, {
      method: 'PUT', body: JSON.stringify({ draft, expectedUpdatedAt: state.editingMinutesUpdatedAt }),
    });
    if (!isOpen()) return false;
    const editedWhileSaving = JSON.stringify(collectMinutesDraft()) !== snapshot;
    state.minutes = state.minutes.map(item => item.id === id ? minutes : item);
    state.editingMinutesUpdatedAt = minutes.updatedAt;
    state.minutesEditorDirty = editedWhileSaving;
    setMinutesSaveState(editedWhileSaving ? 'Earlier changes saved. You have newer unsaved changes.' : `Last saved ${formatDate(minutes.updatedAt)}`);
    return !editedWhileSaving;
  } catch (error) {
    if (isOpen()) setMinutesSaveState(state.minutesEditorDirty ? 'Unsaved changes. Try saving again.' : 'Draft save could not be confirmed.');
    throw error;
  } finally {
    if (minutesSaveOperation === operation) minutesSaveOperation = null;
  }
};

/* What the District Deputy decided, and the proof of it.
 *
 * Both dispensations the Lodge holds as approved have nothing written in the approval block on
 * the form itself: no tick, no date, no signature. Both were granted by email. So this shows how
 * the decision arrived rather than pretending the instrument carries it, and says plainly when no
 * endorsed copy exists. */
const APPROVAL_WORDS = {
  approved: 'Approved', disapproved: 'Not approved', withdrawn: 'Withdrawn', pending: 'Awaiting a decision',
};
const APPROVAL_ROUTE = {
  endorsed_pdf: 'endorsed copy returned', email: 'given by email',
  text_message: 'given by text message', verbal: 'given verbally',
};

const renderApprovals = async () => {
  const message = $('approvalsMessage');
  const list = $('approvalsList');
  try {
    const { approvals = [] } = await apiFetch('/api/approvals');
    list.innerHTML = '';
    if (!approvals.length) {
      setMessage(message, 'No dispensation has been recorded as decided yet.');
      return;
    }
    setMessage(message, '');
    approvals.forEach((item) => {
      const row = window.document.createElement('article');
      row.className = 'doc-row';
      const decided = APPROVAL_WORDS[item.approval_status] || item.approval_status;
      const route = APPROVAL_ROUTE[item.approval_source] || item.approval_source || '';
      row.innerHTML = `
        <div class="queue-number">${item.approval_status === 'approved' ? '\u2713' : '\u2022'}</div>
        <div class="doc-icon">PDF</div>
        <div class="doc-main"><h3></h3><p></p></div>
        <span class="status ${item.approval_status === 'approved' ? 'completed' : 'rescinded'}"></span>
        <div class="doc-actions"></div>`;
      row.querySelector('h3').textContent = item.title || item.original_name;
      row.querySelector('.doc-main p').textContent =
        `${item.approved_by || 'Not recorded'} · ${formatDate(item.approved_on)} · ${route}`;
      row.querySelector('.status').textContent = decided;
      if (!item.has_endorsed_copy) {
        const warn = window.document.createElement('p');
        warn.className = 'queue-submission queue-submission-warn';
        warn.textContent = 'No approval document on file. The approval block on the form is blank.';
        row.querySelector('.doc-main').appendChild(warn);
      }
      const actions = row.querySelector('.doc-actions');
      const open = window.document.createElement('button');
      open.className = 'text-button';
      open.textContent = 'View PDF';
      open.addEventListener('click', () => openPdf(item.id, item.original_name));
      actions.appendChild(open);
      if (item.has_endorsed_copy) {
        const endorsed = window.document.createElement('button');
        endorsed.className = 'secondary compact';
        endorsed.textContent = 'View Approval';
        endorsed.addEventListener('click', async () => {
          try {
            const blob = await apiFetch(`/api/documents/${item.id}/endorsed`);
            showPdfBlob(blob, `Approval for ${item.title || item.original_name}`);
          } catch (error) {
            setMessage(message, error.message, true);
          }
        });
        actions.appendChild(endorsed);
      }
      if (['viewer', 'warden'].includes(state.user?.role)) actions.replaceChildren();
      list.appendChild(row);
    });
  } catch (error) {
    setMessage(message, error.message, true);
  }
};

const renderDeviceSessions = async () => {
  const message = $('deviceSessionsMessage');
  const list = $('deviceSessionsList');
  setMessage(message, 'Reading signed-in devices…');
  try {
    const { sessions = [] } = await apiFetch('/api/auth/sessions');
    list.replaceChildren(...sessions.map(session => {
      const card = document.createElement('article');
      card.className = 'device-session';
      const copy = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = session.current ? `${session.label || 'This device'} · Current` : (session.label || 'Signed-in device');
      const detail = document.createElement('p');
      const lastUsed = session.lastSeenAt || session.createdAt;
      const expiration = session.expiresAt?.startsWith('9999-')
        ? 'Older sign-in (browser sign-in may still expire)'
        : (session.expiresAt ? `Expires ${formatDate(session.expiresAt)}` : 'Expiration unavailable');
      detail.textContent = `${lastUsed ? `Last used ${formatDate(lastUsed)}` : 'Last used time unavailable'} · ${expiration}`;
      copy.append(title, detail); card.append(copy);
      if (!session.current) {
        const end = document.createElement('button');
        end.type = 'button'; end.className = 'secondary danger-text'; end.textContent = 'Sign out device';
        end.addEventListener('click', async () => {
          if (!window.confirm(`Sign out ${session.label || 'this device'}? It will need the account password to reconnect.`)) return;
          end.disabled = true;
          try {
            await apiFetch(`/api/auth/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
            await renderDeviceSessions();
            setMessage(message, 'That device has been signed out.');
          } catch (error) { setMessage(message, error.message, true); end.disabled = false; }
        });
        card.append(end);
      }
      return card;
    }));
    $('revokeOtherSessions').classList.toggle('hidden', sessions.every(session => session.current));
    setMessage(message, sessions.length ? `${sessions.length} signed-in device${sessions.length === 1 ? '' : 's'}.` : 'No active device sessions were returned.');
  } catch (error) {
    list.replaceChildren();
    $('revokeOtherSessions').classList.add('hidden');
    setMessage(message, error.message || 'Signed-in devices could not load.', true);
  }
};

$('proposalsNav').addEventListener('click', () => showWorkspaceSection('proposals'));
$('proposalReviewNav').addEventListener('click', () => showWorkspaceSection('proposalReview'));

/* Warden proposals. The Wardens put one up, the Master rules on it. */
const proposalFields = () => ({
  title: $('propTitle').value.trim(),
  requestDetails: $('propDetails').value.trim(),
  eventDate: $('propEventDate').value,
  eventTime: easternTime.formatEasternClockRange($('propEventTime').value),
  locationName: $('propLocation').value.trim(),
  streetAddress: $('propStreet').value.trim(),
  cityState: $('propCityState').value.trim(),
  requestDate: easternTime.easternDateKey(),
  proposerNote: $('propNote').value.trim(),
});

const renderProposals = async () => {
  const owner = state.user?.role === 'owner';
  const panel = owner ? $('proposalReviewList') : $('proposalList');
  let proposals = [];
  try {
    ({ proposals } = await apiFetch('/api/proposals'));
  } catch (error) {
    if (panel) {
      panel.replaceChildren(Object.assign(document.createElement('p'), {
        className: 'err',
        textContent: error.message || 'Could not load proposals. Check your connection and try again.',
      }));
    }
    return;
  }
  const isOwner = owner;
  const target = panel;
  if (!target) return;
  if (!proposals.length) {
    target.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'muted',
      textContent: isOwner ? 'No Warden has proposed a dispensation yet.'
        : 'You have not submitted a proposal yet. Your proposals and their status will appear here.',
    }));
    return;
  }
  target.replaceChildren(...proposals.map((p) => {
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.proposalId = p.id;
    card.addEventListener('input', () => { state.proposalReviewDirty = true; });
    const head = document.createElement('div');
    head.className = 'row';
    head.append(
      Object.assign(document.createElement('strong'), { textContent: p.title || (p.requestDetails || '').slice(0, 70) }),
      Object.assign(document.createElement('span'), { className: 'muted', textContent: statusWords(p.status) }),
    );
    card.append(head);
    card.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: `Proposed by ${p.proposerName}` }));
    if (p.eventDate) card.append(Object.assign(document.createElement('p'), { textContent: `${eventDayLabel(p.eventDate)}${p.eventTime ? `, ${easternTime.formatEasternClockRange(p.eventTime)}` : ''}` }));
    if (p.requestDetails) card.append(Object.assign(document.createElement('p'), { textContent: p.requestDetails }));
    if (p.proposerNote) card.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: `His note: ${p.proposerNote}` }));
    if (p.wmNote) card.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: `From the Master: ${p.wmNote}` }));
    if (p.document) {
      card.append(Object.assign(document.createElement('p'), {
        className: 'muted',
        textContent: `Dispensation: ${statusWords(p.document.status)}${p.document.submittedTo ? `, sent to ${p.document.submittedTo}` : ''}${p.document.approvalStatus ? `, ${p.document.approvalStatus}` : ''}`,
      }));
    }
    const problem = Object.assign(document.createElement('p'), { className: 'err' });

    if (isOwner && (p.status === 'pending' || p.status === 'changes_requested' || p.status === 'approving')) {
      /* William was told he could change anything before approving, so the fields are editable
       * here rather than only over the API. What he types is what goes on the instrument. */
      const edit = (label, key, value, type = 'text') => {
        const wrap = document.createElement('div');
        wrap.append(Object.assign(document.createElement('label'), { textContent: label }));
        const input = Object.assign(document.createElement(key === 'requestDetails' ? 'textarea' : 'input'),
          { value: value || '' });
        if (key !== 'requestDetails') input.type = type;
        input.dataset.key = key;
        wrap.append(input);
        return wrap;
      };
      const editor = document.createElement('div');
      editor.className = 'proposal-edit';
      editor.append(
        edit('What it is', 'title', p.title),
        edit('What is being asked', 'requestDetails', p.requestDetails),
        edit('Date of the event', 'eventDate', p.eventDate, 'date'),
        edit('Time (Eastern)', 'eventTime', easternTime.formatEasternClockRange(p.eventTime)),
        edit('Where', 'locationName', p.locationName),
        edit('Street', 'streetAddress', p.streetAddress),
        edit('City and state', 'cityState', p.cityState),
      );
      const editedFields = () => Object.fromEntries(
        [...editor.querySelectorAll('[data-key]')].map((el) => [el.dataset.key, el.dataset.key === 'eventTime' ? easternTime.formatEasternClockRange(el.value) : el.value.trim()]),
      );
      const look = Object.assign(document.createElement('button'),
        { type: 'button', className: 'secondary', textContent: 'See it as it stands' });
      look.addEventListener('click', async () => {
        try {
          const blob = await apiFetch(`/api/proposals/${p.id}/preview`, {
            method: 'POST', body: JSON.stringify(editedFields()),
          });
          showPdfBlob(blob, 'Dispensation as it stands');
        } catch (error) { problem.textContent = error.message || 'Could not build the preview.'; }
      });
      card.append(editor, look);
      const note = Object.assign(document.createElement('input'), { type: 'text', placeholder: 'A note back to him, optional' });
      const row = document.createElement('div');
      row.className = 'two';
      const decide = async (decision) => {
        if (decision === 'approve' && !window.confirm('Approve this proposal and apply your saved Worshipful Master signature to the new dispensation? The existing workflow will notify the officers.')) return;
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          const payload = await apiFetch(`/api/proposals/${p.id}/decision`, {
            method: 'POST',
            body: JSON.stringify({ decision, wmNote: note.value.trim(), ...editedFields() }),
          });
          state.proposalReviewDirty = false;
          await renderProposals();
          setNotificationMessage($('proposalReviewMessage'), 'Proposal status updated and saved.', payload);
        } catch (error) {
          row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
          problem.textContent = error.message || 'That did not go through. Try again.';
        }
      };
      const mk = (label, cls, decision) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
        b.addEventListener('click', () => decide(decision));
        return b;
      };
      row.append(mk('Sign and approve', 'primary', 'approve'), mk('Send back', 'secondary', 'changes'), mk('Decline', 'secondary', 'decline'));
      card.append(note, row, problem);
    }

    /* Sent back means he has to be able to change it and send it up again. */
    if (!isOwner && p.status === 'changes_requested' && p.proposerUserId === state.user?.id) {
      const again = Object.assign(document.createElement('button'),
        { type: 'button', className: 'primary', textContent: 'Change it and send it back up' });
      again.addEventListener('click', () => {
        $('propTitle').value = p.title || '';
        $('propDetails').value = p.requestDetails || '';
        $('propEventDate').value = p.eventDate || '';
        $('propEventTime').value = easternTime.formatEasternClockRange(p.eventTime);
        $('propLocation').value = p.locationName || '';
        $('propStreet').value = p.streetAddress || '';
        $('propCityState').value = p.cityState || '';
        $('propNote').value = p.proposerNote || '';
        state.resubmitId = p.id;
        $('proposalMessage').textContent = 'Change what you need to above, then send it back up.';
        $('propDetails').scrollIntoView({ block: 'center' });
      });
      card.append(again, problem);
    }
    return card;
  }));
};

const statusWords = (status) => ({
  pending: 'Waiting on the Master',
  changes_requested: 'Sent back for changes',
  approved: 'Approved',
  declined: 'Not approved',
  partially_signed: 'Waiting on a Secretary',
  completed: 'Signed',
}[status] || status);

$('proposalPreview')?.addEventListener('click', async () => {
  try {
    const blob = await apiFetch('/api/proposals/new/preview', {
      method: 'POST', body: JSON.stringify(proposalFields()),
    });
    showPdfBlob(blob, 'What the dispensation would look like');
  } catch (error) {
    $('proposalMessage').textContent = 'Could not build the preview.';
  }
});

$('proposalForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = state.resubmitId ? 'Sending changes…' : 'Sending proposal…';
  try {
    let payload;
    if (state.resubmitId) {
      payload = await apiFetch(`/api/proposals/${state.resubmitId}`, { method: 'PUT', body: JSON.stringify(proposalFields()) });
      state.resubmitId = null;
    } else {
      payload = await apiFetch('/api/proposals', { method: 'POST', body: JSON.stringify(proposalFields()) });
    }
    setNotificationMessage($('proposalMessage'), 'Proposal saved and sent to the Worshipful Master for review.', payload);
    event.target.reset();
    state.proposalDirty = false;
    clearSessionDraft('proposal');
    await renderProposals();
  } catch (error) {
    setMessage($('proposalMessage'), error.message || 'The proposal could not be saved.', true);
  }
  button.disabled = false;
  button.textContent = originalLabel;
});

$('approvalsNav').addEventListener('click', () => showWorkspaceSection('approvals'));
$('approvalsRefresh').addEventListener('click', () => renderApprovals());
$('buildingNav').addEventListener('click', () => showWorkspaceSection('building'));
$('buildingMenuCard').addEventListener('click', () => showWorkspaceSection('building'));
$('calendarNav').addEventListener('click', () => showWorkspaceSection('calendar'));
$('calendarMenuCard').addEventListener('click', () => showWorkspaceSection('calendar'));
$('accessNav').addEventListener('click', () => {
  if (state.user?.role !== 'owner') return;
  showWorkspaceSection('queue');
  $('officerPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('officerPanel').focus({ preventScroll: true });
});
$('assistantNav').addEventListener('click', () => showWorkspaceSection('assistant'));
$('assistantMenuCard').addEventListener('click', () => showWorkspaceSection('assistant'));
$('attestationsNav').addEventListener('click', () => showWorkspaceSection('attestations'));
$('attestationsMenuCard').addEventListener('click', () => showWorkspaceSection('attestations'));
$('activityNav').addEventListener('click',()=>showWorkspaceSection('activity'));
$('activityMenuCard').addEventListener('click',()=>showWorkspaceSection('activity'));
$('memberAccessNav').addEventListener('click',()=>showWorkspaceSection('memberAccess'));
$('memberAccessMenuCard').addEventListener('click',()=>showWorkspaceSection('memberAccess'));
$('memberAccessRefresh').addEventListener('click',()=>renderMemberAccess());
$('treasuryNav').addEventListener('click', () => showWorkspaceSection('treasury'));
$('treasuryMenuCard').addEventListener('click', () => showWorkspaceSection('treasury'));
$('checkOrdersNav').addEventListener('click', () => showWorkspaceSection('checkOrders'));
$('checkOrdersMenuCard').addEventListener('click', () => showWorkspaceSection('checkOrders'));
$('reportsNav').addEventListener('click', () => showWorkspaceSection('reports'));
$('reportsMenuCard').addEventListener('click', () => showWorkspaceSection('reports'));
$('correspondenceNav').addEventListener('click', () => showWorkspaceSection('correspondence'));
$('correspondenceMenuCard').addEventListener('click', () => showWorkspaceSection('correspondence'));
$('receivedReportsNav').addEventListener('click', () => showWorkspaceSection('receivedReports'));
$('receivedReportsMenuCard').addEventListener('click', () => showWorkspaceSection('receivedReports'));
$('receivedReportsRefresh').addEventListener('click', () => void renderReceivedReports());
$('receivedReportPreviewClose').addEventListener('click', closeReceivedReport);
$('agendaNav').addEventListener('click', () => showWorkspaceSection('agenda'));
$('agendaMenuCard').addEventListener('click', () => showWorkspaceSection('agenda'));
$('candidateMenuCard').addEventListener('click', () => { void openCandidateTracker(); });
$('candidateTrackerSidebar').addEventListener('click', () => { if (showWorkspaceSection('home')) void openCandidateTracker(); });
$('homeOpenCalendar').addEventListener('click', () => showWorkspaceSection('calendar'));
$('homePrimaryAction').addEventListener('click', () => {
  const firstAlert = $('homeAlertList').querySelector('button');
  if (firstAlert) {
    firstAlert.click();
    return;
  }
  const toolSearch = $('homeToolSearch');
  toolSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
  toolSearch.focus({ preventScroll: true });
});
document.querySelectorAll('#phoneSections [data-phone-group]').forEach(button => {
  button.addEventListener('click', () => openDashboardGroup(button.dataset.phoneGroup));
});
document.querySelectorAll('#workspaceSections [data-open-group]').forEach(button => {
  button.addEventListener('click', () => openDashboardGroup(button.dataset.openGroup));
});
$('sidebarToggle').addEventListener('click', () => {
  const open = !$('workspaceSections').classList.contains('open');
  $('workspaceSections').classList.toggle('open', open);
  $('sidebarToggle').setAttribute('aria-expanded', String(open));
});
$('workspaceSections').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  $('workspaceSections').classList.remove('open');
  $('sidebarToggle').setAttribute('aria-expanded', 'false');
  $('sidebarToggle').focus();
});
$('reportSeparateTab').addEventListener('click', () => { void loadReportGenerator({ separate: true }); });
$('minutesNav').addEventListener('click', () => showWorkspaceSection('minutes'));
$('minutesMenuCard').addEventListener('click', () => showWorkspaceSection('minutes'));
$('minutesRefresh').addEventListener('click', () => renderMinutes());
$('settingsNav').addEventListener('click', () => { showWorkspaceSection('settings'); void renderDeviceSessions(); });
$('refreshDeviceSessions').addEventListener('click', () => { void renderDeviceSessions(); });
$('revokeOtherSessions').addEventListener('click', async () => {
  if (!window.confirm('Sign out every other device? This device will stay signed in.')) return;
  const button = $('revokeOtherSessions'); button.disabled = true;
  try {
    await apiFetch('/api/auth/sessions/revoke-others', { method: 'POST' });
    await renderDeviceSessions();
    setMessage($('deviceSessionsMessage'), 'All other devices have been signed out.');
  } catch (error) { setMessage($('deviceSessionsMessage'), error.message, true); }
  finally { button.disabled = false; }
});
$('settingsSignature').addEventListener('click', () => openSignatureSetup(false));
$('settingsSignout').addEventListener('click', () => $('logoutBtn').click());
$('homeNav').addEventListener('click', () => showWorkspaceSection('home'));
$('queueNav').addEventListener('click', () => showWorkspaceSection('queue'));
$('builderNav').addEventListener('click', () => showWorkspaceSection('builder'));
$('dispensationsMenuCard').addEventListener('click', () => showWorkspaceSection('queue'));
$('proposeMenuCard')?.addEventListener('click', () => showWorkspaceSection('proposals'));
$('duesNav').addEventListener('click', () => showWorkspaceSection('dues'));
$('duesMenuCard').addEventListener('click', () => showWorkspaceSection('dues'));
const closeDuesDetail = () => {
  $('duesDetailPanel').classList.add('hidden');
  $('duesDetailMessage').textContent = '';
  state.duesDetailRosterId = null;
};
$('duesDetailClose').addEventListener('click', closeDuesDetail);
$('duesMethodFilter').addEventListener('change', () => {
  closeDuesDetail();
  renderDuesRows();
});
$('duesMethodReset').addEventListener('click', () => {
  $('duesMethodFilter').value = '';
  renderDuesRows();
  $('duesMethodFilter').focus();
});
$('duesRefresh').addEventListener('click', () => renderDues(true));
$('duesExportPdf').addEventListener('click', () => exportDuesLedger('pdf'));
$('duesExportExcel').addEventListener('click', () => exportDuesLedger('xlsx'));
$('myDuesNav').addEventListener('click', () => showWorkspaceSection('myDues'));
$('myDuesMenuCard').addEventListener('click', () => showWorkspaceSection('myDues'));
$('myDuesRefresh').addEventListener('click', () => renderMyDues());
$('suggestionsNav').addEventListener('click', () => showWorkspaceSection('suggestions'));
$('suggestionsMenuCard').addEventListener('click', () => showWorkspaceSection('suggestions'));
$('suggestionsRefresh').addEventListener('click', () => renderSuggestions());

$('proposalForm').addEventListener('input', () => {
  state.proposalDirty = true;
  writeSessionDraft('proposal', PROPOSAL_DRAFT_FIELDS);
});
$('dispensationForm').addEventListener('input', () => {
  state.dispensationDirty = true;
  writeSessionDraft('dispensation', DISPENSATION_DRAFT_FIELDS);
});
$('minutesTranscriptText').addEventListener('input', () => {
  if (!$('minutesTranscriptFile').files[0]) clearIntakeSuggestions();
  state.minutesSourceDirty = true;
  rememberMinutesSourceDraft();
});
$('minutesSourceType').addEventListener('change', () => {
  if (state.minutesSourceDirty || $('minutesTranscriptText').value.trim()) rememberMinutesSourceDraft();
});
window.addEventListener('beforeunload', event => {
  if (!state.minutesEditorDirty && !hasUnsavedWorkspace(state.activeSection)
      && !hasUnsavedWorkspace('agenda') && !hasUnsavedWorkspace('treasury') && !hasUnsavedWorkspace('checkOrders')) return;
  event.preventDefault();
  event.returnValue = '';
});

$('minutesTranscriptFile').addEventListener('change', () => {
  $('minutesSelectedFile').textContent = $('minutesTranscriptFile').files[0]?.name || 'No file selected';
  clearIntakeSuggestions();
  state.minutesSourceDirty = Boolean($('minutesTranscriptFile').files[0]) || Boolean($('minutesTranscriptText').value.trim())
    || minutesMeetingDetailFieldIds('minutesIntake').some(id => $(id).value.trim());
  cancelMinutesDetailsRead('minutesIntake');
  setMessage($('minutesPrefillMessage'), '');
  if ($('minutesTranscriptFile').files[0]) void prefillMinutesSourceDetails();
});

let minutesPreparationContext = null;
let minutesSourceOperation = null;
let minutesSourceBusy = false;
let minutesClaimTarget = null;
let minutesClaimOperation = null;
let minutesClaimBusy = false;
const minutesDetailsReads = new Map();
const cancelMinutesDetailsRead = prefix => {
  minutesDetailsReads.get(prefix)?.abort();
  minutesDetailsReads.delete(prefix);
};
const clearIntakeSuggestions = () => {
  if (!minutesIntakeSuggestions.size) return;
  for (const controls of minutesIntakeSuggestions.values()) {
    if (untouchedSuggestion(controls)) {
      controls.forEach(([control]) => { control.value = ''; });
    }
  }
  minutesIntakeSuggestions.clear();
  reflectMinutesMeetingDetails('minutesIntake');
  rememberMinutesSourceDraft();
  setMessage($('minutesPrefillMessage'), '');
};
const minutesSourceControls = () => ['minutesTranscriptFile', 'minutesTranscriptText', 'minutesSourceType', 'minutesPrefillDetails',
  ...minutesMeetingDetailFieldIds('minutesIntake'), 'minutesIntakeMeetingDateCalendar', 'minutesIntakeNextMeetingCalendar'].map(id => $(id));
const minutesClaimControls = () => [...$('minutesClaimForm').querySelectorAll('input, select, button'), $('closeMinutesClaim')];
const resetMinutesPreparationContext = () => {
  const userId = state.user?.id, epoch = state.authEpoch;
  if (minutesPreparationContext?.userId === userId && minutesPreparationContext?.epoch === epoch) return;
  if (minutesPreparationContext?.userId) {
    if (state.minutesSourceDirty || $('minutesTranscriptText').value.trim() || $('minutesTranscriptFile').files[0]
        || minutesMeetingDetailFieldIds('minutesIntake').some(id => $(id).value.trim())) {
      rememberMinutesSourceDraft(minutesPreparationContext.userId);
    }
    if (minutesClaimTarget) writeSessionDraft(`minutes-claim:${minutesClaimTarget}`, minutesMeetingDetailFieldIds('minutesClaim'), minutesPreparationContext.userId);
  }
  minutesPreparationContext = { userId, epoch };
  minutesIntakeSuggestions.clear();
  cancelMinutesDetailsRead('minutesIntake');
  cancelMinutesDetailsRead('minutesClaim');
  minutesSourceOperation = null;
  minutesClaimOperation = null;
  minutesSourceBusy = false;
  minutesClaimBusy = false;
  minutesClaimTarget = null;
  minutesSourceControls().forEach(control => { control.disabled = false; });
  minutesClaimControls().forEach(control => { control.disabled = false; });
  $('generateMinutes').disabled = false;
  $('generateMinutes').textContent = 'Create draft minutes';
  $('handoffMinutes').disabled = false;
  $('handoffMinutes').textContent = 'Send to Adrian and McDuffie';
  $('minutesTranscriptText').value = '';
  $('minutesTranscriptFile').value = '';
  $('minutesSelectedFile').textContent = 'No file selected';
  $('minutesSourceType').value = 'auto';
  setMessage($('minutesPrefillMessage'), '');
  setMessage($('minutesClaimPrefillMessage'), '');
  state.minutesSourceDirty = false;
  clearMinutesMeetingDetails('minutesIntake');
  clearMinutesMeetingDetails('minutesClaim');
};
const submitMinutesSource = async ({ handoff = false } = {}) => {
  if (minutesSourceBusy) return;
  const userId = state.user?.id, epoch = state.authEpoch;
  const button = $(handoff ? 'handoffMinutes' : 'generateMinutes');
  const otherButton = $(handoff ? 'generateMinutes' : 'handoffMinutes');
  const data = new FormData();
  const file = $('minutesTranscriptFile').files[0];
  const pasted = $('minutesTranscriptText').value.trim();
  data.append('sourceType', $('minutesSourceType').value);
  if (file) data.append('transcriptFile', file);
  if (pasted) data.append('transcriptText', pasted);
  if (!file && !pasted) {
    setMessage($('minutesMessage'), 'Choose notes or a transcript, or paste the text.', true);
    return;
  }
  if (!handoff) {
    const details = validateMinutesMeetingDetails('minutesIntake', $('minutesMessage'));
    if (!details) return;
    data.append('meetingDetails', JSON.stringify(details));
  }
  const operation = { userId, epoch };
  cancelMinutesDetailsRead('minutesIntake');
  minutesSourceOperation = operation;
  minutesSourceBusy = true;
  const ownsOperation = () => minutesSourceOperation === operation && state.user?.id === userId && state.authEpoch === epoch;
  const sourceControls = minutesSourceControls();
  sourceControls.forEach(control => { control.disabled = true; });
  if (otherButton) otherButton.disabled = true;
  button.disabled = true;
  button.textContent = handoff ? 'Sending to the Secretary’s Office…' : 'Creating draft…';
  setMessage($('minutesMessage'), handoff
    ? 'Saving the source privately for Adrian Reese or William McDuffie to claim.'
    : 'Organizing the meeting source into the Lodge minutes template.');
  let sourceSaved = false;
  try {
    const payload = await apiFetch(handoff ? '/api/minutes/handoff' : '/api/minutes/generate', { method: 'POST', body: data });
    sourceSaved = true;
    if (!ownsOperation()) return;
    $('minutesTranscriptFile').value = '';
    minutesIntakeSuggestions.clear();
    $('minutesSelectedFile').textContent = 'No file selected';
    $('minutesTranscriptText').value = '';
    setMessage($('minutesPrefillMessage'), '');
    clearMinutesMeetingDetails('minutesIntake');
    state.minutesSourceDirty = false;
    clearSessionDraft('minutes-source');
    if (!await renderMinutes()) {
      if (!ownsOperation()) return;
      setMessage($('minutesMessage'), 'The source was saved, but the minutes list could not refresh. Refresh the list before trying again.', true);
      return;
    }
    if (!ownsOperation()) return;
    if (handoff) {
      const warnings = payload.notificationWarnings?.length ? ` ${payload.notificationWarnings.join(' ')}` : '';
      setMessage($('minutesMessage'), `Transcript sent to Adrian Reese and William McDuffie. It is waiting for one of them to claim it.${warnings}`, Boolean(payload.notificationWarnings?.length));
    } else {
      setMessage($('minutesMessage'), payload.recoveryNotice || 'Draft created. Review every section before sending it to the Worshipful Master.');
      openMinutesEditor(payload.minutes.id, { recoveryNotice: payload.recoveryNotice });
    }
  } catch (error) {
    if (!ownsOperation()) return;
    setMessage($('minutesMessage'), sourceSaved
      ? `${error.message} The source was saved. Refresh the minutes list before trying again.`
      : handoff ? error.message : `${error.message} Your source remains in this form. Check the minutes list before trying again.`, true);
  } finally {
    if (ownsOperation()) {
      minutesSourceOperation = null;
      minutesSourceBusy = false;
      button.disabled = false;
      button.textContent = handoff ? 'Send to Adrian and McDuffie' : 'Create draft minutes';
      if (otherButton) otherButton.disabled = false;
      sourceControls.forEach(control => { control.disabled = false; });
    }
  }
};

const minutesClaimDraftName = () => minutesClaimTarget ? `minutes-claim:${minutesClaimTarget}` : '';
const openMinutesClaim = item => {
  if (minutesClaimBusy) return;
  minutesClaimOperation = null;
  minutesClaimTarget = item.id;
  clearMinutesMeetingDetails('minutesClaim');
  restoreSessionDraft(minutesClaimDraftName(), minutesMeetingDetailFieldIds('minutesClaim'));
  reflectMinutesMeetingDetails('minutesClaim');
  setMessage($('minutesClaimMessage'), '');
  setMessage($('minutesClaimPrefillMessage'), '');
  show($('minutesClaimModal'));
  void prefillClaimedMinutesDetails();
};
const closeMinutesClaim = () => {
  if (minutesClaimBusy) return;
  cancelMinutesDetailsRead('minutesClaim');
  hide($('minutesClaimModal'));
  minutesClaimTarget = null;
};
bindMinutesMeetingDetails('minutesIntake', 'minutes-source');
bindMinutesMeetingDetails('minutesClaim', minutesClaimDraftName);
$('closeMinutesClaim').addEventListener('click', closeMinutesClaim);
$('cancelMinutesClaim').addEventListener('click', closeMinutesClaim);
$('minutesClaimForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!minutesClaimTarget || minutesClaimBusy) return;
  const details = validateMinutesMeetingDetails('minutesClaim', $('minutesClaimMessage'));
  if (!details) return;
  const id = minutesClaimTarget, userId = state.user?.id, epoch = state.authEpoch;
  const operation = { id, userId, epoch };
  cancelMinutesDetailsRead('minutesClaim');
  minutesClaimOperation = operation;
  const ownsOperation = () => minutesClaimOperation === operation && state.user?.id === userId && state.authEpoch === epoch;
  const draftName = minutesClaimDraftName();
  const controls = minutesClaimControls();
  controls.forEach(control => { control.disabled = true; });
  minutesClaimBusy = true;
  setMessage($('minutesClaimMessage'), 'Claiming the source and creating your draft.');
  try {
    const payload = await apiFetch(`/api/minutes/${id}/claim`, { method: 'POST', body: JSON.stringify({ meetingDetails: details }) });
    if (!ownsOperation()) return;
    clearSessionDraft(draftName);
    minutesClaimBusy = false;
    controls.forEach(control => { control.disabled = false; });
    closeMinutesClaim();
    if (!await renderMinutes()) {
      if (!ownsOperation()) return;
      setMessage($('minutesMessage'), 'The draft was created, but the minutes list could not refresh. Refresh the list before trying again.', true);
      return;
    }
    if (!ownsOperation()) return;
    setMessage($('minutesMessage'), payload.recoveryNotice || 'This source is assigned to you. Review the preview and attendance before submitting.');
    openMinutesEditor(payload.minutes.id, { recoveryNotice: payload.recoveryNotice });
  } catch (error) {
    if (!ownsOperation()) return;
    await renderMinutes();
    if (!ownsOperation()) return;
    setMessage($('minutesClaimMessage'), `${error.message} Your meeting details remain in this form. Check the minutes list before trying again.`, true);
  } finally {
    if (ownsOperation()) {
      minutesClaimOperation = null;
      minutesClaimBusy = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }
});

const fillBlankMinutesDetails = (prefix, suggestions, message) => {
  const filled = new Map();
  for (const key of minutesMeetingDetails.MINUTES_MEETING_DETAILS_FIELDS) {
    const value = suggestions?.[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    const field = $(`${prefix}${key[0].toUpperCase()}${key.slice(1)}`);
    if (field.value.trim()) continue;
    const controls = [field];
    if (key === 'meetingType' && value.toLowerCase() !== 'stated communication') {
      field.value = 'other';
      const other = $(`${prefix}MeetingTypeOther`);
      other.value = value;
      controls.push(other);
    } else field.value = key === 'meetingType' ? 'Stated Communication' : value;
    if (field.value) filled.set(key, controls);
  }
  if (!filled.size) {
    setMessage(message, 'No blank fields could be filled from clear labels in the source. Enter or check the details below.');
    return;
  }
  reflectMinutesMeetingDetails(prefix);
  if (prefix === 'minutesIntake') {
    for (const [key, controls] of filled) minutesIntakeSuggestions.set(key, controls.map(control => [control, control.value]));
    state.minutesSourceDirty = true;
    rememberMinutesSourceDraft();
  } else writeSessionDraft(minutesClaimDraftName(), minutesMeetingDetailFieldIds(prefix));
  setMessage(message, `Filled ${filled.size === 1 ? 'one blank detail' : `${filled.size} blank details`}. Check the entries below before creating the draft.`);
};

const readMinutesDetails = async (prefix, path, options, message) => {
  cancelMinutesDetailsRead(prefix);
  const controller = new AbortController(), epoch = state.authEpoch;
  minutesDetailsReads.set(prefix, controller);
  const isCurrent = () => minutesDetailsReads.get(prefix) === controller && state.authEpoch === epoch && can('minutes.prepare');
  setMessage(message, 'Reading the source for meeting details…');
  try {
    const {details} = await apiFetch(path, { ...options, signal:controller.signal });
    if (isCurrent()) fillBlankMinutesDetails(prefix, details, message);
  } catch (error) {
    if (isCurrent()) setMessage(message, `${error.message} You can enter the meeting details below.`, true);
  } finally {
    if (minutesDetailsReads.get(prefix) === controller) minutesDetailsReads.delete(prefix);
  }
};

const prefillMinutesSourceDetails = async () => {
  if (!can('minutes.prepare') || minutesSourceBusy) return;
  const message = $('minutesPrefillMessage');
  const file = $('minutesTranscriptFile').files[0];
  if (!file) {
    fillBlankMinutesDetails('minutesIntake', minutesMeetingDetails.suggestMinutesDetailsFromNotes($('minutesTranscriptText').value), message);
    return;
  }
  const body = new FormData();
  body.append('transcriptFile', file);
  await readMinutesDetails('minutesIntake', '/api/minutes/source-details', {method:'POST', body}, message);
};
const prefillClaimedMinutesDetails = async () => {
  if (!minutesClaimTarget || minutesClaimBusy || !can('minutes.prepare')) return;
  await readMinutesDetails('minutesClaim', `/api/minutes/${encodeURIComponent(minutesClaimTarget)}/source-details`, {cache:'no-store'}, $('minutesClaimPrefillMessage'));
};
$('minutesPrefillDetails').addEventListener('click', prefillMinutesSourceDetails);
$('minutesClaimPrefillDetails').addEventListener('click', prefillClaimedMinutesDetails);

$('handoffMinutes').addEventListener('click', () => submitMinutesSource({ handoff: true }));
$('generateMinutes').addEventListener('click', () => submitMinutesSource());

const closeMinutesEditor = ({ confirmUnsaved = true } = {}) => {
  if (confirmUnsaved && (minutesSaveOperation || minutesActionInFlight)) {
    setMessage($('minutesEditorMessage'), 'Wait for the current minutes update to finish.');
    return false;
  }
  if (confirmUnsaved && state.minutesEditorDirty
      && !window.confirm('Exit and discard only your latest unsaved corrections? The uploaded transcript and last saved draft will remain available.')) return false;
  clearMinutesSavedSource();
  hide($('minutesEditorModal'));
  clearTimeout(minutesPreviewTimer); ++minutesPreviewRevision; state.editingMinutesId = null;
  state.minutesEditorDirty = false;
  if (state.minutesPreviewUrl) URL.revokeObjectURL(state.minutesPreviewUrl);
  state.minutesPreviewUrl = '';
  minutesPdfViewer?.clear();
  $('minutesPreviewDownload').removeAttribute('href');
  hide($('minutesPreviewDownload'));
  if (state.minutesRecordsRefreshPending) renderMinutes();
  return true;
};
$('closeMinutesEditor').addEventListener('click', () => closeMinutesEditor());
$('exitMinutesEditor').addEventListener('click', () => closeMinutesEditor());
$('saveExitMinutes').addEventListener('click', async () => {
  const button = $('saveExitMinutes');
  button.disabled = true;
  try {
    const item = currentMinutes();
    if (minutesSaveOperation || minutesActionInFlight) return;
    if (state.minutesEditorDirty && !await saveMinutesCorrections()) return;
    closeMinutesEditor({ confirmUnsaved: false });
    if (!await renderMinutes()) {
      setMessage($('minutesMessage'), 'Your changes are saved. The minutes list could not refresh. Reload the list to reopen the record.', true);
      return;
    }
    const needsPreparer = item?.status === 'draft' && item.createdByUserId === state.user?.id;
    setMessage($('minutesMessage'), needsPreparer
      ? 'Draft saved. To send it for review, reopen it under Active drafts and reviews, finish the required checks, and select Attest and send to Worshipful Master.'
      : 'Your changes are saved. You can return to the minutes from Active drafts and reviews.');
  } catch (error) {
    setMessage($('minutesEditorMessage'), error.message, true);
  } finally {
    button.disabled = false;
  }
});
$('minutesPrepDetails').addEventListener('click', () => focusMinutesPrepField($('minutesMeetingDate')));
$('minutesPrepAttendance').addEventListener('click', () => focusMinutesPrepField(minutesAttendanceTarget()));
$('minutesPrepGoToAttest').addEventListener('click', () => focusMinutesPrepField($('submitMinutesReview')));
$('minutesEditView').addEventListener('click', () => setMinutesView(false));
$('minutesPreviewView').addEventListener('click', () => setMinutesView(true));
$('minutesPreviewFrame').addEventListener('previewerror', event => { $('minutesPreviewState').textContent = `Preview could not render: ${event.detail}. You can download the PDF above.`; });
$('refreshMinutesPreview').addEventListener('click', refreshMinutesPreview);
$('toggleMinutesAttendanceEdit').addEventListener('click', () => {
  const item = currentMinutes();
  if (!minutesAttendanceIsReview(item) || !minutesCanEditAttendance(item)) return;
  state.minutesAttendanceEditing = !state.minutesAttendanceEditing;
  updateMinutesAttendancePresentation(item, collectMinutesDraft());
});
$('addMinutesOfficer').addEventListener('click', () => {
  $('minutesOfficerAttendance').append(officerAttendanceEditor({ status: 'not_recorded' }));
  $('minutesOfficerRollConfirmed').checked = false;
  state.minutesOfficerAttendanceEdited = true;
  markMinutesEditorEdited();
  refreshMinutesPrepChecklist();
});
$('minutesPresent').addEventListener('input', () => { $('minutesOtherPresentConfirmed').checked = false; });
$('minutesExcused').addEventListener('input', () => { $('minutesOtherExcusedConfirmed').checked = false; });
$('addMinutesIncome').addEventListener('click', () => { $('minutesIncome').append(financeEditor()); markMinutesEditorEdited(); });
$('addMinutesExpense').addEventListener('click', () => { $('minutesExpenses').append(financeEditor()); markMinutesEditorEdited(); });
$('addMinutesSection').addEventListener('click', () => {
  const item = currentMinutes();
  if (!item || !(item.status === 'draft' || (item.status === 'awaiting_master_attestation' && state.user?.role === 'owner'))) return;
  const container = $('minutesSections');
  const card = sectionEditor({ heading: 'Meeting Business', body: '' }, container.querySelectorAll('.minutes-section-card').length);
  container.append(card);
  markMinutesEditorEdited();
  card.querySelector('input').focus();
  scheduleMinutesPreview();
});
$('minutesMeetingType').addEventListener('change', () => {
  const other = $('minutesMeetingType').value === 'other';
  $('minutesMeetingTypeOther').classList.toggle('hidden', !other);
  if (other) $('minutesMeetingTypeOther').focus();
});
for (const id of ['minutesMeetingDate', 'minutesNextMeeting']) {
  $(id).addEventListener('change', () => {
    $(id).value = minutesDates.formatMinutesDate($(id).value);
    $(`${id}Calendar`).value = minutesDates.minutesDateParts($(id).value)?.iso || '';
  });
  $(`${id}Calendar`).addEventListener('change', () => {
    if (!$(`${id}Calendar`).value) {
      const parts = minutesDates.minutesDateParts($(id).value);
      $(id).value = id === 'minutesMeetingDate' ? '' : parts ? `${parts.prefix}${parts.suffix}`.trim() : $(id).value;
      return;
    }
    const dateValue = $(`${id}Calendar`).value;
    $(id).value = minutesDates.formatMinutesDate(id === 'minutesMeetingDate' ? dateValue : minutesDates.replaceMinutesDate($(id).value, dateValue));
  });
}
for (const id of ['minutesOpeningTime', 'minutesClosingTime']) {
  $(id).addEventListener('change', () => { $(id).value = minutesMeetingDetails.formatMinutesClock($(id).value); });
}
$('minutesEditorForm').addEventListener('input', () => { markMinutesEditorEdited(); scheduleMinutesPreview(); });
$('minutesEditorForm').addEventListener('change', () => { markMinutesEditorEdited(); scheduleMinutesPreview(); });
$('reorganizeMinutes').addEventListener('click', async () => {
  const draft = collectMinutesDraft();
  const meetingDetails = Object.fromEntries(['meetingDate','meetingType','degree','openingTime','closingTime','presiding','quorum','nextMeeting'].map(key => [key, draft[key] ?? '']));
  const detailIssues = minutesMeetingDetails.minutesMeetingDetailsIssues(meetingDetails);
  if (detailIssues.length) {
    setMessage($('minutesEditorMessage'), `Complete the meeting details before reorganizing. ${detailIssues.join(' ')}`, true);
    $('minutesMeetingDate').focus();
    return;
  }
  if (!confirm('Reorganize the original source into a fresh preview? Current corrections will be replaced in this editor. The saved record changes only when you save.')) return;
  const id = state.editingMinutesId;
  const before = JSON.stringify(collectMinutesDraft());
  const button = $('reorganizeMinutes'); button.disabled = true;
  try {
    const payload = await apiFetch(`/api/minutes/${id}/reorganize`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: state.editingMinutesUpdatedAt, meetingDetails: minutesMeetingDetails.normalizeMinutesMeetingDetails(meetingDetails) }) });
    if (state.editingMinutesId !== id) return;
    if (JSON.stringify(collectMinutesDraft()) !== before) throw new Error('You edited the minutes while the source was being organized. Your latest edits have been kept.');
    currentMinutes().draft = payload.draft;
    openMinutesEditor(state.editingMinutesId);
    markMinutesEditorEdited();
    setMessage($('minutesEditorMessage'), 'Source reorganized. Review the preview, then save your corrections.');
  } catch (error) { setMessage($('minutesEditorMessage'), error.message, true); }
  finally { button.disabled = false; }
});
$('minutesEditorForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    if (await saveMinutesCorrections()) setMessage($('minutesEditorMessage'), 'Corrections saved.');
  } catch (error) {
    setMessage($('minutesEditorMessage'), error.message, true);
  }
});
$('submitMinutesReview').addEventListener('click', async () => {
  try {
    const checks = minutesPreparationIssues(collectMinutesDraft());
    if (checks.details.length) {
      setMessage($('minutesEditorMessage'), `Complete the meeting details before submitting. ${checks.details.join(' ')}`, true);
      focusMinutesPrepField($('minutesMeetingDate'));
      return;
    }
    if (checks.attendance.length) {
      setMessage($('minutesEditorMessage'), `Complete the required attendance review before submitting. ${checks.attendance.join(' ')}`, true);
      focusMinutesPrepField(minutesAttendanceTarget());
      return;
    }
    if (!await saveMinutesCorrections()) return;
    await minutesAction('preparer-attest', null,
      'Your corrections and attestation are recorded. The draft is ready for the Worshipful Master.');
  } catch (error) {
    setMessage($('minutesEditorMessage'), error.message, true);
  }
});
$('authorizeMinutes').addEventListener('click', async () => {
  try {
    if (!await saveMinutesCorrections()) return;
    await minutesAction('master-attest', null, 'You reviewed and signed the minutes. They are now filed under Historical meeting minutes and highlighted for every officer. McDuffie or Reese can still record distribution to the Craft.');
  } catch (error) { setMessage($('minutesEditorMessage'), error.message, true); }
});
$('markMinutesDistributed').addEventListener('click', () => minutesAction(
  'mark-distributed', null, 'The record now shows which Secretary distributed the draft.',
));
$('reopenMinutes').addEventListener('click', () => minutesAction(
  'reopen', null, 'The minutes are open for corrections. Prior distribution authorization has been cleared.',
));
$('recordMinutesApproval').addEventListener('click', () => {
  const approvalDate = $('minutesApprovalDate').value;
  if (!approvalDate) {
    setMessage($('minutesEditorMessage'), 'Enter the date on which the Lodge approved the minutes.', true);
    return;
  }
  minutesAction('lodge-approval', {
    approvalDate,
    approvalNote: $('minutesApprovalNote').value.trim(),
  }, 'The Lodge approval is recorded. The Word download is now the official record.');
});
$('downloadMinutes').addEventListener('click', async () => {
  try {
    const item = currentMinutes();
    const blob = await apiFetch(`/api/minutes/${state.editingMinutesId}/docx`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${item?.status === 'approved_by_lodge' ? 'APPROVED' : 'DRAFT'} ${minutesDocumentTitle(item)}.docx`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    setMessage($('minutesEditorMessage'), error.message, true);
  }
});

const scheduleQueueRefresh = () => {
  window.clearTimeout(state.refreshTimer);
  state.refreshTimer = window.setTimeout(async () => {
    await renderDocuments();
    if (state.user?.role === 'owner') await renderOfficers();
  }, 180);
};

const setLiveState = (connected) => {
  $('liveStatus').classList.toggle('connected', connected);
  $('liveStatus').lastChild.textContent = connected ? ' Live queue connected' : ' Reconnecting live queue';
};

const waitForLiveReconnect = (milliseconds, signal) => new Promise(resolve => {
  if (signal.aborted) { resolve(); return; }
  const resume = () => {
    window.clearTimeout(timer);
    window.removeEventListener('online', resume);
    signal.removeEventListener('abort', resume);
    resolve();
  };
  const timer = window.setTimeout(resume, milliseconds);
  window.addEventListener('online', resume, {once: true});
  signal.addEventListener('abort', resume, {once: true});
});

const startRealtime = async () => {
  state.realtimeAbort?.abort();
  const controller = new AbortController();
  state.realtimeAbort = controller;
  const userId = state.user?.id, epoch = state.authEpoch;
  const isCurrent = () => Boolean(state.user) && state.user.id === userId && state.authEpoch === epoch && !controller.signal.aborted;
  let reconnectDelay = 2500;
  while (isCurrent()) {
    if (navigator.onLine === false) {
      setLiveState(false);
      await waitForLiveReconnect(30000, controller.signal);
      continue;
    }
    let connectedAt = null;
    try {
      const response = await fetch('/api/events', {
        credentials: 'same-origin',
        headers: { 'X-Stone-Square-Client': 'web' },
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      if (response.status === 401 || response.status === 403) {
        setLiveState(false);
        void refreshSessionPermissions();
        return;
      }
      if (!response.ok || !response.body) throw new Error('Live connection unavailable.');
      connectedAt = Date.now();
      setLiveState(true);
      await refreshMinutesReviewAlerts();
      await refreshBuildingAlerts();
      await refreshCorrespondenceAlerts();
      await refreshTreasuryAlerts();
      if (state.activeSection === 'checkOrders') checkOrdersWorkspace?.requestLiveRefresh();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (isCurrent()) {
        const { value, done } = await reader.read();
        if (done || !isCurrent()) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        events.forEach((event) => {
          if (event.includes('event: minutes_review_changed') || event.includes('event: minutes_completion_changed')) refreshMinutesReviewAlerts();
          if (state.activeSection === 'home' && /event: (?:minutes_(?:records|review)_changed|treasury_changed|correspondence_changed)\b/.test(event)) void refreshHomeDrafts();
          if (event.includes('event: correspondence_changed')) {
            refreshCorrespondenceAlerts();
            if (state.activeSection === 'correspondence' && !correspondenceWorkspace?.dirty) correspondenceWorkspace?.load();
          }
          if (event.includes('event: minutes_records_changed') && state.activeSection === 'minutes') {
            if (state.minutesEditorDirty) state.minutesRecordsRefreshPending = true;
            else renderMinutes();
          }
          if (event.includes('event: treasury_changed')) {
            refreshTreasuryAlerts();
            if (state.activeSection === 'treasury' && treasuryWorkspace) treasuryWorkspace.requestLiveRefresh();
          }
          if (state.activeSection === 'checkOrders' && event.includes('event: check_orders_changed')) {
            checkOrdersWorkspace?.requestLiveRefresh();
          }
          if (event.includes('event: queue_changed') || event.includes('event: profile_changed')) {
            scheduleQueueRefresh();
          }
          /* The server was already broadcasting this and nobody was listening, so a Warden
           * watching his proposal saw a stale card until he reloaded. */
          if (event.includes('event: proposals_changed')) {
            const section = state.user?.role === 'owner' ? 'proposalReviewSection' : 'proposalsSection';
            if (!$(section)?.classList.contains('hidden')) renderProposals();
          }
        });
      }
    } catch { /* The normal refresh timers continue while the live connection is interrupted. */ }
    if (!isCurrent()) return;
    // A clean end of the stream disconnects the queue just like a thrown error.
    setLiveState(false);
    if (connectedAt !== null && Date.now() - connectedAt >= 10000) reconnectDelay = 2500;
    await waitForLiveReconnect(reconnectDelay, controller.signal);
    reconnectDelay = Math.min(30000, reconnectDelay * 2);
  }
};

const renderDocuments = async () => {
  if (!can('documents.status')) return [];
  try {
    const { documents } = await apiFetch('/api/documents');
    $('metricAll').textContent = documents.length;
    $('metricPending').textContent = documents.filter((item) => item.status === 'pending').length;
    $('metricComplete').textContent = documents.filter((item) => item.status === 'completed').length;
    const awaiting = ['owner', 'viewer', 'warden'].includes(state.user?.role)
      ? documents.filter((item) => !['completed', 'rescinded'].includes(item.status)).length
      : documents.filter((item) => item.needsSignature && !['completed', 'rescinded'].includes(item.status)).length;
    $('dispensationsMenuCard').classList.toggle('awaiting', awaiting > 0);
    $('dispensationsMenuStatus').textContent = awaiting > 0
      ? `${awaiting} document${awaiting === 1 ? '' : 's'} awaiting action`
      : 'Open the dispensation queue';
    const list = $('docList');
    const editingDeliveries = new Map(state.user?.role === 'owner'
      ? [...list.children].filter(row => row.dataset.ownerId === String(state.user.id)
        && row.querySelector('.dispensation-delivery[data-preserve-refresh="true"]'))
        .map(row => [row.dataset.documentId, row]) : []);
    list.innerHTML = '';
    if (!documents.length) {
      list.innerHTML = '<div class="empty-state"><span>◇</span><h3>The queue is clear</h3><p>New dispensation requests will appear here automatically.</p></div>';
      return documents;
    }
    let queueNumber = 0;
    documents.forEach((doc) => {
      if (!['completed', 'rescinded'].includes(doc.status)) queueNumber += 1;
      if (editingDeliveries.has(doc.id) && doc.status !== 'rescinded') {
        // A live signature elsewhere must not discard a selected report or an
        // unfinished delivery verification note. Refresh after that edit ends.
        list.appendChild(editingDeliveries.get(doc.id));
        return;
      }
      const article = window.document.createElement('article');
      article.className = 'doc-row';
      article.dataset.documentId = doc.id;
      article.dataset.ownerId = String(state.user.id);
      const signerHtml = doc.signers.map((signer) =>
        `<span class="signer ${signer.signed_at ? 'signed' : ''}">${signer.signed_at ? '✓' : '○'} ${escapeMarkup(signer.signer_name)}</span>`).join('');
      const status = doc.status === 'rescinded'
        ? 'Rescinded'
        : doc.status === 'completed' ? 'Completed'
        : doc.needsSignature ? 'Your signature is needed' : 'Awaiting signatures';
      const statusClass = ['pending', 'partially_signed', 'completed', 'rescinded'].includes(doc.status) ? doc.status : 'pending';
      article.innerHTML = `
        <div class="queue-number">${doc.status === 'rescinded' ? 'R' : doc.status === 'completed' ? '✓' : queueNumber}</div>
        <div class="doc-icon">PDF</div>
        <div class="doc-main"><h3></h3><p>${formatDate(doc.created_at)} · ${signerHtml}</p></div>
        <span class="status ${statusClass}">${status}</span>
        <div class="doc-actions"></div>`;
      article.querySelector('h3').textContent = doc.title || doc.original_name;
      const actions = article.querySelector('.doc-actions');
      const openButton = window.document.createElement('button');
      openButton.className = 'text-button';
      openButton.textContent = 'View PDF';
      openButton.addEventListener('click', () => openPdf(doc.id, doc.original_name));
      if (state.user?.role === 'owner' || (can('documents.sign') && ['secretary','assistant_secretary','signer'].includes(state.user?.role))) actions.appendChild(openButton);
      if (can('documents.sign') && doc.needsSignature && !['completed', 'rescinded'].includes(doc.status)) {
        const signButton = window.document.createElement('button');
        signButton.className = 'primary compact';
        signButton.textContent = 'Review and sign';
        signButton.addEventListener('click', () => openSignerModal(doc.id, doc.title));
        actions.appendChild(signButton);
      }
      /* Keep the required report and delivery state visible in the queue. */
      if (state.user?.role === 'owner' && doc.status !== 'rescinded' && doc.template_kind === 'dispensation_v1') {
        const note = window.document.createElement('p');
        note.className = 'queue-submission';
        if (doc.submission_message) {
          note.textContent = doc.submission_message;
          if (['awaiting_report', 'failed', 'uncertain'].includes(doc.submission_state)) note.classList.add('queue-submission-warn');
        } else if (doc.submitted_at) {
          note.textContent = `Email submission recorded ${formatDate(doc.submitted_at)}. Receipt is not confirmed.`;
        } else {
          note.textContent = doc.submitted_error
            ? `NOT sent to the District Deputy. ${doc.submitted_error}`
            : 'Automatic email sending is off. Review and send the documents through your email app.';
          note.classList.add('queue-submission-warn');
        }
        article.querySelector('.doc-main').appendChild(note);
      }
      if (state.user?.role === 'owner' && doc.status !== 'rescinded'
          && doc.template_kind === 'dispensation_v1') {
        const deliveryButton = window.document.createElement('button');
        deliveryButton.className = 'secondary compact';
        deliveryButton.textContent = 'Submission packet';
        deliveryButton.setAttribute('aria-expanded', 'false');
        let deliveryPanel;
        deliveryButton.addEventListener('click', async () => {
          if (deliveryPanel) {
            deliveryPanel.hidden = !deliveryPanel.hidden;
            deliveryButton.setAttribute('aria-expanded', String(!deliveryPanel.hidden));
            return;
          }
          deliveryButton.disabled = true;
          try {
            const { renderDispensationSubmission } = await import(`/dispensation-submission.js?v=${encodeURIComponent(CLIENT_BUILD_VERSION)}`);
            deliveryPanel = window.document.createElement('div');
            deliveryPanel.addEventListener('delivery-updated', scheduleQueueRefresh);
            article.appendChild(deliveryPanel);
            deliveryButton.setAttribute('aria-expanded', 'true');
            await renderDispensationSubmission(deliveryPanel, { document: doc, apiFetch, previewPdf: showPdfBlob });
          } catch (error) { setMessage(docMessage, error.message, true); }
          finally { deliveryButton.disabled = false; }
        });
        actions.appendChild(deliveryButton);
      }
      /* Only worth offering while exactly one of the two Secretaries is on it. */
      const secretaryRoles = ['secretary', 'assistant_secretary'];
      const onIt = secretaryRoles.filter((role) => (doc.signers || []).some((s) => s.signer_role === role));
      if (state.user?.role === 'owner' && onIt.length === 1
          && !['completed', 'rescinded'].includes(doc.status)) {
        const bothButton = window.document.createElement('button');
        bothButton.className = 'secondary compact';
        bothButton.textContent = 'Let either Secretary sign';
        bothButton.addEventListener('click', async () => {
          if (!window.confirm(`Send ${doc.title || doc.original_name} to both Secretaries? Whoever signs first completes it.`)) return;
          try {
            const payload = await apiFetch(`/api/documents/${doc.id}/offer-to-both`, { method: 'POST' });
            setNotificationMessage(docMessage, payload.message || 'Either Secretary can now sign it.', payload);
            await renderDocuments();
          } catch (error) {
            setMessage(docMessage, error.message, true);
          }
        });
        actions.appendChild(bothButton);
      }
      if (state.user?.role === 'owner' && !['completed', 'rescinded'].includes(doc.status)) {
        const rescindButton = window.document.createElement('button');
        rescindButton.className = 'secondary compact danger';
        rescindButton.textContent = 'Rescind';
        rescindButton.addEventListener('click', async () => {
          if (!window.confirm(`Rescind ${doc.title || doc.original_name}? It will be removed from the active signing queue.`)) return;
          try {
            const payload = await apiFetch(`/api/documents/${doc.id}/rescind`, { method: 'POST' });
            setMessage(docMessage, payload.message || 'Document rescinded.');
            await renderDocuments();
          } catch (error) {
            setMessage(docMessage, error.message, true);
          }
        });
        actions.appendChild(rescindButton);
      }
      // Status access alone never supplies document or signature actions.
      list.appendChild(article);
    });
    return documents;
  } catch (error) {
    setMessage(docMessage, error.message, true);
    return [];
  }
};

const showPendingSignatureNotice = (user, documents) => {
  const pending = ['owner', 'viewer', 'warden'].includes(user.role)
    ? documents.filter((document) => !['completed', 'rescinded'].includes(document.status))
    : documents.filter((document) => document.needsSignature && !['completed', 'rescinded'].includes(document.status));
  if (!pending.length) return;
  state.pendingReviewDocument = pending[0];
  $('pendingSignatureTitle').textContent = user.role === 'owner'
    ? (pending.length === 1 ? 'Dispensation activity awaiting review' : `${pending.length} dispensations awaiting review`)
    : ['viewer', 'warden'].includes(user.role)
      ? (pending.length === 1 ? 'Dispensation activity ready to view' : `${pending.length} dispensations ready to view`)
    : (pending.length === 1 ? 'Dispensation awaiting review and signature' : `${pending.length} dispensations awaiting review and signature`);
  $('pendingSignatureMessage').textContent = ['owner', 'viewer', 'warden'].includes(user.role)
    ? `${pending.length} active dispensation${pending.length === 1 ? ' is' : 's are'} in the officer signing queue.`
    : (pending.length === 1
      ? `${pending[0].title || pending[0].original_name} is assigned to you and ready for review.`
      : `You have ${pending.length} assigned dispensations ready for review.`);
  show($('pendingSignatureNotice'));
};

$('dismissPendingSignature').addEventListener('click', () => hide($('pendingSignatureNotice')));
$('reviewPendingSignature').addEventListener('click', () => {
  const document = state.pendingReviewDocument;
  hide($('pendingSignatureNotice'));
  if (['owner', 'viewer', 'warden'].includes(state.user?.role)) {
    showWorkspaceSection('queue');
  } else if (document) {
    openSignerModal(document.id, document.title || document.original_name);
  }
});

/* Chrome blocks window.open once the click's user gesture has been spent on an await,
 * which every one of these does while the PDF renders. The tab never appeared and nothing
 * said why. The app already has a viewer modal, so show it there. */
const showPdfBlob = (blob, title) => {
  if (state.pdfObjectUrl) URL.revokeObjectURL(state.pdfObjectUrl);
  const url = URL.createObjectURL(blob);
  state.pdfObjectUrl = url;
  $('pdfViewerTitle').textContent = title;
  $('pdfFrame').src = url;
  show($('pdfModal'));
};

const openPdf = async (id, fileName) => {
  try {
    setMessage(docMessage, 'Loading protected PDF...');
    const blob = await apiFetch(`/api/documents/${id}/file`);
    showPdfBlob(blob, fileName || 'Lodge document');
    setMessage(docMessage, '');
  } catch (error) {
    setMessage(docMessage, error.message, true);
  }
};

$('closePdf').addEventListener('click', () => {
  hide($('pdfModal'));
  $('pdfFrame').removeAttribute('src');
  if (state.pdfObjectUrl) URL.revokeObjectURL(state.pdfObjectUrl);
  state.pdfObjectUrl = '';
});

const renderOfficers = async () => {
  try {
    const { renderAccessControls } = await import('/access-controls.js');
    await renderAccessControls($('accessControls'), apiFetch);
    const { officers, pending = [] } = await apiFetch('/api/officers');
    const list = $('officerList');
    list.innerHTML = '';
    const activeByRole = new Map(officers.filter((officer) => officer.role !== 'viewer').map((officer) => [officer.role, officer]));
    /* Three states, not two. A man who has been invited and has not taken it up yet is pending,
     * and calling that "invitation needed" is how he ends up invited twice. */
    const pendingByRole = new Map(pending.map((invite) => [invite.role, invite]));
    const seat = (role, fallbackName) => {
      const active = activeByRole.get(role);
      if (active) return { ...active, state: 'active' };
      const waiting = pendingByRole.get(role);
      if (waiting) return { ...waiting, state: 'pending' };
      return { role, name: fallbackName, email: '', state: 'none' };
    };
    const entries = [
      seat('secretary', 'William McDuffie'),
      seat('assistant_secretary', 'Adrian Reese'),
      seat('treasurer', 'Treasurer'),
      seat('assistant_treasurer', 'Assistant Treasurer'),
      ...officers.filter((officer) => ['viewer','warden','member','treasury_preparer','officer'].includes(officer.role)).map((o) => ({ ...o, state: 'active' })),
      ...pending.filter((invite) => ['viewer','warden','member','treasury_preparer','officer'].includes(invite.role)).map((i) => ({ ...i, state: 'pending' })),
    ];
    entries.forEach((officer) => {
      const row = window.document.createElement('div');
      const badge = window.document.createElement('span');
      badge.className = 'officer-initials';
      badge.textContent = initials(officer.name);
      const details = window.document.createElement('p');
      const strong = window.document.createElement('strong');
      strong.textContent = officer.name;
      const small = window.document.createElement('small');
      const stateLabel = officer.state === 'active'
        ? 'Active'
        : officer.state === 'pending' ? 'Pending, invited and not signed in yet' : 'Invitation needed';
      small.textContent = `${roleLabel(officer.role)} · ${stateLabel}`;
      details.append(strong, small);
      const status = window.document.createElement('i');
      if (officer.state === 'active') status.className = 'active';
      else if (officer.state === 'pending') status.className = 'pending';
      row.append(badge, details, status);
      if (officer.state === 'active') {
        const revoke = window.document.createElement('button');
        revoke.className = 'text-button danger';
        revoke.type = 'button';
        revoke.textContent = 'Revoke';
        revoke.addEventListener('click', async () => {
          if (!window.confirm(`Revoke access for ${officer.name}? They will be signed out immediately.`)) return;
          try {
            const result = await apiFetch('/api/officers/revoke', {
              method: 'POST',
              body: JSON.stringify({ email: officer.email }),
            });
            setMessage(docMessage, result.message);
            await renderOfficers();
          } catch (error) {
            setMessage(docMessage, error.message, true);
          }
        });
        row.appendChild(revoke);
      }
      list.appendChild(row);
    });
  } catch (error) {
    const note = document.createElement('p');
    note.className = 'helper';
    note.textContent = error.message || 'Officer accounts could not load.';
    $('officerList').replaceChildren(note);
  }
};

$('showLogin').addEventListener('click', () => setActiveTab('login'));
$('reconnectSession').addEventListener('click', () => window.location.reload());
$('dismissSessionNotice').addEventListener('click', () => hide($('sessionNotice')));
$('sessionDetails').addEventListener('click', () => {
  show($('sessionNotice'));
  $('sessionNotice').scrollIntoView({ block: 'nearest' });
});
$('showRegister').addEventListener('click', () => setActiveTab('register'));
$('showReset').addEventListener('click', () => setActiveTab('reset'));
document.querySelector('.auth-tabs').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...document.querySelectorAll('.auth-tab')];
  const current = Math.max(0, tabs.indexOf(document.activeElement));
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault(); tabs[next].click(); tabs[next].focus();
});

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const payload = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: $('loginEmail').value.trim(),
        password: $('loginPassword').value,
        client: 'web',
      }),
    });
    state.legacyToken = '';
    localStorage.removeItem('stone-square-sign-token');
    state.authEpoch += 1;
    await enterWorkspace(payload.user, payload.session, { freshLogin: true });
  } catch (error) {
    setMessage(authMessage, error.message, true);
  }
});

$('registerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const payload = await apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: $('registerName').value.trim(),
        email: $('registerEmail').value.trim(),
        password: $('registerPassword').value,
        invitationToken: state.invitationToken,
        role: $('registerRole').value,
        accessCode: $('registerAccessCode').value.trim(),
        client: 'web',
      }),
    });
    state.legacyToken = '';
    localStorage.removeItem('stone-square-sign-token');
    state.authEpoch += 1;
    history.replaceState({}, '', '/');
    await enterWorkspace(payload.user, payload.session, { freshLogin: true });
  } catch (error) {
    setMessage(authMessage, error.message, true);
  }
});

$('requestReset').addEventListener('click', async () => {
  try {
    const payload = await apiFetch('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({
        email: $('resetEmail').value.trim(),
      }),
    });
    setMessage(authMessage, payload.message);
  } catch (error) {
    setMessage(authMessage, error.message, true);
  }
});

$('resetSubmit').addEventListener('click', async () => {
  try {
    const payload = await apiFetch('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: $('resetEmail').value.trim(),
        code: $('resetCode').value.trim(),
        newPassword: $('resetPassword').value,
      }),
    });
    setActiveTab('login');
    setMessage(authMessage, payload.message);
  } catch (error) {
    setMessage(authMessage, error.message, true);
  }
});

$('logoutBtn').addEventListener('click', async () => {
  legacyReportBridge.clear();
  clearMinutesSavedSource();
  assistantWorkspace?.dispose();
  signatureAuthorization?.dispose();
  checkOrdersWorkspace?.dispose();
  state.realtimeAbort?.abort();
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.authEpoch += 1;
  state.legacyToken = '';
  state.user = null;
  clearMemberAccessInvite();
  clearHomeDrafts();
  state.reportHandoff = null;
  state.reportHandoffExpiresAt = 0;
  localStorage.removeItem('stone-square-sign-token');
  /* Every modal belongs to the session that opened it. Leaving one up over the sign-in
   * screen shows the next person Lodge business he has no account for. */
  document.querySelectorAll('.modal').forEach((modal) => hide(modal));
  hide($('appCard'));
  show($('authCard'));
  setActiveTab('login');
});

$('documentFile').addEventListener('change', () => {
  $('selectedFile').textContent = $('documentFile').files[0]?.name || 'No file selected';
});
$('uploadShortcut').addEventListener('click', () => {
  showWorkspaceSection('queue');
  $('uploadPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

['dispMasterAddress'].forEach((id) => {
  $(id).addEventListener('input', () => { $('confirmSubmissionProfiles').checked = false; });
});
$('reviewPastedDetails').addEventListener('click', async () => {
  const text = $('dispPasteDetails').value.trim();
  if (!text) return setMessage($('builderMessage'), 'Paste the dispensation information first.', true);
  try {
    const result = await apiFetch('/api/dispensations/parse', {
      method: 'POST', body: JSON.stringify({ text }),
    });
    state.parsedDispensation = result;
    const labels = {
      title: 'Title', requestDate: 'Request date', signerRole: 'Send to', requestDetails: 'Request',
      eventDate: 'Event date', eventTime: 'Event time', locationName: 'Location',
      streetAddress: 'Street', cityState: 'City, state, ZIP',
      worshipfulMasterAddress: 'Worshipful Master address', secretaryAddress: 'Officer address',
    };
    const container = $('pasteReviewFields');
    container.innerHTML = '';
    Object.entries(labels).forEach(([key, label]) => {
      if (!result.fields[key] && ['worshipfulMasterAddress', 'secretaryAddress'].includes(key)) return;
      const row = window.document.createElement('div');
      const name = window.document.createElement('strong');
      const value = window.document.createElement('span');
      name.textContent = label;
      let displayValue = result.fields[key] || 'Not found';
      if (key === 'signerRole') {
        displayValue = result.fields[key] === 'assistant_secretary'
          ? SIGNER_CHOICES.assistant_secretary.label : SIGNER_CHOICES.both.label;
      } else if (key === 'eventTime') {
        displayValue = easternTime.formatEasternClock(result.fields[key]) || 'Not found';
      } else if ((key === 'requestDate' || key === 'eventDate') && /^\d{4}-\d{2}-\d{2}$/.test(result.fields[key] || '')) {
        displayValue = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
          .format(new Date(`${result.fields[key]}T12:00:00Z`));
      }
      value.textContent = displayValue;
      row.append(name, value);
      container.appendChild(row);
    });
    $('pasteReviewWarnings').textContent = result.warnings.join(' ');
    show($('pasteReviewModal'));
  } catch (error) {
    setMessage($('builderMessage'), error.message, true);
  }
});
$('findLocationAddress').addEventListener('click', async () => {
  const locationName = $('dispLocationName').value.trim();
  if (!locationName) return setMessage($('builderMessage'), 'Enter the event location name first.', true);
  try {
    setMessage($('builderMessage'), 'Searching for the event address...');
    const { matches } = await apiFetch('/api/locations/search', {
      method: 'POST',
      body: JSON.stringify({ locationName, cityState: $('dispCityState').value.trim() }),
    });
    if (!matches.length) throw new Error('No matching address was found. Add a city or ZIP code and try again.');
    state.locationMatch = matches[0];
    $('locationMatchName').textContent = matches[0].displayName;
    $('locationMatchStreet').textContent = matches[0].streetAddress;
    $('locationMatchCity').textContent = matches[0].cityState;
    setMessage($('builderMessage'), '');
    show($('locationConfirmModal'));
  } catch (error) {
    setMessage($('builderMessage'), error.message, true);
  }
});
$('rejectLocationAddress').addEventListener('click', () => hide($('locationConfirmModal')));
$('useLocationAddress').addEventListener('click', () => {
  if (!state.locationMatch) return;
  $('dispStreet').value = state.locationMatch.streetAddress;
  $('dispCityState').value = state.locationMatch.cityState;
  hide($('locationConfirmModal'));
});
$('rejectPastedDetails').addEventListener('click', () => hide($('pasteReviewModal')));
$('usePastedDetails').addEventListener('click', fillFormFromParsedDispensation);

/* The builder asks one question, "send to", and the server takes a list. Sending to
 * both is the ordinary case: either Secretary may sign and the first one finishes it. */
const SIGNER_CHOICES = {
  both: { roles: ['secretary', 'assistant_secretary'], label: 'Both Secretaries, whoever signs first' },
  secretary: { roles: ['secretary'], label: 'William McDuffie, Secretary' },
  assistant_secretary: { roles: ['assistant_secretary'], label: 'Adrian Reese, Assistant Secretary' },
};
/* The Lodge no longer chooses. Every dispensation goes to both Secretaries. */
const signerChoice = () => SIGNER_CHOICES.both;

const dispensationPayload = () => ({
  title: $('dispTitle').value.trim(),
  requestDate: $('dispRequestDate').value,
  signerRoles: signerChoice().roles,
  requestDetails: $('dispRequestDetails').value.trim(),
  eventDate: $('dispEventDate').value,
  eventTime: easternTime.easternClockForStorage($('dispEventTime').value),
  locationName: $('dispLocationName').value.trim(),
  streetAddress: $('dispStreet').value.trim(),
  cityState: $('dispCityState').value.trim(),
  worshipfulMasterAddress: $('dispMasterAddress').value.trim(),
  personalInfoConfirmed: $('confirmSubmissionProfiles').checked,
});

$('dispensationForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = $('builderMessage');
  if (!dispensationPayload().eventTime) {
    $('dispEventTime').closest('.parsed-covered')?.classList.remove('hidden');
    $('dispEventTime').focus();
    return setMessage(message, 'Enter the event time in Eastern Time with AM or PM.', true);
  }
  try {
    setMessage(message, 'Creating your PDF preview...');
    const blob = await apiFetch('/api/dispensations/preview', { method: 'POST', body: JSON.stringify(dispensationPayload()) });
    if (state.dispensationPreviewUrl) URL.revokeObjectURL(state.dispensationPreviewUrl);
    state.dispensationPreviewUrl = URL.createObjectURL(blob);
    $('dispensationPreviewFrame').src = state.dispensationPreviewUrl;
    const payload = dispensationPayload();
    const rows = [
      ['Title', payload.title], ['Request', payload.requestDetails],
      ['Event', `${payload.eventDate} at ${easternTime.formatEasternClock(payload.eventTime)} ET`],
      ['Location', `${payload.locationName}, ${payload.streetAddress}, ${payload.cityState}`],
      ['Send to', signerChoice().label],
      ['Worshipful Master address', payload.worshipfulMasterAddress],
    ];
    const container = $('finalReviewFields');
    container.innerHTML = '';
    rows.forEach(([label, value]) => {
      const row = window.document.createElement('div');
      const name = window.document.createElement('strong');
      const content = window.document.createElement('span');
      name.textContent = label;
      content.textContent = value;
      row.append(name, content);
      container.appendChild(row);
    });
    setMessage(message, '');
    show($('dispensationFinalReview'));
  } catch (error) {
    setMessage(message, error.message, true);
  }
});

$('backFromFinalReview').addEventListener('click', () => hide($('dispensationFinalReview')));
$('sendDispensation').addEventListener('click', async () => {
  try {
    setMessage($('finalReviewMessage'), 'Sending the dispensation to the officer queue...');
    const payload = await apiFetch('/api/dispensations', { method: 'POST', body: JSON.stringify(dispensationPayload()) });
    hide($('dispensationFinalReview'));
    $('dispensationForm').reset();
    state.dispensationDirty = false;
    clearSessionDraft('dispensation');
    $('dispRequestDate').value = easternTime.easternDateKey();
    applySubmissionProfiles();
    document.querySelectorAll('.parsed-covered').forEach((element) => element.classList.remove('hidden'));
    hide($('remainingQuestionsIntro'));
    showWorkspaceSection('queue');
    setNotificationMessage(docMessage, 'Dispensation created from the official template and added to the queue.', payload);
    await renderDocuments();
  } catch (error) {
    setMessage($('finalReviewMessage'), error.message, true);
  }
});

$('uploadForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = $('documentFile').files[0];
  if (!file) return setMessage(docMessage, 'Choose a PDF first.', true);
  try {
    setMessage(docMessage, 'Reading document and adding it to the live queue...');
    const form = new FormData();
    form.append('document', file);
    form.append('title', $('docTitle').value.trim());
    const payload = await apiFetch('/api/documents', { method: 'POST', body: form });
    $('uploadForm').reset();
    $('selectedFile').textContent = 'No file selected';
    setNotificationMessage(docMessage, 'Document added to the live queue.', payload);
    await renderDocuments();
  } catch (error) {
    setMessage(docMessage, error.message, true);
  }
});

$('openInvite').addEventListener('click', () => {
  show($('inviteModal'));
  hide($('inviteResult'));
});
$('closeInvite').addEventListener('click', () => hide($('inviteModal')));
$('inviteForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const payload = await apiFetch('/api/officers/invite', {
      method: 'POST',
      body: JSON.stringify({
        role: $('inviteRole').value,
        name: $('inviteName').value.trim(),
        email: $('inviteEmail').value.trim(),
      }),
    });
    state.invitationUrl = payload.inviteUrl;
    $('inviteMessage').textContent = payload.emailSent
      ? 'Invitation emailed. The private link expires in seven days.'
      : 'Invitation created. Email delivery is not connected, so copy and send this private link directly.';
    show($('inviteResult'));
    await renderOfficers();
  } catch (error) {
    $('inviteMessage').textContent = error.message;
    show($('inviteResult'));
  }
});
$('copyInvite').addEventListener('click', async () => {
  await navigator.clipboard.writeText(state.invitationUrl);
  $('copyInvite').textContent = 'Private link copied';
});

const profileCanvas = $('profileSigCanvas');
const profileContext = profileCanvas.getContext('2d');
let profileDrawing = false;

const configureProfileCanvas = () => {
  const ratio = window.devicePixelRatio || 1;
  profileCanvas.width = Math.floor(profileCanvas.clientWidth * ratio);
  profileCanvas.height = Math.floor(profileCanvas.clientHeight * ratio);
  profileContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  profileContext.strokeStyle = '#071b2f';
  profileContext.lineWidth = 2.6;
  profileContext.lineCap = 'round';
  profileContext.lineJoin = 'round';
};

const profilePoint = (event) => {
  const rect = profileCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};

profileCanvas.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  profileDrawing = true;
  const point = profilePoint(event);
  profileContext.beginPath();
  profileContext.moveTo(point.x, point.y);
});
profileCanvas.addEventListener('pointermove', (event) => {
  if (!profileDrawing) return;
  event.preventDefault();
  const point = profilePoint(event);
  profileContext.lineTo(point.x, point.y);
  profileContext.stroke();
  state.profileHasInk = true;
});
['pointerup', 'pointerleave', 'pointercancel'].forEach((name) => {
  profileCanvas.addEventListener(name, () => { profileDrawing = false; });
});

const clearProfileCanvas = () => {
  profileContext.clearRect(0, 0, profileCanvas.clientWidth, profileCanvas.clientHeight);
  state.profileHasInk = false;
};

const typedSignatureStyles = [
  { label: 'Classic Script', font: '"Snell Roundhand", "Segoe Script", cursive', size: 64, skew: 0, rotation: 0 },
  { label: 'Bold Script', font: '"Snell Roundhand", "Segoe Script", cursive', size: 61, weight: 700, skew: 0, rotation: 0 },
  { label: 'Formal Chancery', font: '"Apple Chancery", "URW Chancery L", cursive', size: 55, skew: -0.08, rotation: 0 },
  { label: 'Elegant Script', font: '"Savoye LET", "Brush Script MT", cursive', size: 61, skew: 0, rotation: 0 },
  { label: 'House Script', font: 'SignPainter, "Brush Script MT", cursive', size: 60, skew: -0.04, rotation: 0 },
  { label: 'Ornate Pen', font: 'Zapfino, "Snell Roundhand", cursive', size: 43, skew: 0, rotation: 0 },
  { label: 'Personal Note', font: 'Noteworthy, "Segoe Print", cursive', size: 56, skew: 0, rotation: -0.02 },
  { label: 'Natural Hand', font: '"Bradley Hand", "Segoe Print", cursive', size: 58, skew: 0, rotation: -0.035 },
];

const drawTypedSignature = (canvas, name, styleIndex) => {
  const ratio = window.devicePixelRatio || 1;
  const width = 620;
  const height = 145;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#071b2f';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const style = typedSignatureStyles[styleIndex] || typedSignatureStyles[0];
  context.font = `${style.weight || 400} ${style.size}px ${style.font}`;
  const safeName = name || 'Your Name';
  const measured = context.measureText(safeName).width;
  const scale = Math.min(1, 535 / Math.max(measured, 1));
  context.save();
  context.translate(width / 2, height / 2 - 3);
  if (style.skew) context.transform(1, 0, style.skew, 1, 0, 0);
  if (style.rotation) context.rotate(style.rotation);
  context.scale(scale, 1);
  context.fillText(safeName, 0, 0);
  context.restore();
};

const renderTypedChoices = () => {
  const name = $('typedSignatureName').value.trim() || state.user?.name || 'Your Name';
  const container = $('typedSignatureChoices');
  container.innerHTML = '';
  for (let index = 0; index < typedSignatureStyles.length; index += 1) {
    const button = window.document.createElement('button');
    button.type = 'button';
    button.className = `signature-choice ${state.selectedTypedStyle === index ? 'selected' : ''}`;
    button.setAttribute('aria-label', typedSignatureStyles[index].label);
    const canvas = window.document.createElement('canvas');
    drawTypedSignature(canvas, name, index);
    button.appendChild(canvas);
    const label = window.document.createElement('span');
    label.textContent = typedSignatureStyles[index].label;
    button.appendChild(label);
    button.addEventListener('click', () => {
      state.selectedTypedStyle = index;
      renderTypedChoices();
    });
    container.appendChild(button);
  }
};

const signatureInitialsFromName = (name) => name
  .trim()
  .split(/\s+/)
  .filter(Boolean)
  .map((part) => part[0])
  .join('')
  .slice(0, 4)
  .toUpperCase();

const renderInitialsChoices = () => {
  const value = $('signatureInitials').value.trim().toUpperCase()
    || signatureInitialsFromName(state.user?.name || '')
    || 'WDS';
  const container = $('initialsSignatureChoices');
  container.innerHTML = '';
  for (let index = 0; index < typedSignatureStyles.length; index += 1) {
    const button = window.document.createElement('button');
    button.type = 'button';
    button.className = `signature-choice ${state.selectedTypedStyle === index ? 'selected' : ''}`;
    button.setAttribute('aria-label', `${typedSignatureStyles[index].label} initials`);
    const canvas = window.document.createElement('canvas');
    drawTypedSignature(canvas, value, index);
    button.appendChild(canvas);
    const label = window.document.createElement('span');
    label.textContent = typedSignatureStyles[index].label;
    button.appendChild(label);
    button.addEventListener('click', () => {
      state.selectedTypedStyle = index;
      renderInitialsChoices();
    });
    container.appendChild(button);
  }
};

const selectSignatureMode = (mode) => {
  if (signatureProfileLocked()) return;
  state.signatureMode = mode;
  $('chooseDraw').classList.toggle('active', mode === 'drawn');
  $('chooseType').classList.toggle('active', mode === 'typed');
  $('chooseInitials').classList.toggle('active', mode === 'initials');
  $('drawSignaturePanel').classList.toggle('hidden', mode !== 'drawn');
  $('typeSignaturePanel').classList.toggle('hidden', mode !== 'typed');
  $('initialsSignaturePanel').classList.toggle('hidden', mode !== 'initials');
  if (mode === 'typed') renderTypedChoices();
  if (mode === 'initials') renderInitialsChoices();
};

const openSignatureSetup = async (required = false) => {
  if (!can('signature.manage')) return;
  const locked = signatureProfileLocked();
  if (required && locked) { state.signatureRequired = false; return; }
  state.signatureRequired = required && !locked;
  $('closeSignatureSetup').classList.toggle('hidden', state.signatureRequired);
  $('signatureMethodTabs').classList.toggle('hidden', locked);
  $('saveProfileSignature').classList.toggle('hidden', locked);
  $('approvedSignatureProfile').classList.toggle('hidden', !locked);
  setMessage($('profileSignatureMessage'), '');
  if (locked) {
    $('signatureSetupTitle').textContent = 'Your approved signature';
    $('signatureSetupHelp').textContent = approvedSignatureExplanation;
    ['drawSignaturePanel', 'typeSignaturePanel', 'initialsSignaturePanel'].forEach(id => hide($(id)));
    $('approvedSignaturePreview').removeAttribute('src');
    show($('signatureSetupModal'));
    try { await loadSavedSignature($('approvedSignaturePreview')); }
    catch (error) { setMessage($('profileSignatureMessage'), error.message, true); }
    return;
  }
  $('signatureSetupTitle').textContent = required ? 'Create your signature to continue' : 'Change your saved signature';
  $('signatureSetupHelp').textContent = required
    ? 'Choose how your signature should appear when you sign a report or an assigned document.'
    : 'The new signature will be used on documents you sign after it is saved.';
  $('typedSignatureName').value = state.user?.name || '';
  $('signatureInitials').value = signatureInitialsFromName(state.user?.name || '');
  state.selectedTypedStyle = 0;
  show($('signatureSetupModal'));
  selectSignatureMode('typed');
  configureProfileCanvas();
  clearProfileCanvas();
  setMessage($('profileSignatureMessage'), '');
};

$('profileButton').addEventListener('click', () => openSignatureSetup(false));
$('chooseDraw').addEventListener('click', () => selectSignatureMode('drawn'));
$('chooseType').addEventListener('click', () => selectSignatureMode('typed'));
$('chooseInitials').addEventListener('click', () => selectSignatureMode('initials'));
$('typedSignatureName').addEventListener('input', renderTypedChoices);
$('signatureInitials').addEventListener('input', (event) => {
  event.target.value = event.target.value.replace(/[^a-z]/gi, '').slice(0, 4).toUpperCase();
  renderInitialsChoices();
});
$('clearProfileSig').addEventListener('click', clearProfileCanvas);
$('closeSignatureSetup').addEventListener('click', () => {
  if (!state.signatureRequired) hide($('signatureSetupModal'));
});

$('saveProfileSignature').addEventListener('click', async () => {
  if (signatureProfileLocked()) return setMessage($('profileSignatureMessage'), approvedSignatureExplanation, true);
  let signatureData;
  let styleName = 'drawn';
  if (state.signatureMode === 'drawn') {
    if (!state.profileHasInk) {
      return setMessage($('profileSignatureMessage'), 'Draw your signature before saving.', true);
    }
    signatureData = profileCanvas.toDataURL('image/png');
  } else if (state.signatureMode === 'typed') {
    const name = $('typedSignatureName').value.trim();
    if (!name) return setMessage($('profileSignatureMessage'), 'Type your name before choosing a style.', true);
    const canvas = window.document.createElement('canvas');
    drawTypedSignature(canvas, name, state.selectedTypedStyle);
    signatureData = canvas.toDataURL('image/png');
    styleName = `cursive-${state.selectedTypedStyle + 1}`;
  } else {
    const value = $('signatureInitials').value.trim().toUpperCase();
    if (!value) return setMessage($('profileSignatureMessage'), 'Enter your initials before choosing a style.', true);
    const canvas = window.document.createElement('canvas');
    drawTypedSignature(canvas, value, state.selectedTypedStyle);
    signatureData = canvas.toDataURL('image/png');
    styleName = `initials-${state.selectedTypedStyle + 1}`;
  }
  try {
    const payload = await apiFetch('/api/profile/signature', {
      method: 'PUT',
      body: JSON.stringify({
        signatureData,
        signatureType: state.signatureMode,
        styleName,
      }),
    });
    state.user = payload.user;
    state.signatureRequired = false;
    hide($('signatureSetupModal'));
    setMessage(docMessage, 'Your signature profile is saved.');
  } catch (error) {
    setMessage($('profileSignatureMessage'), error.message, true);
  }
});

const loadSavedSignature = async (imageElement) => {
  const blob = await apiFetch('/api/profile/signature');
  if (state.signatureObjectUrl) URL.revokeObjectURL(state.signatureObjectUrl);
  state.signatureObjectUrl = URL.createObjectURL(blob);
  imageElement.src = state.signatureObjectUrl;
};

const openSignerModal = async (documentId, title) => {
  if (!state.user?.hasSignature && signatureProfileLocked()) return setMessage(docMessage, 'Your approved signature could not be loaded. Reload the dashboard before signing.', true);
  if (!state.user?.hasSignature) return openSignatureSetup(true);
  state.signingDocumentId = documentId;
  $('signTitle').textContent = `Sign ${title || 'document'}`;
  $('signatureConsent').checked = false;
  $('signerName').value = '';
  $('signerAddress').value = '';
  hide($('signerInformation'));
  $('submitSig').disabled = true;
  if (state.signingPdfObjectUrl) URL.revokeObjectURL(state.signingPdfObjectUrl);
  state.signingPdfObjectUrl = null;
  $('signingPdfFrame').removeAttribute('src');
  setMessage($('signMessage'), 'Loading the document for review...');
  show($('signModal'));
  try {
    const { document } = await apiFetch(`/api/documents/${documentId}`);
    if (document.template_kind === 'dispensation_v1') {
      show($('signerInformation'));
      const { profiles } = await apiFetch('/api/submission-profiles');
      const profile = profiles.find((entry) => entry.role === state.user.role);
      $('signerName').value = profile?.name || state.user.name;
      $('signerAddress').value = profile?.address || '';
      if (!profile?.name || !profile?.address || profile.address.trim().toLowerCase() === profile.name.trim().toLowerCase()) {
        throw new Error('Ask the Worshipful Master to save your name and mailing address before signing.');
      }
    }
    const pdfResponse = await fetch(`/api/documents/${documentId}/file`, {
      credentials: 'same-origin',
      headers: { 'X-Stone-Square-Client': 'web' },
    });
    if (!pdfResponse.ok) {
      const payload = await pdfResponse.json().catch(() => ({}));
      throw new Error(payload.error || 'The PDF could not be loaded for review.');
    }
    const [pdfBlob] = await Promise.all([
      pdfResponse.blob(),
      loadSavedSignature($('signingSignaturePreview')),
    ]);
    state.signingPdfObjectUrl = URL.createObjectURL(pdfBlob);
    $('signingPdfFrame').src = state.signingPdfObjectUrl;
    $('submitSig').disabled = false;
    setMessage($('signMessage'), 'Document loaded. Review it before consenting and signing.');
  } catch (error) {
    setMessage($('signMessage'), error.message, true);
  }
};

const closeSignerModal = () => {
  hide($('signModal'));
  $('signingPdfFrame').removeAttribute('src');
  if (state.signingPdfObjectUrl) URL.revokeObjectURL(state.signingPdfObjectUrl);
  state.signingPdfObjectUrl = null;
  $('submitSig').disabled = true;
};

$('closeSign').addEventListener('click', closeSignerModal);
$('changeSignatureFromSign').addEventListener('click', () => {
  if (signatureProfileLocked()) return;
  closeSignerModal();
  openSignatureSetup(false);
});
$('submitSig').addEventListener('click', async () => {
  if (!$('signatureConsent').checked) {
    return setMessage($('signMessage'), 'Confirm the electronic signature consent.', true);
  }
  try {
    const payload = await apiFetch(`/api/documents/${state.signingDocumentId}/sign`, {
      method: 'POST', body: JSON.stringify({ consent: true }),
    });
    closeSignerModal();
    setMessage(docMessage, payload.message);
    await renderDocuments();
  } catch (error) {
    setMessage($('signMessage'), error.message, true);
  }
});

$('dispensationForm').addEventListener('invalid', (event) => {
  event.target.closest('.parsed-covered')?.classList.remove('hidden');
  const label = document.querySelector(`label[for="${event.target.id}"]`)?.textContent?.trim() || 'required field';
  setMessage($('builderMessage'), `Complete ${label.toLowerCase()} before reviewing the PDF.`, true);
}, true);

const initialize = async () => {
  try { await Promise.all([easternTimeReady, minutesDatesReady, minutesAttendanceReady, minutesMeetingDetailsReady]); } catch { setMessage(authMessage, 'The dashboard controls could not load. Reload this page to reconnect.', true); return; }
  $('dispRequestDate').value = easternTime.easternDateKey();
  const inviteEmail = new URLSearchParams(window.location.search).get('email');
  if (inviteEmail) $('registerEmail').value = inviteEmail;
  try {
    const setup = await apiFetch('/api/setup');
    state.emailDeliveryReady = setup.emailDeliveryReady === true;
    if (!state.emailDeliveryReady) {
      $('requestReset').disabled = true;
      $('resetDeliveryHint').textContent = 'Email recovery is temporarily unavailable. Ask the Worshipful Master to reset your account access.';
    }
    if (setup.registrationMode === 'access_code' && !state.invitationToken) {
      show($('selfServeFields'));
      $('registerEyebrow').textContent = 'LODGE OFFICERS';
      $('registerHeading').textContent = 'Create your account';
      $('registerHelp').textContent = 'Choose your office and enter the access code the Worshipful Master sent you.';
    }
    if (setup.needsOwnerSetup && !state.invitationToken) {
      $('registerEyebrow').textContent = 'INITIAL SETUP';
      $('registerHeading').textContent = 'Create the owner account';
      $('registerHelp').textContent = 'The first account controls document uploads and officer invitations.';
    }
  } catch (_error) {}
  if (state.invitationToken) setActiveTab('register');
  try {
    const payload = await apiFetch('/api/auth/me');
    if (state.legacyToken) {
      state.legacyToken = '';
      localStorage.removeItem('stone-square-sign-token');
    }
    state.authEpoch += 1;
    await enterWorkspace(payload.user, payload.session);
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      localStorage.removeItem('stone-square-sign-token');
      state.legacyToken = '';
      if (state.invitationToken) setActiveTab('register');
    } else {
      setMessage(authMessage, 'We could not reconnect. Your sign-in may still be saved. Try reconnecting when your connection returns.', true);
      show($('reconnectSession'));
    }
  }
};

initialize();

/* ---------- Dues ----------
 * Management requires the assigned office and dues.manage permission.
 * Rendered needs-attention-first, because the point of the page is knowing who to
 * call, not admiring a total. */
const money = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const duesDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '—';
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
};

// Keep a snapshot while the ledger polls. A newer revision requires a fresh review.
const canAssignDuesYear = () => canManageDues() && can('dues.ledger') && state.activeSection === 'dues';
const duesYearPayment = $('duesYearPayment');
const duesYearTarget = $('duesYearTarget');
const duesYearReason = $('duesYearReason');
const duesYearMessage = $('duesYearMessage');
const masonicYear = start => `${start}-${start + 1}`;
const duesYearDate = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
let duesYearSelection = null;
let duesYearBusy = false;
const closeDuesYear = () => {
  hide($('duesYearModal'));
  $('duesYearForm').reset();
  duesYearPayment.replaceChildren();
  duesYearSelection = null;
};
const updateDuesYearReview = () => {
  const payment = duesYearSelection;
  $('duesYearConfirmed').checked = false;
  $('duesYearSubmit').disabled = !payment || !duesYearTarget.value || payment.assignedYear === duesYearTarget.value;
  if (!payment) return;
  $('duesYearConfirmation').textContent = `I confirm that ${payment.name}’s ${money(payment.amountCents)} payment dated ${duesYearDate(payment.dateISO)} should move from ${payment.assignedYear} to ${duesYearTarget.value}.`;
};
const chooseDuesYearPayment = payment => {
  duesYearSelection = payment ? { ...payment } : null;
  duesYearReason.value = '';
  duesYearReason.setCustomValidity('');
  $('duesYearFields').disabled = !payment;
  $('duesYearFields').classList.toggle('hidden', !payment);
  setMessage(duesYearMessage, '');
  if (payment) {
    const moved = payment.assignedYear !== payment.originalYear;
    $('duesYearName').textContent = payment.name;
    $('duesYearAmount').textContent = money(payment.amountCents);
    $('duesYearSource').textContent = `${duesYearDate(payment.dateISO)} · ${payment.campaign === 'annual' ? 'Annual' : 'Custom'} dues`;
    $('duesYearReference').textContent = `Zeffy ID ${payment.externalId}`;
    $('duesYearCurrent').textContent = `Current year ${payment.assignedYear}${moved ? '\nOriginal year ' + payment.originalYear : ''}`;
    const previous = parseInt(state.duesLedger.duesYear, 10) - 1;
    const preferred = moved ? payment.originalYear : masonicYear(previous);
    duesYearTarget.replaceChildren(new Option('Choose a Masonic year', ''));
    for (let year = 2099; year >= 2000; year--) {
      const value = masonicYear(year);
      const option = new Option(value === payment.originalYear && moved ? value + ' (original)' : value, value);
      option.disabled = value === payment.assignedYear;
      duesYearTarget.add(option);
    }
    duesYearTarget.value = payment.assignedYear === preferred ? '' : preferred;
  }
  updateDuesYearReview();
};
const listDuesYearPayments = (externalId = '') => {
  const payments = [...(state.duesLedger?.zeffyPayments || [])].sort((a, b) =>
    a.name.localeCompare(b.name) || b.dateISO.localeCompare(a.dateISO) || a.externalId.localeCompare(b.externalId));
  duesYearPayment.replaceChildren(new Option('Choose a Zeffy payment', ''));
  for (const p of payments) {
    const duplicate = payments.some(other => other !== p && other.name === p.name && other.amountCents === p.amountCents);
    const suffix = duplicate ? ` · ${duesYearDate(p.dateISO)} · ${p.externalId}` : '';
    duesYearPayment.add(new Option(`${p.name} · ${money(p.amountCents)}${suffix}`, p.externalId));
  }
  duesYearPayment.value = externalId;
  duesYearPayment.disabled = !payments.length;
  chooseDuesYearPayment(payments.find(p => p.externalId === externalId));
  if (!payments.length) setMessage(duesYearMessage, 'There are no matched Zeffy payments available. Refresh the ledger to check for new payments.');
};
const openDuesYear = externalId => {
  if (!canAssignDuesYear() || duesYearBusy) return;
  hide($('duesYearReload'));
  show($('duesYearSubmit'));
  $('duesYearCancel').textContent = 'Cancel';
  listDuesYearPayments(externalId);
  show($('duesYearModal'));
};
$('duesYearOpen').addEventListener('click', () => openDuesYear());
$('duesYearClose').addEventListener('click', closeDuesYear);
$('duesYearCancel').addEventListener('click', closeDuesYear);
duesYearPayment.addEventListener('change', () => chooseDuesYearPayment(
  state.duesLedger?.zeffyPayments?.find(p => p.externalId === duesYearPayment.value)));
duesYearTarget.addEventListener('change', updateDuesYearReview);
duesYearReason.addEventListener('input', () => {
  duesYearReason.setCustomValidity('');
  $('duesYearConfirmed').checked = false;
});
const refreshDuesYear = async () => {
  state.duesLoaded = false;
  await renderDues(true);
  return state.duesLoaded && canAssignDuesYear() && Array.isArray(state.duesLedger?.zeffyPayments);
};
$('duesYearReload').addEventListener('click', async () => {
  $('duesYearReload').disabled = true;
  const selection = duesYearSelection;
  const refreshed = await refreshDuesYear();
  $('duesYearReload').disabled = false;
  if (selection !== duesYearSelection || !canAssignDuesYear()) return;
  if (refreshed) openDuesYear();
  else setMessage(duesYearMessage, 'Could not refresh the payments. Try again when the ledger is available.', true);
});
$('duesYearForm').addEventListener('submit', async event => {
  event.preventDefault();
  const payment = duesYearSelection;
  if (!payment || duesYearBusy || !canAssignDuesYear() || $('duesYearSubmit').disabled) return;
  const reason = duesYearReason.value.trim();
  if (reason.length < 5) duesYearReason.setCustomValidity('Enter at least five characters explaining this change.');
  if (!event.currentTarget.reportValidity()) return;
  const { externalId, rosterId, dateISO, amountCents, revision, assignedYear: fromYear } = payment;
  const toYear = duesYearTarget.value;
  const epoch = state.authEpoch;
  const current = () => epoch === state.authEpoch && canAssignDuesYear() && duesYearSelection === payment;
  const controls = [duesYearPayment, $('duesYearFields'), $('duesYearSubmit'), $('duesYearClose'), $('duesYearCancel')];
  duesYearBusy = true;
  controls.forEach(control => { control.disabled = true; });
  setMessage(duesYearMessage, 'Checking the payment…');
  try {
    const latest = state.duesLedger?.zeffyPayments?.find(p => p.externalId === externalId);
    if (!latest || latest.revision !== revision || latest.assignedYear !== fromYear) {
      throw new Error('This payment changed while you were reviewing it.');
    }
    if (state.duesLoading) throw new Error('The ledger is refreshing. Please review the payment again.');
    const result = await apiFetch('/api/dues/zeffy-year', { method: 'POST', body: JSON.stringify({
      externalId, rosterId, dateISO, amountCents, revision, fromYear, toYear, reason, clientSubmissionId: crypto.randomUUID(),
    }) });
    if (!current()) return;
    setMessage(duesYearMessage, 'Verifying the credit in the ledger…');
    const refreshed = await refreshDuesYear();
    if (!current()) return;
    const updated = refreshed && state.duesLedger.zeffyPayments.find(p => p.externalId === externalId);
    if (updated?.assignedYear !== toYear || updated.revision <= revision) {
      throw new Error('The server accepted the change. The refreshed ledger could not confirm it.');
    }
    $('duesYearCurrent').textContent = `Current year ${updated.assignedYear}`;
    setMessage(duesYearMessage, result.message || `The ledger now credits ${toYear}.`);
    $('duesYearCancel').textContent = 'Done';
  } catch (error) {
    if (!current()) return;
    setMessage(duesYearMessage, `${error.message} Refresh payments and check the assigned year before trying again.`, true);
    show($('duesYearReload'));
  } finally {
    duesYearBusy = false;
    controls.forEach(control => { control.disabled = false; });
    if (current()) {
      hide($('duesYearSubmit'));
      $('duesYearSubmit').disabled = true;
      duesYearPayment.disabled = true;
      $('duesYearFields').disabled = true;
      $('duesYearCancel').focus();
      duesYearMessage.scrollIntoView({ block: 'nearest' });
    }
  }
});

let duesExportBusy = false;
const exportDuesLedger = async format => {
  if (duesExportBusy || !can('dues.ledger')) return;
  duesExportBusy = true;
  const buttons = [$('duesExportPdf'), $('duesExportExcel')];
  buttons.forEach(button => { button.disabled = true; });
  const label = format === 'pdf' ? 'PDF' : 'Excel';
  const exportMessage = $('duesExportMessage');
  const authEpoch = state.authEpoch;
  const userId = state.user?.id;
  setMessage(exportMessage, `Preparing the ${label} dues ledger…`);
  try {
    let serverFilename = '';
    const blob = await apiFetch(`/api/dues/export.${format}`, {}, response => {
      const disposition = response.headers.get('content-disposition') || '';
      const match = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
      serverFilename = match?.[1] || '';
    });
    if (state.authEpoch !== authEpoch || state.user?.id !== userId) return;
    if (!(blob instanceof Blob) || blob.size === 0) throw new Error('The export was empty. Please try again.');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = serverFilename.replace(/[^a-zA-Z0-9._-]/g, '_') || `Stone-Square-Dues-Ledger-${timestamp}.${format}`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(exportMessage, 'Timestamped current ledger snapshot downloaded. Refreshing the screen…');
    await renderDues(true);
    if (state.authEpoch === authEpoch && state.user?.id === userId) {
      setMessage(exportMessage, 'Timestamped current ledger snapshot downloaded.');
    }
  } catch (error) {
    if (state.authEpoch === authEpoch && state.user?.id === userId) setMessage(exportMessage, error.message, true);
  } finally {
    duesExportBusy = false;
    buttons.forEach(button => { button.disabled = false; });
  }
};

const duesEntryReversed = (row, payment) => row.payments.some(entry => entry.reversesAdjustmentId === payment.adjustmentId);
const duesEntryCanReverse = (row, payment) => canManageDues() && payment.campaign === 'manual'
  && Number.isSafeInteger(payment.adjustmentId) && payment.adjustmentId > 0
  && !payment.reversesAdjustmentId && payment.transactionType !== 'reversal' && !duesEntryReversed(row, payment);
const duesProjectedBalanceAfterReversal = (row, payment) => Math.max(0, row.assessedCents - (row.paidCents - payment.amountCents));

const renderDuesDetail = (rosterId, { focus = false } = {}) => {
  const panel = $('duesDetailPanel');
  const row = state.duesLedger?.rows.find(item => String(item.rosterId) === String(rosterId));
  if (!row) { panel.classList.add('hidden'); state.duesDetailRosterId = null; return; }
  state.duesDetailRosterId = row.rosterId;
  $('duesDetailName').textContent = row.name;
  $('duesDetailSummary').textContent = `${money(row.paidCents)} paid to date · ${money(row.remainingCents)} balance due`;
  const list = $('duesDetailPayments'); list.replaceChildren();
  if (!row.payments.length) {
    const empty = document.createElement('p'); empty.className = 'helper';
    empty.textContent = 'No payments or adjustments are recorded for this dues year.';
    list.append(empty);
  }
  for (const payment of row.payments) {
    const card = document.createElement('article'); card.className = 'dues-payment';
    const source = payment.campaign === 'manual' ? 'Lodge Entry' : 'Zeffy Payment';
    const type = payment.campaign === 'manual'
      ? (payment.transactionType === 'reversal' ? 'Reversal' : (payment.transactionType || 'Payment').replace(/^./, letter => letter.toUpperCase()))
      : (payment.campaign === 'annual' ? 'Full Dues Payment' : 'Custom Dues Payment');
    const reversed = payment.campaign === 'manual' && duesEntryReversed(row, payment);
    const displayedAmount = payment.amountCents < 0 ? `-${money(-payment.amountCents)}` : money(payment.amountCents);
    card.innerHTML = `<div class="dues-payment-main"><div><strong>${escapeMarkup(type)}</strong><span class="dues-source">${source}${reversed ? ' · Reversed' : ''}</span></div><b>${escapeMarkup(displayedAmount)}</b></div>
      <p>${escapeMarkup(duesDate(payment.dateISO))}${payment.paymentMethod ? ` · ${escapeMarkup(payment.paymentMethod)}` : ''}${payment.sourceReference ? ` · ${escapeMarkup(payment.sourceReference)}` : ''}</p>
      ${payment.enteredBy ? `<p>Entered by ${escapeMarkup(payment.enteredBy)}</p>` : ''}
      ${payment.note ? `<p>${escapeMarkup(payment.note)}</p>` : ''}`;
    if (canAssignDuesYear() && payment.campaign !== 'manual' && state.duesLedger.zeffyPayments?.some(
      p => p.externalId === payment.externalId && p.rosterId === row.rosterId)) {
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'secondary dues-correct-button dues-manage-only';
      open.textContent = 'Change Masonic Year';
      open.addEventListener('click', () => openDuesYear(payment.externalId));
      card.append(open);
    }
    if (duesEntryCanReverse(row, payment)) {
      const open = document.createElement('button'); open.type = 'button'; open.className = 'secondary dues-correct-button';
      open.textContent = 'Correct This Entry';
      open.addEventListener('click', () => {
        list.querySelectorAll('.dues-reverse-form').forEach(form => form.remove());
        const form = document.createElement('form'); form.className = 'dues-reverse-form';
        form.innerHTML = `<strong>Review Correction</strong><p>This will reverse the ${escapeMarkup(money(payment.amountCents))} ${escapeMarkup(type.toLowerCase())} dated ${escapeMarkup(duesDate(payment.dateISO))}. The original entry stays in the history.</p>
          <p class="dues-balance-preview">Current Balance ${escapeMarkup(money(row.remainingCents))} <span aria-hidden="true">→</span> Projected Balance ${escapeMarkup(money(duesProjectedBalanceAfterReversal(row, payment)))}</p>
          <label>Reason For Correction<textarea name="reason" maxlength="500" rows="2" required placeholder="Explain why this entry should be reversed"></textarea></label>
          <label class="dues-confirm-label"><input name="confirmed" type="checkbox" required> I checked the Brother, date, amount, and projected balance.</label>
          <div class="dues-reverse-actions"><button type="button" class="secondary">Cancel</button><button type="submit" class="primary">Confirm Reversal</button></div>`;
        form.querySelector('[type="button"]').addEventListener('click', () => form.remove());
        form.addEventListener('submit', async event => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
          const correctionMessage = () => state.duesDetailRosterId === row.rosterId
            ? $('duesDetailMessage') : $('duesCorrectionNotice');
          setMessage($('duesCorrectionNotice'), '');
          setMessage(correctionMessage(), 'Recording the correction…');
          try {
            await apiFetch(`/api/dues/adjustments/${payment.adjustmentId}/reverse`, { method: 'POST', body: JSON.stringify({ reason: form.elements.reason.value.trim() }) });
            state.duesLoaded = false;
            await renderDues(true);
            const refreshed = state.duesLedger?.rows.find(item => item.rosterId === row.rosterId);
            if (!refreshed || !duesEntryReversed(refreshed, payment)) throw new Error('The correction was submitted, but its refreshed ledger entry could not be verified. Refresh the ledger before trying again.');
            setMessage(correctionMessage(), `Correction recorded. ${row.name}'s balance is now ${money(refreshed.remainingCents)}.`);
          } catch (error) { setMessage(correctionMessage(), `${error.message} Refresh the ledger and check the activity before trying again.`, true); submit.disabled = false; }
        });
        card.append(form);
        form.elements.reason.focus();
      });
      card.append(open);
    }
    list.append(card);
  }
  panel.classList.remove('hidden');
  if (focus) panel.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
};

// Classify payments, not balances. A credit or correction is not a payment method.
const duesMethodNames = ['Cash', 'Check', 'Zeffy', 'Money Order', 'Bank Transfer', 'Other'];
const duesPaymentMethods = (payments = []) => {
  const reversed = new Set(payments.map(p => p.reversesAdjustmentId).filter(id => id != null));
  const methods = new Set();
  for (const p of payments) {
    if (!(p.amountCents > 0) || p.reversesAdjustmentId != null || reversed.has(p.adjustmentId)) continue;
    const type = (p.transactionType || '').trim().toLowerCase();
    if (type && type !== 'payment') continue;
    if (p.campaign === 'annual' || p.campaign === 'custom') {
      methods.add('Zeffy');
    } else if (p.campaign === 'manual') {
      const method = (p.paymentMethod || '').trim().toLowerCase();
      methods.add(duesMethodNames.find(name => name !== 'Zeffy' && name.toLowerCase() === method) || 'Other');
    }
  }
  return methods.size ? duesMethodNames.filter(name => methods.has(name)) : ['No Payments'];
};

const renderDuesRows = () => {
  const ledger = state.duesLedger;
  if (!ledger || !can('dues.ledger')) return;
  const filter = $('duesMethodFilter').value;
  const rows = $('duesRows');
  rows.replaceChildren();
  let detailVisible = false;
  for (const r of ledger.rows) {
    const methods = duesPaymentMethods(r.payments);
    if (filter && !methods.includes(filter)) continue;
    if (r.rosterId === state.duesDetailRosterId) detailVisible = true;
    const el = document.createElement('tr');
    const status = ['paid', 'partial', 'unpaid'].includes(r.status) ? r.status : 'unknown';
    el.className = `dues-ledger-row dues-${status}`;
    el.setAttribute('role', 'row');
    const paymentCount = r.payments?.length || 0;
    const paymentNote = paymentCount ? `${paymentCount} ${paymentCount === 1 ? 'entry' : 'entries'} recorded` : 'No activity recorded';
    const balanceNote = r.creditCents ? `<span class="dues-cell-note">${escapeMarkup(money(r.creditCents))} credit</span>` : '';
    const statusLabel = { paid: 'Paid In Full', partial: 'Partially Paid', unpaid: 'Unpaid', unknown: 'Check Status' }[status];
    el.innerHTML = `<td role="cell" data-label="Brother" class="dues-member-cell"><strong>${escapeMarkup(r.name)}</strong><span class="dues-cell-note">${paymentNote}</span><button class="dues-activity-button" type="button" aria-label="View dues activity for ${escapeMarkup(r.name)}">View Activity</button></td>
      <td role="cell" data-label="Dues Assessed" class="dues-money">${escapeMarkup(money(r.assessedCents))}</td>
      <td role="cell" data-label="Paid To Date" class="dues-money">${escapeMarkup(money(r.paidCents))}</td>
      <td role="cell" data-label="Balance Due" class="dues-money dues-balance">${escapeMarkup(money(r.remainingCents))}${balanceNote}</td>
      <td role="cell" data-label="Status"><span class="dues-status dues-status-${status}">${statusLabel}</span></td>
      <td role="cell" data-label="Payment Method" class="dues-method">${escapeMarkup(methods.join(', '))}</td>
      <td role="cell" data-label="Last Activity" class="dues-last-payment">${escapeMarkup(duesDate(r.lastPaymentISO))}</td>`;
    el.querySelector('.dues-activity-button').addEventListener('click', () => renderDuesDetail(r.rosterId, { focus: true }));
    rows.append(el);
  }
  if (!detailVisible && state.duesDetailRosterId != null) closeDuesDetail();
  const shown = rows.childElementCount;
  $('duesLedgerFrame').classList.toggle('hidden', shown === 0);
  $('duesMethodReset').disabled = !filter;
  $('duesMethodCount').textContent = shown
    ? `Showing ${shown} of ${ledger.rows.length} ${ledger.rows.length === 1 ? 'Brother' : 'Brothers'}`
    : filter ? 'No Brothers match this filter.' : 'No Brothers are listed.';
};

const renderDues = async (force = false) => {
  if (state.duesLoading || !can('dues.ledger')) return;
  if (state.duesLoaded && !force) return;
  const epoch = state.authEpoch;
  state.duesLoading = true;
  setMessage($('duesMessage'), 'Reading payments from Zeffy…');
  try {
    const led = await apiFetch('/api/dues');
    if (state.authEpoch !== epoch || !can('dues.ledger')) return;
    if (!canManageDues()) delete led.zeffyPayments;
    state.duesLedger = led;
    $('duesYearOpen').disabled = !Array.isArray(led.zeffyPayments);
    $('duesYearLine').textContent =
      `Standard ${led.duesYear} dues rate: ${money(led.rateCents)}. Payments reconcile against both Zeffy campaigns. Life member assessments require separate review.`;
    $('duesCollected').textContent = money(led.totals.collectedCents);
    $('duesOutstanding').textContent = money(led.totals.outstandingCents);
    $('duesPaidCount').textContent = String(led.totals.paidCount);
    $('duesUnpaidCount').textContent = String(led.totals.unpaidCount);

    const stale = $('duesStale');
    if (led.staleCampaign) {
      stale.textContent = `Last year's custom dues campaign is still open and has taken ${led.staleCampaign.count} payment(s) totalling ${money(led.staleCampaign.totalCents)}. Those are NOT counted above. Close that campaign in Zeffy.`;
      stale.classList.remove('hidden');
    } else stale.classList.add('hidden');

    const brotherSelect = $('duesAdjustmentBrother');
    if (brotherSelect && canManageDues()) {
      const selected = brotherSelect.value || (duesSubmissionPayload ? String(JSON.parse(duesSubmissionPayload).rosterId) : '');
      brotherSelect.replaceChildren(new Option('Choose a Brother', ''));
      [...led.rows].sort((a,b)=>a.name.localeCompare(b.name)).forEach(row => brotherSelect.add(new Option(row.name, String(row.rosterId))));
      brotherSelect.value = selected;
    }
    renderDuesRows();
    if (state.duesDetailRosterId != null) renderDuesDetail(state.duesDetailRosterId);

    const panel = $('duesUnmatchedPanel');
    const un = $('duesUnmatched');
    un.replaceChildren();
    if (led.unmatched.length) {
      for (const u of led.unmatched) {
        const el = document.createElement('div');
        el.className = 'item';
        el.innerHTML = `<div class="grow"><div class="name">${escapeMarkup(u.buyerName || u.buyerEmail || 'Unknown')}</div><small>${escapeMarkup(u.dateISO)} · ${escapeMarkup(money(u.amountCents))} · ${escapeMarkup(u.buyerEmail)}</small></div>`;
        un.append(el);
      }
      panel.classList.remove('hidden');
    } else panel.classList.add('hidden');

    setMessage($('duesMessage'), `${led.rows.length} ${led.rows.length === 1 ? 'Brother' : 'Brothers'} · updated just now`);
    state.duesLoaded = true;
  } catch (error) {
    setMessage($('duesMessage'), error.message, true);
  } finally {
    state.duesLoading = false;
  }
};

const renderMyDues = async () => {
  setMessage($('myDuesMessage'), 'Reading your private dues record…');
  $('myDuesCard').classList.add('hidden');
  try {
    const payload = await apiFetch('/api/dues/me'); const row = payload.row;
    $('myDuesAssessed').textContent = money(row.assessedCents);
    $('myDuesPaid').textContent = money(row.paidCents);
    $('myDuesBalance').textContent = row.creditCents ? `${money(row.creditCents)} credit` : money(row.remainingCents);
    $('myDuesStatus').textContent = row.status === 'paid' ? 'Paid In Full' : row.status === 'partial' ? 'Partially Paid' : 'Payment Due';
    $('myDuesFullPay').href = payload.paymentLinks.full;
    $('myDuesCustomPay').href = payload.paymentLinks.custom;
    const list = $('myDuesPayments'); list.replaceChildren();
    if (!row.payments.length) {
      const empty=document.createElement('p');empty.className='helper';empty.textContent='No payments have been recorded for this dues year.';list.append(empty);
    } else for (const payment of row.payments) {
      const item=document.createElement('div');item.className='item';
      const label=payment.campaign==='manual'?(payment.transactionType||'Lodge entry'):(payment.campaign==='annual'?'Full dues payment':'Custom dues payment');
      item.innerHTML=`<div class="grow"><div class="name">${escapeMarkup(label)}</div><small>${escapeMarkup(payment.dateISO)} · ${escapeMarkup(money(payment.amountCents))}</small></div>`;list.append(item);
    }
    $('myDuesCard').classList.remove('hidden'); setMessage($('myDuesMessage'), `${payload.duesYear} record updated just now.`);
  } catch(error) { setMessage($('myDuesMessage'), error.message, true); }
};

const suggestionRow = item => {
  const row=document.createElement('article');row.className='item suggestion-row';
  row.innerHTML=`<div class="grow"><div class="name">${escapeMarkup(item.subject)}</div><small>${escapeMarkup(item.referenceCode||item.reference_code||'')} · ${escapeMarkup(item.category)} · ${escapeMarkup(item.status)}</small>${item.ownerResponse||item.owner_response?`<p>${escapeMarkup(item.ownerResponse||item.owner_response)}</p>`:''}</div>`;
  return row;
};

const renderSuggestions = async () => {
  try {
    const mine=await apiFetch('/api/suggestions/me'); const mineList=$('mySuggestionsList');mineList.replaceChildren();
    if(!mine.suggestions.length){const p=document.createElement('p');p.className='helper';p.textContent='No suggestions submitted yet.';mineList.append(p);} else mine.suggestions.forEach(item=>mineList.append(suggestionRow(item)));
    if(state.user?.role==='owner'){
      const all=await apiFetch('/api/admin/suggestions');const list=$('ownerSuggestionsList');list.replaceChildren();
      all.suggestions.forEach(item=>{const row=suggestionRow(item);const body=document.createElement('p');body.textContent=item.body;row.querySelector('.grow').append(body);const controls=document.createElement('div');controls.className='suggestion-controls';const select=document.createElement('select');['Received','Under Review','Responded','Closed'].forEach(value=>select.add(new Option(value,value)));select.value=item.status;const response=document.createElement('textarea');response.rows=2;response.placeholder='Private response to the Brother';response.value=item.owner_response||'';const save=document.createElement('button');save.type='button';save.className='secondary small';save.textContent='Save assessment';save.onclick=async()=>{save.disabled=true;try{await apiFetch(`/api/admin/suggestions/${item.id}`,{method:'PATCH',body:JSON.stringify({status:select.value,response:response.value})});await renderSuggestions();}catch(error){setMessage($('suggestionMessage'),error.message,true);save.disabled=false;}};controls.append(select,response,save);row.append(controls);list.append(row);});
    }
  } catch(error) { setMessage($('suggestionMessage'), error.message, true); }
};

const renderMemberAccess = async () => {
  setMessage($('memberAccessMessage'),'Checking roster links and account status…');
  try{
    const payload=await apiFetch('/api/admin/member-access');const list=$('memberAccessList');list.replaceChildren();
    for(const member of payload.members){
      const row=document.createElement('article');row.className='item member-access-row';
      const name=`${member.prefix||'Bro.'} ${member.firstName||member.first_name} ${member.lastName||member.last_name}`;
      const emails=member.emails||[];const account=member.userId||member.user_id;const pending=member.invitationId||member.invitation_id;
      const copy=document.createElement('div');copy.className='grow';copy.innerHTML=`<div class="name">${escapeMarkup(name)}</div><small>${account?`Active account · ${escapeMarkup(member.accountEmail||member.account_email)}`:pending?`Invitation pending · ${escapeMarkup(member.invitationEmail||member.invitation_email)}`:emails.length?escapeMarkup(emails.join(', ')):'Email review needed'}</small>`;row.append(copy);
      if(!account&&!pending&&emails.length){const select=document.createElement('select');emails.forEach(email=>select.add(new Option(email,email)));const invite=document.createElement('button');invite.type='button';invite.className='secondary small';invite.textContent='Create invitation';invite.onclick=async()=>{invite.disabled=true;try{const result=await apiFetch(`/api/admin/member-access/${member.id}/invite`,{method:'POST',body:JSON.stringify({email:select.value,sendEmail:false})});await renderMemberAccess();$('memberAccessInviteUrl').value=result.inviteUrl;show($('memberAccessInviteResult'));setMessage($('memberAccessMessage'),`Invitation created for ${name}. Copy the private activation link below and send it to him.`);}catch(error){setMessage($('memberAccessMessage'),error.message,true);invite.disabled=false;}};row.append(select,invite);}
      list.append(row);
    }
    setMessage($('memberAccessMessage'),`${payload.members.length} roster records checked. Invitations are created without sending email until you choose to distribute them.`);
  }catch(error){setMessage($('memberAccessMessage'),error.message,true);}
};

$('memberAccessCopyInvite').addEventListener('click',async()=>{
  const field=$('memberAccessInviteUrl');
  try{
    if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(field.value);
    setMessage($('memberAccessMessage'),'Private activation link copied.');
  }catch{
    field.focus();field.select();
    setMessage($('memberAccessMessage'),'Select and copy the private activation link shown below.');
  }
});

const duesTodayEastern = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
$('duesAdjustmentDate').value = duesTodayEastern();
let duesAssistProposal = null;
const updateDuesAssistReview = () => {
  if (!duesAssistProposal) return;
  const review = $('duesAssistReview'); review.replaceChildren();
  const row = state.duesLedger?.rows.find(item => String(item.rosterId) === $('duesAdjustmentBrother').value);
  const amount = $('duesAdjustmentAmount').value.trim();
  const cents = /^\d{1,6}(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
  const heading = document.createElement('strong'); heading.textContent = 'Review before recording'; review.append(heading);
  const details = document.createElement('p');
  details.textContent = `${row?.name || 'Select the Brother'} · ${cents ? money(cents) : 'Confirm amount'} · ${$('duesAdjustmentDate').value || 'Select date'} · ${$('duesAdjustmentMethod').value || 'Choose method'}`;
  review.append(details);
  if (row && cents) {
    const direction = ['refund','chargeback'].includes($('duesAdjustmentType').value) ? -1 : 1;
    const balance = document.createElement('p');
    balance.textContent = `Current dues balance ${money(row.remainingCents)} → projected balance ${money(Math.max(0, row.assessedCents - row.paidCents - direction * cents))}`;
    review.append(balance);
  }
  if (duesAssistProposal.warnings.length) {
    const label = document.createElement('p'); label.textContent = 'Check the original note:'; review.append(label);
    const list = document.createElement('ul'); duesAssistProposal.warnings.forEach(warning => { const item = document.createElement('li'); item.textContent = warning; list.append(item); }); review.append(list);
  }
  review.classList.remove('hidden');
};
for (const id of ['duesAdjustmentBrother','duesAdjustmentType','duesAdjustmentAmount','duesAdjustmentDate','duesAdjustmentMethod','duesAdjustmentReference','duesAdjustmentNote']) {
  $(id).addEventListener('input', updateDuesAssistReview);
  $(id).addEventListener('change', updateDuesAssistReview);
}
$('duesAssistPrepare').addEventListener('click', async event => {
  const button = event.currentTarget; button.disabled = true;
  const review = $('duesAssistReview'); review.classList.add('hidden'); review.replaceChildren();
  duesAssistProposal = null;
  setMessage($('duesAssistMessage'), 'Reading the payment note…');
  try {
    const result = await apiFetch('/api/dues/manual-assist', { method: 'POST', body: JSON.stringify({ text: $('duesAssistText').value }) });
    const p = result.proposal;
    $('duesAdjustmentBrother').value = p.rosterId == null ? '' : String(p.rosterId);
    $('duesAdjustmentType').value = 'payment';
    $('duesAdjustmentAmount').value = p.amount || '';
    $('duesAdjustmentDate').value = p.effectiveDate || '';
    $('duesAdjustmentMethod').value = p.paymentMethod || '';
    $('duesAdjustmentReference').value = p.sourceReference || '';
    $('duesAdjustmentNote').value = p.note || '';
    duesAssistProposal = p;
    updateDuesAssistReview();
    setMessage($('duesAssistMessage'), 'Payment details prepared. Check the fields below, then confirm and record.');
    review.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) { setMessage($('duesAssistMessage'), error.message, true); }
  finally { button.disabled = false; }
});
let duesSubmissionId = null;
let duesSubmissionPayload = null;
let duesSubmissionAttempted = false;
let duesSubmissionBusy = false;
const DUES_ENTRY_FIELDS = {
  rosterId: 'duesAdjustmentBrother', transactionType: 'duesAdjustmentType', amount: 'duesAdjustmentAmount',
  effectiveDate: 'duesAdjustmentDate', paymentMethod: 'duesAdjustmentMethod',
  sourceReference: 'duesAdjustmentReference', note: 'duesAdjustmentNote',
};
const saveDuesEntryDraft = () => {
  const key = draftStorageKey('dues-entry');
  if (!key) return false;
  try {
    sessionStorage.setItem(key, JSON.stringify({ id: duesSubmissionId, payload: duesSubmissionPayload }));
    return true;
  } catch { return false; }
};
const restoreDuesEntryDraft = () => {
  if (!canManageDues() || duesSubmissionAttempted) return;
  const key = draftStorageKey('dues-entry');
  if (!key) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!saved || typeof saved.id !== 'string' || typeof saved.payload !== 'string') return;
    const details = JSON.parse(saved.payload);
    if (!details || !Number.isSafeInteger(details.rosterId) || details.rosterId < 1) return;
    duesSubmissionId = saved.id;
    duesSubmissionPayload = saved.payload;
    duesSubmissionAttempted = true;
    $('duesStartNewEntry').textContent = 'Verify Previous Entry And Start New';
    Object.entries(DUES_ENTRY_FIELDS).forEach(([field, elementId]) => { $(elementId).value = String(details[field] ?? ''); });
    setMessage($('duesAdjustmentMessage'), 'A previous payment needs confirmation. Select Confirm And Record Activity to safely check it, or Start New Entry to resolve it before moving on.');
  } catch { setMessage($('duesAdjustmentMessage'), 'A previous dues entry could not be restored. Do not record another payment until the ledger has been reviewed.', true); }
};
const clearDuesSubmission = () => {
  duesSubmissionId = null;
  duesSubmissionPayload = null;
  duesSubmissionAttempted = false;
  $('duesStartNewEntry').textContent = 'Start New Entry';
  clearSessionDraft('dues-entry');
};
const resetDuesEntryDraft = () => {
  $('duesAdjustmentForm').reset();
  clearDuesSubmission();
  duesAssistProposal = null;
  $('duesAssistText').value = '';
  $('duesAssistReview').classList.add('hidden');
  $('duesAssistReview').replaceChildren();
  setMessage($('duesAssistMessage'), '');
  $('duesAdjustmentDate').value = duesTodayEastern();
};
const recordDuesEntry = async (button, details, startNewAfter = false) => {
  if (duesSubmissionBusy) return;
  const serialized = JSON.stringify(details);
  if (duesSubmissionPayload && duesSubmissionPayload !== serialized) {
    setMessage($('duesAdjustmentMessage'), 'These details changed after a recording attempt. Restore the original details or select Start New Entry to resolve the earlier payment first.', true);
    return;
  }
  if (!duesSubmissionId) duesSubmissionId = window.crypto.randomUUID();
  duesSubmissionPayload = serialized;
  duesSubmissionAttempted = true;
  $('duesStartNewEntry').textContent = 'Verify Previous Entry And Start New';
  if (!saveDuesEntryDraft()) {
    setMessage($('duesAdjustmentMessage'), 'This browser could not safely preserve the payment for a retry. Enable session storage before recording dues activity.', true);
    return;
  }
  duesSubmissionBusy = true;
  button.disabled = true;
  $('duesStartNewEntry').disabled = true;
  setMessage($('duesAdjustmentMessage'), startNewAfter ? 'Checking the previous payment before starting a new entry…' : 'Recording and checking the updated ledger…');
  try {
    const result = await apiFetch('/api/dues/adjustments', { method: 'POST', body: JSON.stringify({ ...details, clientSubmissionId: duesSubmissionId }) });
    state.duesLoaded = false;
    await renderDues(true);
    const updated = state.duesLedger?.rows.find(row => row.rosterId === details.rosterId);
    if (!state.duesLoaded || !updated?.payments.some(payment => payment.adjustmentId === Number(result.id))) {
      throw new Error('The entry was accepted, but the refreshed ledger could not be verified.');
    }
    resetDuesEntryDraft();
    setMessage($('duesAdjustmentMessage'), startNewAfter
      ? 'The previous activity and updated balance were verified. A new entry is ready.'
      : 'The activity was recorded and the updated balance was verified.');
  } catch (error) {
    if (error?.status === 400 || error?.status === 422) {
      clearDuesSubmission();
      if (startNewAfter) resetDuesEntryDraft();
      setMessage($('duesAdjustmentMessage'), startNewAfter
        ? 'The previous entry was rejected and no payment was recorded. A new entry is ready.'
        : `${error.message} Correct the details and try again.`, !startNewAfter);
    } else {
      setMessage($('duesAdjustmentMessage'), `${error.message} The previous payment is still unresolved. Try the same submission again to verify its ledger entry before starting another.`, true);
    }
  } finally {
    duesSubmissionBusy = false;
    button.disabled = false;
    $('duesStartNewEntry').disabled = false;
  }
};
$('duesStartNewEntry').addEventListener('click', async event => {
  if (duesSubmissionBusy) return;
  if (duesSubmissionAttempted) {
    if (!duesSubmissionPayload || !duesSubmissionId) {
      setMessage($('duesAdjustmentMessage'), 'The previous payment could not be recovered. Review the ledger before recording another entry.', true);
      return;
    }
    if (!window.confirm('This will retry the previous payment using its original submission ID. If the first request did not reach the service, this may record that payment now. Continue and check the ledger before starting a new entry?')) return;
    await recordDuesEntry(event.currentTarget, JSON.parse(duesSubmissionPayload), true);
    return;
  }
  resetDuesEntryDraft();
  setMessage($('duesAdjustmentMessage'), 'New entry ready. Review the Brother and payment details before recording.');
});
$('duesAdjustmentForm').addEventListener('submit', async event => {
  event.preventDefault();
  const details = {
    rosterId: Number($('duesAdjustmentBrother').value), transactionType: $('duesAdjustmentType').value,
    amount: $('duesAdjustmentAmount').value, effectiveDate: $('duesAdjustmentDate').value,
    paymentMethod: $('duesAdjustmentMethod').value, sourceReference: $('duesAdjustmentReference').value,
    note: $('duesAdjustmentNote').value,
  };
  await recordDuesEntry(event.submitter, details);
});

$('suggestionForm').addEventListener('submit', async event => {
  event.preventDefault();const button=event.submitter;button.disabled=true;
  try{const result=await apiFetch('/api/suggestions',{method:'POST',body:JSON.stringify({category:$('suggestionCategory').value,subject:$('suggestionSubject').value,body:$('suggestionBody').value})});event.currentTarget.reset();setMessage($('suggestionMessage'),`${result.message} Reference ${result.reference}.`);await renderSuggestions();}
  catch(error){setMessage($('suggestionMessage'),error.message,true);}finally{button.disabled=false;}
});
