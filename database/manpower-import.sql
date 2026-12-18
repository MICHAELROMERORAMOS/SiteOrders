-- Import tables and owner-only browsing for a personnel roster without login accounts.
begin;
create table siteorders_manpower_private.imported_roster (
 person_key text primary key,
 name text not null,
 trade text not null,
 team text not null,
 active boolean not null,
 roster_group text not null
);
create table siteorders_manpower_private.imported_sites (
 site_key text primary key,
 name text not null,
 kind text not null check (kind in ('project','status')),
 colour text
);
create table siteorders_manpower_private.imported_shifts (
 person_key text not null references siteorders_manpower_private.imported_roster(person_key),
 work_day date not null,
 site_key text not null references siteorders_manpower_private.imported_sites(site_key),
 primary key(person_key,work_day)
);
create index imported_shifts_by_day on siteorders_manpower_private.imported_shifts(work_day,person_key);
create table siteorders_manpower_private.imported_holidays (
 work_day date primary key,
 label text not null
);
alter table siteorders_manpower_private.imported_roster enable row level security;
alter table siteorders_manpower_private.imported_sites enable row level security;
alter table siteorders_manpower_private.imported_shifts enable row level security;
alter table siteorders_manpower_private.imported_holidays enable row level security;
revoke all on siteorders_manpower_private.imported_roster,siteorders_manpower_private.imported_sites,siteorders_manpower_private.imported_shifts,siteorders_manpower_private.imported_holidays from public,anon,authenticated;

create function public.get_imported_manpower_summary()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
 if public.get_staff_schedule_role()<>'owner' then raise exception 'Only the owner can view the imported schedule.' using errcode='42501'; end if;
 return jsonb_build_object(
 'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.person_key,'name',p.name) order by p.name,p.person_key) from siteorders_manpower_private.imported_roster p),'[]'::jsonb),
 'sites',coalesce((select jsonb_agg(jsonb_build_object('id',s.site_key,'name',s.name,'kind',s.kind) order by s.kind,s.name,s.site_key) from siteorders_manpower_private.imported_sites s),'[]'::jsonb),
 'first_day',(select min(a.work_day) from siteorders_manpower_private.imported_shifts a),
 'last_day',(select max(a.work_day) from siteorders_manpower_private.imported_shifts a),
 'entries',(select count(*) from siteorders_manpower_private.imported_shifts),
 'holidays',(select count(*) from siteorders_manpower_private.imported_holidays));
end
$$;

create function public.get_imported_manpower_range(p_from date,p_to date,p_person text default null,p_site text default null)
returns table(work_day date,employee text,site_name text,site_kind text,person_key text,site_key text)
language plpgsql stable security definer set search_path=''
as $$
begin
 if public.get_staff_schedule_role()<>'owner' then raise exception 'Only the owner can view the imported schedule.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>30 then
   raise exception 'Choose a date range of 1 to 31 days.' using errcode='22023';
 end if;
 return query select a.work_day,p.name,s.name,s.kind,a.person_key,a.site_key
 from siteorders_manpower_private.imported_shifts a
 join siteorders_manpower_private.imported_roster p on p.person_key=a.person_key
 join siteorders_manpower_private.imported_sites s on s.site_key=a.site_key
 where a.work_day between p_from and p_to and (p_person is null or a.person_key=p_person) and (p_site is null or a.site_key=p_site)
 order by a.work_day,p.name,a.person_key;
end
$$;
revoke all on function public.get_imported_manpower_summary(),public.get_imported_manpower_range(date,date,text,text) from public,anon,authenticated;
grant execute on function public.get_imported_manpower_summary(),public.get_imported_manpower_range(date,date,text,text) to authenticated;
commit;
