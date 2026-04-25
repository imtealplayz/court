/**
 * commands.js — All slash command definitions and execute handlers
 *
 * Exports:
 *   commands      — Array of command objects ({ data, execute }) for registration + routing
 *   buildJoinEmbed — Helper used by interactions.js to render the join panel embed
 *   endTrial       — Helper used by index.js prefix handler (.trial end)
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  PermissionFlagsBits,
  ChannelType,
} = require('discord.js');

const { Case, Panel, RoleConfig } = require('./models');

// ── Helper: Build Join Panel Embed ────────────────────────────────────────────

/**
 * Build (or rebuild) the join panel embed for a case channel.
 * Used both when first posting and when refreshing after scheduling.
 * @param {Object} courtCase - Mongoose Case document
 * @returns {EmbedBuilder}
 */
function buildJoinEmbed(courtCase) {
  const participantList =
    courtCase.participants.length > 0
      ? courtCase.participants.map(id => `<@${id}>`).join('\n')
      : '*No participants yet*';

  const trialTimeStr = courtCase.trialTime
    ? `<t:${Math.floor(courtCase.trialTime / 1000)}:F>`
    : '*Not yet scheduled*';

  const deadlineStr = courtCase.joinDeadline
    ? `<t:${Math.floor(courtCase.joinDeadline / 1000)}:R>`
    : '*TBD*';

  return new EmbedBuilder()
    .setTitle(`⚖️ Case ${courtCase.caseId}: ${courtCase.title}`)
    .setDescription(courtCase.cleanedDescription || courtCase.description)
    .addFields(
      { name: '📅 Trial Time',    value: trialTimeStr, inline: true },
      { name: '🔒 Join Deadline', value: deadlineStr,  inline: true },
      { name: `👥 Participants (${courtCase.participants.length})`, value: participantList },
    )
    .setColor(0x5865f2)
    .setFooter({ text: `Case ID: ${courtCase.caseId}` })
    .setTimestamp();
}

// ── Helper: End Trial ─────────────────────────────────────────────────────────

/**
 * Ends a trial: locks the channel and posts the Final Verdict / Retrial panel.
 * Shared between /trial end (slash) and .trial end (prefix).
 * @param {import('discord.js').Client} client
 * @param {Object} courtCase
 * @param {import('discord.js').Guild} guild
 */
async function endTrial(client, courtCase, guild) {
  if (!courtCase.channelId) return;

  const channel = await client.channels.fetch(courtCase.channelId).catch(() => null);
  if (!channel) return;

  // Lock the channel fully
  await channel.permissionOverwrites.edit(guild.roles.everyone, {
    SendMessages: false,
    AddReactions: false,
  });

  for (const userId of courtCase.participants) {
    try {
      await channel.permissionOverwrites.edit(userId, { SendMessages: false });
    } catch { /* member may have left */ }
  }

  const verdictEmbed = new EmbedBuilder()
    .setTitle(`🔒 Trial Concluded — Case ${courtCase.caseId}`)
    .setDescription(
      `The trial for **${courtCase.title}** has concluded.\n\n` +
      `An administrator must now deliver the final verdict or request a retrial.`
    )
    .addFields(
      { name: '👥 Participants', value: courtCase.participants.map(id => `<@${id}>`).join('\n') || '*None*' },
      { name: '📁 Status',      value: '`Awaiting Verdict`' },
    )
    .setColor(0xed4245)
    .setFooter({ text: `Case ID: ${courtCase.caseId}` })
    .setTimestamp();

  const verdictBtn = new ButtonBuilder()
    .setCustomId(`verdict_input:${courtCase.caseId}`)
    .setLabel('📜 Final Verdict')
    .setStyle(ButtonStyle.Danger);

  const retrialBtn = new ButtonBuilder()
    .setCustomId(`retrial:${courtCase.caseId}`)
    .setLabel('🔄 Retrial')
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(verdictBtn, retrialBtn);
  const panelMsg = await channel.send({ embeds: [verdictEmbed], components: [row] });

  // Persist the verdict panel
  await Panel.create({
    guildId:   guild.id,
    type:      'verdict',
    messageId: panelMsg.id,
    channelId: channel.id,
    caseId:    courtCase.caseId,
  });

  courtCase.status = 'completed';
  await courtCase.save();
}

// ── /setup roles ──────────────────────────────────────────────────────────────

const setupRolesCmd = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Bot setup commands')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('roles')
        .setDescription('Configure court roles and channels')
        .addRoleOption(opt => opt.setName('judge').setDescription('The Judge role').setRequired(true))
        .addRoleOption(opt => opt.setName('lawyer').setDescription('The Lawyer role').setRequired(true))
        .addRoleOption(opt => opt.setName('jury').setDescription('The Jury role').setRequired(true))
        .addRoleOption(opt => opt.setName('audience').setDescription('The Audience role').setRequired(true))
        .addRoleOption(opt => opt.setName('participant').setDescription('Temporary trial participant role').setRequired(false))
        .addChannelOption(opt => opt.setName('review_channel').setDescription('Channel for admin case reviews').setRequired(false))
        .addChannelOption(opt => opt.setName('results_channel').setDescription('Channel to post final verdicts').setRequired(false))
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const { guild, options } = interaction;

    const judgeRole       = options.getRole('judge');
    const lawyerRole      = options.getRole('lawyer');
    const juryRole        = options.getRole('jury');
    const audienceRole    = options.getRole('audience');
    const participantRole = options.getRole('participant');
    const reviewChannel   = options.getChannel('review_channel');
    const resultsChannel  = options.getChannel('results_channel');

    const config = await RoleConfig.findOneAndUpdate(
      { guildId: guild.id },
      {
        judgeRoleId:           judgeRole.id,
        lawyerRoleId:          lawyerRole.id,
        juryRoleId:            juryRole.id,
        audienceRoleId:        audienceRole.id,
        participantRoleId:     participantRole?.id                    ?? null,
        caseReviewChannelId:   reviewChannel?.id  ?? process.env.ADMIN_REVIEW_CHANNEL_ID  ?? null,
        courtResultsChannelId: resultsChannel?.id ?? process.env.COURT_RESULTS_CHANNEL_ID ?? null,
      },
      { upsert: true, new: true }
    );

    await interaction.editReply({
      content:
        `✅ **Court roles configured successfully!**\n\n` +
        `⚖️ Judge: <@&${config.judgeRoleId}>\n` +
        `🧑‍💼 Lawyer: <@&${config.lawyerRoleId}>\n` +
        `🧑‍⚖️ Jury: <@&${config.juryRoleId}>\n` +
        `👥 Audience: <@&${config.audienceRoleId}>\n` +
        (config.participantRoleId    ? `🎟️ Participant: <@&${config.participantRoleId}>\n`     : '') +
        (config.caseReviewChannelId  ? `📋 Review Channel: <#${config.caseReviewChannelId}>\n`  : '') +
        (config.courtResultsChannelId ? `📜 Results Channel: <#${config.courtResultsChannelId}>\n` : ''),
    });
  },
};

// ── /roles panel ──────────────────────────────────────────────────────────────

const rolesPanelCmd = {
  data: new SlashCommandBuilder()
    .setName('roles')
    .setDescription('Role management commands')
    .addSubcommand(sub =>
      sub.setName('panel').setDescription('Post the persistent role application panel')
    ),

  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) {
      return interaction.reply({ content: '❌ You need Administrator permission to use this.', ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });

    const { guild } = interaction;

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('roles_select')
      .setPlaceholder('Select a role to apply for or receive...')
      .addOptions([
        { label: '👥 Audience',       description: 'Gain audience access to observe trials.',          value: 'audience',     emoji: '👥' },
        { label: '⚖️ Apply: Judge',   description: 'Apply to become a Judge. Requires an interview.', value: 'apply_judge',  emoji: '⚖️' },
        { label: '🧑‍💼 Apply: Lawyer', description: 'Apply to become a Lawyer. Requires an interview.',value: 'apply_lawyer', emoji: '🧑‍💼' },
        { label: '🧑‍⚖️ Apply: Jury',   description: 'Apply to become a Jury member. Requires an interview.', value: 'apply_jury', emoji: '🧑‍⚖️' },
      ]);

    const row = new ActionRowBuilder().addComponents(selectMenu);

    const embed = new EmbedBuilder()
      .setTitle('⚖️ Court Role Applications')
      .setDescription(
        'Select a role below to apply or receive instant access.\n\n' +
        '**Instant roles:**\n' +
        '👥 **Audience** — given immediately\n\n' +
        '**Application roles (DM interview required):**\n' +
        '⚖️ **Judge** — evaluated by AI\n' +
        '🧑‍💼 **Lawyer** — evaluated by AI\n' +
        '🧑‍⚖️ **Jury** — evaluated by AI\n\n' +
        '*Applications undergo an AI evaluation. Results are either auto-approved, auto-rejected, or sent for admin review.*'
      )
      .setColor(0x2b2d31)
      .setFooter({ text: 'Court System • Role Panel' })
      .setTimestamp();

    await Panel.updateMany({ guildId: guild.id, type: 'roles' }, { active: false });
    const message = await interaction.channel.send({ embeds: [embed], components: [row] });
    await Panel.create({ guildId: guild.id, type: 'roles', messageId: message.id, channelId: interaction.channelId });

    await interaction.editReply({ content: '✅ Role panel posted successfully.' });
  },
};

// ── /case panel ───────────────────────────────────────────────────────────────

const casePanelCmd = {
  data: new SlashCommandBuilder()
    .setName('case')
    .setDescription('Case management commands')
    .addSubcommand(sub =>
      sub.setName('panel').setDescription('Post the persistent case filing panel')
    ),

  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) {
      return interaction.reply({ content: '❌ Administrator permission required.', ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });

    const embed = new EmbedBuilder()
      .setTitle('📂 Court Case Filing System')
      .setDescription(
        'Use the button below to file a new case with the court.\n\n' +
        '**Instructions:**\n' +
        '• Click **File Case** to open the case submission form\n' +
        '• Fill out all required fields honestly and completely\n' +
        '• Your case will be reviewed by an administrator\n' +
        '• You will be notified of the decision\n\n' +
        '*False or misleading submissions may result in penalties.*'
      )
      .setColor(0x5865f2)
      .setFooter({ text: 'Court System • Case Panel' })
      .setTimestamp();

    const button = new ButtonBuilder()
      .setCustomId('file_case')
      .setLabel('📂 File Case')
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder().addComponents(button);

    await Panel.updateMany({ guildId: interaction.guild.id, type: 'case' }, { active: false });
    const message = await interaction.channel.send({ embeds: [embed], components: [row] });
    await Panel.create({ guildId: interaction.guild.id, type: 'case', messageId: message.id, channelId: interaction.channelId });

    await interaction.editReply({ content: '✅ Case filing panel posted successfully.' });
  },
};

// ── /case schedule ────────────────────────────────────────────────────────────

const scheduleCaseCmd = {
  data: new SlashCommandBuilder()
    .setName('case')
    .setDescription('Case management commands')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('schedule')
        .setDescription('Schedule the trial time for a case')
        .addStringOption(opt =>
          opt.setName('caseid').setDescription('The Case ID (e.g. CASE-001)').setRequired(true)
        )
        .addStringOption(opt =>
          opt
            .setName('datetime')
            .setDescription('Trial datetime in ISO format: YYYY-MM-DDTHH:MM (UTC) e.g. 2025-01-20T14:00')
            .setRequired(true)
        )
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const caseId    = interaction.options.getString('caseid').toUpperCase();
    const datetime  = interaction.options.getString('datetime');
    const trialDate = new Date(datetime);

    if (isNaN(trialDate.getTime())) {
      return interaction.editReply({
        content: '❌ Invalid datetime format. Use ISO 8601: `YYYY-MM-DDTHH:MM` (UTC)\nExample: `2025-01-20T14:00`',
      });
    }

    if (trialDate.getTime() <= Date.now()) {
      return interaction.editReply({ content: '❌ Trial time must be in the future.' });
    }

    const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });
    if (!courtCase) {
      return interaction.editReply({ content: `❌ Case \`${caseId}\` not found.` });
    }

    if (!['approved', 'active'].includes(courtCase.status)) {
      return interaction.editReply({
        content: `❌ Case must be in \`approved\` or \`active\` status to schedule. Current: \`${courtCase.status}\``,
      });
    }

    courtCase.trialTime    = trialDate.getTime();
    courtCase.joinDeadline = trialDate.getTime() - 60 * 60 * 1000;
    courtCase.notifications = { sent24h: false, sent2h: false, sent10m: false, trialStarted: false };
    await courtCase.save();

    // Update the join panel embed if it exists
    if (courtCase.channelId && courtCase.joinPanelMessageId) {
      try {
        const channel  = await interaction.client.channels.fetch(courtCase.channelId);
        const panelMsg = await channel.messages.fetch(courtCase.joinPanelMessageId);
        await panelMsg.edit({ embeds: [buildJoinEmbed(courtCase)] });
      } catch (err) {
        console.error('[Commands] Failed to update join panel:', err.message);
      }
    }

    const unixTimestamp = Math.floor(trialDate.getTime() / 1000);
    await interaction.editReply({
      content:
        `✅ **Trial scheduled for Case \`${caseId}\`**\n\n` +
        `📅 Trial Time: <t:${unixTimestamp}:F>\n` +
        `🔒 Join Deadline: <t:${Math.floor(courtCase.joinDeadline / 1000)}:F>\n\n` +
        `Participants will receive reminders at 24h, 2h, and 10m before the trial.`,
    });
  },
};

// ── /trial end ────────────────────────────────────────────────────────────────

const trialEndCmd = {
  data: new SlashCommandBuilder()
    .setName('trial')
    .setDescription('Trial management commands')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('end')
        .setDescription('End an active trial and display the verdict panel')
        .addStringOption(opt =>
          opt.setName('caseid').setDescription('The Case ID to end').setRequired(true)
        )
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const caseId    = interaction.options.getString('caseid').toUpperCase();
    const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });

    if (!courtCase) {
      return interaction.editReply({ content: `❌ Case \`${caseId}\` not found.` });
    }

    if (!['active', 'approved'].includes(courtCase.status)) {
      return interaction.editReply({
        content: `❌ Case \`${caseId}\` is not in an active state. Current: \`${courtCase.status}\``,
      });
    }

    await endTrial(interaction.client, courtCase, interaction.guild);
    await interaction.editReply({ content: `✅ Trial for \`${caseId}\` has been ended. Verdict panel posted.` });
  },
};

// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  commands: [setupRolesCmd, rolesPanelCmd, casePanelCmd, scheduleCaseCmd, trialEndCmd],
  buildJoinEmbed,
  endTrial,
};
