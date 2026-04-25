/**
 * services.js — AI integration (Grok) and background trial scheduler
 *
 * Exports: evaluateRoleApplication, cleanCaseDescription, formalizeVerdict, startScheduler
 */

const axios = require('axios');
const cron  = require('node-cron');
const { Case } = require('./models');

const GROK_API_URL = process.env.GROK_API_URL || 'https://api.x.ai/v1/chat/completions';
const GROK_API_KEY = process.env.GROK_API_KEY;

// ── Grok API ──────────────────────────────────────────────────────────────────

/**
 * Make a request to the Grok API.
 * @param {string} systemPrompt
 * @param {string} userContent
 * @returns {Promise<string>} Raw text response
 */
async function callGrok(systemPrompt, userContent) {
  if (!GROK_API_KEY) {
    throw new Error('GROK_API_KEY is not set in environment variables.');
  }

  const response = await axios.post(
    GROK_API_URL,
    {
      model: 'grok-beta',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userContent },
      ],
      max_tokens: 1024,
      temperature: 0.2,
    },
    {
      headers: {
        Authorization: `Bearer ${GROK_API_KEY}`,
        'Content-Type': 'application/json',
      },
      timeout: 20000,
    }
  );

  return response.data.choices[0].message.content.trim();
}

// ── AI Service Functions ───────────────────────────────────────────────────────

/**
 * Evaluate a role application using AI.
 * Returns structured JSON: { decision, confidence, reason }
 *
 * Decision logic (applied by the caller):
 *  - APPROVED + confidence > 70  → assign role automatically
 *  - confidence < 50             → auto-reject
 *  - otherwise                   → send to admin review
 *
 * @param {string}   role    - Role being applied for (Judge/Lawyer/Jury)
 * @param {Object[]} answers - Array of { question, answer }
 * @returns {Promise<{decision: string, confidence: number, reason: string}>}
 */
async function evaluateRoleApplication(role, answers) {
  const systemPrompt = `You are an impartial evaluator for a Discord court role application system.
Evaluate the following application for the role of "${role}".
Assess the applicant's suitability based on their answers.

Respond ONLY with a strict JSON object — no markdown, no explanation, no extra text.
Format:
{
  "decision": "APPROVED" or "REJECTED",
  "confidence": <integer 0-100>,
  "reason": "<one sentence explanation>"
}`;

  const formattedAnswers = answers
    .map((a, i) => `Q${i + 1}: ${a.question}\nA${i + 1}: ${a.answer}`)
    .join('\n\n');

  const userContent = `Role: ${role}\n\nApplication Answers:\n${formattedAnswers}`;
  const raw = await callGrok(systemPrompt, userContent);

  // Safely parse — strip any accidental markdown fences
  const cleaned = raw.replace(/```json|```/g, '').trim();
  const parsed  = JSON.parse(cleaned);

  if (!['APPROVED', 'REJECTED'].includes(parsed.decision)) {
    throw new Error(`Unexpected decision value: ${parsed.decision}`);
  }
  if (typeof parsed.confidence !== 'number') {
    throw new Error('Confidence must be a number');
  }

  return parsed;
}

/**
 * Clean and reformat a raw case filing using AI.
 * Returns a professionally written summary with bullet points.
 *
 * @param {Object} caseData - Raw case fields from the modal
 * @returns {Promise<string>}
 */
async function cleanCaseDescription(caseData) {
  const systemPrompt = `You are a legal assistant. Rewrite the provided case details clearly and professionally.
Your response must include:
1. A short one-paragraph summary
2. Key facts as bullet points
3. Use neutral, formal language
Do not add legal conclusions or opinions. Keep it factual and concise.`;

  const userContent = `
Case Title: ${caseData.title}
What happened: ${caseData.description}
Who is involved: ${caseData.accusedId || 'Not specified'}
Evidence: ${caseData.evidence || 'None provided'}
Expected decision: ${caseData.expectedDecision || 'Not specified'}
Additional notes: ${caseData.additionalNotes || 'None'}
`.trim();

  return await callGrok(systemPrompt, userContent);
}

/**
 * Rewrite a verdict in a formal legal tone.
 *
 * @param {string} rawVerdict
 * @param {string} caseId
 * @returns {Promise<string>}
 */
async function formalizeVerdict(rawVerdict, caseId) {
  const systemPrompt = `You are a legal clerk. Rewrite the following verdict in a formal, authoritative legal tone.
Include:
- A clear decision statement
- Legal reasoning
- Closing statement
Do not fabricate facts — use only what is provided.`;

  const userContent = `Case ID: ${caseId}\n\nRaw Verdict:\n${rawVerdict}`;
  return await callGrok(systemPrompt, userContent);
}

// ── Scheduler ─────────────────────────────────────────────────────────────────

/**
 * Sends a notification to a case channel, pinging all participants.
 * @param {import('discord.js').Client} client
 * @param {Object} courtCase
 * @param {string} message
 */
async function sendCaseNotification(client, courtCase, message) {
  if (!courtCase.channelId) return;

  try {
    const channel = await client.channels.fetch(courtCase.channelId);
    if (!channel) return;

    const mentions = courtCase.participants.map(id => `<@${id}>`).join(' ') || '*(no participants yet)*';
    await channel.send(`${message}\n\n${mentions}`);
  } catch (err) {
    console.error(`[Scheduler] Failed to notify case ${courtCase.caseId}:`, err.message);
  }
}

/**
 * Lock the case channel so ONLY participants can send messages.
 * @param {import('discord.js').Client} client
 * @param {Object} courtCase
 */
async function startTrial(client, courtCase) {
  if (!courtCase.channelId) return;

  try {
    const channel = await client.channels.fetch(courtCase.channelId);
    if (!channel || !channel.isTextBased()) return;

    const guild = channel.guild;

    // Deny @everyone from sending
    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      SendMessages: false,
      AddReactions: false,
    });

    // Allow each participant to send
    for (const userId of courtCase.participants) {
      try {
        const member = await guild.members.fetch(userId);
        await channel.permissionOverwrites.edit(member, {
          SendMessages: true,
          ViewChannel:  true,
        });
      } catch {
        // Member may have left — skip silently
      }
    }

    const mentions = courtCase.participants.map(id => `<@${id}>`).join(' ') || '';

    await channel.send({
      content: `⚖️ **The trial for Case \`${courtCase.caseId}\` has begun!**\n\nOnly participants may speak during the trial.\n\n${mentions}`,
    });

    console.log(`[Scheduler] Trial started for case ${courtCase.caseId}`);
  } catch (err) {
    console.error(`[Scheduler] Failed to start trial for ${courtCase.caseId}:`, err.message);
  }
}

/**
 * Start the background scheduler that checks for trial timing events.
 * Runs every minute using node-cron.
 * @param {import('discord.js').Client} client
 */
function startScheduler(client) {
  console.log('[Scheduler] Starting case scheduler (every minute)...');

  cron.schedule('* * * * *', async () => {
    try {
      const now = Date.now();

      const cases = await Case.find({
        status:    { $in: ['approved', 'active'] },
        trialTime: { $ne: null },
      });

      for (const courtCase of cases) {
        const diff = courtCase.trialTime - now; // ms until trial

        // 24-hour notification
        if (!courtCase.notifications.sent24h && diff <= 24 * 60 * 60 * 1000 && diff > 23 * 60 * 60 * 1000) {
          await sendCaseNotification(client, courtCase, `⏰ **Reminder:** Trial for **Case ${courtCase.caseId}** starts in **24 hours**.`);
          courtCase.notifications.sent24h = true;
          await courtCase.save();
        }

        // 2-hour notification
        if (!courtCase.notifications.sent2h && diff <= 2 * 60 * 60 * 1000 && diff > 110 * 60 * 1000) {
          await sendCaseNotification(client, courtCase, `⏰ **Reminder:** Trial for **Case ${courtCase.caseId}** starts in **2 hours**.`);
          courtCase.notifications.sent2h = true;
          await courtCase.save();
        }

        // 10-minute notification
        if (!courtCase.notifications.sent10m && diff <= 10 * 60 * 1000 && diff > 0) {
          await sendCaseNotification(client, courtCase, `🔔 **Final Warning:** Trial for **Case ${courtCase.caseId}** starts in **10 minutes**!`);
          courtCase.notifications.sent10m = true;
          await courtCase.save();
        }

        // Trial start
        if (!courtCase.notifications.trialStarted && diff <= 0) {
          await startTrial(client, courtCase);
          courtCase.notifications.trialStarted = true;
          courtCase.status = 'active';
          await courtCase.save();
        }
      }
    } catch (err) {
      console.error('[Scheduler] Error during scheduled check:', err.message);
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = { evaluateRoleApplication, cleanCaseDescription, formalizeVerdict, startScheduler };
