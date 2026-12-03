import {
  createCanonForgeClient,
} from "../_shared/canonforge-client.ts";
import {
  createConsentReceipts,
} from "../_shared/consent.ts";
import {
  deriveAuthorRef,
} from "../_shared/crypto.ts";

const enabled = Deno.env.get("CF_VTL_INTEGRATION_TESTS") === "true";

Deno.test({
  name: "Live integration: synthetic six-prompt source package reaches CanonForge development API",
  ignore: !enabled,
  async fn() {
    if (Deno.env.get("CANONFORGE_ENVIRONMENT") !== "development") {
      throw new Error("Live integration tests require CANONFORGE_ENVIRONMENT=development.");
    }
    const baseUrl = Deno.env.get("CANONFORGE_API_BASE_URL") || "";
    const token = Deno.env.get("CANONFORGE_VTL_SERVICE_TOKEN") || "";
    const projectId = Deno.env.get("CANONFORGE_VTL_PROJECT_ID") || "";
    const allowedHosts = (Deno.env.get("CANONFORGE_ALLOWED_HOSTS") || "")
      .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
    const parsed = new URL(baseUrl);
    if (
      parsed.hostname === "voicetolegacy.org" ||
      parsed.hostname === "www.voicetolegacy.org" ||
      parsed.hostname === "cywudaqttafinhujonvu.supabase.co" ||
      !allowedHosts.includes(parsed.host.toLowerCase())
    ) {
      throw new Error("Integration test target is not an explicitly allowlisted development host.");
    }
    if (!token || !projectId) throw new Error("Development API credentials are missing.");

    const policy = JSON.parse(Deno.env.get("VTL_CONSENT_POLICY_JSON") || "{}");
    const sessionId = "synthetic-cf-vtl-vs-002-" + crypto.randomUUID();
    const authorRefSecret = Deno.env.get("VTL_AUTHOR_REF_SECRET") || "";
    const consentSecret = Deno.env.get("VTL_CONSENT_SIGNING_SECRET") || "";
    if (authorRefSecret.length < 32 || consentSecret.length < 32) {
      throw new Error("Synthetic integration consent signing secrets are not configured.");
    }
    const authorRef = await deriveAuthorRef(sessionId, authorRefSecret);
    const receipts = await createConsentReceipts({
      sessionId,
      authorRefSecret,
      consentSigningSecret: consentSecret,
      policy,
    });
    const prompts = [
      "story",
      "people",
      "experience",
      "signature_legacy",
      "refuse_to_die",
      "desired_impact",
    ];
    const sourcePackage = {
      author_ref: authorRef,
      source_schema_id: "vtl-marpc-002-v1",
      responses: prompts.map((promptId) => ({
        prompt_id: promptId,
        response_text: "SYNTHETIC ACCEPTANCE FIXTURE ONLY: " + promptId +
          " response used to validate the CanonForge VTL development API.",
      })),
      consent_receipts: receipts,
    };
    const client = createCanonForgeClient({
      baseUrl,
      serviceToken: token,
      projectId,
      allowedHosts,
    });
    const key = "cf-vtl-vs-002-it-" + crypto.randomUUID();
    const first = await client.createSourceBrief(sourcePackage, key);
    if (typeof first.job_id !== "string") throw new Error("CanonForge did not return a job id.");
    const replay = await client.createSourceBrief(sourcePackage, key);
    if (replay.job_id !== first.job_id) throw new Error("Idempotent replay returned a different job.");

    let completed: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const current = await client.getJob(first.job_id);
      if (current.status === "SUCCEEDED") {
        completed = current;
        break;
      }
      if (current.status === "FAILED") {
        throw new Error("CanonForge development job failed: " + String(current.error_code || "unknown"));
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!completed) throw new Error("CanonForge development job did not complete within 30 seconds.");
    const result = completed.result as Record<string, unknown> | undefined;
    const artifactIds = result?.artifact_ids as Record<string, string> | undefined;
    if (!artifactIds) throw new Error("Completed job did not return artifact references.");
    for (const artifactId of Object.values(artifactIds)) {
      const artifact = await client.getArtifact(artifactId);
      if (typeof artifact.content_hash !== "string" || artifact.content_hash.length !== 64) {
        throw new Error("Artifact did not return a SHA-256 content hash.");
      }
    }
  },
});
