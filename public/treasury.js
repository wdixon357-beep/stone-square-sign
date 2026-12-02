import { showGenerationStatus } from './generation-status.js';
import { MinutesPreview } from './minutes-preview.js';
import { clearCollectionReviewEvidence } from './treasury-review.js';
import { formatEasternTimestamp } from './eastern-time.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusNames={awaiting_preparer:'Banking information saved for a report',draft:'Working draft',superseded:'Covered period, source retained for review',ready_for_distribution:'Ready for distribution',distributed:'Distributed'};
const fields=[['openingBalance','Beginning Balance'],['receipts','Total Receipts'],['disbursements','Total Disbursements'],['transfersIn','Transfers In'],['transfersOut','Transfers Out'],['statementBalance','Bank Statement Ending Balance'],['depositsInTransit','Deposits in Transit'],['outstandingChecks','Outstanding Checks'],['bookBalance',"Treasurer’s Book Balance"]];
const transactionTypes={receipt:'Receipt',payment:'Disbursement',transfer_in:'Transfer in',transfer_out:'Transfer out',review:'Needs classification'};
const editorTabs=[['details','Details'],['accounts','Accounts'],['funds','Fenced Money'],['transactions','Transactions'],['review','Review & sign']];
const newRows={
  transactions:()=>({date:'',postedDateConfirmed:false,account:'',kind:'review',description:'',amount:null,reference:'',category:''}),
  funds:()=>({name:'',account:'',amount:null,restriction:''}),
  obligations:()=>({name:'',dueDate:'',amount:null,note:''}),
};
const newRowField={transactions:'date',funds:'name',obligations:'name'};
const isOutflow=kind=>kind==='payment'||kind==='transfer_out';
const transactionAmount=value=>{
  const plain=String(value??'').trim().replace(/[$,\s]/g,'');
  if(!/^\d+(?:\.\d{1,2})?$/.test(plain))return null;
  const amount=Number(plain);
  return Number.isFinite(amount)&&amount<=10_000_000_000?amount:null;
};
const money=value=>value===null||value===undefined||String(value).trim()===''?'Not provided':Number.isFinite(Number(value))?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(value)):'Not provided';
const signedTransactionAmount=item=>{const amount=transactionAmount(item.amount);return amount===null?'Not provided':isOutflow(item.kind)&&amount!==0?`-${money(amount)}`:money(amount);};
const transactionDate=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return 'Date not provided';const date=new Date(`${value}T12:00:00Z`);return Number.isNaN(date.getTime())?'Date not provided':new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(date);};
function validTreasuryDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;
  const date=new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function postedTreasuryRows(draft){
  return (draft?.transactions||[]).filter(item=>item.postedDateConfirmed===true&&validTreasuryDate(item.date)
    && (!draft.periodStart||item.date>=draft.periodStart)&&(!draft.periodEnd||item.date<=draft.periodEnd))
    .sort((a,b)=>a.date.localeCompare(b.date));
}
function exportableTreasuryRows(draft){
  if(!validTreasuryDate(draft?.periodStart)||!validTreasuryDate(draft?.periodEnd))return [];
  const accounts=new Map((draft?.accounts||[]).map(account=>[String(account.id),String(account.name||'')]));
  return postedTreasuryRows(draft).flatMap(item=>{
    const account=accounts.get(String(item.account)), amount=transactionAmount(item.amount);
    if(!account||item.kind==='review'||!Object.hasOwn(transactionTypes,item.kind)||amount===null)return [];
    const signedAmount=isOutflow(item.kind)&&amount!==0?-amount:amount;
    return [[item.date,account,item.description,transactionTypes[item.kind],item.reference,signedAmount.toFixed(2)]];
  });
}
function treasuryTransactionCsv(rows){
  const encode=(value,amount=false)=>{
    const text=String(value??'');
    const safe=!amount&&(/^[\s\uFEFF]*[=+\-@]/u.test(text)||/^[\t\r\n]/.test(text))?`'${text}`:text;
    return `"${safe.replaceAll('"','""')}"`;
  };
  const headings=['Posted date','Account','Description','Type','Reference','Amount'];
  return [headings.map(value=>encode(value)).join(','),...rows.map(row=>row.map((value,index)=>encode(value,index===5)).join(','))].join('\r\n')+'\r\n';
}
const transactionDownload=(draft)=>`<button type="button" class="secondary" data-treasury="download-transactions" ${exportableTreasuryRows(draft).length?'':'disabled'}>Download transactions (CSV)</button>`;
function renderTreasuryTransactions(draft){
  const rows=postedTreasuryRows(draft);
  const accounts=new Map((draft?.accounts||[]).map(account=>[String(account.id),String(account.name||'Account needs confirmation')]));
  const period=draft?.periodStart&&draft?.periodEnd?`<p class="treasury-ledger-period">${esc(transactionDate(draft.periodStart))} through ${esc(transactionDate(draft.periodEnd))}</p>`:'';
  const body=rows.length?`<div class="treasury-ledger-scroll"><table class="treasury-ledger-table"><thead><tr><th scope="col">Posted</th><th scope="col">Account</th><th scope="col">Transaction</th><th scope="col">Type</th><th scope="col" class="treasury-ledger-amount">Amount</th></tr></thead><tbody>${rows.map(item=>`<tr><td data-label="Posted">${esc(transactionDate(item.date))}</td><td data-label="Account">${esc(accounts.get(String(item.account))||'Account needs confirmation')}</td><td data-label="Transaction"><strong>${esc(item.description||'Description not provided')}</strong>${item.reference?`<small>Reference: ${esc(item.reference)}</small>`:''}</td><td data-label="Type">${esc(transactionTypes[item.kind]||'Needs classification')}</td><td data-label="Amount" class="treasury-ledger-amount">${esc(signedTransactionAmount(item))}</td></tr>`).join('')}</tbody></table></div>`:'<p class="treasury-ledger-empty">No confirmed bank-posted transactions are included for this report period. Totals alone do not establish that no activity occurred. Check the source records if activity was expected.</p>';
  return `<section class="treasury-ledger" aria-label="Transactions included in this report"><div class="treasury-ledger-heading"><div><p class="eyebrow">ACCOUNT ACTIVITY</p><h2>Transactions included in this report</h2>${period}</div><span class="treasury-transaction-count" aria-label="${rows.length} transactions">${rows.length}</span></div>${body}</section>`;
}
export class TreasuryWorkspace {
  constructor({api,user}) {
    this.api=api;this.user=user;this.root=document.getElementById('treasurySection');this.sequence=0;this.editorTab='details';this.loadingList=false;this.refreshPending=false;this.bind();
  }
  can(permission){return this.user()?.role==='owner'||Boolean(this.user()?.permissions?.includes(permission));}
  requestLiveRefresh(){this.refreshPending=true;this.consumePendingRefresh();}
  consumePendingRefresh(){if(this.refreshPending&&!this.busy&&!this.loadingList&&!this.dirty&&!this.record&&!this.previewView){this.refreshPending=false;queueMicrotask(()=>this.list());}}
  top(){this.root.closest?.('.content')?.scrollTo?.({top:0,left:0,behavior:'auto'});}
  bind(){
    this.root.addEventListener('click',event=>{
      const issue=event.target.closest('[data-treasury-continue]');
      if(issue){this.focusContinueIssue(issue.dataset.treasuryContinue);return;}
      const tab=event.target.closest('[data-treasury-tab]');
      if(tab){this.showEditorTab(tab.dataset.treasuryTab);return;}
      const button=event.target.closest('[data-treasury]');
      if(button)this.run(button.dataset.treasury,button);
    });
    this.root.addEventListener('keydown',event=>{
      const current=event.target.closest('[data-treasury-tab]');
      if(!current||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const index=editorTabs.findIndex(([tab])=>tab===current.dataset.treasuryTab);
      const next=event.key==='Home'?0:event.key==='End'?editorTabs.length-1
        :(index+(event.key==='ArrowLeft'?-1:1)+editorTabs.length)%editorTabs.length;
      event.preventDefault();
      const [tab]=editorTabs[next];
      this.showEditorTab(tab);
      this.root.querySelector(`[data-treasury-tab="${tab}"]`)?.focus();
    });
    this.root.addEventListener('input',event=>{const path=event.target.dataset.path;if(!path||!this.draft||this.editLocked||!this.canEdit())return;const parts=path.split('.');let obj=this.draft;for(const p of parts.slice(0,-1))obj=obj[p];obj[parts.at(-1)]=event.target.type==='checkbox'?event.target.checked:event.target.value;if(event.target.type!=='checkbox'&&this.isReviewable(path)){this.draft.fieldReviews[path]=String(event.target.value).trim()&&event.target.value!=='review'?'corrected':'unresolved';this.updateReviewControl(path);}this.dirty=true;this.saveState();this.schedule();});
  }
  message(value,error=false){const el=this.root.querySelector('#treasuryMessage');if(el){el.textContent=value;el.classList.toggle('error',error);}}
  savedLabel(){
    if(this.dirty)return 'Unsaved changes';
    const saved=formatEasternTimestamp(this.record?.updatedAt,'');
    return saved?`Last saved ${saved}`:'Saved draft';
  }
  saveState(value=this.savedLabel()){
    const element=this.root.querySelector('#treasurySaveState');
    if(element)element.textContent=value;
    const checklistStatus=this.root.querySelector('#treasuryContinueStatus');
    if(checklistStatus)checklistStatus.textContent=this.dirty?'Save your changes to refresh this list.':'From the saved draft.';
  }
  async run(action,button){
    if(this.busy)return;
    const sourceControls=action==='generate'?[...this.root.querySelectorAll('.treasury-source input,.treasury-source textarea,.treasury-source select')].map(element=>({element,disabled:element.disabled})):[];
    try{
      if(action==='new-draft'){if(!this.can('treasury.prepare'))return;this.busy=true;button.disabled=true;const {report}=await this.api('/api/treasury/drafts',{method:'POST'});this.open(report);return;}
      if(action==='review-field'){const path=button.dataset.path;if(!this.isReviewable(path))return;const state=this.draft.fieldReviews[path],value=this.pathValue(path);if(['matched','confirmed','corrected'].includes(state)){this.draft.fieldReviews[path]='unresolved';this.root.querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus();this.message('Check this value against the uploaded banking information, then confirm it or enter the correction.');}else if(this.valuePresent(value)){this.draft.fieldReviews[path]='confirmed';this.message('Value confirmed against the uploaded banking information.');}else{this.root.querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus();this.message('This information was not found in the upload. Enter the correct value.');}this.updateReviewControl(path);this.dirty=true;this.saveState();return;}
      if(action==='confirm-prefilled'){let confirmed=0;for(const path of Object.keys(this.draft.fieldReviews||{})){if(this.draft.fieldReviews[path]==='unresolved'&&this.valuePresent(this.pathValue(path))){this.draft.fieldReviews[path]='confirmed';confirmed++;}}this.draft.sourceReviewed=true;this.dirty=true;this.renderEditor();this.schedule();this.loadHandoff().catch(e=>this.message(e.message,true));this.message(confirmed?`${confirmed} prefilled ${confirmed===1?'value was':'values were'} confirmed. Empty fields still need information.`:'The uploaded information was marked reviewed. Empty fields still need information.');return;}
      if(action==='source-file'){
        const file=this.sourceFiles?.find(item=>item.id===button.dataset.id), record=this.record, userId=this.user()?.id;
        if(!record||!file)return;
        const blob=await this.api(`/api/treasury/${record.id}/sources/${encodeURIComponent(file.id)}`);
        if(this.record===record&&this.user()?.id===userId)this.downloadFile(blob,file.name);
        return;
      }
      if(action==='show-source'){
        this.showEditorTab('details');
        const source=this.root.querySelector('#treasurySource');
        if(source){source.open=true;source.scrollIntoView?.({block:'start'});source.querySelector('summary')?.focus({preventScroll:true});}
        return;
      }
      if(action==='download-transactions'){
        this.downloadTransactions();
        return;
      }
      if(action==='open'){const record=this.records.find(r=>r.id===button.dataset.id);if(!this.can('treasury.prepare')){if(this.canOpenFinal(record))await this.openFinal(record);return;}this.open(record);return;}
      if(action==='archive-open'){const record=this.archiveRecords.find(r=>r.id===button.dataset.id);if(record)await this.openArchive(record);return;}
      if(action==='back'){if(this.dirty&&!confirm('Discard these unsaved changes and return to all reports?'))return;await this.list();return;}
      if(action==='add-account'){this.clearCollectionReviews('accounts');this.draft.accounts.push({id:crypto.randomUUID(),name:'Additional account',activityComplete:false,...Object.fromEntries(fields.map(([k])=>[k,null]))});this.editChanged();return;}
      if(action.startsWith('add-')){
        const collection=action.slice(4);
        if(!this.canEdit()||!Object.hasOwn(newRows,collection))return;
        const index=this.draft[collection].push(newRows[collection]())-1;
        // Appending leaves the positions and evidence of existing rows intact.
        this.editChanged(`${collection}.${index}.${newRowField[collection]}`);
        return;
      }
      if(action==='remove'){this.clearCollectionReviews(button.dataset.collection);this.draft[button.dataset.collection].splice(Number(button.dataset.index),1);this.editChanged();return;}
      this.busy=true;button.disabled=true;
      if(action==='recover-transactions'){
        const removals=[...this.root.querySelectorAll('[data-treasury="remove"][data-collection="accounts"]')];
        const previous=removals.map(element=>element.disabled);
        removals.forEach(element=>{element.disabled=true;});
        try{await this.recoverTransactions();}
        finally{removals.forEach((element,index)=>{if(element.isConnected)element.disabled=previous[index];});}
      }else if(action==='assign'||action==='start-report'){
        const pickedPreparer=()=>action==='start-report'?this.user().id:Number(this.root.querySelector('#treasuryPreparer').value);
        const preparerUserId=pickedPreparer();
        if(this.dirty&&await this.save()===null)return;
        if(this.dirty||preparerUserId!==pickedPreparer())throw new Error('Review the latest edits and select the preparing officer again.');
        const payload=await this.submitReportAction('assign',{preparerUserId});
        if(!payload)return;
        this.open(payload.report);this.message(payload.organizationWarning||'Assigned to '+payload.report.createdBy+'. The original records were organized into the prefilled report.');
      }else if(action==='access'){
        await this.api('/api/treasury/access/'+button.dataset.id,{method:'PUT',body:JSON.stringify({enabled:button.dataset.enabled==='true'})});await this.list();
      }else if(action==='generate'){
        const form=new FormData();form.append('intent',this.root.querySelector('input[name=treasuryIntent]:checked').value);form.append('sourceText',this.root.querySelector('#bankingSourceText').value);for(const file of this.root.querySelector('#bankingFiles').files)form.append('files',file);
        sourceControls.forEach(({element})=>{element.disabled=true;});
        this.message('The banking information is being read and organized into the report. Scanned pages may take a minute.');
        const {report}=await this.api('/api/treasury/generate',{method:'POST',body:form});if(report.status==='awaiting_preparer'){await this.list();this.message('Banking information was organized into a prefilled report. The Dashboard alert closes when a preparer claims it or a signed report covers that reporting period.');}else{this.open(report);}
      }else if(action==='organize'){
        if(!confirm('Reorganize the original banking source? This replaces the fields currently shown. Review the result before saving.'))return;
        const id=this.record.id,revision=this.record.revision,before=JSON.stringify(this.draft);
        const {draft}=await this.api(`/api/treasury/${id}/organize`,{method:'POST',body:JSON.stringify({revision})});
        if(this.record?.id!==id)return;
        if(JSON.stringify(this.draft)!==before)throw new Error('You edited the report while its source was being organized. Your latest edits have been kept.');
        this.draft=draft;this.changedRowCollections=new Set(['accounts','transactions','funds','obligations']);this.editChanged();this.message('Source reorganized. Review the preview and source references, then save your corrections.');
      }else if(action==='save'){
        const saved=await this.save();
        if(saved!==null)this.message(saved?'Draft saved.':'Earlier edits saved. Your latest edits are still open.');
      }
      else if(action==='preview'){await this.preview();}
      else if(action==='delete'){if(!confirm('Delete this unsigned treasurer report?'))return;await this.api('/api/treasury/'+button.dataset.id,{method:'DELETE'});await this.list();}
      else if(['preparer-attest','mark-distributed'].includes(action)){
        if(action==='preparer-attest'&&await this.save()===null)return;
        if(this.dirty)throw new Error('Save your latest edits and review the report before continuing.');
        const payload=await this.submitReportAction(action);
        if(!payload)return;
        this.open(payload.report);this.message(payload.notificationWarnings?.join(' ')||'Report updated.');
      }
    }catch(error){
      this.message(error.message,true);
      if(action==='preparer-attest'){
        const notice=this.root.querySelector('#treasuryMessage');
        notice?.scrollIntoView?.({block:'center'});
        notice?.focus?.({preventScroll:true});
      }
    }finally{this.busy=false;sourceControls.forEach(({element,disabled})=>{if(element.isConnected)element.disabled=disabled;});if(button.isConnected)button.disabled=false;this.consumePendingRefresh();}
  }
  resumeOrList(){
    if(this.record&&this.workspaceUserId===this.user()?.id&&this.can('treasury.prepare'))return;
    return this.list();
  }
  continueDraft(record, target){
    if(!this.can('treasury.prepare')||record?.status!=='draft'||record.preparerUserId!==this.user()?.id||record.preparerAttestedAt)return false;
    if(this.busy||this.loadingList){this.message('Wait for the current report action, then try again.',true);return false;}
    const sameDraft=record.id===this.record?.id&&this.workspaceUserId===this.user()?.id;
    if(this.dirty&&!sameDraft){this.message('Save the open report before continuing another draft.',true);return false;}
    if(sameDraft&&this.dirty&&record.revision!==this.record.revision){
      this.showEditorTab('review');
      const notice=this.root.querySelector('#treasuryMessage');
      this.message('A newer saved revision is available. Your open edits have been kept. Review them before continuing.',true);
      if(notice){notice.tabIndex=-1;notice.focus({preventScroll:true});notice.scrollIntoView({block:'center'});}
      return true;
    }
    if(!sameDraft||!this.dirty&&record.revision>this.record.revision)this.open(record);
    const issues=this.record.continueIssues||[];
    const next=issues.find(issue=>issue.target===target)||issues[0];
    this.focusContinueIssue(next?.target||'review');
    return true;
  }
  focusContinueIssue(target){
    if(typeof target!=='string'||!this.record||!this.canEdit())return;
    const confirm=target.startsWith('confirm:');
    const path=confirm?target.slice('confirm:'.length):target;
    const collection=path.split('.')[0];
    const panels={accounts:'accounts',funds:'funds',obligations:'funds',fundsReviewed:'funds',obligationsReviewed:'funds',
      'add-account':'accounts', transactions:'transactions', sourceReviewed:'review', review:'review'};
    const tab=panels[collection]||'details';
    this.showEditorTab(tab);
    const savedRows=this.record.draft?.[collection], activeRows=this.draft?.[collection];
    const staleRow=this.dirty&&path.includes('.')&&(this.changedRowCollections?.has(collection)
      || Array.isArray(savedRows)&&Array.isArray(activeRows)&&savedRows.length!==activeRows.length);
    const anchors={period:'[data-treasury-period]', 'add-account':'[data-treasury="add-account"]', transactions:'[data-treasury="add-transactions"]', review:'[data-treasury="preparer-attest"]'};
    const field=anchors[path]||(confirm?'button':'input,select,textarea').split(',').map(tag=>`${tag}[data-path="${CSS.escape(path)}"]`).join(',');
    const destination=(!staleRow&&this.root.querySelector(field))||this.root.querySelector(`[data-treasury-tab="${tab}"]`);
    destination?.scrollIntoView?.({block:'center'});
    destination?.focus?.({preventScroll:true});
  }
  refreshContinueChecklist(){
    const checklist=this.root.querySelector('#treasuryContinueChecklist');
    if(!checklist)return;
    const items=this.record.continueIssues||[];
    checklist.querySelector('summary').textContent=items.length?`What’s left (${items.length})`:'What’s left';
    checklist.querySelector('ul').innerHTML=(items.length?items:[{label:'Review and sign the report',target:'review'}])
      .map(item=>`<li><button type="button" class="text-button" data-treasury-continue="${esc(item.target)}">${esc(item.label)}</button></li>`).join('');
  }
  async list(){
    if(this.loadingList){this.refreshPending=true;return;}
    this.loadingList=true;this.refreshPending=false;
    this.top();
    clearTimeout(this.timer);this.sequence++;await this.previewView?.clear();this.previewView=null;if(this.url)URL.revokeObjectURL(this.url);this.record=null;this.finalRecord=null;this.draft=null;this.dirty=false;
    this.root.innerHTML=`<div class="content-head"><div><p class="eyebrow">LODGE FINANCIAL RECORDS</p><h1>Treasurer Reports</h1><p>${this.can('treasury.prepare')?'Prepare and review treasurer reports.':this.can('treasury.upload')?'Provide banking records and read finalized treasurer reports.':'Read finalized treasurer reports.'}</p></div></div><p id="treasuryMessage" role="status"></p><div class="treasury-source panel"><h2>Add banking information</h2><p id="treasuryGenerationStatus" class="helper generation-status" role="status"></p><p class="helper">Add the banking records once. Account names and statement headings are used to separate checking, savings and any additional accounts automatically.</p><section class="treasury-group treasury-account-source"><h3>Banking records</h3><label for="bankingFiles">Statements, transaction screenshots or exported records</label><input id="bankingFiles" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt"><label for="bankingSourceText">Or paste transactions, balances or banking notes</label><textarea id="bankingSourceText" rows="9" placeholder="Include the account or product name, bank-posted dates, descriptions and amounts. You may paste checking and savings information together."></textarea></section><p class="helper">PDF, PNG, JPG or TXT. Up to 5 files total, 12 MB each and 20 MB combined. Include bank-posted dates for transactions and add any outstanding checks, pending deposits, fenced funds and unpaid bills you know about.</p><fieldset class="treasury-intent"><legend>What would you like to do?</legend><label><input type="radio" name="treasuryIntent" value="save" checked><span><strong>Save banking information for a report</strong><small>The uploaded banking information is organized into a prefilled report so an authorized preparer can claim and finish it later.</small></span></label>${this.can('treasury.prepare')?'<label><input type="radio" name="treasuryIntent" value="complete"><span><strong>I’m completing the report</strong><small>Use this information to open and complete my prefilled report.</small></span></label>':''}</fieldset><p class="helper">The upload is organized now. Choose whether you will finish it or leave the prefilled report for another authorized preparer.</p><button data-treasury="generate" class="primary" type="button">Continue</button></div><div id="treasuryAccess"></div><div id="treasuryList" class="treasury-list"></div>`;
    if(this.can('treasury.prepare')){const create=document.createElement('button');create.type='button';create.className='primary treasury-manual-start';create.dataset.treasury='new-draft';create.textContent='Enter a report manually';this.root.querySelector('.treasury-source').before(create);}
    const sourcePanel=this.root.querySelector('.treasury-source');if(sourcePanel)sourcePanel.hidden=!this.can('treasury.upload');
    if(this.can('treasury.prepare'))void showGenerationStatus(this.root.querySelector('#treasuryGenerationStatus'),this.api,this.user()?.role);
    try{const [current,archive]=await Promise.all([this.api('/api/treasury'),this.api('/api/archives/treasury')]);this.records=current.reports;this.archiveRecords=archive.records||[];const currentHtml=this.records.length?this.records.map(r=>`<article class="treasury-record"><div><h3>${esc(r.draft.periodEnd||'Reporting date needs review')}</h3><p>${esc(r.preparerUserId===this.user().id?'Assigned to you':r.createdBy||'Available for a preparer')} · Uploaded by ${esc(r.uploadedBy)} · ${esc(statusNames[r.status])}</p></div>${this.can('treasury.prepare')||this.canOpenFinal(r)?`<button class="secondary" data-treasury="open" data-id="${esc(r.id)}">${this.can('treasury.prepare')?'Review':'View PDF'}</button>`:''}${this.can('treasury.prepare')&&['draft','awaiting_preparer'].includes(r.status)&&(r.createdByUserId===this.user().id||r.preparerUserId===this.user().id||this.user().role==='owner')?`<button class="secondary danger-text" data-treasury="delete" data-id="${esc(r.id)}">Delete</button>`:''}</article>`).join(''):'<p>No current treasurer reports yet.</p>';const archiveHtml=this.archiveRecords.length?`<h2 class="archive-heading">Historical treasurer reports</h2>${this.archiveRecords.map(r=>`<article class="treasury-record"><div><h3>${esc(r.title)}</h3><p>Historical Lodge archive</p></div><button class="secondary" data-treasury="archive-open" data-id="${esc(r.id)}">View PDF</button></article>`).join('')}`:'';this.root.querySelector('#treasuryList').innerHTML=currentHtml+archiveHtml;}catch(e){this.message(e.message,true);}finally{this.loadingList=false;this.consumePendingRefresh();}
  }
  refreshPermissions(){
    const source=this.root.querySelector('.treasury-source');if(source)source.hidden=!this.can('treasury.upload');
    this.root.querySelectorAll('[data-treasury="new-draft"]').forEach(button=>button.hidden=!this.can('treasury.prepare'));
    this.refreshEditorLock();
    const checklist=this.root.querySelector('#treasuryContinueChecklist');
    if(checklist)checklist.hidden=!this.canEdit();
    this.root.querySelectorAll('[data-treasury]').forEach(button=>{
      if(button.dataset.treasury==='open'){const record=this.records?.find(item=>item.id===button.dataset.id);button.hidden=!this.can('treasury.prepare')&&!this.canOpenFinal(record);button.textContent=this.can('treasury.prepare')?'Review':'View PDF';}
      if(['save','organize','assign','start-report','preparer-attest','delete'].includes(button.dataset.treasury))button.hidden=!this.can('treasury.prepare');
    });
  }
  refreshEditorLock(){
    if(this.record)this.root.querySelectorAll('fieldset').forEach(fieldset=>fieldset.disabled=this.editLocked||!this.canEdit());
    const preparer=this.root.querySelector('#treasuryPreparer');
    if(preparer)preparer.disabled=Boolean(this.editLocked);
  }
  canOpenFinal(record){return this.can('treasury.view')&&['ready_for_distribution','distributed'].includes(record?.status);}
  canEdit(){return this.can('treasury.prepare')&&this.record?.status==='draft'&&this.record.preparerUserId===this.user().id;}
  async openFinal(record){
    if(!this.canOpenFinal(record))return;
    const userId=this.user()?.id;
    const blob=await this.api(`/api/treasury/${record.id}/pdf`);
    if(this.user()?.id!==userId||!this.canOpenFinal(record))return;
    this.finalRecord=record;this.workspaceUserId=userId;
    if(this.url)URL.revokeObjectURL(this.url);this.url=URL.createObjectURL(blob);
    this.root.innerHTML=`<div class="content-head"><div><h1>Treasurer report</h1><p>${esc(record.draft?.periodEnd||'Finalized report')}</p></div><button data-treasury="back" class="secondary">All reports</button></div><p id="treasuryMessage" role="status"></p>${renderTreasuryTransactions(record.draft)}<div class="row-buttons">${transactionDownload(record.draft)}<a class="secondary" href="${this.url}" download="Treasurer Report.pdf">Save PDF</a></div><div id="treasuryFinalPreview"></div>`;
    this.previewView=new MinutesPreview(this.root.querySelector('#treasuryFinalPreview'));
    await this.previewView.show(new Uint8Array(await blob.arrayBuffer()));
  }
  async openArchive(record){
    this.finalRecord=null;
    const blob=await this.api(`/api/archives/treasury/${record.id}/pdf`);
    if(this.url)URL.revokeObjectURL(this.url);this.url=URL.createObjectURL(blob);
    this.root.innerHTML=`<div class="content-head"><div><p class="eyebrow">HISTORICAL LODGE ARCHIVE</p><h1>${esc(record.title)}</h1></div><button data-treasury="back" class="secondary">All reports</button></div><p id="treasuryMessage" role="status"></p><a class="secondary" href="${this.url}" download="${esc(record.title)}.pdf">Save PDF</a><div id="treasuryFinalPreview"></div>`;
    this.previewView=new MinutesPreview(this.root.querySelector('#treasuryFinalPreview'));
    await this.previewView.show(new Uint8Array(await blob.arrayBuffer()));
  }
  open(record){this.top();this.workspaceUserId=this.user()?.id;this.record=record;this.finalRecord=null;this.sourceFiles=[];this.recoverySourceId=null;this.draft=structuredClone(record.draft);this.dirty=false;this.changedRowCollections=new Set();this.editorTab=record.status==='awaiting_preparer'||!record.draft.transactions?.length?'details':'transactions';this.renderEditor();this.schedule();this.loadHandoff().catch(e=>this.message(e.message,true));}
  async loadHandoff(){
    const id=this.record.id, userId=this.user()?.id;
    const [source,{preparers}]=await Promise.all([this.api(`/api/treasury/${id}/source`),this.api('/api/treasury/preparers')]);
    if(this.record?.id!==id||this.user()?.id!==userId)return;this.sourceFiles=source.files;
    this.recoverySourceId=source.text?.trim()?id:null;
    const recover=this.root.querySelector('[data-treasury="recover-transactions"]');
    if(recover)recover.hidden=!this.recoverySourceId;
    const sourceShortcut=this.root.querySelector('[data-treasury="show-source"]');
    if(sourceShortcut)sourceShortcut.hidden=!source.text?.trim()&&!source.files.length;
    const originalFiles=source.files.map(f=>`<li><button class="secondary" type="button" data-activity-name="Download banking source file" data-treasury="source-file" data-id="${esc(f.id)}">Download ${f.accountLabel?`${esc(f.accountLabel)}: `:''}${esc(f.name)}</button></li>`).join('');
    this.root.querySelector('#treasuryOriginals').innerHTML=`${originalFiles?`<ul class="treasury-original-files">${originalFiles}</ul>`:''}${source.text?`<pre>${esc(source.text)}</pre>`:!originalFiles?'<p class="helper">This report has no uploaded files or notes.</p>':''}`;
    const mayAssign=(this.record.status==='awaiting_preparer'&&(this.record.createdByUserId===this.user().id||this.user().role==='owner'))||(this.record.status==='draft'&&this.user().role==='owner');
    const assignment=`<p>Select yourself to continue, or hand the records and prefilled draft to another officer.</p><label class="treasury-field">Preparing officer<select id="treasuryPreparer"><option value="">Choose an officer</option>${preparers.map(p=>`<option value="${p.id}" ${p.id===this.record.preparerUserId?'selected':''}>${esc(p.name)}${p.id===this.user().id?' (I will prepare it)':''}</option>`).join('')}</select></label><button data-treasury="assign" class="primary">Continue with selected officer</button>`;
    const pending=this.record.status==='awaiting_preparer';
    this.root.querySelector('#treasuryHandoff').innerHTML=`<p>Uploaded by <strong>${esc(this.record.uploadedBy)}</strong></p>${this.record.status==='superseded'?`<section class="treasury-group"><h2>Source retained for review</h2><p>This upload predates a completed report covering the same period. Its preparation alert is closed, but the original banking information remains available here for reconciliation. Completed report reference: ${esc(this.record.supersededByReportId||'not recorded')}.</p></section>`:pending?`<section class="treasury-group"><h2>Prefilled report ready</h2><p>The uploaded banking information has been organized into this report. Claim it to confirm or correct the values and finish the report. The claim prevents another officer from working on the same report.</p>${this.can('treasury.prepare')?'<button data-treasury="start-report" class="primary">Claim this prefilled report</button>':''}</section>`:`<p>Preparing officer: <strong>${esc(this.record.createdBy)}</strong>${this.record.preparerUserId===this.user().id?' (assigned to you)':''}</p>`}${mayAssign?`<details><summary>${pending?'Assign a preparing officer (optional)':'Change preparing officer'}</summary>${assignment}</details>`:''}`;
  }
  editChanged(focusPath){
    this.dirty=true;this.renderEditor();this.schedule();
    this.loadHandoff().catch(e=>this.message(e.message,true));
    if(focusPath){
      const field=this.root.querySelector(`input[data-path="${CSS.escape(focusPath)}"]`);
      field?.scrollIntoView?.({block:'center'});
      field?.focus?.({preventScroll:true});
    }
  }
  downloadFile(blob, name){
    const url=URL.createObjectURL(blob), link=document.createElement('a');
    link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async recoverTransactions(){
    if(!this.canEdit()||this.recoverySourceId!==this.record.id||this.draft.transactions.length)return;
    if(this.dirty&&await this.save()!==true){
      this.message('Your latest edits are still open. Save them before recovering activity.',true);
      return;
    }
    if(!this.canEdit()||this.recoverySourceId!==this.record.id||this.draft.transactions.length)return;
    const record=this.record, userId=this.user()?.id;
    this.message('Looking for posted activity in the saved banking source…');
    const { draft, recoveredCount }=await this.api(`/api/treasury/${record.id}/recover-transactions`,{
      method:'POST',body:JSON.stringify({revision:record.revision}),
    });
    if(this.record!==record||this.user()?.id!==userId||!this.canEdit()||this.draft.transactions.length)return;
    if(!recoveredCount){
      this.message('The saved banking source did not yield posted activity for this period. Review the original files or enter the missing transactions.');
      return;
    }
    const working=this.draft;
    const affectedAccounts=new Set(draft.transactions.map(transaction=>transaction.account));
    const currentAccounts=new Set(working.accounts.map(account=>account.id));
    if([...affectedAccounts].some(id=>!currentAccounts.has(id))){
      this.message('The report’s accounts changed. Review the accounts and try recovering activity again.',true);
      return;
    }
    working.transactions=structuredClone(draft.transactions);
    const reviewEntries=Object.entries(working.fieldReviews||{}).filter(([key])=>!key.startsWith('transactions.'));
    const recoveredReviews=Object.entries(draft.fieldReviews||{}).filter(([key])=>key.startsWith('transactions.'));
    working.fieldReviews=Object.fromEntries([...reviewEntries,...recoveredReviews]);
    const recoveryEvidence=/^\s*(?:Source evidence: transactions\[|Posted activity was recovered from)/i;
    const retainedNotes=(working.extractionNotes||[]).map(note=>String(note).split('\n').filter(line=>!recoveryEvidence.test(line)).join('\n')).filter(Boolean);
    const recoveredNotes=(draft.extractionNotes||[]).map(note=>String(note).split('\n').filter(line=>recoveryEvidence.test(line)).join('\n')).filter(Boolean);
    working.extractionNotes=[...new Set([...retainedNotes,...recoveredNotes])];
    working.accounts.forEach(account=>{if(affectedAccounts.has(account.id))account.activityComplete=false;});
    working.sourceReviewed=false;
    this.editChanged('transactions.0.date');
    this.message(`${recoveredCount} posted ${recoveredCount===1?'transaction':'transactions'} recovered into this draft. Check the entries against the bank record and reconcile the affected accounts before saving and signing.`);
  }
  downloadTransactions(){
    const record=this.record||this.finalRecord;
    if(!record||this.workspaceUserId!==this.user()?.id||!(this.canEdit()||this.canOpenFinal(record)))return;
    const draft=this.draft||record.draft, rows=exportableTreasuryRows(draft);
    if(!rows.length)return;
    const status=record.status==='draft'?'Draft-':'';
    const ending=/^\d{4}-\d{2}-\d{2}$/.test(draft.periodEnd)?draft.periodEnd:'report';
    this.downloadFile(new Blob(['\uFEFF',treasuryTransactionCsv(rows)],{type:'text/csv;charset=utf-8'}),`Treasurer-${status}Transactions-${ending}.csv`);
  }
  showEditorTab(tab){
    if(!editorTabs.some(([key])=>key===tab))return;
    this.editorTab=tab;
    this.root.querySelectorAll('[data-treasury-panel]').forEach(panel=>{panel.hidden=panel.dataset.treasuryPanel!==tab;});
    this.root.querySelectorAll('[data-treasury-tab]').forEach(button=>{const selected=button.dataset.treasuryTab===tab;button.classList.toggle('is-selected',selected);button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;});
    this.root.querySelector('.treasury-form-scroll')?.scrollTo?.({top:0,left:0,behavior:'auto'});
  }
  clearCollectionReviews(collection){
    clearCollectionReviewEvidence(this.draft,collection);
    this.changedRowCollections??=new Set();
    this.changedRowCollections.add(collection);
  }
  ensureReviewPaths(){this.draft.fieldReviews??={};const add=path=>{if(!Object.hasOwn(this.draft.fieldReviews,path))this.draft.fieldReviews[path]='unresolved';};this.draft.accounts.forEach((_row,index)=>fields.forEach(([field])=>add(`accounts.${index}.${field}`)));this.draft.transactions.forEach((_row,index)=>['date','account','kind','amount','description','reference'].forEach(field=>add(`transactions.${index}.${field}`)));this.draft.funds.forEach((_row,index)=>['name','account','amount','restriction'].forEach(field=>add(`funds.${index}.${field}`)));this.draft.obligations.forEach((_row,index)=>['name','amount','dueDate','note'].forEach(field=>add(`obligations.${index}.${field}`)));}
  isReviewable(path){return Boolean(path&&this.draft?.fieldReviews&&Object.hasOwn(this.draft.fieldReviews,path));}
  pathValue(path){return path.split('.').reduce((object,key)=>object?.[key],this.draft);}
  valuePresent(value){return value!==null&&value!==undefined&&String(value).trim()!==''&&value!=='review';}
  reviewControl(path){if(!this.isReviewable(path))return '';const state=this.draft.fieldReviews[path],good=['matched','confirmed','corrected'].includes(state),hasValue=this.valuePresent(this.pathValue(path));const label=state==='matched'?'Matched to uploaded source':state==='confirmed'?'Officer confirmed':state==='corrected'?'Officer correction recorded':hasValue?'Confirm this value':'Needs information';const style=good?'is-confirmed':hasValue?'needs-confirmation':'needs-correction';const instruction=good?'Select if this is incorrect.':hasValue?'Select to confirm this prefilled value.':'Select to enter the missing information.';return `<button class="treasury-field-review ${style}" data-treasury="review-field" data-path="${esc(path)}" type="button" aria-label="${esc(label)}. ${instruction}" title="${esc(label)}"><span aria-hidden="true">${good?'✓':hasValue?'?':'✕'}</span><small>${esc(label)}</small></button>`;}
  updateReviewControl(path){const old=this.root.querySelector(`.treasury-field-review[data-path="${CSS.escape(path)}"]`);if(!old)return;const wrapper=document.createElement('div');wrapper.innerHTML=this.reviewControl(path);old.replaceWith(wrapper.firstElementChild);}
  input(path,label,kind='text',value,readonly=false){
    if(value===undefined)value=path.split('.').reduce((object,key)=>object?.[key],this.draft);
    const type=kind==='money'?'text':kind;
    const numeric=kind==='number'?'step="0.01" inputmode="decimal"':kind==='money'?'inputmode="decimal" maxlength="20"':'';
    return `<div class="treasury-reviewed-field"><label class="treasury-field">${esc(label)}<input data-path="${path}" type="${type}" ${numeric} ${readonly?'readonly aria-readonly="true"':''} value="${esc(value)}" placeholder="${kind==='money'?'0.00':'Enter the correct information'}"></label>${readonly?'':this.reviewControl(path)}</div>`;
  }
  checkbox(path,label){return `<label class="treasury-check"><input type="checkbox" data-path="${path}" ${path.split('.').reduce((o,k)=>o?.[k],this.draft)?'checked':''}>${esc(label)}</label>`;}
  select(path,label,options,value){return `<div class="treasury-reviewed-field"><label class="treasury-field">${esc(label)}<select data-path="${path}">${options.map(([key,name])=>`<option value="${esc(key)}" ${key===value?'selected':''}>${esc(name)}</option>`).join('')}</select></label>${this.reviewControl(path)}</div>`;}
  renderEditor(){
    this.ensureReviewPaths();const d=this.draft,editable=this.canEdit(),accountOptions=[['','Choose account'],...d.accounts.map(a=>[a.id,a.name])];
    const activityNotice=d.transactions.length?'':`<p class="treasury-activity-notice">No current-period transactions are listed. Add posted activity from ${esc(d.periodStart||'the first included date')} through ${esc(d.periodEnd||'the report preparation date')}.</p>`;
    const mayOpenSource=this.user()?.role==='owner'||this.record.createdByUserId===this.user()?.id||this.record.preparerUserId===this.user()?.id;
    this.previewView?.clear();this.sequence++;const disabled=editable?'':'disabled';
    const detailsPanel=`<section class="treasury-editor-panel" data-treasury-panel="details" id="treasury-panel-details" role="tabpanel" aria-labelledby="treasury-tab-details"><div id="treasuryHandoff"></div><p id="treasuryGenerationStatus" class="helper generation-status" role="status"></p>${editable?'<button data-treasury="organize" class="secondary" type="button">Reorganize original source</button>':''}<details id="treasurySource"><summary>Original banking records and notes</summary><div id="treasuryOriginals"></div></details><fieldset ${disabled}><p class="helper" tabindex="-1" data-treasury-period><strong>Fixed reporting period:</strong> Only bank-posted activity from ${esc(d.periodStart||'the first included date')} through ${esc(d.periodEnd||'the report preparation date')} is included. PDFs, screenshots, pasted activity and typed notes are all limited to these dates.</p><p class="treasury-review-key"><span class="review-key-good">✓ Source matched, confirmed or corrected</span><span class="review-key-confirm">? Prefilled and awaiting confirmation</span><span class="review-key-bad">✕ Information not found</span></p>${editable?'<button data-treasury="confirm-prefilled" class="secondary" type="button">Confirm all prefilled values</button>':''}<div class="treasury-grid">${this.input('periodStart','First included date','date',undefined,true)}${this.input('periodEnd','Report prepared through','date',undefined,true)}${this.input('presentedOn','Date actually presented','date')}${this.input('bankName','Bank / credit union')}</div><details><summary>Source and import review</summary><p>${d.sourceNames.map(esc).join(', ')}</p>${d.extractionNotes.map(n=>`<p>${esc(n)}</p>`).join('')}<p>These source lines did not map to a financial field. Add any relevant details below before confirming the import.</p><pre>${esc(d.unmappedLines.join('\n'))}</pre></details></fieldset></section>`;
    const accountsPanel=`<section class="treasury-editor-panel" data-treasury-panel="accounts" id="treasury-panel-accounts" role="tabpanel" aria-labelledby="treasury-tab-accounts"><fieldset ${disabled}>${d.accounts.map((a,i)=>`<section class="treasury-group"><h2>${esc(a.name)}</h2>${this.input(`accounts.${i}.name`,'Account label')}<div class="treasury-grid">${fields.map(([key,label])=>this.input(`accounts.${i}.${key}`,label,'number')).join('')}</div>${this.checkbox(`accounts.${i}.activityComplete`,'I checked that every bank-posted transaction for this account is listed on the Transactions page. Blank activity totals may be calculated from those entries.')}<button class="text-button" data-treasury="remove" data-collection="accounts" data-index="${i}" type="button">Remove account</button></section>`).join('')}<button class="secondary" data-treasury="add-account" type="button">Add account</button></fieldset></section>`;
    const fundsPanel=`<section class="treasury-editor-panel" data-treasury-panel="funds" id="treasury-panel-funds" role="tabpanel" aria-labelledby="treasury-tab-funds"><fieldset ${disabled}><section class="treasury-group treasury-funds-page"><div class="treasury-section-heading"><h2>Fenced Money</h2>${editable?'<button class="secondary" data-treasury="add-funds" type="button">Add fenced fund</button>':''}</div><p class="helper">Add each designated fund with its name, bank account and amount.</p>${d.funds.map((f,i)=>`<div class="treasury-entry"><div class="treasury-grid">${this.input(`funds.${i}.name`,'Fund name')}${this.select(`funds.${i}.account`,'Account',accountOptions,f.account)}${this.input(`funds.${i}.amount`,'Amount','money')}${this.input(`funds.${i}.restriction`,'Restriction or designation')}</div><button class="text-button" data-treasury="remove" data-collection="funds" data-index="${i}" type="button">Remove fund</button></div>`).join('')}${this.checkbox('fundsReviewed','I confirmed all Fenced Money. If no funds are listed, none applies.')}</section><section class="treasury-group"><h2>Outstanding Obligations</h2>${d.obligations.map((o,i)=>`<div class="treasury-entry"><div class="treasury-grid">${this.input(`obligations.${i}.name`,'Payee or obligation')}${this.input(`obligations.${i}.amount`,'Amount','number')}${this.input(`obligations.${i}.dueDate`,'Due date','date')}${this.input(`obligations.${i}.note`,'Note')}</div><button class="text-button" data-treasury="remove" data-collection="obligations" data-index="${i}" type="button">Remove obligation</button></div>`).join('')}<button class="secondary" data-treasury="add-obligations" type="button">Add obligation</button>${this.checkbox('obligationsReviewed','I confirmed all Outstanding Obligations. If none are listed, none applies.')}</section></fieldset></section>`;
    const transactionsPanel=`<section class="treasury-editor-panel" data-treasury-panel="transactions" id="treasury-panel-transactions" role="tabpanel" aria-labelledby="treasury-tab-transactions"><section class="treasury-group treasury-transactions-page"><div class="treasury-section-heading"><div><p class="eyebrow">BANK-POSTED HISTORY</p><h2>Transactions</h2></div><span class="treasury-transaction-count">${d.transactions.length}</span></div><p>Confirm the account, bank-posted date, type and amount for each entry. Use the uploaded PDF, screenshot, pasted activity or typed notes to check the entries. Posted activity appears under Receipts, Disbursements and Transfers. Confirm that each account’s activity is complete on the Accounts page.</p><div class="treasury-transaction-tools">${editable?'<button class="primary" data-treasury="add-transactions" type="button">Add transaction manually</button>':''}${editable&&!d.transactions.length?'<button class="secondary" data-treasury="recover-transactions" type="button" hidden>Recover posted activity</button>':''}${editable||this.canOpenFinal(this.record)?transactionDownload(d):''}${mayOpenSource?'<button class="secondary" data-treasury="show-source" type="button" hidden>Original banking records</button>':''}</div>${activityNotice}<fieldset ${disabled}>${d.transactions.map((t,i)=>`<div class="treasury-entry treasury-transaction-entry"><div class="treasury-entry-heading"><strong>Transaction ${i+1}</strong><span>${esc(t.date||'Date not found')}</span></div><div class="treasury-grid">${this.input(`transactions.${i}.date`,'Bank-posted date','date')}${this.select(`transactions.${i}.account`,'Account',accountOptions,t.account)}${this.select(`transactions.${i}.kind`,'Entry type',[['review','Needs correction'],['receipt','Receipt'],['payment','Disbursement'],['transfer_in','Transfer into this account'],['transfer_out','Transfer out of this account']],t.kind)}${this.input(`transactions.${i}.amount`,'Amount','money')}${this.input(`transactions.${i}.description`,'Description used on the report')}${this.input(`transactions.${i}.reference`,'Check number or reference')}<label class="treasury-check treasury-posted-check"><input data-path="transactions.${i}.postedDateConfirmed" type="checkbox" ${t.postedDateConfirmed?'checked':''}><span>Bank-posted date confirmed</span></label></div><button class="text-button" data-treasury="remove" data-collection="transactions" data-index="${i}" type="button">Remove transaction</button></div>`).join('')}</fieldset></section></section>`;
    const reviewPanel=`<section class="treasury-editor-panel" data-treasury-panel="review" id="treasury-panel-review" role="tabpanel" aria-labelledby="treasury-tab-review"><fieldset ${disabled}><label>Treasurer’s remarks<textarea data-path="remarks" rows="4">${esc(d.remarks)}</textarea></label>${this.checkbox('sourceReviewed','I checked the source, amounts, classifications and any unmapped lines.')}</fieldset><div class="treasury-actions">${this.user().role==='owner'&&this.record.status==='draft'&&this.record.preparerUserId!==this.user().id?'<button data-treasury="start-report" class="primary">Prepare this report as WM</button>':''}${this.record.status==='draft'&&this.record.preparerUserId===this.user().id?'<button data-treasury="preparer-attest" class="primary">Sign and finalize report</button>':''}${this.record.status==='ready_for_distribution'&&['owner','secretary'].includes(this.user().role)?'<button data-treasury="mark-distributed" class="primary">Mark as distributed</button>':''}</div></section>`;
    this.root.innerHTML=`<div class="content-head"><div><p class="eyebrow">${esc(statusNames[this.record.status])}</p><h1>Review treasurer report</h1>${editable?`<p id="treasurySaveState" class="helper" role="status">${esc(this.savedLabel())}</p>`:''}</div><div class="row-buttons"><button type="button" data-treasury="back" class="secondary">All reports</button>${editable?'<button type="button" data-treasury="save" class="primary">Save Draft</button>':''}</div></div><p id="treasuryMessage" tabindex="-1" role="status"></p>${!editable&&this.record.status==='draft'?`<p class="treasury-activity-notice">${esc(this.record.createdBy||'The assigned preparing officer')} can edit and sign this draft.</p>`:''}${editable&&Array.isArray(this.record.continueIssues)?'<details id="treasuryContinueChecklist" class="panel"><summary>What’s left</summary><p id="treasuryContinueStatus" class="helper"></p><ul></ul></details>':''}<div class="treasury-workspace"><div class="treasury-form"><div class="treasury-editor-tabs" role="tablist" aria-label="Treasurer report sections">${editorTabs.map(([key,label])=>`<button type="button" id="treasury-tab-${key}" data-treasury-tab="${key}" role="tab" aria-controls="treasury-panel-${key}">${label}${key==='transactions'?` <span>${d.transactions.length}</span>`:''}</button>`).join('')}</div><div class="treasury-form-scroll">${detailsPanel}${accountsPanel}${fundsPanel}${transactionsPanel}${reviewPanel}</div></div>
      <aside class="treasury-preview"><h2>Document preview</h2><p id="treasuryPreviewState" role="status"></p><a id="treasuryPdf" class="secondary hidden" download="Treasurer Report.pdf">Download this PDF</a><div id="treasuryEditorLedger">${renderTreasuryTransactions(d)}</div><div id="treasuryPreviewPages" class="minutes-pdf-pages"></div></aside></div>`;
    void showGenerationStatus(this.root.querySelector('#treasuryGenerationStatus'),this.api,this.user()?.role);
    this.previewView=new MinutesPreview(this.root.querySelector('#treasuryPreviewPages'));
    this.showEditorTab(this.editorTab);
    this.refreshContinueChecklist();
    this.saveState();
  }
  schedule(){clearTimeout(this.timer);this.sequence++;const download=this.root.querySelector('[data-treasury="download-transactions"]');if(download)download.disabled=!exportableTreasuryRows(this.draft).length;const link=this.root.querySelector('#treasuryPdf');link?.classList.add('hidden');const state=this.root.querySelector('#treasuryPreviewState');if(state)state.textContent='Updating preview…';const ledger=this.root.querySelector('#treasuryEditorLedger');if(ledger)ledger.innerHTML=renderTreasuryTransactions(this.draft);this.timer=setTimeout(()=>this.preview().catch(e=>this.message(e.message,true)),700);}
  async preview(){if(!this.record)return;const sequence=++this.sequence;const blob=await this.api(`/api/treasury/${this.record.id}/preview`,{method:'POST',body:JSON.stringify({draft:this.draft})});if(sequence!==this.sequence)return;if(this.url)URL.revokeObjectURL(this.url);this.url=URL.createObjectURL(blob);await this.previewView.show(new Uint8Array(await blob.arrayBuffer()));if(sequence!==this.sequence)return;const link=this.root.querySelector('#treasuryPdf');link.href=this.url;link.classList.remove('hidden');this.root.querySelector('#treasuryPreviewState').textContent='Preview matches the current fields.';}
  async save(){
    const record=this.record, draft=this.draft, accountId=this.user()?.id;
    const submitted=JSON.stringify({draft,revision:record.revision});
    this.saveState('Saving draft…');
    try{
      const {report}=await this.api('/api/treasury/'+record.id,{method:'PUT',body:submitted});
      if(this.record!==record||this.draft!==draft||this.user()?.id!==accountId)return null;
      this.dirty=JSON.stringify({draft,revision:record.revision})!==submitted;
      this.record=report;
      this.refreshContinueChecklist();
      if(!this.dirty){this.draft=structuredClone(report.draft);this.changedRowCollections?.clear();}
      return !this.dirty;
    }finally{
      if(this.record?.id===record.id&&this.user()?.id===accountId)this.saveState();
    }
  }
  async submitReportAction(action, details={}){
    const record=this.record, accountId=this.user()?.id;
    this.editLocked=true;
    this.refreshEditorLock();
    try{
      const payload=await this.api(`/api/treasury/${record.id}/${action}`,{method:'POST',body:JSON.stringify({revision:record.revision,...details})});
      return this.record===record&&this.user()?.id===accountId?payload:null;
    }finally{
      this.editLocked=false;
      this.refreshEditorLock();
    }
  }
}
