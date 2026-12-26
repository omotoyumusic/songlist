begin;
-- Both sharing switches must be enabled for access through the main list URL.
create or replace function public.get_public_session_for_list(p_share_id uuid)
returns table(title text,songs jsonb)
language sql stable security definer set search_path = '' as $$
  select result.title, result.songs
  from public.public_song_list_shares l
  join public.songlist_sessions s on s.user_id = l.user_id
  cross join lateral public.get_public_session(s.share_id) result
  where l.share_id = p_share_id and l.enabled and s.enabled
  limit 1;
$$;
revoke all on function public.get_public_session_for_list(uuid) from public;
grant execute on function public.get_public_session_for_list(uuid) to anon, authenticated;
commit;
