-- CF-VTL-VS-003 development-only baseline.
-- Clean schema for synthetic integration tests. No production records are copied.

create table if not exists public.voice_discovery_sessions (
  id uuid primary key default gen_random_uuid(),
  reference_id text not null unique,
  full_name text not null,
  email text not null,
  phone text not null,
  city text,
  state text,
  preferred_contact_method text not null check (
    preferred_contact_method in ('email', 'phone', 'text', 'zoom')
  ),
  best_contact_time text,
  consent_to_contact boolean not null,
  privacy_acknowledged boolean not null,
  recording_consent boolean not null default false,
  transcription_consent boolean not null default false,
  consent_text_version text not null default 'vtl-marpc-002-v1',
  prompt_version text not null default 'vtl-marpc-002-v1',
  source_page text not null default '/start/',
  discovery_mode text not null default 'voice_recording' check (
    discovery_mode = 'voice_recording'
  ),
  status text not null default 'started' check (
    status in ('started', 'uploading', 'complete', 'abandoned', 'failed')
  ),
  session_token_hash text not null,
  submission_ip_hash text,
  user_agent_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  retention_review_at timestamptz not null default (now() + interval '365 days')
);

create table if not exists public.voice_discovery_answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.voice_discovery_sessions(id) on delete cascade,
  prompt_key text not null check (
    prompt_key in (
      'story', 'people', 'experience', 'signature_legacy',
      'refuse_to_die', 'desired_impact'
    )
  ),
  prompt_version text not null default 'vtl-marpc-002-v1',
  answer_order smallint not null check (answer_order between 1 and 6),
  object_path text not null unique,
  audio_mime_type text not null,
  duration_seconds numeric not null check (
    duration_seconds >= 0 and duration_seconds <= 3600
  ),
  recording_status text not null default 'uploading' check (
    recording_status in ('local', 'uploading', 'stored', 'failed')
  ),
  transcription_status text not null default 'awaiting_transcription' check (
    transcription_status in (
      'not_requested', 'awaiting_transcription', 'processing', 'complete', 'failed'
    )
  ),
  transcript_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stored_at timestamptz,
  transcribed_at timestamptz,
  constraint voice_discovery_answers_session_prompt_key
    unique (session_id, prompt_key),
  constraint voice_discovery_answers_session_order_key
    unique (session_id, answer_order)
);

create index if not exists idx_voice_discovery_sessions_email
  on public.voice_discovery_sessions(email);
create index if not exists idx_voice_discovery_answers_session
  on public.voice_discovery_answers(session_id, answer_order);

alter table public.voice_discovery_sessions enable row level security;
alter table public.voice_discovery_answers enable row level security;

revoke all on table public.voice_discovery_sessions from anon, authenticated;
revoke all on table public.voice_discovery_answers from anon, authenticated;
grant all on table public.voice_discovery_sessions to service_role;
grant all on table public.voice_discovery_answers to service_role;

comment on table public.voice_discovery_sessions is
  'Isolated VTL development session schema. Synthetic-only during CF-VTL-VS-003.';
comment on table public.voice_discovery_answers is
  'Isolated VTL development prompt-answer schema. Synthetic-only during CF-VTL-VS-003.';
