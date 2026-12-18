'use strict';

let workforceProposalVersion=0;
async function renderWorkforceProposals(page){
  const review=(isAdminRole()||isSupervisorRole())&&page==='admin-pedidos';
  const self=currentProfile?.workforceAccess==='materials'&&page==='pedidos';
  const box=document.getElementById(review?'workforce-team-requests':'workforce-my-requests');
  if(!box||(!review&&!self))return;
  const tick=++workforceProposalVersion;
  box.hidden=false;box.textContent='Loading review requests…';
  let q=sb.from('workforce_material_proposals').select('id,worker_name,project_label,requested_at,needed_on,urgency,note,items,review_status,review_note');
  if(review)q=q.eq('review_status','pending');
  else q=q.eq('worker_id',currentUser.id);
  const {data,error}=await q.order('requested_at',{ascending:false}).limit(75);
  if(tick!==workforceProposalVersion||currentPage!==page)return;
  if(error){
    if(review&&['PGRST205','42P01'].includes(error.code)){box.hidden=true;return;}
    box.textContent='Could not load review requests.';return;
  }
  const rows=data||[];
  const row=p=>`<tr><td>${wfEscape(p.project_label)}</td><td>${wfEscape(p.worker_name)}</td><td>${wfEscape(wfFormatDate(p.requested_at))}</td><td>${wfEscape(({pending:'Pending review',issued:'Issued',rejected:'Rejected'})[p.review_status]||'—')}</td><td>${review?`<button type="button" class="btn btn-secondary btn-sm" data-proposal="${wfEscape(p.id)}">Review</button>`:wfEscape(p.review_note||'—')}</td></tr>`;
  box.innerHTML=`<h2 style="margin:12px 0">Requests for review</h2>${rows.length?`<div class="table-wrap" style="margin-bottom:16px"><table><thead><tr><th>Project</th><th>Requested by</th><th>Date</th><th>Status</th><th>${review?'Action':'Review note'}</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`:'<p>No requests for review.</p>'}`;
  if(review)box.querySelectorAll('[data-proposal]').forEach(btn=>btn.onclick=()=>openWorkforceProposal(rows.find(p=>p.id===btn.dataset.proposal)));
}

function openWorkforceProposal(proposal){
  if(!proposal||!(isAdminRole()||isSupervisorRole()))return;
  const items=proposal.items||[];
  const lines=items.map((i,n)=>`<tr><td>${wfEscape(i.code||'—')}</td><td>${wfEscape(i.name)}</td><td>${wfEscape(i.unit||'—')}</td><td><input class="form-input" data-proposal-qty="${n}" aria-label="Quantity" type="number" min="0" step="any" value="${wfEscape(i.cantidad)}"></td><td><input class="form-input" data-proposal-note="${n}" aria-label="Line note" value="${wfEscape(i.notas||'')}"></td></tr>`).join('');
  openWorkflowDialog('Review request',`<p>${wfEscape(proposal.project_label)} · ${wfEscape(proposal.worker_name)}</p><p>${wfEscape(proposal.note||'')}</p><div class="table-wrap"><table><thead><tr><th>Code</th><th>Material</th><th>Unit</th><th>Quantity</th><th>Notes</th></tr></thead><tbody>${lines}</tbody></table></div>
  <p style="margin:8px 0">Set quantity to 0 to remove that line. A document number is assigned only when you approve and issue.</p><label>Review note <input class="form-input" id="workforce-review-note" maxlength="1000"></label>`,
  '<button class="btn btn-secondary" id="workforce-reject" type="button">Reject</button><button class="btn btn-primary" id="workforce-issue" type="button">Approve and issue</button>');
  const issue=document.getElementById('workforce-issue'),reject=document.getElementById('workforce-reject');
  const complete=async p_issue=>{
    const numbers=items.map((i,n)=>document.querySelector('[data-proposal-qty="'+n+'"]'));
    if(p_issue&&numbers.some(e=>!e.value.trim()||!e.checkValidity()))return alert('Enter a valid quantity on every line.');
    const chosen=items.map((i,n)=>({material_id:i.material_id,cantidad:Number(numbers[n].value),notas:document.querySelector('[data-proposal-note="'+n+'"]').value.trim()})).filter(i=>i.cantidad>0);
    if(p_issue&&!chosen.length)return alert('Keep at least one material to issue the request.');
    const note=document.getElementById('workforce-review-note').value.trim();
    if(!p_issue&&!note)return alert('Enter a reason for rejection.');
    if(!confirm(p_issue?'Approve and issue the official request?':'Reject without assigning a document number?'))return;
    issue.disabled=reject.disabled=true;
    try{
      const {error}=await sb.rpc('review_workforce_material_proposal',{p_id:proposal.id,p_issue,p_items:p_issue?chosen:[],p_note:note||null});
      if(error)return alert(error.message);
      closeModal('modal-workflow-v2');
      await Promise.all([renderWorkforceProposals('admin-pedidos'),refreshWorkflowOrders()]);
      alert(p_issue?'Official request approved and issued.':'Request rejected without a document number.');
    }finally{issue.disabled=reject.disabled=false;}
  };
  issue.onclick=()=>complete(true); reject.onclick=()=>complete(false);
}
