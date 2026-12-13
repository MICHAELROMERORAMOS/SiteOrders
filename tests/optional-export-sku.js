'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes={'so-export-title':{},'so-export-include-sku':{checked:true}},calls=[];
const ctx={document:{getElementById:id=>nodes[id]},openModal:id=>calls.push(id),closeModal:id=>calls.push('close:'+id),downloadAllocationPDF:v=>calls.push(['allocation','pdf',v]),downloadAllocationExcel:v=>calls.push(['allocation','excel',v]),downloadMaterialReturnPDF:v=>calls.push(['return','pdf',v]),downloadMaterialReturnExcel:v=>calls.push(['return','excel',v])};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('js/documents.js','utf8'),ctx);vm.runInContext(fs.readFileSync('js/document-excel-import.js','utf8'),ctx);
assert.equal(JSON.stringify(ctx.documentExportRow(['SKU','Name','Qty'],0)),JSON.stringify(['Name','Qty']));
assert.equal(JSON.stringify(ctx.documentExportRow(['No','SKU','Name','Qty'],1,true)),JSON.stringify(['No','SKU','Name','Qty']));
ctx.requestDocumentExport('allocation','pdf');assert.equal(nodes['so-export-include-sku'].checked,false);ctx.confirmDocumentExport();assert.deepEqual(calls.at(-1),['allocation','pdf',false]);
ctx.requestDocumentExport('return','excel');nodes['so-export-include-sku'].checked=true;ctx.confirmDocumentExport();assert.deepEqual(calls.at(-1),['return','excel',true]);
const cells=new Map(),col={};const sheet={pageSetup:{printArea:'B1:J31'},getCell(key){if(!cells.has(key))cells.set(key,{value:null,style:{}});return cells.get(key);},getColumn(){return col;}};
ctx.setDocumentExportSku(sheet,false,['TEST-SKU']);assert.equal(sheet.getCell('K5').value,null);assert.equal(sheet.getCell('K6').value,null);assert.equal(sheet.pageSetup.printArea,'B1:J31');
ctx.setDocumentExportSku(sheet,true,['TEST-SKU']);assert.equal(sheet.getCell('K5').value,'Material ID / SKU');assert.equal(sheet.getCell('K6').value,'TEST-SKU');assert.equal(sheet.pageSetup.printArea,'B1:K31');
for(const [path,pdf,xlsx] of [['js/documents.js','downloadOrderPDF','downloadOrderExcel'],['js/material-allocations.js','downloadAllocationPDF','downloadAllocationExcel'],['js/material-returns.js','downloadMaterialReturnPDF','downloadMaterialReturnExcel']]){
 const s=fs.readFileSync(path,'utf8');assert.ok(s.includes('function '+pdf+'(includeSku=false)'));assert.ok(s.includes('function '+xlsx+'(includeSku=false)'));assert.ok(s.includes('setDocumentExportSku(sheet,includeSku,'));
}
assert.match(fs.readFileSync('index.html','utf8'),/type="checkbox" id="so-export-include-sku"/);
console.log('Optional SKU defaults, confirmation, PDF columns and Excel print area passed.');
