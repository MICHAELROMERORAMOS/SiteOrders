'use strict';
const BULK_STOCK=['Material Name','Description','Category','Unit'];
const BULK_HISTORY=['SKU','Description','Unit','Quantity','Transaction Date','Document Reference','Company','Source Account','Remarks'];
const BULK_SAGE=['Company.Name','InvoiceItem.ProductAccountReference','InvoiceItem.Description','Invoice.Number','Invoice.Date','Invoice.AccountName','InvoiceItem.Quantity'];
let bulkState=null,historyOffset=0,historyVersion=0,historySearchTimer=null;
const bulkText=v=>String(v??'').trim();
const bulkSku=v=>bulkText(v).toUpperCase();
function bulkNameKey(v){return bulkText(v).toLowerCase().replace(/\s+/g,' ');}
function bulkStockPlan(rows,materials,categories){
 const bySku=new Map(),byName=new Map(),cats=new Set(categories.map(c=>bulkNameKey(c.nombre))),seen=new Set(),names=new Set(),errors=[],entries=[];
 for(const m of materials){if(bulkSku(m.id_material))bySku.set(bulkSku(m.id_material),m);const k=bulkNameKey(m.nombre);const group=byName.get(k)||[];group.push(m);byName.set(k,group);}
 for(const r of rows){
  const k=bulkNameKey(r.name),named=byName.get(k)||[];let m=r.sku?bySku.get(r.sku):null,reason='';
  if(!cats.has(bulkNameKey(r.category)))reason='Unknown category: '+r.category;
  if(!m&&!reason){
   if(named.length>1)reason='Ambiguous material name; enter the existing SKU';
   else if(named.length===1){m=named[0];if(r.sku&&bulkSku(m.id_material)!==r.sku)reason='Name already exists with another SKU: '+m.id_material;}
  }
  if(m&&!reason&&!documentUnitsMatch(r.unit,m.unidad_medida))reason='Unit mismatch (Excel: '+r.unit+'; catalogue: '+m.unidad_medida+')';
  const id=m?'id:'+m.id:'name:'+k;
  if(!reason&&(seen.has(id)||names.has(k)))reason='Repeated material; consolidate rows';
  if(reason){errors.push({row:r.row,reason});continue;}
  seen.add(id);names.add(k);entries.push({row:r.row,sku:m?.id_material||r.sku||'Auto-generated',isNew:!m,stock:r.stock,unit:m?.unidad_medida||r.unit});
 }
 return {errors,entries,newCount:entries.filter(e=>e.isNew).length};
}
function bulkProjectCode(v){const m=bulkText(v).toUpperCase().match(/^C?(\d{2})[._-](\d{1,3})(?:\b|$)/);return m?'C'+m[1]+'_'+m[2].padStart(2,'0'):'';}
function bulkAccountGroup(r){return r.source==='sage'?(bulkProjectCode(r.source_account)||r.source_account):r.source_account;}
function bulkDate(v){
 if(v instanceof Date&&!isNaN(v))return v.toISOString().slice(0,10);
 if(typeof v==='number'&&v>0&&v<2958466)return new Date(Date.UTC(1899,11,30)+v*86400000).toISOString().slice(0,10);
 const s=bulkText(v);if(/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s)return s;
 const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(m)return bulkDate(m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'));return '';
}
function bulkCell(cell){const v=cell.value;if(v&&typeof v==='object'&&!(v instanceof Date)){if('result'in v)return v.result;return cell.text;}return v;}
function bulkReadSheet(sheet,mode){
 let header=0,columns={},sage=false;
 for(let r=1;r<=Math.min(10,sheet.rowCount);r++){
  const map={};sheet.getRow(r).eachCell((c,i)=>map[bulkText(c.text).toLowerCase()]=i);
  const required=mode==='stock'?BULK_STOCK:BULK_HISTORY.filter(x=>['SKU','Description','Quantity','Transaction Date','Document Reference'].includes(x));
  if(mode==='history'&&BULK_SAGE.every(h=>map[h.toLowerCase()])){header=r;columns=map;sage=true;break;}
  if(required.every(h=>map[h.toLowerCase()])){header=r;columns=map;break;}
 }
 if(!header)throw Error('Headers not recognized. Download the matching template.');
 const rows=[],excluded=[],errors=[],seen=new Set(),occ=new Map();
 for(let r=header+1;r<=sheet.rowCount;r++){
  const row=sheet.getRow(r);if(!row.hasValues)continue;
  const get=k=>columns[k.toLowerCase()]?bulkCell(row.getCell(columns[k.toLowerCase()])):null;
  const sku=bulkSku(get(sage?'InvoiceItem.ProductAccountReference':'SKU'));
  if(mode==='stock'){
   const raw=get('Stock Quantity'),minRaw=get('Minimum Stock'),name=bulkText(get('Material Name')),category=bulkText(get('Category')),unit=bulkText(get('Unit')),description=bulkText(get('Description'));
   const q=bulkText(raw)===''?null:Number(raw),minimum=bulkText(minRaw)===''?null:Number(minRaw);
   if(!name&&!sku&&!category&&!unit&&!description&&q===null&&minimum===null)continue;
   if(!name||!category||!unit||name.length>2000||unit.length>50||sku.length>150||typeof raw==='boolean'||typeof minRaw==='boolean'||(q!==null&&(!Number.isFinite(q)||q<0))||(minimum!==null&&(!Number.isFinite(minimum)||minimum<0))){errors.push({row:r,reason:'Material name, category and unit are required. Optional quantities must be non-negative numbers.'});continue;}
   const key=sku?'sku:'+sku:'name:'+bulkNameKey(name);
   if(seen.has(key)){errors.push({row:r,reason:'Repeated material in Excel'});continue;}seen.add(key);
   rows.push({row:r,sku,name,description,category,unit,stock:q,minimum,alternatives:bulkText(get('Alternative SKUs')),remarks:bulkText(get('Remarks'))});continue;
  }
  if(['LAB1','LAB2','...',''].includes(sku)){excluded.push({row:r,reason:'Labour or missing material SKU'});continue;}
  const quantity=Number(get(sage?'InvoiceItem.Quantity':'Quantity')),date=bulkDate(get(sage?'Invoice.Date':'Transaction Date')),reference=bulkText(get(sage?'Invoice.Number':'Document Reference')),description=bulkText(get(sage?'InvoiceItem.Description':'Description'));
  if(!Number.isFinite(quantity)||quantity===0||!date||!reference||!description){errors.push({row:r,reason:'Missing description/reference/date or invalid quantity'});continue;}
  const x={row:r,source:sage?'sage':'template',company:bulkText(get(sage?'Company.Name':'Company')),source_account:bulkText(get(sage?'Invoice.AccountName':'Source Account')),reference,transaction_date:date,sku,description,unit:sage?'':bulkText(get('Unit')),quantity,remarks:sage?'':bulkText(get('Remarks'))};
  const key=JSON.stringify([x.source,x.company.toLowerCase(),x.source_account.toLowerCase(),reference,date,sku,description,quantity,x.remarks]);x.occurrence=(occ.get(key)||0)+1;occ.set(key,x.occurrence);rows.push(x);
 }
 return {rows,excluded,errors,sage};
}
function bulkProjectOptions(){return allProjects.filter(p=>workflowProjectAllowed(p.id)).map(p=>'<option value="'+Number(p.id)+'">'+wfEscape(formatProjectLabel(p.codigo,p.nombre))+'</option>').join('');}
function openBulkMaterials(mode){
 if(!isAdminRole()){alert('Administrator access required.');return;}
 if(bulkState?.busy)return;
 bulkState={mode,parsed:null,key:null,busy:false};
 openWorkflowDialog(mode==='stock'?'Import Stock Inventory':'Import Project Materials','<p style="margin-bottom:12px">'+(mode==='stock'?'Only Material Name, Description, Category and Unit columns are needed (Description may be blank). SKU is generated for new materials; blank quantities preserve existing stock and new items start at zero. Older templates with optional SKU and stock columns are also accepted.':'Import Sage transactions or the project template. No stock or document sequence changes.')+'</p><button class="btn btn-secondary" onclick="downloadBulkTemplate()">Download Excel Template</button><div class="form-group" style="margin-top:12px"><label class="form-label">Excel file (.xlsx)</label><input id="bulk-file" type="file" accept=".xlsx" class="form-input" onchange="readBulkFile(this)"></div>'+(mode==='history'?'<div class="form-group"><label class="form-label">Source project/account (one group at a time)</label><select class="form-input" id="bulk-account" onchange="renderBulkPreview()"></select></div><div class="form-group"><label class="form-label">Destination project (confirm manually)</label><select class="form-input" id="bulk-project" onchange="renderBulkPreview()"><option value="">Select project</option>'+bulkProjectOptions()+'</select></div>':'')+(mode==='history'?'<div class="so-import-options"><div><label class="form-label">New material category</label><select id="bulk-new-category" class="form-input" onchange="renderBulkPreview()">'+importCategoryOptions()+'</select></div><div><label class="form-label">Unit if missing in Excel</label><input id="bulk-missing-unit" class="form-input" maxlength="50" value="Unspecified" list="units-datalist" oninput="renderBulkPreview()"></div></div>':'')+'<div id="bulk-preview"></div><div id="bulk-status" aria-live="polite"></div>','<button class="btn btn-secondary" onclick="closeModal(\'modal-workflow-v2\')">Close</button><button class="btn btn-primary" id="bulk-commit" onclick="commitBulkMaterials()" disabled>Confirm Import</button>');
}
async function downloadBulkTemplate(){
 const stock=bulkState?.mode==='stock',headers=stock?BULK_STOCK:BULK_HISTORY;
 const w=new ExcelJS.Workbook(),s=w.addWorksheet(stock?'Stock Inventory':'Project Transactions');
 s.columns=headers.map(h=>({header:h,width:h==='Description'?45:h.includes('Quantity')||h.includes('Stock')?18:24}));
 s.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};s.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF217346'}};s.views=[{state:'frozen',ySplit:1}];s.getColumn(1).numFmt='@';
 if(stock){s.getColumn(2).width=48;s.getColumn(3).width=32;s.getColumn(4).width=18;const categories=allCategories.map(c=>c.nombre).join(',');if(categories&&categories.length<250&&!categories.includes('"'))for(let i=2;i<=2001;i++)s.getCell('C'+i).dataValidation={type:'list',allowBlank:false,formulae:['"'+categories+'"'],showErrorMessage:true,error:'Select an existing category.'};}
 if(!stock){s.getColumn(5).numFmt='yyyy-mm-dd';s.getColumn(6).numFmt='@';}
 const b=await w.xlsx.writeBuffer();saveAs(new Blob([b],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),stock?'SiteOrders_Stock_Inventory.xlsx':'SiteOrders_Project_Transactions.xlsx');
}
async function readBulkFile(input){
 const state=bulkState;if(!state||state.busy)return;state.parsed=null;document.getElementById('bulk-commit').disabled=true;const status=document.getElementById('bulk-status');status.textContent='Reading Excel…';
 const token=(state.readToken||0)+1;state.readToken=token;
 try{
  const file=input.files[0];if(!file)return;if(file.size>20*1024*1024)throw Error('Maximum file size: 20 MB');
  const bytes=await file.arrayBuffer(),w=new ExcelJS.Workbook();await w.xlsx.load(bytes);
  if(w.worksheets[0].rowCount>20002)throw Error('Maximum 20,000 transaction rows');
  const parsed=bulkReadSheet(w.worksheets[0],state.mode);
  const digest=await crypto.subtle.digest('SHA-256',bytes);if(bulkState!==state||state.readToken!==token||!status.isConnected)return;
  state.key=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');state.parsed=parsed;
  if(state.mode==='history'){const groups=[...new Set(parsed.rows.map(bulkAccountGroup))];document.getElementById('bulk-account').innerHTML=groups.map(g=>'<option value="'+wfEscape(g)+'">'+wfEscape(g||'(No source account)')+' ('+parsed.rows.filter(r=>bulkAccountGroup(r)===g).length+')</option>').join('');document.getElementById('bulk-project').value='';}
  status.textContent='';renderBulkPreview();
 }catch(e){if(state.readToken===token)status.textContent=e.message;}
}
function bulkSelected(){if(!bulkState?.parsed)return [];return bulkState.mode==='stock'?bulkState.parsed.rows:bulkState.parsed.rows.filter(r=>bulkAccountGroup(r)===document.getElementById('bulk-account').value);}
function renderBulkPreview(){
 const state=bulkState;if(!state?.parsed||!document.getElementById('bulk-preview'))return;const p=state.parsed,rows=bulkSelected(),stock=state.mode==='stock';
 const catalogue=new Map(allMaterials.map(m=>[bulkSku(m.id_material),m]));
 const plan=stock?bulkStockPlan(rows,allMaterials,allCategories):null;
 const extra=plan?.errors||[];
 const entries=new Map((plan?.entries||[]).map(e=>[e.row,e]));
 const unknown=stock?plan.newCount:new Set(rows.filter(r=>!catalogue.has(r.sku)).map(r=>r.sku)).size;
 const missingUnit=!stock?new Set(rows.filter(r=>!catalogue.has(r.sku)&&!r.unit).map(r=>r.sku)).size:0;
 const newCategory=stock?true:Number(document.getElementById('bulk-new-category').value),fallbackUnit=stock?'':bulkText(document.getElementById('bulk-missing-unit').value);
 const issues=p.errors.length+extra.length;
 const project=stock?true:Number(document.getElementById('bulk-project').value);
 const sourceCode=!stock&&p.sage?bulkProjectCode(document.getElementById('bulk-account').value):'';
 const matching=sourceCode?allProjects.filter(x=>bulkProjectCode(x.codigo)===sourceCode):[];
 const mismatch=!!(sourceCode&&project&&bulkProjectCode(allProjects.find(x=>Number(x.id)===project)?.codigo)!==sourceCode);
 const warning=mismatch?'Selected project code does not match the Sage source.':matching.length>1?'Multiple SiteOrders projects match this Sage code. Confirm the correct destination.':'';
 const preview=document.getElementById('bulk-preview');preview.innerHTML=(warning?'<p class="wf-alert">'+wfEscape(warning)+'</p>':'')+'<p><strong>'+rows.length+'</strong> selected rows · '+unknown+' new catalogue SKUs · '+p.excluded.length+' excluded · '+issues+' errors</p><p>'+ (stock?'Existing material details and stock are retained unless a stock quantity is explicitly provided. New materials start at zero unless a quantity is supplied.':'New SKUs are created with zero stock. '+missingUnit+' new SKUs lack an explicit unit and will use '+wfEscape(fallbackUnit||'the selected fallback')+'. Unspecified means the unit is not known.')+'</p><div class="table-wrap" style="max-height:300px;overflow:auto"><table><thead><tr><th>Row</th><th>SKU</th><th>Description</th><th>Qty</th></tr></thead><tbody>'+rows.slice(0,30).map(r=>'<tr><td>'+r.row+'</td><td>'+wfEscape(stock?(entries.get(r.row)?.sku||r.sku||'Review'):r.sku)+'</td><td>'+wfEscape(r.name||r.description)+'</td><td>'+wfEscape(stock?(r.stock===null?'—':r.stock):r.quantity)+'</td></tr>').join('')+'</tbody></table></div><p>Preview: first 30 rows.</p>'+p.errors.slice(0,10).map(e=>'<p>Row '+e.row+': '+wfEscape(e.reason)+'</p>').join('')+extra.slice(0,10).map(e=>'<p>Row '+e.row+': '+wfEscape(e.reason)+'</p>').join('')+p.excluded.slice(0,10).map(e=>'<p>Excluded row '+e.row+': '+wfEscape(e.reason)+'</p>').join('');
 document.getElementById('bulk-commit').disabled=state.busy||!rows.length||!!issues||!project||mismatch||(!stock&&(!newCategory||!fallbackUnit));
}
async function commitBulkMaterials(){
 const state=bulkState,button=document.getElementById('bulk-commit'),status=document.getElementById('bulk-status');if(!state||state.busy||button.disabled||!isAdminRole())return;
 const rows=bulkSelected().map(({row,...r})=>r),stock=state.mode==='stock',project=stock?null:Number(document.getElementById('bulk-project').value);
 const destination=stock?'warehouse stock':allProjects.find(p=>Number(p.id)===project)?.nombre;
 const newCategory=stock?null:Number(document.getElementById('bulk-new-category').value),missingUnit=stock?null:bulkText(document.getElementById('bulk-missing-unit').value);
 if(!confirm('Import '+rows.length+' rows into '+destination+(stock?'':' from '+document.getElementById('bulk-account').value)+'? '+(stock?'New items will be created. Only explicitly supplied stock quantities replace existing stock.':'New catalogue items will be created with zero stock; historical quantities do not change stock.')))return;
 state.busy=true;button.disabled=true;const controls=['bulk-file','bulk-account','bulk-project','bulk-new-category','bulk-missing-unit'].map(id=>document.getElementById(id)).filter(Boolean);controls.forEach(e=>e.disabled=true);
 let inserted=0,skipped=0,created=0,retained=0;
 try{
  for(let i=0;i<rows.length;i+=250){
   const part=rows.slice(i,i+250),args=stock?{p_file_key:state.key,p_batch:Math.floor(i/250),p_rows:part}:{p_project:project,p_rows:part,p_category:newCategory,p_missing_unit:missingUnit};
   const {data,error}=await sb.rpc(stock?'import_inventory_catalogue':'import_project_history_with_catalog',args);if(error)throw error;
   inserted+=data.inserted??data.updated??0;created+=data.created||0;retained+=data.retained||0;skipped+=data.skipped||0;status.textContent='Processed '+Math.min(i+250,rows.length)+' / '+rows.length+' · '+(stock?created+' created · '+inserted+' stock updated · '+retained+' existing retained':inserted+' applied')+' · '+skipped+' skipped';
  }
  status.textContent='Import complete: '+(stock?created+' created, '+inserted+' stock updated, '+retained+' existing retained':inserted+' applied')+', '+skipped+' already imported.';await loadMaterials();
 }catch(e){status.textContent='Import stopped: '+e.message+'. '+(inserted+created+retained)+' processed. Retry the same file/group to resume.';}
 finally{state.busy=false;controls.forEach(e=>e.disabled=false);if(bulkState===state&&status.isConnected)renderBulkPreview();}
}
function openHistoricalMaterials(){
 if(!isAdminRole()&&!isSupervisorRole()&&!isStoreRole())return;
 if(currentPage!=='project-documents')return;
 historyOffset=0;historyVersion++;soDocRequest++;
 setProjectDocumentsPage('Historical Transactions','Imported accounting/transaction records, not confirmed physical deliveries.','<div class="so-doc-filters"><select id="history-project" class="form-input" onchange="loadHistoricalMaterials(true)"><option value="">Select project</option>'+bulkProjectOptions()+'</select><input id="history-sku" class="form-input" placeholder="Search SKU or description" maxlength="100" oninput="scheduleHistorySearch()" onkeydown="if(event.key===\'Enter\'){clearTimeout(historySearchTimer);loadHistoricalMaterials(true);}"><select id="history-mode" class="form-input" onchange="loadHistoricalMaterials(true)"><option value="transactions">Transactions</option><option value="summary">Net quantities by SKU</option></select></div><div id="history-result"></div>','<button class="btn btn-secondary" onclick="openProjectDocuments()">Back to Project Documents</button>');
 const el=document.getElementById('history-project');el.value=soDocumentProject;if(el.value)loadHistoricalMaterials();
}
function scheduleHistorySearch(){
 clearTimeout(historySearchTimer);historyVersion++;
 historySearchTimer=setTimeout(()=>{if(currentPage==='project-documents'&&document.getElementById('history-result'))loadHistoricalMaterials(true);},350);
}
// Quoted PostgREST filter value; escape SQL LIKE wildcards and quoted-filter grammar.
function historySearchFilter(value){
 const term=bulkText(value).slice(0,100).replace(/[\u0000-\u001f]/g,'');if(!term)return '';
 const pattern='%'+term.replace(/[\\%_]/g,c=>'\\'+c)+'%';
 const quoted='"'+pattern.replace(/[\\"]/g,c=>'\\'+c)+'"';
 return 'sku.ilike.'+quoted+',description.ilike.'+quoted;
}
async function loadHistoricalMaterials(reset=false){
 clearTimeout(historySearchTimer);if(reset)historyOffset=0;const version=++historyVersion,project=Number(document.getElementById('history-project').value),term=document.getElementById('history-sku').value,el=document.getElementById('history-result');if(!project){el.textContent='Select project';return;}
 el.textContent='Loading transactions…';
 const summary=document.getElementById('history-mode').value==='summary';
 let q=sb.from(summary?'project_material_history_summary':'project_material_history').select(summary?'sku,description,unit,positive_quantity,negative_quantity,net_quantity':'id,transaction_date,reference,company,sku,description,quantity,unit').eq('project_id',project);const filter=historySearchFilter(term);if(filter)q=q.or(filter);
 q=summary?q.order('sku').order('unit',{nullsFirst:true}):q.order('transaction_date',{ascending:false}).order('id',{ascending:false});
 const {data,error}=await q.range(historyOffset,historyOffset+25);
 if(!el.isConnected||version!==historyVersion||currentPage!=='project-documents')return;if(error){el.textContent=error.message;return;}
 if(!data.length){el.innerHTML='<div class="empty-state"><div class="empty-text">No matching transactions.</div></div>'+(historyOffset?'<button class="btn btn-secondary" onclick="loadHistoricalMaterials(true)">First page</button>':'');return;}
 el.innerHTML='<div class="table-wrap"><table><thead><tr>'+(summary?['SKU','Description','Unit','Positive','Negative','Net']:['Date','Ref.','Company','SKU','Description','Qty','Unit']).map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+data.slice(0,25).map(r=>'<tr>'+(summary?[r.sku,r.description,r.unit||'—',r.positive_quantity,r.negative_quantity,r.net_quantity]:[r.transaction_date,r.reference,r.company,r.sku,r.description,r.quantity,r.unit||'—']).map(v=>'<td>'+wfEscape(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><div class="so-doc-pager"><button class="btn btn-secondary" '+(historyOffset?'':'disabled')+' onclick="historyOffset=Math.max(0,historyOffset-25);loadHistoricalMaterials()">Previous</button><span>Page '+(historyOffset/25+1)+'</span><button class="btn btn-secondary" '+(data.length>25?'':'disabled')+' onclick="historyOffset+=25;loadHistoricalMaterials()">Next</button></div>';
}
