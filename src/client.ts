import { z } from "zod";

export interface Secrets {
  ASTRBOT_API_URL: string;
  ASTRBOT_API_KEY: string;
  AUTH_TOKEN: string;
}
export const scopes = z.enum([
  "bot",
  "provider",
  "config",
  "chat",
  "im",
  "data",
  "file",
  "plugin",
  "skill",
  "persona",
  "mcp",
]);
export type Scope = z.infer<typeof scopes>;
export type Method = "GET" | "PATCH" | "POST" | "PUT" | "DELETE";
export type Query = Record<string, string | number | boolean | undefined>;
export interface Options {
  query?: Query;
  body?: unknown;
  media?: string;
  scope?: string;
}
export class ApiError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}
const maxBytes = 2 * 1024 * 1024;
async function bytes(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new ApiError(
        "Response exceeds 2 MiB. Narrow the filter or reduce page_size.",
      );
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
export const upload = z.strictObject({
  filename: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^/\\]+$/),
  base64: z.base64().min(1),
  mime_type: z
    .string()
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .optional(),
});
function multipart(input: unknown) {
  const form = new FormData();
  const fields = z.record(z.string(), z.unknown()).parse(input);
  for (const [name, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === "object") {
        const { filename, base64, mime_type } = upload.parse(item);
        form.append(
          name,
          new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
            type: mime_type,
          }),
          filename,
        );
      } else form.append(name, String(item));
    }
  }
  return form;
}
function decode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
function parseEvents(text: string) {
  return text
    .split(/\r?\n\r?\n/)
    .map((block) =>
      block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n"),
    )
    .filter((data) => data && data !== "[DONE]")
    .map(decode);
}
const envelope = z.object({
  status: z.enum(["ok", "error"]),
  message: z.string().nullish(),
  data: z.unknown().optional(),
});
export class AstrBot {
  private readonly env: Secrets;
  private readonly signal?: AbortSignal;
  constructor(env: Secrets, signal?: AbortSignal) {
    this.env = env;
    this.signal = signal;
  }
  async acknowledge(method: "POST" | "PATCH", path: string, options: Options) {
    const data = await this.request(method, path, options);
    if (
      typeof data !== "object" ||
      data === null ||
      Array.isArray(data) ||
      ("success" in data && data.success === false)
    )
      throw new ApiError(
        "AstrBot did not acknowledge the action. Verify the result before retrying.",
      );
  }
  async request(
    method: Method,
    path: string,
    { query, body, media = "application/json", scope }: Options = {},
  ): Promise<unknown> {
    let base: URL;
    try {
      base = new URL(this.env.ASTRBOT_API_URL);
    } catch {
      throw new ApiError(
        "Invalid URL in ASTRBOT_API_URL. Include the https:// scheme.",
      );
    }
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new ApiError(
        "Set ASTRBOT_API_URL to an HTTPS address without credentials, query or fragment.",
      );
    base.pathname = base.pathname.replace(/(?:\/api\/v1)?\/*$/, "") + "/api/v1";
    const url = new URL(base.href + path);
    if (
      !path.startsWith("/") ||
      url.origin !== base.origin ||
      !url.pathname.startsWith(base.pathname + "/") ||
      url.search ||
      url.hash
    )
      throw new ApiError("Invalid AstrBot endpoint.");
    for (const [name, value] of Object.entries(query ?? {}))
      if (value !== undefined) url.searchParams.set(name, String(value));
    const headers = new Headers({
      Authorization: "Bearer " + this.env.ASTRBOT_API_KEY,
    });
    const timeout = AbortSignal.timeout(90000);
    const options: RequestInit = {
      method,
      headers,
      redirect: "error",
      signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout,
    };
    if (body !== undefined) {
      if (media === "multipart/form-data") options.body = multipart(body);
      else {
        headers.set("Content-Type", media);
        options.body =
          media === "text/plain"
            ? z.string().parse(body)
            : JSON.stringify(body);
      }
    }
    const response = await fetch(url, options).catch((cause: unknown) => {
      const error = new ApiError(
        "AstrBot connection failed. Check the result before retrying a write.",
      );
      error.cause = cause;
      throw error;
    });
    if (!response.ok) {
      const type = response.headers.get("content-type") ?? "unknown";
      const ray = response.headers.get("cf-ray");
      const challenge = response.headers.get("cf-mitigated") === "challenge";
      const raw = await bytes(response).catch(() => new Uint8Array());
      const body = new TextDecoder().decode(raw);
      const value = decode(body);
      const detail = z.object({ message: z.string() }).safeParse(value);
      const code = body.match(/error (?:code:?\s*)?(1\d{3})\b/i)?.[1];
      const reason = challenge
        ? "Cloudflare challenge"
        : detail.success
          ? detail.data.message.slice(0, 240)
          : code
            ? "Cloudflare error " + code
            : type.includes("text/html")
              ? "HTML response from gateway"
              : type.includes("text/plain")
                ? body.slice(0, 160)
                : "";
      const hints: Record<number, string> = {
        401: "Check ASTRBOT_API_KEY in the deployment.",
        403:
          "Check AstrBot API key permissions" +
          (scope ? " for " + scope : "") +
          ". Only grant the required scope.",
        404: "Check the ID and installed AstrBot version.",
        422: "Check required fields and their types.",
        429: "Wait before trying again.",
      };
      throw new ApiError(
        "Upstream HTTP " +
          response.status +
          " (" +
          type.split(";")[0] +
          (ray ? ", Ray " + ray : "") +
          ")" +
          ". " +
          (reason ||
            hints[response.status] ||
            "Check the request and AstrBot logs."),
        response.status,
      );
    }
    const data = await bytes(response);
    const type = response.headers.get("content-type") ?? "text/plain";
    if (!/json|^text\//i.test(type)) {
      let binary = "";
      for (let i = 0; i < data.length; i += 8192)
        binary += String.fromCharCode(...data.subarray(i, i + 8192));
      return { mediaType: type, base64: btoa(binary) };
    }
    const text = new TextDecoder().decode(data);
    if (type.includes("event-stream")) return parseEvents(text);
    if (type.includes("text/html"))
      throw new ApiError("AstrBot returned HTML. Check the API URL.");
    const value = decode(text);
    if (
      type.includes("json") &&
      text.trim() &&
      typeof value === "string" &&
      !text.trim().startsWith('"')
    )
      throw new ApiError(
        "Invalid JSON from AstrBot. Check the result before retrying.",
      );
    if (
      method !== "GET" &&
      type.includes("json") &&
      value &&
      typeof value === "object" &&
      "error" in value &&
      value.error
    )
      throw new ApiError(
        "AstrBot reported an error. Verify the result before retrying.",
      );
    const result = envelope.safeParse(value);
    if (!result.success) return value;
    if (result.data.status === "error")
      throw new ApiError(
        "AstrBot rejected the request. " +
          (result.data.message ?? "Check permissions and parameters.").slice(
            0,
            240,
          ),
      );
    return result.data.data ?? {};
  }
}
