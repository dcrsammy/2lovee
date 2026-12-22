-- Run once, after schema.sql. Nobody can read another person's position: the app only ever gets whole kilometres.
create table if not exists locations(
 id uuid primary key references profiles on delete cascade,
 lat float8 not null check(lat between -90 and 90), lng float8 not null check(lng between -180 and 180),
 shared boolean not null default true, updated_at timestamptz not null default now());
alter table locations enable row level security;
revoke all on locations from anon, authenticated;

-- positions are blurred to about 1 km and can move once in 10 minutes, so nobody can home in on someone by faking their own
create or replace function set_location(p_lat float8, p_lng float8) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null then raise exception 'Log in first'; end if;
 if p_lat is null or p_lng is null then update locations set shared=false where id=auth.uid(); return; end if;
 insert into locations as l (id,lat,lng) values(auth.uid(), round(p_lat::numeric,2), round(p_lng::numeric,2))
 on conflict(id) do update set shared=true,
  lat=case when l.updated_at<now()-interval '10 minutes' then excluded.lat else l.lat end,
  lng=case when l.updated_at<now()-interval '10 minutes' then excluded.lng else l.lng end,
  updated_at=case when l.updated_at<now()-interval '10 minutes' then now() else l.updated_at end;
end $$;

-- your own row (0 km) tells the app your location is on
create or replace function distances() returns table(id uuid, km int) language sql stable security definer set search_path=public as $$
 select o.id, case when o.id=m.id then 0 else greatest(1, round(12742*asin(least(1, sqrt(
   power(sin(radians(o.lat-m.lat)/2),2) + cos(radians(m.lat))*cos(radians(o.lat))*power(sin(radians(o.lng-m.lng)/2),2))))))::int end
 from locations m join locations o on o.shared join profiles p on p.id=o.id
 where m.id=auth.uid() and m.shared and (o.id=m.id or (me_ok() and p.verified and not p.suspended and not blocked_with(p.id)))
$$;

revoke execute on function set_location(float8,float8), distances() from public, anon;
grant execute on function set_location(float8,float8), distances() to authenticated;
