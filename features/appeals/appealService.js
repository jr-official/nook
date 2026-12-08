// features/appeals/appealService.js — ban, mute and warn appeals submitted on the website (jrofficial.org/nook/appeal).
// Collections: `appeals` (one doc per appeal) and `appealsettings` (one per server, cached).
const { ObjectId } = require('mongodb');
const { PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const warningService = require('../moderation/services/warningService');
const databaseService = require('../tickets/services/databaseService');
const { sendDM, logModeration } = require('../moderation/utils/moderationUtils');
const { generateCaseId } = require('../moderation/utils/caseID');

const TYPES = ['ban', 'mute', 'warn'];
const LABEL = { ban: 'Ban', mute: 'Mute', warn: 'Warning' };
const LIMITS = { COOLDOWN_DAYS: [0, 90], INTRO: 500, MIN: 20, MAX: 1000, NOTE: 500 };
const appeals = () => databaseService.getCollection('appeals');
const settingsCol = () => databaseService.getCollection('appealsettings');
const cache = new Map();

const defaults = () => ({ enabled: false, channelId: null, cooldownDays: 7, intro: '', types: [...TYPES] });
const getSettings = guildId => {
    const s = { ...defaults(), ...(cache.get(guildId) ?? {}) };
    s.types = Array.isArray(s.types) ? s.types.filter(t => TYPES.includes(t)) : [...TYPES];
    return s;
};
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

// Latest appeal for one thing (a ban, a mute, or one specific warning). Old docs have no type: they were bans.
async function latestFor(guildId, userId, type = 'ban', ref = null) {
    const filter = { guildId, userId, ...(type === 'ban' ? { $or: [{ type: 'ban' }, { type: { $exists: false } }] } : { type }), ...(ref ? { ref } : {}) };
    return (await appeals().find(filter).sort({ createdAt: -1 }).limit(1).toArray())[0] ?? null;
}

/** When may this user submit again? null = now. */
function nextAllowed(settings, last) {
    if (!last) return null;
    if (last.status === 'pending') return 'pending';
    if (last.status !== 'denied') return null;   // only a denial makes you wait
    const days = settings.cooldownDays;
    const at = new Date(new Date(last.createdAt).getTime() + days * 86400000);
    return days > 0 && at > new Date() ? at : null;
}

const QUESTIONS = {
    ban: { why: 'Why were you banned?', unban: 'Why should you be unbanned?' },
    mute: { why: 'Why were you muted?', unban: 'Why should the mute be lifted?' },
    warn: { why: 'Why were you warned?', unban: 'Why should the warning be removed?' }
};
const typeOf = a => a.type ?? 'ban';
const ACCEPT_LABEL = { ban: 'Accept and unban', mute: 'Accept and unmute', warn: 'Accept and remove warning' };
function review(appeal, status) {
    const t = typeOf(appeal);
    const color = status === 'pending' ? 0xf5a623 : status === 'accepted' ? 0x2ecc71 : 0xed4245;
    const e = new EmbedBuilder().setColor(color).setTitle(`📨 ${LABEL[t]} appeal${status === 'pending' ? '' : status === 'accepted' ? ' — accepted' : ' — denied'}`)
        .setDescription(`<@${appeal.userId}> (${appeal.username}, \`${appeal.userId}\`)`)
        .addFields(
            { name: `${LABEL[t]} reason${appeal.ref ? ` (${appeal.ref})` : ''}`, value: clip(appeal.reason ?? appeal.banReason ?? 'No reason recorded', 1000) },
            { name: QUESTIONS[t].why, value: clip(appeal.answers.why, 1000) },
            { name: QUESTIONS[t].unban, value: clip(appeal.answers.unban, 1000) })
        .setFooter({ text: `Appeal ${appeal._id}` }).setTimestamp(new Date(appeal.createdAt));
    if (appeal.answers.extra) e.addFields({ name: 'Anything else', value: clip(appeal.answers.extra, 1000) });
    if (status !== 'pending') e.addFields({ name: status === 'accepted' ? 'Accepted by' : 'Denied by', value: `${appeal.decidedByTag}${appeal.note ? `\n${clip(appeal.note, 500)}` : ''}` });
    return e;
}
const buttons = (id, t = 'ban') => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`appeal:accept:${id}`).setLabel(ACCEPT_LABEL[t]).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`appeal:deny:${id}`).setLabel('Deny').setStyle(ButtonStyle.Danger));

/** Validates and stores a new appeal, then posts it for review. `target` = { type, ref?, reason } for what is being appealed. */
async function submit(guild, user, target, answers) {
    const s = getSettings(guild.id);
    if (!s.enabled) throw fail('disabled', 'This server isn’t taking appeals right now.');
    if (!TYPES.includes(target?.type) || !s.types.includes(target.type)) throw fail('disabled', `This server isn’t taking ${target?.type ?? ''} appeals.`);
    const type = target.type, ref = type === 'warn' ? String(target.ref ?? '') : null;
    if (type === 'warn' && !ref) throw fail('invalid', 'Choose which warning to appeal.');
    const clean = {
        why: String(answers?.why ?? '').trim(), unban: String(answers?.unban ?? '').trim(), extra: String(answers?.extra ?? '').trim()
    };
    for (const [k, label] of [['why', QUESTIONS[type].why.replace(/\?$/, '')], ['unban', QUESTIONS[type].unban.replace(/\?$/, '')]]) {
        if (clean[k].length < LIMITS.MIN) throw fail('invalid', `${label}: write at least ${LIMITS.MIN} characters.`);
    }
    for (const k of Object.keys(clean)) if (clean[k].length > LIMITS.MAX) throw fail('invalid', `Each answer can be at most ${LIMITS.MAX} characters.`);

    const last = await latestFor(guild.id, user.id, type, ref);
    const wait = nextAllowed(s, last);
    if (wait === 'pending') throw fail('pending', 'You already have an appeal waiting for review.');
    if (wait) throw fail('cooldown', `You can appeal again on ${wait.toUTCString().slice(0, 16)}.`);

    const doc = {
        guildId: guild.id, userId: user.id, username: user.username, avatar: user.avatar ?? null,
        type, ref, reason: target.reason ?? null, answers: clean, status: 'pending', createdAt: new Date()
    };
    const { insertedId } = await appeals().insertOne(doc);
    doc._id = insertedId;

    const channel = s.channelId ? guild.channels.cache.get(s.channelId) : null;
    if (channel?.isTextBased?.()) {
        try {
            const m = await channel.send({ embeds: [review(doc, 'pending')], components: [buttons(String(insertedId), type)], allowedMentions: { parse: [] } });
            await appeals().updateOne({ _id: insertedId }, { $set: { messageId: m.id, channelId: channel.id } });
        } catch (e) { console.error('[appeals] could not post the appeal:', e.message); }
    }
    return doc;
}

/** Staff permission needed to review an appeal of this type. */
const PERM = { ban: PermissionFlagsBits.BanMembers, mute: PermissionFlagsBits.ModerateMembers, warn: PermissionFlagsBits.ModerateMembers };
const PERM_NAME = { ban: 'Ban Members', mute: 'Moderate Members', warn: 'Moderate Members' };
const permFor = a => PERM[typeOf(a)] ?? PERM.ban;
const permNameFor = a => PERM_NAME[typeOf(a)] ?? PERM_NAME.ban;
const DONE = { ban: 'was unbanned', mute: 'was unmuted', warn: 'had the warning removed' };

/** Undo whatever was appealed. Returns { removed } for warnings. */
async function lift(guild, found, moderator, text) {
    const t = typeOf(found);
    const why = `Appeal accepted by ${moderator.tag}${text ? `: ${text}` : ''}`;
    if (t === 'ban') {
        try { await guild.members.unban(found.userId, why); }
        catch (e) { if (e.code !== 10026) throw fail('failed', `Couldn’t unban: ${e.message}`); }   // 10026 = not banned any more
    } else if (t === 'mute') {
        const m = await guild.members.fetch(found.userId).catch(() => null);
        if (m?.communicationDisabledUntilTimestamp && m.communicationDisabledUntilTimestamp > Date.now()) {
            try { await m.timeout(null, why); } catch (e) { throw fail('failed', `Couldn’t remove the mute: ${e.message}`); }
        }
    } else {
        const removed = await warningService.removeByCaseId(guild.id, found.ref, moderator.id);
        return { removed };   // null = it was already gone; still fine to accept
    }
    return {};
}

/** Accept (undo the action) or deny. Only a pending appeal can be decided, once. */
async function decide(guild, appealId, decision, moderator, note) {
    const _id = toId(appealId);
    if (!_id) throw fail('not_found', 'That appeal no longer exists.');
    const status = decision === 'accept' ? 'accepted' : 'denied';
    const text = String(note ?? '').trim().slice(0, LIMITS.NOTE);

    const found = await appeals().findOne({ _id, guildId: guild.id });
    if (!found) throw fail('not_found', 'That appeal no longer exists.');
    if (found.status !== 'pending') throw fail('decided', `Already ${found.status} by ${found.decidedByTag}.`);
    const t = typeOf(found);

    // Claim it first so two reviewers can't both act, then undo the action; give the claim back if that fails.
    const res = await appeals().findOneAndUpdate({ _id, status: 'pending' },
        { $set: { status, decidedAt: new Date(), decidedById: moderator.id, decidedByTag: moderator.tag, note: text || null } }, { returnDocument: 'after' });
    const appeal = res?.value ?? res;
    if (!appeal || appeal.status === 'pending') throw fail('decided', 'Someone else just decided this appeal.');

    let outcome = {};
    if (status === 'accepted') {
        try { outcome = await lift(guild, found, moderator, text); }
        catch (e) {
            await appeals().updateOne({ _id }, { $set: { status: 'pending', decidedAt: null, decidedById: null, decidedByTag: null, note: null } });
            appeal.status = 'pending';
            throw e;
        }
        const user = await guild.client.users.fetch(found.userId).catch(() => ({ id: found.userId, tag: found.username }));
        const reason = `Appeal accepted${text ? `: ${text}` : ''}`;
        const log = { reason, moderator, target: user };
        let dm = { type: t === 'ban' ? 'unban' : t === 'mute' ? 'unmute' : 'warn_remove', guild: guild.name, reason, moderatorTag: moderator.tag, moderatorId: moderator.id };
        if (t === 'warn') {
            const original = outcome.removed?.reason || found.reason || 'No reason recorded';
            const remaining = await warningService.getUserWarningCount(guild.id, found.userId);
            Object.assign(dm, { originalReason: original, remaining, proof: null });
            Object.assign(log, { removedCaseId: found.ref, originalReason: original });
        }
        const caseId = generateCaseId(dm.type);
        let dmSent = false;
        try { await sendDM(user, { ...dm, caseId }); dmSent = true; } catch { /* DMs closed */ }
        await logModeration(guild, { ...log, type: dm.type, caseId, dmSent });
    }
    await refreshMessage(guild, appeal);
    return appeal;
}

const get = (guildId, id) => { const _id = toId(id); return _id ? appeals().findOne({ _id, guildId }) : null; };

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

module.exports = { get, TYPES, LABEL, DONE, permFor, permNameFor, typeOf, LIMITS, getSettings, loadSettings, saveSettings, ensureIndexes, latestFor, nextAllowed, submit, decide, list, counts, review, ChannelType };
