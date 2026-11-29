-- 20261129_annotation_identity.sql
--
-- A note's identity was (user, book, page, sentence, type). `type` is derived from whether the note
-- has text, so giving a highlight a note (or clearing one) moved the row to a different identity:
-- the upsert inserted the new row and stranded the old one, and both then pulled back to the device.
--
-- Identity is now the location alone. `type` stays as a label for the current content.
--
-- Run this ONCE in the Supabase SQL editor (or via the Supabase CLI) AFTER 20261128_sync_v2.sql.
-- The client is updated in the same change; a database with the old constraint would reject its
-- location-only upserts, so run this before shipping the new client.

begin;

-- Keep the column honest for existing rows before they are compared.
update public.user_annotations
  set type = case when coalesce(note_text, '') <> '' then 'note' else 'highlight' end
  where type is distinct from case when coalesce(note_text, '') <> '' then 'note' else 'highlight' end;

-- At most one row per location can survive. Where the bug left a highlight and a note, keep the row
-- that still carries the reader's text: a live row over a tombstone, then one with note text, then
-- the newest. Ties fall back to the row id so the choice is deterministic.
with ranked as (
  select id,
         row_number() over (
           partition by user_id, book_title, page, sentence_idx
           order by (deleted_at is null) desc,
                    (coalesce(note_text, '') <> '') desc,
                    updated_at desc nulls last,
                    created_at desc nulls last,
                    id
         ) as position
  from public.user_annotations
)
delete from public.user_annotations a
using ranked r
where a.id = r.id
  and r.position > 1;

alter table public.user_annotations
  drop constraint if exists user_annotations_uniq;

create unique index if not exists user_annotations_location_uniq
  on public.user_annotations (user_id, book_title, page, sentence_idx);

commit;
