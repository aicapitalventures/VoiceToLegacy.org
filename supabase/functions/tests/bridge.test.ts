import {
  canonicalJson,
  deriveAuthorRef,
  hmacSha256Hex,
  sha256Hex,
  verifyHmacSha256,
} from "../_shared/crypto.ts";
import {
  createAuthorConfirmation,
  createConsentReceipts,
  parseConsentPolicy,
  REQUIRED_CONSENT_PURPOSES,
} from "../_shared/consent.ts";
import {
  CanonForgeApiError,
  createCanonForgeClient,
} from "../_shared/canonforge-client.ts";

function assert(condition: unknown, message = "assertion failed"): asserts condition {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message = "values differ") {
  if (actual !== expected) {
    throw new Error(message + ": expected " + String(expected) + ", got " + String(actual));
  }
}

const policy = {
  SOURCE_STORAGE: {
    consent_version: "CF-VTL-CONSENT-001-v1.0-ENG-REVIEW",
    consent_text_hash: "4ed1775f2c96234a1803f3a1302d3cca6c63a879594822cefd7019e87ba4f1e9",
  },
  DETERMINISTIC_SOURCE_ANALYSIS: {
    consent_version: "CF-VTL-CONSENT-001-v1.0-ENG-REVIEW",
    consent_text_hash: "4640875c25c039ef0852e99536e8c9678812cb0a1c8c8df3e104fe99df790bfa",
  },
  AUTHOR_CORRECTION_PROCESSING: {
    consent_version: "CF-VTL-CONSENT-001-v1.0-ENG-REVIEW",
    consent_text_hash: "2ead3d6c19f755470b002f439b1df7cefef018e73269c82a62a6f7071b045988",
  },
};

Deno.test("canonical JSON recursively sorts object keys", () => {
  equal(
    canonicalJson({ z: 1, a: { y: 2, b: 3 } }),
    '{"a":{"b":3,"y":2},"z":1}',
  );
});

Deno.test("SHA-256 matches the standard empty-string vector", async () => {
  equal(
    await sha256Hex(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
});

Deno.test("HMAC signature verifies and rejects tampering", async () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const signature = await hmacSha256Hex('{"message":"source"}', secret);
  assert(await verifyHmacSha256('{"message":"source"}', signature, secret));
  assert(!await verifyHmacSha256('{"message":"changed"}', signature, secret));
});

Deno.test("consent policy fails closed when a purpose or hash is missing", () => {
  let rejected = false;
  try {
    parseConsentPolicy(JSON.stringify({
      SOURCE_STORAGE: policy.SOURCE_STORAGE,
      DETERMINISTIC_SOURCE_ANALYSIS: policy.DETERMINISTIC_SOURCE_ANALYSIS,
    }));
  } catch {
    rejected = true;
  }
  assert(rejected, "missing purpose must be rejected");
});

Deno.test("issuer creates exactly three purpose-specific signed receipts", async () => {
  const receipts = await createConsentReceipts({
    sessionId: "test-session-0001",
    authorRefSecret: "a".repeat(40),
    consentSigningSecret: "b".repeat(40),
    policy,
    issuedAt: "2026-12-02T18:00:00.000Z",
  });
  equal(receipts.length, 3);
  equal(
    receipts.map((item) => item.payload.purpose).sort().join(","),
    [...REQUIRED_CONSENT_PURPOSES].sort().join(","),
  );
  for (const receipt of receipts) {
    assert(await verifyHmacSha256(
      canonicalJson(receipt.payload),
      receipt.signature,
      "b".repeat(40),
    ));
  }
});

Deno.test("consent signature binds the exact policy hash and author reference", async () => {
  const receipts = await createConsentReceipts({
    sessionId: "test-session-0002",
    authorRefSecret: "c".repeat(40),
    consentSigningSecret: "d".repeat(40),
    policy,
  });
  const receipt = receipts[0];
  const changed = { ...receipt.payload, consent_text_hash: "0".repeat(64) };
  assert(!await verifyHmacSha256(
    canonicalJson(changed),
    receipt.signature,
    "d".repeat(40),
  ));
  equal(
    receipt.payload.author_ref,
    await deriveAuthorRef("test-session-0002", "c".repeat(40)),
  );
});

Deno.test("author confirmation signs the precise correction and one-time nonce", async () => {
  const secret = "e".repeat(40);
  const signed = await createAuthorConfirmation({
    packageId: "vtlp_test_package_0001",
    sourceVersion: 1,
    authorRef: "vtl_author_test",
    corrections: [{
      assertion_id: "vta_test_assertion_0001",
      corrected_text: "The corrected author statement.",
      reason: "The original excerpt omitted an important detail.",
    }],
    issuedAt: "2026-12-02T18:00:00.000Z",
    nonce: "vtln_" + "f".repeat(64),
    secret,
  });
  assert(await verifyHmacSha256(canonicalJson(signed.payload), signed.signature, secret));
  const altered = {
    ...signed.payload,
    corrections: [{
      assertion_id: "vta_test_assertion_0001",
      corrected_text: "A different statement.",
      reason: "Changed after confirmation.",
    }],
  };
  assert(!await verifyHmacSha256(canonicalJson(altered), signed.signature, secret));
});

Deno.test("CanonForge client posts scoped source jobs with service auth and idempotency", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const client = createCanonForgeClient({
    baseUrl: "https://cf-dev.example.test/",
    serviceToken: "cfv1_test_server_token",
    projectId: "project_test_001",
    allowedHosts: ["cf-dev.example.test"],
  }, async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(JSON.stringify({
      job_id: "vtj_test_001",
      operation: "PREPARE_SOURCE_BRIEF",
      status: "QUEUED",
    }), { status: 202, headers: { "content-type": "application/json" } });
  });
  const result = await client.createSourceBrief({
    author_ref: "vtl_author_test",
    source_schema_id: "vtl-marpc-002-v1",
    responses: [],
    consent_receipts: [],
  }, "vtl-test-idempotency-001");
  equal(result.job_id, "vtj_test_001");
  equal(capturedUrl, "https://cf-dev.example.test/internal/v1/vtl/jobs");
  const headers = new Headers(capturedInit?.headers);
  equal(headers.get("authorization"), "Bearer cfv1_test_server_token");
  equal(headers.get("idempotency-key"), "vtl-test-idempotency-001");
  const sent = JSON.parse(String(capturedInit?.body));
  equal(sent.project_id, "project_test_001");
  equal(sent.operation, "PREPARE_SOURCE_BRIEF");
});

Deno.test("CanonForge client reads scoped job and artifact routes", async () => {
  const paths: string[] = [];
  const client = createCanonForgeClient({
    baseUrl: "https://cf-dev.example.test",
    serviceToken: "cfv1_test_server_token",
    projectId: "project_test_001",
    allowedHosts: ["cf-dev.example.test"],
  }, async (input) => {
    paths.push(String(input));
    return new Response(JSON.stringify({ status: "SUCCEEDED" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await client.getJob("vtj_test_001");
  await client.getArtifact("vta_test_artifact_001");
  equal(paths[0], "https://cf-dev.example.test/internal/v1/vtl/jobs/vtj_test_001");
  equal(paths[1], "https://cf-dev.example.test/internal/v1/vtl/artifacts/vta_test_artifact_001");
});

Deno.test("CanonForge client refuses a host not explicitly allowlisted", () => {
  let rejected = false;
  try {
    createCanonForgeClient({
      baseUrl: "https://unapproved.example.com",
      serviceToken: "cfv1_test_server_token",
      projectId: "project_test_001",
      allowedHosts: ["cf-dev.example.test"],
    });
  } catch {
    rejected = true;
  }
  assert(rejected, "unapproved host must be rejected");
});

Deno.test("CanonForge client exposes HTTP status without returning remote body", async () => {
  const client = createCanonForgeClient({
    baseUrl: "https://cf-dev.example.test",
    serviceToken: "cfv1_test_server_token",
    projectId: "project_test_001",
    allowedHosts: ["cf-dev.example.test"],
  }, async () => new Response(JSON.stringify({ detail: "private stack trace" }), {
    status: 409,
    headers: { "content-type": "application/json" },
  }));
  let status = 0;
  try {
    await client.getJob("vtj_missing");
  } catch (error) {
    assert(error instanceof CanonForgeApiError);
    status = error.status;
    assert(!error.message.includes("private stack trace"));
  }
  equal(status, 409);
});

Deno.test("isolated branch contains no live recorder or written-intake endpoint", async () => {
  const start = await Deno.readTextFile("start/index.html");
  const lead = await Deno.readTextFile("assets/js/lead-intake.js");
  const recorder = await Deno.readTextFile("assets/js/voice-discovery.js");
  assert(start.includes('data-voice-api-base=""'));
  assert(start.includes('data-lead-api-endpoint=""'));
  assert(!start.includes("https://cywudaqttafinhujonvu.supabase.co/functions/v1"));
  assert(!lead.includes("https://cywudaqttafinhujonvu.supabase.co/functions/v1"));
  assert(!recorder.includes("https://cywudaqttafinhujonvu.supabase.co/functions/v1"));
});

Deno.test("engineering-reviewed consent copy hashes match the exact displayed checkbox wording", async () => {
  const html = await Deno.readTextFile("start/index.html");
  const draft = JSON.parse(await Deno.readTextFile(
    "supabase/functions/canonforge-vtl-bridge/consent-policy.engineering-review.json",
  ));
  const wording = {
    SOURCE_STORAGE: "I authorize Divinityx Publishing Company to store my submitted Voice Discovery transcripts and related source materials in the private Voice to Legacy and CanonForge project environment for source preservation and my review. This permission does not authorize publication or distribution. I may request a retention review or withdraw permission for future processing by contacting the publisher using the address in the Privacy Notice; prior processing and records subject to legal or contractual retention are not automatically erased.",
    DETERMINISTIC_SOURCE_ANALYSIS: "I authorize CanonForge Engine to use its current deterministic, rule-based processing to organize my submitted Voice Discovery transcripts into evidence-linked source materials for my private review. This processing does not use a generative AI model, does not independently verify facts, and does not authorize external AI-provider processing, publication, distribution, or transfer of rights. Any future use of an AI model or external provider requires separate, specific consent before that processing.",
    AUTHOR_CORRECTION_PROCESSING: "I authorize CanonForge Engine to process corrections I explicitly submit or confirm, preserve prior source versions, and generate a revised source package for my review. This permission does not constitute manuscript approval, rights transfer, publication, or release authorization. I may withdraw permission for future correction processing by contacting the publisher using the address in the Privacy Notice.",
  };
  for (const [purpose, text] of Object.entries(wording)) {
    assert(html.includes(text), "UI wording changed without a matching consent policy update: " + purpose);
    equal(await sha256Hex(text), draft[purpose].consent_text_hash);
  }
});

Deno.test("bridge refuses the production Supabase project and production website origin", async () => {
  const edge = await Deno.readTextFile("supabase/functions/canonforge-vtl-bridge/index.ts");
  assert(edge.includes("PRODUCTION_SUPABASE_PROJECT_BLOCKED"));
  assert(!edge.includes("https://voicetolegacy.org"));
  assert(!edge.includes("https://www.voicetolegacy.org"));
});

Deno.test("backend test page cannot write validation records to production", async () => {
  const html = await Deno.readTextFile("backend-test/index.html");
  const script = await Deno.readTextFile("assets/js/backend-test-suite.js");
  assert(html.includes('data-api-endpoint=""'));
  assert(!script.includes("https://cywudaqttafinhujonvu.supabase.co/functions/v1"));
});


Deno.test("withdrawal records block future CanonForge processing", async () => {
  const edge = await Deno.readTextFile("supabase/functions/canonforge-vtl-bridge/index.ts");
  const migration = await Deno.readTextFile("supabase/migrations/20261202210000_vtl_engine_consent_revocations.sql");
  assert(edge.includes("voice_discovery_engine_consent_revocations"));
  assert(edge.includes("ENGINE_CONSENT_REVOKED"));
  assert(migration.includes("before update or delete"));
  assert(migration.includes("AUTHOR_WITHDRAWAL_REQUEST"));
});

Deno.test("browser and database consent purpose identifiers match the deterministic runtime", async () => {
  const browser = await Deno.readTextFile("assets/js/voice-discovery.js");
  const migration = await Deno.readTextFile("supabase/migrations/20261202190000_vtl_canonforge_bridge.sql");
  assert(browser.includes("DETERMINISTIC_SOURCE_ANALYSIS"));
  assert(!browser.includes("AI_SOURCE_ANALYSIS"));
  assert(migration.includes("DETERMINISTIC_SOURCE_ANALYSIS"));
  assert(!migration.includes("AI_SOURCE_ANALYSIS"));
});

Deno.test("development bridge loads custom secrets through the service-role Vault RPC", async () => {
  const edge = await Deno.readTextFile("supabase/functions/canonforge-vtl-bridge/index.ts");
  const migration = await Deno.readTextFile("supabase/migrations/20261202200000_vtl_engine_vault_secrets.sql");
  assert(edge.includes('rpc/vtl_get_engine_secret'));
  assert(migration.includes("grant execute on function public.vtl_get_engine_secret(text) to service_role"));
  assert(migration.includes("grant select on vault.decrypted_secrets to service_role"));
  assert(migration.includes("security invoker"));
  assert(migration.includes("auth.jwt() ->> 'role'"));
  assert(!migration.includes("auth.role()"));
  assert(migration.includes("CANONFORGE_VTL_SERVICE_TOKEN"));
});

Deno.test("development schema has explicit service-role RLS policies and pinned trigger search paths", async () => {
  const migration = await Deno.readTextFile("supabase/migrations/20261205123000_vtl_service_role_policies_search_path.sql");
  for (const table of [
    "voice_discovery_sessions",
    "voice_discovery_answers",
    "voice_discovery_engine_consents",
    "voice_discovery_engine_jobs",
    "voice_discovery_engine_consent_revocations",
  ]) {
    assert(migration.includes("on public." + table));
  }
  assert(migration.includes("for all to service_role"));
  assert(migration.includes("set search_path = pg_catalog"));
});
