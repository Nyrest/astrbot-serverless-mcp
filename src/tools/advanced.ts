import { z } from "zod";
import { ApiError, scopes, type AstrBot, type Method } from "../client.ts";
import { confirmed, id, page, type Register } from "./register.ts";

const jsonObject = z.record(z.string(), z.json());
type JsonObject = z.infer<typeof jsonObject>;
type JsonValue = JsonObject[string];
const document = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
  components: jsonObject.optional(),
});
const operation = z.object({
  operationId: id,
  summary: z.string().default(""),
  "x-astrbot-scope": z.string().optional(),
  "x-astrbot-sensitive-scopes": z.array(z.string()).optional(),
  parameters: z.array(jsonObject).default([]),
  requestBody: jsonObject.optional(),
});
const info = z.object({
  id,
  summary: z.string(),
  scope: z.string().optional(),
  sensitive_scopes: z.array(z.string()).optional(),
  tool: z.enum(["read_operation", "write_operation"]),
});
const parameter = z.object({
  name: id,
  in: z.enum(["path", "query"]),
  required: z.boolean().default(false),
  schema: jsonObject,
});
const requestBody = z.object({
  required: z.boolean().default(false),
  content: z.record(z.string(), z.object({ schema: jsonObject })),
});
const argumentFields = {
  id: id.describe(
    "Exact operation ID returned by search_operations. Call describe_operation first.",
  ),
  path: z
    .record(z.string(), id)
    .optional()
    .describe("Named route parameters, without URL encoding."),
  query: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe("Only the query fields listed by describe_operation."),
};
const args = z.strictObject({ ...argumentFields, body: z.json().optional() });
const direct = new Set([
  "POST /chat",
  "POST /im/messages",
  "POST /im/message",
  "POST /file",
  "GET /providers",
  "GET /bots",
  "GET /mcp/servers",
  "GET /plugins",
  "GET /im/bots",
  "GET /chat/sessions",
  "GET /sessions/active-umos",
]);
const verbs: Method[] = ["GET", "POST", "PATCH", "PUT", "DELETE"];
export async function discover(api: AstrBot) {
  const doc = document.parse(await api.request("GET", "/openapi.json"));
  const entries = [];
  for (const [full, methods] of Object.entries(doc.paths)) {
    if (
      !full.startsWith("/api/v1/") ||
      full.endsWith("/ws") ||
      full.includes("/plugins/extensions/")
    )
      continue;
    const path = full.slice("/api/v1".length);
    for (const method of verbs) {
      if (direct.has(method + " " + path)) continue;
      const parsed = operation.safeParse(methods[method.toLowerCase()]);
      if (!parsed.success) continue;
      const op = parsed.data;
      // In AstrBot, GET /chat/sessions/new mutates state.
      const read =
        method === "GET" &&
        path !== "/chat/sessions/new" &&
        /^(get|list|download|read|search)/i.test(op.operationId);
      const detail =
        z.array(jsonObject).optional().parse(methods.parameters) ?? [];
      const summary = info.parse({
        id: op.operationId,
        summary: op.summary,
        scope: op["x-astrbot-scope"],
        sensitive_scopes: op["x-astrbot-sensitive-scopes"],
        tool: read ? "read_operation" : "write_operation",
      });
      entries.push({
        summary,
        path,
        method,
        params: [...detail, ...op.parameters],
        body: op.requestBody,
      });
    }
  }
  return { entries, components: doc.components };
}

// Expand only local references. Never follow links supplied by a remote schema.
function expand(
  value: JsonValue,
  components: JsonObject,
  depth = 0,
): JsonValue {
  if (depth > 28)
    throw new ApiError("Schema is recursive or too deeply nested.");
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value))
    return value.map((item) => expand(item, components, depth + 1));
  if (typeof value.$ref === "string") {
    const ref = value.$ref;
    if (!ref.startsWith("#/components/"))
      throw new ApiError("Unsupported external schema reference.");
    let node: JsonValue = components;
    for (const part of ref.slice("#/components/".length).split("/")) {
      if (
        !node ||
        typeof node !== "object" ||
        Array.isArray(node) ||
        !Object.hasOwn(node, part)
      )
        throw new ApiError("Missing schema component.");
      node = node[part] ?? null;
    }
    return expand(node, components, depth + 1);
  }
  if (value.format === "binary")
    return {
      type: "object",
      properties: {
        filename: { type: "string" },
        base64: { type: "string" },
        mime_type: { type: "string" },
      },
      required: ["filename", "base64"],
    };
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      expand(v, components, depth + 1),
    ]),
  );
}

export async function describe(api: AstrBot, id: string) {
  const { entries, components = {} } = await discover(api);
  const matches = entries.filter((e) => e.summary.id === id);
  const op = matches[0];
  if (!op || matches.length !== 1)
    throw new ApiError(
      "No unique operation with this ID. Use search_operations to find an exact match.",
    );
  const parameters = op.params.map((p) =>
    parameter.parse(expand(p, components)),
  );
  const body = op.body
    ? requestBody.parse(expand(op.body, components))
    : undefined;
  const media = body ? Object.keys(body.content)[0] : undefined;
  return {
    ...op.summary,
    method: op.method,
    route: op.path,
    parameters,
    media,
    body: media ? body?.content[media]?.schema : undefined,
    body_required: body?.required ?? false,
  };
}
function validate(schema: JsonObject, value: unknown, field: string) {
  try {
    const check = z.fromJSONSchema(schema).safeParse(value);
    if (check.success) return;
    const problem = check.error.issues[0];
    throw new ApiError(
      "Invalid " +
        [field, ...(problem?.path ?? [])].join(".") +
        ". " +
        problem?.message +
        ". See describe_operation.",
    );
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(
      "Unsupported schema for " +
        field +
        ". Check the installed OpenAPI version.",
    );
  }
}
export async function invoke(
  api: AstrBot,
  input: z.infer<typeof args>,
  tool: "read_operation" | "write_operation",
) {
  const op = await describe(api, input.id);
  if (op.tool !== tool)
    throw new ApiError("Use " + op.tool + " for this operation.");
  let path = op.route;
  for (const group of ["path", "query"] as const) {
    const params = op.parameters.filter((p) => p.in === group);
    const fields = input[group] ?? {};
    for (const key of Object.keys(fields))
      if (!params.some((p) => p.name === key))
        throw new ApiError("Unexpected " + group + " field: " + key);
    for (const param of params) {
      const value = Object.hasOwn(fields, param.name)
        ? fields[param.name]
        : undefined;
      if (value === undefined) {
        if (param.required || group === "path")
          throw new ApiError(
            "Missing " + group + "." + param.name + ". See describe_operation.",
          );
        continue;
      }
      validate(param.schema, value, group + "." + param.name);
      if (group === "path") {
        if (value === "." || value === "..")
          throw new ApiError("Invalid path parameter.");
        path = path.replaceAll(
          "{" + param.name + "}",
          encodeURIComponent(value),
        );
      }
    }
  }
  if (/[{}]/.test(path)) throw new ApiError("Unresolved path parameter.");
  if (input.body === undefined && op.body_required)
    throw new ApiError("Missing body. See describe_operation.");
  if (input.body !== undefined) {
    if (!op.body) throw new ApiError("This operation does not accept a body.");
    validate(op.body, input.body, "body");
  }
  const data = await api.request(op.method, path, {
    scope: op.scope,
    media: op.media,
    query: input.query,
    body: input.body,
  });
  return { id: input.id, data: z.json().parse(data) };
}
export function advancedTools(add: Register, api: AstrBot) {
  add({
    name: "search_operations",
    title: "Find advanced operations",
    effect: "read",
    description:
      "Fallback when no dedicated tool fits. Search the installed API by English keyword or permission scope. Results do not imply permission. Pass an exact ID to describe_operation.",
    input: z.strictObject({
      keyword: id.optional(),
      scope: scopes.optional(),
      ...page,
    }),
    output: z.object({ operations: z.array(info), total: z.int() }),
    run: async ({ keyword, scope, page, page_size }) => {
      const rows = (await discover(api)).entries
        .map((e) => e.summary)
        .filter(
          (o) =>
            (!scope || scope === o.scope) &&
            (!keyword ||
              [o.id, o.summary, o.scope]
                .join(" ")
                .toLowerCase()
                .includes(keyword.toLowerCase())),
        );
      return {
        operations: rows.slice((page - 1) * page_size, page * page_size),
        total: rows.length,
      };
    },
  });
  add({
    name: "describe_operation",
    title: "Inspect required arguments",
    effect: "read",
    description:
      "Inspect parameter names, required fields, body schema, scopes and which tool to call. Use filenames and base64 for multipart files.",
    input: z.strictObject({ id: argumentFields.id }),
    output: info.extend({
      method: z.string(),
      route: id,
      parameters: z.array(parameter),
      media: z.string().optional(),
      body: jsonObject.optional(),
      body_required: z.boolean(),
    }),
    run: ({ id }) => describe(api, id),
  });
  const output = z.object({ id, data: z.json() });
  add({
    name: "read_operation",
    title: "Read advanced AstrBot data",
    effect: "read",
    description:
      "Use only when describe_operation selects read_operation. Pass exactly the listed path and query fields. Returned data may contain private content.",
    input: z.strictObject(argumentFields),
    output,
    run: (input) => invoke(api, input, "read_operation"),
  });
  add({
    name: "write_operation",
    title: "Run an advanced change",
    effect: "change",
    description:
      "Use only when describe_operation selects write_operation. Explain target and effects, obtain approval, then submit once. Never write back redacted fields.",
    input: args.extend({ confirmed }),
    output,
    run: (input) => invoke(api, input, "write_operation"),
  });
}
