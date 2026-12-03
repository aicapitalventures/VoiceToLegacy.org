# CF-VTL-VS-003 — Purpose-Specific Consent Review

**Policy:** CF-VTL-CONSENT-001-v1.0-ENG-REVIEW  
**Status:** Engineering approved for technical accuracy; legal approval and retention schedule remain outstanding  
**Public effective:** No  
**Production effective:** No

## 1. Review decision

The three statements below accurately describe the current CanonForge VTL runtime and its processing boundaries. Engineering approval is limited to technical accuracy, purpose separation, and implementation consistency. This is not legal advice or legal sign-off.

The policy is not effective for real author data until legal review confirms the wording, the retention schedule for derived artifacts is defined, and the privacy notice and author-facing workflow are approved.

## 2. Approved engineering wording

### SOURCE_STORAGE

> I authorize Divinityx Publishing Company to store my submitted Voice Discovery transcripts and related source materials in the private Voice to Legacy and CanonForge project environment for source preservation and my review. This permission does not authorize publication or distribution. I may request a retention review or withdraw permission for future processing by contacting the publisher using the address in the Privacy Notice; prior processing and records subject to legal or contractual retention are not automatically erased.

SHA-256: 4ed1775f2c96234a1803f3a1302d3cca6c63a879594822cefd7019e87ba4f1e9

### DETERMINISTIC_SOURCE_ANALYSIS

> I authorize CanonForge Engine to use its current deterministic, rule-based processing to organize my submitted Voice Discovery transcripts into evidence-linked source materials for my private review. This processing does not use a generative AI model, does not independently verify facts, and does not authorize external AI-provider processing, publication, distribution, or transfer of rights. Any future use of an AI model or external provider requires separate, specific consent before that processing.

SHA-256: 4640875c25c039ef0852e99536e8c9678812cb0a1c8c8df3e104fe99df790bfa

### AUTHOR_CORRECTION_PROCESSING

> I authorize CanonForge Engine to process corrections I explicitly submit or confirm, preserve prior source versions, and generate a revised source package for my review. This permission does not constitute manuscript approval, rights transfer, publication, or release authorization. I may withdraw permission for future correction processing by contacting the publisher using the address in the Privacy Notice.

SHA-256: 2ead3d6c19f755470b002f439b1df7cefef018e73269c82a62a6f7071b045988

## 3. Technical findings

1. The current CanonForge VTL runtime uses deterministic sentence segmentation and keyword-based theme tagging. It does not invoke an LLM, transcription service, external AI provider, or external fact-checking service.
2. The purpose formerly labelled AI_SOURCE_ANALYSIS was therefore inaccurate and has been renamed DETERMINISTIC_SOURCE_ANALYSIS across the VTL bridge, browser consent payload, CanonForge API schema, API validation, tests, and SQL constraints.
3. The three checkboxes remain distinct and unchecked by default. The integrated CanonForge flow currently requires all three choices before processing; this must be revisited if the product later offers source preparation without author-correction capability.
4. Withdrawal is supported through a verified publisher request. Authorized operations record a row in voice_discovery_engine_consent_revocations. The bridge checks this table before new CanonForge submissions and blocks processing for a revoked session. The revocation table is private and append-only.
5. Withdrawal stops new submissions; jobs already accepted or in flight may complete. Existing source packages and records are not automatically erased.

## 4. Retention and legal blockers

The current Voice Discovery session schema includes a 365-day retention-review date. CanonForge-derived source artifacts in the existing runtime do not yet have an approved fixed retention period or automated deletion schedule. The Privacy Notice now discloses this gap and states that legal review must establish the policy before real author materials are processed.

## 5. Withdrawal operations runbook

After verifying the requester against the email address on the Voice Discovery session:

~~~sql
insert into public.voice_discovery_engine_consent_revocations
  (session_id, purpose, reason_code, evidence_ref)
values
  ('<verified-session-uuid>', 'SOURCE_STORAGE', 'AUTHOR_WITHDRAWAL_REQUEST', '<support-case-reference>');
~~~

Insert one row for each purpose withdrawn. Do not store email contents or unnecessary personal details in evidence_ref. The unique session/purpose constraint prevents duplicate withdrawal events. The bridge rejects future processing for the session when any revocation row exists.

Do not delete or update consent receipts or revocation records. They are append-only audit evidence.

## 6. Release gate

- Engineering wording: approved.
- Runtime/purpose alignment: corrected.
- Withdrawal enforcement: implemented for future bridge submissions.
- Retention schedule: unresolved.
- Legal review: unresolved.
- Production deployment: prohibited under CF-VTL-VS-003.
