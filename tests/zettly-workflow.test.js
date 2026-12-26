import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncZettlyTask,closeZettlyTask,flushZettlyOutbox,assignWorkflowIdentity,jakartaDate} from '../zettly-workflow.js';

const env={DEVWF_ZETTLY_SYNC:'1',DEVWF_MACHINE:'test-device'};
function workflow() {
 return {state:{taskDescription:'Implement English coding guidance',taskType:'bugfix',projectDir:'/repo/workflow',taskStartedAt:'2026-11-04T10:00:00Z',currentPhase:'coding',definitionOfDone:[{id:'dod-1',text:'Policy delivered',status:'open'}],plan:[{id:'plan-1',text:'Verify policy',status:'open'}],zettlyOutbox:[]},saves:[],async save(){this.saves.push(structuredClone(this.state));}};
}
function api() {
 const tasks=new Map();const journals=[];const calls=[];
 return {tasks,journals,calls,async request(method,route,body){
  calls.push({method,route,body});
  if(route==='/todos'&&method==='GET')return {data:[...tasks.values()]};
  if(method==='GET'&&route.startsWith('/todos?filter=')){
   const filter=route.split('filter=')[1].split('&')[0];
   const rows=[...tasks.values()].filter(task=>filter==='completed'?task.is_completed===true:task.is_completed!==true);
   return {data:structuredClone(rows)};
  }
  if(route==='/todos'&&method==='POST'){const task={...body,id:tasks.size+1,is_completed:false};tasks.set(task.id,task);return {data:structuredClone(task)};}
  if(route.startsWith('/todos/')){const id=Number(route.split('/').pop());const task=tasks.get(id);if(!task)throw Object.assign(new Error('Zettly HTTP 404'),{status:404});if(method==='PATCH')Object.assign(task,body);return {data:structuredClone(task)};}
  if(route.startsWith('/journal/entries')&&method==='GET')return {data:journals};
  if(route==='/journal/entries'&&method==='POST'){const entry={...body,id:journals.length+1};journals.push(entry);return {data:entry};}
  throw new Error('Unexpected mock route');
 }};
}

test('start creates one linked Todo and repeated progress reuses it',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 let result=await syncZettlyTask(state,{env,client});
 assert.equal(result.ok,true);assert.equal(state.state.zettly.todoId,1);assert.equal(client.tasks.size,1);
 const identity=state.state.workflowTaskId;
 state.state.plan[0].status='done';await syncZettlyTask(state,{env,client});
 assert.equal(state.state.workflowTaskId,identity);assert.equal(client.tasks.size,1);
 assert.match(client.tasks.get(1).description,/\[x\] Verify policy/);
 assert.equal(client.tasks.get(1).is_completed,false);
 const snapshot=structuredClone(state.state);
 assignWorkflowIdentity(state.state,snapshot,{description:snapshot.taskDescription});
 assert.equal(state.state.workflowTaskId,identity);
});

test('new dev-workflow Todos are placed on today Jakarta calendar date',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 const result=await syncZettlyTask(state,{env,client});
 assert.equal(result.ok,true);
 const post=client.calls.find(call=>call.method==='POST'&&call.route==='/todos');
 assert.equal(post.body.due_date,jakartaDate());
 assert.equal(client.tasks.get(1).due_date,jakartaDate());
});

test('active sync fills a missing due_date while preserving an explicit deadline',async()=>{
 const state=workflow(),client=api();
 client.tasks.set(42,{id:42,title:'Missing due date',description:'Owner context',is_completed:false,due_date:null});
 client.tasks.set(43,{id:43,title:'Explicit deadline',description:'Owner context',is_completed:false,due_date:'2030-01-15'});
 assignWorkflowIdentity(state.state,null,{zettlyTodoId:42});
 await syncZettlyTask(state,{env,client});
 assert.equal(client.tasks.get(42).due_date,jakartaDate());
 for(const call of client.calls)if(call.method==='PATCH'&&call.route==='/todos/42')assert.equal(call.body.due_date,jakartaDate());
 const explicitState=workflow();
 assignWorkflowIdentity(explicitState.state,null,{zettlyTodoId:43});
 await syncZettlyTask(explicitState,{env,client});
 assert.equal(client.tasks.get(43).due_date,'2030-01-15');
 assert.equal(client.calls.some(call=>call.method==='PATCH'&&call.route==='/todos/43'&&Object.hasOwn(call.body,'due_date')),false);
});

test('terminal completion preserves an explicit due_date deadline',async()=>{
 const state=workflow(),client=api();
 client.tasks.set(43,{id:43,title:'Explicit deadline',description:'Owner context',is_completed:false,due_date:'2030-01-15'});
 assignWorkflowIdentity(state.state,null,{zettlyTodoId:43});
 await syncZettlyTask(state,{env,client});
 state.state.definitionOfDone[0].status='done';state.state.definitionOfDone[0].evidence='Verified';
 await closeZettlyTask(state,'completed',{commitMessage:'feat: calendar placement'},{env,client});
 assert.equal(client.tasks.get(43).is_completed,true);
 assert.equal(client.tasks.get(43).due_date,'2030-01-15');
});

test('an older synced Todo without due_date is filled even when the description hash is unchanged',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 client.tasks.get(1).due_date=null;
 delete state.state.zettly.dueDateChecked;
 await syncZettlyTask(state,{env,client});
 assert.equal(client.tasks.get(1).due_date,jakartaDate());
});

test('sync finds an existing workflow Todo through filtered queries instead of the whole Todo list',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 // Simulate a local state that lost its Todo link: only the marker in Zettly remains.
 state.state.zettly={taskId:state.state.workflowTaskId,todoId:null};
 client.calls.length=0;
 const result=await syncZettlyTask(state,{env,client,force:true});
 assert.equal(result.ok,true);
 assert.equal(client.tasks.size,1,'must reuse the existing Todo instead of creating a duplicate');
 assert.equal(state.state.zettly.todoId,1);
 assert.equal(client.calls.some(call=>call.method==='GET'&&call.route==='/todos'),false,'must not download the entire Todo collection when the marker is found in pending');
 assert.ok(client.calls.some(call=>call.method==='GET'&&call.route==='/todos?filter=pending&type=todo'));
});

test('sync finds a workflow Todo that was already completed and avoids a duplicate',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 const todo=client.tasks.get(1);todo.is_completed=true;todo.description=todo.description.replace('Status: coding','Status: completed');
 state.state.zettly={taskId:state.state.workflowTaskId,todoId:null};
 client.calls.length=0;
 const result=await syncZettlyTask(state,{env,client,force:true});
 assert.equal(result.ok,true);assert.equal(client.tasks.size,1);
 assert.ok(client.calls.some(call=>call.method==='GET'&&call.route==='/todos?filter=completed&type=todo'));
});

test('sync falls back to the whole Todo list only when filtered queries are unsupported',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 state.state.zettly={taskId:state.state.workflowTaskId,todoId:null};
 const original=client.request.bind(client);client.calls.length=0;
 client.request=async(method,route,body)=>{
  if(route.startsWith('/todos?filter='))throw Object.assign(new Error('Zettly HTTP 400'),{status:400});
  return original(method,route,body);
 };
 const result=await syncZettlyTask(state,{env,client,force:true});
 assert.equal(result.ok,true);assert.equal(client.tasks.size,1);
 assert.ok(client.calls.some(call=>call.method==='GET'&&call.route==='/todos'));
});

test('a response-size failure is surfaced in lastError instead of a generic unavailable message',async()=>{
 const state=workflow();assignWorkflowIdentity(state.state,null,{});
 const client={async request(){throw Object.assign(new Error('Zettly response too large: 8.4 MB exceeds the 8 MB limit for GET /todos'),{code:'ZETTLY_RESPONSE_TOO_LARGE'});}};
 const result=await syncZettlyTask(state,{env,client});
 assert.equal(result.ok,false);assert.match(state.state.zettly.lastError,/too large/i);assert.match(result.note,/too large/i);
});

test('jakartaDate resolves the owner work date at the UTC day boundary',()=>{
 assert.equal(jakartaDate('2026-12-18T16:59:59Z'),'2026-12-18');
 assert.equal(jakartaDate('2026-12-18T17:00:00Z'),'2026-12-19');
 assert.equal(jakartaDate('2026-12-18T23:59:59Z'),'2026-12-19');
});

test('refined context updates the existing Todo block without creating another Todo',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 state.state.taskDescription='Fix checkout with expired coupons';
 state.state.refinement={context:'Previous checkout behavior and expired coupon failure.',revision:1,bugContext:{symptom:'Guest checkout failure',reproduction:['Apply expired coupon'],observed:'Generic error',expected:'Coupon-specific error',evidence:'Checkout trace',constraints:'Preserve cart'}};
 await syncZettlyTask(state,{env,client});
 assert.equal(client.tasks.size,1);
 assert.match(client.tasks.get(1).description,/Refined task context/);
 assert.match(client.tasks.get(1).description,/expired coupon failure/);
 assert.match(client.tasks.get(1).description,/Bug investigation/);
 assert.match(client.tasks.get(1).description,/Apply expired coupon/);
 assert.equal(state.state.zettly.todoId,1);
});

test('explicit Todo links preserve user text and checklist metadata',async()=>{
 const state=workflow(),client=api();client.tasks.set(42,{id:42,title:'Existing work',description:'Owner context',is_completed:false,checklist_items:[{id:7,title:'Owner item'}]});
 assignWorkflowIdentity(state.state,null,{zettlyTodoId:42});
 await syncZettlyTask(state,{env,client});
 state.state.currentPhase='testing';await syncZettlyTask(state,{env,client});
 const task=client.tasks.get(42);assert.match(task.description,/Owner context/);assert.equal(task.title,'Existing work');assert.equal(task.checklist_items.length,1);assert.equal(client.tasks.size,1);
});

test('a create response lost after server commit is reconciled without a second POST',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 const original=client.request.bind(client);let lost=true;
 client.request=async(method,route,body)=>{const response=await original(method,route,body);if(method==='POST'&&route==='/todos'&&lost){lost=false;throw Object.assign(new Error('Zettly service unavailable'),{uncertain:true});}return response;};
 assert.equal((await syncZettlyTask(state,{env,client})).ok,false);
 assert.equal(client.tasks.size,1);
 assert.equal((await syncZettlyTask(state,{env,client,force:true})).ok,true);
 assert.equal(client.calls.filter(call=>call.route==='/todos'&&call.method==='POST').length,1);
 assert.ok(state.saves.some(value=>value.zettly?.createAttempted));
});

test('uncertain creation with no matching record remains pending rather than duplicating',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 state.state.zettly.createAttempted=true;
 const result=await syncZettlyTask(state,{env,client,force:true});
 assert.equal(result.ok,false);assert.match(result.note,/uncertain/i);assert.equal(client.tasks.size,0);
});

test('completion updates Todo and writes one linked outcome across retries',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 state.state.definitionOfDone[0].status='done';state.state.definitionOfDone[0].evidence='Regression test passed';
 await closeZettlyTask(state,'completed',{commitMessage:'fix: enforce English guidance'},{env,client});
 assert.equal(client.tasks.get(1).is_completed,true);assert.equal(client.journals.length,1);assert.equal(client.journals[0].todo_id,1);
 await closeZettlyTask(state,'completed',{commitMessage:'fix: enforce English guidance'},{env,client});
 assert.equal(client.journals.length,1);
});

test('terminal failures survive reset through a durable retry outbox',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 const request=client.request.bind(client);client.request=async()=>{throw new Error('Zettly service unavailable');};
 const result=await closeZettlyTask(state,'completed',{}, {env,client});
 assert.equal(result.ok,false);assert.equal(state.state.zettlyOutbox.length,1);
 state.state={currentPhase:'idle',taskDescription:'',zettlyOutbox:structuredClone(state.state.zettlyOutbox)};
 client.request=request;await flushZettlyOutbox(state,{env,client});
 assert.equal(state.state.zettlyOutbox.length,0);assert.equal(client.tasks.get(1).is_completed,true);assert.equal(client.journals.length,1);
});

test('cancelled tasks archive without completing; forced closures complete their Todo (owner 2026-12-26)',async()=>{
 for(const status of ['cancelled','closed_with_exceptions']){
  const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
  await syncZettlyTask(state,{env,client});await closeZettlyTask(state,status,{reason:'Stopped before verification'},{env,client});
  if(status==='cancelled'){
   assert.equal(client.tasks.get(1).is_completed,false);assert.match(client.tasks.get(1).description,new RegExp(status));
  }else{
   // Force-complete is a deliberate human close with a recorded reason. Its
   // Todo must settle as completed — leaving is_completed=false strands it
   // in the Priority Queue as overdue forever (DEVWF-TODO-STUCK-OPEN-001).
   assert.equal(client.tasks.get(1).is_completed,true);assert.match(client.tasks.get(1).description,/closed_with_exceptions/);
  }
 }
});

test('failed or replaced state persistence stops remote creation',async()=>{
 for(const mode of ['rejected','replaced']){
  const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
  state.save=async()=>{
   state.state={currentPhase:'coding',taskDescription:'A different owner task',workflowTaskId:'winner',zettlyOutbox:[]};
   return mode==='rejected'?{verified:false,conflict:{diskTask:'A different owner task'}}:{verified:true};
  };
  await assert.rejects(syncZettlyTask(state,{env,client}),error=>error.code==='STATE_CONFLICT');
  assert.equal(client.tasks.size,0);assert.equal(client.calls.filter(call=>call.method==='POST').length,0);
 }
});

test('explicitly changing the canonical task ID does not inherit a different Todo link',()=>{
 const state=workflow();assignWorkflowIdentity(state.state,null,{taskId:'original-task',zettlyTodoId:42});
 const previous=structuredClone(state.state);
 assignWorkflowIdentity(state.state,previous,{taskId:'distinct-task'});
 assert.equal(state.state.workflowTaskId,'distinct-task');assert.equal(state.state.zettly.todoId,null);
});

test('outcome reconciliation matches the full canonical marker and linked Todo',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{taskId:'task-1'});
 await syncZettlyTask(state,{env,client});
 client.journals.push({id:8,todo_id:1,content:'[Dev Workflow outcome ID: task-10]'});
 client.journals.push({id:9,todo_id:99,content:'[Dev Workflow outcome ID: task-1]'});
 await closeZettlyTask(state,'completed',{}, {env,client});
 assert.equal(client.journals.length,3);
 assert.equal(client.journals[2].todo_id,1);
});

test('a later verified completion supersedes a pending forced closure of the same task',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{taskId:'continued-task'});
 await syncZettlyTask(state,{env,client});
 const request=client.request.bind(client);client.request=async()=>{throw new Error('Offline fixture');};
 await closeZettlyTask(state,'closed_with_exceptions',{reason:'Interrupted'}, {env,client});
 client.request=request;
 state.state.definitionOfDone[0]={...state.state.definitionOfDone[0],status:'done',evidence:'Verified continuation'};
 await closeZettlyTask(state,'completed',{commitMessage:'fix: complete resumed task'}, {env,client});
 assert.equal(client.tasks.get(1).is_completed,true);assert.equal(client.journals.length,1);
 assert.match(client.journals[0].content,/Status: completed/);assert.match(client.journals[0].content,/Verified continuation/);
});

test('a malformed journal success response remains pending rather than claiming an outcome was recorded',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});await syncZettlyTask(state,{env,client});
 const request=client.request.bind(client);
 client.request=async(method,route,body)=>method==='POST'&&route==='/journal/entries'?{data:{}}:request(method,route,body);
 const result=await closeZettlyTask(state,'completed',{}, {env,client});
 assert.equal(result.ok,false);assert.equal(state.state.zettlyOutbox.length,1);assert.equal(state.state.zettlyOutbox[0].journalAttempted,true);
});

test('refreshing a terminal queue preserves remote identity and uncertain journal creation',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 const request=client.request.bind(client);let journalPosts=0;
 client.request=async(method,route,body)=>{
  if(method==='POST'&&route==='/journal/entries'){journalPosts++;throw Object.assign(new Error('Delayed journal acknowledgement'),{uncertain:true});}
  return request(method,route,body);
 };
 await closeZettlyTask(state,'completed',{}, {env,client});
 assert.equal(state.state.zettlyOutbox[0].snapshot.zettly.todoId,1);
 assert.equal(state.state.zettlyOutbox[0].journalAttempted,true);
 await closeZettlyTask(state,'completed',{}, {env,client});
 assert.equal(client.tasks.size,1);assert.equal(journalPosts,1);assert.equal(state.state.zettlyOutbox[0].journalAttempted,true);
});

test('cancelling an open Todo archives it with a reason without marking it completed',async()=>{
 const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
 await syncZettlyTask(state,{env,client});
 const original=client.request.bind(client);
 client.request=async(method,route,body)=>{
  if(method==='POST'&&route==='/todos/1/archive'){
   client.calls.push({method,route,body});
   const task=client.tasks.get(1);task.archived=true;task.archived_reason=body?.reason||'';
   return {message:'Todo archived',todo:structuredClone(task)};
  }
  return original(method,route,body);
 };
 const result=await closeZettlyTask(state,'cancelled',{reason:'Replaced by a newer task'},{env,client});
 assert.equal(result.ok,true);
 const task=client.tasks.get(1);
 assert.equal(task.is_completed,false,'cancelled Todos must not be marked completed');
 assert.equal(task.archived,true,'cancelled Todos must be archived so they leave open queues');
 const archiveCall=client.calls.find(call=>call.method==='POST'&&call.route==='/todos/1/archive');
 assert.ok(archiveCall,'expected POST /todos/1/archive call');
 assert.equal(archiveCall.body.reason,'Replaced by a newer task');
});

test('cancelling an already archived or completed Todo skips the archive call',async()=>{
 for(const preset of [{archived:true,is_completed:false},{archived:false,is_completed:true}]){
  const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
  await syncZettlyTask(state,{env,client});
  Object.assign(client.tasks.get(1),preset);
  client.calls.length=0;
  const result=await closeZettlyTask(state,'cancelled',{reason:'Already closed'},{env,client});
  assert.equal(result.ok,true);
  assert.equal(client.calls.some(call=>call.route==='/todos/1/archive'),false);
 }
});

test('cancelling gracefully tolerates legacy servers that return 404 or 405 for archive',async()=>{
 for(const status of [404,405]){
  const state=workflow(),client=api();assignWorkflowIdentity(state.state,null,{});
  await syncZettlyTask(state,{env,client});
  const original=client.request.bind(client);
  client.request=async(method,route,body)=>{
   if(method==='POST'&&route==='/todos/1/archive'){
    throw Object.assign(new Error(`Zettly HTTP ${status}`),{status});
   }
   return original(method,route,body);
  };
  const result=await closeZettlyTask(state,'cancelled',{reason:'Legacy server'},{env,client});
  assert.equal(result.ok,true);
  assert.equal(client.tasks.get(1).is_completed,false);
  assert.match(client.tasks.get(1).description,/Status: cancelled/);
 }
});
