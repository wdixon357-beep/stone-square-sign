process.env.DATABASE_URL='';process.env.PGLITE_DIR='';process.env.NODE_ENV='test';
import assert from 'node:assert/strict';
import express from 'express';
const db=await import('../db.js');
const access=await import('../assistant-access.js');
const {ASSISTANT_CAPABILITIES,describeAssistantWorkflows,supportedAssistantSignatures}=await import('../assistant-actions.js');
const {installAssistantGateway}=await import('../assistant-gateway.js');
const personalOwnerInterfaceActions=[
  'building.request','building.decide','candidates.view','signature.manage','settings.manage',
  'owner.record-approval','owner.proposals-decide','owner.minutes-lodge-approval',
  'owner.building-file','owner.building-agreement','owner.report-signature',
];
assert.deepEqual([...supportedAssistantSignatures].sort(),[
  'documents.sign','owner.dispensation-sign','owner.minutes-master','owner.minutes-preparer','owner.treasury-attest',
]);
const expectedPersonal=[...personalOwnerInterfaceActions,...supportedAssistantSignatures].sort();
assert.deepEqual(ASSISTANT_CAPABILITIES.filter(item=>item.mode==='personal').map(item=>item.id).sort(),expectedPersonal);
const catalog=options=>describeAssistantWorkflows({ownerRole:'owner',enabled:true,permissions:['calendar.view','calendar.manage'],...options});
const operation=(list,id)=>list.find(item=>item.id===id).operations[0];
const instructed=catalog({commandExecution:true,signatureExecution:true});
for(const id of personalOwnerInterfaceActions){
  for(const op of instructed.find(item=>item.id===id).operations){
    assert.equal(op.executionRoute,'owner_native_review',id);
    assert.equal(op.ownerInterfaceRoute.access,'owner_native_review',id);
    assert.equal(op.ownerInterfaceRoute.authorization,'required_owner_confirmation',id);
    assert.equal(op.ownerInterfaceRoute.sessionVerification,'required_at_execution',id);
    assert.equal(op.mode,'personal',id);
  }
}
for(const id of supportedAssistantSignatures){
  assert.equal(operation(instructed,id).executionRoute,'instructed_connector',id);
  assert.equal(operation(instructed,id).access,'exact_signature_instruction',id);
  assert.equal(operation(catalog({signatureExecution:false}),id).executionRoute,'owner_signature_confirmation',id);
  assert.equal(operation(catalog({signatureExecution:false}),id).access,'owner_signature_confirmation',id);
}
const tracker=operation(instructed,'candidates.edit');
assert.equal(tracker.mode,'unavailable');assert.equal(tracker.access,'unavailable');
assert.equal(tracker.executionRoute,'owner_interface_on_instruction');assert.equal(tracker.ownerInterfaceRoute.surface,'candidate_tracker');
for(const id of ['proposals.create','owner.correspondence-sign','owner.building-attest']){
  for(const op of instructed.find(item=>item.id===id).operations){
    assert.equal(op.executionRoute,'outside_owner_authority',id);assert.equal(op.ownerInterfaceRoute.access,'outside_owner_authority',id);
    assert.equal(op.mode,'unavailable',id);
  }
}
assert.equal(operation(instructed,'calendar.view').executionRoute,'direct_connector');
assert.equal(operation(instructed,'calendar.manage').executionRoute,'instructed_connector');
assert.equal(operation(catalog({commandExecution:false}),'calendar.manage').access,'owner_approval');
assert.equal(operation(catalog({commandExecution:false}),'calendar.manage').executionRoute,'owner_approval');
assert.equal(operation(catalog({permissions:[],commandExecution:true}),'calendar.manage').access,'grant_required');
assert.equal(operation(catalog({permissions:[],commandExecution:true}),'calendar.manage').executionRoute,'grant_required');
assert.deepEqual(operation(catalog({permissions:[],commandExecution:true}),'calendar.manage').ownerInterfaceRoute,{access:'grant_required'});
assert.equal(operation(catalog({permissions:[]}),'calendar.view').access,'grant_required');
assert.equal(operation(catalog({enabled:false,commandExecution:true,signatureExecution:true}),'owner.minutes-master').access,'connection_required');
assert.equal(operation(catalog({enabled:false,commandExecution:true,signatureExecution:true}),'owner.minutes-master').executionRoute,'connection_required');
assert.equal(operation(catalog({enabled:false}),'building.decide').ownerInterfaceRoute.access,'connection_required');
for(const stale of [{revokedAt:'2000-01-01T00:00:00Z'},{expiresAt:'2000-01-01T00:00:00Z'},{expiresAt:'invalid'},{hasToken:false}]){
  const op=operation(catalog({...stale,commandExecution:true,signatureExecution:true}),'owner.minutes-master');
  assert.equal(op.access,'connection_required');assert.equal(op.executionRoute,'connection_required');
  assert.equal(op.ownerInterfaceRoute.access,'connection_required');
}
for(const ownerRole of [null,'secretary','warden']){
  for(const item of catalog({ownerRole,commandExecution:true,signatureExecution:true}))for(const op of item.operations){
    assert.equal(op.executionRoute,'outside_owner_authority');assert.equal(op.ownerInterfaceRoute.access,'outside_owner_authority');
  }
}
await db.connect();
let server;
try {
  await db.initSchema();await access.initAssistantSchema();
  const createdAt=new Date().toISOString();
  const ownerId=(await db.dbRun('INSERT INTO users (email,password_hash,name,role,created_at) VALUES (?,?,?,?,?)',
    ['instruction-routes@example.invalid','synthetic','Synthetic Owner','owner',createdAt])).lastID;
  const owner=await db.dbGet('SELECT * FROM users WHERE id=?',[ownerId]);
  const app=express();
  installAssistantGateway(app,{expectedOrigin:()=>origin});
  app.use(express.json());
  const requireAuth=(req,res,next)=>{
    if(req.assistant)return next();
    if(req.headers.authorization==='Bearer synthetic-owner-session'){req.user=owner;return next();}
    res.status(401).json({error:'Authentication required.'});
  };
  const requireOwner=(req,res,next)=>req.user?.role==='owner'?next():res.status(403).json({error:'Owner required.'});
  access.mountAssistantRoutes(app,{requireAuth,requireOwner});
  app.use((error,_req,res,_next)=>res.status(error.statusCode||500).json({error:error.message}));
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const call=async(path,{token='synthetic-owner-session',method='GET',body}={})=>{
    const response=await fetch(origin+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,data:await response.json()};
  };
  let saved=await call('/api/assistant/access',{method:'PUT',body:{name:'Synthetic Muse',permissions:['calendar.manage'],enabled:true,expiresInDays:7}});
  assert.equal(saved.status,200);assert.equal(saved.data.assistant.commandExecution,false);assert.equal(saved.data.assistant.signatureExecution,false);
  const issued=await call('/api/assistant/access/token',{method:'POST',body:{}});assert.equal(issued.status,200);
  const token=issued.data.token;
  assert.equal((await call('/api/assistant/access',{token,method:'PUT',body:{commandExecution:true,signatureExecution:true}})).status,403);
  assert.equal((await call('/api/assistant/requests/unknown/instruction',{method:'POST',body:{fingerprint:'fake',instruction:'Synthetic instruction'}})).status,403);
  saved=await call('/api/assistant/access',{method:'PUT',body:{name:'Synthetic Muse',permissions:['calendar.manage'],commandExecution:true,signatureExecution:true}});
  assert.equal(saved.status,200);assert.equal(saved.data.assistant.commandExecution,true);assert.equal(saved.data.assistant.signatureExecution,true);
  const me=await call('/api/assistant/me',{token});
  assert.equal(me.status,200);assert.equal(me.data.assistant.commandExecution,true);assert.equal(me.data.assistant.signatureExecution,true);
  assert.match(me.data.instructions.commandInstructions,/owner delegation/);
  assert.equal(me.data.instructions.commandTools.includes('authorize_instruction'),true);
  assert.equal(operation(me.data.workflows,'building.decide').executionRoute,'owner_native_review');
  assert.equal(operation(me.data.workflows,'owner.minutes-master').executionRoute,'instructed_connector');
  assert.equal(operation(me.data.workflows,'candidates.edit').ownerInterfaceRoute.surface,'candidate_tracker');
  assert.match(me.data.instructions.ownerInterfaceActions,/already authenticated owner Dashboard/);
  assert.match(me.data.instructions.ownerInterfaceActions,/explicit instruction/);
  assert.match(me.data.instructions.ownerInterfaceActions,/current record, revision/);
  assert.match(me.data.instructions.ownerInterfaceActions,/does not prove a current browser login/);
  assert.match(me.data.instructions.ownerInterfaceActions,/never authorizes an automatic identity switch or browser fallback/);
  assert.match(me.data.instructions.ownerInterfaceActions,/Preserve policy-off approval and confirmation requirements/);
  assert(!JSON.stringify(me.data).includes('own review and tap'));
  assert(!JSON.stringify(me.data).includes('hasFullAccess'));
  assert(!JSON.stringify(me.data).includes('ownerInterfaceAuthenticated'));
  const proposal=await call('/api/assistant/requests',{token,method:'POST',body:{actionId:'calendar.manage',method:'POST',path:'/api/lodge-calendar',
    body:{title:'Synthetic event only'},requestKey:'route-instruction-001'}});
  assert.equal(proposal.status,201,JSON.stringify(proposal.data));
  const request=proposal.data.request;
  assert.equal((await call(`/api/assistant/requests/${request.id}/instruction`,{token,method:'POST',body:{fingerprint:request.fingerprint,instruction:'Create the synthetic event.',consent:true}})).status,400);
  const instructed=await call(`/api/assistant/requests/${request.id}/instruction`,{token,method:'POST',body:{fingerprint:request.fingerprint,instruction:'Create the synthetic event.'}});
  assert.equal(instructed.status,200,JSON.stringify(instructed.data));assert.equal(instructed.data.request.status,'authorized');
  assert.equal(instructed.data.request.authorization.source,'owner_delegation');assert.equal(instructed.data.request.authorization.actorType,'assistant');
  assert.equal(instructed.data.request.authorization.independentlyVerifiedHumanInstruction,false);
  assert.equal((await call(`/api/assistant/requests/${request.id}/decision`,{token,method:'POST',body:{decision:'approve',fingerprint:request.fingerprint}})).status,403);
  console.log('PASS: owner-only delegation settings, assistant-only instruction relay, exact endpoint fields, unchanged personal decision boundary and truthful workspace metadata.');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await db.close();}
