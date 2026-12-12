-- Phase 2: one high-water counter per issuer and one per project, across all types.
-- Run only after document-controls-01-access.sql, and reconcile offline historical sequences before enabling issuance.
begin;
create table material_request_private.personal_document_counters(
  user_id uuid primary key, next_number integer not null check(next_number>0)
);
create table material_request_private.project_document_counters(
  project_id integer primary key, next_number integer not null check(next_number>0)
);
create table material_request_private.issued_document_numbers(
  issuer_id uuid not null, personal_sequence integer not null,
  project_id integer not null, project_sequence integer not null,
  document_type text not null check(document_type in ('request','return','allocation')),
  order_number text not null unique, document_name text not null unique,
  issued_at timestamptz not null default now(),
  primary key(issuer_id,personal_sequence), unique(project_id,project_sequence)
);
alter table material_request_private.personal_document_counters enable row level security;
alter table material_request_private.project_document_counters enable row level security;
alter table material_request_private.issued_document_numbers enable row level security;
revoke all on material_request_private.personal_document_counters,material_request_private.project_document_counters,material_request_private.issued_document_numbers from public,anon,authenticated;

insert into material_request_private.personal_document_counters(user_id,next_number)
select p.id,greatest(1,coalesce(c.next_number,1),
  coalesce((select max(o.requester_sequence)+1 from public.pedidos o where o.user_id=p.id),1),
  coalesce((select max(o.requester_sequence)+1 from public.pedidos o where o.created_by=p.id),1))
from public.profiles p left join public.requester_order_counters c on c.user_id=p.id;
insert into material_request_private.project_document_counters(project_id,next_number)
select p.id,greatest(1,coalesce(p.mr_next_number,1),
  coalesce((select max(c.next_number) from public.project_requester_counters c where c.project_id=p.id),1),
  coalesce((select max(o.project_sequence)+1 from public.pedidos o where o.project_id=p.id),1),
  coalesce((select max(r.project_sequence)+1 from public.material_returns r where r.project_id=p.id),1),
  coalesce((select c.last_number+1 from material_request_private.material_return_counters c where c.project_id=p.id),1))
from public.proyectos p;

create or replace function material_request_private.reserve_document_number(p_project_id integer,p_type text)
returns jsonb language plpgsql security invoker set search_path=''
as $$
declare a public.profiles%rowtype; p public.proyectos%rowtype; s public.app_settings%rowtype;
  v_person integer; v_project integer; v_order text; v_name text; v_title text; v_padding integer; v_code text; v_company text;
begin
  if auth.uid() is null or not public.can_issue_documents() then
    raise exception using errcode='42501',message='Document authorization required.';
  end if;
  select * into a from public.profiles where id=auth.uid() for share;
  select * into p from public.proyectos where id=p_project_id and estado='activo';
  if not found or nullif(btrim(p.codigo),'') is null then raise exception 'Select an active project with a code.'; end if;
  if a.role='supervisor' and not public.supervisor_has_project(p_project_id) then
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
end $$;
revoke all on function material_request_private.reserve_document_number(integer,text) from public,anon,authenticated;

alter table public.pedidos add column numbering_version smallint not null default 1 check(numbering_version in (1,2));
alter table public.pedidos add column revision integer not null default 0 check(revision>=0);
update public.pedidos o set revision=(select count(*)::integer from public.order_activity a where a.pedido_id=o.id and a.action='updated');
drop index public.uq_pedidos_requester_sequence;
drop index public.uq_pedidos_project_requester_sequence;
create unique index uq_pedidos_legacy_requester_sequence on public.pedidos(user_id,requester_sequence) where numbering_version=1 and requester_sequence is not null;
create unique index uq_pedidos_legacy_project_requester_sequence on public.pedidos(project_id,user_id,project_sequence) where numbering_version=1 and project_sequence is not null;
create unique index uq_pedidos_issuer_sequence_v3 on public.pedidos(created_by,requester_sequence) where numbering_version=2;
create unique index uq_pedidos_project_sequence_v3 on public.pedidos(project_id,project_sequence) where numbering_version=2;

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
CREATE OR REPLACE FUNCTION public.update_material_request_v2(p_order_id integer, p_project_id integer, p_requested_for uuid, p_notes text, p_urgency text, p_delivery_date date, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor public.profiles%rowtype;
  v_order public.pedidos%rowtype;
  v_allowed boolean:=false;
begin
  select * into v_actor from public.profiles where id=auth.uid() and status='activo';
  if not found or not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required.'; end if;
  select * into v_order from public.pedidos where id=p_order_id for update;
  if not found then raise exception using errcode='P0002',message='Order not found.'; end if;
  if exists(select 1 from public.order_dispatches where pedido_id=p_order_id) then
    raise exception using errcode='22023',message='The order cannot be edited after Store has dispatched material.';
  end if;
  if p_project_id is distinct from v_order.project_id or p_requested_for is distinct from v_order.user_id then
    raise exception using errcode='22023',message='Project and receiver cannot be changed after the order number has been assigned.';
  end if;

  if v_actor.role='encargado' then v_allowed:=(v_order.user_id=auth.uid() and v_order.status='pending');
  elsif v_actor.role='supervisor' then v_allowed:=(v_order.status in ('pending','approved') and public.supervisor_has_project(v_order.project_id));
  elsif v_actor.role='admin' then v_allowed:=v_order.status in ('pending','approved'); end if;
  if not v_allowed then raise exception using errcode='42501',message='You cannot edit this order.'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception using errcode='22023',message='At least one material is required.';
  end if;

  if exists(select 1 from jsonb_array_elements(p_items) x
      where coalesce(x->>'material_id','') !~ '^[0-9]+$'
        or coalesce(x->>'cantidad','') !~ '^[0-9]+([.][0-9]+)?$'
        or (x->>'cantidad')::numeric<=0) then raise exception 'Invalid material line'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'material_id')::integer having count(*)>1) then raise exception 'Duplicate material'; end if;
  if (select count(*) from jsonb_array_elements(p_items) x join public.materiales m on m.id=(x->>'material_id')::integer)<>jsonb_array_length(p_items) then raise exception 'Unknown material'; end if;
  update public.pedidos set urgencia=lower(coalesce(nullif(btrim(p_urgency),''),'normal')),delivery_date=p_delivery_date,notas=nullif(btrim(p_notes),'') where id=p_order_id;

  delete from public.pedido_items where pedido_id=p_order_id;
  insert into public.pedido_items(
    pedido_id,material_id,cantidad,notas,line_number,material_code_snapshot,material_name_snapshot,
    description_snapshot,unit_snapshot,supplier,quantity_delivered,quantity_received,required_date,observation
  )
  select p_order_id,m.id,(x.value->>'cantidad')::numeric,coalesce(x.value->>'notas',''),x.ordinality::integer,
    m.id_material,m.nombre,m.descripcion,m.unidad_medida,v_order.supplier,0,0,p_delivery_date,nullif(btrim(x.value->>'notas'),'')
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality)
  join public.materiales m on m.id=(x.value->>'material_id')::integer;

  insert into public.order_activity(pedido_id,actor_id,action,details)
  values(p_order_id,auth.uid(),'updated',jsonb_build_object('actor_name',v_actor.full_name,'message',coalesce(v_actor.full_name,'User')||' edited the material request.'));
  return jsonb_build_object('id',p_order_id,'status',v_order.status);
end;
$function$
;

-- All legacy entry points use the same validated issue path.
create or replace function public.create_material_request(p_project_id integer,p_notes text default null,p_urgency text default 'normal',p_delivery_date date default null,p_supplier text default null,p_delivery_location text default null,p_items jsonb default '[]'::jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select public.create_material_request_v2(p_project_id,p_notes,p_urgency,p_delivery_date,p_supplier,p_delivery_location,p_items,null) $$;
revoke all on function public.create_material_request(integer,text,text,date,text,text,jsonb) from public,anon;
grant execute on function public.create_material_request(integer,text,text,date,text,text,jsonb) to authenticated;
drop policy if exists pedidos_admin_update on public.pedidos;
drop policy if exists pedidos_delete_admin_supervisor on public.pedidos;

create or replace function material_request_private.count_request_revision()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if new.action='updated' then update public.pedidos set revision=revision+1 where id=new.pedido_id; end if;
  return new;
end $$;
revoke all on function material_request_private.count_request_revision() from public,anon,authenticated;
create trigger count_request_revision after insert on public.order_activity for each row execute function material_request_private.count_request_revision();

alter table public.material_returns
  add column issuer_id uuid,
  add column issuer_name_snapshot text,
  add column issuer_initials_snapshot text,
  add column requester_sequence integer check(requester_sequence>0),
  add column order_number text,
  add column document_name text,
  add column revision integer not null default 0 check(revision>=0),
  add column issued_hash text;
create unique index uq_so_returns_order_number on public.material_returns(order_number) where order_number is not null;

create or replace function material_request_private.assign_material_return_sequence()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_number jsonb; v_hash text;
begin
  if auth.uid() is null or not public.can_issue_documents() then
    raise exception using errcode='42501',message='Document authorization required.';
  end if;
  if tg_op='INSERT' then
    if new.created_by is distinct from auth.uid() then raise exception 'Invalid creator.'; end if;
    new.project_sequence:=null; new.issuer_id:=null; new.issuer_name_snapshot:=null;
    new.issuer_initials_snapshot:=null; new.requester_sequence:=null; new.order_number:=null;
    new.document_name:=null; new.revision:=0; new.issued_hash:=null;
    return new;
  end if;
  if new.created_by is distinct from old.created_by then raise exception 'Creator is immutable.'; end if;
  new.project_sequence:=old.project_sequence; new.issuer_id:=old.issuer_id;
  new.issuer_name_snapshot:=old.issuer_name_snapshot; new.issuer_initials_snapshot:=old.issuer_initials_snapshot;
  new.requester_sequence:=old.requester_sequence; new.order_number:=old.order_number;
  new.document_name:=old.document_name; new.revision:=old.revision; new.issued_hash:=old.issued_hash;
  if old.project_sequence is not null and new.project_id is distinct from old.project_id then raise exception 'Issued project is immutable.'; end if;
  if old.status='draft' and new.status='submitted' then
    if new.project_id is null then raise exception 'Select a project.'; end if;
    if not exists(select 1 from public.material_return_items i where i.return_id=old.id and i.quantity>0) then raise exception 'Add at least one material.'; end if;
    select md5(jsonb_build_object('project',new.project_id,'date',new.return_date,
      'items',coalesce(jsonb_agg(jsonb_build_array(i.material_id,i.sku_snapshot,i.description_snapshot,i.unit_snapshot,i.quantity) order by i.id),'[]'::jsonb))::text)
      into v_hash from public.material_return_items i where i.return_id=old.id;
    if old.project_sequence is null then
      v_number:=material_request_private.reserve_document_number(new.project_id,'return');
      new.project_sequence:=(v_number->>'project_sequence')::integer;
      new.requester_sequence:=(v_number->>'personal_sequence')::integer;
      new.issuer_id:=auth.uid(); new.issuer_name_snapshot:=v_number->>'issuer_name';
      new.issuer_initials_snapshot:=v_number->>'issuer_initials';
      new.order_number:=v_number->>'order_number'; new.document_name:=v_number->>'document_name';
    elsif old.issued_hash is distinct from v_hash then
      new.revision:=old.revision+1;
    end if;
    new.issued_hash:=v_hash;
  end if;
  return new;
end $$;
revoke all on function material_request_private.assign_material_return_sequence() from public,anon,authenticated;

-- Allocations are documents, not automatic stock movements.
create table public.material_allocations(
  id uuid primary key default gen_random_uuid(), project_id integer not null references public.proyectos(id),
  created_by uuid not null references public.profiles(id), issuer_name_snapshot text, issuer_initials_snapshot text not null,
  project_code text not null, project_name text not null,
  allocation_date date not null, notes text,
  requester_sequence integer not null check(requester_sequence>0),
  project_sequence integer not null check(project_sequence>0), order_number text not null unique, document_name text not null unique,
  revision integer not null default 0 check(revision>=0), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(created_by,requester_sequence),unique(project_id,project_sequence)
);
create table public.material_allocation_items(
  allocation_id uuid not null references public.material_allocations(id), line_number integer not null check(line_number>0),
  material_id integer not null references public.materiales(id), sku_snapshot text, description_snapshot text, unit_snapshot text, quantity numeric not null check(quantity>0), observation text,
  primary key(allocation_id,line_number),unique(allocation_id,material_id)
);
alter table public.material_allocations enable row level security;
alter table public.material_allocation_items enable row level security;
revoke all on public.material_allocations,public.material_allocation_items from public,anon,authenticated;
grant select on public.material_allocations,public.material_allocation_items to authenticated;
create policy so_allocations_read on public.material_allocations for select to authenticated using(
  (select public.is_active_admin()) or (select public.is_active_store())
  or ((select public.is_active_supervisor()) and public.supervisor_has_project(project_id))
  or ((select public.is_active_worker()) and created_by=(select auth.uid()))
);
create policy so_allocation_items_read on public.material_allocation_items for select to authenticated using(
  exists(select 1 from public.material_allocations a where a.id=allocation_id)
);
create index idx_so_allocations_project_date on public.material_allocations(project_id,created_at desc,id);
create index idx_so_allocations_created_by on public.material_allocations(created_by);
create index idx_so_allocation_material on public.material_allocation_items(material_id);

create or replace function material_request_private.validate_allocation_items(p_items jsonb)
returns void language plpgsql security invoker set search_path=''
as $$
begin
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'Invalid material list.'; end if;
  if jsonb_array_length(p_items) not between 1 and 300 then raise exception 'Add 1–300 materials.'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
    where coalesce(x->>'material_id','') !~ '^[0-9]+$' or coalesce(x->>'quantity','') !~ '^[0-9]+([.][0-9]+)?$' or (x->>'quantity')::numeric<=0) then raise exception 'Invalid material line.'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'material_id')::integer having count(*)>1) then raise exception 'Duplicate material.'; end if;
  if (select count(*) from jsonb_array_elements(p_items) x join public.materiales m on m.id=(x->>'material_id')::integer)<>jsonb_array_length(p_items) then raise exception 'Unknown material.'; end if;
end $$;
revoke all on function material_request_private.validate_allocation_items(jsonb) from public,anon,authenticated;

create or replace function public.create_material_allocation(p_project_id integer,p_allocation_date date,p_notes text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare n jsonb; p public.proyectos%rowtype; a uuid;
begin
  if not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required.'; end if;
  if p_allocation_date is null then raise exception 'Date required.'; end if;
  perform material_request_private.validate_allocation_items(p_items);
  n:=material_request_private.reserve_document_number(p_project_id,'allocation');
  select * into p from public.proyectos where id=p_project_id;
  insert into public.material_allocations(project_id,created_by,issuer_name_snapshot,issuer_initials_snapshot,project_code,project_name,allocation_date,notes,requester_sequence,project_sequence,order_number,document_name)
  values(p_project_id,auth.uid(),n->>'issuer_name',n->>'issuer_initials',p.codigo,p.nombre,p_allocation_date,nullif(btrim(p_notes),''),(n->>'personal_sequence')::integer,(n->>'project_sequence')::integer,n->>'order_number',n->>'document_name') returning id into a;
  insert into public.material_allocation_items(allocation_id,line_number,material_id,sku_snapshot,description_snapshot,unit_snapshot,quantity,observation)
  select a,x.ordinality::integer,m.id,m.id_material,m.nombre,m.unidad_medida,(x.value->>'quantity')::numeric,nullif(btrim(x.value->>'observation'),'')
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality) join public.materiales m on m.id=(x.value->>'material_id')::integer;
  return n||jsonb_build_object('id',a,'revision',0);
end $$;
revoke all on function public.create_material_allocation(integer,date,text,jsonb) from public,anon;
grant execute on function public.create_material_allocation(integer,date,text,jsonb) to authenticated;

create or replace function public.update_material_allocation(p_id uuid,p_expected_revision integer,p_allocation_date date,p_notes text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare a public.material_allocations%rowtype;
begin
  if not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required.'; end if;
  select * into a from public.material_allocations where id=p_id for update;
  if not found or not (public.is_active_admin() or (public.is_active_supervisor() and public.supervisor_has_project(a.project_id)) or (public.is_active_worker() and a.created_by=auth.uid())) then
    raise exception using errcode='42501',message='Allocation access denied.'; end if;
  if a.revision is distinct from p_expected_revision then raise exception 'Allocation has changed. Reload before editing.'; end if;
  if p_allocation_date is null then raise exception 'Date required.'; end if;
  perform material_request_private.validate_allocation_items(p_items);
  if a.allocation_date=p_allocation_date and a.notes is not distinct from nullif(btrim(p_notes),'') and
     (select jsonb_agg(jsonb_build_array(i.material_id,i.quantity,coalesce(i.observation,'')) order by i.line_number) from public.material_allocation_items i where i.allocation_id=p_id)
     =(select jsonb_agg(jsonb_build_array((x.value->>'material_id')::integer,(x.value->>'quantity')::numeric,coalesce(nullif(btrim(x.value->>'observation'),''),'')) order by x.ordinality) from jsonb_array_elements(p_items) with ordinality x(value,ordinality))
  then return jsonb_build_object('id',p_id,'revision',a.revision); end if;
  update public.material_allocations set allocation_date=p_allocation_date,notes=nullif(btrim(p_notes),''),revision=revision+1,updated_at=now() where id=p_id;
  delete from public.material_allocation_items where allocation_id=p_id;
  insert into public.material_allocation_items(allocation_id,line_number,material_id,sku_snapshot,description_snapshot,unit_snapshot,quantity,observation)
  select p_id,x.ordinality::integer,m.id,m.id_material,m.nombre,m.unidad_medida,(x.value->>'quantity')::numeric,nullif(btrim(x.value->>'observation'),'')
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality) join public.materiales m on m.id=(x.value->>'material_id')::integer;
  return jsonb_build_object('id',p_id,'revision',a.revision+1);
end $$;
revoke all on function public.update_material_allocation(uuid,integer,date,text,jsonb) from public,anon;
grant execute on function public.update_material_allocation(uuid,integer,date,text,jsonb) to authenticated;

-- Unified, RLS-respecting register: only summary fields, no material line downloads.
create view public.project_document_register with (security_invoker=true) as
select 'request'::text document_type,o.id::text document_id,o.project_id,o.order_number,o.document_name,
  o.created_by_name_snapshot issuer_name,o.status,o.revision,o.created_at,o.project_sequence
from public.pedidos o
union all
select 'return',r.id::text,r.project_id,r.order_number,r.document_name,r.issuer_name_snapshot,r.status,r.revision,r.created_at,r.project_sequence
from public.material_returns r
union all
select 'allocation',a.id::text,a.project_id,a.order_number,a.document_name,a.issuer_name_snapshot,'issued',a.revision,a.created_at,a.project_sequence
from public.material_allocations a;
revoke all on public.project_document_register from public,anon,authenticated;
grant select on public.project_document_register to authenticated;

create or replace function public.admin_get_shared_document_sequences()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
  return jsonb_build_object('projects',(select coalesce(jsonb_agg(jsonb_build_object('project_id',p.id,'project_code',p.codigo,'project_name',p.nombre,'next_number',coalesce(c.next_number,1)) order by p.codigo),'[]'::jsonb)
  from public.proyectos p left join material_request_private.project_document_counters c on c.project_id=p.id),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.full_name,'initials',p.document_initials,'next_number',coalesce(c.next_number,1)) order by p.full_name),'[]'::jsonb)
  from public.profiles p left join material_request_private.personal_document_counters c on c.user_id=p.id where p.document_initials is not null));
end $$;
revoke all on function public.admin_get_shared_document_sequences() from public,anon;
grant execute on function public.admin_get_shared_document_sequences() to authenticated;
create or replace function public.admin_advance_document_sequence(p_project_id integer,p_user_id uuid,p_next_number integer)
returns void language plpgsql security definer set search_path=''
as $$
begin
  if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
  if (p_project_id is null)=(p_user_id is null) or p_next_number is null or p_next_number<1 then raise exception 'Choose exactly one counter and a positive number.'; end if;
  if p_project_id is not null then
    if not exists(select 1 from public.proyectos where id=p_project_id) then raise exception 'Unknown project.'; end if;
    insert into material_request_private.project_document_counters(project_id,next_number) values(p_project_id,p_next_number)
    on conflict(project_id) do update set next_number=excluded.next_number where material_request_private.project_document_counters.next_number<=excluded.next_number;
  else
    if not exists(select 1 from public.profiles where id=p_user_id) then raise exception 'Unknown user.'; end if;
    insert into material_request_private.personal_document_counters(user_id,next_number) values(p_user_id,p_next_number)
    on conflict(user_id) do update set next_number=excluded.next_number where material_request_private.personal_document_counters.next_number<=excluded.next_number;
  end if;
  if not found then raise exception 'Counters can only move forward.'; end if;
end $$;
revoke all on function public.admin_advance_document_sequence(integer,uuid,integer) from public,anon;
grant execute on function public.admin_advance_document_sequence(integer,uuid,integer) to authenticated;
-- Retire the old independently adjustable sequence endpoints.
revoke execute on function public.admin_set_material_request_next(integer,uuid,integer) from public,anon,authenticated;
revoke execute on function public.admin_set_material_return_next(integer,integer) from public,anon,authenticated;
revoke execute on function public.admin_get_document_sequences() from public,anon,authenticated;
commit;
