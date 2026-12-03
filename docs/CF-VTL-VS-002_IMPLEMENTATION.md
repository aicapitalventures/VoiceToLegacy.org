# CF-VTL-VS-002 — Server-Side CanonForge Bridge

**Repository:** aicapitalventures/VoiceToLegacy.org  
**Branch:** feature/cf-vtl-vs-002-canonforge-bridge  
**Base commit:** db74d094a320df64ce99ae0b87957360dcf0d126  
**Status:** Implemented in isolated Git branch; not deployed  
**Production data:** No production database or Edge Function was changed

## 1. Verified production baseline

Read-only inspection of the connected Supabase project cywudaqttafinhujonvu confirmed:

- Project status was ACTIVE_HEALTHY.
- The deployed voice-discovery Edge Function was ACTIVE at version 2 with gateway JWT verification disabled.
- The deployed function authenticates a session using a SHA-256 digest of a random session token.
- It validates the six canonical prompt IDs.
- It creates short-lived signed upload URLs and stores clips in the private voice-discovery-recordings bucket.
- It persists voice_discovery_sessions and voice_discovery_answers, including transcript_text and transcription_status.
- The deployed function marks transcripts awaiting_transcription; the inspected source does not invoke a transcription provider.
- The VTL repository did not contain the deployed Edge Function source. The source is stored in Supabase, not in the GitHub repository.
- The deployed function's upload behavior contradicted the prior public privacy notice, which stated clips were not uploaded.

This branch corrects the disclosure draft and adds a source-controlled CanonForge bridge. It does not redeploy the existing voice-discovery function.

## 2. Implemented server-side components

### CanonForge client

supabase/functions/_shared/canonforge-client.ts implements:

- POST /internal/v1/vtl/jobs for PREPARE_SOURCE_BRIEF.
- POST /internal/v1/vtl/jobs for APPLY_AUTHOR_CORRECTION.
- GET /internal/v1/vtl/jobs/{job_id}.
- GET /internal/v1/vtl/artifacts/{artifact_id}.
- Server-only Bearer service authentication.
- Idempotency-Key propagation.
- Strict HTTPS and exact host allowlisting.
- Sanitized upstream errors.

The CanonForge API host must be explicitly included in CANONFORGE_ALLOWED_HOSTS. The bridge refuses to call CanonForge unless CANONFORGE_ENVIRONMENT=development.

### Consent receipt issuer

POST /functions/v1/canonforge-vtl-bridge/consents:

1. Authenticates the existing VTL session using x-vtl-session-token and the stored token digest.
2. Requires the existing recording and transcription permissions.
3. Requires three separate, unchecked-by-default user choices:
   - SOURCE_STORAGE
   - DETERMINISTIC_SOURCE_ANALYSIS
   - AUTHOR_CORRECTION_PROCESSING
4. Validates server-controlled policy versions and exact text hashes.
5. Derives a pseudonymous author reference.
6. Issues HMAC-SHA256 signed consent receipts.
7. Persists the receipt payload and signature in a private, append-only table.

The browser cannot issue or forge the HMAC signatures. The signed receipt is created only by the server after the authenticated VTL session and explicit purpose choices are checked.

### Source preparation adapter

POST /functions/v1/canonforge-vtl-bridge/prepare-source-brief:

- Requires a completed VTL session.
- Requires all six prompt answers to be stored and all six transcripts to have transcription_status=complete.
- Requires all three signed consent receipts.
- Preserves vtl-marpc-002-v1.
- Maps prompt keys without renaming them.
- Sends the source package to the configured CanonForge development API.
- Uses a content-derived idempotency key.
- Stores the CanonForge job reference against the VTL session.

If transcription is not complete, it returns TRANSCRIPTS_NOT_READY and does not send a source package to CanonForge.

### Author authentication and confirmation signer

POST /functions/v1/canonforge-vtl-bridge/request-author-otp sends a Supabase Auth email OTP to the email address bound to the VTL session.

POST /functions/v1/canonforge-vtl-bridge/confirm-author-correction:

- Requires the authenticated VTL session.
- Verifies the email OTP through Supabase Auth.
- Requires the verified email to match the session email.
- Requires the author to explicitly submit author_confirmed=true.
- Requires a current package and source version.
- Requires a valid, purpose-specific correction-processing consent receipt.
- Creates a short-lived, HMAC-SHA256 signed confirmation envelope.
- Submits the correction through the CanonForge service API.
- Uses a deterministic nonce derived from the session and idempotency key so retries cannot create a second authorization for the same request.

The confirmation signature and CanonForge service token are never returned to browser code.

## 3. Persistence

The source-only migration is:

supabase/migrations/20261202190000_vtl_canonforge_bridge.sql

It creates:

- public.voice_discovery_engine_consents: append-only, purpose-specific signed receipts.
- public.voice_discovery_engine_jobs: private mapping of VTL sessions to CanonForge job IDs and sanitized job responses.

Both tables have RLS enabled. anon and authenticated receive no table privileges. Only the server-side service_role is granted access.

**The migration has not been applied to any Supabase project.** No production schema was changed.

## 4. Recorder and privacy reconciliation

The production start/index.html in the inspected main branch configured the recorder with the production Supabase Functions URL. The deployed voice-discovery Edge Function accepts sessions, authorizes signed uploads, verifies uploaded objects, and records completion. Therefore the previous statement that clips remained only in browser memory was not accurate for the configured production submission path.

This branch:

- Corrects the privacy disclosure to describe the actual private-storage upload path.
- States that the inspected deployed function does not invoke a transcription provider.
- States that CanonForge source analysis is not connected in production.
- Adds three separate draft consent choices.
- Removes the production Supabase URL from the branch's recorder configuration.
- Removes the production lead-submission URL from the branch's written-intake configuration.
- Disables the backend validation page's production endpoint.
- Disables microphone recording and backend submission in this isolated preview until a development backend is explicitly configured.

The privacy copy and three purpose-specific statements passed engineering accuracy review only. Legal review remains outstanding; they are not effective production notices.

## 5. Development-only environment

The bridge fails closed unless Development-only function profile is compiled into this isolated branch; the function also blocks the known production Supabase project..

CanonForge calls additionally require:

- CANONFORGE_ENVIRONMENT=development
- CANONFORGE_API_BASE_URL
- CANONFORGE_ALLOWED_HOSTS
- CANONFORGE_VTL_PROJECT_ID
- CANONFORGE_VTL_SERVICE_TOKEN

The service token must be provisioned in the CanonForge development database for the correct existing tenant/project and the minimum VTL scopes. No service token was provisioned by this branch implementation.

Required Supabase Edge Function secrets:

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEYS
- SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEYS
- VTL_BRIDGE_ENVIRONMENT=development
- VTL_CONSENT_SIGNING_SECRET (at least 32 bytes)
- VTL_AUTHOR_CONFIRMATION_SECRET (at least 32 bytes; must match CanonForge's verifier secret)
- VTL_AUTHOR_REF_SECRET (at least 32 bytes)
- The exact consent policy is pinned in consent-policy.ts and consent-policy.engineering-review.json. It is engineering-approved only, pending legal review.
- The CanonForge development variables are stored in Supabase Vault and retrieved through the service_role-only vtl_get_engine_secret RPC.

The function must be deployed with gateway JWT verification disabled because it performs its own session-token and email-OTP authorization. This setting must be applied only to an isolated development Supabase project.

## 6. Verification

The branch includes:

- Deno unit tests for canonical JSON, SHA-256, HMAC verification, consent policy validation, receipt signing, author-confirmation signing, API request construction, service authentication headers, idempotency, host allowlisting, and upstream error handling.
- Branch-safety tests that assert the written intake, recorder, and backend-test page contain no production endpoint.
- An optional live integration test that submits only synthetic six-prompt content to an explicitly allowlisted CanonForge development API, verifies idempotent replay, polls the job, and fetches all generated artifacts.
- A GitHub Actions workflow that type-checks the Edge Function, runs the Deno tests, and checks browser JavaScript syntax.

The live integration test is disabled unless CF_VTL_INTEGRATION_TESTS=true and all development credentials are supplied. It also requires CANONFORGE_ENVIRONMENT=development and an exact allowlisted host.

## 7. Explicit blockers

1. The CanonForge GitHub branch contains the runtime code, but no reachable development API host was supplied or found. The runtime has not been deployed.
2. No CanonForge VTL service token or existing CanonForge project ID was provisioned for this VTL service identity.
3. The isolated development project must receive the clean VTL schema baseline, the committed bridge migration, and the Vault secret RPC migration before deployment.
4. The consent language is engineering-reviewed and hash-pinned. Legal review and a fixed retention schedule for derived CanonForge artifacts remain outstanding before any real author material is processed. Withdrawal enforcement is implemented as an append-only revocation record checked before new bridge submissions; publisher identity verification and the manual request-handling procedure must be operationally staffed.
5. Supabase Auth email OTP delivery and the six-digit OTP email template must be confirmed in an isolated development project.
6. No transcription provider is active in the inspected VTL Edge Function. Source preparation will correctly remain blocked until all six transcript fields are complete.
7. The new Edge Function has not been deployed. The development preview remains intentionally disconnected.
8. GitHub Actions must complete before the code is considered CI-verified.

No real author recordings were read, transcribed, submitted, or processed by this branch. No production function, database, secret, payment path, repository main branch, or deployment was changed.
