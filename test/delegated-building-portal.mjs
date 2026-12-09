import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dashboardBuilding } from '../portal-maintenance/api/_dashboard-building.js';

const secret='local synthetic bridge secret only for tests';
const start=Date.parse('2026-12-09T16:30:00.000Z');
const executeId='00112233-4455-6677-8899-aabbccddeeff';
const pending=(id='SSL-SYNTHETIC-A', fields={})=>({
 id,org:'Mina Temple No. 68',name:'Synthetic Booker',contact:'test@example.invalid',
 status:'pending',note:'',agreement:null,date:'2026-12-31',start:'15:00',end:'16:00',...fields,
});
const hash=record=>crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
const signed=(record, overrides={}, request={})=>{
 const body={decision:'approved',revision:hash(record),note:'Synthetic instruction.',
  delegation:{executionId:executeId,ownerUserId:808,expiresAt:new Date(start+55_000).toISOString()},...overrides};
 const query={dashboard:'1',delegatedDecision:'1',decide:record.id,...request.query};
 const {decision,note,revision,delegation:{executionId,ownerUserId,expiresAt}}=body;
 const proof=crypto.createHmac('sha256',secret).update(JSON.stringify([
  'ss22-building-decision-v1',query.decide,executionId,ownerUserId,expiresAt,revision,decision,note,
 ])).digest('hex');
 return {method:'POST',query,body,headers:{'x-ss22-building-proof':proof,...request.headers},...Object.fromEntries(
  Object.entries(request).filter(([key])=>!['query','headers'].includes(key)))};
};
const harness=(records,extra={})=>{
 let archive=JSON.stringify(records),reads=0,writes=0,requester=0,officers=0,secretary=0,humanAuth=0;
 const options={
  delegationSecret:secret,delegationBackend:'sign-postgres',now:()=>start,hasStore:()=>true,
  redis:async args=>{
   if(args[0]==='GET'){reads++;return {result:archive};}
   assert.equal(args[0],'EVAL');assert.equal(args[3],'resv:all');assert.equal(args.length,6);
   if(args[4]!==archive)return {result:0};
   archive=args[5];writes++;
   return {result:1};
  },
  notifyRequester:async()=>{requester++;return true;},
  notifyOfficers:async()=>{officers++;return true;},
  notifySecretaryAttestation:async()=>{secretary++;return true;},
  fetcher:async()=>{humanAuth++;return {ok:true,json:async()=>({user:{role:'owner'}})};},
  ...extra,
 };
 const call=async (req)=>{
  let payload;
  await dashboardBuilding(req,{status(code){return {json(body){payload={code,body};return payload;}};}},options);
  assert(payload,'Handler returned a response.');
  return payload;
 };
 const counts=()=>({reads,writes,requester,officers,secretary,humanAuth});
 const inspect=()=>JSON.parse(archive);
 return {call,counts,inspect};
};

{
 const record=pending(),other=pending('SSL-SYNTHETIC-B');
 const h=harness([record,other]);
 const started=signed(record);
 const {code,body}=await h.call(started);
 assert.equal(code,200);
 assert.equal(body.request.status,'approved');
 assert.equal(body.request.note,'Synthetic instruction.');
 assert.equal(body.request.decidedBy,'Muse, on the Worshipful Master’s instruction');
 assert.equal(body.request.requesterNotified,true);
 assert.deepEqual(body.delegatedDecision,{executionId:executeId,ownerUserId:808});
 assert.equal(body.request.delegatedDecision,undefined,'No marker in general request projection.');
 assert.deepEqual(h.inspect()[0].delegatedDecision,body.delegatedDecision);
 assert.equal(h.inspect()[0].decidedByRole,'assistant');
 assert.equal(h.inspect()[0].agreement,null);
 assert.equal(h.inspect()[0].requesterNotified,true);
 assert.deepEqual(h.inspect()[1],other);
 assert.deepEqual(h.counts(),{reads:2,writes:2,requester:1,officers:1,secretary:0,humanAuth:0});
 assert.equal((await h.call(started)).code,409,'Same fingerprint cannot replay.');
 assert.equal((await h.call(signed(h.inspect()[0]))).code,409,'Fresh revision cannot rewrite a delegated decision.');
 assert.equal((await h.call(signed(other))).code,409,'The durable execution marker cannot be reused across records.');
 assert.equal((await h.call({
  method:'POST',query:{dashboard:'1',decide:record.id},headers:{authorization:`Bearer ${'1'.repeat(64)}`},
  body:{revision:hash(h.inspect()[0]),decision:'denied',note:'Attempted rewrite.'},
 })).code,409,'Human path cannot overwrite or inherit a delegated marker.');
 assert.equal(h.counts().requester,1);assert.equal(h.counts().officers,1);
 assert.equal(h.counts().writes,2);
}
{
 const record=pending(),h=harness([record]);
 const result=await h.call(signed(record,{decision:'denied',note:'Synthetic decline reason.'}));
 assert.equal(result.code,200);assert.equal(h.inspect()[0].status,'denied');
 assert.equal(h.counts().requester,1);assert.equal(h.counts().officers,1);
}
{
 const record=pending();
 const bad=[
  [signed(record,{decision:'denied',note:'   '}),400],
  [signed(record,{note:' No unrequested normalization. '}),400],
  [signed(record,{signatureData:'must not be accepted'}),400],
  [signed(record,{authorization:{record:'must not be accepted'}}),400],
  [signed(record,{}, {headers:{authorization:`Bearer ${'1'.repeat(64)}`}}),400],
  [signed(record,{}, {headers:{'x-ss22-building-proof':'f'.repeat(64)}}),401],
  [signed(record,{}, {query:{list:''}}),400],
  [signed(record,{}, {query:{decide:[record.id]}}),400],
  [signed(record,{}, {query:{decide:record.id.toLowerCase()}}),400],
  [signed(record,{}, {method:'GET'}),400],
  [signed(record,{delegation:{executionId:executeId,ownerUserId:1.5,expiresAt:new Date(start+1).toISOString()}}),400],
  [signed(record,{delegation:{executionId:executeId,ownerUserId:808,expiresAt:new Date(start).toISOString()}}),401],
  [signed(record,{delegation:{executionId:executeId,ownerUserId:808,expiresAt:new Date(start+60_001).toISOString()}}),401],
  [signed(record,{revision:'a'.repeat(64)}),409],
 ];
 for(const [req,code] of bad){
  const h=harness([record]);
  assert.equal((await h.call(req)).code,code);
  if(code!==409)assert.equal(h.counts().reads,0,'Structural/auth failure must not read the archive.');
  assert.deepEqual(h.inspect(),[record]);assert.equal(h.counts().writes,0);assert.equal(h.counts().requester,0);
 }
 for(const tamper of [
  req=>{req.body.note+='!';},
  req=>{req.body.decision='denied';},
  req=>{req.body.revision='b'.repeat(64);},
  req=>{req.body.delegation.ownerUserId=807;},
  req=>{req.body.delegation.executionId='00112233-4455-6677-8899-aabbccddeeff'.replace('00','aa');},
  req=>{req.body.delegation.expiresAt=new Date(start+17_000).toISOString();},
  req=>{req.query.decide='SSL-SYNTHETIC-B';},
 ]){
  const h=harness([record,pending('SSL-SYNTHETIC-B')]),req=signed(record);tamper(req);
  assert.equal((await h.call(req)).code,401);assert.equal(h.counts().reads,0);assert.equal(h.counts().writes,0);
 }
 const missingProof=signed(record);delete missingProof.headers['x-ss22-building-proof'];
 const h=harness([record]);assert.equal((await h.call(missingProof)).code,401);
 for(const configuration of [{delegationBackend:'redis'},{delegationBackend:undefined},{delegationSecret:''}]){
  const closed=harness([record],configuration);
  assert.equal((await closed.call(signed(record))).code,503);
  assert.deepEqual(closed.counts(),{reads:0,writes:0,requester:0,officers:0,secretary:0,humanAuth:0});
 }
}
{
 for(const fields of [
  {agreement:{version:'synthetic accepted document'}},{agreement:undefined},{decisionAudience:'owner'},
  {ownerOnly:true},{statusAccessHash:'private'},{requestGroupId:'private'},
  {org:'Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter'},
 ]){
  const record=pending('SSL-PRIVATE',fields),h=harness([record]);
  for(const decision of ['approved','denied']){
   assert.equal((await h.call(signed(record,{decision,note:'Synthetic note.'}))).code,403);
   assert.equal(h.counts().writes,0);assert.equal(h.counts().requester,0);assert.equal(h.counts().secretary,0);
  }
 }
 const closed=pending('SSL-CLOSED',{status:'approved'}),h=harness([closed]);
 assert.equal((await h.call(signed(closed))).code,409);assert.equal(h.counts().writes,0);
}
{
 const record=pending();
 const lost=harness([record],{
  redis:async args=>({result:args[0]==='GET'?JSON.stringify([record]):0}),
 });
 assert.equal((await lost.call(signed(record))).code,409);
 assert.equal(lost.counts().requester,0);assert.equal(lost.counts().officers,0);
 const same=harness([record]);
 const [a,b]=await Promise.all([same.call(signed(record)),same.call(signed(record))]);
 assert.deepEqual([a.code,b.code].sort(),[200,409]);assert.equal(same.counts().requester,1);assert.equal(same.counts().officers,1);
 let clocks=0;
 const expired=harness([record],{now:()=>clocks++?start+55_000:start});
 assert.equal((await expired.call(signed(record))).code,401,'Expiry crossed during archive read stops the CAS.');
 assert.equal(expired.counts().writes,0);
}
{
 const record=pending(),h=harness([record],{notifyRequester:async()=>{throw new Error('Synthetic mail unavailable');}});
 const result=await h.call(signed(record));
 assert.equal(result.code,200);assert.equal(result.body.request.requesterNotified,false);
 assert.equal(h.inspect()[0].status,'approved');assert.equal(h.inspect()[0].delegatedDecision.executionId,executeId);
 assert.equal((await h.call(signed(record))).code,409);
 assert.equal(h.counts().officers,1);
}
{
 const record=pending(),h=harness([record]);
 const req={method:'POST',query:{dashboard:'1',decide:record.id},headers:{authorization:`Bearer ${'1'.repeat(64)}`},
  body:{revision:hash(record),decision:'approved',note:'Existing human path.'}};
 const result=await h.call(req);
 assert.equal(result.code,200);assert.equal(result.body.delegatedDecision,undefined);assert.equal(h.inspect()[0].decidedByRole,'wm');
 assert.equal(h.inspect()[0].delegatedDecision,undefined);assert.equal(h.counts().humanAuth,1);
}

console.log('Passed isolated delegated Buildings portal checks for exact body, signed expiry, CAS/receipt, replay, no-agreement scope, and human compatibility.');
