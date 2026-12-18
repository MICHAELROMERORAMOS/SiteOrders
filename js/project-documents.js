'use strict';
// A separate, lazy-loaded register; never requests material line items for list pages.
const SO_THEMES=Object.freeze({orange:'Smart Effects Orange',ocean:'Ocean Blue',forest:'Forest Green',violet:'Violet',slate:'Slate',midnight:'Midnight Blue (Dark)',charcoal:'Charcoal Orange (Dark)',light:'White (Light)',teal:'Teal',aubergine:'Aubergine (Dark)'});
const SO_FONT_SIZES=Object.freeze({standard:'Standard',comfortable:'Comfortable (+6%)',large:'Large (+19%)',extra:'Extra large (+31%)'});
const SO_DOC_PAGE_SIZE=25;
let soDocOffset=0,soDocRequest=0;
function applySavedAppearance(){
  const theme=currentProfile?.document_theme||'orange';
  document.documentElement.dataset.soTheme=Object.hasOwn(SO_THEMES,theme)?theme:'orange';
  const size=currentProfile?.document_font_size||'comfortable';
  document.documentElement.dataset.soFont=Object.hasOwn(SO_FONT_SIZES,size)?size:'comfortable';
}
function openMyAppearance(){
  if(!currentUser)return;
  const theme=document.documentElement.dataset.soTheme||'orange';
  openWorkflowDialog('My Profile','<p style="margin-bottom:12px">Your personal identifier is used on documents you issue. Your theme is stored in your profile and follows you across devices.</p><label class="form-label" for="so-initials">Document identifier (2–6 letters or digits)</label><input class="form-input" id="so-initials" maxlength="6" autocomplete="off" value="'+wfEscape(currentProfile?.document_initials||'')+'"><label class="form-label" for="so-theme" style="margin-top:12px">Theme</label><select class="form-input" id="so-theme">'+Object.entries(SO_THEMES).map(([v,n])=>'<option value="'+v+'" '+(v===theme?'selected':'')+'>'+n+'</option>').join('')+'</select><label class="form-label" for="so-font" style="margin-top:12px">Text size</label><select class="form-input" id="so-font">'+Object.entries(SO_FONT_SIZES).map(([v,n])=>'<option value="'+v+'" '+(v===(currentProfile?.document_font_size||'comfortable')?'selected':'')+'>'+n+'</option>').join('')+'</select><div id="so-profile-status" aria-live="polite" style="margin-top:10px"></div>','<button class="btn btn-primary" id="so-save-profile" onclick="saveMyAppearance()">Save profile</button>');
}
async function saveMyAppearance(){
  const theme=document.getElementById('so-theme')?.value;
  const font=document.getElementById('so-font')?.value;
  const initials=(document.getElementById('so-initials')?.value||'').trim().toUpperCase();
  const status=document.getElementById('so-profile-status'),button=document.getElementById('so-save-profile');
  if(!Object.hasOwn(SO_THEMES,theme)||!Object.hasOwn(SO_FONT_SIZES,font))return;
  if(initials&&!/^[A-Z0-9]{2,6}$/.test(initials)){status.textContent='Use 2–6 letters or digits.';return;}
  if(button.disabled)return;
  if(theme===(currentProfile.document_theme||'orange')&&initials===(currentProfile.document_initials||'')&&font===(currentProfile.document_font_size||'comfortable')){status.textContent='No changes.';return;}
  button.disabled=true;
  const {data,error}=await sb.rpc('save_my_appearance_v3',{p_initials:initials||null,p_theme:theme,p_font_size:font});
  button.disabled=false;
  if(error){status.textContent=error.message;return;}
  currentProfile.document_initials=data.document_initials;
  currentProfile.document_theme=data.document_theme;
  currentProfile.document_font_size=data.document_font_size;
  applySavedAppearance();
  try{localStorage.setItem('siteorders:theme-refresh:'+currentUser.id,String(Date.now()));}catch{}
  status.textContent='Profile saved.';
}
async function setUserDocumentAuthorization(userId,allowed){
  if(!isAdminRole())return;
  const {error}=await sb.rpc('set_document_authorization',{p_user_id:userId,p_allowed:allowed});
  if(error)alert(error.message);
  await loadUsers();
}

const SO_DOCUMENT_LABELS={request:'Material Request',return:'Material Return',allocation:'Material Allocation'};
let soDocumentProject='',soDocumentType='all',soDocumentStatus='',soDocumentSearch='';
function soRevision(value){return Number(value)>0?'R'+String(value).padStart(2,'0'):'—';}
function openProjectDocuments(projectId=null){
  if(!currentUser||currentProfile?.status!=='activo')return;
  if(projectId!==null)soDocumentProject=String(projectId);
  if(document.getElementById('modal-workflow-v2')?.classList.contains('open'))closeModal('modal-workflow-v2');
  navigateTo('project-documents');
}
function setProjectDocumentsPage(title,subtitle,body,actions=''){
  document.getElementById('so-project-page-title').textContent=title;
  document.getElementById('so-project-page-subtitle').textContent=subtitle;
  document.getElementById('so-project-page-actions').innerHTML=actions;
  document.getElementById('so-project-page-body').innerHTML=body;
}
function renderProjectDocumentsPage(){
  if(!currentUser||currentProfile?.status!=='activo')return;
  soDocOffset=0;soDocRequest++;
  if(typeof historySearchTimer!=='undefined')clearTimeout(historySearchTimer);
  const projects=allProjects.filter(p=>workflowProjectAllowed(p.id));
  const options=projects.map(p=>'<option value="'+Number(p.id)+'">'+wfEscape(formatProjectLabel(p.codigo,p.nombre))+'</option>').join('');
  setProjectDocumentsPage('Project Documents','Requests, returns and allocations by project.','<div class="so-doc-filters"><div><label class="form-label" for="so-doc-project">Project</label><select id="so-doc-project" class="form-input" onchange="loadProjectDocuments(true)"><option value="">Select a project</option>'+options+'</select></div><div><label class="form-label" for="so-doc-type">Document type</label><select id="so-doc-type" class="form-input" onchange="soSyncStatuses();loadProjectDocuments(true)"><option value="all">All document types</option><option value="request">Material Request</option><option value="return">Material Return</option><option value="allocation">Material Allocation</option></select></div><div><label class="form-label" for="so-doc-status">Status</label><select id="so-doc-status" class="form-input" onchange="loadProjectDocuments(true)"><option value="">All statuses</option></select></div></div><div style="display:flex;gap:8px;margin-bottom:12px"><input class="form-input" id="so-doc-search" placeholder="Search reference, document or issuer" maxlength="80" onkeydown="if(event.key===\'Enter\')loadProjectDocuments(true)"><button class="btn btn-secondary" onclick="loadProjectDocuments(true)">Search</button></div><div id="so-doc-results" aria-live="polite">Select a project to view documents.</div>',(isAdminRole()?'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><button class="btn btn-secondary" onclick="openBulkMaterials(\'history\')">Import Project Materials</button><button class="btn btn-secondary" onclick="openHistoricalMaterials()">Historical Transactions</button></div>':(isSupervisorRole()||isStoreRole()?'<button class="btn btn-secondary" onclick="openHistoricalMaterials()">Historical Transactions</button>':'')));
  document.getElementById('so-doc-project').value=soDocumentProject;
  document.getElementById('so-doc-type').value=soDocumentType;
  soSyncStatuses();
  document.getElementById('so-doc-status').value=soDocumentStatus;
  document.getElementById('so-doc-search').value=soDocumentSearch;
  if(document.getElementById('so-doc-project').value)loadProjectDocuments();
}
function soSyncStatuses(){
  const type=document.getElementById('so-doc-type')?.value;
  const el=document.getElementById('so-doc-status');if(!el)return;
  const statuses=type==='return'?['draft','submitted']:type==='allocation'?['issued']:type==='request'?['pending','approved','awaiting_receipt','partial','completed','rejected','delivered']:['pending','approved','awaiting_receipt','partial','completed','rejected','delivered','draft','submitted','issued'];
  el.innerHTML='<option value="">All statuses</option>'+statuses.map(s=>'<option value="'+s+'">'+s.replaceAll('_',' ')+'</option>').join('');
}
async function loadProjectDocuments(reset=false){
  if(reset)soDocOffset=0;
  const project=Number(document.getElementById('so-doc-project')?.value);
  const type=document.getElementById('so-doc-type')?.value||'all';
  const status=document.getElementById('so-doc-status')?.value||'';
  const search=(document.getElementById('so-doc-search')?.value||'').trim();
  const results=document.getElementById('so-doc-results');if(!results)return;
  const request=++soDocRequest;
  soDocumentProject=project?String(project):'';soDocumentType=type;soDocumentStatus=status;soDocumentSearch=search;
  if(!project){results.textContent='Select a project to view documents.';return;}
  if(!workflowProjectAllowed(project)){results.textContent='Project access denied.';return;}
  let q=sb.from('project_document_register').select('document_type,document_id,order_number,document_name,issuer_name,status,revision,created_at,project_sequence').eq('project_id',project);
  if(type!=='all')q=q.eq('document_type',type);
  if(status)q=q.eq('status',status);
  // Restrict search input to literal reference/name characters, never raw PostgREST expressions.
  const safe=search.replace(/[^\p{L}\p{N} _-]/gu,'').trim();
  if(safe){const pattern='%'+safe+'%';q=q.or('order_number.ilike.'+pattern+',document_name.ilike.'+pattern+',issuer_name.ilike.'+pattern);}
  results.textContent='Loading documents…';
  const {data,error}=await q.order('created_at',{ascending:false}).order('document_type').order('document_id').range(soDocOffset,soDocOffset+SO_DOC_PAGE_SIZE);
  if(request!==soDocRequest||!results.isConnected||currentPage!=='project-documents')return;
  if(error){results.textContent=error.message;return;}
  const rows=data||[],more=rows.length>SO_DOC_PAGE_SIZE,visible=rows.slice(0,SO_DOC_PAGE_SIZE);
  const body=visible.map(r=>'<tr><td>'+wfEscape(SO_DOCUMENT_LABELS[r.document_type]||r.document_type)+'</td><td><strong>'+wfEscape(r.order_number||(r.project_sequence?'Legacy #'+r.project_sequence:'Draft'))+'</strong><div style="font-size:0.625rem;color:var(--text3)">'+wfEscape(r.document_name||'')+'</div></td><td>'+wfEscape(r.issuer_name||'—')+'</td><td>'+wfEscape(String(r.created_at||'').slice(0,10))+'</td><td>'+wfEscape(String(r.status).replaceAll('_',' '))+'</td><td>'+soRevision(r.revision)+'</td><td><button class="btn btn-secondary btn-xs" data-doc-type="'+wfEscape(r.document_type)+'" data-doc-id="'+wfEscape(r.document_id)+'">View</button></td></tr>').join('');
  results.innerHTML=(visible.length?'<div class="table-wrap"><table><thead><tr><th>Type</th><th>Reference</th><th>Issuer</th><th>Date</th><th>Status</th><th>Rev.</th><th></th></tr></thead><tbody>'+body+'</tbody></table></div>':'<p>No matching documents.</p>')+'<div class="so-doc-pager"><button class="btn btn-secondary btn-sm" '+(soDocOffset?'':'disabled')+' id="so-doc-prev">Previous</button><span>Page '+(Math.floor(soDocOffset/SO_DOC_PAGE_SIZE)+1)+'</span><button class="btn btn-secondary btn-sm" '+(more?'':'disabled')+' id="so-doc-next">Next</button></div>';
  results.querySelector('#so-doc-prev').onclick=()=>{soDocOffset=Math.max(0,soDocOffset-SO_DOC_PAGE_SIZE);loadProjectDocuments();};
  results.querySelector('#so-doc-next').onclick=()=>{soDocOffset+=SO_DOC_PAGE_SIZE;loadProjectDocuments();};
  results.querySelectorAll('[data-doc-id]').forEach(b=>b.onclick=async()=>{
    b.disabled=true;
    try{
      const id=b.dataset.docId,t=b.dataset.docType;
      if(t==='allocation')await openAllocationDetail(id);
      else if(t==='return'){
        if(canCreateOrder()){await openMaterialReturn(id);}
        else await openReadOnlyReturn(id);
      }else if(t==='request'){
        const {data,error}=await sb.from('pedidos').select('*,proyectos(nombre,codigo)').eq('id',Number(id)).single();
        if(error)throw error;
        await viewOrder(data);
      }
    }catch(error){alert(error.message);}finally{b.disabled=false;}
  });
}
async function openReadOnlyReturn(id){
  const [record,items]=await Promise.all([
    sb.from('material_returns').select('order_number,document_name,project_code,project_name,return_date,issuer_name_snapshot,revision,status,project_sequence').eq('id',id).single(),
    sb.from('material_return_items').select('sku_snapshot,description_snapshot,unit_snapshot,quantity').eq('return_id',id).order('id')
  ]);
  if(record.error||items.error)throw record.error||items.error;
  const r=record.data;
  openWorkflowDialog(r.order_number||'Material Return '+(r.project_sequence||'Draft'),
    '<p>'+wfEscape(r.project_code+' '+r.project_name)+' · '+wfEscape(r.return_date)+' · '+wfEscape(r.issuer_name_snapshot||'')+' · '+soRevision(r.revision)+'</p><div class="table-wrap"><table><thead><tr><th>SKU</th><th>Description</th><th>Qty</th><th>Unit</th></tr></thead><tbody>'+(items.data||[]).map(i=>'<tr><td>'+wfEscape(i.sku_snapshot)+'</td><td>'+wfEscape(i.description_snapshot)+'</td><td>'+wfEscape(i.quantity)+'</td><td>'+wfEscape(i.unit_snapshot)+'</td></tr>').join('')+'</tbody></table></div>',
    '<button class="btn btn-secondary" onclick="openProjectDocuments()">Back to register</button>');
}
