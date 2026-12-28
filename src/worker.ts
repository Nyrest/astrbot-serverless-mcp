import OAuthProvider, {
  type OAuthHelpers,
  authorizationErrorRedirect,
} from "@cloudflare/workers-oauth-provider";
import { consent } from "./consent.ts";
import { handleMcp } from "./mcp.ts";

import { z } from "zod";
import type { Secrets } from "./client.ts";
import { oauthStore, type OAuthState } from "./oauth-store.ts";
export { OAuthState } from "./oauth-store.ts";

interface Env extends Secrets {
  OAUTH_STATE: DurableObjectNamespace<OAuthState>;
}
interface OAuthEnv extends Secrets {
  OAUTH_KV: ReturnType<typeof oauthStore>;
  OAUTH_PROVIDER?: OAuthHelpers;
}

// Bind grants to the current secret so rotation disconnects existing clients.
async function grantVersion(env: Secrets) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(env.AUTH_TOKEN),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function matches(value: unknown, key: string) {
  if (typeof value !== "string") return false;
  const hash = (s: string) =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await hash(value), await hash(key));
}

async function authorize(request: Request, env: OAuthEnv) {
  const url = new URL(request.url);
  if (url.pathname !== "/authorize") return new Response(null, { status: 404 });
  const provider = env.OAUTH_PROVIDER;
  if (!provider) return new Response(null, { status: 503 });
  let auth;
  try {
    auth = await provider.parseAuthRequest(request);
  } catch {
    return consent(request, { error: "invalid" });
  }
  if (!auth.codeChallenge || auth.codeChallengeMethod !== "S256")
    return consent(request, { error: "pkce" });

  const origin = new URL(auth.redirectUri).origin;
  if (origin === "null") return consent(request, { error: "invalid" });
  if (request.method === "GET") return consent(request, { origin });
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin)
    return new Response(null, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (form?.get("action") === "deny")
    return Response.redirect(
      authorizationErrorRedirect(auth, "access_denied"),
      303,
    );
  if (!(await matches(form?.get("key"), env.AUTH_TOKEN)))
    return consent(request, { origin, incorrect: true });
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
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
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
    // The static credential never needs an OAuth lookup, even if it contains colons.
    if (pathname === "/mcp" && request.method !== "OPTIONS") {
      const token = /^Bearer[ \t]+([^\s,]+)$/i.exec(
        request.headers.get("Authorization") ?? "",
      )?.[1];
      if (token && (await matches(token, env.AUTH_TOKEN)))
        return handleMcp(request, env);
    }
    const resource = origin + "/mcp";
    const provider = new OAuthProvider<OAuthEnv>({
      apiRoute: "/mcp",
      apiHandler: {
        async fetch(req, bindings, context) {
          if (
            z.object({ version: z.string() }).safeParse(context.props).data
              ?.version !== (await grantVersion(bindings))
          )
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
    });
    return provider.fetch(
      request,
      { ...env, OAUTH_KV: oauthStore(env.OAUTH_STATE) },
      ctx,
    );
  },
};
