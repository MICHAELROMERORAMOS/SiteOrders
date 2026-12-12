'use strict';
// Preserve the printed C:J corporate format; SKU is a separate editable column.
const SO_EXCEL_DOCUMENT_TYPES=Object.freeze({request:'MATERIAL REQUEST',allocation:'MATERIAL ALLOCATION',return:'MATERIAL RETURN'});
const SO_EXCEL_IMPORT_LIMIT=300;
let documentExcelImport=null;
function addDocumentImportSkuColumn(sheet){
 sheet.getCell('K5').value='Material ID / SKU';
 sheet.getCell('K5').style=JSON.parse(JSON.stringify(sheet.getCell('H5').style||{}));
 sheet.getColumn(11).width=24;sheet.getColumn(11).numFmt='@';
}
function extendDocumentPrintArea(sheet,lastRow){
 const area=sheet.pageSetup?.printArea;
 if(area&&/^[A-Z]+\d+:[A-Z]+\d+$/i.test(area)){
  sheet.pageSetup.printArea=area.replace(/\d+$/,n=>String(Math.max(Number(n),lastRow)));
 }else if(!area){sheet.pageSetup.printArea='B1:J'+lastRow;}
}
function documentImportText(v){return String(v??'').trim();}
function documentImportKey(v){return documentImportText(v).toLowerCase().replace(/\s+/g,' ');}
function documentImportCell(sheet,col,row){
 const cell=sheet.getCell(col+row),v=cell.value;
 if(v&&typeof v==='object'&&!(v instanceof Date)){if('result'in v)return v.result;return cell.text;}
 return v;
}
function documentImportContext(type){
 if(!canCreateOrder()||!SO_EXCEL_DOCUMENT_TYPES[type])return null;
 if(type==='return'&&(!mrIsDraft()||!mrCanEdit()))return null;
 if(type==='allocation'&&(!document.getElementById('so-allocation-save')||!soAllocationAllowed(soAllocation.record)))return null;
 const el=document.getElementById({request:'order-project',allocation:'so-allocation-project',return:'return-project'}[type]);
 const project=Number(el?.value);
 return {type,project,token:type==='return'?mrState.current.id:type==='allocation'?soAllocation:orderItems};
}
function documentImportCurrentItems(type){return type==='request'?orderItems:type==='allocation'?soAllocation.items:mrState.items;}
function documentImportMatchesContext(ctx){
 const now=documentImportContext(ctx.type);return now&&now.project===ctx.project&&now.token===ctx.token;
}
function documentImportWorkbookSheet(workbook,type){
 const expected=SO_EXCEL_DOCUMENT_TYPES[type];
 const sheet=workbook.worksheets.find(s=>documentImportText(s.name).toUpperCase()===expected);
 if(!sheet)throw Error('Use the '+expected+' Excel template, not a different document type.');
 const qty=documentImportKey(documentImportCell(sheet,'G',5)),desc=documentImportKey(documentImportCell(sheet,'D',5)),unit=documentImportKey(documentImportCell(sheet,'H',5));
 if(!qty.includes('qty')||!desc.includes('description')||!unit.includes('unit'))throw Error('Template headers must remain in row 5 (Description D, Quantity G, Unit H).');
 return sheet;
}
async function downloadDocumentImportTemplate(type){
 const ctx=documentImportContext(type);if(!ctx)return;
 try{
  const response=await fetch('./assets/templates/material-request-template.xlsx');
  if(!response.ok)throw Error('Corporate Excel template unavailable.');
  const w=new ExcelJS.Workbook();await w.xlsx.load(await response.arrayBuffer());
  const s=w.getWorksheet('MATERIAL REQUEST');if(!s)throw Error('Template sheet missing.');
  s.name=SO_EXCEL_DOCUMENT_TYPES[type];s.getCell('C2').value='Smart Effects Limited - '+({request:'Material Request',allocation:'Material Allocation',return:'Material Return'}[type]);
  s.getCell('J2').value='ORDER NO:';
  const project=allProjects.find(p=>Number(p.id)===ctx.project);
  s.getCell('J3').value=project?formatProjectLabel(project.codigo,project.nombre):'PROJECT:';
  s.getCell('J4').value='DATE:';
  s.getCell('G5').value=({request:'QTY Ordered',allocation:'QTY Allocated',return:'QTY Returned'})[type];
  if(type==='return')s.getCell('F5').value='SKU';
  addDocumentImportSkuColumn(s);
  // 300 preformatted item slots; preserve the existing footer and repeated headings.
  const extra=SO_EXCEL_IMPORT_LIMIT-21;
  s.spliceRows(27,0,...Array.from({length:extra},()=>[]));
  for(let i=0;i<extra;i++)copyExcelRowStyle(s,26,27+i);
  for(let row=6;row<6+SO_EXCEL_IMPORT_LIMIT;row++){
   for(const col of ['C','D','E','F','G','H','I','J','K'])s.getCell(col+row).value=null;
   s.getCell('C'+row).value=row-5;s.getCell('K'+row).numFmt='@';
   s.getCell('G'+row).numFmt='0.###';
  }
  s.getCell('E'+(28+extra)).value=null;
  extendDocumentPrintArea(s,31+extra);
  const bytes=await w.xlsx.writeBuffer();
  saveAs(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),SO_EXCEL_DOCUMENT_TYPES[type]+' - TEMPLATE.xlsx');
 }catch(error){alert('Template download failed: '+error.message);}
}
function parseDocumentExcel(sheet,type,materials){
 const skuMap=new Map(),nameMap=new Map();
 for(const m of materials){
  const sku=documentImportKey(m.id_material);if(sku)skuMap.set(sku,m);
  for(const name of new Set([documentImportKey(m.nombre),documentImportKey(m.descripcion)].filter(Boolean))){
   const list=nameMap.get(name)||[];list.push(m);nameMap.set(name,list);
  }
 }
 const lines=[],errors=[],seen=new Set();let ignored=0;
 const returnSku=type==='return'&&documentImportKey(documentImportCell(sheet,'F',5)).includes('sku');
 const skuColumn=documentImportKey(documentImportCell(sheet,'K',5)).includes('sku');
 if(sheet.rowCount>20010)throw Error('Workbook has too many rows.');
 for(let r=6;r<=sheet.rowCount;r++){
  const no=documentImportCell(sheet,'C',r),description=documentImportText(documentImportCell(sheet,'D',r)),
   quantityRaw=documentImportCell(sheet,'G',r),unit=documentImportText(documentImportCell(sheet,'H',r)),
   explicitSku=documentImportText(skuColumn?documentImportCell(sheet,'K',r):''),
   observation=documentImportText(documentImportCell(sheet,'J',r));
  const numbered=/^\d+$/.test(documentImportText(no))&&Number(no)>0;
  const hasQty=documentImportText(quantityRaw)!=='';
  // Legacy Return sheets use F for SKU, but footer/signature cells can also
  // occupy F. Only interpret F as a material code on an actual item row.
  const sku=explicitSku||(returnSku&&(numbered||hasQty)?documentImportText(documentImportCell(sheet,'F',r)):'');
  // Blank pre-numbered slots and signature rows are not item records.
  if(!numbered&&!hasQty&&!sku)continue;
  if(!description&&!sku&&!hasQty)continue;
  const quantity=Number(quantityRaw);
  if(typeof quantityRaw==='boolean'||!hasQty||!Number.isFinite(quantity)||quantity<=0){errors.push({row:r,reason:'Enter a positive quantity.'});continue;}
  let material;
  if(sku){material=skuMap.get(documentImportKey(sku));if(!material){errors.push({row:r,reason:'Unknown SKU: '+sku});continue;}}
  else{
   let candidates=nameMap.get(documentImportKey(description))||[];
   if(unit)candidates=candidates.filter(m=>documentImportKey(m.unidad_medida)===documentImportKey(unit));
   if(candidates.length!==1){errors.push({row:r,reason:(candidates.length?'Ambiguous description; fill SKU: ':'Material not found: ')+description});continue;}
   material=candidates[0];
  }
  if(unit&&documentImportKey(unit)!==documentImportKey(material.unidad_medida)){errors.push({row:r,reason:'Unit mismatch for '+material.id_material+' (catalogue: '+material.unidad_medida+')'});continue;}
  if(sku&&description&&![documentImportKey(material.nombre),documentImportKey(material.descripcion)].includes(documentImportKey(description))){errors.push({row:r,reason:'SKU and description do not match the current catalogue: '+sku});continue;}
  if(seen.has(Number(material.id))){errors.push({row:r,reason:'Repeated material: '+material.id_material+'. Combine quantities in one row.'});continue;}
  seen.add(Number(material.id));
  if(type==='return'&&observation)ignored++;
  lines.push({row:r,material,quantity,observation:type==='return'?'':observation});
 }
 return {lines,errors,ignored,project:documentImportText(documentImportCell(sheet,'J',3)),reference:documentImportText(documentImportCell(sheet,'J',2))};
}
function openDocumentExcelImport(type){
 const ctx=documentImportContext(type);
 if(!ctx||!ctx.project||!workflowProjectAllowed(ctx.project)){alert('Select an authorized project first.');return;}
 documentExcelImport={...ctx,parsed:null,busy:false};
 document.getElementById('so-document-import-title').textContent='Import '+SO_EXCEL_DOCUMENT_TYPES[type]+' Excel';
 document.getElementById('so-document-import-file').value='';
 document.getElementById('so-document-import-mode').value='merge';
 document.getElementById('so-document-import-preview').textContent='';
 document.getElementById('so-document-import-status').textContent='';
 document.getElementById('so-document-import-confirm').disabled=true;
 openModal('so-document-import-modal');
}
function closeDocumentExcelImport(){documentExcelImport=null;closeModal('so-document-import-modal');}
async function readDocumentExcel(input){
 const state=documentExcelImport;if(!state)return;
 const token=(state.readToken||0)+1;state.readToken=token;state.parsed=null;
 const status=document.getElementById('so-document-import-status');
 document.getElementById('so-document-import-confirm').disabled=true;document.getElementById('so-document-import-preview').textContent='';
 const file=input.files[0];if(!file){status.textContent='';return;}
 try{
  if(file.size>20*1024*1024)throw Error('Maximum Excel size: 20 MB.');
  status.textContent='Reading Excel…';
  const w=new ExcelJS.Workbook();await w.xlsx.load(await file.arrayBuffer());
  if(documentExcelImport!==state||state.readToken!==token)return;
  state.parsed=parseDocumentExcel(documentImportWorkbookSheet(w,state.type),state.type,allMaterials);
  status.textContent='';renderDocumentExcelPreview();
 }catch(error){if(documentExcelImport===state&&state.readToken===token)status.textContent=error.message;}
}
function documentImportPlan(state,mode,existing){
 const result=mode==='replace'?[]:existing.map(x=>({...x})),positions=new Map(result.map((x,i)=>[Number(x.material_id),i]));
 for(const line of state.parsed.lines){
  const m=line.material,id=Number(m.id),item=state.type==='request'?{material_id:id,cantidad:line.quantity,notas:line.observation}:{material_id:id,quantity:line.quantity,sku_snapshot:m.id_material,description_snapshot:state.type==='return'?(m.descripcion||m.nombre):m.nombre,unit_snapshot:m.unidad_medida,...(state.type==='allocation'?{observation:line.observation}:{})};
  if(positions.has(id))result[positions.get(id)]=item;else{positions.set(id,result.length);result.push(item);}
 }
 return result;
}
function renderDocumentExcelPreview(){
 const state=documentExcelImport;if(!state?.parsed)return;
 const parsed=state.parsed,mode=document.getElementById('so-document-import-mode').value,existing=documentImportCurrentItems(state.type);
 const plan=documentImportPlan(state,mode,existing),overLimit=plan.length>SO_EXCEL_IMPORT_LIMIT;
 const project=allProjects.find(p=>Number(p.id)===state.project);
 const code=bulkProjectCode(parsed.project),destinationCode=bulkProjectCode(project?.codigo);
 const mismatch=!!(code&&destinationCode&&code!==destinationCode);
 const body=parsed.lines.slice(0,30).map(l=>'<tr><td>'+l.row+'</td><td>'+wfEscape(l.material.id_material)+'</td><td>'+wfEscape(l.material.nombre)+'</td><td>'+wfEscape(l.quantity)+'</td><td>'+wfEscape(l.material.unidad_medida)+'</td></tr>').join('');
 document.getElementById('so-document-import-preview').innerHTML='<p><strong>'+parsed.lines.length+'</strong> valid rows · '+parsed.errors.length+' errors · '+plan.length+' final document lines</p><p>Excel project: '+wfEscape(parsed.project||'Not specified')+'<br>Excel reference: '+wfEscape(parsed.reference||'Not specified')+'<br>Destination: '+wfEscape(formatProjectLabel(project?.codigo,project?.nombre))+'</p>'+(mismatch?'<p class="wf-alert">The source Excel has a different project code. Only proceed if you intend to reuse its materials in this project.</p>':'')+'<p>The form retains its selected project, date, receiver and workflow. Supplier and delivered quantities are not imported.</p>'+(parsed.ignored?'<p class="wf-alert">Return observations are not supported and will not be imported.</p>':'')+(overLimit?'<p class="wf-alert">Maximum '+SO_EXCEL_IMPORT_LIMIT+' lines per document. Split the Excel into separate documents.</p>':'')+'<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Excel row</th><th>SKU</th><th>Description</th><th>Qty</th><th>Unit</th></tr></thead><tbody>'+body+'</tbody></table></div><p>First 30 valid rows shown.</p>'+parsed.errors.slice(0,30).map(e=>'<p class="wf-alert">Row '+e.row+': '+wfEscape(e.reason)+'</p>').join('');
 document.getElementById('so-document-import-confirm').disabled=!parsed.lines.length||!!parsed.errors.length||overLimit||!documentImportMatchesContext(state);
}
function applyDocumentExcel(){
 const state=documentExcelImport,button=document.getElementById('so-document-import-confirm');
 if(!state?.parsed||button.disabled||!documentImportMatchesContext(state)||!canCreateOrder())return;
 const mode=document.getElementById('so-document-import-mode').value;
 const plan=documentImportPlan(state,mode,documentImportCurrentItems(state.type));
 if(plan.length>SO_EXCEL_IMPORT_LIMIT||state.parsed.errors.length)return;
 const project=allProjects.find(p=>Number(p.id)===state.project);
 if(!confirm((mode==='replace'?'Replace all selected lines with ':'Merge ')+state.parsed.lines.length+' Excel rows in '+formatProjectLabel(project?.codigo,project?.nombre)+'? No new document will be issued yet.'))return;
 if(state.type==='request'){orderItems=plan;saveOrderDraft();renderSelectedOrderItems();renderNewOrderMaterials();}
 else if(state.type==='allocation'){soAllocation.items=plan;renderAllocationLines();filterAllocationMaterials();}
 else{mrState.items=plan;renderReturnItems();returnDraftChanged();}
 closeDocumentExcelImport();
}
