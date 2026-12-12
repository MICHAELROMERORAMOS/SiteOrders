'use strict';

// PROJECTS
function renderProjects(){
  const c=document.getElementById('projects-list');if(!c)return;
  if(!allProjects.length){c.innerHTML='<div class="empty-state"><div class="empty-icon">🏢</div><div class="empty-text">No sites registered</div></div>';return;}
  const sm={activo:'badge-green',pausado:'badge-yellow',finalizado:'badge-gray'};
  const sl={activo:'Active',pausado:'On Hold',finalizado:'Completed'};
  const rows=allProjects.map(p=>`<tr>
    <td><div style="font-weight:500">${p.nombre}</div><div style="font-size:0.625rem;font-family:'DM Mono',monospace;color:var(--text3)">${p.codigo||''}</div></td>
    <td style="font-size:0.75rem;color:var(--text2)">${p.direccion||'–'}</td>
    <td style="font-size:0.75rem;color:var(--text2)">${p.responsable||'–'}</td>
    <td><span class="badge ${sm[p.estado]||'badge-gray'}">${sl[p.estado]||p.estado}</span></td>
    <td><div style="display:flex;gap:6px">
      <button class="btn btn-secondary btn-sm" onclick='editProject(${JSON.stringify(p).replace(/'/g,"&#39;")})'>Edit</button>
      <button class="btn btn-secondary btn-sm" onclick="openProjectTeam(${Number(p.id)})">Team</button>
      <button class="btn btn-danger btn-sm" onclick="deleteProject(${p.id})">✕</button>
    </div></td>
  </tr>`).join('');
  c.innerHTML=`<div class="table-wrap"><table><thead><tr><th>Site</th><th>Address</th><th>Manager</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function openProjectModal(){
  editingProjectId=null;
  document.getElementById('proj-team-button').style.display='none';
  document.getElementById('modal-project-title').textContent='New Site / Project';
  ['proj-name','proj-code','proj-address','proj-manager','proj-desc'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('proj-status').value='activo';
  openModal('modal-project');
}

function editProject(proj){
  editingProjectId=proj.id;
  document.getElementById('proj-team-button').style.display='';
  document.getElementById('modal-project-title').textContent='Edit Site';
  document.getElementById('proj-name').value=proj.nombre||'';
  document.getElementById('proj-code').value=proj.codigo||'';
  document.getElementById('proj-status').value=proj.estado||'activo';
  document.getElementById('proj-address').value=proj.direccion||'';
  document.getElementById('proj-manager').value=proj.responsable||'';
  document.getElementById('proj-desc').value=proj.descripcion||'';
  openModal('modal-project');
}

async function saveProject(){
  const data={
    nombre:document.getElementById('proj-name').value.trim(),
    codigo:document.getElementById('proj-code').value.trim()||null,
    estado:document.getElementById('proj-status').value,
    direccion:document.getElementById('proj-address').value.trim(),
    responsable:document.getElementById('proj-manager').value.trim(),
    descripcion:document.getElementById('proj-desc').value.trim(),
  };
  if(!data.nombre)return alert('Name is required.');
  let error;
  if(editingProjectId)({error}=await sb.from('proyectos').update(data).eq('id',editingProjectId));
  else({error}=await sb.from('proyectos').insert(data));
  if(error)return alert('Error: '+error.message);
  closeModal('modal-project');await loadProjects();renderProjects();
}

async function deleteProject(id){
  if(!confirm('Delete this site? Associated orders will not be deleted.'))return;
  await sb.from('proyectos').delete().eq('id',id);await loadProjects();renderProjects();
}

async function openProjectTeam(projectId){
  if(!isAdminRole())return;
  const project=allProjects.find(p=>Number(p.id)===Number(projectId));if(!project)return;
  openWorkflowDialog('Project Team · '+project.codigo,'<p>Loading team…</p>');
  const {data,error}=await sb.rpc('admin_project_team',{p_project_id:Number(projectId)});
  if(error){document.getElementById('workflow-v2-body').textContent=error.message;return;}
  const roles={admin:'Administrator',supervisor:'Supervisor',encargado:'Installer',worker:'Installer'};
  const groups=['admin','supervisor','encargado'];
  const body='<p style="margin-bottom:12px">Assign the project team. Administrators retain global access. Supervisors and authorized installers can issue documents for assigned projects. Existing documents are retained.</p>'+groups.map(role=>{
    const people=(data||[]).filter(u=>!u.owner&&(u.role===role||(role==='encargado'&&u.role==='worker')));
    return '<h3 style="margin:12px 0 6px">'+roles[role]+'s</h3>'+(people.length?'<div class="wf-project-grid">'+people.map(u=>'<label class="so-team-member"><input type="checkbox" class="so-team-check" value="'+wfEscape(u.id)+'" '+(u.assigned?'checked':'')+'> <span>'+wfEscape(u.name||'User')+(u.owner?' (Owner)':'')+(u.status!=='activo'?' (Inactive)':'')+'</span></label>').join('')+'</div>':'<p>No users in this role.</p>');
  }).join('')+'<div id="so-team-status" aria-live="polite"></div>';
  openWorkflowDialog('Project Team · '+formatProjectLabel(project.codigo,project.nombre),body,'<button class="btn btn-secondary" onclick="closeModal(\'modal-workflow-v2\')">Cancel</button><button class="btn btn-primary" id="so-team-save" onclick="saveProjectTeam('+Number(projectId)+')">Save Team</button>');
}
async function saveProjectTeam(projectId){
  const button=document.getElementById('so-team-save'),status=document.getElementById('so-team-status');
  if(!isAdminRole()||!button||button.disabled)return;
  const ids=[...document.querySelectorAll('.so-team-check:checked')].map(e=>e.value);
  button.disabled=true;
  const {error}=await sb.rpc('admin_set_project_team',{p_project_id:Number(projectId),p_user_ids:ids});
  button.disabled=false;
  if(error){status.textContent=error.message;return;}
  closeModal('modal-workflow-v2');
  alert('Project team saved.');
}
