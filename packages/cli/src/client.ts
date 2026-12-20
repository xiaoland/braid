import type { Configuration, resolveEvent } from "./config.ts";

// The service owns validation, version checks and matching for both clients.
export function controlClient(base: string, token: string) {
  async function request<T>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await fetch(base + path, {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    return answer;
  }
  return {
    request,
    read: (version?: number) =>
      request<Configuration>(
        "GET",
        version === undefined ? "/api/config" : "/api/config/" + version,
      ),
    apply: (config: unknown) => request<Configuration>("PUT", "/api/config", config),
    preview: (config: unknown, event: unknown) =>
      request<ReturnType<typeof resolveEvent>>("POST", "/api/preview", { config, event }),
  };
}
