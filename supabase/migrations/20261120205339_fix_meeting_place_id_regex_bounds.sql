begin;

create or replace function marketplace_private.valid_meeting_reference(provider text, place_id text)
returns boolean
language sql
immutable
set search_path=''
as $$
  select coalesce((provider is null and place_id is null)
      or (provider = 'google' and char_length(place_id) between 6 and 256
          and place_id ~ '^[A-Za-z0-9_-]+$')
      or (provider = 'western' and place_id = any(array[
        'UCC','WL','NSC','SSC','UC','MC','PAB','WSRC','WSSB','WSC','AH','SEB','IVEY','CC'
      ])), false);
$$;

commit;
