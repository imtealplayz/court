/**
 * index.js — Main entry point for the Discord Court System Bot
 *
 * Responsibilities:
 *  - Connect to MongoDB
 *  - Initialize Discord client
 *  - Load slash commands from commands.js
 *  - Register interaction handlers (buttons, selects, modals)
 *  - Start background scheduler
 *  - Handle prefix command: .trial end <caseId>
 */

require('dotenv').config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
} = require('discord.js');
const mongoose = require('mongoose');

// ── Local modules (all flat — no sub-directories) ─────────────────────────────
const { commands, endTrial }                             = require('./commands');
const { handleButton, handleSelectMenu, handleModal }    = require('./interactions');
const { startScheduler }                                 = require('./services');
const { Case }                                           = require('./models');

// ── Discord Client ────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,  // Required for prefix commands
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.DirectMessageTyping,
  ],
  partials: [Partials.Channel, Partials.Message],
});

// ── Command Collection ────────────────────────────────────────────────────────
// Commands with the same base name (e.g. /case panel + /case schedule) are
// merged here so subcommand routing works correctly at runtime.

client.commands = new Collection();

for (const command of commands) {
  const key = command.data.name;

  if (client.commands.has(key)) {
    // Merge subcommand handlers from this file into the existing entry
    const existing = client.commands.get(key);
    existing._handlers = existing._handlers || {};

    command.data.options?.forEach(opt => {
      if (opt.type === 1) { // SUB_COMMAND
        existing._handlers[opt.name] = command.execute.bind(command);
      }
    });
  } else {
    command._handlers = {};
    command.data.options?.forEach(opt => {
      if (opt.type === 1) {
        command._handlers[opt.name] = command.execute.bind(command);
      }
    });
    client.commands.set(key, command);
  }
}

// ── Ready Event ───────────────────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  startScheduler(client);
  console.log(`[Bot] Ready. Serving ${client.guilds.cache.size} guild(s).`);
});

// ── Interaction Handler ───────────────────────────────────────────────────────
client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (!command) return;

      const subName = interaction.options.getSubcommand(false);
      if (subName && command._handlers?.[subName]) {
        await command._handlers[subName](interaction);
      } else {
        await command.execute(interaction);
      }

    } else if (interaction.isButton()) {
      await handleButton(interaction);

    } else if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction);

    } else if (interaction.isModalSubmit()) {
      await handleModal(interaction);
    }

  } catch (err) {
    console.error('[InteractionCreate] Unhandled error:', err);

    const errorMsg = { content: '❌ An error occurred. Please try again or contact an admin.', ephemeral: true };

    try {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(errorMsg);
      } else {
        await interaction.reply(errorMsg);
      }
    } catch {
      // Interaction already expired — ignore
    }
  }
});

// ── Prefix Command Handler (.trial end <caseId>) ──────────────────────────────
client.on('messageCreate', async message => {
  if (message.author.bot) return;
  if (!message.content.startsWith('.trial')) return;
  if (!message.member?.permissions.has('Administrator')) return;

  const args   = message.content.trim().split(/\s+/);
  const sub    = args[1];
  const caseId = args[2]?.toUpperCase();

  if (sub === 'end' && caseId) {
    const courtCase = await Case.findOne({ caseId, guildId: message.guild.id }).catch(() => null);
    if (!courtCase) {
      return message.reply(`❌ Case \`${caseId}\` not found.`);
    }

    await endTrial(client, courtCase, message.guild);
    await message.reply(`✅ Trial for \`${caseId}\` ended. Verdict panel posted in <#${courtCase.channelId}>.`);
  }
});

// ── Database + Bot Login ──────────────────────────────────────────────────────
async function main() {
  try {
    console.log('[DB] Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log('[DB] Connected to MongoDB successfully.');

    await client.login(process.env.DISCORD_TOKEN);
  } catch (err) {
    console.error('[FATAL] Startup failed:', err.message);
    process.exit(1);
  }
}

// ── Graceful Shutdown ─────────────────────────────────────────────────────────
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function shutdown(signal) {
  console.log(`\n[Bot] Received ${signal}. Shutting down gracefully...`);
  client.destroy();
  await mongoose.connection.close();
  console.log('[Bot] Goodbye!');
  process.exit(0);
}

main();
