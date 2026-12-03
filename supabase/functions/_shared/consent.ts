import {
  canonicalJson,
  deriveAuthorRef,
  hmacSha256Hex,
} from "./crypto.ts";

export const REQUIRED_CONSENT_PURPOSES = [
  "SOURCE_STORAGE",
  "DETERMINISTIC_SOURCE_ANALYSIS",
  "AUTHOR_CORRECTION_PROCESSING",
] as const;

export type ConsentPurpose = typeof REQUIRED_CONSENT_PURPOSES[number];

export interface ConsentPolicyEntry {
  consent_version: string;
  consent_text_hash: string;
}

export interface ConsentReceipt {
  payload: {
    receipt_id: string;
    author_ref: string;
    purpose: ConsentPurpose;
    decision: "GRANTED";
    consent_version: string;
    consent_text_hash: string;
    evidence_ref: string;
    issued_at: string;
  };
  signature: string;
}

export function parseConsentPolicy(raw: string): Record<ConsentPurpose, ConsentPolicyEntry> {
  if (!raw) throw new Error("CONSENT_POLICY_NOT_CONFIGURED");
  const parsed = JSON.parse(raw) as Record<string, ConsentPolicyEntry>;
  for (const purpose of REQUIRED_CONSENT_PURPOSES) {
    const entry = parsed[purpose];
    if (
      !entry ||
      typeof entry.consent_version !== "string" ||
      entry.consent_version.length < 3 ||
      !/^[a-f0-9]{64}$/i.test(entry.consent_text_hash || "")
    ) {
      throw new Error("CONSENT_POLICY_CONFIGURATION_INVALID");
    }
  }
  return parsed as Record<ConsentPurpose, ConsentPolicyEntry>;
}

export async function createConsentReceipts(input: {
  sessionId: string;
  authorRefSecret: string;
  consentSigningSecret: string;
  policy: Record<ConsentPurpose, ConsentPolicyEntry>;
  issuedAt?: string;
}): Promise<ConsentReceipt[]> {
  const authorRef = await deriveAuthorRef(input.sessionId, input.authorRefSecret);
  const issuedAt = input.issuedAt || new Date().toISOString();
  const receipts: ConsentReceipt[] = [];
  for (const purpose of REQUIRED_CONSENT_PURPOSES) {
    const policy = input.policy[purpose];
    const payload = {
      receipt_id: "vtlcr_" + crypto.randomUUID().replaceAll("-", ""),
      author_ref: authorRef,
      purpose,
      decision: "GRANTED" as const,
      consent_version: policy.consent_version,
      consent_text_hash: policy.consent_text_hash.toLowerCase(),
      evidence_ref: "supabase:voice_discovery_sessions/" + input.sessionId +
        "/engine-consent/" + purpose,
      issued_at: issuedAt,
    };
    receipts.push({
      payload,
      signature: await hmacSha256Hex(
        canonicalJson(payload),
        input.consentSigningSecret,
      ),
    });
  }
  return receipts;
}

export async function createAuthorConfirmation(input: {
  packageId: string;
  sourceVersion: number;
  authorRef: string;
  corrections: Array<{
    assertion_id: string;
    corrected_text: string;
    reason: string;
  }>;
  issuedAt: string;
  nonce: string;
  secret: string;
}) {
  const payload = {
    action: "AUTHOR_CORRECTION" as const,
    package_id: input.packageId,
    source_version: input.sourceVersion,
    author_ref: input.authorRef,
    corrections: input.corrections,
    issued_at: input.issuedAt,
    nonce: input.nonce,
  };
  return {
    payload,
    signature: await hmacSha256Hex(
      canonicalJson(payload),
      input.secret,
    ),
  };
}
