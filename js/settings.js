'use strict';

// UNITS
async function loadUnits(){
  const{data}=await sb.from('unidades').select('*').order('nombre');
  const db=(data||[]).map(u=>u.nombre);
  allUnits=[...new Set([...DEFAULT_UNITS,...db])].sort();
  refreshUnitDatalist();renderUnitsList();
}

function refreshUnitDatalist(){
  const dl=document.getElementById('units-datalist');
  if(dl)dl.innerHTML=allUnits.map(u=>`<option value="${u}">`).join('');
}

function renderUnitsList(){
  const c=document.getElementById('units-list');if(!c)return;
  const rows=allUnits.map(u=>`<tr><td>${settingsEscape(u)}</td><td>${DEFAULT_UNITS.includes(u)?'Default':`<button class="btn btn-danger btn-xs" data-remove-unit="${settingsEscape(u)}">Remove</button>`}</td></tr>`).join('');
  c.innerHTML=`<div class="table-wrap"><table aria-label="Units"><thead><tr><th>Unit</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  c.querySelectorAll('[data-remove-unit]').forEach(button=>button.onclick=()=>deleteUnit(button.dataset.removeUnit));
}

async function addUnit(){
  const inp=document.getElementById('new-unit-name');
  const name=inp.value.trim();if(!name)return;
  if(!allUnits.includes(name)){await sb.from('unidades').insert({nombre:name});}
  inp.value='';await loadUnits();
}

async function deleteUnit(name){
  if(!confirm(`Remove unit "${name}"?`))return;
  await sb.from('unidades').delete().eq('nombre',name);await loadUnits();
}

// CATEGORIES
async function loadCategories(){
  const{data}=await sb.from('categorias').select('*').order('nombre');
  allCategories=data||[];populateCategorySelects();renderCategoriesList();
}

function populateCategorySelects(){
  ['mat-cat','filter-cat-cat','filter-admin-cat','order-filter-category'].forEach(id=>{
    const el=document.getElementById(id);
    if(!el)return;
    const val=el.value;
    while(el.options.length>1)el.remove(1);
    allCategories.forEach(c=>el.add(new Option(`${c.icono||'📦'} ${c.nombre}`,c.id)));
    el.value=val;
  });
}

function renderCategoriesList(){
  const c=document.getElementById('categories-list');if(!c)return;
  if(!allCategories.length){c.innerHTML='<div style="font-size:12px;color:var(--text3);padding:8px 0">No categories yet</div>';return;}
  const rows=allCategories.map(cat=>`<tr><td>${settingsEscape(cat.icono||'📦')}</td><td>${settingsEscape(cat.nombre)}</td><td><button class="btn btn-danger btn-xs" onclick="deleteCategory(${Number(cat.id)})">Remove</button></td></tr>`).join('');
  c.innerHTML=`<div class="table-wrap"><table aria-label="Categories"><thead><tr><th>Icon</th><th>Category</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

async function addCategory(){
  const icon=document.getElementById('new-cat-icon').value.trim()||'📦';
  const name=document.getElementById('new-cat-name').value.trim();if(!name)return;
  await sb.from('categorias').insert({nombre:name,icono:icon});
  document.getElementById('new-cat-icon').value='';document.getElementById('new-cat-name').value='';
  await loadCategories();
}

async function saveModalCategory(){
  const icon=document.getElementById('modal-cat-icon').value.trim()||'📦';
  const name=document.getElementById('modal-cat-name').value.trim();if(!name)return;
  await sb.from('categorias').insert({nombre:name,icono:icon});
  document.getElementById('modal-cat-icon').value='';document.getElementById('modal-cat-name').value='';
  closeModal('modal-category');await loadCategories();
}

async function deleteCategory(id){
  if(!confirm('Delete this category?'))return;
  await sb.from('categorias').delete().eq('id',id);await loadCategories();
}


// DOCUMENT SEQUENCES
let documentSequenceSettings={projects:[],people:[]};

function settingsEscape(value){
  return String(value??'')
    .replaceAll('&','&amp;')
    .replaceAll('<','&lt;')
    .replaceAll('>','&gt;')
    .replaceAll('"','&quot;')
    .replaceAll("'","&#39;");
}

function formatSequenceNumber(value,padding=3){
  const n=Math.max(0,Number(value)||0);
  return String(n).padStart(Math.max(1,Number(padding)||1),'0');
}

function materialRequestSequencePadding(){
  return Math.max(1,Number(documentSequenceSettings?.material_request_padding)||2);
}

function setDocumentSequenceStatus(message,error=false){
  const el=document.getElementById('document-sequence-status');
  if(!el)return;
  el.textContent=message||'';
  el.style.color=error?'var(--red)':'var(--text2)';
}


async function loadDocumentSequenceSettings(){
  const projects=document.getElementById('return-sequence-settings'),people=document.getElementById('request-sequence-settings');
  if(!projects||!people)return;
  if(!isAdminRole()){projects.textContent=people.textContent='Administrator access required.';return;}
  projects.textContent=people.textContent='Loading…';
  const {data,error}=await sb.rpc('admin_get_shared_document_sequences');
  if(error){projects.textContent=people.textContent=error.message;return;}
  documentSequenceSettings=data;
  const render=(rows,kind)=>'<p style="font-size:12px;color:var(--text2);margin-bottom:8px">'+(kind==='project'?'Shared project counter for Requests, Returns and Allocations.':'Personal counter follows the issuer across every project and document type.')+' Counters can only move forward.</p><div class="sequence-table-wrap"><table class="sequence-table"><thead><tr><th>'+ (kind==='project'?'Project':'Issuer')+'</th><th>Current next</th><th>Set next number</th><th></th></tr></thead><tbody>'+rows.map(r=>{
    const key=kind==='project'?r.project_id:r.user_id;
    const label=kind==='project'?formatProjectLabel(r.project_code,r.project_name):r.name+' · '+r.initials;
    return '<tr><td>'+settingsEscape(label)+'</td><td><strong>'+Number(r.next_number)+'</strong></td><td><input class="form-input sequence-next-input" id="so-seq-'+kind+'-'+settingsEscape(key)+'" type="number" min="'+Number(r.next_number)+'" step="1" value="'+Number(r.next_number)+'"></td><td><button class="btn btn-secondary btn-sm" data-seq-kind="'+kind+'" data-seq-id="'+settingsEscape(key)+'">Save</button></td></tr>';
  }).join('')+'</tbody></table></div>';
  projects.innerHTML='<strong>Project sequences</strong>'+render(data.projects||[],'project');
  people.innerHTML='<strong>Personal sequences</strong>'+render(data.people||[],'person');
  if(isOwnerAccount()&&Number.isInteger(data.own_next_number)){
    const n=data.own_next_number,id=settingsEscape(currentUser.id);
    people.innerHTML+='<div class="sequence-card-subtitle" style="margin-top:16px">My personal next number (private)</div><div style="display:flex;gap:8px;align-items:center"><input class="form-input sequence-next-input" id="so-seq-person-'+id+'" type="number" min="'+n+'" value="'+n+'" step="1"><button class="btn btn-secondary btn-sm" data-seq-kind="person" data-seq-id="'+id+'">Save</button></div>';
  }
  [projects,people].forEach(c=>c.querySelectorAll('[data-seq-id]').forEach(b=>b.onclick=()=>advanceSharedDocumentSequence(b.dataset.seqKind,b.dataset.seqId,b)));
}
async function advanceSharedDocumentSequence(kind,id,button){
  if(!isAdminRole()||currentProfile?.status!=='activo'||!['project','person'].includes(kind)||button.disabled)return;
  const input=document.getElementById('so-seq-'+kind+'-'+id);
  const next=Number(input?.value),min=Number(input?.min);
  if(!Number.isInteger(next)||!Number.isInteger(min)||next<min||next>2147483646){setDocumentSequenceStatus('Enter a valid whole number at or above the current next number.',true);return;}
  if(next===min){setDocumentSequenceStatus('No change.');return;}
  if(!confirm('Set the next '+(kind==='project'?'project':'personal')+' document number to '+next+'? Existing documents will not change. Skipped numbers cannot be restored.'))return;
  button.disabled=true;
  const {error}=await sb.rpc('admin_advance_document_sequence',{p_project_id:kind==='project'?Number(id):null,p_user_id:kind==='person'?id:null,p_next_number:next});
  button.disabled=false;
  if(error){setDocumentSequenceStatus(error.message,true);return;}
  await loadDocumentSequenceSettings();
  setDocumentSequenceStatus('Next document number saved: '+next+'.');
}
