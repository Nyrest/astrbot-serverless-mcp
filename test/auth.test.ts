import { z } from "zod";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { unstable_dev } from "wrangler";
test("Bearer and OAuth with PKCE, discovery, key checks and code replay", async (t) => {
  const worker = await unstable_dev("src/worker.ts", {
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
  async function check(path: string, status: number, opts: RequestInit = {}) {
    const r = await fetch(base + path, { redirect: "manual", ...opts });

    if (r.status !== status) throw Error((await r.text()).slice(0, 400));
    return r;
  }
  await check("/mcp", 401);
  await check("/.well-known/oauth-protected-resource/mcp", 200);
  await check("/.well-known/oauth-authorization-server", 200);
  const { client_id } = z.object({ client_id: z.string() }).parse(
    await (
      await check("/register", 201, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          redirect_uris: [redirect_uri],
          token_endpoint_auth_method: "none",
          client_name: "Example",
        }),
      })
    ).json(),
  );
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
  const page = await check(path, 200, {
    headers: { "Accept-Language": "zh-CN,zh;q=0.9" },
  });
  assert.equal(page.headers.get("Cache-Control"), "no-store");
  assert.match(
    page.headers.get("Content-Security-Policy") ?? "",
    /frame-ancestors 'none'/,
  );
  const html = await page.text();
  assert.match(html, /连接到 AstrBot/);
  assert.match(html, /https:\/\/example.com/);
  assert.doesNotMatch(html, /test-only-123|<script src=/);
  await check(path, 403, {
    method: "POST",
    headers: { Origin: "https://untrusted.example" },
    body: new URLSearchParams({ key: "test-only-123" }),
  });
  const post = (body: Record<string, string>) => ({
    method: "POST",
    body: new URLSearchParams(body),
    headers: { Origin: base },
  });
  const cancel = new URL(
    (await check(path, 303, post({ action: "deny" }))).headers.get("Location")!,
  );
  assert.equal(cancel.searchParams.get("error"), "access_denied");
  assert.equal(cancel.searchParams.get("state"), "test");
  assert.ok(!cancel.searchParams.has("code"));
  const failed = await (
    await check(path, 403, post({ key: "wrong-value" }))
  ).text();
  assert.match(failed, /Incorrect token/);
  assert.doesNotMatch(failed, /wrong-value|test-only-123/);
  const url = new URL(
    (await check(path, 303, post({ key: "test-only-123" }))).headers.get(
      "Location",
    )!,
  );
  assert.equal(url.searchParams.get("state"), "test");
  const data = post({
    grant_type: "authorization_code",
    code: url.searchParams.get("code")!,
    code_verifier,
    redirect_uri,
    client_id,
    resource,
  });
  const { access_token, refresh_token } = z
    .object({ access_token: z.string(), refresh_token: z.string() })
    .parse(await (await check("/token", 200, data)).json());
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
  const refreshed = z
    .object({ access_token: z.string(), refresh_token: z.string() })
    .parse(
      await (
        await check(
          "/token",
          200,
          post({
            grant_type: "refresh_token",
            refresh_token,
            client_id,
            resource,
          }),
        )
      ).json(),
    );
  assert.notEqual(refreshed.access_token, access_token);
  const authenticated = (token: string) => ({
    headers: { Authorization: "Bearer " + token },
  });
  await check("/mcp", 405, authenticated(refreshed.access_token));
  await check(
    "/token",
    200,
    post({
      token: refreshed.refresh_token,
      token_type_hint: "refresh_token",
      client_id,
    }),
  );
  await check("/mcp", 401, authenticated(access_token));
  await check("/mcp", 401, authenticated(refreshed.access_token));
  await check("/token", 400, data);
  // A simultaneous code exchange must not create two successful grants.
  const next = new URL(
    (await check(path, 303, post({ key: "test-only-123" }))).headers.get(
      "Location",
    )!,
  );
  const exchange = () =>
    fetch(
      base + "/token",
      post({
        grant_type: "authorization_code",
        code: next.searchParams.get("code")!,
        code_verifier,
        redirect_uri,
        client_id,
        resource,
      }),
    );
  const responses = await Promise.all([exchange(), exchange()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
  for (const response of responses) await response.body?.cancel();
});
