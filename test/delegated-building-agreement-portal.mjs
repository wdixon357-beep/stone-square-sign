import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dashboardBuilding } from '../portal-maintenance/api/_dashboard-building.js';

const secret='synthetic standard agreement bridge only';
const at=Date.parse('2026-12-09T17:45:00.000Z');
const id='00112233-4455-6677-8899-aabbccddeeff';
const reviewer={executionId:id,ownerUserId:108,expiresAt:new Date(at+30_000).toISOString()};
const digest=o=>crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const agreement={version:'2026-08-v1',signedBy:'Synthetic Booker',signedAt:'2026-12-08T10:00:00.000Z',
 clientClaimedAt:'2026-12-08T10:00:00.000Z',ip:'192.0.2.77'};
const record=(patch={})=>({
 id:'SSL-CANDIDATE',org:'Synthetic Visiting Lodge',name:'Synthetic Booker',contact:'test@example.invalid',
 date:'2026-12-31',start:'15:00',end:'16:00',status:'pending',note:'',agreement:structuredClone(agreement),...patch,
});
function signed(row, overrides={}, queryOverrides={}, version='ss22-building-agreement-v1'){
 const query={dashboard:'1',delegatedAgreement:'1',decide:row.id,...queryOverrides};
 const body={decision:'approved',note:'Explicit synthetic owner instruction.',revision:digest(row),agreementDigest:digest(row.agreement??null),delegation:{...reviewer},...overrides};
 const {executionId,ownerUserId,expiresAt}=body.delegation;
 const auth=[version,query.decide,executionId,ownerUserId,expiresAt,body.revision,body.decision,body.note];
 if(version==='ss22-building-agreement-v1')auth.push(body.agreementDigest);
 return {method:'POST',query,body,headers:{'x-ss22-building-proof':crypto.createHmac('sha256',secret).update(JSON.stringify(auth)).digest('hex')}};
}
function harness(rows,extra={}){
 let archive=JSON.stringify(rows),reads=0,writes=0,requester=0,officers=0,secretary=0,human=0;
 const decode=()=>JSON.parse(archive);
 const options={
  delegationSecret:secret,delegationBackend:'sign-postgres',now:()=>at,hasStore:()=>true,
  redis:async args=>{
   if(args[0]==='GET'){reads++;return{result:archive};}
   assert.equal(args[0],'EVAL');assert.equal(args[3],'resv:all');assert.equal(args.length,6);
   if(args[4]!==archive)return{result:0};
   archive=args[5];writes++;
   return{result:1};
  },
  notifyRequester:async()=>{requester++;assert.equal(decode()[0].status,'approved');return true;},
  notifyOfficers:async()=>{officers++;return true;},
  notifySecretaryAttestation:async()=>{secretary++;return true;},
  fetcher:async()=>{human++;return {ok:true,json:async()=>({user:{role:'owner'}})};},
  ...extra,
 };
 return {
  call:async req=>{
   let outcome;
   await dashboardBuilding(req,{status(code){return{json(body){outcome={code,body};return outcome;}};}},options);
   assert(outcome);
   return outcome;
  },
  inspect:decode,
  counts:()=>({reads,writes,requester,officers,secretary,human}),
 };
}

{
 const a=record(),b=record({id:'SSL-ANOTHER'}), h=harness([a,b]);
 const req=signed(a),reply=await h.call(req);
 assert.equal(reply.code,200);
 assert.equal(reply.body.request.status,'approved');
 assert.equal(reply.body.request.note,req.body.note);
 assert.equal(reply.body.request.requesterNotified,true);
 assert.equal(reply.body.request.decidedBy,'Muse, on the Worshipful Master’s instruction');
 assert.deepEqual(reply.body.delegatedDecision,{executionId:id,ownerUserId:108});
 assert.equal(reply.body.request.delegatedDecision,undefined);
 assert.equal(reply.body.request.signatureData,undefined);
 assert.equal(reply.body.request.agreement,undefined);
 assert(!JSON.stringify(reply).includes(agreement.ip));
 assert.deepEqual(h.inspect()[0].agreement,a.agreement,'Original submitted agreement content stays exact.');
 assert.deepEqual(h.inspect()[1],b);
 assert.deepEqual(h.counts(),{reads:2,writes:2,requester:1,officers:1,secretary:0,human:0});
 assert.equal((await h.call(req)).code,409);
 assert.equal((await h.call(signed(h.inspect()[0]))).code,409);
 assert.equal((await h.call(signed(b))).code,409);
 const human=signed(h.inspect()[0]);
 human.query={dashboard:'1',decide:a.id};human.headers={authorization:`Bearer ${'1'.repeat(64)}`};
 assert.equal((await h.call(human)).code,409);
 assert.equal(h.counts().requester,1);
}
{
 const minimal=record({agreement:{version:agreement.version,signedBy:agreement.signedBy,signedAt:agreement.signedAt}});
 assert.equal((await harness([minimal]).call(signed(minimal))).code,200);
 const a=record(),h=harness([a]);
 const raw=signed(a,{}, {delegatedDecision:'1'});
 assert.equal((await h.call(raw)).code,400);
 const old=signed(a,{}, {},'ss22-building-decision-v1');
 assert.equal((await h.call(old)).code,401,'Old domain cannot authorize agreement route.');
 const operator=signed(a);operator.headers.authorization=`Bearer ${'1'.repeat(64)}`;
 assert.equal((await h.call(operator)).code,400);
 const invalid=[
  [signed(a,{decision:'denied'}),400],
  [signed(a,{note:' no implicit trimming '}),400],
  [signed(a,{agreementDigest:'0'.repeat(63)}),400],
  [signed(a,{signatureData:'not accepted'}),400],
  [signed(a,{authorization:{record:'not accepted'}}),400],
  [signed(a,{agreement:{...agreement}}),400],
  [signed(a,{}, {attest:a.id}),400],
  [signed(a,{}, {decide:a.id.toLowerCase()}),400],
  [signed(a,{delegation:{...reviewer,expiresAt:new Date(at).toISOString()}}),401],
  [signed(a,{delegation:{...reviewer,expiresAt:new Date(at+60_001).toISOString()}}),401],
 ];
 for(const [r,code] of invalid)assert.equal((await h.call(r)).code,code);
 for(const change of [
  r=>{r.query.decide='SSL-OTHER';},
  r=>{r.body.note+=' changed';},
  r=>{r.body.agreementDigest='1'.repeat(64);},
  r=>{r.body.revision='2'.repeat(64);},
  r=>{r.body.delegation.ownerUserId++;},
  r=>{r.body.delegation.expiresAt=new Date(at+11_000).toISOString();},
  r=>{r.body.delegation.executionId='cc112233-4455-6677-8899-aabbccddeeff';},
 ]){
  const r=signed(a);change(r);
  assert.equal((await h.call(r)).code,401);
 }
 assert.deepEqual(h.counts(),{reads:0,writes:0,requester:0,officers:0,secretary:0,human:0});
 assert.equal((await h.call(signed(a,{agreementDigest:'0'.repeat(64)}))).code,409);
 assert.equal((await h.call(signed(a,{revision:'0'.repeat(64)}))).code,409);
 assert.equal(h.counts().writes,0);
}
{
 for(const patch of [
  {agreement:null},{agreement:undefined},{agreement:[]},
  {agreement:{...agreement,accepted:true}},{agreement:{...agreement,lodgeSignature:{}}},
  {agreement:{...agreement,version:'unknown-v2'}},
  {agreement:{...agreement,signedBy:'unknown '}},
  {agreement:{...agreement,signedAt:'2026-02-31T10:00:00.000Z'}},
  {agreement:{...agreement,signedAt:'2026-12-08'}},
  {agreement:{...agreement,clientClaimedAt:'0'.repeat(41)}},
  {agreement:{...agreement,ip:'0'.repeat(61)}},
  {agreement:{...agreement,version:'mot-front-yard-2026-10-09-v1',accepted:true,scrolledToEnd:true,terms:['X']}},
  {org:'Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter'},
  {ownerOnly:true},{statusAccessHash:'private'},{requestGroupId:'private'},
  {decisionAudience:'owner'},
 ]){
  const a=record(patch),h=harness([a]);
  assert.equal((await h.call(signed(a))).code,403,JSON.stringify(patch));
  assert.equal(h.counts().writes,0);assert.equal(h.counts().secretary,0);assert.equal(h.counts().requester,0);
 }
 const decided=record({status:'approved'}),h=harness([decided]);
 assert.equal((await h.call(signed(decided))).code,409);
 assert.equal(h.counts().writes,0);
}
{
 const a=record(),h=harness([a]),req=signed(a);
 assert.deepEqual((await Promise.all([h.call(req),h.call(req)])).map(x=>x.code).sort(),[200,409]);
 assert.equal(h.counts().requester,1);
 assert.equal(h.counts().officers,1);
 let count=0;
 const expired=harness([a],{now:()=>count++?at+30_000:at});
 assert.equal((await expired.call(signed(a))).code,401);
 assert.equal(expired.counts().writes,0);
 const noCAS=harness([a],{redis:async args=>({result:args[0]==='GET'?JSON.stringify([a]):0})});
 assert.equal((await noCAS.call(signed(a))).code,409);
 assert.equal(noCAS.counts().requester,0);
 const noNotice=harness([a],{notifyRequester:async()=>false});
 const saved=await noNotice.call(signed(a));
 assert.equal(saved.code,200);
 assert.equal(saved.body.request.requesterNotified,false);
 assert.deepEqual(noNotice.inspect()[0].agreement,a.agreement);
}
{
 const a=record({org:'Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter'}),h=harness([a]);
 const png='data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(250)]).toString('base64');
 const human={method:'POST',query:{dashboard:'1',decide:a.id},headers:{authorization:`Bearer ${'1'.repeat(64)}`},body:{decision:'approved',revision:digest(a),note:'',authorization:{date:'2026-12-09',record:'Synthetic Lodge authorization',fee:'25.00',insurance:'waived'},signatureData:png}};
 const reply=await h.call(human);
 assert.equal(reply.code,200,'Existing human signature workflow is retained.');
 assert.equal(h.inspect()[0].agreement.reviewStatus,'awaiting_secretary_attestation');
 assert.equal(h.inspect()[0].agreement.lodgeSignature.signatureData,png);
 assert.equal(h.counts().secretary,1);
 assert.equal(h.counts().requester,0);
 assert.equal(h.counts().officers,0);
}
console.log('Passed isolated delegated standard Building agreement approval tests, including exact agreement bytes, digest binding, replay/CAS, and separate human Secretary workflow.');
