const limit = 2 * 1024 * 1024;

async function read(response) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  let size = 0;
  const chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error("Response exceeds 2 MiB. Request fewer items.");
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

function multipart(fields) {
  const form = new FormData();
  for (const [name, data] of Object.entries(fields)) {
    for (const item of [].concat(data)) {
      if (item?.base64 !== undefined)
        form.append(
          name,
          new Blob([
            Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0)),
          ]),
          item.filename,
        );
      else form.append(name, String(item));
    }
  }
  return form;
}

export async function request(
  env,
  method,
  path,
  { query, body, media = "application/json" } = {},
) {
  const base = new URL(env.ASTRBOT_API_URL);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw Error("Set a valid HTTPS AstrBot API URL.");
  base.pathname = base.pathname.replace(/(?:\/api\/v1)?\/*$/, "") + "/api/v1";
  const url = new URL(base.href + path);
  if (
    url.origin !== base.origin ||
    !url.pathname.startsWith(base.pathname + "/")
  )
    throw Error("Invalid API path.");
  for (const [name, value] of Object.entries(query ?? {}))
    url.searchParams.set(name, String(value));
  const headers = { Authorization: "Bearer " + env.ASTRBOT_API_KEY };
  const options = {
    method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  };
  if (body !== undefined) {
    if (media === "multipart/form-data") options.body = multipart(body);
    else {
      headers["Content-Type"] = media;
      options.body =
        media === "text/plain" ? String(body) : JSON.stringify(body);
    }
  }
  const response = await fetch(url, options).catch(() => {
    throw Error("Could not reach AstrBot. Check the API URL and connection.");
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 403)
      throw Error("AstrBot denied access. Check API key permissions.");
    throw Error("AstrBot HTTP " + response.status);
  }
  const bytes = await read(response);
  const type = response.headers.get("content-type") || "text/plain";
  if (!/json|^text\//i.test(type)) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { mediaType: type, base64: btoa(binary) };
  }
  const text = new TextDecoder().decode(bytes);
  if (type.includes("event-stream")) {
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
      .map(parse);
  }
  return parse(text);
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Use the installed version's schema so tools follow AstrBot upgrades and scopes.
export async function catalog(env) {
  const doc = await request(env, "GET", "/openapi.json");
  if (!doc.paths) throw Error("AstrBot did not return an OpenAPI schema.");
  const entries = [];
  for (const [path, methods] of Object.entries(doc.paths)) {
    if (!path.startsWith("/api/v1/") || path.endsWith("/ws")) continue;
    for (const [verb, op] of Object.entries(methods)) {
      if (
        !op.operationId ||
        !["get", "post", "put", "patch", "delete"].includes(verb)
      )
        continue;
      entries.push({
        id: op.operationId,
        method: verb.toUpperCase(),
        path: path.slice(7),
        summary: op.summary,
        scope: op["x-astrbot-scope"],
        sensitive: op["x-astrbot-sensitive-scopes"],
        parameters: [...(methods.parameters || []), ...(op.parameters || [])],
        body: op.requestBody,
      });
    }
  }
  function describe(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 12) return obj;
    if (obj.$ref?.startsWith("#/components/"))
      return describe(
        obj.$ref
          .slice(2)
          .split("/")
          .reduce((a, k) => a?.[k], doc),
        depth + 1,
      );
    if (Array.isArray(obj)) return obj.map((v) => describe(v, depth + 1));
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, describe(v, depth + 1)]),
    );
  }
  return { entries, describe };
}

export async function execute(env, { id, path = {}, query, body }, readOnly) {
  const { entries, describe } = await catalog(env);
  const op = entries.find((o) => o.id === id);
  if (!op || (op.method === "GET") !== readOnly)
    throw Error("Check operation ID and read/write tool.");
  const route = op.path.replace(/\{([^}]+)\}/g, (_, name) => {
    const value = path[name];
    if (typeof value !== "string" || !value || [".", ".."].includes(value))
      throw Error("Provide a valid path parameter: " + name);
    return encodeURIComponent(value);
  });
  const media = Object.keys(describe(op.body)?.content ?? {})[0];
  return request(env, op.method, route, { query, body, media });
}
