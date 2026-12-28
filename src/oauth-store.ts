import { DurableObject } from "cloudflare:workers";
import { OAuthError } from "@cloudflare/workers-oauth-provider";

type WriteOptions = {
  expiration?: number;
  expirationTtl?: number;
  metadata?: unknown;
};
type ListOptions = { prefix?: string; limit?: number; cursor?: string };
type Entry = { value: string; revision: string };
const now = () => Math.floor(Date.now() / 1000);

// One SQLite-backed object per deployment. Only OAuth records enter it, never MCP payloads.
export class OAuthState extends DurableObject<unknown> {
  private readonly sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS records (
      name TEXT PRIMARY KEY, value TEXT NOT NULL, metadata TEXT,
      expires INTEGER, revision TEXT NOT NULL
    )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS by_expiry ON records(expires) WHERE expires IS NOT NULL",
    );
  }

  read(key: string) {
    return (
      this.sql
        .exec<Entry>(
          "SELECT value, revision FROM records WHERE name=? AND (expires IS NULL OR expires>?)",
          key,
          now(),
        )
        .toArray()[0] ?? null
    );
  }

  async write(
    key: string,
    value: string,
    options: WriteOptions,
    expected?: string,
  ) {
    const current = now();
    const expiry =
      options.expiration ??
      (options.expirationTtl === undefined
        ? null
        : current + options.expirationTtl);
    // No await between version check and write. Two simultaneous exchanges cannot both consume a code.
    if (expected !== undefined && this.read(key)?.revision !== expected)
      return null;
    if (key.startsWith("token:")) {
      const [, user, grant] = key.split(":");
      if (!this.read(`grant:${user}:${grant}`)) return null;
    }
    const revision = crypto.randomUUID();
    this.sql.exec(
      "INSERT OR REPLACE INTO records(name,value,metadata,expires,revision) VALUES(?,?,?,?,?)",
      key,
      value,
      JSON.stringify(options.metadata ?? null),
      expiry,
      revision,
    );
    // Enforce expiry on every read. Batch physical cleanup and stop waking up when empty.
    if (expiry !== null && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 86400000);
    return revision;
  }

  remove(key: string) {
    this.sql.exec("DELETE FROM records WHERE name=?", key);
    if (key.startsWith("grant:")) {
      const prefix = "token:" + key.slice("grant:".length);
      this.sql.exec(
        "DELETE FROM records WHERE name>=? AND name<?",
        prefix + ":",
        prefix + ";",
      );
    }
  }

  scan({ prefix = "", cursor = "", limit = 1000 }: ListOptions) {
    const size = Math.min(Math.max(limit, 1), 1000);
    const rows = this.sql
      .exec<{ name: string; metadata: string; expires: number | null }>(
        `SELECT name,metadata,expires FROM records WHERE name>=? AND name<? AND name>?
        AND (expires IS NULL OR expires>?) ORDER BY name LIMIT ?`,
        prefix,
        prefix + "\u{10ffff}",
        cursor,
        now(),
        size + 1,
      )
      .toArray();
    const keys = rows.slice(0, size).map((row) => ({
      name: row.name,
      expiration: row.expires ?? undefined,
      metadata: JSON.parse(row.metadata) ?? undefined,
    }));
    return rows.length > size
      ? { keys, list_complete: false, cursor: keys.at(-1)?.name }
      : { keys, list_complete: true };
  }

  override async alarm() {
    this.sql.exec("DELETE FROM records WHERE expires<=?", now());
    if (
      this.sql
        .exec("SELECT 1 FROM records WHERE expires IS NOT NULL LIMIT 1")
        .toArray().length
    )
      await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
}

// Request-local adapter for the storage methods used by workers-oauth-provider 1.5.
// The provider still owns PKCE, token encryption, refresh and revocation.
export function oauthStore(namespace: DurableObjectNamespace<OAuthState>) {
  const versions = new Map<string, string>();
  const storage = () => namespace.getByName("oauth-v1");
  return {
    async get(key: string, options?: { type?: string }): Promise<unknown> {
      const record = await storage().read(key);
      if (!record) return null;
      if (key.startsWith("grant:")) versions.set(key, record.revision);
      return options?.type === "json" ? JSON.parse(record.value) : record.value;
    },
    async put(key: string, value: string, options: WriteOptions = {}) {
      const revision = await storage().write(
        key,
        value,
        options,
        versions.get(key),
      );
      if (!revision)
        throw new OAuthError("invalid_grant", {
          description: "The grant changed or expired. Reconnect the client.",
          statusCode: 400,
        });
      if (key.startsWith("grant:")) versions.set(key, revision);
    },
    delete: (key: string) => storage().remove(key),
    list: (options: ListOptions = {}) => storage().scan(options),
  };
}
