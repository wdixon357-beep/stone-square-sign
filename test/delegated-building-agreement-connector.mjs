import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';

// Both services are loopback Express apps using one in-memory PGlite archive.
// No real accounts, secrets, signature images, portal, or mail are used.
process.env.DATABASE_URL = '';
process.env.PGLITE_DIR = '';
process.env.NODE_ENV = 'test';

const {connect,close,initSchema,dbRun,dbGet,dbAll} = await import('../db.js');
const {initBuildingStoreSchema,buildingStoreHash} = await import('../building-store.js');
const {mountBuildingStore} = await import('../building-store-routes.js');
const {initializeBuildingCalendar,mountBuildingCalendar} = await import('../building-calendar.js');
const {installAssistantGateway} = await import('../assistant-gateway.js');
const {initAssistantSchema,createAssistantService,rotateAssistantToken,mountAssistantRoutes} = await import('../assistant-access.js');
const {mountAssistantMcp} = await import('../assistant-mcp.js');
const {dashboardBuilding} = await import('../portal-maintenance/api/_dashboard-building.js');
const {createBuildingStore,BUILDING_CAS} = await import('../portal-maintenance/api/_building-store.js');

const secret = crypto.randomBytes(32).toString('hex');
const ownerSession = crypto.randomBytes(32).toString('hex');
const syntheticSignature = Buffer.from('synthetic-only; no actual signature image');
const grant = 'building.approve-standard-agreement';
const grants = ['building.view',grant,'calendar.view'];
const agreement = {version:'2026-08-v1',signedBy:'Synthetic Booker',signedAt:'2026-12-06T12:00:00.000Z',
  clientClaimedAt:'2026-12-06T12:00:00.000Z',ip:'192.0.2.177'};
const standard = (id, extra={}) => ({
  id, org:'Synthetic lodge', date:'2026-12-21', start:'15:00', end:'17:00',
  contact:'synthetic@example.invalid', description:'Synthetic request', status:'pending',
  agreement:structuredClone(agreement), ...extra,
});
const archive = [
  standard('SSL-ALLOW'), standard('SSL-STALE'), standard('SSL-RACE'), standard('SSL-LOST'),
  standard('SSL-OFF'), standard('SSL-GAPZ',{org:'Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter'}),
  standard('SSL-OWNER',{decisionAudience:'owner'}), standard('SSL-PRIVATE',{statusAccessHash:'synthetic-private-token-hash'}),
  standard('SSL-UNSIGNED',{agreement:null}), standard('SSL-WRONG-VERSION',{agreement:{...agreement,version:'2026-08-v2'}}),
  standard('SSL-BAD-TIME',{agreement:{...agreement,signedAt:'2026-02-30T10:00:00.000Z'}}),
  standard('SSL-EXTRA-FIELD',{agreement:{...agreement,terms:'Unrecognized special terms'}}),
  standard('SSL-SETTLED',{status:'approved'}),
];
const initial = Object.fromEntries(archive.map(x=>[x.id,structuredClone(x)]));
const revision = record => buildingStoreHash(JSON.stringify(record));
const bodyFor = (id,note='') => ({
  revision:revision(initial[id]),decision:'approved',note,agreementDigest:revision(initial[id].agreement),
});
const decisionPath = id => `/api/building/requests/${id}/delegated-agreement`;
const proposed = (id,key,body=bodyFor(id)) => ({
  actionId:grant, method:'POST', path:decisionPath(id), body, requestKey:key,
});
const listener = async app => {
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {server,url:`http://127.0.0.1:${server.address().port}`};
};
const shutdown = server=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
const handleError = (error,_req,res,_next)=>res.status(error.statusCode || 500).json({error:error.message});
const bind = (token,init={}) => ({ ...init,headers:{...init.headers,Authorization:`Bearer ${token}`} });
const json = body => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

let dashboard,portal;
await connect();
try {
  await initSchema();
  await initBuildingStoreSchema();
  await initializeBuildingCalendar();
  await initAssistantSchema();
  const stamp=new Date().toISOString();
  const {lastID:ownerId}=await dbRun('INSERT INTO users(email,password_hash,name,role,created_at) VALUES(?,?,?,?,?)',
    ['test-owner@example.invalid','unused-password-hash','Synthetic Owner','owner',stamp]);
  const owner = await dbGet('SELECT * FROM users WHERE id=?',[ownerId]);
  await dbRun('INSERT INTO profile_signatures(user_id,signature_bytes,signature_type,updated_at) VALUES(?,?,?,?)',
    [ownerId,syntheticSignature,'drawn',stamp]);
  const cfg = {ownerUserId:ownerId,name:'Synthetic Muse',permissions:grants,commandExecution:true};
  const service = await createAssistantService(cfg);
  const {token:museToken} = await rotateAssistantToken(ownerId);
  await dbRun("UPDATE building_store_state SET state='ready' WHERE id=1");
  const sourceArchive=JSON.stringify(archive);
  await dbRun('INSERT INTO building_store_entries(key,value_text,value_sha256,revision,created_at,updated_at) VALUES(?,?,?,?,?,?)',
    ['resv:all',sourceArchive,buildingStoreHash(sourceArchive),1,stamp,stamp]);
  const savedArchive = async()=>JSON.parse((await dbGet("SELECT value_text FROM building_store_entries WHERE key='resv:all'")).value_text);
  const saved = async id=>(await savedArchive()).find(x=>x.id===id);

  const notices = [];
  const forwardObservations = [];
  let storageFetches=0, raceMutation;
  const portalApp=express();
  portalApp.use(express.json());
  const configuredStore = createBuildingStore({
    env:{BUILDING_STORE_BACKEND:'sign-postgres',BUILDING_STORE_BRIDGE_SECRET:secret,
      BUILDING_STORE_BRIDGE_URL:'https://synthetic-dashboard.invalid/api/internal/building-store'},
    fetcher:(url,init)=>{
      assert.equal(url,'https://synthetic-dashboard.invalid/api/internal/building-store');
      assert.equal(new Headers(init.headers).has('authorization'),false);
      storageFetches++;
      return fetch(dashboard.url+'/api/internal/building-store',init);
    },
  });
  portalApp.post('/api/reservation',(req,res)=>dashboardBuilding(req,res,{
    redis:configuredStore.command,hasStore:configuredStore.hasStore,
    delegationSecret:secret,delegationBackend:'sign-postgres',
    fetcher:()=>{ notices.push(['owner-introspection']); throw Error('Delegated requests cannot call owner session introspection'); },
    notifyRequester:async record=>{
      assert.equal((await saved(record.id)).status,record.status,'Notify only after the authoritative decision is persisted');
      assert.deepEqual((await saved(record.id)).delegatedDecision,record.delegatedDecision);
      notices.push(['requester',record.id]);
      assert.deepEqual((await saved(record.id)).agreement,initial[record.id].agreement);
      return record.id !== 'SSL-LOST';
    },
    notifyOfficers:async record=>{notices.push(['officers',record.id]);},
    notifySecretaryAttestation:async record=>{notices.push(['secretary',record.id]);return false;},
  }));
  portal=await listener(portalApp);

  const app=express();
  installAssistantGateway(app,{expectedOrigin:()=>dashboard.url});
  mountBuildingStore(app,{secret});
  app.use(express.json());
  const requireAuth=(req,res,next)=>{
    if (req.assistant) return next();
    if (req.get('authorization')===`Bearer ${ownerSession}`) {
      req.user=owner;
      req.authRawToken=ownerSession;
      return next();
    }
    return res.status(401).json({error:'Synthetic authentication required'});
  };
  const requireOwner=(req,res,next)=>req.user?.role==='owner'?next():res.status(403).json({error:'Owner required'});
  mountAssistantRoutes(app,{requireAuth,requireOwner});
  mountBuildingCalendar(app,{
    requireAuth,delegatedDecisionSecret:secret,
    sendBuildingEmail:async()=>assert.fail('No external email from synthetic connector test'),
    fetcher:async (destination,init)=>{
      const url = new URL(destination);
      assert.equal(url.origin,'https://request.stonesquare22pha.org');
      if(url.pathname==='/api/calendar') return Response.json({busy:[],gcalConnected:true});
      assert.equal(url.pathname,'/api/reservation');
      assert.equal(init.method,'POST');
      assert.equal(init.redirect,'error');
      assert.equal(url.searchParams.get('dashboard'),'1');
      assert.equal(url.searchParams.get('delegatedAgreement'),'1');
      assert.equal(url.searchParams.size,3);
      const id=url.searchParams.get('decide');
      const headers=new Headers(init.headers);
      const incoming=JSON.parse(init.body);
      assert.equal(headers.has('authorization'),false);
      assert.equal(headers.has('cookie'),false);
      assert.equal(headers.has('x-lodge-token'),false);
      assert.deepEqual(Object.keys(incoming).sort(),['agreementDigest','decision','delegation','note','revision']);
      assert.deepEqual(Object.keys(incoming.delegation).sort(),['executionId','expiresAt','ownerUserId']);
      assert.equal(incoming.delegation.ownerUserId,ownerId);
      assert(Date.parse(incoming.delegation.expiresAt)>Date.now());
      assert(Date.parse(incoming.delegation.expiresAt)<=Date.now()+30_000);
      const want=crypto.createHmac('sha256',secret).update(JSON.stringify([
        'ss22-building-agreement-v1',id,incoming.delegation.executionId,ownerId,
        incoming.delegation.expiresAt,incoming.revision,incoming.decision,incoming.note,incoming.agreementDigest,
      ])).digest('hex');
      assert.equal(headers.get('x-ss22-building-proof'),want);
      assert(!init.body.includes(syntheticSignature.toString('base64')));
      assert(!init.body.includes(museToken));
      assert(!init.body.includes(ownerSession));
      assert(!init.body.includes(agreement.ip));
      assert(!init.body.includes(agreement.signedBy));
      assert(!init.body.includes(agreement.signedAt));
      forwardObservations.push({id,url:`${portal.url}${url.pathname}${url.search}`,headers,body:init.body});
      if(id==='SSL-RACE') {
        const raw=(await configuredStore.command(['GET','resv:all'])).result;
        const records=JSON.parse(raw);
        records.find(x=>x.id===id).agreement.signedBy='Changed while crossing the bridge';
        raceMutation=(await configuredStore.command(['EVAL',BUILDING_CAS,1,'resv:all',raw,JSON.stringify(records)])).result;
      }
      const response=await fetch(portal.url+url.pathname+url.search,init);
      if(id==='SSL-LOST') {
        // Drop the successful reply only after the real portal operation ends.
        assert.equal(response.status,200);
        await response.arrayBuffer();
        throw new Error('Synthetic response lost after portal committed');
      }
      return response;
    },
  });
  // Register the connector route before error middleware, on the bound app.
  dashboard=await listener(app);
  mountAssistantMcp(app,{requireAuth,port:dashboard.server.address().port});
  app.use(handleError);
  const api=async(path,init={})=>{
    const response=await fetch(dashboard.url+path,init);
    return {status:response.status,data:await response.json()};
  };
  const tool=async(name,args,token=museToken)=>{
    const response=await api('/api/assistant/mcp',bind(token,json({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})));
    assert.equal(response.status,200,JSON.stringify(response.data));
    assert(response.data.result,JSON.stringify(response.data));
    return response.data.result;
  };
  const value=result=>{
    assert(!result.isError,JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  const prepare=async(id,key,body)=>value(await tool('request_action',proposed(id,key,body))).request;
  const instruction=(proposal,override={})=>({
    requestId:proposal.id,fingerprint:proposal.fingerprint,
    instruction:`Execute the exact synthetic decision for ${proposal.path} with the reviewed note.`,
    instructionReference:'synthetic-exact-owner-instruction', ...override,
  });
  const authorize=async proposal=>value(await tool('authorize_instruction',instruction(proposal))).request;
  const receipt=async(proposal,status)=>{
    let row;
    for(let i=0;i<70;i++){
      row=value(await tool('requests',{requestId:proposal.id})).request;
      if(row.status!=='executing') break;
      await delay(20);
    }
    assert.equal(row.status,status,JSON.stringify(row.receipt));
    return row.receipt;
  };

  const workspace=value(await tool('workspace',{}));
  assert(workspace.assistant.permissions.includes(grant));
  assert.equal(workspace.workflows.find(x=>x.id===grant).operations[0].executionRoute,'instructed_connector');
  const review=async id=>value(await tool('read',{path:`/api/building/requests/${id}/review`}));
  const eligible=await review('SSL-ALLOW');
  const projection=eligible.decisionAccess.standardAgreementApproval;
  assert.equal(projection.actionId,grant);
  assert.equal(projection.path,decisionPath('SSL-ALLOW'));
  assert.equal(projection.revision,bodyFor('SSL-ALLOW').revision);
  assert.equal(projection.agreementDigest,bodyFor('SSL-ALLOW').agreementDigest);
  assert.equal(projection.agreementVersion,agreement.version);
  assert.equal(eligible.decisionAccess.ordinaryDecision,null);
  for(const value of [agreement.ip,agreement.signedBy,agreement.signedAt])assert(!JSON.stringify(eligible).includes(value));
  const rejectedIds=['SSL-GAPZ','SSL-OWNER','SSL-PRIVATE','SSL-UNSIGNED','SSL-WRONG-VERSION','SSL-BAD-TIME','SSL-EXTRA-FIELD','SSL-SETTLED'];
  for(const id of rejectedIds){
    assert.equal((await review(id)).decisionAccess.standardAgreementApproval,null,id);
    assert((await tool('request_action',proposed(id,`reject-${id}`))).isError,id);
    assert.deepEqual(await saved(id),initial[id]);
  }
  assert.equal((await api(decisionPath('SSL-ALLOW'),bind(ownerSession,json(bodyFor('SSL-ALLOW'))))).status,403,
    'A human session cannot call the delegated-only action');
  assert.equal((await api('/api/building/requests/SSL-ALLOW/decision',bind(museToken,json(bodyFor('SSL-ALLOW'))))).status,403,
    'A Muse credential cannot use the owner action');
  for(const [key,patch] of Object.entries({
    'reject-signature':{signatureData:'no'},'reject-wrong-hash':{agreementDigest:'0'.repeat(64)},
    'reject-denial':{decision:'denied',note:'Explicit denial is not approval'},
    'reject-stale-revision':{revision:'0'.repeat(64)},
  })){
    assert((await tool('request_action',proposed('SSL-ALLOW',key,{...bodyFor('SSL-ALLOW'),...patch}))).isError,key);
  }
  assert.equal(forwardObservations.length,0,'Rejected and read-only operations never forward a decision');

  const approval=await prepare('SSL-ALLOW','standard-muse-approval',bodyFor('SSL-ALLOW','Approve the existing requester acceptance.'));
  assert.equal(approval.status,'pending');
  assert((await tool('execute',{requestId:approval.id})).isError,'A proposal alone cannot execute');
  assert((await tool('authorize_instruction',instruction(approval,{fingerprint:'0'.repeat(64)}))).isError);
  assert.equal((await api(`/api/assistant/requests/${approval.id}/decision`,bind(ownerSession,json({decision:'approve',fingerprint:approval.fingerprint})))).status,403,
    'Generic owner approval cannot substitute for the exact instruction');
  assert.equal((await authorize(approval)).authorization.source,'owner_delegation');
  for (const mutation of [{note:'Changed note.'},{agreementDigest:'f'.repeat(64)}]){
    assert.equal((await api(approval.path,bind(museToken,{
      ...json({...approval.body,...mutation}),
      headers:{...json({}).headers,'X-Assistant-Request-Id':approval.id,'Idempotency-Key':approval.id},
    }))).status,409,'The exact authorized payload cannot change');
  }
  const execution=value(await tool('execute',{requestId:approval.id}));
  const approved=await saved('SSL-ALLOW');
  assert.equal(execution.id,'SSL-ALLOW');
  assert.equal(execution.status,'approved');
  assert.equal(execution.requesterNotified,true);
  assert.equal(execution.agreementPreserved,true);
  assert.equal(execution.revision,revision(approved));
  const success=await receipt(approval,'completed');
  assert.equal(success.actorType,'assistant');
  assert.equal(success.assistantId,service.id);
  assert.equal(success.ownerUserId,ownerId);
  assert.equal(success.recordId,'SSL-ALLOW');
  assert.equal(success.automaticRetryAllowed,false);
  assert.equal(approved.decidedByRole,'assistant');
  assert.deepEqual(approved.delegatedDecision,{executionId:success.executionId,ownerUserId:ownerId});
  assert.equal(JSON.stringify(approved.agreement),JSON.stringify(initial['SSL-ALLOW'].agreement));
  assert.equal(approved.agreement.lodgeSignature,undefined);
  assert.equal(approved.agreement.secretaryAttestation,undefined);
  const approvedReview=await review('SSL-ALLOW');
  assert.equal(approvedReview.request.delegatedDecisionExecutionId,success.executionId);
  assert.equal(approvedReview.request.status,'approved');
  assert.equal(approvedReview.decisionAccess.standardAgreementApproval,null);
  assert((await tool('execute',{requestId:approval.id})).isError,'A completed instruction cannot repeat');
  const first=forwardObservations.find(x=>x.id==='SSL-ALLOW');
  assert.equal((await fetch(first.url,{method:'POST',headers:first.headers,body:first.body})).status,409,
    'A replay at the portal cannot send a second notification');
  const oldDomain=new Headers(first.headers);
  const sent=JSON.parse(first.body);
  oldDomain.set('x-ss22-building-proof',crypto.createHmac('sha256',secret).update(JSON.stringify([
    'ss22-building-decision-v1','SSL-ALLOW',sent.delegation.executionId,ownerId,
    sent.delegation.expiresAt,sent.revision,sent.decision,sent.note,sent.agreementDigest,
  ])).digest('hex'));
  assert.equal((await fetch(first.url,{method:'POST',headers:oldDomain,body:first.body})).status,401,'Different proof domains are not interchangeable');
  assert.equal(forwardObservations.filter(x=>x.id==='SSL-ALLOW').length,1);
  assert.deepEqual(notices.filter(([,id])=>id==='SSL-ALLOW'),[['requester','SSL-ALLOW'],['officers','SSL-ALLOW']]);
  const audit=await dbGet("SELECT * FROM audit_events WHERE action='building_request_decided' AND assistant_request_id=?",[approval.id]);
  assert.equal(audit.actor_type,'assistant');
  assert.equal(audit.actor_id,service.id);
  assert.equal(audit.on_behalf_of_user_id,ownerId);
  assert.deepEqual(JSON.parse(audit.details_json),{
    id:'SSL-ALLOW',decision:'approved',delegatedExecutionId:success.executionId,
    agreementDigest:approval.body.agreementDigest,agreementPreserved:true,
  });

  const stale=await prepare('SSL-STALE','standard-muse-stale');
  await authorize(stale);
  {
    const raw=(await configuredStore.command(['GET','resv:all'])).result;
    const changed=JSON.parse(raw);
    changed.find(x=>x.id==='SSL-STALE').agreement.clientClaimedAt='2026-12-06T12:01:00.000Z';
    assert.equal((await configuredStore.command(['EVAL',BUILDING_CAS,1,'resv:all',raw,JSON.stringify(changed)])).result,1);
  }
  assert((await tool('execute',{requestId:stale.id})).isError,'Changed acceptance blocks authorization execution');
  assert(!forwardObservations.some(x=>x.id==='SSL-STALE'));

  const race=await prepare('SSL-RACE','standard-muse-race');
  await authorize(race);
  assert((await tool('execute',{requestId:race.id})).isError,'The portal independently checks acceptance when the request crosses the bridge');
  assert.equal(raceMutation,1);
  await receipt(race,'uncertain');
  assert.equal((await saved('SSL-RACE')).status,'pending');
  assert(!notices.some(([,id])=>id==='SSL-RACE'));

  const lost=await prepare('SSL-LOST','standard-muse-lost');
  await authorize(lost);
  assert((await tool('execute',{requestId:lost.id})).isError,'A lost reply is not marked complete');
  const uncertain=await receipt(lost,'uncertain');
  assert.equal(uncertain.automaticRetryAllowed,false);
  assert((await tool('execute',{requestId:lost.id})).isError);
  assert.equal(forwardObservations.filter(x=>x.id==='SSL-LOST').length,1);
  const lostReview=(await review('SSL-LOST')).request;
  assert.equal(lostReview.status,'approved');
  assert.equal(lostReview.delegatedDecisionExecutionId,uncertain.executionId);
  assert.equal((await saved('SSL-LOST')).requesterNotified,false,'Requester outcome is separate from durable approval');
  assert.equal(JSON.stringify((await saved('SSL-LOST')).agreement),JSON.stringify(initial['SSL-LOST'].agreement));
  assert.deepEqual(notices.filter(([,id])=>id==='SSL-LOST'),[['requester','SSL-LOST'],['officers','SSL-LOST']]);

  await createAssistantService({...cfg,commandExecution:false});
  assert((await tool('request_action',proposed('SSL-OFF','standard-policy-off'))).isError);
  await createAssistantService({...cfg,permissions:['building.view','building.decide-ordinary','calendar.view']});
  assert((await tool('request_action',proposed('SSL-OFF','standard-grant-absent'))).isError,
    'The ordinary Building grant cannot approve an electronically accepted agreement');
  assert(!forwardObservations.some(x=>x.id==='SSL-OFF'));
  assert(notices.every(([kind])=>kind==='requester'||kind==='officers'),
    'No intake, Secretary-attestation or authentication action is part of delegated approval');
  assert(storageFetches>0);
  for(const id of rejectedIds)assert.deepEqual(await saved(id),initial[id]);
  assert.equal((await dbAll("SELECT id FROM audit_events WHERE action='building_request_decided'")).length,1);
  assert.deepEqual(Buffer.from((await dbGet('SELECT signature_bytes FROM profile_signatures WHERE user_id=?',[ownerId])).signature_bytes),syntheticSignature);
  console.log('PASS: isolated standard-agreement connector, reservation portal and PGlite archive. Exact digests, retained acceptance bytes, private-data isolation, scope, grant and policy, audit, replay and lost response verified.');
} finally {
  if(dashboard) await shutdown(dashboard.server);
  if(portal) await shutdown(portal.server);
  await close();
}
