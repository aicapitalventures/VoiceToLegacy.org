export interface CanonForgeClientConfig {
  baseUrl: string;
  serviceToken: string;
  projectId: string;
  allowedHosts: string[];
}

export class CanonForgeApiError extends Error {
  status: number;
  constructor(status: number) {
    super("CANONFORGE_HTTP_" + status);
    this.name = "CanonForgeApiError";
    this.status = status;
  }
}

export function createCanonForgeClient(
  config: CanonForgeClientConfig,
  fetchImpl: typeof fetch = fetch,
) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  if (!baseUrl || !config.serviceToken || !config.projectId) {
    throw new Error("CANONFORGE_CONFIGURATION_INCOMPLETE");
  }
  const parsed = new URL(baseUrl);
  if (
    parsed.protocol !== "https:" &&
    parsed.hostname !== "localhost" &&
    parsed.hostname !== "127.0.0.1"
  ) {
    throw new Error("CANONFORGE_API_MUST_USE_HTTPS");
  }
  if (!config.allowedHosts.includes(parsed.host.toLowerCase())) {
    throw new Error("CANONFORGE_API_HOST_NOT_ALLOWLISTED");
  }

  async function request(
    method: string,
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      "Authorization": "Bearer " + config.serviceToken,
      "Accept": "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const response = await fetchImpl(baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new CanonForgeApiError(response.status);
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("CANONFORGE_INVALID_JSON_RESPONSE");
    }
    return result as Record<string, unknown>;
  }

  return {
    createSourceBrief(
      sourcePackage: Record<string, unknown>,
      idempotencyKey: string,
    ) {
      return request("POST", "/internal/v1/vtl/jobs", {
        operation: "PREPARE_SOURCE_BRIEF",
        project_id: config.projectId,
        source_package: sourcePackage,
      }, idempotencyKey);
    },
    applyAuthorCorrection(
      correction: Record<string, unknown>,
      idempotencyKey: string,
    ) {
      return request("POST", "/internal/v1/vtl/jobs", {
        operation: "APPLY_AUTHOR_CORRECTION",
        project_id: config.projectId,
        correction,
      }, idempotencyKey);
    },
    getJob(jobId: string) {
      return request(
        "GET",
        "/internal/v1/vtl/jobs/" + encodeURIComponent(jobId),
      );
    },
    getArtifact(artifactId: string) {
      return request(
        "GET",
        "/internal/v1/vtl/artifacts/" + encodeURIComponent(artifactId),
      );
    },
  };
}
