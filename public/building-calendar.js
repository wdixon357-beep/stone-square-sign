import { easternClockForStorage, easternDateKey, formatEasternClock, formatEasternDate, formatEasternTimestamp } from './eastern-time.js';
import { attachBuildingAgreement } from './building-agreement.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
export const monthBounds = date => {
  const year=date.getFullYear(), month=date.getMonth(), pad=value=>String(value).padStart(2,'0');
  return {from:`${year}-${pad(month+1)}-01`,to:`${year}-${pad(month+1)}-${pad(new Date(year,month+1,0).getDate())}`};
};
export const eventOccurs = (event, date) => event.startDate <= date && (event.endDate || event.startDate) >= date;
export { formatEasternClock as formatCalendarTime };
function bookingTime(start, end, fallback = 'Time not provided') {
  const first = formatEasternClock(start);
  const last = formatEasternClock(end);
  if (!first) return last ? `Ends at ${last}` : fallback;
  return last ? `${first} to ${last}` : first;
}
export const eventTime = event => event.allDay ? 'All day' : bookingTime(event.startTime, event.endTime);
export const BUILDING_SPACES = ['Lodge building','Back yard','Front yard'];
export const frontYardOnly = spaces => Array.isArray(spaces) && spaces.length === 1 && spaces[0] === 'Front yard';
export const canAttestBuildingAgreement = (request, user) => Boolean(request && ['secretary', 'assistant_secretary'].includes(user?.role) && (Array.isArray(request.attestationRoles) ? request.attestationRoles : ['secretary']).includes(user.role));
export const buildingAttestationStatus = request => (request?.attestationRoles || ['secretary']).includes('assistant_secretary') ? 'Awaiting Secretary or Assistant Secretary attestation' : 'Awaiting Secretary attestation';
export const buildingSignerTitle = user => user?.role === 'assistant_secretary' ? 'Assistant Secretary' : 'Secretary';
export function validateBuildingRequest(request){
  if(!request.bookings?.length||request.bookings.length>12)return 'Choose between one and twelve dates.';
  if(!request.spaces?.length||request.spaces.some(space=>!BUILDING_SPACES.includes(space)))return 'Select at least one part of the property.';
  if(frontYardOnly(request.spaces)&&typeof request.bathroomAccess!=='boolean')return 'Choose whether you will need restroom access.';
  if(!String(request.purpose||'').trim())return 'Describe the Lodge event.';
  const seen=new Set();
  for(const booking of request.bookings){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(booking.date)||Number.isNaN(Date.parse(booking.date+'T12:00:00Z'))||new Date(booking.date+'T12:00:00Z').toISOString().slice(0,10)!==booking.date)return 'Enter a valid date for every booking.';
    if(seen.has(booking.date))return 'Use one booking row per date.';seen.add(booking.date);
    if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(booking.start)||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(booking.end)||booking.end<=booking.start)return 'Enter a start and later end time for each date using Eastern Time with AM or PM.';
  }
  return '';
}
export const buildingOverlaps=(bookings,busy)=>bookings.flatMap(booking=>busy.filter(block=>block.date===booking.date&&block.status!=='denied'&&(block.allDay||(block.start&&block.end&&booking.start<block.end&&booking.end>block.start))).map(block=>({...block,requestedDate:booking.date})));
export class BuildingCalendarWorkspace {
  constructor({api,user}) {this.api=api;this.user=user;this.month=new Date(easternDateKey()+'T12:00:00');this.calendarMode='month';this.buildingSequence=0;this.calendarSequence=0;this.buildingRoot=document.getElementById('buildingSection');this.calendarRoot=document.getElementById('calendarSection');this.bind();}
  can(key){return this.user()?.role==='owner'||Boolean(this.user()?.permissions?.includes(key));}
  bind(){
    this.calendarRoot.addEventListener('input', event=>{if(event.target.closest('#calendarEventForm'))this.calendarDirty=true;});
    this.buildingRoot.addEventListener('click',event=>{const button=event.target.closest('[data-building]');if(button){if(button.dataset.building.startsWith('request-'))void this.requestAction(button);else void this.decision(button);}});
    this.buildingRoot.addEventListener('input',event=>{const form=event.target.closest('#buildingRequestForm');if(form){this.syncBathroomQuestion(form);this.availabilityKey=null;this.saveRequestDraft(form);}});
    this.buildingRoot.addEventListener('submit',event=>{if(event.target.id==='buildingRequestForm'){event.preventDefault();void this.submitRequest(event.target);}});
    this.calendarRoot.addEventListener('click',event=>{const button=event.target.closest('[data-calendar]');if(button)this.calendarAction(button);});
    this.calendarRoot.addEventListener('submit',event=>{if(event.target.id==='calendarEventForm'){event.preventDefault();void this.saveEvent(event.target);}});
  }
  message(root,text){const element=root.querySelector('[data-message]');if(element)element.textContent=text;}
  requestDraftKey(){return this.user()?.id?`ss22-web-draft:${this.user().id}:building-request`:'';}
  clearRequestDraft(){const key=this.requestDraftKey();if(key)try{sessionStorage.removeItem(key);}catch{}}
  hasUnsavedRequest(){
    const form=this.buildingRoot.querySelector('#buildingRequestForm');if(!form)return false;
    const rows=[...form.querySelectorAll('.building-booking-row')];
    const spaces=[...form.querySelectorAll('[name="space"]:checked')].map(input=>input.value);
    return Boolean(form.querySelector('[name="purpose"]')?.value.trim()||form.querySelector('[name="phone"]')?.value.trim()||form.querySelector('[name="bathroomAccess"]:checked')||rows.length>1||rows.some(row=>[...row.querySelectorAll('[data-booking]')].some(input=>input.value))||spaces.length!==1||spaces[0]!==BUILDING_SPACES[0]);
  }
  saveRequestDraft(form){
    const key=this.requestDraftKey();if(!key)return;
    try{
      if(!this.pendingRequestPayload&&!this.hasUnsavedRequest()){sessionStorage.removeItem(key);return;}
      const draft=this.collectRequest(form,{rawTimes:true});
      delete draft.submissionId;
      draft.clockInput='am-pm';
      if(this.pendingRequestPayload){
        const {submissionId,acknowledgeAvailabilityWarning}=this.pendingRequestPayload;
        draft.pendingSubmission={submissionId,acknowledgeAvailabilityWarning};
      }
      sessionStorage.setItem(key,JSON.stringify(draft));
    }catch{}
  }
  restoreRequestDraft(form){
    const key=this.requestDraftKey();if(!key)return;
    try{
      const draft=JSON.parse(sessionStorage.getItem(key)||'null');
      if(!draft||!Array.isArray(draft.bookings))return;
      draft.bookings=draft.bookings.slice(0,12);
      const rows=form.querySelector('#buildingBookingRows');
      while(rows.children.length>1)rows.lastElementChild.remove();
      for(let index=1;index<draft.bookings.length;index++)this.addBookingRow();
      [...rows.children].forEach((row,index)=>{
        const booking=draft.bookings[index]||{};
        row.querySelectorAll('[data-booking]').forEach(input=>{
          const value=String(booking[input.dataset.booking]||'');
          input.value=input.dataset.booking==='date'||draft.clockInput==='am-pm'?value:formatEasternClock(value)||value;
        });
      });
      form.querySelectorAll('[name="space"]').forEach(input=>{input.checked=Array.isArray(draft.spaces)&&BUILDING_SPACES.includes(input.value)&&draft.spaces.includes(input.value);});
      this.syncBathroomQuestion(form);
      const bathroom=form.querySelector(`[name="bathroomAccess"][value="${draft.bathroomAccess===true?'yes':'no'}"]`);
      if(frontYardOnly(draft.spaces)&&typeof draft.bathroomAccess==='boolean'&&bathroom)bathroom.checked=true;
      form.querySelector('[name="purpose"]').value=String(draft.purpose||'').slice(0,1000);
      form.querySelector('[name="phone"]').value=String(draft.phone||'').slice(0,40);
      const pending=draft.pendingSubmission;
      const validId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pending?.submissionId||'');
      const payload=this.collectRequest(form);
      if(validId&&typeof pending.acknowledgeAvailabilityWarning==='boolean'&&!validateBuildingRequest(payload)){
        this.requestSubmissionId=pending.submissionId;
        this.pendingRequestPayload={...payload,submissionId:pending.submissionId,acknowledgeAvailabilityWarning:pending.acknowledgeAvailabilityWarning};
        form.querySelectorAll('input,textarea').forEach(element=>{element.disabled=true;});
        form.querySelector('#buildingRequestMessage').textContent='The previous submission has not been confirmed. Select Submit building request to check the original request.';
      }else{
        form.querySelector('#buildingRequestMessage').textContent='An unfinished building request from this tab has been restored.';
      }
    }catch{}
  }
  async building(){
    if(!this.can('building.view')&&!this.can('building.request'))return;
    if(this.buildingUserId!==this.user()?.id){this.requestFormOpen=false;this.requestSubmissionId=null;this.pendingRequestPayload=null;this.buildingUserId=this.user()?.id;}
    const sequence=++this.buildingSequence, userId=this.user()?.id;
    if(!this.requestFormOpen)this.buildingRoot.innerHTML='<div class="content-head"><div><h1>Building Requests</h1><p>Requests submitted through the existing building portal.</p></div><button class="secondary" data-building="refresh">Refresh</button></div><p data-message role="status"></p><div id="buildingRequestComposer"></div><div class="building-requests"></div>';
    if(this.can('building.request')&&!this.requestFormOpen){const button=document.createElement('button');button.className='primary';button.type='button';button.dataset.building='request-new';button.textContent='New Building Request';this.buildingRoot.querySelector('#buildingRequestComposer').append(button);}
    if(!this.can('building.view')){this.buildingRoot.querySelector('.building-requests').replaceChildren();if(!this.requestFormOpen)this.newRequest();return;}
    try{const result=await this.api('/api/building/requests');if(sequence!==this.buildingSequence)return;this.requests=result.requests;this.mayDecide=result.canDecide;
      this.buildingRoot.querySelector('.building-requests').innerHTML=this.requests.length?this.requests.map(request=>`<article class="panel building-request"><div class="content-head"><div><h2>${escape(request.organization)}</h2><p>${escape(request.date)} · ${escape(bookingTime(request.start,request.end))}</p></div><span class="status">${escape(request.agreementStatus==='awaiting_secretary_attestation'?buildingAttestationStatus(request):request.agreementStatus==='fully_executed'?'Agreement complete':request.status)}</span></div><p>${escape(request.spaces?.join(', '))}</p>${frontYardOnly(request.spaces)?`<p><strong>Restroom access:</strong> ${request.bathroomAccess?'Yes':'No'}</p>`:''}<p>${escape(request.description)}</p><p>${escape(request.contactName)}${request.contact?' · '+escape(request.contact):''}</p>${request.coordinator?`<p>Request coordinator: ${escape(request.coordinator.name)} · ${escape(request.coordinator.email)}</p>`:''}${request.agreementText?`<details><summary>Original accepted terms</summary><p class="helper">These are the terms originally accepted. Open the recorded agreement below for final authorization and captured signatures.</p><div class="building-agreement-text">${escape(request.agreementText)}</div></details>`:''}<p>Reference: ${escape(request.id)}</p>${request.note?`<p>Decision note: ${escape(request.note)}</p>`:''}${request.decidedBy?`<p>Recorded by ${escape(request.decidedBy)}${request.decidedAt?' · '+escape(formatEasternTimestamp(request.decidedAt)):''}</p>`:''}${request.attestedBy?`<p>Attested by ${escape(request.attestedBy.name)}${request.attestedBy.title?', '+escape(request.attestedBy.title):''}</p>`:''}${request.status!=='pending'?`<p>${request.requesterNotified?'Requester notification recorded.':request.agreementStatus==='awaiting_secretary_attestation'?'Requester notification follows the required attestation.':'Requester notification has not been confirmed.'}</p>`:''}${request.agreementStatus==='awaiting_secretary_attestation'&&canAttestBuildingAgreement(request,this.user())?`<div data-building-attestation><p class="helper">Review the approved agreement before applying your own saved ${escape(buildingSignerTitle(this.user()))} signature.</p><button class="primary" data-building="attest" data-id="${escape(request.id)}">Attest agreement</button></div>`:this.can('building.decide')&&result.canDecide&&request.status==='pending'&&(!request.ownerOnly||this.user()?.role==='owner')?`<div data-building-controls><label for="building-note-${escape(request.id)}">Note to the requester</label><textarea id="building-note-${escape(request.id)}" maxlength="2000">${escape(request.note||'')}</textarea>${request.ownerOnly?`<fieldset><legend>Lodge authorization and final conditions</legend><label>Authorization date<input id="building-auth-date-${escape(request.id)}" type="date"></label><label>Minutes or resolution reference<input id="building-auth-record-${escape(request.id)}" maxlength="500"></label><label>Approved fee<input id="building-auth-fee-${escape(request.id)}" maxlength="100" placeholder="Example: $25 per approved session"></label><label>Insurance decision<select id="building-auth-insurance-${escape(request.id)}"><option value="">Choose</option><option value="required">Required</option><option value="waived">Waived</option></select></label><p>No security deposit is required.</p><label>Conditions<textarea id="building-auth-conditions-${escape(request.id)}" maxlength="2000"></textarea></label></fieldset><p class="helper">Worshipful Master signature: approval applies your saved signature. The officer designated in this agreement must attest before the organization receives payment access.</p>`:'<p class="helper">The portal sends the decision notification to the requester and officers.</p>'}<div class="row-buttons"><button class="primary" data-building="approved" data-id="${escape(request.id)}">Approve</button><button class="secondary" data-building="denied" data-id="${escape(request.id)}">Decline</button></div></div>`:''}</article>`).join(''):'<p>No building requests.</p>';
      [...this.buildingRoot.querySelectorAll('.building-request')].forEach((card,index)=>{
        const request=this.requests[index];card.dataset.requestId=request.id;card.tabIndex=-1;
        if(request.statusOnly){
          card.innerHTML=`<div class="content-head"><div><h2>${escape(request.organization)}</h2><p>${escape(request.date)}</p></div><span class="status">Awaiting Secretary attestation</span></div><p>This signed version names Secretary McDuffie as the attesting officer. You can follow its status here. The organization would need to accept a revised agreement before the Assistant Secretary could sign.</p><p>Reference: ${escape(request.id)}</p>`;
        }else if(request.filedCompletedAt){
          card.querySelector('.status').textContent='Filed as completed';
          const filed=document.createElement('p');filed.textContent=`Filed by ${request.filedCompletedBy||'the Worshipful Master'} on ${formatEasternDate(request.filedCompletedAt)}.`;card.append(filed);
        }else if(this.user()?.role==='owner'&&request.status==='approved'&&request.agreementStatus==='fully_executed'&&request.attestedBy?.at){
          const action=document.createElement('div');action.className='row-buttons';action.innerHTML=`<button class="primary" data-building="file-completed" data-id="${escape(request.id)}">File as completed</button>`;card.append(action);
        }
        if(!request.statusOnly){
          const status=document.createElement('p');status.className='building-decision-message';status.dataset.buildingDecisionMessage='';status.setAttribute('role','status');card.append(status);
        }
        attachBuildingAgreement(card,request,{api:this.api,isCurrent:()=>sequence===this.buildingSequence&&this.user()?.id===userId});
      });
    }catch(error){this.message(this.buildingRoot,error.message||'Building requests could not load.');}
  }
  newRequest(){
    if(!this.can('building.request')||this.requestBusy)return;
    if(this.requestFormOpen)return;
    this.requestFormOpen=true;this.pendingRequestPayload=null;this.requestSubmissionId=crypto.randomUUID();this.availabilityKey=null;
    const account=this.user();
    this.buildingRoot.querySelector('#buildingRequestComposer').innerHTML=`<form id="buildingRequestForm" class="panel building-request-form"><h2>New Building Request</h2><p>This request is for Stone Square Lodge No. 22 use, submitted under ${escape(account.name)}${account.email?' ('+escape(account.email)+')':''}. Private-party rentals use the public building request process.</p><fieldset><legend>Property requested</legend>${BUILDING_SPACES.map((space,index)=>`<label class="calendar-checkbox"><input type="checkbox" name="space" value="${space}" ${index===0?'checked':''}> ${space}</label>`).join('')}</fieldset><fieldset id="buildingBathroomAccess" hidden><legend>Front yard access</legend><p>Will you need access to the restroom?</p><label class="calendar-checkbox"><input type="radio" name="bathroomAccess" value="yes"> Yes</label><label class="calendar-checkbox"><input type="radio" name="bathroomAccess" value="no"> No</label></fieldset><h3>Dates and times</h3><p class="helper">Times are Eastern. Add one row per date, up to twelve dates.</p><div id="buildingBookingRows"></div><button class="secondary" type="button" data-building="request-add">Add another date</button><label>Event details<textarea name="purpose" required maxlength="1000"></textarea></label><label>Phone (optional)<input name="phone" type="tel" maxlength="40" autocomplete="tel"></label><button class="secondary" type="button" data-building="request-check">Review availability</button><div id="buildingRequestAvailability" role="status"></div><p class="helper">Submitting sends the request through the existing building portal and its notifications. It does not reserve the property. Wait for written Lodge approval before making arrangements that depend on the space.</p><div class="row-buttons"><button class="primary" type="submit">Submit building request</button><button class="secondary" type="button" data-building="request-cancel">Cancel</button></div><p id="buildingRequestMessage" role="status"></p></form>`;
    this.addBookingRow();
    this.restoreRequestDraft(this.buildingRoot.querySelector('#buildingRequestForm'));
    this.syncBathroomQuestion(this.buildingRoot.querySelector('#buildingRequestForm'));
  }
  syncBathroomQuestion(form){const spaces=[...form.querySelectorAll('[name="space"]:checked')].map(input=>input.value),onlyFront=frontYardOnly(spaces),section=form.querySelector('#buildingBathroomAccess');if(!section)return;section.hidden=!onlyFront;const choices=[...section.querySelectorAll('[name="bathroomAccess"]')];choices.forEach(choice=>{choice.required=onlyFront;if(!onlyFront)choice.checked=false;});}
  addBookingRow(){
    const rows=this.buildingRoot.querySelector('#buildingBookingRows');if(rows.children.length>=12)return;
    const row=document.createElement('div');row.className='building-booking-row';row.innerHTML='<label>Date<input type="date" data-booking="date" required></label><label>Start (Eastern)<input type="text" data-booking="start" placeholder="7:30 PM" required></label><label>End (Eastern)<input type="text" data-booking="end" placeholder="9:00 PM" required></label><button type="button" class="secondary" data-building="request-remove" aria-label="Remove this date">Remove</button>';rows.append(row);this.availabilityKey=null;
  }
  collectRequest(form,{rawTimes=false}={}){const spaces=[...form.querySelectorAll('[name="space"]:checked')].map(input=>input.value),bathroom=form.querySelector('[name="bathroomAccess"]:checked');return{bookings:[...form.querySelectorAll('.building-booking-row')].map(row=>Object.fromEntries([...row.querySelectorAll('[data-booking]')].map(input=>[input.dataset.booking,rawTimes||input.dataset.booking==='date'?input.value:easternClockForStorage(input.value)]))),spaces,bathroomAccess:frontYardOnly(spaces)?(bathroom?.value==='yes'?true:bathroom?.value==='no'?false:null):null,phone:form.querySelector('[name="phone"]').value.trim(),purpose:form.querySelector('[name="purpose"]').value.trim(),submissionId:this.requestSubmissionId};}
  async requestAction(button){
    if(this.requestBusy||!this.can('building.request'))return;
    if(this.pendingRequestPayload){this.buildingRoot.querySelector('#buildingRequestMessage').textContent='The previous submission has not been confirmed. Retry the original request before making changes.';return;}
    const action=button.dataset.building;
    if(action==='request-new')return this.newRequest();
    if(action==='request-add')return this.addBookingRow();
    if(action==='request-remove'){if(this.buildingRoot.querySelector('#buildingBookingRows').children.length>1){button.closest('.building-booking-row').remove();this.availabilityKey=null;}return;}
    if(action==='request-cancel'){if(this.hasUnsavedRequest()&&!window.confirm('Discard this unsent building request?'))return;this.clearRequestDraft();this.requestFormOpen=false;this.requestSubmissionId=null;return this.building();}
    if(action==='request-check')return this.checkRequestAvailability(this.buildingRoot.querySelector('#buildingRequestForm'));
  }
  async checkRequestAvailability(form){
    const sequence=this.requestAvailabilitySequence=(this.requestAvailabilitySequence||0)+1;
    const payload=this.collectRequest(form),message=form.querySelector('#buildingRequestMessage'),error=validateBuildingRequest(payload);if(error){message.textContent=error;return false;}
    const key=JSON.stringify(payload.bookings),dates=payload.bookings.map(booking=>booking.date).sort();
    const availability=form.querySelector('#buildingRequestAvailability');availability.textContent='Checking the existing building calendar…';
    let busy=[],warning='';
    try{const result=await this.api(`/api/building/availability?from=${dates[0]}&to=${dates.at(-1)}`);if(!Array.isArray(result.busy))throw Error();busy=result.busy;warning=result.warning||'';}
    catch{warning='Building availability could not be confirmed. This request still requires written Lodge approval.';}
    if(sequence!==this.requestAvailabilitySequence)return false;
    if(busy.some(block=>payload.bookings.some(booking=>booking.date===block.date)&&block.status!=='denied'&&!block.allDay&&(!block.start||!block.end)))warning=[warning,'Some building entries have unconfirmed times. Availability is not confirmed.'].filter(Boolean).join(' ');
    if(JSON.stringify(this.collectRequest(form).bookings)!==key){message.textContent='The requested dates changed. Review availability again.';return false;}
    this.availabilityKey=key;this.availabilityWarning=warning;this.requestConflicts=buildingOverlaps(payload.bookings,busy);
    availability.replaceChildren();
    for(const booking of payload.bookings){const blocks=busy.filter(block=>block.date===booking.date&&block.status!=='denied');const item=document.createElement('p');item.textContent=booking.date+': '+(blocks.length?blocks.map(block=>`${block.label||'Building use'} (${block.status==='pending'?'pending hold':'booked'}, ${block.allDay?'all day':bookingTime(block.start,block.end,'time not provided')})`).join('; '):'No entries returned for this date.');availability.append(item);}
    if(warning){const item=document.createElement('p');item.className='calendar-warnings';item.textContent=warning;availability.append(item);}
    message.textContent=this.requestConflicts.length?'A requested time overlaps a booking or pending hold. Choose another date or time and review availability again.':'Availability reviewed. Submission is a request, not approval.';
    return this.requestConflicts.length===0;
  }
  async submitRequest(form){
    if(this.requestBusy||!this.can('building.request'))return;
    const message=form.querySelector('#buildingRequestMessage');let payload=this.collectRequest(form);const error=validateBuildingRequest(payload);if(error){message.textContent=error;return;}
    const userId=this.user()?.id, submissionId=payload.submissionId;
    const currentRequest=()=>this.user()?.id===userId&&this.requestSubmissionId===submissionId;
    const retry=Boolean(this.pendingRequestPayload);
    if(retry){
      const previous={...this.pendingRequestPayload};delete previous.acknowledgeAvailabilityWarning;
      if(JSON.stringify(previous)!==JSON.stringify(payload)){message.textContent='The previous submission is unconfirmed. Restore its original entries before retrying; a changed request cannot reuse this identifier.';return;}
      payload={...this.pendingRequestPayload};
    }
    this.requestBusy=true;const controls=[...form.querySelectorAll('input,textarea,button')].map(element=>({element,disabled:element.disabled}));controls.forEach(({element})=>element.disabled=true);
    try{
      if(!retry&&!await this.checkRequestAvailability(form))return;
      if(!currentRequest())return;
      const warning=this.availabilityWarning?`\n\nAvailability warning: ${this.availabilityWarning} By continuing, you acknowledge that availability is unconfirmed.`:'';
      if(!window.confirm(retry?'Retry the original building request with the same identifier? This checks the earlier submission and does not approve or reserve the property.':`Submit this Lodge building request for ${payload.bookings.length} date${payload.bookings.length===1?'':'s'}? The portal will send request notifications. This is not approval or a confirmed reservation.${warning}`))return;
      if(!retry)payload.acknowledgeAvailabilityWarning=Boolean(this.availabilityWarning);
      this.pendingRequestPayload=structuredClone(payload);
      this.saveRequestDraft(form);
      const result=await this.api('/api/building/requests',{method:'POST',body:JSON.stringify(payload)});
      if(!currentRequest())return;
      if(!result.ok)throw Error('The request could not be confirmed. Your entries remain here for retry.');
      this.requestFormOpen=false;this.requestSubmissionId=null;this.pendingRequestPayload=null;
      this.clearRequestDraft();
      const refs=result.refs?.length?result.refs:[result.ref];
      form.innerHTML=`<h2>Request submitted for review</h2><p>Reference${refs.length===1?'':'s'}: <strong>${refs.map(escape).join(', ')}</strong></p><p>This is not approval. Wait for written Lodge confirmation.</p><p>${result.wmNotified?'Worshipful Master notification recorded.':'Worshipful Master notification has not been confirmed.'}</p><button type="button" class="secondary" data-building="request-new">New Building Request</button>`;
    }catch(error){
      if(!currentRequest())return;
      if(error.status>=400&&error.status<500&&![408,429].includes(error.status)){
        this.pendingRequestPayload=null;
        this.saveRequestDraft(form);
      }
      message.textContent=this.pendingRequestPayload?'The submission could not be confirmed. Your original entries and request identifier are preserved. Select Submit building request to retry the same request.':error.message||'Submission could not be completed. Your entries are preserved.';
    }
    finally{this.requestBusy=false;controls.forEach(({element,disabled})=>{if(element.isConnected)element.disabled=element.matches?.('input,textarea')?Boolean(this.pendingRequestPayload):disabled;});}
  }
  confirmDecision(button, request, decision) {
    const approved = decision === 'approved';
    const action = approved ? 'Approve' : 'Decline';
    const dialog = document.createElement('dialog');
    dialog.className = 'building-decision-dialog';
    dialog.setAttribute('aria-labelledby', 'buildingDecisionTitle');
    dialog.setAttribute('aria-describedby', 'buildingDecisionDetails buildingDecisionEffect');
    dialog.innerHTML = `<form method="dialog"><h2 id="buildingDecisionTitle">${action} building request?</h2><p id="buildingDecisionDetails"></p><p id="buildingDecisionEffect"></p><div class="row-buttons"><button type="submit" class="secondary" value="cancel" autofocus>Cancel</button><button type="submit" class="primary" value="confirm">${action} request</button></div></form>`;
    dialog.querySelector('#buildingDecisionDetails').textContent = `${request.organization} · ${request.date} · ${bookingTime(request.start, request.end)}`;
    dialog.querySelector('#buildingDecisionEffect').textContent = approved && request.ownerOnly
      ? 'Approval applies your saved Worshipful Master signature. The designated officer must attest before the requester is notified.'
      : 'The portal will attempt to notify the requester and officers when the decision is saved.';
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        const confirmed = dialog.returnValue === 'confirm';
        dialog.remove();
        if (button.isConnected) button.focus();
        resolve(confirmed);
      }, { once: true });
      this.buildingRoot.append(dialog);
      try { dialog.showModal(); } catch (error) { dialog.remove(); throw error; }
    });
  }
  decisionMessage(id, text) {
    const card = [...this.buildingRoot.querySelectorAll('.building-request')].find(element => element.dataset.requestId === id);
    const inline = card?.querySelector('[data-building-decision-message]');
    if (inline) inline.textContent = text;
    else this.message(this.buildingRoot, text);
  }
  async decision(button){
    if(button.dataset.building==='refresh')return this.building();
    const request=this.requests?.find(item=>item.id===button.dataset.id);
    if(!request){this.message(this.buildingRoot,'This request is no longer in the queue. Refresh Building Requests to see its current status.');return;}
    const decision=button.dataset.building;
    if(decision==='file-completed'){
      if(this.buildingBusy||this.user()?.role!=='owner'||request.status!=='approved'||request.agreementStatus!=='fully_executed'||!request.attestedBy?.at||request.filedCompletedAt)return;
      if(!window.confirm(`File the completed Building Use Agreement for ${request.organization} on ${request.date}? This records the Lodge's administrative filing after both signatures.`))return;
      this.buildingBusy=true;button.disabled=true;
      try{await this.api(`/api/building/requests/${encodeURIComponent(request.id)}/file-completed`,{method:'POST',body:JSON.stringify({revision:request.revision})});await this.building();this.message(this.buildingRoot,'The signed agreement is filed as completed.');window.dispatchEvent(new Event('buildingWorkflowChanged'));}
      catch(error){if(error.status===409)await this.building();this.message(this.buildingRoot,error.message||'The completed agreement could not be filed.');}
      finally{this.buildingBusy=false;if(button.isConnected)button.disabled=false;}return;
    }
    if(decision==='attest'){
      if(this.buildingBusy||!canAttestBuildingAgreement(request,this.user())||request.status!=='approved'||request.agreementStatus!=='awaiting_secretary_attestation')return;
      if(!window.confirm(`Attest the approved Building Use Agreement for ${request.organization} with your own saved ${buildingSignerTitle(this.user())} signature?`))return;
      this.buildingBusy=true;button.disabled=true;try{const result=await this.api(`/api/building/requests/${encodeURIComponent(request.id)}/attest`,{method:'POST',body:JSON.stringify({revision:request.revision})});await this.building();this.message(this.buildingRoot,[result.request?.requesterNotified?'Attestation recorded. The organization was notified and payment access is available.':"Attestation recorded. The organization's notification has not been confirmed.",...(result.notificationWarnings||[])].join(' '));window.dispatchEvent(new Event('buildingWorkflowChanged'));}catch(error){this.message(this.buildingRoot,error.message||'The attestation could not be recorded.');}finally{this.buildingBusy=false;if(button.isConnected)button.disabled=false;}return;
    }
    if(this.buildingBusy||this.confirmingDecision||!['approved','denied'].includes(decision))return;
    const message = text => this.decisionMessage(request.id, text);
    if(!this.can('building.decide')||!this.mayDecide){
      message('Your account cannot decide this building request.');return;
    }
    if(request.status!=='pending'||(request.ownerOnly&&this.user()?.role!=='owner')){
      message('This request is unavailable for decision. Refresh the queue to review its current status.');return;
    }
    const noteField = document.getElementById('building-note-'+request.id);
    const note = noteField?.value || '';
    if(decision==='denied'&&!note.trim()){
      message('Enter the explanation the organization will receive before declining.');
      noteField?.focus();return;
    }
    let authorization;
    if(decision==='approved'&&request.ownerOnly){
      const fields = Object.fromEntries(['date','record','fee','insurance','conditions'].map(field =>
        [field,document.getElementById(`building-auth-${field}-${request.id}`)]));
      authorization = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key,field?.value.trim() || '']));
      const missing = ['date','record','fee','insurance'].find(field => !authorization[field]);
      if(missing){
        message('Complete the Lodge authorization, final fee, and insurance decision before approval.');
        fields[missing]?.focus();return;
      }
    }
    message('');
    this.confirmingDecision = true;
    const userId = this.user()?.id;
    try {
      if(!await this.confirmDecision(button,request,decision))return;
    } catch {
      message('The decision confirmation could not open. Refresh Building Requests and try again.');return;
    } finally { this.confirmingDecision = false; }
    const current = this.requests?.find(item => item.id === request.id);
    if(this.user()?.id!==userId||!this.can('building.decide')||!this.mayDecide||
      current?.revision!==request.revision||current?.status!=='pending'){
      message('The account or request changed. Review its current status before deciding.');return;
    }
    this.buildingBusy=true;button.disabled=true;message('Recording your decision…');
    try {
      const result = await this.api(`/api/building/requests/${encodeURIComponent(request.id)}/decision`, {
        method:'POST', body:JSON.stringify({decision,note,revision:request.revision,authorization}),
      });
      await this.building();
      if(result.request?.id!==request.id||result.request.status!==decision){
        message('The saved decision could not be confirmed. Review the updated request before trying again.');return;
      }
      const outcome = decision==='approved'&&request.ownerOnly
        ? 'Approval and Worshipful Master signature recorded. The designated officer must still attest.'
        : result.request.requesterNotified ? 'Decision recorded. Requester notification is recorded.'
        : 'Decision recorded. Requester notification has not been confirmed.';
      message([outcome,...(result.notificationWarnings||[])].join(' '));
      window.dispatchEvent(new Event('buildingWorkflowChanged'));
    } catch(error) {
      if(error.status===409)await this.building();
      message(error.message||'The decision could not be confirmed. Refresh the queue before trying again.');
    } finally {this.buildingBusy=false;if(button.isConnected)button.disabled=false;}
  }
  async calendar(){
    if(!this.can('calendar.view')||this.calendarDirty)return;
    this.calendarDirty=false;const sequence=++this.calendarSequence;
    const range=monthBounds(this.month),label=this.month.toLocaleDateString('en-US',{month:'long',year:'numeric'});
    this.calendarRoot.innerHTML=`<div class="content-head"><div><h1>Lodge Calendar</h1><p>Building use and Lodge events. Times are Eastern.</p></div>${this.can('calendar.manage')?'<button class="primary" data-calendar="new" data-calendar-manage>Add event</button>':''}</div><div class="calendar-toolbar"><button class="secondary" data-calendar="previous" aria-label="Previous month">Previous</button><h2>${escape(label)}</h2><button class="secondary" data-calendar="next" aria-label="Next month">Next</button><button class="secondary" data-calendar="mode">${this.calendarMode==='month'?'Agenda view':'Month view'}</button></div><p data-message role="status"></p><div class="calendar-warnings" role="status"></div><div id="lodgeCalendarEvents"></div><div id="calendarEventDetails"></div>`;
    try{const result=await this.api(`/api/lodge-calendar?from=${range.from}&to=${range.to}`);if(sequence!==this.calendarSequence)return;this.events=result.events||[];this.calendarRoot.querySelector('.calendar-warnings').textContent=(result.warnings||[]).join(' ');this.renderEvents(range);}
    catch(error){this.message(this.calendarRoot,error.message||'The calendar could not load.');}
  }
  renderEvents(range){
    const root=this.calendarRoot.querySelector('#lodgeCalendarEvents');
    const card=event=>`<button class="calendar-event" data-calendar="detail" data-id="${escape(event.id)}"><strong>${escape(event.title)}</strong><span>${escape(eventTime(event))}</span><small>${escape(event.category)}${event.status?' · '+escape(event.status):''}</small></button>`;
    if(this.calendarMode==='agenda'){root.innerHTML=this.events.length?`<div class="calendar-agenda">${[...this.events].sort((a,b)=>(a.startDate+(a.startTime||'')).localeCompare(b.startDate+(b.startTime||''))).map(event=>`<article><p>${escape(event.startDate)}${event.endDate&&event.endDate!==event.startDate?' through '+escape(event.endDate):''}</p>${card(event)}</article>`).join('')}</div>`:'<p>No events in this month.</p>';return;}
    const start=new Date(range.from+'T12:00:00'),count=Number(range.to.slice(-2));let cells='';
    for(let empty=0;empty<start.getDay();empty++)cells+='<div class="calendar-empty" aria-hidden="true"></div>';
    for(let day=1;day<=count;day++){const date=range.from.slice(0,8)+String(day).padStart(2,'0');cells+=`<section class="calendar-day" aria-label="${date}"><h3>${day}</h3>${this.events.filter(event=>eventOccurs(event,date)).map(card).join('')}</section>`;}
    root.innerHTML=`<div class="calendar-weekdays" aria-hidden="true">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=>`<span>${day}</span>`).join('')}</div><div class="calendar-grid">${cells}</div>${this.events.length?'':'<p>No events in this month.</p>'}`;
  }
  async calendarAction(button){
    const action=button.dataset.calendar;
    if(this.calendarBusy)return;
    if(this.calendarDirty){if(!window.confirm('Leave your unsaved calendar changes?'))return;this.calendarDirty=false;}
    if(['previous','next','mode'].includes(action)){if(action==='mode')this.calendarMode=this.calendarMode==='month'?'agenda':'month';else this.month=new Date(this.month.getFullYear(),this.month.getMonth()+(action==='next'?1:-1),1);return this.calendar();}
    const event=this.events?.find(item=>item.id===button.dataset.id);
    if(action==='detail'&&event)return this.details(event);
    if(action==='new'&&this.can('calendar.manage'))return this.editEvent();
    if(action==='edit'&&event?.editable&&this.can('calendar.manage'))return this.editEvent(event);
    if(action==='cancel'){this.calendarRoot.querySelector('#calendarEventDetails').replaceChildren();return;}
    if(action==='delete'&&event?.editable&&this.can('calendar.manage')){
      if(!window.confirm(`Delete ${event.title} from the Lodge Calendar?`))return;
      try{await this.api(`/api/lodge-calendar/${encodeURIComponent(event.id)}`,{method:'DELETE',...(event.revision!==undefined?{body:JSON.stringify({revision:event.revision})}:{})});await this.calendar();this.message(this.calendarRoot,'Event deleted.');}catch(error){this.message(this.calendarRoot,error.message);}
    }
  }
  details(event){
    this.calendarRoot.querySelector('#calendarEventDetails').innerHTML=`<section class="panel calendar-details"><h2>${escape(event.title)}</h2><p>${escape(event.startDate)}${event.endDate&&event.endDate!==event.startDate?' through '+escape(event.endDate):''} · ${escape(eventTime(event))}</p><p>${escape(event.location)}</p><p>${escape(event.description)}</p><p>${escape(event.category)} · ${escape(event.status)} · ${escape(event.source)}</p>${this.can('calendar.manage')&&event.editable?`<div class="row-buttons" data-calendar-manage><button class="secondary" data-calendar="edit" data-id="${escape(event.id)}">Edit event</button><button class="secondary" data-calendar="delete" data-id="${escape(event.id)}">Delete event</button></div>`:'<p class="helper">This event is maintained by its source.</p>'}</section>`;
    this.calendarRoot.querySelector('#calendarEventDetails').scrollIntoView({block:'nearest'});
  }
  editEvent(event={}){
    this.calendarDirty=false;this.editingEvent=event;
    const clock=(key,label)=>`<label>${label}<input name="${key}" type="text" placeholder="7:30 PM" value="${escape(formatEasternClock(event[key]))}"></label>`;
    const field=(key,label,type='text',required=false)=>`<label>${label}<input name="${key}" type="${type}" value="${escape(event[key]||'')}" ${required?'required':''}></label>`;
    this.calendarRoot.querySelector('#calendarEventDetails').innerHTML=`<form id="calendarEventForm" class="panel calendar-details"><h2>${event.id?'Edit event':'Add event'}</h2>${field('title','Event title','text',true)}<div class="calendar-form-grid">${field('startDate','Start date','date',true)}${field('endDate','End date (inclusive)','date')}${clock('startTime','Start time (Eastern)')}${clock('endTime','End time (Eastern)')}</div><label class="calendar-checkbox"><input name="allDay" type="checkbox" ${event.allDay?'checked':''}> All day</label><p class="helper">Leave times blank when they are not known.</p>${field('location','Location')}<label>Category<select name="category">${['lodge','jurisdiction','community'].map(category=>`<option value="${category}" ${(event.category||'lodge')===category?'selected':''}>${category}</option>`).join('')}</select></label><label>Status<select name="status">${['scheduled','tentative','cancelled'].map(status=>`<option value="${status}" ${(event.status||'scheduled')===status?'selected':''}>${status}</option>`).join('')}</select></label><label>Description<textarea name="description" maxlength="6000">${escape(event.description)}</textarea></label><div class="row-buttons"><button class="primary" type="submit">Save event</button><button class="secondary" type="button" data-calendar="cancel">Cancel</button></div><p data-editor-message role="status"></p></form>`;
    this.calendarRoot.querySelector('#calendarEventForm')?.scrollIntoView?.({block:'start'});
  }
  async saveEvent(form){
    if(this.calendarBusy||!this.can('calendar.manage'))return;
    const data=new FormData(form),event={status:this.editingEvent?.status||'scheduled',source:this.editingEvent?.source||'Lodge calendar',sourceUrl:this.editingEvent?.sourceUrl||'',...Object.fromEntries(data)};event.allDay=data.has('allDay');if(!event.endDate)event.endDate=event.startDate;if(event.allDay){event.startTime='';event.endTime='';}
    const message=form.querySelector('[data-editor-message]');
    for(const field of ['startTime','endTime']){
      if(!event[field]?.trim()){event[field]='';continue;}
      const value=easternClockForStorage(event[field]);
      if(!value){message.textContent='Enter event times in Eastern Time with AM or PM.';return;}
      event[field]=value;
    }
    if(event.endDate<event.startDate){message.textContent='The end date cannot precede the start date.';return;}
    if(!window.confirm(`${this.editingEvent?.id?'Save changes to':'Add'} ${event.title} on the Lodge Calendar?`))return;
    if(this.editingEvent?.revision!==undefined)event.revision=this.editingEvent.revision;
    this.calendarBusy=true;const button=form.querySelector('[type="submit"]');const controls=[...form.querySelectorAll('input, textarea, select, button')].map(element=>({element,disabled:element.disabled}));controls.forEach(({element})=>element.disabled=true);button.disabled=true;
    try{const id=this.editingEvent?.id;await this.api('/api/lodge-calendar'+(id?'/'+encodeURIComponent(id):''),{method:id?'PUT':'POST',body:JSON.stringify(event)});this.calendarDirty=false;await this.calendar();this.message(this.calendarRoot,'Event saved.');}
    catch(error){message.textContent=error.status===409?'This event changed. Your edits remain here; reopen the calendar to review the latest record before saving again.':error.message;}
    finally{this.calendarBusy=false;controls.forEach(({element,disabled})=>{if(element.isConnected)element.disabled=disabled;});if(button.isConnected)button.disabled=false;}
  }
  refreshPermissions(){this.buildingRoot.querySelectorAll('#buildingRequestForm,[data-building="request-new"]').forEach(element=>element.hidden=!this.can('building.request'));const queue=this.buildingRoot.querySelector('.building-requests');if(queue)queue.hidden=!this.can('building.view');this.buildingRoot.querySelectorAll('[data-building-controls]').forEach(element=>element.hidden=!this.can('building.decide'));this.buildingRoot.querySelectorAll('[data-building-attestation]').forEach(element=>{const request=this.requests?.find(item=>item.id===element.querySelector('[data-id]')?.dataset.id);element.hidden=!canAttestBuildingAgreement(request,this.user());});this.calendarRoot.querySelectorAll('[data-calendar-manage],#calendarEventForm').forEach(element=>element.hidden=!this.can('calendar.manage'));}
}
