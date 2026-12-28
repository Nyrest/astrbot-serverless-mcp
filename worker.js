import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { handleMcp } from "./mcp.js";

// Bind grants to the current secret so rotation disconnects existing clients.
async function grantVersion(env) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(env.AUTH_TOKEN),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function matches(value, key) {
  if (typeof value !== "string") return false;
  const hash = (s) =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await hash(value), await hash(key));
}

async function authorize(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/authorize") return new Response(null, { status: 404 });
  const provider = env.OAUTH_PROVIDER;
  let auth;
  try {
    auth = await provider.parseAuthRequest(request);
  } catch {
    return new Response("Invalid authorization request", { status: 400 });
  }
  if (!auth.codeChallenge || auth.codeChallengeMethod !== "S256")
    return new Response("Use PKCE with S256", { status: 400 });

  if (request.method === "GET") {
    const destination = new URL(auth.redirectUri).origin;
    if (destination === "null") return new Response(null, { status: 400 });
    const safe = destination.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    return new Response(
      `<!doctype html><meta name="viewport" content="width=device-width">
<title>Connect to AstrBot</title><h1>Connect to AstrBot</h1>
<p>Allow <strong>${safe}</strong> to use all permissions of your AstrBot key?
Only continue if you trust this destination.</p>
<form method="post"><label>AUTH_TOKEN <input name="key" type="password" required autocomplete="off"></label>
<button>Allow access</button></form>`,
      {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
          "Referrer-Policy": "strict-origin",
          "Cache-Control": "no-store",
        },
      },
    );
  }
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin)
    return new Response(null, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (!(await matches(form?.get("key"), env.AUTH_TOKEN)))
    return new Response("Incorrect AUTH_TOKEN. Go back and try again.", {
      status: 403,
    });
  const { redirectTo } = await provider.completeAuthorization({
    request: auth,
    userId: "owner",
    scope: auth.scope,
    metadata: {},
    props: { version: await grantVersion(env) },
    revokeExistingGrants: false,
  });
  return Response.redirect(redirectTo, 303);
}

export default {
  async fetch(request, env, ctx) {
    if (
      ![env.ASTRBOT_API_URL, env.ASTRBOT_API_KEY, env.AUTH_TOKEN].every((s) =>
        s?.trim(),
      )
    )
      return new Response("Missing required secrets", { status: 503 });
    const { origin, pathname } = new URL(request.url);
    if (
      pathname === "/mcp" &&
      request.headers.has("Origin") &&
      request.headers.get("Origin") !== origin
    )
      return new Response(null, { status: 403 });
    const resource = origin + "/mcp";
    const provider = new OAuthProvider({
      apiRoute: "/mcp",
      apiHandler: {
        async fetch(req, bindings, context) {
          if (context.props?.version !== (await grantVersion(bindings)))
            return new Response(null, {
              status: 401,
              headers: { "WWW-Authenticate": 'Bearer error="invalid_token"' },
            });
          return handleMcp(req, bindings);
        },
      },
      defaultHandler: { fetch: authorize },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      resourceMetadata: { resource },
      resolveExternalToken: async ({ token }) =>
        (await matches(token, env.AUTH_TOKEN))
          ? { props: { version: await grantVersion(env) }, audience: resource }
          : null,
    });
    return provider.fetch(request, { ...env }, ctx);
  },
};
