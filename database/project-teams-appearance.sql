begin;
alter table public.profiles drop constraint profiles_document_theme_check;
alter table public.profiles add constraint profiles_document_theme_check check(document_theme in ('orange','ocean','forest','violet','slate','midnight','charcoal'));
alter table public.profiles add column document_font_size text not null default 'comfortable' check(document_font_size in ('standard','comfortable','large','extra'));
CREATE OR REPLACE FUNCTION public.save_my_document_profile(p_initials text, p_theme text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid:=auth.uid(); v_code text; v_result jsonb;
begin
  if v_id is null or not public.is_active_user() then
    raise exception using errcode='42501',message='Active user required.';
  end if;
  if p_theme is null or p_theme not in ('orange','ocean','forest','violet','slate','midnight','charcoal') then
    raise exception using errcode='22023',message='Invalid theme.';
  end if;
  v_code:=upper(nullif(btrim(p_initials),''));
  if v_code is not null then
    if v_code !~ '^[A-Z0-9]{2,6}$' then
      raise exception using errcode='22023',message='Identifier must have 2–6 letters or digits.';
    end if;
    insert into material_request_private.document_initials_history(initials,user_id)
    values(v_code,v_id) on conflict(initials) do nothing;
    if not exists(select 1 from material_request_private.document_initials_history where initials=v_code and user_id=v_id) then
      raise exception using errcode='23505',message='This identifier belongs to another user.';
    end if;
  end if;
  update public.profiles set document_initials=coalesce(v_code,document_initials),document_theme=p_theme
  where id=v_id returning jsonb_build_object('document_initials',document_initials,'document_theme',document_theme) into v_result;
  return v_result;
end $function$
;
create function public.save_my_appearance_v3(p_initials text,p_theme text,p_font_size text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v jsonb;
begin
 if auth.uid() is null or not public.is_active_user() then raise exception using errcode='42501',message='Active user required.'; end if;
 if p_font_size is null or p_font_size not in ('standard','comfortable','large','extra') then raise exception 'Invalid font size.'; end if;
 v:=public.save_my_document_profile(p_initials,p_theme);
 update public.profiles set document_font_size=p_font_size where id=auth.uid() and document_font_size is distinct from p_font_size;
 return v||jsonb_build_object('document_font_size',p_font_size);
end $$;
revoke all on function public.save_my_appearance_v3(text,text,text) from public,anon;
grant execute on function public.save_my_appearance_v3(text,text,text) to authenticated;
-- Membership controls future issuance by installers and supervisors, not access to historical receipts.
CREATE OR REPLACE FUNCTION public.manage_user_role_v2(p_user_id uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_role text;
begin
  if auth.uid() is null then
    raise exception using errcode='42501', message='Authentication required.';
  end if;

  select * into v_actor
  from public.profiles
  where id=auth.uid();

  if not found or v_actor.role <> 'admin' or v_actor.status <> 'activo' then
    raise exception using errcode='42501', message='Administrator access required.';
  end if;

  select * into v_target
  from public.profiles
  where id=p_user_id;

  if not found then
    raise exception using errcode='P0002', message='User not found.';
  end if;

  if v_target.is_owner then
    raise exception using errcode='42501', message='The application owner is protected and cannot be modified.';
  end if;

  v_role:=lower(trim(coalesce(p_role,'')));
  if v_role='worker' then
    v_role:='encargado';
  end if;

  if v_role not in ('encargado','supervisor','store','admin') then
    raise exception using errcode='22023', message='Invalid role.';
  end if;

  if not v_actor.is_owner then
    if v_target.role='admin' then
      raise exception using errcode='42501', message='Only the application owner can modify an Administrator.';
    end if;
    if v_role='admin' then
      raise exception using errcode='42501', message='Only the application owner can assign Administrator access.';
    end if;
  end if;

  update public.profiles
  set role=v_role,
      updated_at=now()
  where id=p_user_id;

  if v_role = 'store' then
    delete from public.project_members
    where user_id=p_user_id;
  end if;

  return jsonb_build_object(
    'id',p_user_id,
    'role',v_role,
    'status',v_target.status,
    'is_owner',false
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION material_request_private.reserve_document_number(p_project_id integer, p_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a public.profiles%rowtype; p public.proyectos%rowtype; s public.app_settings%rowtype;
  v_person integer; v_project integer; v_order text; v_name text; v_title text; v_padding integer; v_code text; v_company text;
begin
  if auth.uid() is null or not public.can_issue_documents() then
    raise exception using errcode='42501',message='Document authorization required.';
  end if;
  select * into a from public.profiles where id=auth.uid() for share;
  select * into p from public.proyectos where id=p_project_id and estado='activo';
  if not found or nullif(btrim(p.codigo),'') is null then raise exception 'Select an active project with a code.'; end if;
  if a.role in ('supervisor','encargado','worker') and not exists(select 1 from public.project_members where user_id=a.id and project_id=p_project_id) then
    raise exception using errcode='42501',message='Project access denied.';
  end if;
  v_code:=upper(btrim(a.document_initials));
  if v_code is null or v_code !~ '^[A-Z0-9]{2,6}$' then raise exception 'Configure your document identifier in My Profile.'; end if;
  if not exists(select 1 from material_request_private.document_initials_history h where h.initials=v_code and h.user_id=a.id) then
    raise exception 'Document identifier is not reserved for this user.';
  end if;
  select * into s from public.app_settings where id=1;
  v_company:=upper(nullif(btrim(s.company_initials),''));
  if v_company is null then raise exception 'Company identifier is missing.'; end if;
  v_title:=case p_type when 'request' then 'MATERIAL REQUEST' when 'return' then 'MATERIAL RETURN' when 'allocation' then 'MATERIAL ALLOCATION' end;
  if v_title is null then raise exception 'Invalid document type.'; end if;
  insert into material_request_private.personal_document_counters(user_id,next_number) values(a.id,2)
  on conflict(user_id) do update set next_number=material_request_private.personal_document_counters.next_number+1
  returning next_number-1 into v_person;
  insert into material_request_private.project_document_counters(project_id,next_number) values(p_project_id,2)
  on conflict(project_id) do update set next_number=material_request_private.project_document_counters.next_number+1
  returning next_number-1 into v_project;
  v_padding:=greatest(2,coalesce(s.project_sequence_padding,2),length(v_project::text));
  v_order:=v_company||coalesce(s.order_separator,'-')||v_code||coalesce(s.order_separator,'-')||v_person::text;
  v_name:=v_title||coalesce(s.document_separator,' - ')||upper(btrim(p.codigo))||coalesce(s.document_separator,' - ')||v_code||coalesce(s.document_separator,' - ')||lpad(v_project::text,v_padding,'0');
  if exists(select 1 from public.pedidos o where o.order_number=v_order) then raise exception 'Historical order number conflict. Advance personal sequence.'; end if;
  insert into material_request_private.issued_document_numbers(issuer_id,personal_sequence,project_id,project_sequence,document_type,order_number,document_name)
  values(a.id,v_person,p_project_id,v_project,p_type,v_order,v_name);
  return jsonb_build_object('personal_sequence',v_person,'project_sequence',v_project,'order_number',v_order,
    'document_name',v_name,'issuer_initials',v_code,'company_initials',v_company,'issuer_name',a.full_name);
end $function$
;
CREATE OR REPLACE FUNCTION public.list_request_receivers_v2(p_project_id integer)
 RETURNS TABLE(id uuid, full_name text, "position" text, department text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_active_user() then
    raise exception using errcode='42501', message='Active user required.';
  end if;

  if public.is_active_supervisor() and not public.supervisor_has_project(p_project_id) then
    raise exception using errcode='42501', message='You are not assigned to this project.';
  end if;

  if not (public.is_active_supervisor() or public.is_active_admin()) then
    raise exception using errcode='42501', message='Only supervisors or administrators can select another receiver.';
  end if;

  return query
  select p.id, p.full_name, p.position, p.department
  from public.profiles p
  where p.status='activo'
    and p.role in ('encargado','worker','supervisor','admin')
    and (p.role='admin' or exists(select 1 from public.project_members pm where pm.user_id=p.id and pm.project_id=p_project_id))
  order by case when p.id = auth.uid() then 0 else 1 end,
           p.full_name nulls last;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_material_request_v2(p_project_id integer, p_notes text DEFAULT NULL::text, p_urgency text DEFAULT 'normal'::text, p_delivery_date date DEFAULT NULL::date, p_supplier text DEFAULT NULL::text, p_delivery_location text DEFAULT NULL::text, p_items jsonb DEFAULT '[]'::jsonb, p_requested_for uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid:=auth.uid();
  v_actor public.profiles%rowtype;
  v_receiver public.profiles%rowtype;
  v_project public.proyectos%rowtype;
  v_settings public.app_settings%rowtype;
  v_receiver_id uuid;
  v_requester_sequence integer;
  v_project_sequence integer;
  v_order_number text;
  v_document_name text;
  v_supplier text;
  v_delivery_location text;
  v_order_id integer;
  v_item_count integer;
  v_reserved jsonb;
begin
  if v_actor_id is null then raise exception using errcode='42501',message='Authentication required.'; end if;
  select * into v_actor from public.profiles where id=v_actor_id;
  if not found or not public.can_issue_documents() then
    raise exception using errcode='42501',message='This user cannot create material requests.';
  end if;

  if v_actor.role='encargado' then v_receiver_id:=v_actor_id;
  else v_receiver_id:=coalesce(p_requested_for,v_actor_id); end if;

  select * into v_receiver from public.profiles where id=v_receiver_id and status='activo';
  if not found or v_receiver.role='store' then raise exception using errcode='22023',message='Invalid receiver.'; end if;
  select * into v_project from public.proyectos where id=p_project_id and estado='activo';
  if not found then raise exception using errcode='22023',message='The selected project is not active.'; end if;
  if v_receiver.role<>'admin' and not exists(select 1 from public.project_members pm where pm.user_id=v_receiver_id and pm.project_id=p_project_id) then raise exception using errcode='42501',message='The receiver is not assigned to this project.'; end if;
  if v_actor.role='supervisor' and not public.supervisor_has_project(p_project_id) then
    raise exception using errcode='42501',message='You are not assigned to this project.';
  end if;
  if v_actor.document_initials is null or btrim(v_actor.document_initials)='' then
    raise exception using errcode='22023',message='Document identifier is not configured for the issuer.';
  end if;
  select * into v_settings from public.app_settings where id=1;
  if not found then raise exception using errcode='55000',message='Application settings are missing.'; end if;

  p_urgency:=lower(coalesce(nullif(btrim(p_urgency),''),'normal'));
  if p_urgency not in ('normal','urgent','critical') then raise exception using errcode='22023',message='Invalid urgency.'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception using errcode='22023',message='At least one material is required.';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
    where not(x?'material_id') or not(x?'cantidad')
      or coalesce(x->>'material_id','')!~'^[0-9]+$'
      or coalesce(x->>'cantidad','')!~'^[0-9]+([.][0-9]+)?$'
      or (x->>'cantidad')::numeric<=0) then
    raise exception using errcode='22023',message='One or more material lines are invalid.';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'material_id')::integer having count(*)>1) then
    raise exception using errcode='22023',message='The same material cannot be added twice.';
  end if;
  select count(*) into v_item_count from jsonb_array_elements(p_items) x
    join public.materiales m on m.id=(x->>'material_id')::integer;
  if v_item_count<>jsonb_array_length(p_items) then
    raise exception using errcode='23503',message='One or more materials no longer exist.';
  end if;

  v_reserved:=material_request_private.reserve_document_number(p_project_id,'request');
  v_requester_sequence:=(v_reserved->>'personal_sequence')::integer;
  v_project_sequence:=(v_reserved->>'project_sequence')::integer;
  v_order_number:=v_reserved->>'order_number';
  v_document_name:=v_reserved->>'document_name';

  v_supplier:=coalesce(nullif(btrim(p_supplier),''),nullif(btrim(v_project.default_supplier),''),nullif(btrim(v_settings.default_supplier),''));
  v_delivery_location:=coalesce(nullif(btrim(p_delivery_location),''),nullif(btrim(v_project.default_delivery_location),''),nullif(btrim(v_settings.default_delivery_location),''));

  insert into public.pedidos(
    user_id,requested_for,created_by,created_by_name_snapshot,project_id,status,urgencia,delivery_date,notas,
    order_number,requester_sequence,document_name,project_sequence,company_initials_snapshot,requester_initials_snapshot,numbering_version,
    project_name_snapshot,project_code_snapshot,requested_by_name,requested_by_email,requested_by_position,
    requested_by_department,requested_by_employee_code,supplier,delivery_location
  ) values(
    v_receiver_id,v_receiver_id,v_actor_id,v_actor.full_name,p_project_id,'pending',p_urgency,p_delivery_date,nullif(btrim(p_notes),''),
    v_order_number,v_requester_sequence,v_document_name,v_project_sequence,v_reserved->>'company_initials',v_reserved->>'issuer_initials',2,
    v_project.nombre,v_project.codigo,v_receiver.full_name,v_receiver.email,v_receiver.position,v_receiver.department,v_receiver.employee_code,
    v_supplier,v_delivery_location
  ) returning id into v_order_id;

  insert into public.pedido_items(
    pedido_id,material_id,cantidad,notas,line_number,material_code_snapshot,material_name_snapshot,description_snapshot,
    unit_snapshot,supplier,quantity_delivered,quantity_received,required_date,observation
  )
  select v_order_id,m.id,(x.value->>'cantidad')::numeric,coalesce(x.value->>'notas',''),x.ordinality::integer,
    m.id_material,m.nombre,m.descripcion,m.unidad_medida,
    coalesce(nullif(btrim(x.value->>'supplier'),''),v_supplier),0,0,
    coalesce(nullif(x.value->>'required_date','')::date,p_delivery_date),
    coalesce(nullif(btrim(x.value->>'observation'),''),nullif(btrim(x.value->>'notas'),''))
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality)
  join public.materiales m on m.id=(x.value->>'material_id')::integer;

  insert into public.order_activity(pedido_id,actor_id,action,details)
  values(v_order_id,v_actor_id,'created',jsonb_build_object('actor_name',v_actor.full_name,'message',coalesce(v_actor.full_name,'User')||' created the material request.'));

  return jsonb_build_object('id',v_order_id,'order_number',v_order_number,'document_name',v_document_name,'status','pending');
end;
$function$
;
create index if not exists idx_so_members_user_project on public.project_members(user_id,project_id);
create function public.admin_project_team(p_project_id integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if not exists(select 1 from public.proyectos where id=p_project_id) then raise exception 'Unknown project.'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'role',p.role,'owner',p.is_owner,'status',p.status,'assigned',pm.user_id is not null) order by p.role,p.full_name),'[]'::jsonb)
 from public.profiles p left join public.project_members pm on pm.user_id=p.id and pm.project_id=p_project_id
 where p.role in ('admin','supervisor','encargado','worker') and (p.status='activo' or pm.user_id is not null));
end $$;
revoke all on function public.admin_project_team(integer) from public,anon;
grant execute on function public.admin_project_team(integer) to authenticated;
create function public.admin_set_project_team(p_project_id integer,p_user_ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if p_user_ids is null then raise exception 'Team required.'; end if;
 perform 1 from public.proyectos where id=p_project_id for update;
 if not found then raise exception 'Unknown project.'; end if;
 if exists(select 1 from unnest(p_user_ids) x(id) left join public.profiles p on p.id=x.id where p.id is null or p.role not in ('admin','supervisor','encargado','worker') or (p.status<>'activo' and not exists(select 1 from public.project_members pm where pm.user_id=p.id and pm.project_id=p_project_id))) then raise exception 'Invalid team member.'; end if;
 delete from public.project_members where project_id=p_project_id and not(user_id=any(p_user_ids));
 insert into public.project_members(project_id,user_id) select p_project_id,x from unnest(p_user_ids) x on conflict do nothing;
end $$;
revoke all on function public.admin_set_project_team(integer,uuid[]) from public,anon;
grant execute on function public.admin_set_project_team(integer,uuid[]) to authenticated;
create function public.admin_set_user_projects(p_user_id uuid,p_project_ids integer[])
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if p_project_ids is null then raise exception 'Project list required.'; end if;
 perform 1 from public.profiles where id=p_user_id and role in ('admin','supervisor','encargado','worker') and status='activo';
 if not found then raise exception 'Active team member required.'; end if;
 -- Lock projects in consistent order to serialize changes from either editor.
 perform 1 from public.proyectos where id in (select project_id from public.project_members where user_id=p_user_id union select unnest(p_project_ids)) order by id for update;
 if exists(select 1 from unnest(p_project_ids) x(id) left join public.proyectos p on p.id=x.id where p.id is null) then raise exception 'Unknown project.'; end if;
 delete from public.project_members where user_id=p_user_id and not(project_id=any(p_project_ids));
 insert into public.project_members(project_id,user_id) select x,p_user_id from unnest(p_project_ids) x on conflict do nothing;
end $$;
revoke all on function public.admin_set_user_projects(uuid,integer[]) from public,anon;
grant execute on function public.admin_set_user_projects(uuid,integer[]) to authenticated;
commit;
