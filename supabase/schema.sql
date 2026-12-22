create table profiles(
 id uuid primary key references auth.users on delete cascade,
 name text not null, bio text default '', area text default '', photo_url text,
 age int not null check(age>=18),
 verified boolean not null default false, is_creator boolean not null default false,
 is_concierge boolean not null default false, is_admin boolean not null default false,
 suspended boolean not null default false, creator_paid_until timestamptz,
 price int not null default 1000 check(price between 100 and 500000), category text default '',
 subaccount text, created_at timestamptz default now());
create table private(
 id uuid primary key references profiles on delete cascade,
 dob date not null check(dob <= current_date - interval '18 years'),
 wants_creator boolean default false, wants_concierge boolean default false,
 id_path text, selfie_path text, contact_phone text,
 status text not null default 'none' check(status in('none','pending','approved','rejected')), reason text);
create table swipes(from_id uuid references profiles on delete cascade, to_id uuid references profiles on delete cascade,
 kind text check(kind in('date','creator')), liked boolean not null, primary key(from_id,to_id,kind), created_at timestamptz default now());
create table matches(id bigint generated always as identity primary key, a uuid references profiles on delete cascade, b uuid references profiles on delete cascade, unique(a,b));
create table blocks(blocker uuid references profiles on delete cascade, blocked uuid references profiles on delete cascade, primary key(blocker,blocked));
create table tasks(id bigint generated always as identity primary key,
 member uuid not null references profiles, requested uuid references profiles, concierge uuid references profiles,
 title text not null, place text not null, at timestamptz not null, budget int not null check(budget>=500),
 status text not null default 'open' check(status in('held','open','accepted','paid','started','done','confirmed','cancelled','disputed')),
 created_at timestamptz default now());
create table messages(id bigint generated always as identity primary key, match_id bigint references matches on delete cascade,
 task_id bigint references tasks on delete cascade, sender uuid not null references profiles, body text not null check(length(body) between 1 and 2000),
 created_at timestamptz default now(), check((match_id is null)<>(task_id is null)));
create table posts(id bigint generated always as identity primary key, creator uuid not null references profiles on delete cascade, body text not null, media_path text, created_at timestamptz default now());
create table subscriptions(member uuid references profiles on delete cascade, creator uuid references profiles on delete cascade, until timestamptz not null, primary key(member,creator));
create table reviews(task_id bigint references tasks, from_id uuid references profiles, to_id uuid references profiles, stars int check(stars between 1 and 5), primary key(task_id,from_id));
create table reports(id bigint generated always as identity primary key, reporter uuid references profiles, target uuid references profiles, task_id bigint references tasks,
 reason text not null, status text not null default 'open', resolution text, created_at timestamptz default now());
create table panics(id bigint generated always as identity primary key, user_id uuid references profiles, task_id bigint references tasks, lat float8, lng float8, created_at timestamptz default now());
create table payments(reference text primary key, payer uuid references profiles, kind text check(kind in('subscription','task','creator_fee')), target text, amount int not null, status text not null default 'pending', created_at timestamptz default now());

-- helpers
create function me_ok() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where id=auth.uid() and verified and not suspended) $$;
create function me_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where id=auth.uid() and is_admin) $$;
create function blocked_with(o uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from blocks where (blocker=auth.uid() and blocked=o) or (blocked=auth.uid() and blocker=o)) $$;

create function signup(p_name text, p_dob date, p_creator boolean, p_concierge boolean) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null then raise exception 'Log in first'; end if;
 if p_dob > current_date - interval '18 years' then raise exception 'You must be 18 or older'; end if;
 insert into profiles(id,name,age) values(auth.uid(),p_name,extract(year from age(p_dob)));
 insert into private(id,dob,wants_creator,wants_concierge) values(auth.uid(),p_dob,p_creator,p_concierge);
end $$;

create function submit_verification(p_id text, p_selfie text, p_contact text) returns void language plpgsql security definer set search_path=public as $$
begin
 if p_id not like auth.uid()::text||'/%' or p_selfie not like auth.uid()::text||'/%' then raise exception 'Bad file'; end if;
 update private set id_path=p_id, selfie_path=p_selfie, contact_phone=p_contact, status='pending' where id=auth.uid() and status<>'approved';
end $$;

create function swipe(p_to uuid, p_kind text, p_liked boolean) returns boolean language plpgsql security definer set search_path=public as $$
begin
 if not me_ok() then raise exception 'Get verified first'; end if;
 if p_to=auth.uid() or blocked_with(p_to) then raise exception 'Not allowed'; end if;
 if p_kind='date' and (select count(*) from swipes where from_id=auth.uid() and kind='date' and created_at>now()-interval '1 day')>=50 then raise exception 'Daily swipe limit reached'; end if;
 insert into swipes values(auth.uid(),p_to,p_kind,p_liked) on conflict(from_id,to_id,kind) do update set liked=excluded.liked;
 if p_kind='date' and p_liked and exists(select 1 from swipes where from_id=p_to and to_id=auth.uid() and kind='date' and liked) then
  insert into matches(a,b) values(least(auth.uid(),p_to),greatest(auth.uid(),p_to)) on conflict do nothing;
  return true;
 end if;
 return false;
end $$;

create function post_task(p_title text, p_place text, p_at timestamptz, p_budget int, p_requested uuid default null) returns text language plpgsql security definer set search_path=public as $$
declare s text:='open';
begin
 if not me_ok() then raise exception 'Get verified first'; end if;
 if p_at<now() then raise exception 'Pick a time in the future'; end if;
 if p_requested is not null and (blocked_with(p_requested) or not exists(select 1 from profiles where id=p_requested and is_concierge and verified and not suspended)) then raise exception 'Concierge unavailable'; end if;
 if (p_title||' '||p_place) ~* '\m(sex|escort|massage|drugs?|guns?|weapon|bedroom|hotel room)\M' then s:='held'; end if;
 insert into tasks(member,requested,title,place,at,budget,status) values(auth.uid(),p_requested,p_title,p_place,p_at,p_budget,s);
 return s;
end $$;

create function task_action(p_id bigint, p_action text) returns void language plpgsql security definer set search_path=public as $$
declare t tasks; u uuid:=auth.uid();
begin
 select * into t from tasks where id=p_id for update;
 if not found or u is null then raise exception 'No such task'; end if;
 if p_action='accept' and t.status='open' and t.member<>u and (t.requested is null or t.requested=u) and me_ok() and not blocked_with(t.member)
   and exists(select 1 from profiles where id=u and is_concierge) then update tasks set concierge=u,status='accepted' where id=p_id;
 elsif p_action='decline' and t.status='open' and t.requested=u then update tasks set requested=null where id=p_id;
 elsif p_action='start' and t.status='paid' and t.concierge=u then update tasks set status='started' where id=p_id;
 elsif p_action='finish' and t.status='started' and t.concierge=u then update tasks set status='done' where id=p_id;
 elsif p_action='confirm' and t.status='done' and t.member=u then update tasks set status='confirmed' where id=p_id;
 elsif p_action='cancel' and t.status in('held','open','accepted') and t.member=u then update tasks set status='cancelled' where id=p_id;
 elsif p_action='dispute' and t.status in('paid','started','done') and u in(t.member,t.concierge) then
   update tasks set status='disputed' where id=p_id;
   insert into reports(reporter,target,task_id,reason) values(u,case when u=t.member then t.concierge else t.member end,p_id,'Task dispute');
 else raise exception 'You cannot do that now';
 end if;
end $$;

create function admin_verify(p_user uuid, p_ok boolean, p_reason text default null) returns void language plpgsql security definer set search_path=public as $$
begin
 if not me_admin() then raise exception 'Admins only'; end if;
 update private set status=case when p_ok then 'approved' else 'rejected' end, reason=p_reason where id=p_user;
 update profiles p set verified=p_ok, is_creator=p_ok and x.wants_creator, is_concierge=p_ok and x.wants_concierge from private x where p.id=p_user and x.id=p_user;
end $$;
create function admin_act(p_what text, p_id text) returns void language plpgsql security definer set search_path=public as $$
begin
 if not me_admin() then raise exception 'Admins only'; end if;
 if p_what='suspend' then update profiles set suspended=true where id=p_id::uuid;
 elsif p_what='release' then update tasks set status='open' where id=p_id::bigint and status='held';
 elsif p_what like 'ACCT\_%' then update profiles set subaccount=p_what where id=p_id::uuid;
 elsif p_what='close' then update reports set status='closed' where id=p_id::bigint;
 end if;
end $$;

-- row level security
do $$ declare t text; begin foreach t in array array['profiles','private','swipes','matches','blocks','tasks','messages','posts','subscriptions','reviews','reports','panics','payments'] loop
 execute format('alter table %I enable row level security',t);
 execute format('revoke all on %I from anon, authenticated',t);
 execute format('grant select on %I to authenticated',t);
end loop; end $$;
grant update(name,bio,area,photo_url,price,category) on profiles to authenticated;
grant insert on blocks,messages,posts,reviews,reports,panics to authenticated;

create policy p_read on profiles for select using(id=auth.uid() or me_admin() or (me_ok() and verified and not suspended and not blocked_with(id)));
create policy p_edit on profiles for update using(id=auth.uid()) with check(id=auth.uid());
create policy pr_read on private for select using(id=auth.uid() or me_admin());
create policy s_read on swipes for select using(from_id=auth.uid());
create policy m_read on matches for select using(auth.uid() in(a,b));
create policy b_read on blocks for select using(blocker=auth.uid());
create policy b_add on blocks for insert with check(blocker=auth.uid());
create policy t_read on tasks for select using(auth.uid() in(member,concierge,requested) or me_admin() or
 (status='open' and requested is null and me_ok() and not blocked_with(member) and exists(select 1 from profiles where id=auth.uid() and is_concierge)));
create function in_thread(mid bigint, tid bigint) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from matches where id=mid and auth.uid() in(a,b) and not blocked_with(case when a=auth.uid() then b else a end))
 or exists(select 1 from tasks where id=tid and auth.uid() in(member,concierge) and concierge is not null) $$;
create policy msg_read on messages for select using(in_thread(match_id,task_id));
create policy msg_add on messages for insert with check(sender=auth.uid() and me_ok() and in_thread(match_id,task_id));
create policy post_read on posts for select using(creator=auth.uid() or me_admin() or exists(select 1 from subscriptions where member=auth.uid() and subscriptions.creator=posts.creator and until>now()));
create policy post_add on posts for insert with check(creator=auth.uid() and me_ok() and exists(select 1 from profiles where id=auth.uid() and is_creator and creator_paid_until>now()));
create policy sub_read on subscriptions for select using(auth.uid() in(member,creator));
create policy r_read on reviews for select using(true);
create policy r_add on reviews for insert with check(from_id=auth.uid() and exists(select 1 from tasks t where t.id=task_id and t.status='confirmed' and ((from_id=t.member and to_id=t.concierge) or (from_id=t.concierge and to_id=t.member))));
create policy rep_read on reports for select using(reporter=auth.uid() or me_admin());
create policy rep_add on reports for insert with check(reporter=auth.uid() and status='open' and resolution is null);
create policy pan_read on panics for select using(user_id=auth.uid() or me_admin());
create policy pan_add on panics for insert with check(user_id=auth.uid());
create policy pay_read on payments for select using(payer=auth.uid() or me_admin());

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- storage: photos are public, ids and creator media are private
insert into storage.buckets(id,name,public) values('photos','photos',true),('ids','ids',false),('media','media',false);
create policy up_own on storage.objects for insert to authenticated with check(bucket_id in('photos','ids','media') and (storage.foldername(name))[1]=auth.uid()::text);
create policy read_ids on storage.objects for select to authenticated using(bucket_id='ids' and ((storage.foldername(name))[1]=auth.uid()::text or public.me_admin()));
create policy read_media on storage.objects for select to authenticated using(bucket_id='media' and ((storage.foldername(name))[1]=auth.uid()::text or exists(select 1 from public.posts where media_path=name)));

alter publication supabase_realtime add table messages;

-- called only by the payment webhook; safe to run twice
create function apply_payment(p_ref text, p_kobo bigint) returns void language plpgsql security definer set search_path=public as $$
declare p payments;
begin
 update payments set status='paid' where reference=p_ref and status='pending' and amount*100=p_kobo returning * into p;
 if not found then return; end if;
 if p.kind='task' then
  update tasks set status='paid' where id=p.target::bigint and status='accepted';
  if not found then update payments set status='refund_due' where reference=p_ref; end if;
 elsif p.kind='subscription' then
  insert into subscriptions values(p.payer,p.target::uuid,now()+interval '30 days')
  on conflict(member,creator) do update set until=greatest(subscriptions.until,now())+interval '30 days';
 elsif p.kind='creator_fee' then
  update profiles set creator_paid_until=greatest(coalesce(creator_paid_until,now()),now())+interval '30 days' where id=p.payer;
 end if;
end $$;
revoke execute on function apply_payment(text,bigint) from public, anon, authenticated;
grant execute on function apply_payment(text,bigint) to service_role;
