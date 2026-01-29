# dingtalk-moltbot-connector

[钉钉](https://open.dingtalk.com/) channel plugin for [Moltbot](https://moltbot.com) / [Clawdbot](https://clawdbot.com) Gateway with AI Card streaming and session management.

## Features

- **Stream Mode** - No public IP required, uses DingTalk Stream WebSocket
- **AI Card Streaming** - Real-time streaming responses with DingTalk AI Cards
- **Session Management** - Full conversation history support via Moltbot runtime API
- **Media Upload** - Automatic local image upload to DingTalk
- **Markdown Support** - Rich text formatting with @mention support

## Architecture

```mermaid
graph LR
    subgraph "钉钉"
        A["用户发消息"] --> B["Stream WebSocket"]
        E["AI 流式卡片"] --> F["用户看到回复"]
    end

    subgraph "plugin.ts (TypeScript)"
        B --> C["消息处理器"]
        C --> D["Moltbot Runtime API"]
        D -->|"流式响应"| C
        C -->|"streaming API"| E
    end
```

## Screenshots

<img width="360" height="780" alt="image" src="https://github.com/user-attachments/assets/f2a3db5d-67fa-4078-b19c-a2acdff9f2bf" />
<img width="360" height="780" alt="image" src="https://github.com/user-attachments/assets/c3e51c05-c44c-4bc4-8877-911ec471b645" />

## Installation

### Via CLI

```bash
# Remote installation
clawdbot plugins install https://github.com/DingTalk-Real-AI/dingtalk-moltbot-connector.git

# Upgrade plugin
clawdbot plugins update dingtalk-connector

# Or local development mode
git clone https://github.com/DingTalk-Real-AI/dingtalk-moltbot-connector.git
clawdbot plugins install -l ./dingtalk-moltbot-connector
```

### Configuration

Add to `~/.moltbot/moltbot.json` (or `~/.clawdbot/clawdbot.json`):

```json5
{
  "channels": {
    "dingtalk": {
      "enabled": true,
      "clientId": "dingxxxxxxxxx",       // DingTalk AppKey
      "clientSecret": "your_secret_here", // DingTalk AppSecret
      "enableMediaUpload": true,          // Auto-upload local images
      "systemPrompt": "You are a helpful assistant." // Optional
    }
  }
}
```

Or configure via Moltbot Dashboard.

### Restart Gateway

```bash
clawdbot gateway restart
```

Verify installation:

```bash
clawdbot plugins list
```

## Create DingTalk Bot

1. Open [DingTalk Open Platform](https://open.dingtalk.com/)
2. Go to **Application Development** → **Internal Development** → Create App
3. Add **Robot** capability, select **Stream Mode** for message receiving
4. Enable permissions:
   - `Card.Streaming.Write`
   - `Card.Instance.Write`
   - `qyapi_robot_sendmsg`
5. **Publish App**, record **AppKey** and **AppSecret**

## Configuration Reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | boolean | `true` | Enable DingTalk channel |
| `clientId` | string | *required* | DingTalk AppKey |
| `clientSecret` | string | *required* | DingTalk AppSecret |
| `enableMediaUpload` | boolean | `true` | Enable automatic image upload |
| `systemPrompt` | string | `""` | Custom system prompt |
| `dmPolicy` | string | `"open"` | DM policy: `open`, `pairing`, `allowlist` |
| `allowFrom` | string[] | `[]` | Allowed sender IDs for `allowlist` policy |
| `groupPolicy` | string | `"open"` | Group policy: `open`, `allowlist` |
| `debug` | boolean | `false` | Enable debug logging |

## Project Structure

```
dingtalk-moltbot-connector/
├── plugin.ts                 # Plugin entry point
├── clawdbot.plugin.json      # Clawdbot plugin manifest
├── moltbot.plugin.json       # Moltbot plugin manifest
├── package.json              # npm dependencies
├── test_dedup.js            # Message deduplication tests
├── test_plugin.test.js      # Comprehensive plugin tests
└── LICENSE
```

## Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `dingtalk-stream` | `^2.1.4` | DingTalk Stream protocol client |
| `axios` | `^1.6.0` | HTTP client for REST API |

## Troubleshooting

### Bot not responding

1. Verify Gateway is running: `curl http://127.0.0.1:18789/health`
2. Confirm bot is configured for **Stream Mode** (not Webhook)
3. Check AppKey/AppSecret are correct

### AI Card not showing, only plain text

Enable permissions `Card.Streaming.Write` and `Card.Instance.Write`, then republish app.

### Images not displaying

1. Confirm `enableMediaUpload: true` (default)
2. Check logs for `[DingTalk][Media]` output
3. Verify DingTalk app has image upload permission

## License

[MIT](LICENSE)
