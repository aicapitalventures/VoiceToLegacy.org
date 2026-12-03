-- CF-VTL-VS-003: append-only consent withdrawal controls.
-- A verified author withdrawal request is recorded by authorized publisher operations.
-- The bridge blocks new CanonForge submissions for any session with a revocation record.

create table if not exists public.voice_discovery_engine_consent_revocations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.voice_discovery_sessions(id) on delete restrict,
  purpose text not null check (
    purpose in (
      'SOURCE_STORAGE',
      'DETERMINISTIC_SOURCE_ANALYSIS',
      'AUTHOR_CORRECTION_PROCESSING'
    )
  ),
  reason_code text not null check (
    reason_code in ('AUTHOR_WITHDRAWAL_REQUEST', 'PRIVACY_REQUEST', 'OTHER')
  ),
  evidence_ref text not null,
  revoked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint voice_discovery_engine_consent_revocations_session_purpose_key
    unique (session_id, purpose)
);

create index if not exists idx_vtl_engine_consent_revocations_session
  on public.voice_discovery_engine_consent_revocations(session_id, revoked_at desc);

alter table public.voice_discovery_engine_consent_revocations enable row level security;
revoke all on table public.voice_discovery_engine_consent_revocations from anon, authenticated;
grant all on table public.voice_discovery_engine_consent_revocations to service_role;

create or replace function public.vtl_engine_consent_revocation_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Voice Discovery engine consent revocations are append-only';
end;
$$;

revoke all on function public.vtl_engine_consent_revocation_immutable() from public, anon, authenticated;
grant execute on function public.vtl_engine_consent_revocation_immutable() to service_role;

drop trigger if exists voice_discovery_engine_consent_revocations_no_update
  on public.voice_discovery_engine_consent_revocations;
create trigger voice_discovery_engine_consent_revocations_no_update
  before update or delete on public.voice_discovery_engine_consent_revocations
  for each row execute function public.vtl_engine_consent_revocation_immutable();

comment on table public.voice_discovery_engine_consent_revocations is
  'Private append-only author consent withdrawal records; future CanonForge processing is blocked for the affected session.';
