begin;
create table siteorders_manpower_private.imported_contact_numbers (
 person_key text primary key references siteorders_manpower_private.imported_roster(person_key),
 contact_number text not null check(length(regexp_replace(contact_number,'[^0-9]','','g')) between 8 and 15 and contact_number ~ '^[+0-9 ()-]+$')
);
alter table siteorders_manpower_private.imported_contact_numbers enable row level security;
revoke all on siteorders_manpower_private.imported_contact_numbers from public,anon,authenticated;
create function public.get_imported_staff_contact(p_person text)
returns text language plpgsql stable security definer set search_path=''
as $$
begin
 if public.get_staff_schedule_role()<>'owner' then raise exception 'Only the owner can view imported staff contacts.' using errcode='42501'; end if;
 return (select c.contact_number from siteorders_manpower_private.imported_contact_numbers c where c.person_key=p_person);
end
$$;
revoke all on function public.get_imported_staff_contact(text) from public,anon,authenticated;
grant execute on function public.get_imported_staff_contact(text) to authenticated;
commit;
