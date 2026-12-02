import assert from 'node:assert/strict';
import { BuildingCalendarWorkspace, BUILDING_SPACES, validateBuildingRequest, buildingOverlaps } from '../public/building-calendar.js';
const draft={bookings:[{date:'2026-10-20',start:'18:00',end:'20:00'}],spaces:['Lodge building'],phone:'',purpose:'Synthetic Lodge meeting',submissionId:'4ac9eeb4-7aa4-4f88-b6aa-ce1db6742ab9'};
assert.deepEqual(BUILDING_SPACES,['Lodge building','Back yard','Front yard']);assert.equal(validateBuildingRequest(draft),'');
for(const changed of [{bookings:[]},{bookings:Array(13).fill(draft.bookings[0])},{bookings:[{date:'2026-02-30',start:'18:00',end:'20:00'}]},{bookings:[...draft.bookings,...draft.bookings]},{bookings:[{date:'2026-10-20',start:'20:00',end:'18:00'}]},{spaces:[]},{spaces:['Private room']},{purpose:''}])assert.notEqual(validateBuildingRequest({...draft,...changed}),'');
assert.equal(buildingOverlaps(draft.bookings,[{date:'2026-10-20',start:'19:00',end:'21:00',status:'pending'}]).length,1);
assert.equal(buildingOverlaps(draft.bookings,[{date:'2026-10-20',start:'20:00',end:'21:00',status:'approved'}]).length,0);
assert.equal(buildingOverlaps(draft.bookings,[{date:'2026-10-20',allDay:true,status:'approved'}]).length,1);
assert.equal(buildingOverlaps(draft.bookings,[{date:'2026-10-20',allDay:true,status:'denied'}]).length,0);
class Element{constructor(){this.children=[];this.textContent='';this.innerHTML='';this.disabled=false;this.isConnected=true;this.dataset={};}append(...elements){this.children.push(...elements)}replaceChildren(...elements){this.children=elements}addEventListener(){}querySelector(){return new Element()}querySelectorAll(){return []}}
const roots={buildingSection:new Element(),calendarSection:new Element()};global.document={getElementById:id=>roots[id]||new Element(),createElement:()=>new Element()};
let confirmed=true,confirmation='';global.window={confirm:text=>{confirmation=text;return confirmed}};
function setup(){const calls=[],message=new Element(),availability=new Element(),control=new Element();const form={innerHTML:'unsaved form',querySelector:selector=>selector==='#buildingRequestMessage'?message:availability,querySelectorAll:()=>[control]};let permissions=['building.request'],mode='ok',posts=0;
 const workspace=new BuildingCalendarWorkspace({user:()=>({id:2,role:'officer',permissions}),api:async(path,init)=>{calls.push({path,init});if(!init){if(mode==='unavailable')throw Error('offline');return{busy:mode==='pending'?[{date:'2026-10-20',start:'19:00',end:'21:00',label:'Pending meeting',status:'pending'}]:[]};}posts++;if(mode==='retry'&&posts===1)throw Error('Synthetic timeout');return{ok:true,refs:['SSL-TEST'],wmNotified:false};}});workspace.requestFormOpen=true;workspace.requestSubmissionId=draft.submissionId;workspace.collectRequest=()=>structuredClone(draft);
 return{workspace,form,calls,message,control,mode:value=>mode=value,permissions:value=>permissions=value};}
let t=setup();confirmed=false;await t.workspace.submitRequest(t.form);assert.equal(t.calls.filter(call=>call.init).length,0);assert.equal(t.form.innerHTML,'unsaved form');
t=setup();confirmed=true;t.mode('pending');await t.workspace.submitRequest(t.form);assert.equal(t.calls.filter(call=>call.init).length,0);assert.match(t.message.textContent,/pending hold/);
t=setup();t.mode('unavailable');await t.workspace.submitRequest(t.form);assert.match(confirmation,/availability is unconfirmed/);assert.equal(t.calls.filter(call=>call.init).length,1);assert.equal(JSON.parse(t.calls.find(call=>call.init).init.body).acknowledgeAvailabilityWarning,true);assert.match(t.form.innerHTML,/SSL-TEST/);assert.match(t.form.innerHTML,/not approval/);
t=setup();t.mode('retry');await t.workspace.submitRequest(t.form);assert.equal(t.form.innerHTML,'unsaved form');assert.equal(t.workspace.requestSubmissionId,draft.submissionId);assert.equal(t.control.disabled,false);t.mode('pending');await t.workspace.submitRequest(t.form);assert.equal(t.calls.filter(call=>!call.init).length,1,'Uncertain retry bypasses availability that may contain its own hold');const bodies=t.calls.filter(call=>call.init).map(call=>JSON.parse(call.init.body));assert.equal(bodies.length,2);assert.deepEqual(bodies[0],bodies[1]);assert.equal(Object.hasOwn(bodies[0],'name'),false);assert.equal(Object.hasOwn(bodies[0],'email'),false);assert.equal(Object.hasOwn(bodies[0],'org'),false);assert.equal(t.workspace.requestSubmissionId,null);
t=setup();t.mode('retry');await t.workspace.submitRequest(t.form);t.workspace.collectRequest=()=>({...structuredClone(draft),purpose:'Changed event'});await t.workspace.submitRequest(t.form);assert.equal(t.calls.filter(call=>call.init).length,1);assert.match(t.message.textContent,/original entries/);
t=setup();t.permissions([]);await t.workspace.submitRequest(t.form);assert.equal(t.calls.length,0);
t=setup();let release;t.workspace.checkRequestAvailability=()=>new Promise(resolve=>release=resolve);const first=t.workspace.submitRequest(t.form);await t.workspace.submitRequest(t.form);assert.equal(t.calls.length,0);release(true);await first;assert.equal(t.calls.filter(call=>call.init).length,1);
t=setup();t.workspace.requestFormOpen=false;let opened=0;t.workspace.newRequest=()=>{opened++};await t.workspace.building();assert.equal(opened,1);assert.equal(t.calls.length,0,'Request-only account never fetches private queue');
const tabStorage=new Map();
global.sessionStorage={getItem:key=>tabStorage.get(key)||null,setItem:(key,value)=>tabStorage.set(key,value),removeItem:key=>tabStorage.delete(key)};
try{
  const started=setup();
  started.mode('retry');
  started.workspace.collectRequest=(_form,{rawTimes=false}={})=>({ ...structuredClone(draft), bathroomAccess:null,
    bookings:rawTimes?[{date:draft.bookings[0].date,start:'6:00 PM',end:'8:00 PM'}]:structuredClone(draft.bookings),
  });
  await started.workspace.submitRequest(started.form);
  const firstBody=started.calls.find(call=>call.init).init.body;
  const key=started.workspace.requestDraftKey();
  const saved=JSON.parse(tabStorage.get(key));
  assert.deepEqual(saved.pendingSubmission,{submissionId:draft.submissionId,acknowledgeAvailabilityWarning:false});
  assert.equal(saved.bookings[0].start,'6:00 PM');

  const resumed=setup();
  resumed.workspace.requestSubmissionId='new-identifier-that-must-not-replace-the-old-one';
  resumed.workspace.collectRequest=BuildingCalendarWorkspace.prototype.collectRequest.bind(resumed.workspace);
  const dateInputs=['date','start','end'].map(key=>Object.assign(new Element(),{dataset:{booking:key},value:''}));
  const row={querySelectorAll:()=>dateInputs};
  const rows={children:[row]};
  const purpose=Object.assign(new Element(),{value:''}), phone=Object.assign(new Element(),{value:''});
  const space=Object.assign(new Element(),{value:'Lodge building',checked:false});
  const editable=[...dateInputs,purpose,phone,space];
  editable.forEach(control=>{control.matches=()=>true;});
  const elements={'#buildingBookingRows':rows,'[name="phone"]':phone,'[name="purpose"]':purpose,'#buildingRequestMessage':resumed.message};
  const form={innerHTML:'Restored unfinished form',querySelector:selector=>elements[selector]||null,
    querySelectorAll:selector=>selector==='.building-booking-row'?[row]:selector.startsWith('[name="space"]')?[space]:editable};
  resumed.workspace.restoreRequestDraft(form);
  assert.equal(resumed.calls.length,0,'Restoration never automatically transmits a request');
  assert.equal(resumed.workspace.requestSubmissionId,draft.submissionId);
  assert.equal(dateInputs[1].value,'6:00 PM');
  assert.match(resumed.message.textContent,/previous submission has not been confirmed/);
  assert.ok(editable.every(control=>control.disabled),'Pending fields stay locked through reload');

  const another=setup();
  another.workspace.user=()=>({id:3,role:'officer',permissions:['building.request']});
  another.workspace.restoreRequestDraft(form);
  assert.equal(another.workspace.pendingRequestPayload,undefined,'An unrelated account does not inherit the pending request');

  resumed.mode('pending');
  confirmed=false;
  await resumed.workspace.submitRequest(form);
  assert.equal(resumed.calls.length,0,'A deliberate retry confirmation remains required');
  confirmed=true;
  await resumed.workspace.submitRequest(form);
  assert.equal(resumed.calls.length,1,'Retry skips availability checks that could find its own hold');
  assert.deepEqual(JSON.parse(resumed.calls[0].init.body),JSON.parse(firstBody),'Reloaded request keeps the exact original id and content');
  assert.match(form.innerHTML,/SSL-TEST/);
  assert.equal(tabStorage.has(key),false,'A confirmed receipt clears the pending marker');
  console.log('PASS: Building Request retry survives tab reload with the original identifier, requires confirmation, and stays scoped to the preparer account.');
}finally{delete global.sessionStorage;}
console.log('PASS: building form field parity, date limits, known/pending conflicts, availability acknowledgment, retry UUID, no identity payload, double-submit guard, request-only privacy.');
