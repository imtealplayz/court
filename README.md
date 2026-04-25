# ⚖️ Discord Court System Bot

A production-ready Discord bot implementing a full court case management system with AI-powered role evaluation, case filing, trial lifecycle, and formal verdicts.

---

## 🚀 Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Fill in your `.env`:

```env
DISCORD_TOKEN=your_discord_bot_token
CLIENT_ID=your_application_id
GUILD_ID=your_server_id
MONGODB_URI=mongodb://localhost:27017/courtbot
GROK_API_KEY=your_grok_api_key
GROK_API_URL=https://api.x.ai/v1/chat/completions
```

### 3. Deploy Slash Commands

```bash
npm run deploy
```

### 4. Start the Bot

```bash
# Production
npm start

# Development (with auto-restart)
npm run dev
```

---

## 🤖 Discord Bot Setup

In the [Discord Developer Portal](https://discord.com/developers/applications):

1. Create a new application
2. Go to **Bot** → Enable these **Privileged Gateway Intents**:
   - ✅ Server Members Intent
   - ✅ Message Content Intent
3. Go to **OAuth2 → URL Generator**
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions:
     - `Manage Roles`
     - `Manage Channels`
     - `Send Messages`
     - `Read Message History`
     - `Embed Links`
     - `Read Messages/View Channels`
4. Invite the bot to your server with the generated URL

---

## 📖 Feature Reference

### Role System

| Command | Description |
|---------|-------------|
| `/setup roles` | Configure all court roles and channels (Admin) |
| `/roles panel` | Post the role selection panel (Admin) |

**Role options in the panel:**
- 👥 **Audience** — instant role assignment
- ⚖️ **Apply: Judge** — DM interview → AI evaluation
- 🧑‍💼 **Apply: Lawyer** — DM interview → AI evaluation
- 🧑‍⚖️ **Apply: Jury** — DM interview → AI evaluation

**AI decision logic:**
- APPROVED + confidence > 70% → Role assigned automatically
- Confidence < 50% → Automatically rejected
- Otherwise → Sent to admin review channel

---

### Case System

| Command | Description |
|---------|-------------|
| `/case panel` | Post the case filing panel (Admin) |
| `/case schedule <id> <datetime>` | Schedule trial time (Admin) |
| `/trial end <id>` or `.trial end <id>` | End an active trial (Admin) |

**Case lifecycle:**
```
Filed → pending_review
Admin approves → approved (channel created, join panel posted)
Trial scheduled → notifications sent at 24h, 2h, 10m
Trial starts → channel locked to participants only
.trial end → completed (verdict panel posted)
Final Verdict → verdict posted to #court-results
OR
Retrial → new case created (CASE-001-R1)
```

---

### Trial Scheduling

Schedule format: ISO 8601 UTC datetime
```
/case schedule CASE-001 2025-06-15T14:00
```

Automatic notifications are sent to the case channel pinging all participants:
- 24 hours before
- 2 hours before
- 10 minutes before

**Join deadline:** Automatically set to 1 hour before the trial.

---

## 📁 Project Structure

```
court-bot/
├── src/
│   ├── commands/
│   │   ├── rolesPanel.js      # /roles panel
│   │   ├── casePanel.js       # /case panel
│   │   ├── setupRoles.js      # /setup roles
│   │   ├── scheduleCase.js    # /case schedule
│   │   └── trialEnd.js        # /trial end + .trial end
│   ├── interactions/
│   │   ├── buttons.js         # All button handlers
│   │   ├── selectMenus.js     # Role selection + DM interview
│   │   └── modals.js          # Case filing + verdict input
│   ├── models/
│   │   ├── Case.js            # Case schema
│   │   ├── RoleConfig.js      # Guild role config schema
│   │   └── Panel.js           # Persistent panel tracking
│   ├── services/
│   │   ├── aiService.js       # Grok API integration
│   │   └── scheduler.js       # node-cron trial scheduler
│   ├── deploy-commands.js     # One-time command registration
│   └── index.js               # Main entry point
├── .env.example
├── package.json
└── README.md
```

---

## 🗄️ Database Schemas

### Case
- `caseId` — Unique identifier (CASE-001, CASE-001-R1)
- `title`, `description`, `cleanedDescription`
- `filedBy`, `accusedId`, `evidence`, `expectedDecision`, `additionalNotes`
- `participants[]` — Joined user IDs
- `status` — `pending_review | approved | rejected | active | completed | retrial`
- `trialTime`, `joinDeadline` — Unix timestamps (ms)
- `notifications` — Flags for 24h/2h/10m/started pings
- `channelId`, `joinPanelMessageId`, `reviewMessageId`
- `verdict`, `formalVerdict`, `parentCase`, `retrialCount`

### RoleConfig
- `guildId` — Guild-specific configuration
- `judgeRoleId`, `lawyerRoleId`, `juryRoleId`, `audienceRoleId`, `participantRoleId`
- `caseReviewChannelId`, `courtResultsChannelId`
- `judgeQuestions[]`, `lawyerQuestions[]`, `juryQuestions[]`

### Panel
- `guildId`, `type` — `roles | case | join | verdict`
- `messageId`, `channelId` — Discord IDs for the panel message
- `caseId` — For case-specific panels
- `active` — Whether the panel is still in use

---

## ⚠️ Important Notes

- **Panels are persistent** — stored in MongoDB so they survive bot restarts
- **Join is permanent** — users cannot leave a case once joined (by design)
- **AI is optional** — if Grok API fails, applications fall back to manual review
- **Bot role position** — ensure the bot's role is ABOVE all court roles in the server settings
- **Channel permissions** — the bot needs `Manage Channels` and `Manage Roles`

---

## 🔧 Customizing Interview Questions

Default questions are seeded in `RoleConfig.js`. You can customize them by:
1. Modifying the `default` arrays in the schema
2. Or directly editing documents in MongoDB

---

## 📝 License

MIT — Use freely, attribution appreciated.
