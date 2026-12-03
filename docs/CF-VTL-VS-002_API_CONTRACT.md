# CF-VTL-VS-002 — VTL / CanonForge Bridge API

All routes below are server-side Supabase Edge Function routes:

POST /functions/v1/canonforge-vtl-bridge/{action}

The browser sends only the VTL session ID and its session bearer token. It never sends the CanonForge service token, consent HMAC secret, author-confirmation HMAC secret, project ID, or tenant ID.

## Common authentication

Headers:

~~~http
Content-Type: application/json
x-vtl-session-token: <random-token-issued-by-voice-discovery>
~~~

The function hashes the token with SHA-256 and compares it with voice_discovery_sessions.session_token_hash. The session ID and token must match.

## Record engine consents

POST /functions/v1/canonforge-vtl-bridge/consents

~~~json
{
  "voice_discovery_session_id": "<uuid>",
  "consents": {
    "SOURCE_STORAGE": true,
    "DETERMINISTIC_SOURCE_ANALYSIS": true,
    "AUTHOR_CORRECTION_PROCESSING": true
  }
}
~~~

The server reads the source-controlled engineering-reviewed policy, issues one HMAC-SHA256 receipt per purpose, and stores the receipts in voice_discovery_engine_consents. The policy is engineering-approved only; it is not effective for public use pending legal review. Repeating the same action returns the existing receipt set. Partial or mismatched sets fail closed.

## Prepare Author Source Brief

POST /functions/v1/canonforge-vtl-bridge/prepare-source-brief

~~~json
{
  "voice_discovery_session_id": "<uuid>"
}
~~~

Requires a completed session, six stored answers, six complete transcripts, and all three valid signed consent receipts. If transcripts are pending, returns HTTP 409:

~~~json
{ "ok": false, "error": "TRANSCRIPTS_NOT_READY" }
~~~

When ready, the server constructs:

~~~json
{
  "operation": "PREPARE_SOURCE_BRIEF",
  "project_id": "<server-configured-project-id>",
  "source_package": {
    "author_ref": "<pseudonymous-reference>",
    "source_schema_id": "vtl-marpc-002-v1",
    "responses": [
      { "prompt_id": "story", "response_text": "<transcript>" },
      { "prompt_id": "people", "response_text": "<transcript>" },
      { "prompt_id": "experience", "response_text": "<transcript>" },
      { "prompt_id": "signature_legacy", "response_text": "<transcript>" },
      { "prompt_id": "refuse_to_die", "response_text": "<transcript>" },
      { "prompt_id": "desired_impact", "response_text": "<transcript>" }
    ],
    "consent_receipts": [
      { "payload": {}, "signature": "<server HMAC>" }
    ]
  }
}
~~~

The request is sent to CanonForge using a server-held cfv1_ service token and Idempotency-Key. The API base URL host must be explicitly allowlisted. No browser-supplied project or tenant ID is trusted.

## Poll a CanonForge job

POST /functions/v1/canonforge-vtl-bridge/get-job

~~~json
{
  "voice_discovery_session_id": "<uuid>",
  "job_id": "vtj_<id>"
}
~~~

The job ID must be mapped to the authenticated VTL session in the private voice_discovery_engine_jobs table.

## Retrieve an artifact

POST /functions/v1/canonforge-vtl-bridge/get-artifact

~~~json
{
  "voice_discovery_session_id": "<uuid>",
  "artifact_id": "vta_<id>"
}
~~~

The function first confirms the artifact ID appears in a completed CanonForge job belonging to the same VTL session.

## Request author email OTP

POST /functions/v1/canonforge-vtl-bridge/request-author-otp

~~~json
{
  "voice_discovery_session_id": "<uuid>"
}
~~~

The function sends a Supabase Auth email OTP to the email address stored in the authenticated VTL session. The email OTP template must be configured to include the six-digit {{ .Token }} value. No author confirmation is issued by this route.

## Confirm and apply an author correction

POST /functions/v1/canonforge-vtl-bridge/confirm-author-correction

~~~json
{
  "voice_discovery_session_id": "<uuid>",
  "email_otp": "123456",
  "author_confirmed": true,
  "package_id": "<CanonForge package id>",
  "source_version": 1,
  "issued_at": "<ISO-8601 timestamp within 10 minutes>",
  "idempotency_key": "<unique 8-to-128-character key>",
  "corrections": [
    {
      "assertion_id": "<evidence assertion id>",
      "corrected_text": "<author's exact correction>",
      "reason": "<author's explanation>"
    }
  ]
}
~~~

The function verifies the OTP and requires the verified email to match the VTL session email. It confirms the package and source version are current, then signs the exact correction payload using VTL_AUTHOR_CONFIRMATION_SECRET. The secret and signed confirmation envelope remain server-side. The signed request is submitted to CanonForge using the same idempotency key.

## Error handling

The bridge returns stable, sanitized error codes. It never returns database credentials, service tokens, HMAC secrets, raw SQL errors, or upstream stack traces.

The bridge requires The bridge is compiled as a development-only function and rejects the known production Supabase project. It is deployed only to the isolated development project. for every action and CANONFORGE_ENVIRONMENT=development plus exact host allowlisting for CanonForge calls. It is not a production integration.
