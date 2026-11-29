create extension if not exists "pgcrypto";

create table if not exists public.whitelist_applications (
    id uuid primary key default gen_random_uuid(),
    code text not null,
    discord_id text not null,
    discord_username text not null,
    real_name text,
    birth_year integer not null,
    steam_url text not null,
    char_name text not null,
    char_dob text,
    char_origin text not null,
    rp_exp text not null,
    backstory_text text not null,
    q1 text not null,
    q2 text not null,
    q3_answer text not null,
    status text not null default 'pending',
    review_note text,
    reviewed_by text,
    reviewed_at timestamptz,
    created_at timestamptz not null default now()
);

create index if not exists idx_whitelist_apps_discord_created
    on public.whitelist_applications (discord_id, created_at desc);