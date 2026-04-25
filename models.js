/**
 * models.js — All Mongoose schemas and models
 *
 * Exports: Case, Panel, RoleConfig
 */

const { Schema, model } = require('mongoose');

// ── Case ──────────────────────────────────────────────────────────────────────

const caseSchema = new Schema({
  caseId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },

  title: {
    type: String,
    required: true,
    trim: true,
  },

  // Raw description from the filer
  description: {
    type: String,
    required: true,
  },

  // AI-cleaned version of the description
  cleanedDescription: {
    type: String,
    default: null,
  },

  // Discord user ID of the person who filed the case
  filedBy: {
    type: String,
    required: true,
  },

  // Discord user ID of the accused party
  accusedId: {
    type: String,
    default: null,
  },

  evidence: {
    type: String,
    default: null,
  },

  expectedDecision: {
    type: String,
    default: null,
  },

  additionalNotes: {
    type: String,
    default: null,
  },

  // Guild where the case was filed
  guildId: {
    type: String,
    required: true,
  },

  // Discord user IDs of participants who joined
  participants: {
    type: [String],
    default: [],
  },

  // Case status lifecycle
  status: {
    type: String,
    enum: ['pending_review', 'approved', 'rejected', 'active', 'completed', 'retrial'],
    default: 'pending_review',
  },

  // Scheduled trial time (Unix timestamp ms)
  trialTime: {
    type: Number,
    default: null,
  },

  // Join deadline — 1 hour before trial
  joinDeadline: {
    type: Number,
    default: null,
  },

  // Notification flags to avoid duplicate pings
  notifications: {
    sent24h:      { type: Boolean, default: false },
    sent2h:       { type: Boolean, default: false },
    sent10m:      { type: Boolean, default: false },
    trialStarted: { type: Boolean, default: false },
  },

  // Discord channel ID created for this case
  channelId: {
    type: String,
    default: null,
  },

  // Message ID of the join panel embed
  joinPanelMessageId: {
    type: String,
    default: null,
  },

  // Message ID of the admin review embed
  reviewMessageId: {
    type: String,
    default: null,
  },

  // Verdict text (raw from admin)
  verdict: {
    type: String,
    default: null,
  },

  // AI-polished verdict
  formalVerdict: {
    type: String,
    default: null,
  },

  // For retrials: reference to the parent case ID
  parentCase: {
    type: String,
    default: null,
  },

  // Retrial counter (e.g. R1, R2)
  retrialCount: {
    type: Number,
    default: 0,
  },

}, { timestamps: true });

const Case = model('Case', caseSchema);

// ── Panel ─────────────────────────────────────────────────────────────────────

const panelSchema = new Schema({
  guildId: {
    type: String,
    required: true,
    index: true,
  },

  // 'roles' | 'case' | 'join' | 'verdict'
  type: {
    type: String,
    required: true,
    enum: ['roles', 'case', 'join', 'verdict'],
  },

  // Discord message ID of the persistent panel
  messageId: {
    type: String,
    required: true,
  },

  // Discord channel ID where the panel lives
  channelId: {
    type: String,
    required: true,
  },

  // For case-specific panels (join, verdict), store the caseId
  caseId: {
    type: String,
    default: null,
  },

  // Whether this panel is still active
  active: {
    type: Boolean,
    default: true,
  },

}, { timestamps: true });

panelSchema.index({ guildId: 1, type: 1 });

const Panel = model('Panel', panelSchema);

// ── RoleConfig ────────────────────────────────────────────────────────────────

const roleConfigSchema = new Schema({
  guildId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },

  // Role IDs assigned via /setup roles
  judgeRoleId:    { type: String, default: null },
  lawyerRoleId:   { type: String, default: null },
  juryRoleId:     { type: String, default: null },
  audienceRoleId: { type: String, default: null },

  // Temporary role given to trial participants
  participantRoleId: { type: String, default: null },

  // Admin/moderation channels
  caseReviewChannelId:   { type: String, default: null },
  courtResultsChannelId: { type: String, default: null },

  // Interview questions per role
  judgeQuestions: {
    type: [String],
    default: [
      'What is your experience with legal or dispute resolution systems?',
      'How would you handle a biased argument in a case you are judging?',
      'Describe a situation where you had to make a difficult impartial decision.',
      'What qualities do you believe make a fair judge?',
    ],
  },

  lawyerQuestions: {
    type: [String],
    default: [
      'What experience do you have with argumentation or debate?',
      'How would you approach defending a client whose actions you personally disagree with?',
      'Describe your understanding of evidence and how you would present it.',
      'What makes a compelling legal argument?',
    ],
  },

  juryQuestions: {
    type: [String],
    default: [
      'Can you commit to remaining impartial throughout a trial?',
      'How do you evaluate conflicting pieces of evidence?',
      'What would you do if you disagreed with the majority opinion in a jury?',
      'Why do you want to serve as a juror in this court?',
    ],
  },

}, { timestamps: true });

const RoleConfig = model('RoleConfig', roleConfigSchema);

// ─────────────────────────────────────────────────────────────────────────────

module.exports = { Case, Panel, RoleConfig };
