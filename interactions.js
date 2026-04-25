/**
 * interactions.js — All Discord interaction handlers
 *
 * Covers: Button interactions, Modal submissions, Select menu interactions
 *
 * Exports:
 *   handleButton(interaction)
 *   handleSelectMenu(interaction)
 *   handleModal(interaction)
 */

const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');

const { Case, Panel, RoleConfig }                         = require('./models');
const { cleanCaseDescription, formalizeVerdict,
        evaluateRoleApplication }                          = require('./services');
const { buildJoinEmbed }                                   = require('./commands');

// ── Utilities ─────────────────────────────────────────────────────────────────

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// BUTTON HANDLERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Main router for all button interactions.
 */
async function handleButton(interaction) {
  const { customId } = interaction;

  if (customId === 'file_case') {
    await showFileCaseModal(interaction);

  } else if (customId.startsWith('approve_case:')) {
    await handleApproveCase(interaction);

  } else if (customId.startsWith('reject_case:')) {
    await handleRejectCase(interaction);

  } else if (customId.startsWith('approve_role:')) {
    await handleApproveRole(interaction);

  } else if (customId.startsWith('reject_role:')) {
    await handleRejectRole(interaction);

  } else if (customId.startsWith('join_case:')) {
    await handleJoinCase(interaction);

  } else if (customId.startsWith('join_confirm:')) {
    await handleJoinConfirm(interaction);

  } else if (customId.startsWith('join_cancel:')) {
    await interaction.update({ content: '❌ Join cancelled.', embeds: [], components: [] });

  } else if (customId.startsWith('verdict_input:')) {
    await handleVerdictInput(interaction);

  } else if (customId.startsWith('retrial:')) {
    await handleRetrial(interaction);
  }
}

// ── Approve Case ──────────────────────────────────────────────────────────────

async function handleApproveCase(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const caseId    = interaction.customId.replace('approve_case:', '');
  const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });

  if (!courtCase) {
    return interaction.editReply({ content: `❌ Case \`${caseId}\` not found.` });
  }

  if (courtCase.status !== 'pending_review') {
    return interaction.editReply({ content: `❌ Case is already in status: \`${courtCase.status}\`` });
  }

  const config  = await RoleConfig.findOne({ guildId: interaction.guild.id });
  const channel = await createCaseChannel(interaction, courtCase, config);

  if (!channel) {
    return interaction.editReply({ content: '❌ Failed to create case channel. Check bot permissions.' });
  }

  courtCase.status    = 'approved';
  courtCase.channelId = channel.id;
  await courtCase.save();

  await postJoinPanel(interaction.client, channel, courtCase);
  await disableReviewButtons(interaction);

  try {
    const filer = await interaction.client.users.fetch(courtCase.filedBy);
    await filer.send(`✅ Your case **${caseId}: ${courtCase.title}** has been **approved**!\n\nA case channel has been created: <#${channel.id}>`);
  } catch { /* DMs closed */ }

  await interaction.editReply({ content: `✅ Case \`${caseId}\` approved. Channel created: <#${channel.id}>` });
}

// ── Reject Case ───────────────────────────────────────────────────────────────

async function handleRejectCase(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const caseId    = interaction.customId.replace('reject_case:', '');
  const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });

  if (!courtCase) return interaction.editReply({ content: `❌ Case \`${caseId}\` not found.` });

  courtCase.status = 'rejected';
  await courtCase.save();
  await disableReviewButtons(interaction);

  try {
    const filer = await interaction.client.users.fetch(courtCase.filedBy);
    await filer.send(`❌ Your case **${caseId}: ${courtCase.title}** has been **rejected** by an administrator.`);
  } catch { /* DMs closed */ }

  await interaction.editReply({ content: `✅ Case \`${caseId}\` rejected.` });
}

// ── Approve Role ──────────────────────────────────────────────────────────────

async function handleApproveRole(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const [, userId, roleKey] = interaction.customId.split(':');
  const config = await RoleConfig.findOne({ guildId: interaction.guild.id });

  const roleIdMap = {
    judge:  config?.judgeRoleId,
    lawyer: config?.lawyerRoleId,
    jury:   config?.juryRoleId,
  };

  const targetRoleId = roleIdMap[roleKey];
  if (!targetRoleId) return interaction.editReply({ content: '❌ Role not configured.' });

  try {
    const member = await interaction.guild.members.fetch(userId);
    await member.roles.add(targetRoleId);

    const user = await interaction.client.users.fetch(userId);
    await user.send(`✅ Your application for the **${capitalize(roleKey)}** role has been **approved** by an administrator!`).catch(() => {});

    await disableReviewButtons(interaction);
    await interaction.editReply({ content: `✅ Approved <@${userId}> for **${capitalize(roleKey)}**.` });
  } catch (err) {
    console.error('[Interactions] Approve role failed:', err.message);
    await interaction.editReply({ content: '❌ Failed to assign role. Member may have left the server.' });
  }
}

// ── Reject Role ───────────────────────────────────────────────────────────────

async function handleRejectRole(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const [, userId, roleKey] = interaction.customId.split(':');

  try {
    const user = await interaction.client.users.fetch(userId);
    await user.send(`❌ Your application for the **${capitalize(roleKey)}** role has been **rejected** by an administrator.`).catch(() => {});
  } catch { /* ignore */ }

  await disableReviewButtons(interaction);
  await interaction.editReply({ content: `✅ Application from <@${userId}> for **${capitalize(roleKey)}** rejected.` });
}

// ── Join Case ─────────────────────────────────────────────────────────────────

async function handleJoinCase(interaction) {
  const caseId    = interaction.customId.replace('join_case:', '');
  const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });

  if (!courtCase) {
    return interaction.reply({ content: '❌ Case not found.', ephemeral: true });
  }

  if (courtCase.joinDeadline && Date.now() > courtCase.joinDeadline) {
    return interaction.reply({ content: '🔒 The join deadline for this trial has passed.', ephemeral: true });
  }

  if (courtCase.participants.includes(interaction.user.id)) {
    return interaction.reply({ content: '✅ You are already a participant in this case.', ephemeral: true });
  }

  const confirmEmbed = new EmbedBuilder()
    .setTitle('⚠️ Confirm Participation')
    .setDescription(
      `Are you sure you want to join **Case ${caseId}: ${courtCase.title}**?\n\n` +
      `**⚠️ Warning:** You **cannot leave** once you have joined a case.\n` +
      `You will be expected to participate in the trial.`
    )
    .setColor(0xfee75c);

  const confirmBtn = new ButtonBuilder()
    .setCustomId(`join_confirm:${caseId}`)
    .setLabel('✅ Confirm')
    .setStyle(ButtonStyle.Success);

  const cancelBtn = new ButtonBuilder()
    .setCustomId(`join_cancel:${caseId}`)
    .setLabel('❌ Cancel')
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);
  await interaction.reply({ embeds: [confirmEmbed], components: [row], ephemeral: true });
}

// ── Confirm Join ──────────────────────────────────────────────────────────────

async function handleJoinConfirm(interaction) {
  await interaction.deferUpdate();

  const caseId          = interaction.customId.replace('join_confirm:', '');
  const { user, guild } = interaction;

  // Atomic update to prevent race conditions
  const courtCase = await Case.findOneAndUpdate(
    { caseId, guildId: guild.id, participants: { $ne: user.id } },
    { $addToSet: { participants: user.id } },
    { new: true }
  );

  if (!courtCase) {
    return interaction.editReply({
      content: '✅ You are already a participant, or the case was not found.',
      embeds: [],
      components: [],
    });
  }

  // Assign temporary participant role if configured
  const config = await RoleConfig.findOne({ guildId: guild.id });
  if (config?.participantRoleId) {
    try {
      const member = await guild.members.fetch(user.id);
      await member.roles.add(config.participantRoleId);
    } catch { /* ignore */ }
  }

  await updateJoinPanel(interaction.client, courtCase);

  await interaction.editReply({
    content: `✅ You have successfully joined **Case ${caseId}**! You will be pinged before the trial.`,
    embeds: [],
    components: [],
  });
}

// ── Verdict Input ─────────────────────────────────────────────────────────────

async function handleVerdictInput(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  const caseId = interaction.customId.replace('verdict_input:', '');

  const modal = new ModalBuilder()
    .setCustomId(`verdict_modal:${caseId}`)
    .setTitle(`📜 Deliver Verdict — ${caseId}`);

  const verdictInput = new TextInputBuilder()
    .setCustomId('verdict_text')
    .setLabel('Verdict & Reasoning')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Enter the final verdict and your reasoning...')
    .setRequired(true)
    .setMaxLength(2000);

  modal.addComponents(new ActionRowBuilder().addComponents(verdictInput));
  await interaction.showModal(modal);
}

// ── Retrial ───────────────────────────────────────────────────────────────────

async function handleRetrial(interaction) {
  if (!interaction.member.permissions.has('Administrator')) {
    return interaction.reply({ content: '❌ Admins only.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const parentCaseId = interaction.customId.replace('retrial:', '');
  const parentCase   = await Case.findOne({ caseId: parentCaseId, guildId: interaction.guild.id });

  if (!parentCase) {
    return interaction.editReply({ content: `❌ Case \`${parentCaseId}\` not found.` });
  }

  const retrialCount = (parentCase.retrialCount || 0) + 1;
  const retrialId    = `${parentCaseId}-R${retrialCount}`;

  const retrialCase = await Case.create({
    caseId:             retrialId,
    title:              `[RETRIAL] ${parentCase.title}`,
    description:        parentCase.description,
    cleanedDescription: parentCase.cleanedDescription,
    filedBy:            parentCase.filedBy,
    accusedId:          parentCase.accusedId,
    evidence:           parentCase.evidence,
    expectedDecision:   parentCase.expectedDecision,
    additionalNotes:    parentCase.additionalNotes,
    guildId:            parentCase.guildId,
    status:             'approved',
    parentCase:         parentCaseId,
    retrialCount:       0,
    participants:       [],
  });

  parentCase.retrialCount = retrialCount;
  await parentCase.save();

  const config  = await RoleConfig.findOne({ guildId: interaction.guild.id });
  const channel = await createCaseChannel(interaction, retrialCase, config);

  if (channel) {
    retrialCase.channelId = channel.id;
    await retrialCase.save();
    await postJoinPanel(interaction.client, channel, retrialCase);
  }

  await interaction.editReply({
    content:
      `✅ **Retrial created!**\n\n` +
      `New Case ID: \`${retrialId}\`\n` +
      (channel ? `Channel: <#${channel.id}>` : ''),
  });
}

// ── Helper: Create Case Channel ───────────────────────────────────────────────

async function createCaseChannel(interaction, courtCase, config) {
  try {
    const safeName = courtCase.title
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 30);

    const channel = await interaction.guild.channels.create({
      name: `case-${courtCase.caseId.toLowerCase()}-${safeName}`,
      type: ChannelType.GuildText,
      permissionOverwrites: [
        {
          id:    interaction.guild.roles.everyone,
          allow: [PermissionFlagsBits.ViewChannel],
          deny:  [PermissionFlagsBits.SendMessages],
        },
      ],
      topic: `Case ${courtCase.caseId}: ${courtCase.title}`,
    });

    return channel;
  } catch (err) {
    console.error('[Interactions] Failed to create case channel:', err.message);
    return null;
  }
}

// ── Helper: Post Join Panel ───────────────────────────────────────────────────

async function postJoinPanel(client, channel, courtCase) {
  const embed = buildJoinEmbed(courtCase);

  const joinBtn = new ButtonBuilder()
    .setCustomId(`join_case:${courtCase.caseId}`)
    .setLabel('🎟️ Join Case')
    .setStyle(ButtonStyle.Primary);

  const row = new ActionRowBuilder().addComponents(joinBtn);
  const panelMsg = await channel.send({ embeds: [embed], components: [row] });

  courtCase.joinPanelMessageId = panelMsg.id;
  await courtCase.save();

  await Panel.create({
    guildId:   courtCase.guildId,
    type:      'join',
    messageId: panelMsg.id,
    channelId: channel.id,
    caseId:    courtCase.caseId,
    active:    true,
  });
}

// ── Helper: Update Join Panel Embed ──────────────────────────────────────────

async function updateJoinPanel(client, courtCase) {
  if (!courtCase.channelId || !courtCase.joinPanelMessageId) return;

  try {
    const channel = await client.channels.fetch(courtCase.channelId);
    const message = await channel.messages.fetch(courtCase.joinPanelMessageId);
    await message.edit({ embeds: [buildJoinEmbed(courtCase)] });
  } catch (err) {
    console.error('[Interactions] Failed to update join panel:', err.message);
  }
}

// ── Helper: Disable Review Buttons ───────────────────────────────────────────

async function disableReviewButtons(interaction) {
  try {
    const disabledRow = ActionRowBuilder.from(interaction.message.components[0]);
    disabledRow.components.forEach(btn => btn.setDisabled(true));
    await interaction.message.edit({ components: [disabledRow] });
  } catch { /* non-critical */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// MODAL HANDLERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Show the case filing modal.
 * Called when user clicks the "📂 File Case" button.
 */
async function showFileCaseModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('file_case_modal')
    .setTitle('📂 File a Court Case');

  const descriptionInput = new TextInputBuilder()
    .setCustomId('description')
    .setLabel('What happened? (Describe the incident)')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Describe the incident in detail...')
    .setRequired(true)
    .setMaxLength(1000);

  const accusedInput = new TextInputBuilder()
    .setCustomId('accused')
    .setLabel('Who is involved? (User ID or name)')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. @username or User ID')
    .setRequired(true)
    .setMaxLength(200);

  const evidenceInput = new TextInputBuilder()
    .setCustomId('evidence')
    .setLabel('Evidence (links, descriptions, etc.)')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Paste screenshot links, logs, or describe evidence...')
    .setRequired(false)
    .setMaxLength(800);

  const expectedInput = new TextInputBuilder()
    .setCustomId('expected_decision')
    .setLabel('What decision do you expect/want?')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. Warning, Ban, Compensation...')
    .setRequired(true)
    .setMaxLength(200);

  const notesInput = new TextInputBuilder()
    .setCustomId('additional_notes')
    .setLabel('Additional notes (optional)')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Anything else the court should know...')
    .setRequired(false)
    .setMaxLength(500);

  modal.addComponents(
    new ActionRowBuilder().addComponents(descriptionInput),
    new ActionRowBuilder().addComponents(accusedInput),
    new ActionRowBuilder().addComponents(evidenceInput),
    new ActionRowBuilder().addComponents(expectedInput),
    new ActionRowBuilder().addComponents(notesInput),
  );

  await interaction.showModal(modal);
}

/**
 * Handle the case filing modal submission.
 * Generates a case ID, cleans via AI, and posts to admin review.
 */
async function handleFileCaseSubmission(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const { user, guild } = interaction;

  const description      = interaction.fields.getTextInputValue('description');
  const accused          = interaction.fields.getTextInputValue('accused');
  const evidence         = interaction.fields.getTextInputValue('evidence');
  const expectedDecision = interaction.fields.getTextInputValue('expected_decision');
  const additionalNotes  = interaction.fields.getTextInputValue('additional_notes');

  // Generate sequential case ID
  const caseCount = await Case.countDocuments({ guildId: guild.id });
  const caseId    = `CASE-${String(caseCount + 1).padStart(3, '0')}`;
  const title     = description.split('\n')[0].slice(0, 60).trim() || `Case ${caseId}`;

  const caseData = {
    caseId,
    title,
    description,
    accusedId: accused,
    evidence,
    expectedDecision,
    additionalNotes,
    filedBy: user.id,
    guildId: guild.id,
  };

  // AI-clean the description
  let cleanedDescription = description;
  try {
    cleanedDescription = await cleanCaseDescription(caseData);
  } catch (err) {
    console.error('[Interactions] AI cleaning failed:', err.message);
  }

  const courtCase = await Case.create({ ...caseData, cleanedDescription });

  // Post to admin review channel
  const config = await RoleConfig.findOne({ guildId: guild.id });

  if (config?.caseReviewChannelId) {
    try {
      const reviewChannel = await interaction.client.channels.fetch(config.caseReviewChannelId);

      const reviewEmbed = new EmbedBuilder()
        .setTitle(`📋 New Case Filed — ${caseId}`)
        .setDescription(cleanedDescription.slice(0, 2048))
        .addFields(
          { name: '📁 Case ID',   value: `\`${caseId}\``,               inline: true },
          { name: '👤 Filed By',  value: `<@${user.id}>`,               inline: true },
          { name: '🎯 Accused',   value: accused || '*Not specified*',   inline: true },
          { name: '📎 Evidence',  value: evidence || '*None*'            },
          { name: '⚖️ Expected',  value: expectedDecision               },
          { name: '📝 Notes',     value: additionalNotes || '*None*'    },
        )
        .setColor(0xfee75c)
        .setFooter({ text: `User ID: ${user.id}` })
        .setTimestamp();

      const approveBtn = new ButtonBuilder()
        .setCustomId(`approve_case:${caseId}`)
        .setLabel('✅ Approve Case')
        .setStyle(ButtonStyle.Success);

      const rejectBtn = new ButtonBuilder()
        .setCustomId(`reject_case:${caseId}`)
        .setLabel('❌ Reject Case')
        .setStyle(ButtonStyle.Danger);

      const row = new ActionRowBuilder().addComponents(approveBtn, rejectBtn);
      const reviewMsg = await reviewChannel.send({ embeds: [reviewEmbed], components: [row] });

      courtCase.reviewMessageId = reviewMsg.id;
      await courtCase.save();
    } catch (err) {
      console.error('[Interactions] Failed to post to review channel:', err.message);
    }
  }

  await interaction.editReply({
    content:
      `✅ **Case \`${caseId}\` filed successfully!**\n\n` +
      `Your case has been submitted for administrative review. You will be notified of the decision.`,
  });
}

/**
 * Handle the verdict input modal submission.
 */
async function handleVerdictModal(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const caseId     = interaction.customId.replace('verdict_modal:', '');
  const rawVerdict = interaction.fields.getTextInputValue('verdict_text');

  const courtCase = await Case.findOne({ caseId, guildId: interaction.guild.id });
  if (!courtCase) {
    return interaction.editReply({ content: `❌ Case \`${caseId}\` not found.` });
  }

  courtCase.verdict = rawVerdict;

  let formalText = rawVerdict;
  try {
    formalText = await formalizeVerdict(rawVerdict, caseId);
    courtCase.formalVerdict = formalText;
  } catch (err) {
    console.error('[Interactions] Verdict formalization failed:', err.message);
  }

  await courtCase.save();

  // Post to court results channel
  const config = await RoleConfig.findOne({ guildId: interaction.guild.id });

  if (config?.courtResultsChannelId) {
    try {
      const resultsChannel = await interaction.client.channels.fetch(config.courtResultsChannelId);

      const verdictEmbed = new EmbedBuilder()
        .setTitle(`⚖️ Official Verdict — Case ${courtCase.caseId}`)
        .setDescription(formalText)
        .addFields(
          { name: '📁 Case Title',   value: courtCase.title,              inline: true },
          { name: '👤 Filed By',     value: `<@${courtCase.filedBy}>`,    inline: true },
          { name: '⚖️ Delivered By', value: `<@${interaction.user.id}>`, inline: true },
        )
        .setColor(0x57f287)
        .setFooter({ text: `Case ID: ${courtCase.caseId}` })
        .setTimestamp();

      await resultsChannel.send({ embeds: [verdictEmbed] });
    } catch (err) {
      console.error('[Interactions] Failed to post to results channel:', err.message);
    }
  }

  await interaction.editReply({ content: `✅ Verdict for **Case ${caseId}** has been recorded and posted to the results channel.` });
}

/**
 * Main router for all modal submissions.
 */
async function handleModal(interaction) {
  const { customId } = interaction;

  if (customId === 'file_case_modal') {
    await handleFileCaseSubmission(interaction);
  } else if (customId.startsWith('verdict_modal:')) {
    await handleVerdictModal(interaction);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SELECT MENU HANDLERS
// ─────────────────────────────────────────────────────────────────────────────

// Track in-progress DM interviews to prevent duplicates
const activeInterviews = new Set();

/**
 * Handle all StringSelectMenu interactions.
 */
async function handleSelectMenu(interaction) {
  const { customId, values } = interaction;

  if (customId === 'roles_select') {
    const selection = values[0];

    if (selection === 'audience') {
      await handleAudienceRole(interaction);
    } else if (selection.startsWith('apply_')) {
      const role = selection.replace('apply_', ''); // 'judge', 'lawyer', 'jury'
      await handleRoleApplication(interaction, role);
    }
  }
}

/**
 * Instantly assign the Audience role.
 */
async function handleAudienceRole(interaction) {
  const config = await RoleConfig.findOne({ guildId: interaction.guild.id });

  if (!config?.audienceRoleId) {
    return interaction.reply({ content: '❌ Audience role not configured. Ask an admin to run `/setup roles`.', ephemeral: true });
  }

  if (interaction.member.roles.cache.has(config.audienceRoleId)) {
    return interaction.reply({ content: '✅ You already have the Audience role.', ephemeral: true });
  }

  try {
    await interaction.member.roles.add(config.audienceRoleId);
    await interaction.reply({ content: '✅ You have been granted the **Audience** role!', ephemeral: true });
  } catch (err) {
    console.error('[Interactions] Failed to assign audience role:', err.message);
    await interaction.reply({ content: '❌ Failed to assign role. Check bot permissions.', ephemeral: true });
  }
}

/**
 * Begin the DM interview for a restricted role application.
 */
async function handleRoleApplication(interaction, roleKey) {
  const { user, guild } = interaction;

  const interviewKey = `${guild.id}:${user.id}:${roleKey}`;
  if (activeInterviews.has(interviewKey)) {
    return interaction.reply({ content: '⏳ You already have an active interview in your DMs. Please complete it first.', ephemeral: true });
  }

  const config = await RoleConfig.findOne({ guildId: guild.id });
  if (!config) {
    return interaction.reply({ content: '❌ Court roles not configured. Ask an admin to run `/setup roles`.', ephemeral: true });
  }

  const roleIdMap = {
    judge:  config.judgeRoleId,
    lawyer: config.lawyerRoleId,
    jury:   config.juryRoleId,
  };

  const targetRoleId = roleIdMap[roleKey];
  if (!targetRoleId) {
    return interaction.reply({ content: '❌ Role not configured.', ephemeral: true });
  }

  if (interaction.member.roles.cache.has(targetRoleId)) {
    return interaction.reply({ content: `✅ You already have the ${roleKey} role.`, ephemeral: true });
  }

  // Try to open a DM
  let dm;
  try {
    dm = await user.createDM();
    await dm.send(
      `👋 Hello! You are applying for the **${capitalize(roleKey)}** role in **${guild.name}**.\n\n` +
      `I will ask you a few questions. Type \`cancel\` at any time to stop.\n` +
      `You have **5 minutes** to answer each question.`
    );
  } catch {
    return interaction.reply({ content: '❌ I could not DM you. Please enable DMs from server members and try again.', ephemeral: true });
  }

  await interaction.reply({ content: `📬 Interview started! Check your DMs to continue your application for **${capitalize(roleKey)}**.`, ephemeral: true });

  const questionsMap = {
    judge:  config.judgeQuestions,
    lawyer: config.lawyerQuestions,
    jury:   config.juryQuestions,
  };

  const questions = questionsMap[roleKey] || [];
  const answers   = [];

  activeInterviews.add(interviewKey);

  try {
    for (let i = 0; i < questions.length; i++) {
      await dm.send(`**Question ${i + 1}/${questions.length}:**\n${questions[i]}`);

      const collected = await dm.awaitMessages({
        filter: m => m.author.id === user.id,
        max:    1,
        time:   5 * 60 * 1000,
        errors: ['time'],
      }).catch(() => null);

      if (!collected) {
        await dm.send('⏰ Interview timed out. Please try again later.');
        return;
      }

      const answer = collected.first().content.trim();

      if (answer.toLowerCase() === 'cancel') {
        await dm.send('❌ Interview cancelled. You can try again via the roles panel.');
        return;
      }

      answers.push({ question: questions[i], answer });
    }

    await dm.send('✅ All questions answered! Sending your application for evaluation...');

    let result;
    try {
      result = await evaluateRoleApplication(capitalize(roleKey), answers);
    } catch (err) {
      console.error('[Interactions] AI evaluation failed:', err.message);
      await dm.send('⚠️ Evaluation service is temporarily unavailable. Your application has been forwarded for manual review.');
      await sendToAdminReview(interaction.client, guild, config, user, roleKey, answers, null, 'AI service error');
      return;
    }

    const { decision, confidence, reason } = result;
    console.log(`[Interview] ${user.tag} for ${roleKey}: ${decision} (${confidence}%) — ${reason}`);

    if (decision === 'APPROVED' && confidence > 70) {
      try {
        const member = await guild.members.fetch(user.id);
        await member.roles.add(targetRoleId);
        await dm.send(`✅ **Application Approved!**\n\n*"${reason}"*\n\nYou have been granted the **${capitalize(roleKey)}** role in **${guild.name}**. Welcome!`);
      } catch (err) {
        console.error('[Interactions] Failed to assign role after approval:', err.message);
        await dm.send('⚠️ Application approved but role assignment failed. Please contact an admin.');
      }
    } else if (confidence < 50 || decision === 'REJECTED') {
      await dm.send(`❌ **Application Rejected**\n\n*"${reason}"*\n\nYou may try again after some time.`);
    } else {
      await dm.send(`🔍 **Application Under Review**\n\n*"${reason}"*\n\nYour application has been forwarded to the administrators for manual review. You will be notified of their decision.`);
      await sendToAdminReview(interaction.client, guild, config, user, roleKey, answers, result, null);
    }
  } finally {
    activeInterviews.delete(interviewKey);
  }
}

/**
 * Send the application to the admin review channel for manual decision.
 */
async function sendToAdminReview(client, guild, config, user, roleKey, answers, aiResult, errorNote) {
  if (!config.caseReviewChannelId) return;

  try {
    const channel = await client.channels.fetch(config.caseReviewChannelId);
    if (!channel) return;

    const answerText = answers.map((a, i) => `**Q${i + 1}:** ${a.question}\n**A:** ${a.answer}`).join('\n\n');

    const embed = new EmbedBuilder()
      .setTitle(`🔍 Manual Review — ${capitalize(roleKey)} Application`)
      .setDescription(`**Applicant:** <@${user.id}> (${user.tag})`)
      .addFields(
        { name: '📝 Answers', value: answerText.slice(0, 1000) },
        aiResult
          ? { name: '🤖 AI Assessment', value: `Decision: \`${aiResult.decision}\`\nConfidence: \`${aiResult.confidence}%\`\nReason: ${aiResult.reason}` }
          : { name: '⚠️ Note', value: errorNote || 'AI evaluation unavailable' },
      )
      .setColor(0xfee75c)
      .setFooter({ text: `User ID: ${user.id}` })
      .setTimestamp();

    const approveBtn = new ButtonBuilder()
      .setCustomId(`approve_role:${user.id}:${roleKey}`)
      .setLabel('✅ Approve')
      .setStyle(ButtonStyle.Success);

    const rejectBtn = new ButtonBuilder()
      .setCustomId(`reject_role:${user.id}:${roleKey}`)
      .setLabel('❌ Reject')
      .setStyle(ButtonStyle.Danger);

    const row = new ActionRowBuilder().addComponents(approveBtn, rejectBtn);
    await channel.send({ embeds: [embed], components: [row] });
  } catch (err) {
    console.error('[Interactions] Failed to send admin review:', err.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = { handleButton, handleSelectMenu, handleModal };
