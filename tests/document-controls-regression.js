'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const context={currentProfile:{role:'encargado',status:'activo'},currentUser:{id:'worker'}};
vm.createContext(context);
vm.runInContext('var workflowProjectIds=new Set([1]);',context);
vm.runInContext(fs.readFileSync('js/permissions.js','utf8'),context);
const can=()=>vm.runInContext('canCreateOrder()',context);
assert.equal(can(),false);
context.currentProfile.document_authorized=true;assert.equal(can(),true);
context.currentProfile.status='inactivo';assert.equal(can(),false);
context.currentProfile={role:'store',status:'activo',document_authorized:true};assert.equal(can(),false);
context.currentProfile={role:'supervisor',status:'activo'};assert.equal(can(),true);
assert.equal(vm.runInContext('workflowProjectAllowed(1)',context),true);
assert.equal(vm.runInContext('workflowProjectAllowed(2)',context),false);
context.currentProfile={role:'admin',status:'activo'};assert.equal(can(),true);
console.log('Document authorization matrix passed.');

context.document={documentElement:{dataset:{}}};
vm.runInContext(fs.readFileSync('js/project-documents.js','utf8'),context);
context.currentProfile.document_theme='ocean';
vm.runInContext('applySavedAppearance()',context);
assert.equal(context.document.documentElement.dataset.soTheme,'ocean');
context.currentProfile.document_theme='invalid';
vm.runInContext('applySavedAppearance()',context);
assert.equal(context.document.documentElement.dataset.soTheme,'orange');
assert.equal(vm.runInContext('soRevision(1)',context),'R01');
assert.equal(vm.runInContext('soRevision(12)',context),'R12');
console.log('Theme and revision checks passed.');

context.currentProfile={role:'encargado',status:'activo',document_authorized:true,document_theme:'midnight',document_font_size:'large'};
assert.equal(vm.runInContext('workflowProjectAllowed(1)',context),true);
assert.equal(vm.runInContext('workflowProjectAllowed(2)',context),false);
vm.runInContext('applySavedAppearance()',context);
assert.equal(context.document.documentElement.dataset.soTheme,'midnight');
assert.equal(context.document.documentElement.dataset.soFont,'large');
console.log('Installer project scope and dark theme checks passed.');

async function testSequenceEditor(){
  const elements=new Map();
  const element=id=>{
    if(!elements.has(id))elements.set(id,{textContent:'',style:{},value:'',min:''});
    return elements.get(id);
  };
  context.document.getElementById=element;
  const calls=[];
  context.sb={rpc:async(name,args)=>{calls.push({name,args});return {error:null};}};
  context.confirm=()=>true;
  vm.runInContext(fs.readFileSync('js/settings.js','utf8'),context);
  // Stub the refresh only; all input and RPC checks run in the actual save handler.
  vm.runInContext('loadDocumentSequenceSettings=async()=>{};',context);
  const input=element('so-seq-person-user1'),button={disabled:false};
  input.min='14';input.value='64';
  context.currentProfile={role:'encargado',status:'activo',document_authorized:true};
  await context.advanceSharedDocumentSequence('person','user1',button);
  assert.equal(calls.length,0);
  context.currentProfile={role:'admin',status:'activo'};
  input.value='13';
  await context.advanceSharedDocumentSequence('person','user1',button);
  assert.equal(calls.length,0);
  input.value='14';
  await context.advanceSharedDocumentSequence('person','user1',button);
  assert.equal(calls.length,0);
  input.value='64';
  await context.advanceSharedDocumentSequence('person','user1',button);
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'admin_advance_document_sequence');
  assert.equal(calls[0].args.p_user_id,'user1');
  assert.equal(calls[0].args.p_project_id,null);
  assert.equal(calls[0].args.p_next_number,64);
  const project=element('so-seq-project-7');
  project.min='3';project.value='15';
  await context.advanceSharedDocumentSequence('project','7',button);
  assert.equal(calls[1].args.p_project_id,7);
  assert.equal(calls[1].args.p_user_id,null);
  assert.equal(calls[1].args.p_next_number,15);
  assert.equal(button.disabled,false);
  console.log('Personal and project next-number editor checks passed.');
}
testSequenceEditor().catch(error=>{console.error(error);process.exitCode=1;});


vm.runInContext(fs.readFileSync('js/projects-data.js','utf8'),context);
assert.equal(vm.runInContext("formatProjectLabel('C23_29','ANTON CALLEJJA')",context),'C23_29 - ANTON CALLEJJA');
assert.equal(vm.runInContext("formatProjectLabel(null,'Site')",context),'Site');
assert.equal(vm.runInContext("formatProjectLabel('C26-11','Marvic House')",context),'C26-11 - Marvic House');
console.log('Project label formatting passed.');
