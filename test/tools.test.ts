import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleMcp } from "../src/mcp.ts";
import { AstrBot, ApiError } from "../src/client.ts";

const env = {
  ASTRBOT_API_URL: "https://bot.example.org/prefix/api/v1/",
  ASTRBOT_API_KEY: "private-api-key",
  AUTH_TOKEN: "private-mcp-key",
};
const ok = (data: unknown) => Response.json({ status: "ok", data });
async function fixture(
  t: TestContext,
  respond: (url: URL, options: RequestInit) => Response = () => ok({}),
) {
  const requests: { url: URL; options: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    requests.push({ url, options });
    return respond(url, options);
  });
  const client = new Client({ name: "test", version: "1" });
  const transport = new StreamableHTTPClientTransport(
    new URL("https://worker.example/mcp"),
    {
      fetch: async (url, options) =>
        handleMcp(new Request(String(url), options), env),
    },
  );
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
  return { client, tools, call, requests };
}

test("SDK advertises strict schemas, annotations, guidance, prompts and resource", async (t) => {
  const { tools, client, requests } = await fixture(t);
  assert.equal(tools.length, 20);
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    assert.equal(tool.outputSchema?.type, "object", tool.name);
    assert.ok(tool.description && tool.annotations);
  }
  assert.equal(
    tools.find((t) => t.name === "list_plugins")?.annotations?.readOnlyHint,
    true,
  );
  assert.equal(
    tools.find((t) => t.name === "set_enabled")?.annotations?.destructiveHint,
    true,
  );
  assert.match(client.getInstructions() ?? "", /list_destinations/);
  assert.equal((await client.listPrompts()).prompts.length, 2);
  assert.match(
    JSON.stringify(
      await client.getPrompt({
        name: "draft_message",
        arguments: { recipient: "A", message: "hello" },
      }),
    ),
    /Do not send/,
  );
  const resource = await client.readResource({ uri: "astrbot://guide" });
  assert.match(JSON.stringify(resource), /403/);
  assert.equal(requests.length, 0);
});

test("malformed input, unsupported segments and missing consent never reach AstrBot", async (t) => {
  const { call, requests } = await fixture(t);
  for (const [name, args] of [
    [
      "chat",
      { username: "alice", message: [{ type: "reply", message_id: "1" }] },
    ],
    ["chat", { username: "alice", message: [{ type: "image" }] }],
    ["list_sessions", { username: "alice", page_size: 500 }],
    ["list_bots", { unknown: true }],
    ["send_message", { umo: "test:FriendMessage:123", message: "hi" }],
    [
      "send_message",
      {
        umo: "test:FriendMessage:123",
        message: [{ type: "reply", message_id: "1" }],
        confirmed: true,
      },
    ],
    [
      "set_enabled",
      { target: "provider", id: "sample", enabled: "false", confirmed: true },
    ],
    ["write_operation", { id: "deleteBot", confirmed: false }],
  ] as const)
    assert.equal((await call(name, args)).isError, true, name);
  assert.equal(requests.length, 0);
});

test("chat retains visible deltas and session ID but excludes tool and reasoning events", async (t) => {
  const events = [
    { type: "session_id", session_id: "sid" },
    { type: "plain", data: "secret", chain_type: "reasoning" },
    { type: "plain", data: "Hi " },
    { type: "plain", data: "internal", chain_type: "tool_call_result" },
    { type: "plain", data: "Alice" },
    { type: "end" },
  ];
  const { call, requests } = await fixture(
    t,
    () =>
      new Response(
        events.map((e) => "data: " + JSON.stringify(e) + "\r\n\r\n").join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  const body = { username: "alice", message: "hi", session_id: "sid" };
  const result = await call("chat", body);
  assert.deepEqual(result.structuredContent, {
    session_id: "sid",
    reply: "Hi Alice",
    attachments: [],
  });
  const req = requests[0]!;
  assert.equal(req.url.href, "https://bot.example.org/prefix/api/v1/chat");
  assert.equal(
    new Headers(req.options.headers).get("Authorization"),
    "Bearer " + env.ASTRBOT_API_KEY,
  );
  assert.equal(req.options.redirect, "error");
  assert.deepEqual(JSON.parse(String(req.options.body)), body);
});
test("lists omit configuration secrets and support paginated session lookup", async (t) => {
  const { call, requests } = await fixture(t, (url) =>
    url.pathname.endsWith("/providers")
      ? ok({
          providers: [
            {
              id: "model-1",
              enable: true,
              key: ["credential"],
              base_url: "internal",
            },
          ],
        })
      : ok({
          sessions: [{ session_id: "sid", display_name: "topic" }],
          page: 1,
          page_size: 20,
          total: 1,
        }),
  );
  assert.deepEqual((await call("list_providers")).structuredContent, {
    providers: [{ id: "model-1", enable: true }],
  });
  const response = await call("list_sessions", { username: "Alice & Bob" });
  assert.equal(response.structuredContent?.total, 1);
  assert.equal(requests[1]?.url.searchParams.get("username"), "Alice & Bob");
  assert.equal(requests[1]?.url.searchParams.get("page_size"), "20");
});
test("destination lookup, confirmed send and legacy fallback omit local consent field", async (t) => {
  const umo = "platform:FriendMessage:123";
  const { call, requests } = await fixture(t, (url) => {
    if (url.pathname.endsWith("/active-umos"))
      return ok({ umos: [umo, "other:GroupMessage:32"] });
    if (url.pathname.endsWith("/im/messages"))
      return new Response(null, { status: 404 });
    return ok({});
  });
  assert.deepEqual(
    (await call("list_destinations", { keyword: "123" })).structuredContent,
    { destinations: [{ umo }], total: 1 },
  );
  assert.equal(
    (await call("send_message", { umo, message: "hello", confirmed: true }))
      .structuredContent?.accepted,
    true,
  );
  assert.equal(requests.length, 3);
  assert.deepEqual(JSON.parse(String(requests[2]?.options.body)), {
    umo,
    message: "hello",
  });
});
test("component changes use the exact endpoint and identifier for each type", async (t) => {
  const { call, requests } = await fixture(t);
  for (const [target, path, key] of [
    ["plugin", "plugins/enabled", "plugin_id"],
    ["bot", "bots/enabled", "bot_id"],
    ["provider", "providers/enabled", "provider_id"],
    ["skill", "skills/by-name", "skill_name"],
    ["mcp", "mcp/servers/enabled", "server_name"],
  ] as const) {
    const result = await call("set_enabled", {
      target,
      id: "demo",
      enabled: false,
      confirmed: true,
    });
    assert.ok(result.structuredContent?.verify_with);
    const req = requests.at(-1)!;
    assert.equal(req.options.method, "PATCH");
    assert.equal(req.url.pathname, "/prefix/api/v1/" + path);
    assert.deepEqual(JSON.parse(String(req.options.body)), {
      [key]: "demo",
      enabled: false,
    });
  }
});
test("multipart upload preserves bytes and media type", async (t) => {
  const { call, requests } = await fixture(t, () =>
    ok({ attachment_id: "item", type: "image", filename: "pic.png" }),
  );
  assert.equal(
    (
      await call("upload_attachment", {
        filename: "pic.png",
        base64: "YQ==",
        mime_type: "image/png",
      })
    ).structuredContent?.attachment_id,
    "item",
  );
  const form = requests[0]?.options.body;
  assert.ok(form instanceof FormData);
  const file = form.get("file");
  assert.ok(file instanceof Blob);
  assert.equal(file.type, "image/png");
  assert.equal(await file.text(), "a");
});
test("errors are actionable and never repeat an uncertain write", async (t) => {
  const { call, requests } = await fixture(t, (url) =>
    url.pathname.endsWith("/bots")
      ? new Response(null, { status: 403 })
      : Response.json({
          status: "error",
          message: "failure " + env.AUTH_TOKEN,
        }),
  );
  const denied = await call("list_bots");
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied), /403.*bot/);
  const failed = await call("send_message", {
    umo: "bot:GroupMessage:123",
    message: "hi",
    confirmed: true,
  });
  assert.equal(failed.isError, true);
  assert.doesNotMatch(JSON.stringify(failed), /private-mcp-key/);
  assert.equal(requests.length, 2);
});
const schema = {
  components: {
    parameters: {
      BotId: {
        in: "path",
        name: "bot_id",
        required: true,
        schema: { type: "string" },
      },
    },
  },
  paths: {
    "/api/v1/bots/{bot_id}": {
      get: {
        operationId: "getBot",
        summary: "Inspect bot",
        "x-astrbot-scope": "bot",
        parameters: [{ $ref: "#/components/parameters/BotId" }],
      },
    },
    "/api/v1/chat/sessions/new": { get: { operationId: "createChatSession" } },
    "/api/v1/plugins/enabled": {
      patch: {
        operationId: "setPluginEnabled",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["enabled"],
                properties: { enabled: { type: "boolean" } },
                additionalProperties: false,
              },
            },
          },
        },
      },
    },
  },
};
test("advanced discovery resolves refs, checks paths, validates writes and treats mutating GET as a write", async (t) => {
  const { call, requests } = await fixture(t, (url) =>
    url.pathname.endsWith("/openapi.json")
      ? Response.json(schema)
      : ok({ name: "demo", password: "hide", token: env.AUTH_TOKEN }),
  );
  const search = await call("search_operations", { scope: "bot" });
  assert.equal(search.structuredContent?.total, 1);
  const details = await call("describe_operation", { id: "getBot" });
  assert.match(JSON.stringify(details.structuredContent), /bot_id/);
  for (const input of [
    { id: "getBot" },
    { id: "getBot", path: { bot_id: ".." } },
    { id: "createChatSession" },
    { id: "unknown" },
  ])
    assert.equal((await call("read_operation", input)).isError, true);
  for (const body of [
    { enabled: "true" },
    {},
    { enabled: false, extra: "oops" },
  ])
    assert.equal(
      (
        await call("write_operation", {
          id: "setPluginEnabled",
          confirmed: true,
          body,
        })
      ).isError,
      true,
    );
  assert.ok(requests.every((r) => r.url.pathname.endsWith("/openapi.json")));
  const result = await call("read_operation", {
    id: "getBot",
    path: { bot_id: "a?b" },
  });
  assert.equal(requests.at(-1)?.url.pathname, "/prefix/api/v1/bots/a%3Fb");
  assert.doesNotMatch(JSON.stringify(result), /hide|private-mcp-key/);
  assert.equal(result.structuredContent?.id, "getBot");
  assert.equal(
    (
      await call("write_operation", {
        id: "setPluginEnabled",
        confirmed: true,
        body: { enabled: false },
      })
    ).structuredContent?.id,
    "setPluginEnabled",
  );
  assert.equal(requests.at(-1)?.options.method, "PATCH");
});
test("rejects unsafe endpoints and oversized responses", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("x".repeat(2 * 1024 * 1024 + 1)),
  );
  await assert.rejects(
    new AstrBot(env).request("GET", "/../../outside"),
    ApiError,
  );
  await assert.rejects(
    new AstrBot({ ...env, ASTRBOT_API_URL: "http://example.org" }).request(
      "GET",
      "/bots",
    ),
    ApiError,
  );
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(new AstrBot(env).request("GET", "/bots"), /2 MiB/);
});

test("inventory and history outputs preserve useful fields and exclude private configuration", async (t) => {
  const responses: Record<string, unknown> = {
    "/plugins": [
      {
        name: "demo",
        failed: true,
        version: "1",
        config: { secret: "hidden" },
      },
      { name: "working", failed: false },
    ],
    "/mcp/servers": [
      {
        name: "docs",
        connected: true,
        tools: ["search"],
        env: { API_KEY: "hidden" },
      },
    ],
    "/skills": { skills: [{ name: "draw", active: true, path: "hidden" }] },
    "/personas": [{ persona_id: "helper", system_prompt: "hidden" }],
    "/config-profiles": {
      info_list: [{ id: "default", name: "Default", path: "hidden" }],
    },
    "/bots": { bots: [{ id: "a", type: "qq", enable: true, token: "hidden" }] },
    "/im/bots": { bot_ids: ["a"] },
    "/chat/sessions/s1": {
      session: { session_id: "s1" },
      page: 1,
      page_size: 20,
      total: 1,
      history: [
        { content: { message: "hello" }, headers: { Authorization: "hidden" } },
      ],
    },
    "/plugins/reload": {},
  };
  const { call } = await fixture(t, (url) =>
    ok(responses[url.pathname.slice("/prefix/api/v1".length)]),
  );
  for (const name of [
    "list_bots",
    "list_skills",
    "list_personas",
    "list_config_profiles",
    "list_mcp_servers",
    "list_im_bots",
    "list_plugins",
    "get_session_history",
    "reload_plugin",
  ]) {
    const result = await call(
      name,
      name === "get_session_history"
        ? { session_id: "s1" }
        : name === "reload_plugin"
          ? { plugin_id: "demo", confirmed: true }
          : name === "list_plugins"
            ? { failed_only: true }
            : {},
    );
    assert.ok(result.structuredContent, name);
    assert.doesNotMatch(JSON.stringify(result), /hidden|working/);
  }
});
test("an ambiguous 200 response never counts as successful IM delivery", async (t) => {
  const { call, requests } = await fixture(
    t,
    () => new Response("unexpected proxy page"),
  );
  assert.equal(
    (
      await call("send_message", {
        umo: "bot:FriendMessage:1",
        message: "hello",
        confirmed: true,
      })
    ).isError,
    true,
  );
  assert.equal(requests.length, 1);
});

test("invalid URL identifies the binding without echoing its value", async () => {
  await assert.rejects(
    new AstrBot({ ...env, ASTRBOT_API_URL: "missing-scheme.invalid" }).request(
      "GET",
      "/bots",
    ),
    /Invalid URL in ASTRBOT_API_URL/,
  );
});

test("network failures retain cause and scrub credentials", async (t) => {
  const { call } = await fixture(t, () => {
    throw new TypeError(
      "DNS failure " +
        env.ASTRBOT_API_KEY +
        " Bearer secret-value https://example.org/?token=private",
    );
  });
  const result = await call("list_bots");
  assert.equal(result.isError, true);
  const text = JSON.stringify(result.content);
  assert.match(text, /list_bots\/execution.*TypeError: DNS failure/);
  assert.doesNotMatch(text, /secret-value|private|example\.org/);
});

test("native runtime errors include the tool and failure phase", async (t) => {
  const { call } = await fixture(t, () => {
    const response = ok({});
    response.body!.getReader();
    return response;
  });
  const result = await call("list_bots");
  assert.equal(result.isError, true);
  assert.match(
    JSON.stringify(result.content),
    /list_bots\/execution.*TypeError: .*locked/i,
  );
});
