begin;
create table if not exists public.songlist_practice_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  artist text not null check (length(artist) between 1 and 120),
  title text not null check (length(title) between 1 and 160),
  requester text not null default '' check (length(requester) <= 60),
  note text not null default '' check (length(note) <= 300),
  source text not null check (source in ('request','owner')),
  completed boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.songlist_practice_requests enable row level security;
revoke all on public.songlist_practice_requests from public, anon, authenticated;
create index if not exists songlist_practice_requests_owner_idx on public.songlist_practice_requests(user_id,created_at desc);
create or replace function public.add_song_practice_request(p_share_id uuid,p_artist text,p_title text,p_requester text,p_note text)
returns text language plpgsql security definer set search_path = '' as $$
declare u uuid; origin text;
begin
  if p_share_id is null then
    u := auth.uid();
    origin := 'owner';
  else
    select s.user_id into u from public.public_song_list_shares s where s.share_id=p_share_id and s.enabled;
    origin := 'request';
  end if;
  if u is null then return 'unavailable'; end if;
  p_artist := trim(coalesce(p_artist,'')); p_title := trim(coalesce(p_title,''));
  p_requester := trim(coalesce(p_requester,'')); p_note := trim(coalesce(p_note,''));
  if length(p_artist) not between 1 and 120 or length(p_title) not between 1 and 160 or length(p_requester)>60 or length(p_note)>300 then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,0));
  if origin='request' and (select count(*) from public.songlist_practice_requests r where r.user_id=u and r.source='request' and r.created_at>now()-interval '1 hour')>=30 then return 'limited'; end if;
  if origin='request' and (select count(*) from public.songlist_practice_requests r where r.user_id=u and r.source='request' and r.created_at>now()-interval '1 day')>=100 then return 'limited'; end if;
  if exists(select 1 from public.songlist_practice_requests r where r.user_id=u and not r.completed and lower(r.artist)=lower(p_artist) and lower(r.title)=lower(p_title)) then return 'duplicate'; end if;
  insert into public.songlist_practice_requests(user_id,artist,title,requester,note,source) values(u,p_artist,p_title,case when origin='request' then p_requester else '' end,p_note,origin);
  return 'ok';
end;
$$;
create or replace function public.get_my_practice_requests()
returns setof public.songlist_practice_requests language sql stable security definer set search_path = '' as $$
  select * from public.songlist_practice_requests where user_id=auth.uid() order by created_at desc;
$$;
create or replace function public.set_my_practice_request(p_id uuid,p_completed boolean,p_remove boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return false; end if;
  if p_remove then delete from public.songlist_practice_requests where id=p_id and user_id=auth.uid();
  else update public.songlist_practice_requests set completed=p_completed where id=p_id and user_id=auth.uid(); end if;
  return found;
end;
$$;
revoke all on function public.add_song_practice_request(uuid,text,text,text,text) from public;
grant execute on function public.add_song_practice_request(uuid,text,text,text,text) to anon,authenticated;
revoke all on function public.get_my_practice_requests() from public,anon;
grant execute on function public.get_my_practice_requests() to authenticated;
revoke all on function public.set_my_practice_request(uuid,boolean,boolean) from public,anon;
grant execute on function public.set_my_practice_request(uuid,boolean,boolean) to authenticated;
commit;
