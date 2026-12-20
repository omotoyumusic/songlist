begin;
create table if not exists public.songlist_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  share_id uuid not null unique default gen_random_uuid(),
  title text not null,
  song_ids jsonb not null default '[]'::jsonb,
  revision bigint not null default 1,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.songlist_sessions enable row level security;
revoke all on public.songlist_sessions from public, anon, authenticated;

create or replace function public.get_my_session()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('share_id',s.share_id,'title',s.title,'song_ids',s.song_ids,'revision',s.revision,'enabled',s.enabled)
  from public.songlist_sessions s where s.user_id=auth.uid();
$$;
create or replace function public.save_my_session(p_title text, p_song_ids jsonb, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); s public.songlist_sessions%rowtype;
begin
  if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if length(trim(coalesce(p_title,''))) not between 1 and 60 or jsonb_typeof(p_song_ids) is distinct from 'array'
     or jsonb_array_length(p_song_ids)>1000 or p_expected_revision is null or p_expected_revision<0
     or exists(select 1 from jsonb_array_elements(p_song_ids) x where jsonb_typeof(x)<>'string' or length(x#>>'{}') not between 1 and 150)
     or (select count(*) from jsonb_array_elements_text(p_song_ids))<>(select count(distinct x) from jsonb_array_elements_text(p_song_ids) x)
  then raise exception 'Invalid session' using errcode='22023'; end if;
  insert into public.songlist_sessions(user_id,title,song_ids,revision,enabled)
    select u,trim(p_title),p_song_ids,1,true where p_expected_revision=0
    on conflict(user_id) do nothing returning * into s;
  if found then return jsonb_build_object('ok',true,'share_id',s.share_id,'revision',s.revision); end if;
  update public.songlist_sessions set title=trim(p_title),song_ids=p_song_ids,revision=revision+1,enabled=true,updated_at=now()
    where user_id=u and revision=p_expected_revision returning * into s;
  if not found then return jsonb_build_object('ok',false); end if;
  return jsonb_build_object('ok',true,'share_id',s.share_id,'revision',s.revision);
end;
$$;
create or replace function public.stop_my_session(p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); s public.songlist_sessions%rowtype;
begin
  if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.songlist_sessions set enabled=false,revision=revision+1,updated_at=now()
    where user_id=u and revision=p_expected_revision returning * into s;
  if not found then return jsonb_build_object('ok',false); end if;
  return jsonb_build_object('ok',true,'revision',s.revision);
end;
$$;
create or replace function public.get_public_session(p_share_id uuid)
returns table(title text,songs jsonb) language sql stable security definer set search_path = '' as $$
 select s.title,coalesce((select jsonb_agg(jsonb_build_object(
   'id',song->'id','artist',song->'artist','title',song->'title',
   'key',song->'key','transpose',song->'transpose') order by chosen.ordinality)
   from jsonb_array_elements_text(s.song_ids) with ordinality chosen(id,ordinality)
   join lateral (select item as song from jsonb_array_elements(l.songs) item where item->>'id'=chosen.id limit 1) x on true
 ),'[]'::jsonb)
 from public.songlist_sessions s join public.song_lists l on l.user_id=s.user_id
 where s.share_id=p_share_id and s.enabled limit 1;
$$;
revoke all on function public.get_my_session() from public,anon;
revoke all on function public.save_my_session(text,jsonb,bigint) from public,anon;
revoke all on function public.get_public_session(uuid) from public;
revoke all on function public.stop_my_session(bigint) from public,anon;
grant execute on function public.stop_my_session(bigint) to authenticated;
grant execute on function public.get_my_session() to authenticated;
grant execute on function public.save_my_session(text,jsonb,bigint) to authenticated;
grant execute on function public.get_public_session(uuid) to anon,authenticated;
commit;
