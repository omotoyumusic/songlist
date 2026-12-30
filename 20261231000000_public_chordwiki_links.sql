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
    ),'[]'::jsonb)) || case
      when jsonb_typeof(s #> '{extra,chordWikiUrl}') = 'string'
        and length(s #>> '{extra,chordWikiUrl}') <= 4096
        and (s #>> '{extra,chordWikiUrl}') ~ '^https://((ja|en|www)[.])?chordwiki[.]org/(wiki/[^?#[:space:]]|wiki[.]cgi[?][^#[:space:]])[^[:space:]]*$'
      then jsonb_build_object('chordWikiUrl', s #> '{extra,chordWikiUrl}')
      else '{}'::jsonb end,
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
-- Verify the public fields against fixtures without changing any song records.
do $check$
declare result jsonb;
begin
  result := public.songlist_public_songs('[
    {"id":"one","notes":"private","extra":{"tags":["tag"],"chordWikiUrl":"https://ja.chordwiki.org/wiki/Test?key=1#top","practice":{"history":[{"id":"r","date":"2026-12-01"}]}}},
    {"id":"two","visible":false,"extra":{"chordWikiUrl":"https://ja.chordwiki.org/wiki/Hidden"}},
    {"id":"three","extra":{"chordWikiUrl":"https://ja.chordwiki.org.example.com/wiki/Test"}},
    {"id":"four","extra":{"chordWikiUrl":"https://ja.chordwiki.org/wiki.cgi?c=view&p=Test"}}
  ]'::jsonb);
  if jsonb_array_length(result) <> 3 or result->0 ? 'notes'
    or result #> '{0,extra}' is distinct from '{"tags":["tag"],"chordWikiUrl":"https://ja.chordwiki.org/wiki/Test?key=1#top"}'::jsonb
    or result #>> '{0,singingCount}' is distinct from '1'
    or result #>> '{0,singingMonths,2026-12}' is distinct from '1'
    or result #> '{1,extra}' is distinct from '{"tags":[]}'::jsonb
    or result #>> '{2,extra,chordWikiUrl}' is distinct from 'https://ja.chordwiki.org/wiki.cgi?c=view&p=Test'
  then raise exception 'Unexpected public song projection'; end if;
end $check$;
commit;
