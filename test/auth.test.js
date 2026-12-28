import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { unstable_dev } from "wrangler";
test("Bearer and OAuth with PKCE, discovery, key checks and code replay", async (t) => {
  const worker = await unstable_dev("worker.js", {
    port: 0,
    ip: "127.0.0.1",
    persist: false,
    logLevel: "error",
    vars: {
      ASTRBOT_API_URL: "https://example.invalid",
      ASTRBOT_API_KEY: "mock",
      AUTH_TOKEN: "test-only-123",
    },
    experimental: { disableExperimentalWarning: true },
  });
  t.after(() => worker.stop());
  const base = "http://127.0.0.1:" + worker.port,
    resource = base + "/mcp",
    redirect_uri = "https://example.com/return";
  async function check(path, status, opts = {}) {
    const r = await fetch(base + path, { redirect: "manual", ...opts });

    if (r.status !== status) throw Error((await r.text()).slice(0, 400));
    return r;
  }
  await check("/mcp", 401);
  await check("/.well-known/oauth-protected-resource/mcp", 200);
  await check("/.well-known/oauth-authorization-server", 200);
  const { client_id } = await (
    await check("/register", 201, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
        client_name: "Example",
      }),
    })
  ).json();
  const code_verifier = "a".repeat(60);
  const path =
    "/authorize?" +
    new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri,
      resource,
      state: "test",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256")
        .update(code_verifier)
        .digest("base64url"),
    });
  await check(path, 200);
  const post = (body) => ({
    method: "POST",
    body: new URLSearchParams(body),
    headers: { Origin: base },
  });
  await check(path, 403, post({ key: "wrong" }));
  const url = new URL(
    (await check(path, 303, post({ key: "test-only-123" }))).headers.get(
      "Location",
    ),
  );
  assert.equal(url.searchParams.get("state"), "test");
  const data = post({
    grant_type: "authorization_code",
    code: url.searchParams.get("code"),
    code_verifier,
    redirect_uri,
    client_id,
    resource,
  });
  const { access_token } = await (await check("/token", 200, data)).json();
  for (const key of [access_token, "test-only-123", "wrong"]) {
    const r = await check("/mcp", key === "wrong" ? 401 : 200, {
      method: "POST",
      headers: {
        authorization: "Bearer " + key,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    if (r.ok) assert.match(await r.text(), /search_operations/);
  }
  await check("/token", 400, data);
});
