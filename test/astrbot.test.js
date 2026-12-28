import test from "node:test";
import assert from "node:assert/strict";
import { execute, request } from "../astrbot.js";
import { handleMcp } from "../mcp.js";

const env = {
  ASTRBOT_API_URL: "https://bot.example.com/api/v1/",
  ASTRBOT_API_KEY: "private-api-key",
  AUTH_TOKEN: "private-mcp-key",
};

test("uses AstrBot credentials, preserves sessions and reads streamed replies", async (t) => {
  const body = { username: "alice", session_id: "one", message: "hi" };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url.href, "https://bot.example.com/api/v1/chat");
    assert.equal(opts.headers.Authorization, "Bearer private-api-key");
    assert.equal(opts.redirect, "error");
    assert.deepEqual(JSON.parse(opts.body), body);
    return new Response('data: {"text":"hi"}\r\n\r\ndata: [DONE]\n\n', {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  assert.deepEqual(await request(env, "POST", "/chat", { body }), [
    { text: "hi" },
  ]);
});

test("uses documented routes only and separates reads from changes", async (t) => {
  const paths = {
    "/api/v1/bots/{bot_id}": {
      get: { operationId: "getBot" },
      delete: { operationId: "deleteBot" },
    },
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    url.pathname.endsWith("openapi.json")
      ? Response.json({ paths })
      : Response.json({ url: url.href }),
  );
  const args = { id: "getBot", path: { bot_id: "a?b" }, query: { q: "x&y" } };
  assert.deepEqual(await execute(env, args, true), {
    url: "https://bot.example.com/api/v1/bots/a%3Fb?q=x%26y",
  });
  await assert.rejects(
    execute(env, { ...args, id: "deleteBot" }, true),
    /read\/write/,
  );
  await assert.rejects(
    execute(env, { ...args, path: { bot_id: ".." } }, true),
    /parameter/,
  );
  await assert.rejects(execute(env, { id: "arbitrary" }, false), /operation/);
});

test("returns scope errors without echoing the upstream response", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("private", { status: 403 }),
  );
  await assert.rejects(request(env, "GET", "/bots"), /permissions/);
});

test("MCP client can initialize, discover and call tools over Streamable HTTP", async (t) => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    seen.push(url.pathname);
    if (url.pathname.endsWith("/im/messages"))
      return new Response(null, { status: 404 });
    return Response.json({ result: "sent", echo: env.ASTRBOT_API_KEY });
  });
  const client = new Client({ name: "test", version: "1" });
  const transport = new StreamableHTTPClientTransport(
    new URL("https://worker.example/mcp"),
    {
      fetch: (url, options) => handleMcp(new Request(url, options), env),
    },
  );
  await client.connect(transport);
  try {
    assert.equal((await client.listTools()).tools.length, 6);
    const result = await client.callTool({
      name: "send_message",
      arguments: { umo: "test", message: "hello" },
    });
    assert.equal(result.isError, false);
    assert.deepEqual(JSON.parse(result.content[0].text), {
      result: "sent",
      echo: "[redacted]",
    });
    assert.deepEqual(seen, ["/api/v1/im/messages", "/api/v1/im/message"]);
  } finally {
    await client.close();
  }
});
