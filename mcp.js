import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { request, catalog, execute } from "./astrbot.js";

const string = z.string().min(1);
const message = z.union([
  string,
  z.array(z.record(z.string(), z.unknown())).min(1),
]);
const params = {
  id: string,
  path: z.record(z.string(), string).optional(),
  query: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
};

export async function handleMcp(req, env) {
  if (new URL(req.url).pathname !== "/mcp")
    return new Response(null, { status: 404 });
  if (req.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({
    name: "astrbot-serverless-mcp",
    version: "1.0.0",
  });
  function tool(name, description, inputSchema, readOnlyHint, run) {
    server.registerTool(
      name,
      { description, inputSchema, annotations: { readOnlyHint } },
      async (args) => {
        let text,
          isError = false;
        try {
          const result = await run(args);
          text = typeof result === "string" ? result : JSON.stringify(result);
        } catch (e) {
          text = e.message;
          isError = true;
        }
        for (const secret of [
          env.ASTRBOT_API_URL,
          env.ASTRBOT_API_KEY,
          env.AUTH_TOKEN,
        ])
          text = text.replaceAll(secret, "[redacted]");
        return { content: [{ type: "text", text }], isError };
      },
    );
  }
  tool(
    "chat",
    "Chat with AstrBot. Reuse username and session_id to continue.",
    { username: string, message, session_id: string.optional() },
    false,
    (body) => request(env, "POST", "/chat", { body }),
  );
  tool(
    "list_sessions",
    "List chat sessions for a username.",
    {
      username: string,
      page: z.number().int().positive().optional(),
      page_size: z.number().int().positive().optional(),
    },
    true,
    (query) => request(env, "GET", "/chat/sessions", { query }),
  );
  tool(
    "send_message",
    "Send a real message to a confirmed AstrBot destination (UMO).",
    { umo: string, message },
    false,
    async (body) => {
      try {
        return await request(env, "POST", "/im/messages", { body });
      } catch (e) {
        if (e.message !== "AstrBot HTTP 404") throw e;
        return request(env, "POST", "/im/message", { body });
      }
    },
  );
  tool(
    "search_operations",
    "Search available AstrBot operations by keyword or scope. Give an exact id for input details.",
    { keyword: z.string().optional(), id: string.optional() },
    true,
    async ({ keyword = "", id }) => {
      const { entries, describe } = await catalog(env);
      if (id)
        return (
          describe(entries.find((o) => o.id === id)) ?? "Unknown operation"
        );
      return entries
        .map(({ parameters, body, ...info }) => info)
        .filter((o) =>
          JSON.stringify(o).toLowerCase().includes(keyword.toLowerCase()),
        );
    },
  );
  tool(
    "read_operation",
    "Run a GET operation found by search_operations.",
    params,
    true,
    (args) => execute(env, args, true),
  );
  tool(
    "write_operation",
    "Run a non-GET operation after confirming changes. For uploads use {filename,base64} per file field.",
    { ...params, body: z.unknown().optional() },
    false,
    (args) => execute(env, args, false),
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
