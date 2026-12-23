-- Run once, after schema.sql and delete.sql. Safe to run again. Publish the new app straight after: the old one can no longer change photos.
alter table profiles add column if not exists gender text check(gender in('woman','man'));
alter table private add column if not exists age_min int not null default 18 check(age_min between 18 and 99),
  add column if not exists age_max int not null default 99 check(age_max between 18 and 99),
  add column if not exists pose text, add column if not exists seek text check(seek in('men','women','both'));
alter table matches add column if not exists ended_at timestamptz;

create table if not exists photos(id bigint generated always as identity primary key,
 user_id uuid not null references profiles on delete cascade, path text not null unique, url text not null, created_at timestamptz default now());
alter table photos enable row level security;
revoke all on photos from anon, authenticated;
grant select on photos to authenticated;
drop policy if exists ph_read on photos;
create policy ph_read on photos for select using(user_id=auth.uid() or me_admin() or (me_ok() and exists(select 1 from profiles p where p.id=user_id and p.verified and not p.suspended and not blocked_with(p.id))));
-- photos people already uploaded
insert into photos(user_id,path,url) select id, split_part(photo_url,'/public/photos/',2), photo_url from profiles
 where split_part(coalesce(photo_url,''),'/public/photos/',2)<>'' on conflict do nothing;
-- the main photo can now only be set through the functions below
revoke update(photo_url) on profiles from authenticated;

create or replace function add_photo(p_path text, p_url text) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or p_path not like auth.uid()::text||'/%' or p_url not like 'https://%/public/photos/'||p_path then raise exception 'Bad file'; end if;
 perform 1 from profiles where id=auth.uid() for update;
 if (select count(*) from photos where user_id=auth.uid())>=6 then raise exception 'You can have up to 6 photos'; end if;
 insert into photos(user_id,path,url) values(auth.uid(),p_path,p_url);
 update profiles set photo_url=p_url where id=auth.uid() and photo_url is null;
end $$;
create or replace function main_photo(p_id bigint) returns void language sql security definer set search_path=public as $$
 update profiles set photo_url=ph.url from photos ph where ph.id=p_id and ph.user_id=auth.uid() and profiles.id=auth.uid() $$;
-- returns the file path so the app can delete the file too
create or replace function remove_photo(p_id bigint) returns text language plpgsql security definer set search_path=public as $$
declare ph photos;
begin
 select * into ph from photos where id=p_id and (user_id=auth.uid() or me_admin());
 if not found then raise exception 'No such photo'; end if;
 perform 1 from profiles where id=ph.user_id for update;
 if not me_admin() and (select count(*) from photos where user_id=ph.user_id)<=1 then raise exception 'Keep at least one photo. Add another first.'; end if;
 delete from photos where id=p_id;
 update profiles set photo_url=(select url from photos where user_id=ph.user_id order by id limit 1) where id=ph.user_id and photo_url=ph.url;
 return ph.path;
end $$;

create or replace function set_gender(p_gender text) returns void language plpgsql security definer set search_path=public as $$
begin
 update profiles set gender=p_gender where id=auth.uid() and gender is null;
 if not found then raise exception 'Gender is already set. Email us if it is wrong.'; end if;
end $$;
-- does someone with this choice want to see that gender? no choice yet means the other gender
create or replace function wants(seek text, own text, other text) returns boolean language sql immutable as $$
 select case coalesce(seek, case own when 'man' then 'women' else 'men' end) when 'both' then other is not null when 'men' then other='man' else other='woman' end $$;
create or replace function set_prefs(p_seek text, p_min int, p_max int) returns void language plpgsql security definer set search_path=public as $$
begin
 if p_min is null or p_max is null or p_min<18 or p_max>99 or p_min>p_max then raise exception 'Pick ages between 18 and 99'; end if;
 if p_seek is null or p_seek not in('men','women','both') then raise exception 'Choose who you want to see'; end if;
 update private set seek=p_seek, age_min=p_min, age_max=p_max where id=auth.uid();
end $$;

-- who you can swipe: each wants the other's gender, inside both people's age ranges, not yet swiped
create or replace function feed() returns setof profiles language sql stable security definer set search_path=public as $$
 select p.* from profiles me join private mine on mine.id=me.id
 join profiles p on p.id<>me.id join private theirs on theirs.id=p.id
 where me.id=auth.uid() and wants(mine.seek,me.gender,p.gender) and wants(theirs.seek,p.gender,me.gender) and me.verified and not me.suspended and p.verified and not p.suspended and p.photo_url is not null
  and p.age between mine.age_min and mine.age_max and me.age between theirs.age_min and theirs.age_max
  and not blocked_with(p.id)
  and not exists(select 1 from swipes s where s.from_id=me.id and s.to_id=p.id and s.kind='date')
 order by p.created_at desc limit 500 $$;

create or replace function swipe(p_to uuid, p_kind text, p_liked boolean) returns boolean language plpgsql security definer set search_path=public as $$
begin
 if not me_ok() then raise exception 'Get verified first'; end if;
 if p_to=auth.uid() or blocked_with(p_to) then raise exception 'Not allowed'; end if;
 if p_kind='date' and exists(select 1 from profiles a join private x on x.id=a.id, profiles b join private y on y.id=b.id
   where a.id=auth.uid() and b.id=p_to and a.gender is not null and b.gender is not null and not (wants(x.seek,a.gender,b.gender) and wants(y.seek,b.gender,a.gender))) then raise exception 'Not allowed'; end if;
 if p_kind='date' and (select count(*) from swipes where from_id=auth.uid() and kind='date' and created_at>now()-interval '1 day')>=50 then raise exception 'Daily swipe limit reached'; end if;
 insert into swipes values(auth.uid(),p_to,p_kind,p_liked) on conflict(from_id,to_id,kind) do update set liked=excluded.liked;
 if p_kind='date' and p_liked and exists(select 1 from swipes where from_id=p_to and to_id=auth.uid() and kind='date' and liked) then
  insert into matches(a,b) values(least(auth.uid(),p_to),greatest(auth.uid(),p_to)) on conflict do nothing;
  return exists(select 1 from matches where a=least(auth.uid(),p_to) and b=greatest(auth.uid(),p_to) and ended_at is null);
 end if;
 return false;
end $$;

-- unmatch hides the chat from both people but keeps it, so it can still be reviewed if someone reports
create or replace function unmatch(p_match bigint) returns void language plpgsql security definer set search_path=public as $$
begin
 update matches set ended_at=now() where id=p_match and auth.uid() in(a,b) and ended_at is null;
 if not found then raise exception 'No such match'; end if;
end $$;
drop policy if exists m_read on matches;
create policy m_read on matches for select using(auth.uid() in(a,b) and ended_at is null);
create or replace function in_thread(mid bigint, tid bigint) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from matches where id=mid and ended_at is null and auth.uid() in(a,b) and not blocked_with(case when a=auth.uid() then b else a end))
 or exists(select 1 from tasks where id=tid and auth.uid() in(member,concierge) and concierge is not null) $$;

-- selfie check: the pose is chosen here, so an old picture cannot be prepared in advance
create or replace function start_selfie() returns text language plpgsql security definer set search_path=public as $$
declare poses text[]:=array['Hold two fingers beside your cheek','Touch your chin with one finger','Put your open hand beside your face',
 'Give a thumbs up next to your face','Touch your ear','Put your hand on top of your head']; s text;
begin
 select pose into s from private where id=auth.uid();
 if not found then raise exception 'Log in first'; end if;
 if s is null then s:=poses[1+floor(random()*array_length(poses,1))::int]; update private set pose=s where id=auth.uid(); end if;
 return s;
end $$;
create or replace function submit_selfie(p_path text) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or p_path not like auth.uid()::text||'/%' then raise exception 'Bad file'; end if;
 if not exists(select 1 from profiles where id=auth.uid() and photo_url is not null and gender is not null) then raise exception 'Add your gender and at least one photo first'; end if;
 update private set selfie_path=p_path, id_path=null, status='pending', reason=null where id=auth.uid() and status<>'approved' and pose is not null;
 if not found then raise exception 'Take a new selfie'; end if;
end $$;
-- the app removes the files first, then this forgets where they were
create or replace function admin_verify(p_user uuid, p_ok boolean, p_reason text default null) returns void language plpgsql security definer set search_path=public as $$
begin
 if not me_admin() then raise exception 'Admins only'; end if;
 update private set status=case when p_ok then 'approved' else 'rejected' end, reason=p_reason, pose=null, selfie_path=null, id_path=null where id=p_user;
 update profiles p set verified=p_ok, is_creator=p_ok and x.wants_creator, is_concierge=p_ok and x.wants_concierge from private x where p.id=p_user and x.id=p_user;
end $$;
create or replace function admin_clear_ids() returns void language plpgsql security definer set search_path=public as $$
begin
 if not me_admin() then raise exception 'Admins only'; end if;
 update private set id_path=null where id_path is not null;
end $$;

create or replace function admin_act(p_what text, p_id text) returns void language plpgsql security definer set search_path=public as $$
begin
 if not me_admin() then raise exception 'Admins only'; end if;
 if p_what='suspend' then update profiles set suspended=true where id=p_id::uuid and not is_admin;
 elsif p_what='unsuspend' then update profiles set suspended=false where id=p_id::uuid;
 elsif p_what='release' then update tasks set status='open' where id=p_id::bigint and status='held';
 elsif p_what like 'ACCT\_%' then update profiles set subaccount=p_what where id=p_id::uuid;
 elsif p_what='close' then update reports set status='closed' where id=p_id::bigint;
 end if;
end $$;
-- the chat between the two people in a report, and only while there is a report
create or replace function admin_chat(p_report bigint) returns table(sender uuid, body text, created_at timestamptz) language sql stable security definer set search_path=public as $$
 select msg.sender, msg.body, msg.created_at from reports r
 join matches m on m.a=least(r.reporter,r.target) and m.b=greatest(r.reporter,r.target)
 join messages msg on msg.match_id=m.id
 where r.id=p_report and me_admin() order by msg.id $$;

revoke execute on function add_photo(text,text), main_photo(bigint), remove_photo(bigint), set_gender(text), set_prefs(text,int,int), feed(), swipe(uuid,text,boolean),
 unmatch(bigint), in_thread(bigint,bigint), start_selfie(), submit_selfie(text), admin_verify(uuid,boolean,text), admin_clear_ids(), admin_act(text,text), admin_chat(bigint) from public, anon;
grant execute on function add_photo(text,text), main_photo(bigint), remove_photo(bigint), set_gender(text), set_prefs(text,int,int), feed(), swipe(uuid,text,boolean),
 unmatch(bigint), in_thread(bigint,bigint), start_selfie(), submit_selfie(text), admin_verify(uuid,boolean,text), admin_clear_ids(), admin_act(text,text), admin_chat(bigint) to authenticated;

-- admins can remove bad photos and checked selfies
drop policy if exists admin_delete on storage.objects;
create policy admin_delete on storage.objects for delete to authenticated using(bucket_id in('photos','ids') and public.me_admin());
drop policy if exists admin_list on storage.objects;
create policy admin_list on storage.objects for select to authenticated using(bucket_id='photos' and public.me_admin());
