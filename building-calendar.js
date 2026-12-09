import crypto from 'node:crypto';
import { dbAll, dbGet, dbRun, withTransaction } from './db.js';
import { hasPermission, resolvePermissions } from './access-control.js';
import { createBuildingAlertCache } from './building-alert-cache.js';
import { initSignaturePolicySchema, assertApprovedSignature } from './signature-policy.js';
import { mountBuildingAgreementRoutes } from './building-agreements.js';
import { readAssistantBuildingArchive, assistantBuildingProjection, assistantBuildingAlerts, assistantBuildingReviewSource } from './assistant-building.js';
import { formatEasternClock } from './public/eastern-time.js';
import { describeAssistantWorkflows, ordinaryBuildingDecisionRecord, validateOrdinaryBuildingDecision, digest,
 standardBuildingAgreementRecord, validateStandardBuildingAgreementApproval } from './assistant-actions.js';
import { assertAssistantRecordUnchanged } from './assistant-access.js';
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const DATE=/^\d{4}-\d{2}-\d{2}$/;const TIME=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LODGE_ADDRESS='208 East Lake Street, Middletown, DE 19709';
const LODGE_STREET_PATTERN='208 (?:east|e) lake (?:street|st)';
const LODGE_NAME_PATTERN='stone square lodge(?: (?:no |#)?22)?';
const LODGE_LOCATION=new RegExp(`^(?:${LODGE_NAME_PATTERN}(?: (?:at )?${LODGE_STREET_PATTERN})?|${LODGE_STREET_PATTERN})(?: middletown(?: (?:de|delaware)(?: 19709)?)?)?$`);
const POSSIBLE_LODGE_LOCATION=/\b(?:stone square lodge|208 (?:(?:east|e|west|w) )?lake)\b/;
const FULL_STREET_ADDRESS=/^\d+ [a-z0-9 .'’-]+ (?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|court|ct|way) [a-z ]+ [a-z]{2} \d{5}(?:-\d{4})?$/;
export function validDate(value){return typeof value==='string'&&DATE.test(value)&&!Number.isNaN(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}

function lodgeEventLocation(value) {
 const location=typeof value==='string'?value.toLowerCase().replace(/[.,]/g,' ').replace(/\s+/g,' ').trim():'';
 if(LODGE_LOCATION.test(location))return 'onsite';
 if(POSSIBLE_LODGE_LOCATION.test(location))return 'unknown';
 if(/^(?:off[ -]?site|virtual|online|zoom)$/.test(location))return 'offsite';
 return FULL_STREET_ADDRESS.test(location)?'offsite':'unknown';
}

async function manualLodgeCalendar(date, canRead) {
 if(!canRead)return {blocks:[],limitations:['The manually entered Lodge Calendar could not be checked because Muse does not have Lodge Calendar access.']};
 let rows;
 try{rows=await dbAll('SELECT id,event_json FROM lodge_calendar_events WHERE deleted_at IS NULL ORDER BY id');}
 catch{return {blocks:[],limitations:['The manually entered Lodge Calendar could not be loaded.']};}
 const blocks=[],limitations=new Set();
 for(const row of rows){
  let event;
  try{event=JSON.parse(row.event_json);}catch{}
  if(event?.status==='cancelled')continue;
  const location=lodgeEventLocation(event?.location);
  if(location==='offsite')continue;
  if(!validDate(event?.startDate)||!validDate(event?.endDate)||event.endDate<event.startDate){
   limitations.add('The dates of one or more manually entered Lodge Calendar events could not be verified.');
   continue;
  }
  if(date<event.startDate||date>event.endDate)continue;
  if(location!=='onsite'){
   limitations.add('One or more manually entered Lodge Calendar events on that date have an unverified location.');
   continue;
  }
  const allDay=event.allDay===true||(event.startDate<date&&date<event.endDate);
  const start=date===event.startDate?event.startTime:'00:00';
  const end=date===event.endDate?event.endTime:'24:00';
  if(!allDay&&date>event.startDate&&end==='00:00')continue;
  const status=['scheduled','tentative'].includes(event.status)?event.status:'unknown';
  blocks.push({block:{label:event.title,status,allDay,start,end},reference:row.id,source:'lodge_calendar'});
 }
 return {blocks,limitations:[...limitations]};
}

function reviewAvailability(request, reservations, calendar, manual) {
 const limitations=[];
 const overlaps=[];
 if(typeof calendar.warning==='string'&&calendar.warning.trim())limitations.push(calendar.warning.trim().slice(0,500));
 if(!validDate(request.date)||!TIME.test(request.start)||!TIME.test(request.end)||request.end<=request.start){
  limitations.push('The requested date or time could not be verified.');
  return {status:'incomplete',overlaps,limitations};
 }
 if(calendar.feedConnected!==true&&!limitations.length)limitations.push('The connected calendar feed could not be verified.');
 limitations.push(...manual.limitations);
 const dayBlocks=calendar.busy.filter(block=>block?.date===request.date);
 const reservationIds=new Set(reservations.map(block=>block.id));
 const isReservation=block=>block.source==='reservation'||reservationIds.has(block.ref);
 const asClock=value=>typeof value==='string'?value:'';
 const asLabel=value=>typeof value==='string'&&value?value.slice(0,500):'Reserved';
 const asStatus=value=>['approved','pending','denied','cancelled','scheduled','tentative'].includes(value)?value:'unknown';
 const reservationKey=block=>JSON.stringify([asClock(block.start),asClock(block.end),asLabel(block.label),asStatus(block.status)]);
 const publicReservations=dayBlocks.filter(isReservation).map(reservationKey).sort();
 const storedReservations=reservations.map(reservationKey).sort();
 if(JSON.stringify(publicReservations)!==JSON.stringify(storedReservations)){
  limitations.push('The published building calendar and saved reservations differ. Recheck the schedule before deciding.');
 }
 const otherBlocks=[...reservations.filter(block=>block.id!==request.id).map(block=>({block,reference:block.id,source:'reservation'})),
  ...dayBlocks.filter(block=>!isReservation(block)).map(block=>({block,reference:null,source:'building_calendar'})),...manual.blocks];
 let hasUnverifiedBlock=false;
 const seen=new Set();
 for(const {block,reference,source} of otherBlocks){
  const status=asStatus(block.status), start=asClock(block.start), end=asClock(block.end), allDay=block.allDay===true;
  if(status==='denied'||status==='cancelled')continue;
  if(status==='unknown'||(!allDay&&(!TIME.test(start)||!(TIME.test(end)||end==='24:00')||end<=start))){hasUnverifiedBlock=true;continue;}
  if(!allDay&&(start>=request.end||end<=request.start))continue;
  const hold={reference,label:asLabel(block.label),status,source,
   start:allDay?null:formatEasternClock(start),end:allDay?null:formatEasternClock(end),allDay};
  const key=JSON.stringify(hold);
  if(!seen.has(key)){seen.add(key);overlaps.push(hold);}
 }
 if(hasUnverifiedBlock)limitations.push('One or more same-day calendar entries have an uncertain time or status.');
 return {status:overlaps.length?'overlap':limitations.length?'incomplete':'no_recorded_overlap',overlaps,limitations};
}

export function calendarEvent(input){
 const s=(key,max=500)=>String(input?.[key]??'').trim().slice(0,max);
 const title=s('title',200),startDate=s('startDate'),endDate=s('endDate')||startDate,startTime=s('startTime'),endTime=s('endTime');
 if(!title||!validDate(startDate)||!validDate(endDate)||endDate<startDate)throw fail(400,'Enter an event title and valid start and end dates.');
 if((startTime&&!TIME.test(startTime))||(endTime&&!TIME.test(endTime))||(endTime&&!startTime)||(startDate===endDate&&startTime&&endTime&&endTime<=startTime))throw fail(400,'Check the event times. End time must follow start time.');
 const category=s('category')||'lodge',status=s('status')||'scheduled';
 if(!['lodge','jurisdiction','community'].includes(category)||!['scheduled','tentative','cancelled'].includes(status))throw fail(400,'Choose an available event category and status.');
 const sourceUrl=s('sourceUrl',2000);if(sourceUrl){try{if(!['https:','http:'].includes(new URL(sourceUrl).protocol))throw Error();}catch{throw fail(400,'Use a valid event information link.');}}
 return {title,startDate,endDate,startTime,endTime,allDay:Boolean(input?.allDay)&&!startTime,location:s('location',500),description:s('description',10000),category,status,source:s('source',300)||'Lodge calendar',sourceUrl};
}
export function buildingSubmission(input,user) {
 const text=(key,max)=>String(input?.[key]??'').trim().slice(0,max);
 const submissionId=text('submissionId',64);
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(submissionId))throw fail(400,'Start a new building request before submitting.');
 const purpose=text('purpose',1000),phone=text('phone',40);
 if(!purpose)throw fail(400,'Describe the event or activity.');
 const spaces=Array.isArray(input?.spaces)?[...new Set(input.spaces)]:[];
 if(!spaces.length||spaces.some(v=>!['Lodge building','Back yard','Front yard'].includes(v)))throw fail(400,'Select the spaces you need.');
 const frontYardOnly=spaces.length===1&&spaces[0]==='Front yard';
 if(frontYardOnly&&typeof input?.bathroomAccess!=='boolean')throw fail(400,'Choose whether you will need restroom access.');
 const bathroomAccess=frontYardOnly?input.bathroomAccess:null;
 if(!Array.isArray(input?.bookings)||input.bookings.length<1||input.bookings.length>12)throw fail(400,'Include between one and twelve dates.');
 const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
 const bookings=input.bookings.map(b=>({date:String(b?.date||''),start:String(b?.start||''),end:String(b?.end||'')}));
 if(bookings.some(b=>!validDate(b.date)||b.date<today||!TIME.test(b.start)||!TIME.test(b.end)||b.end<=b.start))throw fail(400,'Use valid upcoming dates and an end time later than the start time.');
 if(new Set(bookings.map(b=>b.date)).size!==bookings.length)throw fail(400,'List each date only once.');
 if(!user?.name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email||''))throw fail(400,'Your officer account needs a name and valid email address.');
 return {org:'Stone Square Lodge No. 22',name:user.name,contact:user.email,phone,purpose,spaces,bathroomAccess,bookings:bookings.sort((a,b)=>a.date.localeCompare(b.date)),clientSubmissionKey:crypto.createHash('sha256').update(String(user.id)+':'+submissionId).digest('hex')};
}
export async function initializeBuildingCalendar(){
 await initSignaturePolicySchema();
 await dbRun(`CREATE TABLE IF NOT EXISTS lodge_calendar_events (id TEXT PRIMARY KEY,event_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_by INTEGER REFERENCES users(id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT)`);
 await dbRun(`CREATE TABLE IF NOT EXISTS building_workflow_records (request_id TEXT PRIMARY KEY,organization TEXT NOT NULL,event_date TEXT NOT NULL,agreement_status TEXT,attestation_roles_json TEXT NOT NULL,portal_revision TEXT NOT NULL,updated_at TEXT NOT NULL,filed_revision TEXT,filed_at TEXT,filed_by_user_id INTEGER REFERENCES users(id))`);
}
const showEvent=(r,editable)=>({...JSON.parse(r.event_json),id:r.id,revision:String(r.revision),editable});
const audit=(req,action,details)=>dbRun('INSERT INTO audit_events (user_id,action,ip_address,details_json,created_at) VALUES (?,?,?,?,?)',[req.user.id,action,req.ip,JSON.stringify(details),new Date().toISOString()]);
const PORTAL='https://request.stonesquare22pha.org';
const PORTAL_ATTESTATION_ORGANIZATION='Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter';
const unconfirmedPortalAction=()=>fail(502,'The action could not be confirmed. Refresh Building Requests and check the request before trying again.');
const isPortalResponseFor=(payload,id)=>payload.ok===true&&typeof payload.request?.id==='string'
 &&payload.request.id.trim().toUpperCase()===id.trim().toUpperCase();
export function mountBuildingCalendar(app,{requireAuth,fetcher=fetch,sendBuildingEmail=async()=>false,alertCache=createBuildingAlertCache(),
 delegatedDecisionSecret=process.env.BUILDING_STORE_BRIDGE_SECRET || ''}){
 const alertKey=req=>JSON.stringify([req.user.id,req.user.role,resolvePermissions(req.user)]);
 let lastObservation=0;
 const observationStamp=()=>{lastObservation=Math.max(Date.now(),lastObservation+1);return new Date(lastObservation).toISOString();};
 const mutatePortal=async(...args)=>{alertCache.clear();try{return await remote(...args);}finally{alertCache.clear();}};
 const permit=key=>(req,res,next)=>hasPermission(req.user,key)?next():res.status(403).json({error:'This area or action is not enabled for your account.'});
 const remote=async(path,req,body)=>{
  const unavailable=()=>body?unconfirmedPortalAction():fail(503,'Building Requests is temporarily unavailable. Try again shortly.');
  let response,payload;
  try{
   response=await fetcher(PORTAL+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(18000),headers:{Authorization:`Bearer ${req.authRawToken}`,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
   payload=await response.json();
  }catch{throw unavailable();}
  if(!response.ok){
   if([400,401,403,404,409].includes(response.status))throw fail(response.status,(typeof payload?.error==='string'&&payload.error)||'The portal declined the request.');
   throw unavailable();
  }
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw unavailable();
  return payload;
 };
 const availability=async(from,to)=>{
  if(!validDate(from)||!validDate(to)||to<from||(Date.parse(to)-Date.parse(from))/86400000>370)throw fail(400,'Choose a calendar range of no more than one year.');
  try{const response=await fetcher(PORTAL+'/api/calendar?from='+from+'&to='+to,{redirect:'error',signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error();const data=await response.json();if(!Array.isArray(data.busy))throw Error();return {busy:data.busy,warning:data.warning||null,feedConnected:typeof data.gcalConnected==='boolean'?data.gcalConnected:null};}
  catch{return {busy:[],warning:'Building availability could not be fully checked. Your request will need a conflict review before approval.'};}
 };
 const syncRequests=async(requests,observedAt=observationStamp())=>{
  const now=observedAt;
  for(const request of requests){
   if(typeof request?.id!=='string'||!request.id||request.id.length>100||!['awaiting_secretary_attestation','fully_executed'].includes(request.agreementStatus))continue;
   const roles=Array.isArray(request.attestationRoles)?request.attestationRoles.filter(role=>['secretary','assistant_secretary'].includes(role)):['secretary'];
   await dbRun(`INSERT INTO building_workflow_records (request_id,organization,event_date,agreement_status,attestation_roles_json,portal_revision,updated_at)
     VALUES (?,?,?,?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET organization=excluded.organization,event_date=excluded.event_date,
     agreement_status=excluded.agreement_status,attestation_roles_json=excluded.attestation_roles_json,portal_revision=excluded.portal_revision,updated_at=excluded.updated_at
     WHERE building_workflow_records.updated_at<=excluded.updated_at`,
    [request.id,String(request.organization||'').slice(0,250),String(request.date||'').slice(0,10),request.agreementStatus,JSON.stringify(roles),String(request.revision||''),now]);
  }
 };
 const addFiling=async requests=>{
  if(!requests.length)return requests;
  const records=await dbAll(`SELECT workflow.request_id,workflow.filed_revision,workflow.filed_at,users.name AS filed_by
    FROM building_workflow_records workflow LEFT JOIN users ON users.id=workflow.filed_by_user_id
    WHERE workflow.request_id IN (${requests.map(()=>'?').join(',')})`,requests.map(request=>request.id));
  const byId=new Map(records.map(record=>[record.request_id,record]));
  return requests.map(request=>{const record=byId.get(request.id),current=record?.filed_revision===String(request.revision||'');return {...request,filedCompletedAt:current?record.filed_at:null,filedCompletedBy:current?record.filed_by:null};});
 };
 const loadRequests=async req=>{
  const observedAt=observationStamp();
  const payload=await remote('/api/reservation?list&dashboard=1',req);
  if(!Array.isArray(payload.requests)||payload.store===false)throw fail(503,'Building request storage is temporarily unavailable. Try again shortly.');
  return {payload,observedAt};
 };
 let archiveReminderCache;
 const loadArchiveReminders=async()=>{
  const previous=archiveReminderCache;
  const archive=await readAssistantBuildingArchive({allowUninitialized:!previous,knownArchive:previous});
  if(!archive)return null;
  if(archive.unchanged)return previous.rows;
  const rows=archive.records.flatMap(record=>{
   const agreement=record.agreement;
   if(record.status!=='approved'||!['awaiting_secretary_attestation','fully_executed'].includes(agreement?.reviewStatus))return [];
   if(agreement.reviewStatus==='awaiting_secretary_attestation'&&String(record.org||'').trim()!==PORTAL_ATTESTATION_ORGANIZATION)return [];
   if(agreement.reviewStatus==='fully_executed'&&!agreement.secretaryAttestation?.attestedAt)return [];
   // Same signed-version rule as the request portal. The reminder never
   // authorizes a signature; the portal still checks the actual agreement.
   const eitherOfficer=agreement.version==='gapz-2026-09-23-v4'
    && String(agreement.text||'').includes('Administrative attestation by the Secretary or Assistant Secretary');
   return [{request_id:record.id,organization:String(record.org||record.organization||'').slice(0,250),
    event_date:String(record.date||'').slice(0,10),agreement_status:agreement.reviewStatus,
    attestation_roles_json:JSON.stringify(eitherOfficer?['secretary','assistant_secretary']:['secretary']),
    portal_revision:crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex')}];
  }).sort((a,b)=>a.event_date.localeCompare(b.event_date)||a.request_id.localeCompare(b.request_id));
  archiveReminderCache={revision:archive.revision,sha256:archive.sha256,byteLength:archive.byteLength,rows};
  return rows;
 };
 const listRequests=async(req,{background=false}={})=>{
  const key=alertKey(req);
  const {payload,observedAt}=await alertCache.read(key,()=>loadRequests(req),{fresh:!background});
  await syncRequests(payload.requests,observedAt);
  let visible=payload.requests;
  if(req.user.role==='assistant_secretary'){
   const known=await dbAll("SELECT * FROM building_workflow_records WHERE agreement_status='awaiting_secretary_attestation'");
   const seen=new Set(visible.map(request=>request.id));
   // The portal withholds older agreements from Adrian because they name
   // McDuffie alone. A status-only card makes the assignment visible without
   // exposing the agreement or offering a signature that the contract forbids.
   visible=[...visible,...known.filter(row=>!seen.has(row.request_id)).map(row=>({id:row.request_id,organization:row.organization,
    contactName:'',contact:'',date:row.event_date,start:'',end:'',spaces:[],description:'',status:'approved',note:'',
    decidedAt:null,decidedBy:null,revision:row.portal_revision,requesterNotified:false,ownerOnly:true,
    agreementStatus:'awaiting_secretary_attestation',agreementText:null,attestationRoles:JSON.parse(row.attestation_roles_json),
    attestedBy:null,coordinator:null,statusOnly:true}))];
  }
  return addFiling(visible);
 };
 mountBuildingAgreementRoutes(app,{requireAuth,visibleRequest:async(req,id)=>{const {payload}=await loadRequests(req);return payload.requests.find(request=>request.id===id);}});
 app.get('/api/building/availability',requireAuth,permit('building.request'),async(req,res,next)=>{try{res.setHeader('Cache-Control','no-store');const {busy,warning}=await availability(String(req.query.from||''),String(req.query.to||''));res.json({busy,warning});}catch(e){next(e)}});
 app.post('/api/building/requests',requireAuth,permit('building.request'),async(req,res,next)=>{try{
  const body=buildingSubmission(req.body,req.user);
  // An existing reference wins over a new availability check on a retry, because
  // the request's own pending hold otherwise appears to conflict with itself.
  const prior=await remote('/api/reservation?submission='+body.clientSubmissionKey+'&fingerprint='+crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex'),req);
  if(prior.ok&&Array.isArray(prior.refs)&&prior.refs.length){res.json(prior);return;}
  const calendar=await availability(body.bookings[0].date,body.bookings.at(-1).date);
  const conflict=body.bookings.find(b=>calendar.busy.some(e=>e.date===b.date&&e.status!=='denied'&&(e.allDay||(e.start&&e.end&&e.start<b.end&&e.end>b.start))));
  if(calendar.busy.some(e=>body.bookings.some(b=>b.date===e.date)&&e.status!=='denied'&&!e.allDay&&(!e.start||!e.end)))calendar.warning=[calendar.warning,'Some calendar entries have incomplete times and need review before approval.'].filter(Boolean).join(' ');
  if(conflict)throw fail(409,'The building calendar shows a booking or pending hold on '+conflict.date+'. Choose another time.');
  if(calendar.warning&&req.body.acknowledgeAvailabilityWarning!==true)throw fail(400,'Availability is incomplete. Review and acknowledge the warning before submitting.');
  const result=await mutatePortal('/api/reservation',req,body);
  if(!result.ok||!Array.isArray(result.refs)||!result.refs.length)throw fail(502,'The request outcome could not be confirmed. Keep this form and try again to retrieve its reference.');
  await audit(req,'building_request_submitted',{refs:result.refs,dates:body.bookings.map(b=>b.date)});
  res.status(201).json(result);
 }catch(e){next(e)}});
 app.get('/api/building/requests',requireAuth,permit('building.view'),async(req,res,next)=>{try{res.setHeader('Cache-Control','private, no-store');if(req.assistant)return res.json(await assistantBuildingProjection());const requests=await listRequests(req);res.json({requests,canDecide:hasPermission(req.user,'building.decide')&&(req.user.role==='owner'||req.user.role==='warden')});}catch(e){next(e)}});
 app.get('/api/building/requests/:id/review',requireAuth,permit('building.view'),async(req,res,next)=>{try{
  res.setHeader('Cache-Control','private, no-store');
  if(!req.assistant||req.user.role!=='owner')throw fail(403,'This review requires the Worshipful Master’s Muse Assistant connection.');
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(req.params.id))throw fail(404,'Building request not found.');
  const {request,reservations,archiveRevision,standardAgreementDigest}=await assistantBuildingReviewSource(req.params.id);
  const [calendar,manual]=validDate(request.date)?await Promise.all([
   availability(request.date,request.date),manualLodgeCalendar(request.date,req.assistant.permissions.includes('calendar.view')),
  ]):[{busy:[],warning:null},{blocks:[],limitations:[]}];
  const dateTime={date:validDate(request.date)?request.date:null,start:TIME.test(request.start)?formatEasternClock(request.start):null,
   end:TIME.test(request.end)?formatEasternClock(request.end):null,timezone:'America/New_York'};
  const review=reviewAvailability(request,reservations,calendar,manual);
  const workflows=describeAssistantWorkflows({...req.assistant,ownerRole:req.user.role});
  const decision=workflows.find(action=>action.id==='building.decide').operations.find(operation=>operation.method==='POST');
  const ordinary=workflows.find(action=>action.id==='building.decide-ordinary').operations[0];
  const standard=workflows.find(action=>action.id==='building.approve-standard-agreement').operations[0];
  res.json({request,dateTime,availability:review,
   readOnly:true,canDecide:false,source:'verified_local_postgres',archiveRevision,
   decisionAccess:{scope:'assistant_connector',actionId:'building.decide',connectorAccess:decision.access,
    executionRoute:decision.executionRoute,ownerInterfaceRoute:decision.ownerInterfaceRoute,
    ordinaryDecision: request.status==='pending' && request.ordinaryDecisionEligible ? {
      actionId:'building.decide-ordinary', access:ordinary.access, executionRoute:ordinary.executionRoute,
      path:`/api/building/requests/${request.id}/delegated-decision`, revision:request.revision,
      effects:'Records an ordinary decision without signing. Requester notification is separate.',
    } : null,
    standardAgreementApproval: standardAgreementDigest ? {
      actionId:'building.approve-standard-agreement', access:standard.access,executionRoute:standard.executionRoute,
      path:`/api/building/requests/${request.id}/delegated-agreement`,revision:request.revision,
      agreementDigest:standardAgreementDigest,agreementVersion:'2026-08-v1',
      effects:'Records approval while preserving the existing requester acceptance. No signature or attestation is added. Requester notification is separate.',
    } : null,
    guidance:'readOnly and canDecide describe this Muse service credential. Open the exact request for the required decision in the authenticated owner interface. Approval uses the saved signature. Where required, Secretary attestation is separate. A connector denial or this descriptor never authorizes automatic identity switching. Verify the saved decision and audit afterward; requester notification remains separate evidence.'}});
 }catch(e){next(e)}});
 app.get('/api/building/alerts',requireAuth,permit('building.view'),async(req,res,next)=>{try{
  res.setHeader('Cache-Control','private, no-store');
  if(req.assistant)return res.json(await assistantBuildingAlerts());
  // Verify the current authority even when reusing the small reminder
  // projection, which excludes signed files and credentials. An unavailable
  // active archive fails closed.
  let rows=await loadArchiveReminders();
  if(rows===null){
   // Installations that have not migrated still use their configured portal.
   await listRequests(req,{background:true});
   rows=await dbAll(`SELECT request_id,organization,event_date,agreement_status,attestation_roles_json,portal_revision,filed_revision
     FROM building_workflow_records WHERE agreement_status IN ('awaiting_secretary_attestation','fully_executed') ORDER BY event_date,request_id`);
  }else if(req.user.role==='owner'){
   const filings=await dbAll('SELECT request_id,filed_revision FROM building_workflow_records WHERE filed_revision IS NOT NULL');
   const revisions=new Map(filings.map(row=>[row.request_id,row.filed_revision]));
   rows=rows.map(row=>({...row,filed_revision:revisions.get(row.request_id)}));
  }
  const alerts=rows.flatMap(row=>{
   if(row.agreement_status==='awaiting_secretary_attestation'&&['secretary','assistant_secretary'].includes(req.user.role)){
    const roles=JSON.parse(row.attestation_roles_json),mayAttest=roles.includes(req.user.role);
    return [{id:row.request_id,requestId:row.request_id,kind:'attestation_pending',title:`Building agreement awaiting attestation: ${row.organization}, ${row.event_date}`,
      message:mayAttest?'Review and attest the approved agreement.':`Secretary McDuffie is named as the signer on this agreement. You can track its status, but a revised agreement accepted by the organization is needed before you can attest.`}];
   }
   if(row.agreement_status==='fully_executed'&&req.user.role==='owner'&&row.filed_revision!==row.portal_revision)
    return [{id:row.request_id,requestId:row.request_id,kind:'ready_to_file',title:`Building agreement ready to file: ${row.organization}, ${row.event_date}`,message:'The Secretary attestation is complete. Review the agreement and file it as completed.'}];
   return [];
  });
  res.json({alerts});
 }catch(e){next(e)}});
 app.post('/api/building/requests/:id/decision',requireAuth,permit('building.decide'),async(req,res,next)=>{try{
  if(req.user.role!=='owner'&&req.user.role!=='warden')throw fail(403,'Building decisions are assigned to the Worshipful Master and Xavier White.');
  const {decision,note,revision,authorization}=req.body||{};if(!['approved','denied'].includes(decision)||typeof revision!=='string'||!revision)throw fail(400,'Review the current request before choosing a decision.');
  const decide=signatureData=>mutatePortal('/api/reservation?dashboard=1&decide='+encodeURIComponent(req.params.id),req,{decision,note:String(note||'').slice(0,3000),revision,authorization,signatureData});
  let payload;
  if(decision==='approved'){
   payload=await withTransaction(async()=>{
    await dbGet('SELECT id FROM users WHERE id=? FOR UPDATE',[req.user.id]);
    const signature=await dbGet('SELECT signature_bytes FROM profile_signatures WHERE user_id=? FOR SHARE',[req.user.id]);
    if(!signature?.signature_bytes)throw fail(409,'Save your signature profile before approving this agreement.');
    await assertApprovedSignature(req.user,Buffer.from(signature.signature_bytes));
    return decide('data:image/png;base64,'+Buffer.from(signature.signature_bytes).toString('base64'));
   });
  }else payload=await decide(null);
  if(!isPortalResponseFor(payload,req.params.id)||payload.request.status!==decision)throw unconfirmedPortalAction();
  await syncRequests([payload.request]);
  await audit(req,'building_request_decided',{id:req.params.id,decision});
  const notificationWarnings=[];
  if(payload.request?.agreementStatus==='awaiting_secretary_attestation'&&!payload.request.attestationRoles?.includes('assistant_secretary')){
   const assistant=await dbGet("SELECT email FROM users WHERE role='assistant_secretary' AND access_revoked_at IS NULL AND email NOT LIKE '%.local' ORDER BY id LIMIT 1");
   if(assistant?.email)try{const sent=await sendBuildingEmail({to:assistant.email,subject:`Building agreement awaiting Secretary attestation, ${payload.request.id}`,
    text:`The Worshipful Master has approved the Building Use Agreement for ${payload.request.organization} on ${payload.request.date}. Secretary McDuffie is named as the attesting officer on this signed version. This notice keeps you informed; a revised agreement accepted by the organization would be needed before you could attest. You can track the status in Building Requests on the Stone Square Dashboard.\n\nReference: ${payload.request.id}`});
    if(!sent)notificationWarnings.push('The agreement is in the Dashboard, but the Assistant Secretary email notice could not be delivered.');
   }catch{notificationWarnings.push('The agreement is in the Dashboard, but the Assistant Secretary email notice could not be delivered.');}
  }
  res.json({...payload,notificationWarnings});
 }catch(e){next(e)}});
 const delegatedBuildingDecision=agreement=>async(req,res,next)=>{try{
  const actionId=agreement?'building.approve-standard-agreement':'building.decide-ordinary';
  const execution=req.assistantExecution;
  if(!req.assistant||req.user.role!=='owner'||execution?.actionId!==actionId
      ||execution.authorization?.source!=='owner_delegation'||execution.ownerUserId!==req.user.id)throw fail(403,'An authorized Muse Building decision is required.');
  if(!/^[A-Z0-9_-]{1,100}$/.test(req.params.id)||req.originalUrl.includes('?'))throw fail(400,'Use the exact Building Request reference.');
  if(agreement)validateStandardBuildingAgreementApproval(req.body);else validateOrdinaryBuildingDecision(req.body);
  if(Buffer.byteLength(delegatedDecisionSecret)<32)throw fail(503,'The delegated Building connection is unavailable.');
  const {decision,note,revision,agreementDigest}=req.body;
  const requestId=req.params.id;
  const delegation=await withTransaction(async()=>{
   // Serialize against access revocation or role changes while minting the proof.
   await dbGet('SELECT id FROM users WHERE id=? FOR SHARE',[req.user.id]);
   const service=await dbGet('SELECT expires_at FROM assistant_services WHERE id=? FOR SHARE',[req.assistant.id]);
   await assertAssistantRecordUnchanged(req);
   const exactRequest=await dbGet('SELECT expires_at FROM assistant_requests WHERE id=? AND assistant_id=? AND status=?',
    [execution.requestId,req.assistant.id,'executing']);
   const archive=await readAssistantBuildingArchive();
   const record=archive.records.find(item=>item.id===requestId);
   if(!(agreement?standardBuildingAgreementRecord(record):ordinaryBuildingDecisionRecord(record))
     ||record.status!=='pending'||digest(JSON.stringify(record))!==revision
     ||agreement&&digest(JSON.stringify(record.agreement))!==agreementDigest)throw fail(409,'The pending Building Request or agreement changed. Reopen its current review.');
   if(decision==='approved'){
    // Keep the existing approval prerequisite without forwarding any signature.
    const ink=await dbGet('SELECT signature_bytes FROM profile_signatures WHERE user_id=? FOR SHARE',[req.user.id]);
    if(!ink?.signature_bytes)throw fail(409,'Save your signature profile before approving this request.');
    await assertApprovedSignature(req.user,Buffer.from(ink.signature_bytes));
   }
   const clock=Date.now();
   const expiry=Math.min(clock+30_000,Date.parse(service?.expires_at),Date.parse(exactRequest?.expires_at));
   if(!Number.isFinite(expiry)||expiry<=clock)throw fail(409,'This exact Building decision has expired.');
   return {executionId:execution.id,ownerUserId:req.user.id,expiresAt:new Date(expiry).toISOString()};
  });
  const tuple=[agreement?'ss22-building-agreement-v1':'ss22-building-decision-v1',requestId,delegation.executionId,delegation.ownerUserId,delegation.expiresAt,revision,decision,note];
  if(agreement)tuple.push(agreementDigest);
  const proof=crypto.createHmac('sha256',delegatedDecisionSecret).update(JSON.stringify(tuple)).digest('hex');
  const url=new URL('/api/reservation',PORTAL);
  url.search=new URLSearchParams({dashboard:'1',[agreement?'delegatedAgreement':'delegatedDecision']:'1',decide:requestId});
  alertCache.clear();
  let reply;
  try {
   const response=await fetcher(url.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(18_000),
     headers:{'Content-Type':'application/json','x-ss22-building-proof':proof},
     body:JSON.stringify({decision,note,revision,...(agreement?{agreementDigest}:{}),delegation})});
   if(!response.ok)throw unconfirmedPortalAction();
   reply=await response.json();
  } catch { throw unconfirmedPortalAction(); }
  finally { alertCache.clear(); }
  const matches=marker=>marker?.executionId===execution.id&&marker.ownerUserId===req.user.id;
  if(!isPortalResponseFor(reply,requestId)||reply.request.status!==decision||!matches(reply.delegatedDecision))throw unconfirmedPortalAction();
  const saved=(await readAssistantBuildingArchive()).records.find(item=>item.id===requestId);
  if(saved?.status!==decision||saved.note!==note||saved.decidedByRole!=='assistant'
      ||!Number.isFinite(Date.parse(saved.decidedAt))||!matches(saved.delegatedDecision)
      ||agreement&&digest(JSON.stringify(saved.agreement??null))!==agreementDigest)throw unconfirmedPortalAction();
  const requesterNotified=typeof saved.requesterNotified==='boolean' ? saved.requesterNotified : null;
  await audit(req,'building_request_decided',{id:requestId,decision,delegatedExecutionId:execution.id,...(agreement?{agreementDigest,agreementPreserved:true}:{})});
  res.setHeader('Cache-Control','private, no-store');
  res.json({ok:true,id:requestId,status:decision,revision:digest(JSON.stringify(saved)),requesterNotified,...(agreement?{agreementPreserved:true}:{})});
 }catch(e){next(e)}};
 app.post('/api/building/requests/:id/delegated-decision',requireAuth,permit('building.decide'),delegatedBuildingDecision(false));
 app.post('/api/building/requests/:id/delegated-agreement',requireAuth,permit('building.decide'),delegatedBuildingDecision(true));
 app.post('/api/building/requests/:id/attest',requireAuth,async(req,res,next)=>{try{
  if(!['secretary','assistant_secretary'].includes(req.user.role))throw fail(403,'This attestation is assigned to a Secretary officer.');
  const {revision}=req.body||{};if(typeof revision!=='string'||!revision)throw fail(400,'Review the current agreement before attesting.');
  const signature=await dbGet('SELECT signature_bytes FROM profile_signatures WHERE user_id=?',[req.user.id]);if(!signature?.signature_bytes)throw fail(409,'Save your signature profile before attesting.');
  const payload=await mutatePortal('/api/reservation?dashboard=1&attest='+encodeURIComponent(req.params.id),req,{revision,signatureData:'data:image/png;base64,'+Buffer.from(signature.signature_bytes).toString('base64')});
  if(!isPortalResponseFor(payload,req.params.id)||payload.request.agreementStatus!=='fully_executed')throw unconfirmedPortalAction();
  await syncRequests([payload.request]);
  await audit(req,'building_agreement_attested',{id:req.params.id});
  const notificationWarnings=[];
  if(payload.request?.agreementStatus==='fully_executed'){
   const owner=await dbGet("SELECT email FROM users WHERE role='owner' AND access_revoked_at IS NULL AND email NOT LIKE '%.local' ORDER BY id LIMIT 1");
   if(owner?.email)try{const sent=await sendBuildingEmail({to:owner.email,subject:`Building agreement ready to file, ${payload.request.id}`,
    text:`The Secretary attestation is complete for ${payload.request.organization} on ${payload.request.date}. Open Building Requests in the Stone Square Dashboard, review the completed agreement, and select File as completed.\n\nReference: ${payload.request.id}`});
    if(!sent)notificationWarnings.push('The agreement is ready to file in the Dashboard, but the Worshipful Master email notice could not be delivered.');
   }catch{notificationWarnings.push('The agreement is ready to file in the Dashboard, but the Worshipful Master email notice could not be delivered.');}
  }
  res.json({...payload,notificationWarnings});
 }catch(e){next(e)}});
 app.post('/api/building/requests/:id/file-completed',requireAuth,async(req,res,next)=>{try{
  if(req.user.role!=='owner')throw fail(403,'Only the Worshipful Master may file a completed building agreement.');
  const requests=await listRequests(req),request=requests.find(item=>item.id===req.params.id);
  if(!request)throw fail(404,'Building request not found.');
  if(request.status!=='approved'||request.agreementStatus!=='fully_executed'||!request.attestedBy?.at)throw fail(409,'The agreement must be approved and attested before it can be filed as completed.');
  if(String(req.body?.revision||'')!==String(request.revision||''))throw fail(409,'This agreement changed. Refresh and review it before filing.');
  if(!request.filedCompletedAt){
   const filedAt=new Date().toISOString();
   const filed=await dbRun(`UPDATE building_workflow_records SET filed_revision=?,filed_at=?,filed_by_user_id=?
    WHERE request_id=? AND (filed_revision IS NULL OR filed_revision<>?)`,[String(request.revision),filedAt,req.user.id,request.id,String(request.revision)]);
   if(filed.changes)await audit(req,'building_agreement_filed_completed',{id:request.id,revision:String(request.revision)});
  }
  const [completed]=await addFiling([request]);res.setHeader('Cache-Control','private, no-store');res.json({request:completed});
 }catch(e){next(e)}});
 app.get('/api/lodge-calendar',requireAuth,permit('calendar.view'),async(req,res,next)=>{try{
  const from=String(req.query.from||''),to=String(req.query.to||'');if(!validDate(from)||!validDate(to)||to<from||(Date.parse(to)-Date.parse(from))/86400000>370)throw fail(400,'Choose a calendar range of no more than one year.');
  const rows=await dbAll('SELECT * FROM lodge_calendar_events WHERE deleted_at IS NULL ORDER BY created_at');
  const custom=rows.map(r=>showEvent(r,hasPermission(req.user,'calendar.manage'))).filter(e=>e.startDate<=to&&e.endDate>=from);
  const warnings=[];let building=[];
  try{const r=await fetcher(PORTAL+'/api/calendar?from='+from+'&to='+to,{redirect:'error',signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error();const data=await r.json();if(!Array.isArray(data.busy))throw Error();
   if(data.warning)warnings.push(data.warning);
   building=data.busy.filter(b=>validDate(b.date)&&b.date>=from&&b.date<=to).map(b=>({id:'building:'+String(b.ref||crypto.createHash('sha256').update(JSON.stringify([b.date,b.start,b.end,b.label])).digest('hex').slice(0,20)),title:String(b.label||'Building reservation'),startDate:b.date,endDate:b.date,startTime:b.start||'',endTime:b.end||'',allDay:Boolean(b.allDay),location:LODGE_ADDRESS,description:b.status==='pending'?'Building request pending approval.':'Building calendar entry.',category:'building',status:b.status==='pending'?'pending':b.status==='denied'?'cancelled':'scheduled',source:'Building calendar',sourceUrl:'',editable:false}));
  }catch{warnings.push('The building calendar is temporarily unavailable. Lodge events are still shown; this is not confirmation that the building is free.');}
  // Enrich stated-meeting dates from the Lodge template without showing the
  // same standing building entry again. Keep all other organizations and holds.
  const customStated=new Set(custom.filter(e=>e.category==='lodge'&&/Stone Square.*stated (meeting|communication)/i.test(e.title)&&e.status!=='cancelled').map(e=>e.startDate));
  const seen=new Set();const events=[...custom,...building.filter(e=>!(customStated.has(e.startDate)&&/Stone Square.*Stated/i.test(e.title)))].filter(e=>{const k=[e.startDate,e.endDate,e.startTime,e.endTime,e.location.trim().toLowerCase(),e.title.trim().toLowerCase(),e.status].join('|');if(seen.has(k))return false;seen.add(k);return true;}).sort((a,b)=>(a.startDate+a.startTime+a.title).localeCompare(b.startDate+b.startTime+b.title));
  res.setHeader('Cache-Control','no-store');res.json({events,warnings,timezone:'America/New_York'});
 }catch(e){next(e)}});
 app.post('/api/lodge-calendar',requireAuth,permit('calendar.manage'),async(req,res,next)=>{try{const event=calendarEvent(req.body),id=crypto.randomUUID(),now=new Date().toISOString();await withTransaction(async()=>{await dbRun('INSERT INTO lodge_calendar_events (id,event_json,created_by,created_at,updated_at) VALUES (?,?,?,?,?)',[id,JSON.stringify(event),req.user.id,now,now]);await audit(req,'lodge_calendar_event_created',{id,title:event.title,startDate:event.startDate});});res.status(201).json({event:{...event,id,revision:'1',editable:true}});}catch(e){next(e)}});
 app.put('/api/lodge-calendar/:id',requireAuth,permit('calendar.manage'),async(req,res,next)=>{try{const event=calendarEvent(req.body);let revision;await withTransaction(async()=>{const old=await dbGet('SELECT * FROM lodge_calendar_events WHERE id=? AND deleted_at IS NULL FOR UPDATE',[req.params.id]);if(!old)throw fail(404,'This Lodge event was not found.');if(String(req.body.revision||'')!==String(old.revision))throw fail(409,'This event changed. Reload it before saving your edits.');revision=Number(old.revision)+1;await dbRun('UPDATE lodge_calendar_events SET event_json=?,revision=?,updated_at=? WHERE id=?',[JSON.stringify(event),revision,new Date().toISOString(),old.id]);await audit(req,'lodge_calendar_event_updated',{id:old.id,before:JSON.parse(old.event_json),after:event});});res.json({event:{...event,id:req.params.id,revision:String(revision),editable:true}});}catch(e){next(e)}});
 app.delete('/api/lodge-calendar/:id',requireAuth,permit('calendar.manage'),async(req,res,next)=>{try{await withTransaction(async()=>{const old=await dbGet('SELECT * FROM lodge_calendar_events WHERE id=? AND deleted_at IS NULL FOR UPDATE',[req.params.id]);if(!old)throw fail(404,'This Lodge event was not found.');if(String(req.query.revision||req.body?.revision||'')!==String(old.revision))throw fail(409,'This event changed. Reload it before removing it.');await dbRun('UPDATE lodge_calendar_events SET deleted_at=?,revision=revision+1 WHERE id=?',[new Date().toISOString(),old.id]);await audit(req,'lodge_calendar_event_removed',{id:old.id,event:JSON.parse(old.event_json)});});res.json({ok:true});}catch(e){next(e)}});
}
