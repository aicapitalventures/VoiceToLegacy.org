-- CF-VTL-VS-003 development-only secret access boundary.
-- Secrets are stored encrypted in Supabase Vault and exposed only to service_role Edge Functions.

create extension if not exists supabase_vault with schema vault;

-- The RPC runs as the caller. Only service_role receives access to the decrypted view.
revoke all on vault.decrypted_secrets from public, anon, authenticated;
grant select on vault.decrypted_secrets to service_role;

create or replace function public.vtl_get_engine_secret(p_secret_name text)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, public, vault, auth
as $$
declare
  secret_value text;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  if p_secret_name not in (
    'CANONFORGE_ENVIRONMENT',
    'CANONFORGE_API_BASE_URL',
    'CANONFORGE_ALLOWED_HOSTS',
    'CANONFORGE_VTL_PROJECT_ID',
    'CANONFORGE_VTL_SERVICE_TOKEN',
    'VTL_CONSENT_SIGNING_SECRET',
    'VTL_AUTHOR_REF_SECRET',
    'VTL_AUTHOR_CONFIRMATION_SECRET'
  ) then
    raise exception 'secret name is not allowlisted';
  end if;

  select decrypted_secret
    into secret_value
    from vault.decrypted_secrets
   where name = 'vtl_bridge_' || p_secret_name
   limit 1;

  if secret_value is null or secret_value = '' then
    raise exception 'development secret is not configured';
  end if;

  return secret_value;
end;
$$;

revoke all on function public.vtl_get_engine_secret(text) from public, anon, authenticated;
grant execute on function public.vtl_get_engine_secret(text) to service_role;

comment on function public.vtl_get_engine_secret(text) is
  'Returns only allowlisted CF-VTL-VS-003 development secrets to service_role Edge Functions.';
