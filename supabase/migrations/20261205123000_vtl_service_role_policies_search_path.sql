-- CF-VTL-VS-003: make the server-only RLS intent explicit and pin trigger search paths.
-- service_role is the only granted application role; anon/authenticated remain unprivileged.

drop policy if exists vtl_service_role_all on public.voice_discovery_sessions;
create policy vtl_service_role_all
  on public.voice_discovery_sessions
  for all to service_role
  using (true)
  with check (true);

drop policy if exists vtl_service_role_all on public.voice_discovery_answers;
create policy vtl_service_role_all
  on public.voice_discovery_answers
  for all to service_role
  using (true)
  with check (true);

drop policy if exists vtl_service_role_all on public.voice_discovery_engine_consents;
create policy vtl_service_role_all
  on public.voice_discovery_engine_consents
  for all to service_role
  using (true)
  with check (true);

drop policy if exists vtl_service_role_all on public.voice_discovery_engine_jobs;
create policy vtl_service_role_all
  on public.voice_discovery_engine_jobs
  for all to service_role
  using (true)
  with check (true);

drop policy if exists vtl_service_role_all on public.voice_discovery_engine_consent_revocations;
create policy vtl_service_role_all
  on public.voice_discovery_engine_consent_revocations
  for all to service_role
  using (true)
  with check (true);

alter function public.vtl_engine_consent_receipt_immutable()
  set search_path = pg_catalog;
alter function public.vtl_engine_consent_revocation_immutable()
  set search_path = pg_catalog;
