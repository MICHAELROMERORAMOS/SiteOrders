'use strict';
// A material allocation records assignment to a project; it does not adjust stock.
let soAllocation={record:null,items:[]};
const SO_ALLOCATION_PAGE_SIZE=25;
let soAllocationOffset=0,soAllocationListVersion=0,soAllocationDetailVersion=0;
function loadMaterialAllocationsPage(){
  if(!canCreateOrder())return;
  const filter=document.getElementById('allocation-list-project');
  if(!filter)return;
  const selected=filter.value;
  filter.innerHTML='<option value="">All projects</option>'+allProjects.filter(p=>workflowProjectAllowed(p.id)).map(p=>'<option value="'+Number(p.id)+'">'+wfEscape(formatProjectLabel(p.codigo,p.nombre))+'</option>').join('');
  filter.value=[...filter.options].some(o=>o.value===selected)?selected:'';
  return refreshMaterialAllocationsList(true);
}
function allocationListGroups(records){
  const groups=new Map();
  for(const r of records){
    const key=String(r.project_id);
    if(!groups.has(key))groups.set(key,{label:formatProjectLabel(r.project_code,r.project_name),rows:[]});
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true,sensitivity:'base'}));
}
async function refreshMaterialAllocationsList(reset=false){
  if(!canCreateOrder()||currentPage!=='material-allocation')return;
  if(reset)soAllocationOffset=0;
  const version=++soAllocationListVersion,container=document.getElementById('allocations-list');
  const project=Number(document.getElementById('allocation-list-project')?.value);
  if(!container)return;
  container.textContent='Loading allocations…';
  try{
    let q=sb.from('material_allocations').select('id,project_id,project_code,project_name,allocation_date,project_sequence,order_number,revision,issuer_name_snapshot');
    if(project){if(!workflowProjectAllowed(project)){container.textContent='Project access denied.';return;}q=q.eq('project_id',project);}
    const {data,error}=await q.order('allocation_date',{ascending:false}).order('id',{ascending:false}).range(soAllocationOffset,soAllocationOffset+SO_ALLOCATION_PAGE_SIZE);
    if(version!==soAllocationListVersion||currentPage!=='material-allocation')return;
    if(error)throw error;
    const records=data||[],more=records.length>SO_ALLOCATION_PAGE_SIZE,visible=records.slice(0,SO_ALLOCATION_PAGE_SIZE);
    const groups=allocationListGroups(visible);
    const body=groups.map(g=>`<details class="return-project-group" open>
      <summary class="return-project-summary"><span class="return-project-identity"><strong>${wfEscape(g.label)}</strong></span><span class="return-project-count">${g.rows.length} ${g.rows.length===1?'allocation':'allocations'}</span></summary>
      <div class="return-project-body"><div class="table-wrap">
        <table aria-label="Material Allocations"><thead><tr><th>Allocation</th><th>Status</th><th>Date</th><th>Project No.</th><th>Issuer</th><th>Action</th></tr></thead><tbody>
          ${g.rows.map(r=>`<tr><td><strong>${wfEscape(revisedDocumentName(r.order_number,r.revision))}</strong></td><td><span class="return-status-pill submitted">Issued</span></td><td>${wfEscape(r.allocation_date)}</td><td>${wfEscape(String(r.project_sequence).padStart(2,'0'))}</td><td>${wfEscape(r.issuer_name_snapshot||'–')}</td><td><button class="btn btn-ghost btn-sm" type="button" data-allocation-id="${wfEscape(r.id)}">View</button></td></tr>`).join('')}
        </tbody></table>
      </div></div></details>`).join('');
    container.innerHTML=(body||'<div class="return-empty-state"><strong>No Material Allocations found</strong><span>Choose another project or create a new allocation.</span></div>')+'<div class="so-doc-pager"><button type="button" id="allocation-prev" class="btn btn-secondary btn-sm" '+(soAllocationOffset?'':'disabled')+'>Previous</button><span>Page '+(Math.floor(soAllocationOffset/SO_ALLOCATION_PAGE_SIZE)+1)+'</span><button type="button" id="allocation-next" class="btn btn-secondary btn-sm" '+(more?'':'disabled')+'>Next</button></div>';
    container.querySelector('#allocation-prev').onclick=()=>{soAllocationOffset=Math.max(0,soAllocationOffset-SO_ALLOCATION_PAGE_SIZE);refreshMaterialAllocationsList();};
    container.querySelector('#allocation-next').onclick=()=>{soAllocationOffset+=SO_ALLOCATION_PAGE_SIZE;refreshMaterialAllocationsList();};
    container.querySelectorAll('[data-allocation-id]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{await openAllocationDetail(button.dataset.allocationId);}catch(e){alert(e.message||String(e));}finally{button.disabled=false;}});
  }catch(e){if(version===soAllocationListVersion&&currentPage==='material-allocation')container.textContent='Could not load Material Allocations: '+(e.message||String(e));}
}
function newMaterialAllocation(){
  if(!canCreateOrder())return;
  soAllocationDetailVersion++;
  openAllocationEditor();
  const project=document.getElementById('allocation-list-project')?.value,select=document.getElementById('so-allocation-project');
  if(project&&select&&[...select.options].some(o=>o.value===project))select.value=project;
}
function closeAllocationDetail(){
  closeModal('modal-workflow-v2');
  if(currentPage==='material-allocation')return;
  openProjectDocuments(soAllocation.record?.project_id??null);
}
function soAllocationAllowed(record){
  return canCreateOrder()&&(!record||isAdminRole()||(isSupervisorRole()&&workflowProjectAllowed(record.project_id))||(isWorkerRole()&&record.created_by===currentUser.id));
}
function soAllocationToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
function openAllocationEditor(record=null,items=[]){
  if(!soAllocationAllowed(record)){alert('You are not authorized to issue or edit this allocation.');return;}
  if(!currentProfile.document_initials){alert('Configure your document identifier in My Profile first.');return;}
  soAllocation={record,items:items.map(i=>({...i}))};
  const projects=allProjects.filter(p=>p.estado==='activo'&&workflowProjectAllowed(p.id));
  const options=projects.map(p=>'<option value="'+Number(p.id)+'">'+wfEscape(formatProjectLabel(p.codigo,p.nombre))+'</option>').join('');
  openWorkflowDialog(record?'Edit Allocation · '+record.order_number:'New Material Allocation',
    '<div class="so-doc-filters"><div><label class="form-label">Project</label><select class="form-input" id="so-allocation-project" '+(record?'disabled':'')+'><option value="">Select project</option>'+options+'</select></div><div><label class="form-label">Allocation date</label><input type="date" class="form-input" id="so-allocation-date" value="'+wfEscape(record?.allocation_date||soAllocationToday())+'"></div></div><label class="form-label">Notes</label><textarea class="form-input" id="so-allocation-notes">'+wfEscape(record?.notes||'')+'</textarea><div style="margin-top:12px"><label class="form-label">Find material by SKU or description</label><input class="form-input" id="so-allocation-search" oninput="filterAllocationMaterials()" placeholder="Search existing catalogue"><div style="display:flex;gap:8px;margin-top:8px"><select class="form-input" id="so-allocation-material"></select><button class="btn btn-secondary" onclick="addAllocationMaterial()">Add</button><button type="button" class="btn btn-secondary" onclick="openQuickMaterial(\'allocation\')">+ New Material</button></div></div><div class="so-import-actions"><button type="button" class="btn btn-secondary" onclick="downloadDocumentImportTemplate(\'allocation\')">Download Excel Template</button><button type="button" class="btn btn-secondary" onclick="openDocumentExcelImport(\'allocation\')">Import Excel</button></div><div id="so-allocation-lines" style="margin-top:12px"></div><div id="so-allocation-status" aria-live="polite" style="margin-top:8px"></div>',
    '<button class="btn btn-secondary" onclick="closeModal(\'modal-workflow-v2\')">Cancel</button><button class="btn btn-primary" id="so-allocation-save" onclick="saveAllocation()">'+(record?'Save revision':'Issue allocation')+'</button>');
  setWorkflowWorkspace();
  if(record){const el=document.getElementById('so-allocation-project');if(![...el.options].some(o=>Number(o.value)===record.project_id))el.add(new Option(formatProjectLabel(record.project_code,record.project_name),record.project_id));el.value=String(record.project_id);}
  filterAllocationMaterials();renderAllocationLines();
}
function filterAllocationMaterials(){
  const el=document.getElementById('so-allocation-material'),q=(document.getElementById('so-allocation-search')?.value||'').toLowerCase();
  if(!el)return;
  const selected=new Set(soAllocation.items.map(i=>Number(i.material_id)));
  const matches=allMaterials.filter(m=>!selected.has(Number(m.id))&&(!q||[m.nombre,m.id_material,m.descripcion,m.sku_alternativos].some(x=>String(x||'').toLowerCase().includes(q)))).slice(0,40);
  el.innerHTML='<option value="">Select material ('+matches.length+' shown)</option>'+matches.map(m=>'<option value="'+Number(m.id)+'">'+wfEscape((m.id_material||'')+' · '+m.nombre)+'</option>').join('');
}
function addAllocationMaterial(){
  const id=Number(document.getElementById('so-allocation-material')?.value),m=allMaterials.find(x=>Number(x.id)===id);
  if(!m||soAllocation.items.some(i=>Number(i.material_id)===id))return;
  if(soAllocation.items.length>=300){alert('Maximum 300 material lines.');return;}
  soAllocation.items.push({material_id:id,sku_snapshot:m.id_material,description_snapshot:m.nombre,unit_snapshot:m.unidad_medida,quantity:1,observation:''});
  renderAllocationLines();filterAllocationMaterials();
}
function renderAllocationLines(){
  const el=document.getElementById('so-allocation-lines');if(!el)return;
  el.innerHTML=soAllocation.items.length?'<div class="table-wrap"><table><thead><tr><th>Material</th><th>Quantity</th><th>Unit</th><th>Observation</th><th></th></tr></thead><tbody>'+soAllocation.items.map((i,n)=>'<tr><td>'+wfEscape(i.description_snapshot||i.sku_snapshot)+'</td><td><input class="form-input" type="number" min="0.001" step="any" value="'+wfEscape(i.quantity)+'" data-line="'+n+'" data-field="quantity" style="width:85px"></td><td>'+wfEscape(i.unit_snapshot)+'</td><td><input class="form-input" value="'+wfEscape(i.observation||'')+'" data-line="'+n+'" data-field="observation"></td><td><button class="btn btn-danger btn-xs" data-remove="'+n+'">×</button></td></tr>').join('')+'</tbody></table></div>':'<p>No materials added.</p>';
  el.querySelectorAll('[data-line]').forEach(input=>input.oninput=()=>{const line=soAllocation.items[Number(input.dataset.line)];line[input.dataset.field]=input.dataset.field==='quantity'?Number(input.value):input.value;});
  el.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{soAllocation.items.splice(Number(b.dataset.remove),1);renderAllocationLines();filterAllocationMaterials();});
}
async function saveAllocation(){
  const button=document.getElementById('so-allocation-save'),status=document.getElementById('so-allocation-status');
  if(!button||button.disabled||!soAllocationAllowed(soAllocation.record))return;
  const project=Number(document.getElementById('so-allocation-project').value),date=document.getElementById('so-allocation-date').value,notes=document.getElementById('so-allocation-notes').value.trim();
  if(!project||!date||!soAllocation.items.length||soAllocation.items.some(i=>!Number.isFinite(Number(i.quantity))||Number(i.quantity)<=0)){status.textContent='Select a project, date and valid material quantities.';return;}
  const items=soAllocation.items.map(i=>({material_id:Number(i.material_id),quantity:Number(i.quantity),observation:i.observation||''}));
  const record=soAllocation.record;
  button.disabled=true;status.textContent='Saving…';
  try{
    const result=record?await sb.rpc('update_material_allocation',{p_id:record.id,p_expected_revision:record.revision,p_allocation_date:date,p_notes:notes||null,p_items:items}):await sb.rpc('create_material_allocation',{p_project_id:project,p_allocation_date:date,p_notes:notes||null,p_items:items});
    if(result.error)throw result.error;
    soDocumentProject=String(project);
    // A successful issuance must not be retried if the subsequent detail read fails.
    if(currentPage==='material-allocation')refreshMaterialAllocationsList(true);
    try{await openAllocationDetail(result.data.id);}catch(readError){closeModal('modal-workflow-v2');alert('Allocation saved successfully. Reopen it from the list to view or export. '+(readError.message||''));}
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
}
async function openAllocationDetail(id){
  const version=++soAllocationDetailVersion,page=currentPage;
  const [record,items]=await Promise.all([
    sb.from('material_allocations').select('*').eq('id',id).single(),
    sb.from('material_allocation_items').select('line_number,material_id,sku_snapshot,description_snapshot,unit_snapshot,quantity,observation').eq('allocation_id',id).order('line_number')
  ]);
  if(version!==soAllocationDetailVersion||currentPage!==page)return;
  if(record.error||items.error)throw record.error||items.error;
  soAllocation={record:record.data,items:items.data||[]};const r=soAllocation.record;
  const lines=soAllocation.items.map(i=>'<tr><td>'+i.line_number+'</td><td>'+wfEscape(i.sku_snapshot)+'</td><td>'+wfEscape(i.description_snapshot)+'</td><td>'+wfEscape(i.quantity)+'</td><td>'+wfEscape(i.unit_snapshot)+'</td><td>'+wfEscape(i.observation||'')+'</td></tr>').join('');
  openWorkflowDialog('Material Allocation · '+r.order_number,'<p><strong>'+wfEscape(r.document_name)+'</strong></p><p>'+wfEscape(r.project_code+' '+r.project_name)+' · '+wfEscape(r.allocation_date)+' · '+wfEscape(r.issuer_name_snapshot||'')+' · '+soRevision(r.revision)+'</p><p>'+wfEscape(r.notes||'')+'</p><div class="table-wrap"><table><thead><tr><th>No.</th><th>SKU</th><th>Description</th><th>Qty</th><th>Unit</th><th>Observation</th></tr></thead><tbody>'+lines+'</tbody></table></div>',
    '<button class="btn btn-secondary" onclick="closeAllocationDetail()">'+(currentPage==='material-allocation'?'Back to Allocations':'Back to Register')+'</button>'+(soAllocationAllowed(r)?'<button class="btn btn-secondary" onclick="openAllocationEditor(soAllocation.record,soAllocation.items)">Edit</button>':'')+'<button class="btn btn-secondary" onclick="requestDocumentExport(\'allocation\',\'excel\')">Excel</button><button class="btn btn-primary" onclick="requestDocumentExport(\'allocation\',\'pdf\')">PDF</button>');
  setWorkflowWorkspace();
}
async function downloadAllocationPDF(includeSku=false){
  const r=soAllocation.record,items=soAllocation.items;if(!r)return;
  try{
    const brand=await loadCompanyBrandingForPDF();
    const {jsPDF}=window.jspdf,doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
    const W=doc.internal.pageSize.getWidth(),H=doc.internal.pageSize.getHeight(),M=8;
    const title=brand.companyName+' - Material Allocation';
    const drawHeader=()=>{
      doc.setFont('helvetica','bold');doc.setFontSize(13);doc.setTextColor(0);
      if(brand.logoData){const p=doc.getImageProperties(brand.logoData),scale=Math.min(35/p.width,13/p.height);doc.addImage(brand.logoData,'PNG',M+2,9,p.width*scale,p.height*scale);}
      doc.text(title,W/2,13,{align:'center'});
      doc.setFontSize(9);doc.text('ORDER NO: '+revisedDocumentName(r.order_number,r.revision),W-M,13,{align:'right'});
      doc.setFont('helvetica','normal');doc.text(r.project_code+' '+r.project_name,M+2,25);
      doc.text('DATE: '+r.allocation_date,W-M,25,{align:'right'});
      doc.text('ISSUED BY: '+(r.issuer_name_snapshot||''),M+2,31);
      if(r.revision)doc.text(soRevision(r.revision),W-M,31,{align:'right'});
    };
    doc.autoTable({startY:36,margin:{left:M,right:M,top:36,bottom:22},head:[documentExportRow(['Item No','SKU','Description','QTY Allocated','UNIT','Observation'],1,includeSku)],body:items.map(i=>documentExportRow([i.line_number,i.sku_snapshot||'',i.description_snapshot||'',i.quantity,i.unit_snapshot||'',i.observation||''],1,includeSku)),theme:'grid',styles:{fontSize:8,textColor:0,lineColor:0,lineWidth:0.25,overflow:'linebreak'},headStyles:{fillColor:[155,187,89],textColor:0,fontStyle:'bold'},didDrawPage:drawHeader});
    const y=doc.lastAutoTable.finalY+6;
    if(r.notes){if(y>H-25)doc.addPage();doc.setFontSize(8);doc.text(doc.splitTextToSize('Notes: '+r.notes,W-2*M),M,Math.min(y,H-18));}
    const total=doc.internal.getNumberOfPages();
    for(let page=1;page<=total;page++){doc.setPage(page);doc.setFontSize(8);doc.text(revisedDocumentName(r.order_number,r.revision),M,H-7);doc.text('Page '+page+' of '+total,W-M,H-7,{align:'right'});}
    doc.save(sanitizeDocumentFileName(revisedDocumentName(r.document_name,r.revision))+'.pdf');
  }catch(error){alert('PDF generation failed: '+error.message);}
}
async function downloadAllocationExcel(includeSku=false){
  const r=soAllocation.record,items=soAllocation.items;if(!r)return;
  try{
    const response=await fetch('./assets/templates/material-request-template.xlsx');
    if(!response.ok)throw Error('Excel template unavailable.');
    const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await response.arrayBuffer());
    const sheet=workbook.getWorksheet('MATERIAL REQUEST');if(!sheet)throw Error('Template sheet missing.');
    sheet.name='MATERIAL ALLOCATION';
    sheet.getCell('C2').value='Smart Effects Limited - Material Allocation';
    sheet.getCell('J2').value='ORDER NO: '+revisedDocumentName(r.order_number,r.revision);
    sheet.getCell('J3').value=r.project_code+' '+r.project_name;
    sheet.getCell('J4').value='DATE: '+formatMaterialRequestDate(r.allocation_date+'T00:00:00');
    sheet.getCell('G5').value='QTY Allocated';
    const extra=Math.max(0,items.length-21);
    if(extra){sheet.spliceRows(27,0,...Array.from({length:extra},()=>[]));for(let i=0;i<extra;i++)copyExcelRowStyle(sheet,26,27+i);}
    for(let row=6;row<=Math.max(26,5+items.length);row++)for(const col of ['C','D','E','F','G','H','I','J','K'])sheet.getCell(col+row).value=null;
    items.forEach((i,n)=>{const row=n+6;sheet.getCell('C'+row).value=n+1;sheet.getCell('D'+row).value=i.description_snapshot||'';sheet.getCell('G'+row).value=Number(i.quantity);sheet.getCell('H'+row).value=i.unit_snapshot||'';sheet.getCell('J'+row).value=i.observation||'';});
    extendDocumentPrintArea(sheet,31+extra);
    setDocumentExportSku(sheet,includeSku,items.map(i=>i.sku_snapshot||''));
    sheet.getCell('E'+(28+extra)).value=r.issuer_name_snapshot||'';
    const buffer=await workbook.xlsx.writeBuffer();
    saveAs(new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),sanitizeDocumentFileName(revisedDocumentName(r.document_name,r.revision))+'.xlsx');
  }catch(error){alert('Excel generation failed: '+error.message);}
}
