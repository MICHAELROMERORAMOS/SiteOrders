'use strict';const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync('js/document-excel-import.js','utf8'),ctx);vm.runInContext(fs.readFileSync('js/bulk-materials.js','utf8'),ctx);
const values={C5:'Item No',D5:'Description',G5:'QTY Ordered',H5:'UNIT',K5:'Material ID / SKU',C6:1,D6:'Copper Pipe',G6:5,H6:'m',K6:'cu-001',C7:2,D8:'Supervisor'};const sheet={name:'MATERIAL REQUEST',rowCount:8,getCell(a){return {value:values[a]??null,text:String(values[a]??'')};}};
const catalogue=[{id:1,id_material:'CU-001',nombre:'Copper Pipe',unidad_medida:'m'}];
let p=ctx.parseDocumentExcel(ctx.documentImportWorkbookSheet({worksheets:[sheet]},'request'),'request',catalogue);assert.equal(p.lines.length,1);assert.equal(p.errors.length,0);assert.equal(p.lines[0].quantity,5);
delete values.K6;p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.lines.length,1);
values.K6='UNKNOWN';p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.errors.length,0);assert.equal(p.lines[0].isNew,true);assert.equal(p.lines[0].material.id_material,'UNKNOWN');values.K6='CU-001';values.H6='pcs';p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.errors.length,1);values.H6='m';
values.D7='Copper Pipe';values.G7=2;values.K7='CU-001';p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.errors.length,1);
const result=ctx.documentImportPlan({type:'request',parsed:{lines:[{material:catalogue[0],quantity:8,observation:'test'}]}},'merge',[{material_id:1,cantidad:1,notas:''},{material_id:2,cantidad:2}]);assert.equal(result.length,2);assert.equal(result[0].cantidad,8);
assert.match(ctx.historySearchFilter('Copper'),/sku\.ilike\."%Copper%",description\.ilike\."%Copper%"/);
assert.ok(ctx.historySearchFilter('C_26').includes('description.ilike.'));assert.equal(ctx.historySearchFilter('  '),'');console.log('Corporate import parser, merge, duplicate and search checks passed.');

delete values.D7;delete values.G7;delete values.K7;delete values.K6;
values.F5='SKU';values.F6='CU-001';values.F8='Signature / contact';
p=ctx.parseDocumentExcel(sheet,'return',catalogue);
assert.equal(p.lines.length,1);assert.equal(p.errors.length,0);
console.log('Return footer is ignored; legacy F-column SKU is recognized.');

delete values.F5;delete values.F6;delete values.F8;delete values.K6;values.D6='New fitting';values.H6='pcs';p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.errors.length,0);assert.equal(p.lines[0].generated,true);assert.match(p.lines[0].material.id_material,/^IMP-/);assert.equal(ctx.generatedImportSku('New fitting','pcs'),ctx.generatedImportSku(' new  fitting ','PCS'));values.H6='';p=ctx.parseDocumentExcel(sheet,'request',catalogue);assert.equal(p.errors.length,1);console.log('New SKU and internal-ID import checks passed.');

const css=fs.readFileSync('css/styles.css','utf8');const modal=css.match(/#modal-workflow-v2\.so-workspace>\.modal\{([^}]+)\}/);assert.ok(modal);assert.ok(modal[1].includes('1180px'));assert.ok(modal[1].includes('max-height:94vh'));assert.ok(modal[1].includes('height:auto'));assert.ok(!modal[1].includes('height:100%'));console.log('Large dialog matches Material Return dimensions.');

assert.equal(ctx.documentImportWorkbookSheet({worksheets:[sheet]},'allocation'),sheet);assert.throws(()=>ctx.documentImportWorkbookSheet({worksheets:[{name:'Project Transactions'}]},'request'),/separate importer/);console.log('Shared corporate template and separate transaction format verified.');

const countCatalogue=[{id:36,id_material:'ARVWM-H036/NR3DCA',nombre:'ARVWM-H036/NR3DCA',unidad_medida:'unit'},{id:45,id_material:'ARVWM-H045/NR3DCA',nombre:'ARVWM-H045/NR3DCA',unidad_medida:'unit'}];
const countCells={C6:1,D6:countCatalogue[0].nombre,G6:8,H6:'Nos.',C7:2,D7:countCatalogue[1].nombre,G7:3,H7:'Nos.',K5:'Material ID / SKU'};
const countSheet={name:'MATERIAL ALLOCATION',rowCount:7,getCell(a){return {value:countCells[a]??null,text:String(countCells[a]??'')};}};
for(const type of ['request','return','allocation']){
 const parsed=ctx.parseDocumentExcel(countSheet,type,countCatalogue);
 assert.equal(parsed.errors.length,0);assert.equal(parsed.lines.length,2);
 assert.equal(parsed.lines[0].material.id,36);assert.equal(parsed.lines[1].material.id,45);
 assert.equal(parsed.lines[0].isNew,false);assert.equal(parsed.lines[1].isNew,false);
 assert.equal(parsed.lines[0].quantity,8);assert.equal(parsed.lines[0].material.unidad_medida,'unit');
}
for(const alias of ['Nos.','Nos','pcs','Pieces','Units','Each','Ea.','PC','No.'])assert.equal(ctx.documentUnitsMatch(alias,'unit'),true);
for(const unit of ['m','kg','box','pair','set','dozen','m2'])assert.equal(ctx.documentUnitsMatch(unit,'unit'),false);
countCells.K6=countCatalogue[0].id_material;countCells.H6='pcs';assert.equal(ctx.parseDocumentExcel(countSheet,'allocation',countCatalogue).errors.length,0);
countCells.H6='box';assert.equal(ctx.parseDocumentExcel(countSheet,'allocation',countCatalogue).errors.length,1);
countCells.H6='Nos.';delete countCells.K6;countCells.D6='New equipment';
const created=ctx.parseDocumentExcel(countSheet,'allocation',countCatalogue).lines[0];
assert.equal(created.isNew,true);assert.equal(created.material.unidad_medida,'unit');
assert.equal(ctx.generatedImportSku('New equipment','Nos.'),ctx.generatedImportSku('New equipment','pcs'));
console.log('Count unit equivalence, actual model examples, and incompatible units passed.');
