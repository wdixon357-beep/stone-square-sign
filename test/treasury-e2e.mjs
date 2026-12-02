import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { PDFParse } from 'pdf-parse';
import { notes, completeTreasuryFixture } from './treasury.mjs';
const base='http://127.0.0.1:3542';
const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'3542',NODE_ENV:'test',DATABASE_URL:'',PGLITE_DIR:'',OWNER_EMAIL:'treasury-owner@example.org',APP_BASE_URL:base,SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',LODGE_ACCESS_CODE:'',DDGM_EMAIL:'unused@example.org'},stdio:'ignore'});
let passed=0;
const check=(name,condition)=>{assert.ok(condition,name);passed++;console.log('PASS '+name);};
async function api(path,token,method='GET',body){const form=body instanceof FormData;const res=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{ }),...(body&&!form?{'Content-Type':'application/json'}:{})},body:body?(form?body:JSON.stringify(body)):undefined});return{status:res.status,data:res.headers.get('content-type')?.includes('json')?await res.json():Buffer.from(await res.arrayBuffer())};}
try{
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const password='Private treasury test password';
 const owner=(await api('/api/auth/register',null,'POST',{email:'treasury-owner@example.org',name:'WM Test Reviewer',password})).data;
 async function officer(role){const email=role+'@example.org';const invite=(await api('/api/officers/invite',owner.token,'POST',{email,name:'Test '+role,role})).data;const result=await api('/api/auth/register',null,'POST',{email,name:'Test '+role,password,invitationToken:new URL(invite.inviteUrl).searchParams.get('invite')});check(role+' can register through its invitation',result.status===201);return result.data;}
 async function permissions(user,values){const result=await api('/api/admin/access',owner.token,'PUT',{key:`user:${user.user.id}`,permissions:values});assert.equal(result.status,200,JSON.stringify(result.data));}
 const treasurer=await officer('treasurer'),secretary=await officer('secretary'),viewer=await officer('viewer');
 for(const u of [owner,treasurer])check('Signature profile works for '+u.user.role,(await api('/api/profile/signature',u.token,'PUT',{signatureData:'data:image/png;base64,'+(await readFile(new URL('./signature.b64',import.meta.url),'utf8')).trim(),signatureType:'drawn'})).status===200);
 check('Anonymous cannot read treasury',(await api('/api/treasury')).status===401);check('Viewer cannot read banking records',(await api('/api/treasury',viewer.token)).status===403);check('Treasurer receives universal finalized minutes access',(await api('/api/minutes',treasurer.token)).status===200);
 await permissions(viewer,['treasury.view']);
 check('A finished-report viewer initially sees no drafts',(await api('/api/treasury',viewer.token)).data.reports.length===0);
 const form=new FormData();form.set('sourceText',notes);let response=await api('/api/treasury/generate',treasurer.token,'POST',form);check('Typed source generates a persisted report',response.status===201);let r=response.data.report;
 const splitForm=new FormData();splitForm.set('intent','complete');splitForm.set('checkingSourceText',`${r.draft.periodStart} Deposit dues $40.00`);splitForm.set('savingsSourceText',`${r.draft.periodStart} Dividend earned $2.00`);splitForm.append('checkingFiles',new Blob(['Checking statement attachment for source grouping only.']),'checking.txt');splitForm.append('savingsFiles',new Blob(['Savings statement attachment for source grouping only.']),'savings.txt');
 const splitResponse=await api('/api/treasury/generate',treasurer.token,'POST',splitForm),splitReport=splitResponse.data.report;
 check('Checking and savings pasted activity stays with its labeled account',splitResponse.status===201&&splitReport.draft.transactions.some(row=>row.account==='checking'&&row.amount==='40.00')&&splitReport.draft.transactions.some(row=>row.account==='savings'&&row.amount==='2.00'));
 const splitSources=(await api(`/api/treasury/${splitReport.id}/source`,treasurer.token)).data;
 check('Checking and savings files retain their account labels without duplicate storage',splitSources.files.length===2&&splitSources.files.some(file=>file.name==='checking.txt'&&file.accountLabel==='Checking')&&splitSources.files.some(file=>file.name==='savings.txt'&&file.accountLabel==='Savings'));
 await api(`/api/treasury/${splitReport.id}`,treasurer.token,'DELETE');
 const [year,month,day]=r.draft.periodStart.split('-');
 const dexstaFixture=[
   'DEXSTA Federal Credit Union', 'Statement Period', `${month}/${day}/${year} - ${month}/${day}/${year}`,
   '0000 - NO-INTEREST SHARE DRAFT', 'Balance Forward 100.00',
   `${month}/${day} ${month}/${day} Deposit ACH Synthetic test payor`, '25.00 125.00',
   'Ending Balance 125.00', 'Post Eff Transaction Description Amount Balance',
 ].join('\n');
 const recoveryForm=new FormData();recoveryForm.set('intent','complete');recoveryForm.set('sourceText',dexstaFixture);
 const recoveryImport=await api('/api/treasury/generate',treasurer.token,'POST',recoveryForm);
 check('Wrapped DEXSTA source recovers checking activity during initial organization',recoveryImport.status===201&&recoveryImport.data.report.draft.transactions.some(t=>t.account==='checking'&&t.amount==='25.00'&&t.postedDateConfirmed));
 const incoming=recoveryImport.data.report;
 const recoveryId=incoming.id;
 const currentDraft={...incoming.draft,transactions:[],remarks:'Retain existing officer edits'};
 for(const account of currentDraft.accounts)account.activityComplete=true;
 currentDraft.sourceReviewed=true;
 const legacy=(await api(`/api/treasury/${recoveryId}`,treasurer.token,'PUT',{revision:incoming.revision,draft:currentDraft})).data.report;
 const retainedRecoverySource=(await api(`/api/treasury/${recoveryId}/source`,treasurer.token)).data.text;
 const recoveryPath=`/api/treasury/${recoveryId}/recover-transactions`;
 check('Recovery is denied to another officer and rejects a stale revision',
   (await api(recoveryPath,secretary.token,'POST',{revision:legacy.revision})).status===404
   && (await api(recoveryPath,treasurer.token,'POST',{revision:legacy.revision-1})).status===409);
 const recovered=await api(recoveryPath,treasurer.token,'POST',{revision:legacy.revision});
 check('Recovery stages exact rows and evidence without replacing recorded balances or confirming review',recovered.status===200&&recovered.data.recoveredCount===1
   && recovered.data.draft.remarks===currentDraft.remarks&&recovered.data.draft.fieldReviews['transactions.0.amount']==='matched'
   && recovered.data.draft.accounts.some(a=>a.id==='checking'&&a.activityComplete===false&&a.statementBalance===legacy.draft.accounts.find(a=>a.id==='checking').statementBalance)
   && recovered.data.draft.accounts.some(a=>a.id==='savings'&&a.activityComplete===true)&&recovered.data.draft.sourceReviewed===false);
 const unchanged=(await api('/api/treasury',treasurer.token)).data.reports.find(report=>report.id===recoveryId);
 check('Previewed recovery leaves the saved revision, source and unsigned status untouched',unchanged.revision===legacy.revision&&unchanged.status==='draft'
   &&!unchanged.preparerAttestedAt&&unchanged.draft.transactions.length===0
   &&(await api(`/api/treasury/${recoveryId}/source`,treasurer.token)).data.text===retainedRecoverySource);
 const recoverySave=await api(`/api/treasury/${recoveryId}`,treasurer.token,'PUT',{revision:legacy.revision,draft:recovered.data.draft});
 check('An officer can save recovered rows and recovery does not duplicate them',recoverySave.status===200&&recoverySave.data.report.draft.transactions.length===1
   &&(await api(recoveryPath,treasurer.token,'POST',{revision:recoverySave.data.report.revision})).status===409);
 await api(`/api/treasury/${recoveryId}`,treasurer.token,'DELETE');
 const cycleFixture=structuredClone(completeTreasuryFixture);Object.assign(cycleFixture,{previousMeetingDate:r.draft.previousMeetingDate,periodStart:r.draft.periodStart,periodEnd:r.draft.periodEnd});cycleFixture.transactions.forEach(row=>row.date=r.draft.periodStart);
 check('Unknown confirmations block attestation',(await api(`/api/treasury/${r.id}/preparer-attest`,treasurer.token,'POST',{revision:r.revision})).status===409);
 check('Secretary cannot open or overwrite another preparer draft',(await api(`/api/treasury/${r.id}`,secretary.token,'PUT',{draft:completeTreasuryFixture,revision:r.revision})).status===404);
 const confidentialFixture={...cycleFixture,sourceNames:['private-statement-name.txt'],unmappedLines:['Private extracted source marker'],extractionNotes:['Private extraction marker']};
 // Officer-entered rows awaiting a date correction belong in the draft even
 // when their transactions cannot count toward the report.
 const reviewDraft=structuredClone(cycleFixture);
 reviewDraft.transactions.unshift(
   {account:'checking',kind:'payment',description:'Payment awaiting a verified date',amount:'19.99',date:'',postedDateConfirmed:false},
   {account:'checking',kind:'payment',description:'Payment from the previous period',amount:'29.50',date:r.draft.previousMeetingDate,postedDateConfirmed:true},
 );
 for (const [path,state] of Object.entries(cycleFixture.fieldReviews)) {
   const transaction=/^transactions\.(\d+)\.(.+)$/.exec(path);
   if(transaction) reviewDraft.fieldReviews[`transactions.${Number(transaction[1])+2}.${transaction[2]}`]=state;
 }
 reviewDraft.fieldReviews['transactions.0.amount']='confirmed';
 reviewDraft.fieldReviews['transactions.1.amount']='corrected';
 reviewDraft.fieldReviews['transactions.2.amount']='unresolved';
 const reviewPdf=await api(`/api/treasury/${r.id}/preview`,treasurer.token,'POST',{draft:reviewDraft});
 assert.equal(reviewPdf.status,200);
 const reviewParser=new PDFParse({data:reviewPdf.data});
 const reviewText=(await reviewParser.getText()).text;
 await reviewParser.destroy();
 check('Preview reports incomplete and outside-period manual rows without counting their activity',
   reviewText.includes('Confirm the bank-posted date on activity row 1.')
   && reviewText.includes('Activity row 2 is outside the fixed reporting period.')
   && !reviewText.includes('Payment awaiting a verified date') && !reviewText.includes('Payment from the previous period'));
 const incompleteSave=await api(`/api/treasury/${r.id}`,treasurer.token,'PUT',{draft:reviewDraft,revision:r.revision});
 assert.equal(incompleteSave.status,200);
 r=incompleteSave.data.report;
 check('Saving retains both flagged rows and keeps review evidence on the corresponding transactions',
   r.draft.transactions.length===cycleFixture.transactions.length+2
   && r.draft.transactions[0].description==='Payment awaiting a verified date'
   && r.draft.transactions[1].description==='Payment from the previous period'
   && r.draft.transactions[2].description===cycleFixture.transactions[0].description
   && r.draft.fieldReviews['transactions.0.amount']==='confirmed'
   && r.draft.fieldReviews['transactions.1.amount']==='corrected'
   && r.draft.fieldReviews['transactions.2.amount']==='unresolved');
 check('The fixed period and account confirmations survive saving without unexplained totals',
   r.draft.periodStart===cycleFixture.periodStart && r.draft.periodEnd===cycleFixture.periodEnd
   && r.draft.accounts.every(account=>account.activityComplete)
   && !r.calculation.issues.some(issue=>issue.includes('does not match the listed activity')));
 const blockedAttestation=await api(`/api/treasury/${r.id}/preparer-attest`,treasurer.token,'POST',{revision:r.revision});
 check('Attestation still rejects saved rows lacking a valid in-period posted date',
   blockedAttestation.status===409 && blockedAttestation.data.error.includes('Confirm the bank-posted date on activity row 1.')
   && blockedAttestation.data.error.includes('Activity row 2 is outside the fixed reporting period.'));
 response=await api(`/api/treasury/${r.id}`,treasurer.token,'PUT',{draft:confidentialFixture,revision:r.revision});check('Reconciled corrections save',response.status===200);r=response.data.report;
 const duplicateSource=new FormData();duplicateSource.set('intent','save');duplicateSource.set('sourceText',notes);
 const duplicateWaiting=(await api('/api/treasury/generate',secretary.token,'POST',duplicateSource)).data.report;
 check('Duplicate banking source starts with a visible waiting alert',(await api('/api/treasury/alerts',treasurer.token)).data.alerts.some(alert=>alert.id===duplicateWaiting.id));
 check('Viewer cannot request an unsigned PDF',(await api(`/api/treasury/${r.id}/pdf`,viewer.token)).status===404);
 check('Stale save rejected',(await api(`/api/treasury/${r.id}`,treasurer.token,'PUT',{draft:completeTreasuryFixture,revision:1})).status===409);
 check('Another preparer cannot open or distribute an unsigned draft',(await api(`/api/treasury/${r.id}/mark-distributed`,secretary.token,'POST',{revision:r.revision})).status===404);
 let competing=(await api('/api/treasury/drafts',treasurer.token,'POST')).data.report;
 competing=(await api(`/api/treasury/${competing.id}`,treasurer.token,'PUT',{revision:competing.revision,draft:cycleFixture})).data.report;
 const competingSignatures=await Promise.all([
   api(`/api/treasury/${r.id}/preparer-attest`,treasurer.token,'POST',{revision:r.revision}),
   api(`/api/treasury/${competing.id}/preparer-attest`,treasurer.token,'POST',{revision:competing.revision}),
 ]);
 check('Concurrent overlapping reports cannot both be finalized',competingSignatures.filter(item=>item.status===200).length===1&&competingSignatures.filter(item=>item.status===409).length===1);
 response=competingSignatures.find(item=>item.status===200);check('Preparing officer signature finalizes the report',response.data.report.status==='ready_for_distribution');r=response.data.report;
 check('Completing a report clears duplicate banking alerts for its covered period',!(await api('/api/treasury/alerts',treasurer.token)).data.alerts.some(alert=>alert.id===duplicateWaiting.id));
 const retainedDuplicate=(await api('/api/treasury',secretary.token)).data.reports.find(report=>report.id===duplicateWaiting.id);
 check('Superseded duplicate banking information remains retrievable to its uploader for reconciliation',retainedDuplicate?.status==='superseded'&&retainedDuplicate.supersededByReportId===r.id);
 check('Unrelated preparers do not receive the superseded banking source in their list',!(await api('/api/treasury',treasurer.token)).data.reports.some(report=>report.id===duplicateWaiting.id));
 const retainedSource=await api(`/api/treasury/${duplicateWaiting.id}/source`,secretary.token);
 check('The uploader can still retrieve the superseded original source',retainedSource.status===200&&retainedSource.data.text.replaceAll('\r\n','\n')===notes.replaceAll('\r\n','\n'));
 const closeoutAudit=(await api('/api/admin/activity?days=1',owner.token)).data.events;
 check('Superseded duplicate closeout is recorded in the audit history',closeoutAudit.some(event=>event.action==='treasury_superseded_by_completed_report'));
 check('Superseded duplicate cannot be claimed or deleted',(await api(`/api/treasury/${duplicateWaiting.id}/assign`,secretary.token,'POST',{revision:retainedDuplicate.revision,preparerUserId:secretary.user.id})).status===409&&(await api(`/api/treasury/${duplicateWaiting.id}`,secretary.token,'DELETE')).status===409);
 check('Email failure is visible without losing the report',response.data.notificationWarnings.length>0);
 check('WM attestation endpoint is removed',(await api(`/api/treasury/${r.id}/master-attest`,owner.token,'POST',{revision:r.revision})).status===404);
 check('Signed snapshot belongs to the preparer',r.preparerAttestedAt&&JSON.stringify(r.submittedDraft)===JSON.stringify(r.draft));
 const finished=r;
 const visible=(await api('/api/treasury',viewer.token)).data.reports;
 check('Final-only reader receives the signed report',visible.length===1&&visible[0].id===r.id&&visible[0].draft.accounts[0].statementBalance===r.submittedDraft.accounts[0].statementBalance);
 check('Final list strips source material and the separate submission snapshot',visible[0].submittedDraft===null&&visible[0].draft.sourceNames.length===0&&visible[0].draft.unmappedLines.length===0&&visible[0].draft.extractionNotes.length===0&&!JSON.stringify(visible).includes('Private extraction marker'));
 const finalPdf=await api(`/api/treasury/${r.id}/pdf`,viewer.token);check('Final-only reader can download a signed PDF',finalPdf.status===200&&finalPdf.data.subarray(0,4).toString()==='%PDF');
 for(const [path,method,body] of [[`/${r.id}/source`,'GET'],[`/${r.id}/sources/unknown`,'GET'],['/preparers','GET'],['/drafts','POST'],['/generate','POST',{sourceText:notes}],[`/${r.id}/assign`,'POST',{revision:r.revision,preparerUserId:viewer.user.id}],[`/${r.id}`,'PUT',{revision:r.revision,draft:completeTreasuryFixture}],[`/${r.id}/preview`,'POST',{}],[`/${r.id}/organize`,'POST',{revision:r.revision}],[`/${r.id}/preparer-attest`,'POST',{revision:r.revision}],[`/${r.id}/mark-distributed`,'POST',{revision:r.revision}],[`/${r.id}`,'DELETE']])check('Final-only permission blocks '+method+' '+path,(await api('/api/treasury'+path,viewer.token,method,body)).status===403);
 check('Repeat signature cannot finalize again',(await api(`/api/treasury/${r.id}/preparer-attest`,treasurer.token,'POST',{revision:r.revision})).status===403);
 const revised=structuredClone(r.draft);revised.remarks='Attempt to change a finalized report';
 const preview=await api(`/api/treasury/${r.id}/preview`,treasurer.token,'POST',{draft:{}});check('Signed PDF renders',preview.status===200&&preview.data.subarray(0,4).toString()==='%PDF');
 const parser=new PDFParse({data:preview.data});const pdfText=(await parser.getText()).text;await parser.destroy();
 check('PDF contains the preparing officer signature block without attestation narrative',pdfText.includes('Preparing Officer')&&!pdfText.includes('Preparing Officer Attestation')&&!pdfText.includes('WORSHIPFUL MASTER REVIEW')&&!pdfText.includes('WM AUTHORIZED')&&pdfText.includes('SIGNED TREASURER REPORT'));
 check('Signed report cannot be changed' ,(await api(`/api/treasury/${r.id}`,owner.token,'PUT',{draft:revised,revision:r.revision})).status===403);check('Signed report cannot be deleted',(await api(`/api/treasury/${r.id}`,owner.token,'DELETE')).status===409);
 response=await api(`/api/treasury/${r.id}/mark-distributed`,secretary.token,'POST',{revision:r.revision});check('Secretary records distribution without WM review',response.status===200&&response.data.report.status==='distributed');
 const upload=new FormData();upload.append('files',new Blob([notes]),'notes.txt');r=(await api('/api/treasury/generate',treasurer.token,'POST',upload)).data.report;check('TXT upload preserves original extracted source',(await api(`/api/treasury/${r.id}/source`,treasurer.token)).data.text===notes);check('Unsigned report deletes',(await api(`/api/treasury/${r.id}`,treasurer.token,'DELETE')).status===200);
 const assistant=await officer('treasury_preparer'),member=await officer('officer');
 await permissions(member,['reports.create','minutes.view','treasury.view','dues.self','suggestions.create','settings.manage']);
 check('Report preparer receives universal finalized minutes access',(await api('/api/minutes',assistant.token)).status===200);
 check('Report preparer cannot access dispensations',(await api('/api/documents',assistant.token)).status===403);
 const memberTreasury=await api('/api/treasury',member.token);
 check('Every Brother can open the finalized Treasurer Reports archive',memberTreasury.status===200&&memberTreasury.data.reports.some(report=>report.id===finished.id));
 check('A Brother receives no unfinished treasury records',memberTreasury.data.reports.every(report=>report.preparerAttestedAt));
 check('Basic member has no document access',(await api('/api/documents',member.token)).status===403);
 const memberPermissions=(await api('/api/auth/me',member.token)).data.user.permissions;
 check('Basic member can manage only his own service settings',memberPermissions.includes('settings.manage')&&!memberPermissions.includes('signature.manage'));
 check('Only owner grants upload permission',(await api(`/api/treasury/access/${member.user.id}`,secretary.token,'PUT',{enabled:true})).status===403);
 check('Owner can grant upload-only access',(await api(`/api/treasury/access/${member.user.id}`,owner.token,'PUT',{enabled:true})).status===200);
 check('Upload capability survives sign-in refresh',(await api('/api/auth/me',member.token)).data.user.treasuryAccess==='upload');
 const handoff=new FormData();handoff.set('sourceText',notes);handoff.set('deferAssignment','true');handoff.append('files',new Blob([notes]),'banking-notes.txt');
 let shared=(await api('/api/treasury/generate',secretary.token,'POST',handoff)).data.report;
 check('Saved upload asks who will prepare',shared.status==='awaiting_preparer'&&shared.preparerUserId===null&&shared.uploadedBy==='Test secretary');
 check('Unassigned upload cannot be signed',(await api(`/api/treasury/${shared.id}/preparer-attest`,secretary.token,'POST',{revision:shared.revision})).status===403);
 check('Upload-only member cannot see another uploader records',!(await api('/api/treasury',member.token)).data.reports.some(r=>r.id===shared.id));
 check('Private source URL is protected',(await api(`/api/treasury/${shared.id}/source`,member.token)).status===403);
 check('Cannot assign a basic member as preparer',(await api(`/api/treasury/${shared.id}/assign`,secretary.token,'POST',{revision:shared.revision,preparerUserId:member.user.id})).status===400);
 const assigned=await api(`/api/treasury/${shared.id}/assign`,secretary.token,'POST',{revision:shared.revision,preparerUserId:assistant.user.id});shared=assigned.data.report;
 check('Secretary hands records to Treasury Report Preparer',assigned.status===200&&shared.preparerUserId===assistant.user.id&&shared.createdByUserId===secretary.user.id&&shared.preparerRole==='treasury_preparer');
 check('Stale assignment is rejected',(await api(`/api/treasury/${shared.id}/assign`,secretary.token,'POST',{revision:1,preparerUserId:treasurer.user.id})).status===409);
 check('Treasury Report Preparer sees assigned draft',(await api('/api/treasury',assistant.token)).data.reports.some(r=>r.id===shared.id&&r.preparerUserId===assistant.user.id));
 const originals=(await api(`/api/treasury/${shared.id}/source`,assistant.token)).data;
 check('Assigned preparer reads original notes and file list',originals.text.includes(notes)&&originals.files[0].name==='banking-notes.txt');
 const originalFile=await api(`/api/treasury/${shared.id}/sources/${originals.files[0].id}`,assistant.token);
 check('Original file downloads unchanged',originalFile.status===200&&originalFile.data.toString()===notes);
 check('Another uploader cannot download the original file',(await api(`/api/treasury/${shared.id}/sources/${originals.files[0].id}`,member.token)).status===403);
 check('Uploader cannot overwrite assigned preparer work',(await api(`/api/treasury/${shared.id}`,secretary.token,'PUT',{revision:shared.revision,draft:completeTreasuryFixture})).status===403);
 check('Uploader cannot sign for the assigned preparer',(await api(`/api/treasury/${shared.id}/preparer-attest`,secretary.token,'POST',{revision:shared.revision})).status===403);
 shared=(await api(`/api/treasury/${shared.id}`,assistant.token,'PUT',{revision:shared.revision,draft:cycleFixture})).data.report;
 await api('/api/profile/signature',assistant.token,'PUT',{signatureData:'data:image/png;base64,'+(await readFile(new URL('./signature.b64',import.meta.url),'utf8')).trim(),signatureType:'drawn'});
 const finalized=await api(`/api/treasury/${shared.id}/preparer-attest`,assistant.token,'POST',{revision:shared.revision});
 check('A second report cannot finalize over dates already covered by a signed report',finalized.status===409&&/already covers/.test(finalized.data.error));
 const overlapReassignment=await api(`/api/treasury/${shared.id}/assign`,owner.token,'POST',{revision:shared.revision,preparerUserId:treasurer.user.id});
 check('The Worshipful Master can reassign the still-unsigned overlapping draft',overlapReassignment.status===200);
 const ownUpload=new FormData();ownUpload.set('sourceText',notes);
 const uploadOnly=(await api('/api/treasury/generate',member.token,'POST',ownUpload)).data.report;
 check('Upload-only account must select a preparer',uploadOnly.status==='awaiting_preparer');
 check('Upload-only response hides working source-derived fields',uploadOnly.draft.bankName===''&&uploadOnly.draft.transactions.length===0&&uploadOnly.submittedDraft===null);
 check('Upload-only account can see its pending upload and final reports',(await api('/api/treasury',member.token)).data.reports.some(r=>r.id===uploadOnly.id)&&(await api('/api/treasury',member.token)).data.reports.some(r=>r.id===finished.id));
 check('Upload-only account cannot assign reports',(await api(`/api/treasury/${uploadOnly.id}/assign`,member.token,'POST',{revision:uploadOnly.revision,preparerUserId:assistant.user.id})).status===403);
 for(const [path,method,body] of [['/drafts','POST'],['/preparers','GET'],[`/${uploadOnly.id}/source`,'GET'],[`/${uploadOnly.id}/preview`,'POST',{}],[`/${uploadOnly.id}/organize`,'POST',{revision:uploadOnly.revision}],[`/${uploadOnly.id}`,'PUT',{revision:uploadOnly.revision,draft:completeTreasuryFixture}],[`/${uploadOnly.id}/preparer-attest`,'POST',{revision:uploadOnly.revision}],[`/${uploadOnly.id}`,'DELETE']])check('Upload-only blocks '+method+' '+path,(await api('/api/treasury'+path,member.token,method,body)).status===403);
 await api(`/api/treasury/access/${member.user.id}`,owner.token,'PUT',{enabled:false});
 check('Removing upload permission leaves finished viewing only',(await api('/api/auth/me',member.token)).data.user.treasuryAccess==='view'&&!(await api('/api/treasury',member.token)).data.reports.some(r=>r.id===uploadOnly.id));
 check('Removing upload permission blocks further banking notes immediately',(await api('/api/treasury/generate',member.token,'POST',ownUpload)).status===403);
 const bankOnly=new FormData();bankOnly.set('sourceText',notes);bankOnly.set('intent','save');
	let available=(await api('/api/treasury/generate',secretary.token,'POST',bankOnly)).data.report;
	check('Save banking information does not assign any preparer',available.status==='awaiting_preparer'&&available.preparerUserId===null&&available.createdBy==='');
	const waitingAlerts=(await api('/api/treasury/alerts',assistant.token)).data.alerts;
	check('Authorized preparers receive a persistent waiting alert',waitingAlerts.some(a=>a.id===available.id&&a.title==='Banking information is awaiting report preparation'&&a.uploadedBy==='Test secretary'));
	check('Upload-only officers cannot read preparer alerts',(await api('/api/treasury/alerts',member.token)).status===403);
	const dismissed=await api(`/api/treasury/alerts/${available.id}/dismiss`,assistant.token,'POST');
	check('A preparer can dismiss a seen banking reminder without deleting the report',dismissed.status===200&&!(await api('/api/treasury/alerts',assistant.token)).data.alerts.some(a=>a.id===available.id)&&(await api('/api/treasury',assistant.token)).data.reports.some(r=>r.id===available.id));
	check('One preparer dismissing a reminder does not hide it from another preparer',(await api('/api/treasury/alerts',treasurer.token)).data.alerts.some(a=>a.id===available.id));
	check('Other preparing officers can find saved information',(await api('/api/treasury',assistant.token)).data.reports.some(r=>r.id===available.id));
 const claims=await Promise.all([treasurer,assistant].map(u=>api(`/api/treasury/${available.id}/assign`,u.token,'POST',{revision:available.revision,preparerUserId:u.user.id})));
 check('Only one preparer can start the same saved report',claims.filter(r=>r.status===200).length===1&&claims.filter(r=>r.status===404).length===1);
	available=claims.find(r=>r.status===200).data.report;
	check('Claiming the report clears its waiting alert for every preparer',!(await api('/api/treasury/alerts',assistant.token)).data.alerts.some(a=>a.id===available.id)&&!(await api('/api/treasury/alerts',treasurer.token)).data.alerts.some(a=>a.id===available.id));
	check('Starting saved information retains its original uploader',available.status==='draft'&&available.createdByUserId===secretary.user.id&&available.preparerUserId!==secretary.user.id);
	const other=available.preparerUserId===treasurer.user.id?assistant:treasurer;
	check('Another preparer cannot open or take an already started report',(await api(`/api/treasury/${available.id}/assign`,other.token,'POST',{revision:available.revision,preparerUserId:other.user.id})).status===404);
	check('Another preparer cannot open or edit an already started report',(await api(`/api/treasury/${available.id}`,other.token,'PUT',{revision:available.revision,draft:completeTreasuryFixture})).status===404);
 const completing=new FormData();completing.set('sourceText',notes);completing.set('intent','complete');
 const ownReport=(await api('/api/treasury/generate',treasurer.token,'POST',completing)).data.report;
 check('Completing the report opens the uploader own draft',ownReport.status==='draft'&&ownReport.preparerUserId===treasurer.user.id);
 const invalidIntent=new FormData();invalidIntent.set('sourceText',notes);invalidIntent.set('intent','automatic');
 check('Unrecognized upload choice is rejected',(await api('/api/treasury/generate',secretary.token,'POST',invalidIntent)).status===400);
 await api(`/api/treasury/access/${member.user.id}`,owner.token,'PUT',{enabled:true});
 check('Upload-only access cannot choose to complete a report',(await api('/api/treasury/generate',member.token,'POST',completing)).status===403);
 const adrian=await officer('assistant_secretary');
 const adrianAccess=(await api('/api/auth/me',adrian.token)).data.user.permissions;
 check('Assistant Secretary prepares reports without a bank-upload grant',adrianAccess.includes('treasury.prepare')&&!adrianAccess.includes('treasury.upload'));
 check('Treasury Report Preparer also lacks default bank-upload access',!(await api('/api/auth/me',assistant.token)).data.user.permissions.includes('treasury.upload'));
 for(const u of [adrian,assistant]){
   check(u.user.role+' cannot upload typed notes',(await api('/api/treasury/generate',u.token,'POST',completing)).status===403);
   const deniedFile=new FormData();deniedFile.append('files',new Blob([notes]),'bank.txt');check(u.user.role+' cannot upload files',(await api('/api/treasury/generate',u.token,'POST',deniedFile)).status===403);
 }
 let manual=(await api('/api/treasury/drafts',adrian.token,'POST',{sourceText:'Ignored forged source',draft:completeTreasuryFixture})).data.report;
 check('Preparer starts an empty report with the current meeting cycle',manual.status==='draft'&&manual.preparerUserId===adrian.user.id&&manual.draft.periodStart!==''&&manual.draft.periodEnd!==''&&manual.draft.transactions.length===0);
 check('Manual draft contains no uploaded source',(await api(`/api/treasury/${manual.id}/source`,adrian.token)).data.text==='');
 check('Empty manual source cannot trigger organization',(await api(`/api/treasury/${manual.id}/organize`,adrian.token,'POST',{revision:manual.revision})).status===400);
 const manualSave=await api(`/api/treasury/${manual.id}`,adrian.token,'PUT',{revision:manual.revision,draft:cycleFixture});manual=manualSave.data.report;check('Preparer without bank access can enter and save financial report fields',manualSave.status===200&&manual.calculation.ready);
 const claim=await api(`/api/treasury/${uploadOnly.id}/assign`,assistant.token,'POST',{revision:uploadOnly.revision,preparerUserId:assistant.user.id});check('Preparer without upload can claim banking records for a report',claim.status===200&&claim.data.report.preparerUserId===assistant.user.id);
 const claimedSource=await api(`/api/treasury/${uploadOnly.id}/source`,assistant.token);
 assert.equal(claimedSource.status,200,JSON.stringify(claimedSource.data));
 check('Claiming preparer can read the saved banking material',claimedSource.data.text.replaceAll('\r\n','\n')===notes);
 check('Another preparer cannot list a claimed working report',!(await api('/api/treasury',secretary.token)).data.reports.some(item=>item.id===uploadOnly.id));
 check('Another preparer cannot read a claimed report source',(await api(`/api/treasury/${uploadOnly.id}/source`,secretary.token)).status===404);
 const ownerManual=await api('/api/treasury/drafts',owner.token,'POST');check('WM retains manual report preparation',ownerManual.status===201);
 await permissions(treasurer,['treasury.view']);
 check('Explicit permissions override Treasurer office immediately',(await api('/api/treasury/drafts',treasurer.token,'POST')).status===403&&(await api('/api/treasury/generate',treasurer.token,'POST',completing)).status===403);
 check('Revoked preparation hides prior own drafts and source',!(await api('/api/treasury',treasurer.token)).data.reports.some(r=>r.id===ownReport.id)&&(await api(`/api/treasury/${ownReport.id}/source`,treasurer.token)).status===403);
 check('Preparer choices reflect explicit overrides',!(await api('/api/treasury/preparers',owner.token)).data.preparers.some(u=>u.id===treasurer.user.id));
 await permissions(member,[]);
 const archiveOnly=await api('/api/treasury',member.token);
 check('Removing custom access retains finished records but removes legacy upload grants',archiveOnly.status===200&&archiveOnly.data.reports.every(report=>report.preparerAttestedAt)&&(await api('/api/treasury/generate',member.token,'POST',ownUpload)).status===403);
 console.log(`${passed} treasurer workflow checks passed.`);
}finally{server.kill();}
