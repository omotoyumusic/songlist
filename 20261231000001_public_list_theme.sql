begin;
-- Expose only the validated color of an enabled shared list. Keep the existing RPC intact.
create or replace function public.get_public_song_list_with_theme(p_share_id uuid)
returns table (share_id uuid, display_name text, songs jsonb, main_color text)
language sql stable security definer set search_path = '' as $$
  select result.share_id, result.display_name, result.songs,
    case when (u.raw_user_meta_data->>'main_color') ~ '^#[0-9a-fA-F]{6}$'
      then lower(u.raw_user_meta_data->>'main_color') else '#24804b' end
  from public.get_public_song_list(p_share_id) result
  join public.public_song_list_shares s on s.share_id = result.share_id and s.enabled
  join auth.users u on u.id = s.user_id;
$$;
revoke all on function public.get_public_song_list_with_theme(uuid) from public;
grant execute on function public.get_public_song_list_with_theme(uuid) to anon, authenticated;
commit;
