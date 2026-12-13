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
function documentSkuKey(v){return documentImportText(v).toUpperCase();}
// Count aliases are equivalent at a factor of one. Never convert packages,
// lengths, weights or other physical units automatically.
const SO_COUNT_UNIT_ALIASES=new Set(['no','nos','number','numbers','pc','pcs','piece','pieces','unit','units','each','ea']);
function documentUnitKey(value){
 const key=documentImportKey(value);
 return SO_COUNT_UNIT_ALIASES.has(key.replace(/\.$/,''))?'unit':key;
}
function documentUnitsMatch(a,b){return documentUnitKey(a)===documentUnitKey(b);}
function documentNewUnit(value){return documentUnitKey(value)==='unit'?'unit':documentImportText(value);}
function generatedImportSku(name,unit){
 // Stable internal identifier for older workbooks that lack the original code.
 let h=14695981039346656037n;
 for(const c of documentImportKey(name)+'\u001f'+documentUnitKey(unit)){h^=BigInt(c.codePointAt(0));h=BigInt.asUintN(64,h*1099511628211n);}
 return 'IMP-'+h.toString(16).toUpperCase().padStart(16,'0');
}
function importCategoryOptions(){
 return allCategories.map(c=>'<option value="'+Number(c.id)+'" '+(c.nombre==='Materials'?'selected':'')+'>'+wfEscape(c.nombre)+'</option>').join('');
}
function updateImportedCatalogue(materials){
 const map=new Map(allMaterials.map(m=>[Number(m.id),m]));
 for(const m of materials)map.set(Number(m.id),m);
 allMaterials=[...map.values()].sort((a,b)=>String(a.nombre).localeCompare(String(b.nombre)));
}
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
 const corporate=workbook.worksheets.filter(s=>Object.values(SO_EXCEL_DOCUMENT_TYPES).includes(documentImportText(s.name).toUpperCase()));
 const sheet=corporate.find(s=>documentImportText(s.name).toUpperCase()===expected)||(corporate.length===1?corporate[0]:null);
 if(!sheet)throw Error('Use a corporate Material Request, Return or Allocation worksheet. Project Transactions use a separate importer.');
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
  // All three documents use the same corporate columns C:J; K is SKU.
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
  const sku=documentSkuKey(m.id_material);if(sku)skuMap.set(sku,m);
  for(const name of new Set([documentImportKey(m.nombre),documentImportKey(m.descripcion)].filter(Boolean))){
   const list=nameMap.get(name)||[];list.push(m);nameMap.set(name,list);
  }
 }
 const lines=[],errors=[],seen=new Set();let ignored=0;
 const returnSku=documentImportKey(documentImportCell(sheet,'F',5)).includes('sku');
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
  let material, generated=false;
  if(sku){material=skuMap.get(documentSkuKey(sku));}
  else{
   const named=nameMap.get(documentImportKey(description))||[];
   const candidates=unit?named.filter(m=>documentUnitsMatch(m.unidad_medida,unit)):named;
   if(candidates.length>1){errors.push({row:r,reason:'Ambiguous description; fill SKU: '+description});continue;}
   if(named.length&&!candidates.length){errors.push({row:r,reason:'Unit mismatch for '+description+' (Excel: '+unit+'; catalogue: '+[...new Set(named.map(m=>m.unidad_medida))].join(', ')+'). Check the unit.'});continue;}
   material=candidates[0];
  }
  if(!material){
   if(!description||!unit||documentImportKey(unit)==='unspecified'){errors.push({row:r,reason:'New material requires description and a known unit.'});continue;}
   if(description.length>2000||unit.length>50||sku.length>150){errors.push({row:r,reason:'Material details exceed the allowed length.'});continue;}
   const newSku=documentSkuKey(sku)||generatedImportSku(description,unit);
   generated=!sku;
   material=skuMap.get(newSku)||{id:null,id_material:newSku,nombre:description,descripcion:description,unidad_medida:documentNewUnit(unit)};
  }
  if(unit&&!documentUnitsMatch(unit,material.unidad_medida)){errors.push({row:r,reason:'Unit mismatch for '+material.id_material+' (Excel: '+unit+'; catalogue: '+material.unidad_medida+')'});continue;}
  if(description&&![documentImportKey(material.nombre),documentImportKey(material.descripcion)].includes(documentImportKey(description))){errors.push({row:r,reason:'SKU and description do not match the current catalogue: '+sku});continue;}
  const itemKey=documentSkuKey(material.id_material);
  if(seen.has(itemKey)){errors.push({row:r,reason:'Repeated material: '+material.id_material+'. Combine quantities in one row.'});continue;}
  seen.add(itemKey);
  if(type==='return'&&observation)ignored++;
  lines.push({row:r,material,quantity,isNew:material.id===null,generated,sourceUnit:unit,observation:type==='return'?'':observation});
 }
 return {lines,errors,ignored,project:documentImportText(documentImportCell(sheet,'J',3)),reference:documentImportText(documentImportCell(sheet,'J',2)),sourceType:documentImportText(sheet.name)};
}
function openDocumentExcelImport(type){
 const ctx=documentImportContext(type);
 if(!ctx||!ctx.project||!workflowProjectAllowed(ctx.project)){alert('Select an authorized project first.');return;}
 documentExcelImport={...ctx,parsed:null,busy:false};
 document.getElementById('so-document-import-title').textContent='Import '+SO_EXCEL_DOCUMENT_TYPES[type]+' Excel';
 document.getElementById('so-document-import-file').value='';
 document.getElementById('so-document-import-mode').value='merge';
 document.getElementById('so-document-import-category').innerHTML=importCategoryOptions();
 document.getElementById('so-document-import-new-options').hidden=true;
 document.getElementById('so-document-import-preview').textContent='';
 document.getElementById('so-document-import-status').textContent='';
 document.getElementById('so-document-import-confirm').disabled=true;
 openModal('so-document-import-modal');
}
function closeDocumentExcelImport(){if(documentExcelImport?.busy)return;documentExcelImport=null;closeModal('so-document-import-modal');}
async function readDocumentExcel(input){
 const state=documentExcelImport;if(!state||state.busy)return;
 const token=(state.readToken||0)+1;state.readToken=token;state.parsed=null;
 const status=document.getElementById('so-document-import-status');
 document.getElementById('so-document-import-confirm').disabled=true;document.getElementById('so-document-import-preview').textContent='';document.getElementById('so-document-import-new-options').hidden=true;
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
  const m=line.material,id=m.id==null?'new:'+documentSkuKey(m.id_material):Number(m.id),item=state.type==='request'?{material_id:id,cantidad:line.quantity,notas:line.observation}:{material_id:id,quantity:line.quantity,sku_snapshot:m.id_material,description_snapshot:state.type==='return'?(m.descripcion||m.nombre):m.nombre,unit_snapshot:m.unidad_medida,...(state.type==='allocation'?{observation:line.observation}:{})};
  if(positions.has(id))result[positions.get(id)]=item;else{positions.set(id,result.length);result.push(item);}
 }
 return result;
}
function renderDocumentExcelPreview(){
 const state=documentExcelImport;if(!state?.parsed)return;
 const parsed=state.parsed,mode=document.getElementById('so-document-import-mode').value,existing=documentImportCurrentItems(state.type);
 const plan=documentImportPlan(state,mode,existing),overLimit=plan.length>SO_EXCEL_IMPORT_LIMIT;
 const newLines=parsed.lines.filter(l=>l.isNew),category=document.getElementById('so-document-import-category');
 document.getElementById('so-document-import-new-options').hidden=!newLines.length;
 const project=allProjects.find(p=>Number(p.id)===state.project);
 const code=bulkProjectCode(parsed.project),destinationCode=bulkProjectCode(project?.codigo);
 const mismatch=!!(code&&destinationCode&&code!==destinationCode);
 const normalized=parsed.lines.filter(l=>l.sourceUnit&&documentImportKey(l.sourceUnit)!==documentImportKey(l.material.unidad_medida)&&documentUnitsMatch(l.sourceUnit,l.material.unidad_medida)).length;
 const errors=parsed.errors.length?'<div role="alert"><strong>Correct the following Excel rows before importing:</strong>'+parsed.errors.slice(0,30).map(e=>'<p class="wf-alert">Row '+e.row+': '+wfEscape(e.reason)+'</p>').join('')+'</div>':'';
 const body=parsed.lines.slice(0,30).map(l=>'<tr><td>'+l.row+'</td><td>'+wfEscape(l.material.id_material)+'</td><td>'+wfEscape(l.material.nombre)+'</td><td>'+wfEscape(l.quantity)+'</td><td>'+wfEscape(l.material.unidad_medida)+'</td><td>'+(l.isNew?'<span class="so-import-new">'+(l.generated?'New · internal SKU':'New')+'</span>':'Existing')+'</td></tr>').join('');
 document.getElementById('so-document-import-preview').innerHTML='<p><strong>'+parsed.lines.length+'</strong> valid rows · '+parsed.errors.length+' errors · '+plan.length+' final document lines · '+newLines.length+' new materials</p>'+errors+(normalized?'<p>'+normalized+' rows matched equivalent count units. Catalogue units are retained; quantities are unchanged.</p>':'')+'<p>Excel project: '+wfEscape(parsed.project||'Not specified')+'<br>Source worksheet: '+wfEscape(parsed.sourceType||'Corporate document')+'<br>Excel reference: '+wfEscape(parsed.reference||'Not specified')+'<br>Destination: '+wfEscape(formatProjectLabel(project?.codigo,project?.nombre))+'</p>'+(mismatch?'<p class="wf-alert">The source Excel has a different project code. Only proceed if you intend to reuse its materials in this project.</p>':'')+'<p>The form retains its selected project, date, receiver and workflow. Supplier and delivered quantities are not imported.</p>'+(parsed.ignored?'<p class="wf-alert">Return observations are not supported and will not be imported.</p>':'')+(overLimit?'<p class="wf-alert">Maximum '+SO_EXCEL_IMPORT_LIMIT+' lines per document. Split the Excel into separate documents.</p>':'')+'<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Excel row</th><th>SKU</th><th>Description</th><th>Qty</th><th>Unit</th><th>Catalogue</th></tr></thead><tbody>'+body+'</tbody></table></div><p>First 30 valid rows shown.</p>';
 document.getElementById('so-document-import-confirm').disabled=!parsed.lines.length||!!parsed.errors.length||overLimit||state.busy||(newLines.length&&!Number(category.value))||!documentImportMatchesContext(state);
}
async function applyDocumentExcel(){
 const state=documentExcelImport,button=document.getElementById('so-document-import-confirm'),status=document.getElementById('so-document-import-status');
 if(!state?.parsed||state.busy||button.disabled||!documentImportMatchesContext(state)||!canCreateOrder())return;
 const mode=document.getElementById('so-document-import-mode').value;
 let plan=documentImportPlan(state,mode,documentImportCurrentItems(state.type));
 if(plan.length>SO_EXCEL_IMPORT_LIMIT||state.parsed.errors.length)return;
 const project=allProjects.find(p=>Number(p.id)===state.project),newLines=state.parsed.lines.filter(l=>l.isNew);
 const category=Number(document.getElementById('so-document-import-category').value);
 if(newLines.length&&!category)return;
 if(!confirm((mode==='replace'?'Replace all selected lines with ':'Merge ')+state.parsed.lines.length+' Excel rows in '+formatProjectLabel(project?.codigo,project?.nombre)+'? '+newLines.length+' new catalogue items will be created with zero stock. No new document will be issued yet.'))return;
 const controls=['so-document-import-file','so-document-import-mode','so-document-import-category','so-document-import-confirm'].map(id=>document.getElementById(id));
 state.busy=true;controls.forEach(e=>e.disabled=true);
 try{
  if(newLines.length){
   status.textContent='Creating new catalogue materials…';
   const {data,error}=await sb.rpc('ensure_document_import_materials',{p_project:state.project,p_category:category,p_rows:newLines.map(l=>({sku:l.material.id_material,name:l.material.nombre,unit:l.material.unidad_medida}))});
   if(error)throw error;
   const bySku=new Map((data||[]).map(m=>[documentSkuKey(m.id_material),m]));
   if(newLines.some(l=>!bySku.has(documentSkuKey(l.material.id_material))))throw Error('Not all materials were resolved. Reopen the import and retry.');
   updateImportedCatalogue(data);
   for(const l of newLines){l.material=bySku.get(documentSkuKey(l.material.id_material));l.isNew=false;}
   if(!documentImportMatchesContext(state))throw Error('Materials were saved, but the original document is no longer open.');
   plan=documentImportPlan(state,mode,documentImportCurrentItems(state.type));
  }
  if(plan.length>SO_EXCEL_IMPORT_LIMIT)throw Error('Document line limit exceeded.');
  if(state.type==='request'){orderItems=plan;saveOrderDraft();renderSelectedOrderItems();renderNewOrderMaterials();}
  else if(state.type==='allocation'){soAllocation.items=plan;renderAllocationLines();filterAllocationMaterials();}
  else{mrState.items=plan;renderReturnItems();returnDraftChanged();}
  state.busy=false;closeDocumentExcelImport();
 }catch(error){status.textContent=error.message||String(error);}
 finally{state.busy=false;controls.forEach(e=>e.disabled=false);if(documentExcelImport===state)renderDocumentExcelPreview();}
}
