# AstrBot Serverless MCP

Chat with AstrBot, send messages, and manage your bots from your AI assistant.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Nyrest/astrbot-serverless-mcp)

1. In AstrBot 4.18 or newer, open **Settings → OpenAPI** and create a key. Give it only the permissions you need.
2. Click **Deploy to Cloudflare** and enter all three secrets.

   | Secret            | What to enter                                                                  |
   | ----------------- | ------------------------------------------------------------------------------ |
   | `ASTRBOT_API_URL` | Your AstrBot address reachable from Cloudflare, e.g. `https://bot.example.com` |
   | `ASTRBOT_API_KEY` | The key you created in AstrBot                                                 |
   | `AUTH_TOKEN`      | A separate long, random password for your assistant                            |

3. Add a **Streamable HTTP** connection in your assistant. Copy the deployed address and add `/mcp` at the end.

Choose **Bearer** and paste your `AUTH_TOKEN`, or choose **OAuth** and enter it when prompted. Only connect assistants you trust.

Upgrading from the KV version? Reconnect OAuth clients once. Your Bearer token stays the same.

## Try asking

- “Which bots are enabled? Are any plugins failing?”
- “Show my recent chats as Alice and continue the one about travel.”
- “Find the project group and draft a reminder. Show me before sending.”

If you see a permission error, check the [permissions for your AstrBot key](https://docs.astrbot.app/en/dev/openapi-scopes.html).
