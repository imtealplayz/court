/**
 * deploy.js — Register slash commands with Discord (run once)
 *
 * Usage: node deploy.js
 */

require('dotenv').config();
const { REST, Routes } = require('discord.js');
const { commands } = require('./commands');

// Deduplicate commands by name (since /case has two entries) and serialize
const seen = new Set();
const commandData = [];

for (const cmd of commands) {
  const name = cmd.data.name;
  if (seen.has(name)) continue;

  // Collect all subcommands from commands sharing this base name
  const allSubCommands = commands
    .filter(c => c.data.name === name)
    .flatMap(c => c.data.options ?? []);

  // Clone the first command's builder and re-add all subcommands
  const json = cmd.data.toJSON();
  json.options = allSubCommands.map(opt =>
    typeof opt.toJSON === 'function' ? opt.toJSON() : opt
  );

  commandData.push(json);
  seen.add(name);
}

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log(`\nRegistering ${commandData.length} slash commands...`);

    const data = await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commandData }
    );

    console.log(`✅ Successfully registered ${data.length} commands.`);
  } catch (err) {
    console.error('❌ Failed to register commands:', err);
    process.exit(1);
  }
})();
