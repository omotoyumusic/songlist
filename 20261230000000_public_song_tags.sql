begin;
create or replace function public.songlist_public_songs(p_songs jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s->'id', 'artist', s->'artist', 'artistKana', s->'artistKana',
    'title', s->'title', 'songKana', s->'songKana',
    'artistSortIndex', s->'artistSortIndex', 'titleSortIndex', s->'titleSortIndex',
    'key', s->'key', 'transpose', s->'transpose', 'lastSung', s->'lastSung', 'visible', true,
    'extra', jsonb_build_object('tags', coalesce((
      select jsonb_agg(tag order by ordinality)
      from jsonb_array_elements(case when jsonb_typeof(s #> '{extra,tags}')='array' then s #> '{extra,tags}' else '[]'::jsonb end) with ordinality as t(tag,ordinality)
      where jsonb_typeof(tag)='string' and length(tag #>> '{}') between 1 and 40
    ),'[]'::jsonb)),
    'singingMonths', public.songlist_public_months(s),
    'singingCount', case
      when jsonb_typeof(s #> '{extra,practice,history}') = 'array' then (
        select count(distinct record->>'id')
        from jsonb_array_elements(s #> '{extra,practice,history}') as records(record)
        where coalesce(record->>'id', '') <> '' and public.songlist_valid_history_date(record->>'date')
      )
      when public.songlist_valid_history_date(s->>'lastSung') then 1 else 0 end
  ) order by n), '[]'::jsonb)
  from jsonb_array_elements(p_songs) with ordinality as x(s,n)
  where coalesce(s->'visible', 'true'::jsonb) <> 'false'::jsonb;
$$;
revoke all on function public.songlist_public_songs(jsonb) from public, anon, authenticated;
commit;
