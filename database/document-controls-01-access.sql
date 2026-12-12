-- Phase 1: personal document identity, appearance, and authorization.
-- Apply together with the corresponding frontend. Existing documents are not renumbered.
begin;
alter table public.profiles add column if not exists document_authorized boolean not null default false;
alter table public.profiles add column if not exists document_theme text not null default 'orange';
alter table public.profiles add constraint profiles_document_theme_check
  check (document_theme in ('orange','ocean','forest','violet','slate'));

-- A previously used identifier must never be reassigned to another person.
create table material_request_private.document_initials_history (
  initials text primary key check (initials ~ '^[A-Z0-9]{2,6}$'),
  user_id uuid not null
);
alter table material_request_private.document_initials_history enable row level security;
revoke all on material_request_private.document_initials_history from public, anon, authenticated;
insert into material_request_private.document_initials_history(initials,user_id)
select upper(btrim(document_initials)),id from public.profiles where document_initials is not null;
insert into material_request_private.document_initials_history(initials,user_id)
select distinct upper(btrim(requester_initials_snapshot)),user_id
from public.pedidos where requester_initials_snapshot ~ '^[A-Z0-9]{2,6}$' and user_id is not null
on conflict(initials) do nothing;
do $$
begin
  if exists(select 1 from public.pedidos o join material_request_private.document_initials_history h
    on h.initials=upper(btrim(o.requester_initials_snapshot))
    where o.user_id is not null and h.user_id<>o.user_id) then
    raise exception 'Historical identifier ownership conflict. Resolve before migration.';
  end if;
end $$;

create or replace function public.can_issue_documents()
returns boolean language sql stable security invoker set search_path=''
as $$
  select exists(select 1 from public.profiles
    where id=(select auth.uid()) and status='activo'
      and (role in ('admin','supervisor') or (role='encargado' and document_authorized)))
$$;
revoke all on function public.can_issue_documents() from public,anon;
grant execute on function public.can_issue_documents() to authenticated;

create or replace function public.save_my_document_profile(p_initials text,p_theme text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_id uuid:=auth.uid(); v_code text; v_result jsonb;
begin
  if v_id is null or not public.is_active_user() then
    raise exception using errcode='42501',message='Active user required.';
  end if;
  if p_theme is null or p_theme not in ('orange','ocean','forest','violet','slate') then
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
end $$;
revoke all on function public.save_my_document_profile(text,text) from public,anon;
grant execute on function public.save_my_document_profile(text,text) to authenticated;

create or replace function public.set_document_authorization(p_user_id uuid,p_allowed boolean)
returns void language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not public.is_active_admin() then
    raise exception using errcode='42501',message='Administrator access required.';
  end if;
  if p_allowed is null then raise exception 'Authorization value required.'; end if;
  update public.profiles set document_authorized=p_allowed
    where id=p_user_id and role='encargado' and not is_owner
      and (status='activo' or not p_allowed);
  if not found then raise exception using errcode='42501',message='Only worker accounts can receive this permission.'; end if;
end $$;
revoke all on function public.set_document_authorization(uuid,boolean) from public,anon;
grant execute on function public.set_document_authorization(uuid,boolean) to authenticated;

-- No self-granted privilege on profile creation.
drop policy if exists profiles_insert_own_pending on public.profiles;
create policy profiles_insert_own_pending on public.profiles for insert to authenticated
with check(id=(select auth.uid()) and role='encargado' and status='pendiente'
  and not is_owner and not document_authorized and document_initials is null and document_theme='orange');

-- Request creation is through the existing atomic RPC only, not direct inserts.
drop policy if exists pedidos_insert_own_pending on public.pedidos;
drop policy if exists pedido_items_insert_own_pending_order on public.pedido_items;
create or replace function public.block_store_order_insert_v2()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if not public.can_issue_documents() then
    raise exception using errcode='42501',message='You are not authorized to issue documents.';
  end if;
  if public.is_active_supervisor() and not public.supervisor_has_project(new.project_id) then
    raise exception using errcode='42501',message='You are not assigned to this project.';
  end if;
  return new;
end $$;
revoke all on function public.block_store_order_insert_v2() from public,anon,authenticated;

-- Return visibility and editing respect the same project scope as requests.
drop policy if exists material_returns_select on public.material_returns;
create policy material_returns_select on public.material_returns for select to authenticated using(
  (select public.is_active_admin())
  or ((select public.is_active_supervisor()) and ((project_id is null and created_by=(select auth.uid())) or public.supervisor_has_project(project_id)))
  or ((select public.is_active_worker()) and created_by=(select auth.uid()))
  or ((select public.is_active_store()) and status='submitted'));
drop policy if exists material_returns_insert on public.material_returns;
create policy material_returns_insert on public.material_returns for insert to authenticated with check(
  (select public.can_issue_documents()) and created_by=(select auth.uid())
  and (not (select public.is_active_supervisor()) or project_id is null or public.supervisor_has_project(project_id)));
drop policy if exists material_returns_update on public.material_returns;
create policy material_returns_update on public.material_returns for update to authenticated using(
  (select public.can_issue_documents()) and
  ((select public.is_active_admin()) or ((select public.is_active_supervisor()) and ((project_id is null and created_by=(select auth.uid())) or public.supervisor_has_project(project_id))) or created_by=(select auth.uid()))
) with check(
  (select public.can_issue_documents()) and
  ((select public.is_active_admin()) or ((select public.is_active_supervisor()) and ((project_id is null and created_by=(select auth.uid())) or public.supervisor_has_project(project_id))) or ((select public.is_active_worker()) and created_by=(select auth.uid())))
);
drop policy if exists material_returns_delete_draft on public.material_returns;
create policy material_returns_delete_draft on public.material_returns for delete to authenticated using(
  status='draft' and project_sequence is null and (select public.can_issue_documents()) and
  ((select public.is_active_admin()) or ((select public.is_active_supervisor()) and ((project_id is null and created_by=(select auth.uid())) or public.supervisor_has_project(project_id))) or ((select public.is_active_worker()) and created_by=(select auth.uid())))
);
drop policy if exists material_return_items_insert on public.material_return_items;
create policy material_return_items_insert on public.material_return_items for insert to authenticated with check(
  (select public.can_issue_documents()) and exists(select 1 from public.material_returns r where r.id=return_id and r.status='draft'));
drop policy if exists material_return_items_update on public.material_return_items;
create policy material_return_items_update on public.material_return_items for update to authenticated using(
  (select public.can_issue_documents()) and exists(select 1 from public.material_returns r where r.id=return_id and r.status='draft'))
with check((select public.can_issue_documents()) and exists(select 1 from public.material_returns r where r.id=return_id and r.status='draft'));
drop policy if exists material_return_items_delete on public.material_return_items;
create policy material_return_items_delete on public.material_return_items for delete to authenticated using(
  (select public.can_issue_documents()) and exists(select 1 from public.material_returns r where r.id=return_id and r.status='draft'));

create index if not exists idx_so_requests_project_date on public.pedidos(project_id,created_at desc,id desc);
create index if not exists idx_so_returns_project_date on public.material_returns(project_id,created_at desc,id desc);
create index if not exists idx_so_activity_revisions on public.order_activity(pedido_id) where action='updated';
commit;
