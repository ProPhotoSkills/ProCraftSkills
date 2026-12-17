-- ProCraftSkills · SQL 1 · Grundlage (Beiträge, Antworten, Stimmen, Meldungen, Übersetzungs-Bremse)
-- Stand 11.12.2026 · NICHT ausgeführt. Läuft im gewählten Supabase-Projekt (Vorschlag: zuerst TEST-Projekt, dann „Web Login“).
-- Alle Tabellen mit Vorsilbe pcs_ – berührt keine space_-, lc_- oder Coach-Tabellen.

create table if not exists public.pcs_posts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  typ         text not null check (typ in ('zeigen','frage','hilfe','kopie','marke','bericht')),
  handwerk    text not null check (handwerk in ('glas','textil','keramik','faerben','stickerei','leder','silber','holz','recht','export')),
  land        text check (land ~ '^[a-z]{2}$'),
  titel       text not null check (char_length(titel) between 4 and 160),
  text        text not null default '' check (char_length(text) <= 8000),
  bilder      text[] not null default '{}' check (cardinality(bilder) <= 6),
  sprache     text not null default 'es',
  autor       text not null default 'Werkstatt' check (char_length(autor) <= 40),
  beleg_hash  text check (beleg_hash ~ '^[0-9a-f]{64}$'),           -- SHA-256 über [titel, text, bilder], vom Worker
  geloest     boolean not null default false,
  stimmen     int not null default 0,
  antworten   int not null default 0,
  versteckt   boolean not null default false,
  erstellt    timestamptz not null default now()                    -- Zeit des Belegs = Datenbank-Zeit
);
create index if not exists pcs_posts_neu on public.pcs_posts (id desc) where not versteckt;
create index if not exists pcs_posts_typ on public.pcs_posts (typ, id desc);

create table if not exists public.pcs_antworten (
  id        bigint generated always as identity primary key,
  post_id   bigint not null references public.pcs_posts(id) on delete cascade,
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text      text not null check (char_length(text) between 2 and 5000),
  sprache   text not null default 'es',
  autor     text not null default 'member',
  beste     boolean not null default false,
  versteckt boolean not null default false,
  erstellt  timestamptz not null default now()
);
create table if not exists public.pcs_stimmen (
  post_id bigint not null references public.pcs_posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  primary key (post_id, user_id)
);
create table if not exists public.pcs_meldungen (
  id        bigint generated always as identity primary key,
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  art       text not null check (art in ('post','antwort')),
  ziel_id   bigint not null,
  grund     text not null check (grund in ('beleidigung','hass','spam','illegal','gewalt_sex','rechte','kopie','sonstiges')),
  text      text not null default '',
  erledigt  boolean not null default false,
  erstellt  timestamptz not null default now()
);
create table if not exists public.pcs_uebersetzen_zaehler (
  user_id uuid not null, stunde timestamptz not null, anzahl int not null default 0,
  primary key (user_id, stunde)
);

-- Antwort-Zähler
create or replace function public.pcs_antwort_zaehlen() returns trigger language plpgsql security definer set search_path = public as $$
begin update pcs_posts set antworten = antworten + 1 where id = new.post_id; return new; end $$;
drop trigger if exists pcs_antwort_zaehlen on public.pcs_antworten;
create trigger pcs_antwort_zaehlen after insert on public.pcs_antworten for each row execute function public.pcs_antwort_zaehlen();

-- Stimme an/aus
create or replace function public.pcs_stimme(p_post bigint) returns boolean language plpgsql security definer set search_path = public as $$
declare an boolean;
begin
  if auth.uid() is null then raise exception 'pcs_anmeldung'; end if;
  delete from pcs_stimmen where post_id = p_post and user_id = auth.uid();
  if found then update pcs_posts set stimmen = greatest(stimmen - 1, 0) where id = p_post; return false; end if;
  insert into pcs_stimmen (post_id, user_id) values (p_post, auth.uid());
  update pcs_posts set stimmen = stimmen + 1 where id = p_post; return true;
end $$;

-- Übersetzen: höchstens p_max neue Übersetzungen je Konto und Stunde
create or replace function public.pcs_uebersetzen_zaehlen(p_max int) returns int language plpgsql security definer set search_path = public as $$
declare n int; h timestamptz := date_trunc('hour', now());
begin
  if auth.uid() is null then raise exception 'pcs_anmeldung'; end if;
  insert into pcs_uebersetzen_zaehler (user_id, stunde, anzahl) values (auth.uid(), h, 1)
    on conflict (user_id, stunde) do update set anzahl = pcs_uebersetzen_zaehler.anzahl + 1 returning anzahl into n;
  if n > p_max then raise exception 'pcs_zu_viel'; end if;
  return n;
end $$;

-- Zugriff (RLS): lesen alle, schreiben nur eigene; Zähler/Stimmen/Belege nur über Funktionen
alter table public.pcs_posts enable row level security;
alter table public.pcs_antworten enable row level security;
alter table public.pcs_stimmen enable row level security;
alter table public.pcs_meldungen enable row level security;
alter table public.pcs_uebersetzen_zaehler enable row level security;

drop policy if exists pcs_posts_lesen on public.pcs_posts;
create policy pcs_posts_lesen on public.pcs_posts for select using (not versteckt or user_id = auth.uid());
drop policy if exists pcs_posts_schreiben on public.pcs_posts;
create policy pcs_posts_schreiben on public.pcs_posts for insert to authenticated with check (user_id = auth.uid() and stimmen = 0 and antworten = 0 and not versteckt);
drop policy if exists pcs_antworten_lesen on public.pcs_antworten;
create policy pcs_antworten_lesen on public.pcs_antworten for select using (not versteckt or user_id = auth.uid());
drop policy if exists pcs_antworten_schreiben on public.pcs_antworten;
create policy pcs_antworten_schreiben on public.pcs_antworten for insert to authenticated with check (user_id = auth.uid() and not beste and not versteckt);
drop policy if exists pcs_stimmen_eigene on public.pcs_stimmen;
create policy pcs_stimmen_eigene on public.pcs_stimmen for select to authenticated using (user_id = auth.uid());
drop policy if exists pcs_meldungen_schreiben on public.pcs_meldungen;
create policy pcs_meldungen_schreiben on public.pcs_meldungen for insert to authenticated with check (user_id = auth.uid());
-- kein update/delete für Nutzer (Belege bleiben unverändert); Löschen per support@ wie bei space

revoke all on function public.pcs_stimme(bigint) from public, anon;
grant execute on function public.pcs_stimme(bigint) to authenticated;
revoke all on function public.pcs_uebersetzen_zaehlen(int) from public, anon;
grant execute on function public.pcs_uebersetzen_zaehlen(int) to authenticated;
