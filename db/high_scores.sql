-- High scores for one game, in its own schema on the shared games Supabase project.
--
-- Thrust Force's board: the `thrust_force` schema (from trench-run's db/high_scores.sql; for
-- another game, replace every `thrust_force` with its schema). Run this in the Supabase SQL
-- editor, then add the schema under Project Settings > Data API > Exposed schemas, or the REST
-- API answers 406 "schema must be one of ...".
--
-- The anon key ships in the browser, so it is public: anon may read the board and add a row,
-- never change or delete one. played_at is set by the server, not the client.
-- level_reached is free text the game shows as-is (Thrust Force sends "Planet 12 - Zoma" or
-- "Daily planet - Zoma": the planet the run ended on), or null.

create schema if not exists thrust_force;

create table if not exists thrust_force.high_scores (
    id bigint generated always as identity primary key,
    username text not null check (char_length(username) between 1 and 16 and username = btrim(username)),
    score integer not null check (score >= 0),
    level_reached text check (char_length(level_reached) <= 64),
    played_at timestamptz not null default now()
);
-- Boards made before level_reached existed, or with its earlier 32-character limit (or a
-- varchar(n) column): the check keeps Postgres's default name, so it can be swapped in place.
alter table thrust_force.high_scores add column if not exists level_reached text;
alter table thrust_force.high_scores
    alter column level_reached type text,
    drop constraint if exists high_scores_level_reached_check,
    add constraint high_scores_level_reached_check check (char_length(level_reached) <= 64);

-- Tables have no order of their own: this index serves `order=score.desc,played_at.asc`
-- (ties go to whoever got there first).
create index if not exists high_scores_rank on thrust_force.high_scores (score desc, played_at asc);

-- ---- Access for the public (anon) key: read every row, add a row, nothing else ----------------
-- Enforced twice: table privileges (what a role may attempt) and row-level security (which rows).
-- A role needs both to touch a row, so a stray future GRANT still opens no updates or deletes.

-- 1. The schema: without USAGE every request fails with "permission denied for schema".
grant usage on schema thrust_force to anon, authenticated;

-- 2. Table privileges. Supabase may grant anon everything on new tables; take it all back first.
--    Insert is per column, so played_at (server clock) and id (identity) can't be supplied by a
--    client. Identity columns need no sequence grant.
revoke all on thrust_force.high_scores from anon, authenticated;
grant select on thrust_force.high_scores to anon, authenticated;
grant insert (username, score, level_reached) on thrust_force.high_scores to anon, authenticated;

-- 3. Row-level security: with it on, only the policies below let rows through.
alter table thrust_force.high_scores enable row level security;

drop policy if exists "anyone reads" on thrust_force.high_scores;
create policy "anyone reads" on thrust_force.high_scores for select to anon, authenticated using (true);

drop policy if exists "anyone adds" on thrust_force.high_scores;
create policy "anyone adds" on thrust_force.high_scores for insert to anon, authenticated with check (true);

-- 4. Have the REST API (PostgREST) pick up the new table and columns now, not on its next restart.
notify pgrst, 'reload schema';
