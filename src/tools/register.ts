import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ApiError, type Secrets, type Scope } from "../client.ts";

export const id = z.string().trim().min(1).max(512);
export const page = {
  page: z.int().positive().default(1).describe("Page number starting at 1."),
  page_size: z
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe("Items per page. Start with 20."),
};
export const confirmed = z
  .literal(true)
  .describe(
    "Set true only after the user authorizes this exact action and target.",
  );
export const mode = {
  read: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  send: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  change: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
};
const sensitive =
  /^(?:.*(?:password|passwd|secret|token|api[_-]?keys?|private[_-]?key)|authorization|cookie|headers|env|keys?)$/i;
export function redact(
  value: unknown,
  env: Secrets,
  maskFields = true,
): unknown {
  if (typeof value === "string") {
    let text = value;
    for (const key of [
      env.ASTRBOT_API_URL,
      env.ASTRBOT_API_KEY,
      env.AUTH_TOKEN,
    ])
      if (key) text = text.split(key).join("[redacted]");
    return text;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, env, maskFields));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        maskFields && sensitive.test(key) && v != null
          ? "[redacted]"
          : redact(v, env, maskFields),
      ]),
    );
  }
  return value;
}
interface Spec<I extends z.ZodObject, O extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  scope?: Scope;
  effect: keyof typeof mode;
  input: I;
  output: O;
  run: (input: z.output<I>) => Promise<z.input<O>>;
}
export function registrar(server: McpServer, env: Secrets) {
  return function register<I extends z.ZodObject, O extends z.ZodObject>(
    spec: Spec<I, O>,
  ) {
    async function execute(raw: unknown): Promise<CallToolResult> {
      let phase = "input";
      try {
        const args = spec.input.parse(raw);
        phase = "execution";
        const result = await spec.run(args);
        phase = "output";
        // Preserve JSON Schema field definitions even when a field is named api_key.
        const structuredContent = spec.output.parse(
          redact(result, env, spec.name !== "describe_operation"),
        );
        return {
          structuredContent,
          content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        };
      } catch (error) {
        let detail: string;
        if (error instanceof z.ZodError) {
          detail = error.issues
            .slice(0, 3)
            .map((i) => (i.path.join(".") || "root") + ": " + i.message)
            .join(", ");
        } else if (error instanceof Error) {
          detail = error.message;
          if (error.cause instanceof Error)
            detail +=
              " (" + error.cause.name + ": " + error.cause.message + ")";
        } else {
          detail = typeof error === "string" ? error : "Thrown " + typeof error;
        }
        const kind =
          error instanceof ApiError
            ? "ApiError"
            : error instanceof Error
              ? error.name
              : "Error";
        const message = String(redact(kind + ": " + detail, env))
          .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
          .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]")
          .replace(
            /(["']?(?:api[_-]?key|password|token|secret|authorization|cookie)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
            "$1[redacted]",
          )
          .replace(/[\r\n]+/g, " ")
          .slice(0, 800);
        return {
          isError: true,
          content: [
            { type: "text", text: `[${spec.name}/${phase}] ${message}` },
          ],
        };
      }
    }
    server.registerTool<z.ZodObject, z.ZodObject>(
      spec.name,
      {
        title: spec.title,
        description:
          spec.description +
          (spec.scope ? " Required scope: " + spec.scope + "." : ""),
        inputSchema: spec.input,
        outputSchema: spec.output,
        annotations: mode[spec.effect],
      },
      execute,
    );
  };
}
export type Register = ReturnType<typeof registrar>;
