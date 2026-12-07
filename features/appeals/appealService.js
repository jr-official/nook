// features/appeals/appealService.js — ban appeals submitted on the website (jrofficial.org/nook/appeal).
// Collections: `appeals` (one doc per appeal) and `appealsettings` (one per server, cached).
const { ObjectId } = require('mongodb');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const databaseService = require('../tickets/services/databaseService');
const { sendDM, logModeration } = require('../moderation/utils/moderationUtils');
const { generateCaseId } = require('../moderation/utils/caseID');

const LIMITS = { COOLDOWN_DAYS: [0, 90], INTRO: 500, MIN: 20, MAX: 1000, NOTE: 500 };
const appeals = () => databaseService.getCollection('appeals');
const settingsCol = () => databaseService.getCollection('appealsettings');
const cache = new Map();

const defaults = () => ({ enabled: false, channelId: null, cooldownDays: 7, intro: '' });
const getSettings = guildId => ({ ...defaults(), ...(cache.get(guildId) ?? {}) });
async function loadSettings() {
    try { for (const d of await settingsCol().find({}).toArray()) cache.set(d.guildId, d); }
    catch (e) { console.error('[appeals] could not load settings:', e.message); }
}
async function saveSettings(guildId, s) {
    await settingsCol().updateOne({ guildId }, { $set: { guildId, ...s, updatedAt: new Date() } }, { upsert: true });
    cache.set(guildId, { guildId, ...s });
    return getSettings(guildId);
}
async function ensureIndexes() {
    try { await appeals().createIndexes([{ key: { guildId: 1, status: 1, createdAt: -1 } }, { key: { guildId: 1, userId: 1, createdAt: -1 } }]); }
    catch (e) { console.error('[appeals] index error:', e.message); }
}

const toId = v => { try { return new ObjectId(String(v)); } catch { return null; } };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const fail = (code, message) => Object.assign(new Error(message), { appealCode: code, userMessage: message });

async function latestFor(guildId, userId) {
    return (await appeals().find({ guildId, userId }).sort({ createdAt: -1 }).limit(1).toArray())[0] ?? null;
}

/** When may this user submit again? null = now. */
function nextAllowed(settings, last) {
    if (!last) return null;
    if (last.status === 'pending') return 'pending';
    const days = settings.cooldownDays;
    const at = new Date(new Date(last.createdAt).getTime() + days * 86400000);
    return days > 0 && at > new Date() ? at : null;
}

function review(appeal, status) {
    const color = status === 'pending' ? 0xf5a623 : status === 'accepted' ? 0x2ecc71 : 0xed4245;
    const e = new EmbedBuilder().setColor(color).setTitle(`📨 Ban appeal${status === 'pending' ? '' : status === 'accepted' ? ' — accepted' : ' — denied'}`)
        .setDescription(`<@${appeal.userId}> (${appeal.username}, \`${appeal.userId}\`)`)
        .addFields(
            { name: 'Ban reason', value: clip(appeal.banReason || 'No reason recorded', 1000) },
            { name: 'Why were you banned?', value: clip(appeal.answers.why, 1000) },
            { name: 'Why should you be unbanned?', value: clip(appeal.answers.unban, 1000) })
        .setFooter({ text: `Appeal ${appeal._id}` }).setTimestamp(new Date(appeal.createdAt));
    if (appeal.answers.extra) e.addFields({ name: 'Anything else', value: clip(appeal.answers.extra, 1000) });
    if (status !== 'pending') e.addFields({ name: status === 'accepted' ? 'Accepted by' : 'Denied by', value: `${appeal.decidedByTag}${appeal.note ? `\n${clip(appeal.note, 500)}` : ''}` });
    return e;
}
const buttons = id => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`appeal:accept:${id}`).setLabel('Accept and unban').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`appeal:deny:${id}`).setLabel('Deny').setStyle(ButtonStyle.Danger));

/** Validates and stores a new appeal, then posts it for review. `ban` = the guild's ban entry for the user. */
async function submit(guild, user, ban, answers) {
    const s = getSettings(guild.id);
    if (!s.enabled) throw fail('disabled', 'This server isn’t taking appeals right now.');
    const clean = {
        why: String(answers?.why ?? '').trim(), unban: String(answers?.unban ?? '').trim(), extra: String(answers?.extra ?? '').trim()
    };
    for (const [k, label] of [['why', 'Why you were banned'], ['unban', 'Why you should be unbanned']]) {
        if (clean[k].length < LIMITS.MIN) throw fail('invalid', `${label}: write at least ${LIMITS.MIN} characters.`);
    }
    for (const k of Object.keys(clean)) if (clean[k].length > LIMITS.MAX) throw fail('invalid', `Each answer can be at most ${LIMITS.MAX} characters.`);

    const last = await latestFor(guild.id, user.id);
    const wait = nextAllowed(s, last);
    if (wait === 'pending') throw fail('pending', 'You already have an appeal waiting for review.');
    if (wait) throw fail('cooldown', `You can appeal again on ${wait.toUTCString().slice(0, 16)}.`);

    const doc = {
        guildId: guild.id, userId: user.id, username: user.username, avatar: user.avatar ?? null,
        banReason: ban?.reason ?? null, answers: clean, status: 'pending', createdAt: new Date()
    };
    const { insertedId } = await appeals().insertOne(doc);
    doc._id = insertedId;

    const channel = s.channelId ? guild.channels.cache.get(s.channelId) : null;
    if (channel?.isTextBased?.()) {
        try {
            const m = await channel.send({ embeds: [review(doc, 'pending')], components: [buttons(String(insertedId))], allowedMentions: { parse: [] } });
            await appeals().updateOne({ _id: insertedId }, { $set: { messageId: m.id, channelId: channel.id } });
        } catch (e) { console.error('[appeals] could not post the appeal:', e.message); }
    }
    return doc;
}

/** Accept (unban) or deny. Atomic: only a pending appeal can be decided, once. */
async function decide(guild, appealId, decision, moderator, note) {
    const _id = toId(appealId);
    if (!_id) throw fail('not_found', 'That appeal no longer exists.');
    const status = decision === 'accept' ? 'accepted' : 'denied';
    const text = String(note ?? '').trim().slice(0, LIMITS.NOTE);

    const found = await appeals().findOne({ _id, guildId: guild.id });
    if (!found) throw fail('not_found', 'That appeal no longer exists.');
    if (found.status !== 'pending') throw fail('decided', `Already ${found.status} by ${found.decidedByTag}.`);

    if (status === 'accepted') {
        try { await guild.members.unban(found.userId, `Appeal accepted by ${moderator.tag}${text ? `: ${text}` : ''}`); }
        catch (e) { if (e.code !== 10026) throw fail('failed', `Couldn’t unban: ${e.message}`); }   // 10026 = not banned any more
    }
    const res = await appeals().findOneAndUpdate({ _id, status: 'pending' },
        { $set: { status, decidedAt: new Date(), decidedById: moderator.id, decidedByTag: moderator.tag, note: text || null } }, { returnDocument: 'after' });
    const appeal = res?.value ?? res;
    if (!appeal || appeal.status === 'pending') throw fail('decided', 'Someone else just decided this appeal.');

    if (status === 'accepted') {
        const user = await guild.client.users.fetch(found.userId).catch(() => ({ id: found.userId, tag: found.username }));
        const caseId = generateCaseId('unban');
        const reason = `Appeal accepted${text ? `: ${text}` : ''}`;
        let dmSent = false;
        try { await sendDM(user, { type: 'unban', guild: guild.name, reason, moderatorTag: moderator.tag, moderatorId: moderator.id, caseId }); dmSent = true; } catch { /* DMs closed */ }
        await logModeration(guild, { type: 'unban', caseId, target: user, moderator, reason, dmSent });
    }
    await refreshMessage(guild, appeal);
    return appeal;
}

async function refreshMessage(guild, appeal) {
    if (!appeal.messageId || !appeal.channelId) return;
    try {
        const ch = guild.channels.cache.get(appeal.channelId);
        const msg = await ch?.messages.fetch(appeal.messageId);
        await msg?.edit({ embeds: [review(appeal, appeal.status)], components: [] });
    } catch { /* message deleted */ }
}

async function list(guildId, { status = 'pending', page = 0, perPage = 20 } = {}) {
    const filter = { guildId, ...(status === 'all' ? {} : { status }) };
    const [items, total] = await Promise.all([
        appeals().find(filter).sort({ createdAt: -1 }).skip(page * perPage).limit(perPage).toArray(),
        appeals().countDocuments(filter)
    ]);
    return { items, total };
}
async function counts(guildId) {
    const out = { pending: 0, accepted: 0, denied: 0 };
    for (const k of Object.keys(out)) out[k] = await appeals().countDocuments({ guildId, status: k });
    return out;
}

module.exports = { LIMITS, getSettings, loadSettings, saveSettings, ensureIndexes, latestFor, nextAllowed, submit, decide, list, counts, review, ChannelType };
