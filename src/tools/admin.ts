import { z } from "zod";
import { type AstrBot, upload } from "../client.ts";
import { id, confirmed, type Register } from "./register.ts";

// Allow-list fields in every inventory. Raw configuration objects can contain credentials.
const label = z.string().nullish();
const state = z.boolean().optional();
const bot = z.object({ id, type: label, enable: state, display_name: label });
const provider = z.object({
  id,
  model: label,
  provider_type: label,
  provider_source_id: label,
  enable: state,
});
const plugin = z.object({
  name: id,
  display_name: label,
  version: label,
  activated: state,
  failed: state,
  reserved: state,
});
const skill = z.object({
  name: id,
  active: state,
  plugin_name: label,
  source: label,
});
const persona = z.object({ persona_id: id, folder_id: label });
const mcp = z.object({
  name: id,
  active: state,
  connected: state,
  tools: z.array(z.string()).optional(),
});
const bots = z.object({ bots: z.array(bot) });
const providers = z.object({ providers: z.array(provider) });
const skills = z.object({ skills: z.array(skill) });
const profiles = z.object({
  info_list: z.array(
    z.object({
      id: z.union([id, z.number()]).optional(),
      config_id: id.optional(),
      name: label,
    }),
  ),
});

const switches = {
  bot: { path: "/bots/enabled", field: "bot_id", list: "list_bots" },
  provider: {
    path: "/providers/enabled",
    field: "provider_id",
    list: "list_providers",
  },
  plugin: {
    path: "/plugins/enabled",
    field: "plugin_id",
    list: "list_plugins",
  },
  skill: { path: "/skills/by-name", field: "skill_name", list: "list_skills" },
  mcp: {
    path: "/mcp/servers/enabled",
    field: "server_name",
    list: "list_mcp_servers",
  },
} as const;
const target = z.enum(["bot", "provider", "plugin", "skill", "mcp"]);
export function adminTools(add: Register, api: AstrBot) {
  const empty = z.strictObject({});
  add({
    name: "list_bots",
    title: "List configured bots",
    effect: "read",
    scope: "bot",
    description:
      "Find bot IDs, platform types and enable flags. For IM-only access use list_im_bots.",
    input: z.strictObject({ enabled: state, type: id.optional() }),
    output: bots,
    run: async (query) =>
      bots.parse(await api.request("GET", "/bots", { query, scope: "bot" })),
  });
  add({
    name: "list_providers",
    title: "List model providers",
    effect: "read",
    scope: "provider",
    description:
      "Find provider IDs and models before choosing selected_provider in chat. Credentials are omitted.",
    input: z.strictObject({
      enabled: state,
      source_id: id.optional(),
      capability: id.optional(),
    }),
    output: providers,
    run: async (query) =>
      providers.parse(
        await api.request("GET", "/providers", { query, scope: "provider" }),
      ),
  });
  add({
    name: "list_plugins",
    title: "List installed plugins",
    effect: "read",
    scope: "plugin",
    description:
      "Check versions, activation and failures. Copy name, not display_name, for reload_plugin or set_enabled.",
    input: z.strictObject({ failed_only: z.boolean().default(false) }),
    output: z.object({ plugins: z.array(plugin) }),
    run: async ({ failed_only }) => ({
      plugins: z
        .array(plugin)
        .parse(await api.request("GET", "/plugins", { scope: "plugin" }))
        .filter((p) => !failed_only || p.failed),
    }),
  });
  add({
    name: "list_skills",
    title: "List skills",
    effect: "read",
    scope: "skill",
    description:
      "Check skill names and activity. If names collide, resolve the source before changing a skill.",
    input: empty,
    output: skills,
    run: async () =>
      skills.parse(await api.request("GET", "/skills", { scope: "skill" })),
  });
  add({
    name: "list_mcp_servers",
    title: "Check AstrBot MCP connections",
    effect: "read",
    scope: "mcp",
    description:
      "Check servers connected to AstrBot, their connection state and advertised tool names.",
    input: empty,
    output: z.object({ servers: z.array(mcp) }),
    run: async () => ({
      servers: z
        .array(mcp)
        .parse(await api.request("GET", "/mcp/servers", { scope: "mcp" })),
    }),
  });
  add({
    name: "list_personas",
    title: "List personas",
    effect: "read",
    scope: "persona",
    description:
      "Find persona IDs without exposing their system prompts. Use search_operations for persona details.",
    input: z.strictObject({ folder_id: id.optional() }),
    output: z.object({ personas: z.array(persona) }),
    run: async (query) => ({
      personas: z
        .array(persona)
        .parse(
          await api.request("GET", "/personas", { scope: "persona", query }),
        ),
    }),
  });
  add({
    name: "list_config_profiles",
    title: "List configuration profiles",
    effect: "read",
    scope: "config",
    description: "Find a configuration ID for chat. Excludes profile contents.",
    input: empty,
    output: profiles,
    run: async () =>
      profiles.parse(
        await api.request("GET", "/config-profiles", { scope: "config" }),
      ),
  });
  add({
    name: "set_enabled",
    title: "Enable or disable one component",
    effect: "change",
    description:
      "Use the matching list tool first. Confirm the exact component and requested state. This may interrupt service. Requires the scope named by target.",
    input: z.strictObject({
      target,
      id: id.describe(
        "Bot or provider ID, plugin or skill name, or MCP server name.",
      ),
      enabled: z.boolean().describe("true enables, false disables."),
      confirmed,
    }),
    output: z.object({
      target,
      id,
      requested_enabled: z.boolean(),
      verify_with: id,
    }),
    run: async ({ target, id, enabled }) => {
      const spec = switches[target];
      await api.acknowledge("PATCH", spec.path, {
        scope: target,
        body: { [spec.field]: id, enabled },
      });
      return { target, id, requested_enabled: enabled, verify_with: spec.list };
    },
  });
  add({
    name: "reload_plugin",
    title: "Reload a plugin",
    scope: "plugin",
    effect: "change",
    description:
      "Reload one installed plugin after approval. This can interrupt running work. Verify with list_plugins.",
    input: z.strictObject({
      plugin_id: id.describe("Exact name from list_plugins."),
      confirmed,
    }),
    output: z.object({ plugin_id: id, accepted: z.literal(true) }),
    run: async ({ plugin_id }) => {
      await api.acknowledge("POST", "/plugins/reload", {
        scope: "plugin",
        body: { plugin_id },
      });
      return { plugin_id, accepted: true as const };
    },
  });
  const attachment = z.object({
    attachment_id: id,
    filename: id,
    type: z.enum(["image", "file", "video", "record"]),
  });
  add({
    name: "upload_attachment",
    title: "Upload an attachment",
    scope: "file",
    effect: "send",
    description:
      "Upload user-provided file bytes as base64. Set mime_type for media. Use the resulting type and attachment_id in chat or send_message.",
    input: upload,
    output: attachment,
    run: async (file) =>
      attachment.parse(
        await api.request("POST", "/file", {
          media: "multipart/form-data",
          scope: "file",
          body: { file },
        }),
      ),
  });
}
