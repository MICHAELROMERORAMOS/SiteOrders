'use strict';
// A separate, lazy-loaded register; never requests material line items for list pages.
const SO_THEMES=Object.freeze({orange:'Smart Effects Orange',ocean:'Ocean Blue',forest:'Forest Green',violet:'Violet',slate:'Slate'});
const SO_DOC_PAGE_SIZE=25;
let soDocOffset=0,soDocRequest=0;
function applySavedAppearance(){
  const theme=currentProfile?.document_theme||'orange';
  document.documentElement.dataset.soTheme=Object.hasOwn(SO_THEMES,theme)?theme:'orange';
}
function openMyAppearance(){
  if(!currentUser)return;
  const theme=document.documentElement.dataset.soTheme||'orange';
  openWorkflowDialog('My Profile','<p style="margin-bottom:12px">Your personal identifier is used on documents you issue. Your theme is stored in your profile and follows you across devices.</p><label class="form-label" for="so-initials">Document identifier (2–6 letters or digits)</label><input class="form-input" id="so-initials" maxlength="6" autocomplete="off" value="'+wfEscape(currentProfile?.document_initials||'')+'"><label class="form-label" for="so-theme" style="margin-top:12px">Theme</label><select class="form-input" id="so-theme">'+Object.entries(SO_THEMES).map(([v,n])=>'<option value="'+v+'" '+(v===theme?'selected':'')+'>'+n+'</option>').join('')+'</select><div id="so-profile-status" aria-live="polite" style="margin-top:10px"></div>','<button class="btn btn-primary" id="so-save-profile" onclick="saveMyAppearance()">Save profile</button>');
}
async function saveMyAppearance(){
  const theme=document.getElementById('so-theme')?.value;
  const initials=(document.getElementById('so-initials')?.value||'').trim().toUpperCase();
  const status=document.getElementById('so-profile-status'),button=document.getElementById('so-save-profile');
  if(!Object.hasOwn(SO_THEMES,theme))return;
  if(initials&&!/^[A-Z0-9]{2,6}$/.test(initials)){status.textContent='Use 2–6 letters or digits.';return;}
  if(button.disabled)return;
  if(theme===(currentProfile.document_theme||'orange')&&initials===(currentProfile.document_initials||'')){status.textContent='No changes.';return;}
  button.disabled=true;
  const {data,error}=await sb.rpc('save_my_document_profile',{p_initials:initials||null,p_theme:theme});
  button.disabled=false;
  if(error){status.textContent=error.message;return;}
  currentProfile.document_initials=data.document_initials;
  currentProfile.document_theme=data.document_theme;
  applySavedAppearance();
  status.textContent='Profile saved.';
}
async function setUserDocumentAuthorization(userId,allowed){
  if(!isAdminRole())return;
  const {error}=await sb.rpc('set_document_authorization',{p_user_id:userId,p_allowed:allowed});
  if(error)alert(error.message);
  await loadUsers();
}
function openProjectDocuments(){
  if(!currentUser||currentProfile?.status!=='activo')return;
  soDocOffset=0;
  const projects=isSupervisorRole()?allProjects.filter(p=>workflowProjectIds.has(Number(p.id))):allProjects;
  const options=projects.map(p=>'<option value="'+Number(p.id)+'">'+wfEscape((p.codigo||'')+' '+p.nombre)+'</option>').join('');
  openWorkflowDialog('Project Documents','<div class="so-doc-filters"><div><label class="form-label" for="so-doc-project">Project</label><select id="so-doc-project" class="form-input" onchange="loadProjectDocuments(true)"><option value="">Select a project</option>'+options+'</select></div><div><label class="form-label" for="so-doc-type">Document type</label><select id="so-doc-type" class="form-input" onchange="loadProjectDocuments(true)"><option value="request">Material Request</option><option value="return">Material Return</option></select></div><div><label class="form-label" for="so-doc-status">Status</label><select id="so-doc-status" class="form-input" onchange="loadProjectDocuments(true)"><option value="">All statuses</option></select></div></div><div id="so-doc-results" aria-live="polite">Select a project to view documents.</div>');
  document.getElementById('so-doc-type').addEventListener('change',()=>soSyncStatuses());
  soSyncStatuses();
}
function soSyncStatuses(){
  const type=document.getElementById('so-doc-type')?.value;
  const el=document.getElementById('so-doc-status');
  if(!el)return;
  const statuses=type==='return'?['draft','submitted']:['pending','approved','awaiting_receipt','partial','completed','rejected','delivered'];
  el.innerHTML='<option value="">All statuses</option>'+statuses.map(s=>'<option value="'+s+'">'+s.replaceAll('_',' ')+'</option>').join('');
}
async function loadProjectDocuments(reset=false){
  if(reset)soDocOffset=0;
  const project=Number(document.getElementById('so-doc-project')?.value);
  const type=document.getElementById('so-doc-type')?.value;
  const filter=document.getElementById('so-doc-status');
  const results=document.getElementById('so-doc-results');
  if(!results)return;
  const request=++soDocRequest;
  if(!project){results.textContent='Select a project to view documents.';return;}
  const statuses=type==='return'?['draft','submitted']:['pending','approved','awaiting_receipt','partial','completed','rejected','delivered'];
  const status=statuses.includes(filter?.value)?filter.value:'';
  const isReturn=type==='return';
  let q=sb.from(isReturn?'material_returns':'pedidos').select(isReturn?'id,project_sequence,created_at,status,return_date':'id,order_number,document_name,created_at,status,created_by_name_snapshot,requested_by_name').eq('project_id',project);
  if(status)q=q.eq('status',status);
  if(isWorkerRole())q=q.eq(isReturn?'created_by':'user_id',currentUser.id);
  if(isSupervisorRole()&&!workflowProjectIds.has(project)){results.textContent='Project access denied.';return;}
  results.textContent='Loading documents…';
  const {data,error}=await q.order('created_at',{ascending:false}).order('id',{ascending:false}).range(soDocOffset,soDocOffset+SO_DOC_PAGE_SIZE);
  if(request!==soDocRequest||!results.isConnected)return;
  if(error){results.textContent=error.message;return;}
  const rows=data||[],more=rows.length>SO_DOC_PAGE_SIZE;
  const visible=rows.slice(0,SO_DOC_PAGE_SIZE);
  const body=visible.map(r=>'<tr><td>'+wfEscape(isReturn?(r.project_sequence?'Material Return '+String(r.project_sequence).padStart(3,'0'):'Draft'):r.order_number||'#'+r.id)+'</td><td>'+wfEscape(isReturn?'':r.document_name||'')+'</td><td>'+wfEscape(isReturn?'':r.created_by_name_snapshot||r.requested_by_name||'')+'</td><td>'+wfEscape(String(r.return_date||r.created_at||'').slice(0,10))+'</td><td>'+wfEscape(String(r.status).replaceAll('_',' '))+'</td><td>'+(isReturn?'':'<button class="btn btn-secondary btn-xs" data-order="'+Number(r.id)+'">View</button>')+'</td></tr>').join('');
  results.innerHTML=(visible.length?'<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Document</th><th>Created by</th><th>Date</th><th>Status</th><th></th></tr></thead><tbody>'+body+'</tbody></table></div>':'<p>No matching documents.</p>')+'<div class="so-doc-pager"><button class="btn btn-secondary btn-sm" '+(soDocOffset?'':'disabled')+' id="so-doc-prev">Previous</button><span>Page '+(Math.floor(soDocOffset/SO_DOC_PAGE_SIZE)+1)+'</span><button class="btn btn-secondary btn-sm" '+(more?'':'disabled')+' id="so-doc-next">Next</button></div>';
  results.querySelector('#so-doc-prev').onclick=()=>{soDocOffset=Math.max(0,soDocOffset-SO_DOC_PAGE_SIZE);loadProjectDocuments();};
  results.querySelector('#so-doc-next').onclick=()=>{soDocOffset+=SO_DOC_PAGE_SIZE;loadProjectDocuments();};
  results.querySelectorAll('[data-order]').forEach(b=>b.onclick=async()=>{b.disabled=true;const {data,error}=await sb.from('pedidos').select('*,proyectos(nombre,codigo)').eq('id',Number(b.dataset.order)).single();b.disabled=false;if(error){alert(error.message);return;}viewOrder(data);});
}
