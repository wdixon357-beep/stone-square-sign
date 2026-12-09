import crypto from 'node:crypto';
const SIGN_ORIGIN='https://stone-square-sign.onrender.com';
const KEY='resv:all';
const CAS="local current=redis.call('GET',KEYS[1]) or ''; if current~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
const revision=r=>crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex');
const GAPZ='Zeta Phi Beta Sorority, Incorporated, Gamma Alpha Rho Zeta Chapter';
const isGapz=r=>String(r?.org||'').trim()===GAPZ;
const FLEXIBLE_ATTESTATION_VERSION='gapz-2026-09-23-v4';
const DELEGATED_DECISION_VERSION='ss22-building-decision-v1';
const DELEGATED_AGREEMENT_VERSION='ss22-building-agreement-v1';
const STANDARD_AGREEMENT_VERSION='2026-08-v1';
const DELEGATED_DECISION_PROOF='x-ss22-building-proof';
const exactKeys=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
 &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const delegatedDecisionError=(status,message)=>Object.assign(new Error(message),{status,delegatedDecisionError:true});
function verifiedDelegatedDecision(req,{secret,backend,now}){
 const reject=(status,message)=>{throw delegatedDecisionError(status,message);};
 if(backend!=='sign-postgres'||typeof secret!=='string'||Buffer.byteLength(secret)<32)
  reject(503,'Delegated building decisions are unavailable.');
 const {query,body}=req;
 if(req.method!=='POST'||Object.hasOwn(req.headers||{},'authorization')
  ||!exactKeys(query,['dashboard','delegatedDecision','decide'])||query.dashboard!=='1'||query.delegatedDecision!=='1'
  ||typeof query.decide!=='string'||!/^[A-Z0-9_-]{1,100}$/.test(query.decide)
  ||!exactKeys(body,['decision','note','revision','delegation'])
  ||!exactKeys(body.delegation,['executionId','ownerUserId','expiresAt']))
  reject(400,'Invalid delegated building decision request.');
 const {decision,note,revision:expected,delegation:{executionId,ownerUserId,expiresAt}}=body;
 if(!['approved','denied'].includes(decision)||typeof note!=='string'||note.length>3000||note!==note.trim()
  ||(decision==='denied'&&!note.trim())||typeof expected!=='string'||!/^[0-9a-f]{64}$/.test(expected)
  ||typeof executionId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(executionId)
  ||!Number.isSafeInteger(ownerUserId)||ownerUserId<=0
  ||typeof expiresAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(expiresAt))
  reject(400,'Invalid delegated building decision fields.');
 const expires=Date.parse(expiresAt),current=now(),proof=req.headers?.[DELEGATED_DECISION_PROOF];
 if(!Number.isSafeInteger(current)||!Number.isFinite(expires)||new Date(expires).toISOString()!==expiresAt
  ||expires<=current||expires-current>60_000||typeof proof!=='string'||!/^[0-9a-f]{64}$/.test(proof))
  reject(401,'Delegated building decision authorization is not current.');
 const computed=crypto.createHmac('sha256',secret)
  .update(JSON.stringify([DELEGATED_DECISION_VERSION,query.decide,executionId,ownerUserId,expiresAt,expected,decision,note]))
  .digest();
 if(!crypto.timingSafeEqual(Buffer.from(proof,'hex'),computed))reject(401,'Delegated building decision authorization was not verified.');
 return {requestId:query.decide,decision,note,revision:expected,expires,marker:{executionId,ownerUserId}};
}
function verifiedDelegatedAgreement(req,{secret,backend,now}){
 const reject=(status,message)=>{throw delegatedDecisionError(status,message);};
 if(backend!=='sign-postgres'||typeof secret!=='string'||Buffer.byteLength(secret)<32)
  reject(503,'Delegated building agreement approvals are unavailable.');
 const {query,body}=req;
 if(req.method!=='POST'||Object.hasOwn(req.headers||{},'authorization')
  ||!exactKeys(query,['dashboard','delegatedAgreement','decide'])||query.dashboard!=='1'||query.delegatedAgreement!=='1'
  ||typeof query.decide!=='string'||!/^[A-Z0-9_-]{1,100}$/.test(query.decide)
  ||!exactKeys(body,['decision','note','revision','agreementDigest','delegation'])
  ||!exactKeys(body.delegation,['executionId','ownerUserId','expiresAt']))
  reject(400,'Invalid delegated building agreement approval request.');
 const {decision,note,revision:expected,agreementDigest,delegation:{executionId,ownerUserId,expiresAt}}=body;
 if(decision!=='approved'||typeof note!=='string'||note.length>3000||note!==note.trim()
  ||typeof expected!=='string'||!/^[0-9a-f]{64}$/.test(expected)
  ||typeof agreementDigest!=='string'||!/^[0-9a-f]{64}$/.test(agreementDigest)
  ||typeof executionId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(executionId)
  ||!Number.isSafeInteger(ownerUserId)||ownerUserId<=0
  ||typeof expiresAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(expiresAt))
  reject(400,'Invalid delegated building agreement approval fields.');
 const expires=Date.parse(expiresAt),current=now(),proof=req.headers?.[DELEGATED_DECISION_PROOF];
 if(!Number.isSafeInteger(current)||!Number.isFinite(expires)||new Date(expires).toISOString()!==expiresAt
  ||expires<=current||expires-current>60_000||typeof proof!=='string'||!/^[0-9a-f]{64}$/.test(proof))
  reject(401,'Delegated building agreement approval authorization is not current.');
 const computed=crypto.createHmac('sha256',secret)
  .update(JSON.stringify([DELEGATED_AGREEMENT_VERSION,query.decide,executionId,ownerUserId,expiresAt,expected,decision,note,agreementDigest]))
  .digest();
 if(!crypto.timingSafeEqual(Buffer.from(proof,'hex'),computed))reject(401,'Delegated building agreement approval authorization was not verified.');
 return {requestId:query.decide,decision,note,revision:expected,agreementDigest,expires,marker:{executionId,ownerUserId}};
}
function standardAcceptedAgreement(record){
 const a=record.agreement;
 if(isGapz(record)||record.ownerOnly||record.decisionAudience==='owner'||record.statusAccessHash||record.requestGroupId
  ||!a||typeof a!=='object'||Array.isArray(a)
  ||!['version','signedBy','signedAt'].every(key=>Object.hasOwn(a,key))
  ||!Object.keys(a).every(key=>['version','signedBy','signedAt','clientClaimedAt','ip'].includes(key))
  ||a.version!==STANDARD_AGREEMENT_VERSION||typeof a.signedBy!=='string'
  ||a.signedBy.length<3||a.signedBy.length>120||a.signedBy!==a.signedBy.trim()
  ||typeof a.signedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(a.signedAt)
  ||Object.hasOwn(a,'clientClaimedAt')&&(typeof a.clientClaimedAt!=='string'||a.clientClaimedAt.length>40)
  ||Object.hasOwn(a,'ip')&&(typeof a.ip!=='string'||a.ip.length>60))return false;
 const time=Date.parse(a.signedAt);
 return Number.isFinite(time)&&new Date(time).toISOString()===a.signedAt;
}
export const attestationRoles=r=>r?.agreement?.version===FLEXIBLE_ATTESTATION_VERSION
  && String(r.agreement.text||'').includes('Administrative attestation by the Secretary or Assistant Secretary')
  ? ['secretary','assistant_secretary'] : ['secretary'];
const signatureData=value=>{const m=String(value||'').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);if(!m)return null;const b=Buffer.from(m[1],'base64');return b.length>=250&&b.length<=375000&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'data:image/png;base64,'+b.toString('base64'):null;};
export const publicRequest=r=>({id:r.id,organization:r.org||'',contactName:r.name||r.requester||'',contact:r.contact||'',date:r.date||'',start:r.start||'',end:r.end||'',spaces:r.spaces||['Lodge building'],bathroomAccess:Array.isArray(r.spaces)&&r.spaces.length===1&&r.spaces[0]==='Front yard'?r.bathroomAccess===true:null,description:r.purpose||'',status:r.status||'pending',note:r.note||'',decidedAt:r.decidedAt||null,decidedBy:r.decidedBy||null,revision:revision(r),requesterNotified:Boolean(r.requesterNotified),ownerOnly:isGapz(r),agreementStatus:r.agreement?.reviewStatus||null,agreementText:r.agreement?.text||null,attestationRoles:isGapz(r)?attestationRoles(r):[],attestedBy:r.agreement?.secretaryAttestation?{name:r.agreement.secretaryAttestation.name,title:r.agreement.secretaryAttestation.title,at:r.agreement.secretaryAttestation.attestedAt}:null,coordinator:r.agreement?.coordinator?{name:r.agreement.coordinator.name,title:r.agreement.coordinator.title,email:r.agreement.coordinator.email}:null});
export async function dashboardBuilding(req,res,{redis,hasStore,notifyRequester,notifyOfficers,notifySecretaryAttestation=async()=>false,fetcher=fetch,
 delegationSecret=process.env.BUILDING_STORE_BRIDGE_SECRET||'',delegationBackend=process.env.BUILDING_STORE_BACKEND,now=Date.now}){
 const send=(code,error)=>res.status(code).json({error});
 const q=req.query||{};
 const isDelegated=Object.hasOwn(q,'delegatedDecision');
 const isDelegatedAgreement=Object.hasOwn(q,'delegatedAgreement');
 try{
  if(isDelegated&&isDelegatedAgreement)return send(400,'Choose exactly one delegated building route.');
  const proofOptions={secret:delegationSecret,backend:delegationBackend,now};
  const delegated=isDelegatedAgreement?verifiedDelegatedAgreement(req,proofOptions):isDelegated?verifiedDelegatedDecision(req,proofOptions):null;
  let user;
  if(!delegated){
   if(!/^Bearer [a-f0-9]{64}$/i.test(req.headers.authorization||''))return send(401,'Sign in to the Lodge Dashboard.');
   const response=await fetcher(SIGN_ORIGIN+'/api/auth/me',{headers:{Authorization:req.headers.authorization},redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok)return send(401,'Your Dashboard sign-in could not be verified.');
   ({user}=await response.json());
  }
  const owner=user?.role==='owner';const attestingOfficer=['secretary','assistant_secretary'].includes(user?.role);const perms=Array.isArray(user?.permissions)?user.permissions:[];
  if(!delegated&&!owner&&!perms.includes('building.view'))return send(403,'Building Requests is not enabled for your account.');
  if(!hasStore())return send(503,'Building request storage is temporarily unavailable.');
  const run=async command=>{const result=await redis(command);if(!result||result.error)throw Error('Storage unavailable');return result.result;};
  const load=async()=>{const raw=await run(['GET',KEY]);const all=raw?JSON.parse(raw):[];if(!Array.isArray(all))throw Error('Invalid reservation data');return{raw:raw||'',all};};
  if(req.method==='GET'&&q.list!==undefined){const{all}=await load();const visible=owner?all:all.filter(r=>!isGapz(r)||(attestingOfficer&&r.agreement?.reviewStatus==='awaiting_secretary_attestation'&&attestationRoles(r).includes(user.role)));return res.status(200).json({store:true,requests:visible.map(publicRequest)});}
  if(req.method==='POST'&&q.attest){
   if(!attestingOfficer)return send(403,'This attestation is assigned to a Secretary officer.');
   const ink=signatureData(req.body?.signatureData);const expected=String(req.body?.revision||'');if(!ink||!expected)return send(400,'Review the current agreement and use your saved signature before attesting.');
   const {raw,all}=await load();const r=all.find(x=>x.id===String(q.attest).toUpperCase().trim());
   if(!r||!isGapz(r))return send(404,'Building request not found.');if(revision(r)!==expected)return send(409,'This request changed. Review the current agreement before attesting.');
   if(r.status!=='approved'||r.agreement?.reviewStatus!=='awaiting_secretary_attestation')return send(409,'This agreement is not ready for Secretary attestation.');
   if(!attestationRoles(r).includes(user.role))return send(403,'The signed agreement names Secretary McDuffie. A revised agreement accepted by the organization is required before the Assistant Secretary can attest.');
   const signerName=String(user.name||'').trim(),signerEmail=String(user.email||'').trim().toLowerCase();
   if(!signerName||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signerEmail))return send(403,'Your officer profile needs a verified name and email before attesting.');
   if(attestationRoles(r).length===1&&!/^william(?:\s+[a-z]\.?\s*)?\s+mcduffie$/i.test(signerName))return send(403,'The signed agreement names Secretary McDuffie. A revised agreement accepted by the organization is required for another signer.');
   r.agreement.secretaryAttestation={name:signerName,title:user.role==='secretary'?'Secretary':'Assistant Secretary',role:user.role,email:signerEmail,signatureData:ink,signatureHash:crypto.createHash('sha256').update(Buffer.from(ink.split(',')[1],'base64')).digest('hex'),attestedAt:new Date().toISOString()};
   r.agreement.reviewStatus='fully_executed';
   if(Number(await run(['EVAL',CAS,1,KEY,raw,JSON.stringify(all)]))!==1)return send(409,'The building queue changed. Reload it before attesting again.');
   const sent=await notifyRequester(r).catch(()=>false);const notifiedAt=sent?new Date().toISOString():null;await notifyOfficers(r).catch(()=>{});
   let final=r;
   for(let attempt=0;attempt<3;attempt++){
    const latest=await load();const current=latest.all.find(x=>x.id===r.id);
    if(!current||current.agreement?.secretaryAttestation?.attestedAt!==r.agreement.secretaryAttestation.attestedAt||current.agreement?.reviewStatus!=='fully_executed'){final=current||r;break;}
    current.requesterNotified=Boolean(sent);current.requesterNotifiedAt=notifiedAt;
    if(Number(await run(['EVAL',CAS,1,KEY,latest.raw,JSON.stringify(latest.all)]))===1){final=current;break;}
   }
   return res.status(200).json({ok:true,request:publicRequest(final)});
  }
  if(req.method!=='POST'||!q.decide)return send(405,'This Dashboard connection supports request viewing and decisions only.');
  if(!delegated&&!owner&&!(user.role==='warden'&&perms.includes('building.decide')))return send(403,'Only the Worshipful Master and the designated Building and Grounds officer may decide building requests.');
  const {decision,note,revision:expected}=req.body||{};
  if(!['approved','denied'].includes(decision)||typeof expected!=='string'||!expected)return send(400,'Review the current request before deciding.');
  const {raw,all}=await load();
  const r=all.find(x=>x.id===(delegated?delegated.requestId:String(q.decide).toUpperCase().trim()));
  if(!r)return send(404,'Building request not found.');if(revision(r)!==expected)return send(409,'This request changed. Review the current details before deciding again.');
  if(r.delegatedDecision)return send(409,'This delegated decision is already recorded. Review its saved outcome before acting again.');
  if(delegated){
   if(r.status!=='pending')return send(409,'Only an undecided building request can use delegation.');
   if(all.some(item=>item?.delegatedDecision?.executionId===delegated.marker.executionId))
    return send(409,'This delegated execution has already been recorded.');
   if(isDelegatedAgreement){
    if(!standardAcceptedAgreement(r))return send(403,'This agreement requires the owner review workflow.');
    if(revision(r.agreement)!==delegated.agreementDigest)
     return send(409,'The accepted agreement changed. Review the current details before approving.');
   }else if(r.agreement!==null||isGapz(r)||r.ownerOnly||r.decisionAudience==='owner'||r.statusAccessHash||r.requestGroupId)
    return send(403,'This request requires the owner review workflow.');
   // A single durable execution marker is written with the main CAS, before
   // attempting notification. A replay never sends a second decision notice.
   r.delegatedDecision=delegated.marker;
  }
  if(isGapz(r)&&!owner)return send(403,'This organization’s request is assigned to the Worshipful Master.');
  if(decision==='denied'&&!String(note||'').trim())return send(400,'Enter the explanation the organization will receive.');
  if(isGapz(r)&&decision==='approved'){
   const authorization=req.body?.authorization||{},ink=signatureData(req.body?.signatureData);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(String(authorization.date||''))||!String(authorization.record||'').trim()||!String(authorization.fee||'').trim()||!['required','waived'].includes(authorization.insurance)||!ink)return send(400,'Record the Lodge authorization, final fee, insurance decision, then apply your saved signature.');
   r.agreement.lodgeAuthorization={date:String(authorization.date),record:String(authorization.record).trim().slice(0,500),fee:String(authorization.fee).trim().slice(0,100),insurance:authorization.insurance,deposit:'waived',depositAmount:0,conditions:String(authorization.conditions||'').trim().slice(0,2000)};
   r.agreement.lodgeSignature={name:'W. Aaron Dixon-Saunders',title:'Worshipful Master',signatureData:ink,signatureHash:crypto.createHash('sha256').update(Buffer.from(ink.split(',')[1],'base64')).digest('hex'),signedAt:new Date().toISOString()};
   r.agreement.reviewStatus='awaiting_secretary_attestation';
  }
  r.status=decision;r.note=String(note||'').trim().slice(0,3000);r.decidedAt=new Date().toISOString();
  r.decidedBy=delegated?'Muse, on the Worshipful Master’s instruction':owner?'WM Dixon-Saunders':'Bro. Xavier M. White, Senior Warden';
  r.decidedByRole=delegated?'assistant':owner?'wm':'warden';
  r.requesterHasEmail=/@/.test(r.contact||'');r.requesterNotified=false;r.requesterNotifiedAt=null;
  if(delegated&&now()>=delegated.expires)return send(401,'Delegated building decision authorization is not current.');
  if(Number(await run(['EVAL',CAS,1,KEY,raw,JSON.stringify(all)]))!==1)return send(409,'The building queue changed. Reload it before deciding again.');
  // The decision is saved before the existing notification workflow runs.
  // Do not overwrite another person's intervening decision when recording delivery.
  const holdForAttestation=isGapz(r)&&decision==='approved';
  const sent=holdForAttestation?false:await notifyRequester(r).catch(()=>false);const notifiedAt=sent?new Date().toISOString():null;
  if(holdForAttestation)await notifySecretaryAttestation(r).catch(()=>{});
  if(!holdForAttestation)await notifyOfficers(r).catch(()=>{});
  let final=r;
  for(let attempt=0;attempt<3;attempt++){
   const latest=await load();const current=latest.all.find(x=>x.id===r.id);
   if(!current||current.decidedAt!==r.decidedAt||current.decidedBy!==r.decidedBy||current.status!==r.status||current.note!==r.note
    ||(delegated&&(current.delegatedDecision?.executionId!==delegated.marker.executionId||current.delegatedDecision?.ownerUserId!==delegated.marker.ownerUserId))){final=current||r;break;}
   current.requesterNotified=Boolean(sent);current.requesterNotifiedAt=notifiedAt;
   if(Number(await run(['EVAL',CAS,1,KEY,latest.raw,JSON.stringify(latest.all)]))===1){final=current;break;}
  }
  if(delegated&&(final.delegatedDecision?.executionId!==delegated.marker.executionId||final.delegatedDecision?.ownerUserId!==delegated.marker.ownerUserId||final.status!==decision
   ||(isDelegatedAgreement&&(!standardAcceptedAgreement(final)||revision(final.agreement)!==delegated.agreementDigest))))
   return send(503,'The delegated decision needs verification. Review the saved request before taking further action.');
  return res.status(200).json({ok:true,request:publicRequest(final),...(delegated?{delegatedDecision:delegated.marker}:{})});
 }catch(error){
  if(error?.delegatedDecisionError)return send(error.status,error.message);
  return send(503,'Building Requests is temporarily unavailable. Reload the queue before trying another decision.');
 }
}
