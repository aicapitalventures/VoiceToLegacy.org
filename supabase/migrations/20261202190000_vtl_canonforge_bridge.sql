-- CF-VTL-VS-002
-- Private, append-only engine-consent receipts and scoped CanonForge job references.
-- Source-only migration: do not apply to the production project from this branch.

create table if not exists public.voice_discovery_engine_consents (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.voice_discovery_sessions(id) on delete restrict,
  author_ref text not null,
  purpose text not null check (
    purpose in ('SOURCE_STORAGE', 'DETERMINISTIC_SOURCE_ANALYSIS', 'AUTHOR_CORRECTION_PROCESSING')
  ),
  decision text not null check (decision in ('GRANTED', 'DENIED', 'REVOKED')),
  consent_version text not null,
  consent_text_hash text not null check (consent_text_hash ~ '^[a-f0-9]{64}$'),
  evidence_ref text not null,
  receipt_payload_json jsonb not null,
  signature text not null check (signature ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint voice_discovery_engine_consents_session_purpose_version_key
    unique (session_id, purpose, consent_version)
);

create index if not exists idx_vtl_engine_consents_session
  on public.voice_discovery_engine_consents(session_id, issued_at);

create table if not exists public.voice_discovery_engine_jobs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.voice_discovery_sessions(id) on delete restrict,
  canonforge_job_id text not null unique,
  operation text not null check (
    operation in ('PREPARE_SOURCE_BRIEF', 'APPLY_AUTHOR_CORRECTION')
  ),
  idempotency_key text not null,
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  response_json jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voice_discovery_engine_jobs_session_operation_key
    unique (session_id, operation, idempotency_key)
);

create index if not exists idx_vtl_engine_jobs_session_created
  on public.voice_discovery_engine_jobs(session_id, created_at desc);

alter table public.voice_discovery_engine_consents enable row level security;
alter table public.voice_discovery_engine_jobs enable row level security;

revoke all on table public.voice_discovery_engine_consents from anon, authenticated;
revoke all on table public.voice_discovery_engine_jobs from anon, authenticated;
grant all on table public.voice_discovery_engine_consents to service_role;
grant all on table public.voice_discovery_engine_jobs to service_role;

create or replace function public.vtl_engine_consent_receipt_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Voice Discovery engine consent receipts are append-only';
end;
$$;

revoke all on function public.vtl_engine_consent_receipt_immutable() from public, anon, authenticated;
grant execute on function public.vtl_engine_consent_receipt_immutable() to service_role;

drop trigger if exists voice_discovery_engine_consents_no_update
  on public.voice_discovery_engine_consents;
create trigger voice_discovery_engine_consents_no_update
  before update or delete on public.voice_discovery_engine_consents
  for each row execute function public.vtl_engine_consent_receipt_immutable();

comment on table public.voice_discovery_engine_consents is
  'Private, server-issued, HMAC-signed purpose-specific consent evidence for CanonForge processing.';
comment on table public.voice_discovery_engine_jobs is
  'Private mapping between a Voice Discovery session and its scoped CanonForge job references.';
