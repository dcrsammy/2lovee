-- Run once. Lets members delete their own account, and see and remove their own uploaded files.
-- Reports other people made about them are kept, without the link to the account.
create or replace function delete_account() returns void language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid();
begin
 if u is null then raise exception 'Log in first'; end if;
 if exists(select 1 from profiles where id=u and suspended) then raise exception 'This account is suspended. Email us to delete it.'; end if;
 update reports set target=null where target=u;
 delete from reports where reporter=u;
 update reports set task_id=null where task_id in(select id from tasks where member=u);
 delete from reviews where from_id=u or to_id=u or task_id in(select id from tasks where member=u);
 delete from panics where user_id=u or task_id in(select id from tasks where member=u);
 delete from payments where payer=u;
 delete from messages where sender=u;
 update tasks set requested=null where requested=u;
 update tasks set concierge=null, status=case when status='accepted' then 'open' when status in('paid','started','done') then 'disputed' else status end where concierge=u;
 delete from tasks where member=u;
 delete from auth.users where id=u; -- everything else goes with it
end $$;
revoke execute on function delete_account() from public, anon;
grant execute on function delete_account() to authenticated;

drop policy if exists own_list on storage.objects;
create policy own_list on storage.objects for select to authenticated using(bucket_id='photos' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists own_delete on storage.objects;
create policy own_delete on storage.objects for delete to authenticated using(bucket_id in('photos','ids','media') and (storage.foldername(name))[1]=auth.uid()::text);
