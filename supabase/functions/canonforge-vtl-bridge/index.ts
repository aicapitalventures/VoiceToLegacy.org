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
import { createCanonForgeClient } from "../_shared/canonforge-client.ts";
import { ENGINEERING_REVIEWED_CONSENT_POLICY } from "../_shared/consent-policy.ts";

type SessionRow = {
  id: string;
  reference_id: string;
  email: string;
  session_token_hash: string;
  status: string;
  recording_consent: boolean;
  transcription_consent: boolean;
  prompt_version: string;
};

type ConsentRow = {
  session_id: string;
  purpose: string;
  decision: string;
  consent_version: string;
  consent_text_hash: string;
  receipt_payload_json: Record<string, unknown>;
  signature: string;
};

type JobRow = {
  session_id: string;
  canonforge_job_id: string;
  operation: string;
  idempotency_key: string;
  request_hash: string;
  response_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

const PROMPTS = [
  "story",
  "people",
  "experience",
  "signature_legacy",
  "refuse_to_die",
  "desired_impact",
] as const;

const DEVELOPMENT_ENVIRONMENT = "development";
const secretCache = new Map<string, Promise<string>>();

const FIXED_ORIGINS = new Set([
  "https://aicapitalventures.github.io",
]);

class BridgeError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.name = "BridgeError";
    this.status = status;
  }
}

const isAllowedOrigin = (origin: string | null): boolean => {
  if (!origin) return false;
  if (FIXED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname.endsWith(".app.github.dev") ||
      parsed.hostname.endsWith(".githubpreview.dev");
  } catch {
    return false;
  }
};

const corsHeaders = (origin: string | null): Record<string, string> => ({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  ...(isAllowedOrigin(origin)
    ? {
      "access-control-allow-origin": origin!,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers":
        "content-type, x-client-version, x-vtl-session-token",
      "access-control-max-age": "86400",
      "vary": "Origin",
    }
    : {}),
});

const reply = (
  origin: string | null,
  status: number,
  body: Record<string, unknown>,
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(origin),
  });

const clean = (value: unknown, max = 5000): string =>
  typeof value === "string"
    ? value.trim().replace(/\r\n/g, "\n").slice(0, max)
    : "";

const requiredEnv = (name: string): string => {
  const value = Deno.env.get(name)?.trim() || "";
  if (!value) throw new BridgeError(503, "SERVER_CONFIGURATION_INCOMPLETE");
  return value;
};

const secretKey = (): string => {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (legacy) return legacy;
  try {
    const values = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    if (typeof values.default === "string" && values.default) return values.default;
  } catch {
    // Fail closed below.
  }
  throw new BridgeError(503, "SERVER_CONFIGURATION_INCOMPLETE");
};

const publishableKey = (): string => {
  const legacy = Deno.env.get("SUPABASE_ANON_KEY")?.trim();
  if (legacy) return legacy;
  try {
    const values = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    if (typeof values.default === "string" && values.default) return values.default;
  } catch {
    // Fail closed below.
  }
  throw new BridgeError(503, "AUTH_CONFIGURATION_INCOMPLETE");
};

const supabaseUrl = (): string => requiredEnv("SUPABASE_URL").replace(/\/+$/, "");

async function supabaseRest<T = unknown>(
  resource: string,
  options: {
    method?: string;
    body?: unknown;
    prefer?: string;
  } = {},
): Promise<T> {
  const key = secretKey();
  const response = await fetch(supabaseUrl() + "/rest/v1/" + resource, {
    method: options.method || "GET",
    headers: {
      "apikey": key,
      "authorization": "Bearer " + key,
      "content-type": "application/json",
      "accept": "application/json",
      ...(options.prefer ? { "prefer": options.prefer } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error",
  });
  if (!response.ok) {
    await response.text().catch(() => "");
    throw new BridgeError(503, "VTL_DATA_ACCESS_FAILED");
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

async function secretEnv(name: string): Promise<string> {
  const cached = secretCache.get(name);
  if (cached) return await cached;
  const pending = supabaseRest<string>("rpc/vtl_get_engine_secret", {
    method: "POST",
    body: { p_secret_name: name },
  }).then((value) => {
    if (typeof value !== "string" || !value.trim()) {
      throw new BridgeError(503, "SERVER_CONFIGURATION_INCOMPLETE");
    }
    return value.trim();
  });
  secretCache.set(name, pending);
  try {
    return await pending;
  } catch (error) {
    secretCache.delete(name);
    throw error;
  }
}

async function authenticateSession(
  body: Record<string, unknown>,
  request: Request,
): Promise<SessionRow> {
  const sessionId = clean(body.voice_discovery_session_id, 80);
  const token = request.headers.get("x-vtl-session-token") ||
    clean(body.session_token, 200);
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !token) {
    throw new BridgeError(401, "SESSION_AUTH_REQUIRED");
  }
  const query = new URLSearchParams({
    select:
      "id,reference_id,email,session_token_hash,status,recording_consent,transcription_consent,prompt_version",
    id: "eq." + sessionId,
    limit: "1",
  });
  const rows = await supabaseRest<SessionRow[]>(
    "voice_discovery_sessions?" + query.toString(),
  );
  const session = rows?.[0];
  if (!session) throw new BridgeError(404, "SESSION_NOT_FOUND");
  if (await sha256Hex(token) !== session.session_token_hash) {
    throw new BridgeError(401, "SESSION_AUTH_FAILED");
  }
  return session;
}

function consentPolicy() {
  try {
    return parseConsentPolicy(JSON.stringify(ENGINEERING_REVIEWED_CONSENT_POLICY));
  } catch {
    throw new BridgeError(503, "CONSENT_POLICY_NOT_CONFIGURED");
  }
}

async function getConsentRows(sessionId: string): Promise<ConsentRow[]> {
  const query = new URLSearchParams({
    select:
      "session_id,purpose,decision,consent_version,consent_text_hash,receipt_payload_json,signature",
    session_id: "eq." + sessionId,
    order: "issued_at.asc",
  });
  return await supabaseRest<ConsentRow[]>(
    "voice_discovery_engine_consents?" + query.toString(),
  );
}

async function assertValidConsentSet(
  sessionId: string,
): Promise<ConsentRow[]> {
  const revocations = await supabaseRest<Array<{ purpose: string }>>(
    "voice_discovery_engine_consent_revocations?" +
      new URLSearchParams({
        select: "purpose",
        session_id: "eq." + sessionId,
      }).toString(),
  );
  if (revocations.length) {
    throw new BridgeError(403, "ENGINE_CONSENT_REVOKED");
  }
  const rows = await getConsentRows(sessionId);
  const policy = consentPolicy();
  const secret = await secretEnv("VTL_CONSENT_SIGNING_SECRET");
  const authorRefSecret = await secretEnv("VTL_AUTHOR_REF_SECRET");
  const expectedAuthorRef = await deriveAuthorRef(sessionId, authorRefSecret);
  for (const purpose of REQUIRED_CONSENT_PURPOSES) {
    const row = rows.find((item) => item.purpose === purpose);
    if (!row || row.decision !== "GRANTED") {
      throw new BridgeError(403, "REQUIRED_ENGINE_CONSENT_MISSING");
    }
    if (
      row.consent_version !== policy[purpose].consent_version ||
      row.consent_text_hash !== policy[purpose].consent_text_hash.toLowerCase()
    ) {
      throw new BridgeError(409, "ENGINE_CONSENT_POLICY_MISMATCH");
    }
    const payload = row.receipt_payload_json;
    if (
      payload.author_ref !== expectedAuthorRef ||
      payload.purpose !== purpose ||
      payload.decision !== "GRANTED" ||
      !await verifyHmacSha256(canonicalJson(payload), row.signature, secret)
    ) {
      throw new BridgeError(403, "ENGINE_CONSENT_SIGNATURE_INVALID");
    }
  }
  return rows;
}

async function recordConsents(
  session: SessionRow,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!session.recording_consent || !session.transcription_consent) {
    throw new BridgeError(403, "RECORDING_AND_TRANSCRIPTION_CONSENT_REQUIRED");
  }
  const choices = body.consents as Record<string, unknown> | undefined;
  if (
    !choices ||
    REQUIRED_CONSENT_PURPOSES.some((purpose) => choices[purpose] !== true)
  ) {
    throw new BridgeError(422, "ALL_ENGINE_CONSENTS_REQUIRED");
  }
  const existing = await getConsentRows(session.id);
  if (existing.length) {
    await assertValidConsentSet(session.id);
    if (existing.length !== REQUIRED_CONSENT_PURPOSES.length) {
      throw new BridgeError(409, "ENGINE_CONSENT_SET_INCOMPLETE");
    }
    return {
      ok: true,
      consent_receipts: existing.map((row) => ({
        purpose: row.purpose,
        consent_version: row.consent_version,
      })),
      idempotent_replay: true,
    };
  }

  const receipts = await createConsentReceipts({
    sessionId: session.id,
    authorRefSecret: await secretEnv("VTL_AUTHOR_REF_SECRET"),
    consentSigningSecret: await secretEnv("VTL_CONSENT_SIGNING_SECRET"),
    policy: consentPolicy(),
  });
  const rows = receipts.map((receipt) => ({
    session_id: session.id,
    author_ref: receipt.payload.author_ref,
    purpose: receipt.payload.purpose,
    decision: receipt.payload.decision,
    consent_version: receipt.payload.consent_version,
    consent_text_hash: receipt.payload.consent_text_hash,
    evidence_ref: receipt.payload.evidence_ref,
    receipt_payload_json: receipt.payload,
    signature: receipt.signature,
    issued_at: receipt.payload.issued_at,
  }));
  await supabaseRest("voice_discovery_engine_consents", {
    method: "POST",
    body: rows,
    prefer: "return=minimal",
  });
  return {
    ok: true,
    consent_receipts: receipts.map((receipt) => ({
      purpose: receipt.payload.purpose,
      consent_version: receipt.payload.consent_version,
    })),
    idempotent_replay: false,
  };
}

async function sourcePackageForSession(session: SessionRow) {
  if (session.status !== "complete") {
    throw new BridgeError(409, "VOICE_DISCOVERY_NOT_COMPLETE");
  }
  await assertValidConsentSet(session.id);
  const query = new URLSearchParams({
    select:
      "id,prompt_key,prompt_version,answer_order,recording_status,transcription_status,transcript_text",
    session_id: "eq." + session.id,
    order: "answer_order.asc",
  });
  const answers = await supabaseRest<Array<{
    id: string;
    prompt_key: string;
    prompt_version: string;
    answer_order: number;
    recording_status: string;
    transcription_status: string;
    transcript_text: string | null;
  }>>("voice_discovery_answers?" + query.toString());

  if (
    answers.length !== PROMPTS.length ||
    new Set(answers.map((answer) => answer.prompt_key)).size !== PROMPTS.length
  ) {
    throw new BridgeError(409, "SIX_SOURCE_ANSWERS_REQUIRED");
  }
  const byPrompt = new Map(answers.map((answer) => [answer.prompt_key, answer]));
  const responses = PROMPTS.map((promptId) => {
    const answer = byPrompt.get(promptId);
    const transcript = typeof answer?.transcript_text === "string"
      ? answer.transcript_text.trim()
      : "";
    if (
      !answer ||
      answer.recording_status !== "stored" ||
      answer.transcription_status !== "complete" ||
      !transcript
    ) {
      throw new BridgeError(409, "TRANSCRIPTS_NOT_READY");
    }
    if (transcript.length > 12000) {
      throw new BridgeError(422, "TRANSCRIPT_EXCEEDS_ENGINE_LIMIT");
    }
    return {
      prompt_id: promptId,
      response_text: transcript,
    };
  });
  const schemaId = session.prompt_version || "vtl-marpc-002-v1";
  if (
    schemaId !== "vtl-marpc-002-v1" &&
    schemaId !== "GVDS-6P-20260905-v1"
  ) {
    throw new BridgeError(409, "UNSUPPORTED_SOURCE_SCHEMA");
  }
  const receipts = await getConsentRows(session.id);
  return {
    author_ref: await deriveAuthorRef(
      session.id,
      await secretEnv("VTL_AUTHOR_REF_SECRET"),
    ),
    source_schema_id: schemaId,
    responses,
    consent_receipts: receipts.map((row) => ({
      payload: row.receipt_payload_json,
      signature: row.signature,
    })),
  };
}

async function canonForgeClient() {
  if (await secretEnv("CANONFORGE_ENVIRONMENT") !== DEVELOPMENT_ENVIRONMENT) {
    throw new BridgeError(503, "CANONFORGE_DEVELOPMENT_ENVIRONMENT_REQUIRED");
  }
  const allowedHosts = (await secretEnv("CANONFORGE_ALLOWED_HOSTS"))
    .split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  return createCanonForgeClient({
    baseUrl: await secretEnv("CANONFORGE_API_BASE_URL"),
    serviceToken: await secretEnv("CANONFORGE_VTL_SERVICE_TOKEN"),
    projectId: await secretEnv("CANONFORGE_VTL_PROJECT_ID"),
    allowedHosts,
  });
}

async function findJob(
  sessionId: string,
  operation: string,
  idempotencyKey: string,
): Promise<JobRow | null> {
  const query = new URLSearchParams({
    select:
      "session_id,canonforge_job_id,operation,idempotency_key,request_hash,response_json,created_at,updated_at",
    session_id: "eq." + sessionId,
    operation: "eq." + operation,
    idempotency_key: "eq." + idempotencyKey,
    limit: "1",
  });
  const rows = await supabaseRest<JobRow[]>(
    "voice_discovery_engine_jobs?" + query.toString(),
  );
  return rows?.[0] || null;
}

async function saveJob(
  sessionId: string,
  operation: string,
  idempotencyKey: string,
  requestHash: string,
  response: Record<string, unknown>,
): Promise<void> {
  const row = {
    session_id: sessionId,
    canonforge_job_id: clean(response.job_id, 160),
    operation,
    idempotency_key: idempotencyKey,
    request_hash: requestHash,
    response_json: response,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (!row.canonforge_job_id) {
    throw new BridgeError(502, "CANONFORGE_JOB_ID_MISSING");
  }
  await supabaseRest("voice_discovery_engine_jobs", {
    method: "POST",
    body: row,
    prefer: "return=minimal",
  });
}

async function createSourceJob(
  session: SessionRow,
): Promise<Record<string, unknown>> {
  const sourcePackage = await sourcePackageForSession(session);
  const requestHash = await sha256Hex(canonicalJson(sourcePackage));
  const idempotencyKey = "vtl-" + session.id + "-source-" +
    requestHash.slice(0, 16);
  const existing = await findJob(
    session.id,
    "PREPARE_SOURCE_BRIEF",
    idempotencyKey,
  );
  if (existing) {
    if (existing.request_hash !== requestHash) {
      throw new BridgeError(409, "IDEMPOTENCY_KEY_CONFLICT");
    }
    return existing.response_json;
  }
  const client = await canonForgeClient();
  const response = await client.createSourceBrief(sourcePackage, idempotencyKey);
  try {
    await saveJob(
      session.id,
      "PREPARE_SOURCE_BRIEF",
      idempotencyKey,
      requestHash,
      response,
    );
  } catch {
    const retry = await findJob(
      session.id,
      "PREPARE_SOURCE_BRIEF",
      idempotencyKey,
    );
    if (!retry || retry.request_hash !== requestHash) {
      throw new BridgeError(503, "VTL_JOB_REFERENCE_SAVE_FAILED");
    }
    return retry.response_json;
  }
  return response;
}

async function refreshJob(
  sessionId: string,
  jobId: string,
): Promise<Record<string, unknown>> {
  const query = new URLSearchParams({
    select:
      "session_id,canonforge_job_id,operation,idempotency_key,request_hash,response_json,created_at,updated_at",
    session_id: "eq." + sessionId,
    canonforge_job_id: "eq." + jobId,
    limit: "1",
  });
  const rows = await supabaseRest<JobRow[]>(
    "voice_discovery_engine_jobs?" + query.toString(),
  );
  const row = rows?.[0];
  if (!row) throw new BridgeError(404, "CANONFORGE_JOB_NOT_FOUND");
  const client = await canonForgeClient();
  const response = await client.getJob(jobId);
  const updateQuery = new URLSearchParams({
    session_id: "eq." + sessionId,
    canonforge_job_id: "eq." + jobId,
  });
  await supabaseRest(
    "voice_discovery_engine_jobs?" + updateQuery.toString(),
    {
      method: "PATCH",
      body: {
        response_json: response,
        updated_at: new Date().toISOString(),
      },
      prefer: "return=minimal",
    },
  );
  return response;
}

async function refreshLatestPackageState(sessionId: string) {
  const query = new URLSearchParams({
    select:
      "session_id,canonforge_job_id,operation,idempotency_key,request_hash,response_json,created_at,updated_at",
    session_id: "eq." + sessionId,
    operation: "in.(PREPARE_SOURCE_BRIEF,APPLY_AUTHOR_CORRECTION)",
    order: "created_at.desc",
    limit: "20",
  });
  const rows = await supabaseRest<JobRow[]>(
    "voice_discovery_engine_jobs?" + query.toString(),
  );
  let latest: { job: Record<string, unknown>; result: Record<string, unknown> } | null = null;
  for (const row of rows || []) {
    const client = await canonForgeClient();
    const refreshed = await client.getJob(row.canonforge_job_id);
    await supabaseRest(
      "voice_discovery_engine_jobs?session_id=eq." +
        sessionId + "&canonforge_job_id=eq." +
        encodeURIComponent(row.canonforge_job_id),
      {
        method: "PATCH",
        body: {
          response_json: refreshed,
          updated_at: new Date().toISOString(),
        },
        prefer: "return=minimal",
      },
    );
    const result = refreshed.result as Record<string, unknown> | null;
    if (refreshed.status === "SUCCEEDED" && result?.package_id) {
      if (!latest || Number(result.source_version || 1) > Number(latest.result.source_version || 1)) {
        latest = { job: refreshed, result };
      }
    }
  }
  if (!latest) throw new BridgeError(409, "SOURCE_BRIEF_NOT_READY");
  return latest;
}

async function getArtifactForSession(
  sessionId: string,
  artifactId: string,
): Promise<Record<string, unknown>> {
  if (!/^[a-zA-Z0-9_-]{8,160}$/.test(artifactId)) {
    throw new BridgeError(422, "INVALID_ARTIFACT_ID");
  }
  const query = new URLSearchParams({
    select:
      "session_id,canonforge_job_id,operation,idempotency_key,request_hash,response_json,created_at,updated_at",
    session_id: "eq." + sessionId,
    operation: "in.(PREPARE_SOURCE_BRIEF,APPLY_AUTHOR_CORRECTION)",
    order: "created_at.desc",
    limit: "20",
  });
  const rows = await supabaseRest<JobRow[]>(
    "voice_discovery_engine_jobs?" + query.toString(),
  );
  let authorized = false;
  for (const row of rows || []) {
    const client = await canonForgeClient();
    const response = await client.getJob(row.canonforge_job_id);
    const result = response.result as Record<string, unknown> | null;
    const artifactIds = result?.artifact_ids as Record<string, string> | undefined;
    if (artifactIds && Object.values(artifactIds).includes(artifactId)) {
      authorized = true;
      break;
    }
  }
  if (!authorized) throw new BridgeError(404, "ARTIFACT_NOT_FOUND");
  const client = await canonForgeClient();
  return await client.getArtifact(artifactId);
}

async function authRequest(
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await fetch(supabaseUrl() + "/auth/v1/" + path, {
    method: "POST",
    headers: {
      "apikey": publishableKey(),
      "content-type": "application/json",
      "accept": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new BridgeError(401, "AUTHOR_EMAIL_VERIFICATION_FAILED");
  }
  return result as Record<string, unknown>;
}

async function requestAuthorOtp(
  session: SessionRow,
): Promise<Record<string, unknown>> {
  if (session.status !== "complete") {
    throw new BridgeError(409, "VOICE_DISCOVERY_NOT_COMPLETE");
  }
  await assertValidConsentSet(session.id);
  await authRequest("otp", {
    email: session.email,
    create_user: true,
  });
  return {
    ok: true,
    message: "If email verification is available, a one-time code has been sent.",
  };
}

function validateCorrections(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    throw new BridgeError(422, "INVALID_CORRECTION_LIST");
  }
  return value.map((item) => {
    const row = item as Record<string, unknown>;
    const assertionId = typeof row.assertion_id === "string" ? row.assertion_id.trim() : "";
    const correctedText = typeof row.corrected_text === "string" ? row.corrected_text.trim() : "";
    const reason = typeof row.reason === "string" ? row.reason.trim() : "";
    if (
      assertionId.length < 8 ||
      assertionId.length > 120 ||
      !correctedText ||
      correctedText.length > 12000 ||
      !reason ||
      reason.length > 1000
    ) {
      throw new BridgeError(422, "INVALID_CORRECTION_ITEM");
    }
    return {
      assertion_id: assertionId,
      corrected_text: correctedText,
      reason,
    };
  });
}

async function confirmAuthorCorrection(
  session: SessionRow,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (session.status !== "complete") {
    throw new BridgeError(409, "VOICE_DISCOVERY_NOT_COMPLETE");
  }
  await assertValidConsentSet(session.id);
  if (body.author_confirmed !== true) {
    throw new BridgeError(422, "EXPLICIT_AUTHOR_CONFIRMATION_REQUIRED");
  }
  const packageId = clean(body.package_id, 120);
  const sourceVersion = Number(body.source_version);
  const otp = clean(body.email_otp, 12);
  const idempotencyKey = clean(body.idempotency_key, 128);
  const issuedAt = clean(body.issued_at, 64);
  const corrections = validateCorrections(body.corrections);
  if (
    packageId.length < 8 ||
    !Number.isInteger(sourceVersion) ||
    sourceVersion < 1 ||
    !/^\d{6}$/.test(otp) ||
    idempotencyKey.length < 8 ||
    !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)
  ) {
    throw new BridgeError(422, "INVALID_AUTHOR_CONFIRMATION_REQUEST");
  }
  const requestHash = await sha256Hex(canonicalJson({
    package_id: packageId,
    source_version: sourceVersion,
    corrections,
    issued_at: issuedAt,
    author_confirmed: true,
  }));
  const existing = await findJob(
    session.id,
    "APPLY_AUTHOR_CORRECTION",
    idempotencyKey,
  );
  if (existing) {
    if (existing.request_hash !== requestHash) {
      throw new BridgeError(409, "IDEMPOTENCY_KEY_CONFLICT");
    }
    return existing.response_json;
  }
  const issuedMs = Date.parse(issuedAt);
  if (
    !Number.isFinite(issuedMs) ||
    Math.abs(Date.now() - issuedMs) > 10 * 60 * 1000
  ) {
    throw new BridgeError(422, "AUTHOR_CONFIRMATION_EXPIRED");
  }

  const verified = await authRequest("verify", {
    type: "email",
    email: session.email,
    token: otp,
  });
  const user = verified.user as Record<string, unknown> | undefined;
  const verifiedEmail = clean(user?.email, 254).toLowerCase();
  if (!verifiedEmail || verifiedEmail !== session.email.toLowerCase()) {
    throw new BridgeError(403, "AUTHOR_EMAIL_MISMATCH");
  }

  const latest = await refreshLatestPackageState(session.id);
  if (
    latest.result.package_id !== packageId ||
    Number(latest.result.source_version) !== sourceVersion
  ) {
    throw new BridgeError(409, "SOURCE_VERSION_STALE");
  }

  const authorRef = await deriveAuthorRef(
    session.id,
    await secretEnv("VTL_AUTHOR_REF_SECRET"),
  );
  const confirmationSecret = await secretEnv("VTL_AUTHOR_CONFIRMATION_SECRET");
  const nonce = "vtln_" + await hmacSha256Hex(
    session.id + ":" + idempotencyKey,
    confirmationSecret,
  );
  const confirmation = await createAuthorConfirmation({
    packageId,
    sourceVersion,
    authorRef,
    corrections,
    issuedAt,
    nonce,
    secret: confirmationSecret,
  });
  const correctionRequest = {
    package_id: packageId,
    source_version: sourceVersion,
    corrections,
    confirmation,
  };
  const client = await canonForgeClient();
  const response = await client.applyAuthorCorrection(correctionRequest, idempotencyKey);
  try {
    await saveJob(
      session.id,
      "APPLY_AUTHOR_CORRECTION",
      idempotencyKey,
      requestHash,
      response,
    );
  } catch {
    const retry = await findJob(
      session.id,
      "APPLY_AUTHOR_CORRECTION",
      idempotencyKey,
    );
    if (!retry || retry.request_hash !== requestHash) {
      throw new BridgeError(503, "VTL_JOB_REFERENCE_SAVE_FAILED");
    }
    return retry.response_json;
  }
  return response;
}

async function routeAction(
  action: string,
  body: Record<string, unknown>,
  request: Request,
): Promise<Record<string, unknown>> {
  const session = await authenticateSession(body, request);
  if (action === "consents") return await recordConsents(session, body);
  if (action === "prepare-source-brief") {
    return await createSourceJob(session);
  }
  if (action === "get-job") {
    const jobId = clean(body.job_id, 160);
    if (!jobId) throw new BridgeError(422, "JOB_ID_REQUIRED");
    return await refreshJob(session.id, jobId);
  }
  if (action === "get-artifact") {
    const artifactId = clean(body.artifact_id, 160);
    if (!artifactId) throw new BridgeError(422, "ARTIFACT_ID_REQUIRED");
    return await getArtifactForSession(session.id, artifactId);
  }
  if (action === "request-author-otp") {
    return await requestAuthorOtp(session);
  }
  if (action === "confirm-author-correction") {
    return await confirmAuthorCorrection(session, body);
  }
  throw new BridgeError(404, "ROUTE_NOT_FOUND");
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin");
  if (DEVELOPMENT_ENVIRONMENT !== "development") {
    return reply(origin, 503, { ok: false, error: "DEVELOPMENT_ENVIRONMENT_REQUIRED" });
  }
  try {
    const configuredProjectHost = new URL(Deno.env.get("SUPABASE_URL") || "").hostname.toLowerCase();
    if (configuredProjectHost === "cywudaqttafinhujonvu.supabase.co") {
      return reply(origin, 503, { ok: false, error: "PRODUCTION_SUPABASE_PROJECT_BLOCKED" });
    }
  } catch {
    return reply(origin, 503, { ok: false, error: "SUPABASE_DEVELOPMENT_PROJECT_REQUIRED" });
  }
  if (request.method === "OPTIONS") {
    if (!isAllowedOrigin(origin)) {
      return reply(origin, 403, { ok: false, error: "origin_not_allowed" });
    }
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (request.method !== "POST") {
    return reply(origin, 405, { ok: false, error: "method_not_allowed" });
  }
  if (!isAllowedOrigin(origin)) {
    return reply(origin, 403, { ok: false, error: "origin_not_allowed" });
  }
  if (
    !(request.headers.get("content-type") || "").toLowerCase().includes(
      "application/json",
    )
  ) {
    return reply(origin, 415, { ok: false, error: "unsupported_media_type" });
  }
  const length = Number(request.headers.get("content-length") || "0");
  if (length > 65536) {
    return reply(origin, 413, { ok: false, error: "payload_too_large" });
  }
  let body: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).length > 65536) {
      return reply(origin, 413, { ok: false, error: "payload_too_large" });
    }
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return reply(origin, 400, { ok: false, error: "invalid_json" });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply(origin, 400, { ok: false, error: "invalid_json" });
  }
  const action = new URL(request.url).pathname.split("/").filter(Boolean).pop() ||
    "";
  try {
    const result = await routeAction(action, body, request);
    return reply(origin, 200, result);
  } catch (error) {
    if (error instanceof BridgeError) {
      return reply(origin, error.status, { ok: false, error: error.message });
    }
    if (error instanceof Error && error.name === "CanonForgeApiError") {
      return reply(origin, 502, { ok: false, error: "CANONFORGE_REQUEST_FAILED" });
    }
    return reply(origin, 500, { ok: false, error: "INTERNAL_BRIDGE_ERROR" });
  }
});
