// features/dashboard/api/appealsApi.js — ban, mute and warn appeals: the public (logged-in user) side and the staff side.
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const appeals = require('../../appeals/appealService');
const caseService = require('../../moderation/services/caseService');
const warningService = require('../../moderation/services/warningService');
const { HttpError } = require('../services/guildAccess');

const bad = m => new HttpError(400, 'invalid', m);
const TEXT = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const asHttp = e => (e?.appealCode ? new HttpError({ not_found: 404, decided: 409, pending: 409, cooldown: 429, disabled: 403, failed: 502 }[e.appealCode] ?? 400, e.appealCode, e.userMessage) : e);
const guard = fn => async c => { try { return await fn(c); } catch (e) { throw asHttp(e); } };

const row = a => ({
    id: String(a._id), userId: a.userId, username: a.username, avatar: a.avatar, type: appeals.typeOf(a), ref: a.ref ?? null, reason: a.reason ?? a.banReason ?? null, answers: a.answers,
    status: a.status, createdAt: a.createdAt, decidedAt: a.decidedAt ?? null, decidedByTag: a.decidedByTag ?? null, note: a.note ?? null
});

// ── user side ────────────────────────────────────────────────────────────────
// GET /api/appeal → everything of this user's that a server (with appeals on) lets them appeal:
// a ban, an active mute, and each active warning. One entry each, with its own pending/cooldown state.
const lastOut = last => (last ? { status: last.status, createdAt: last.createdAt, decidedAt: last.decidedAt ?? null, note: last.note ?? null } : null);

async function entryFor(guild, s, userId, { type, ref = null, reason, present, extra = {} }) {
    const last = await appeals.latestFor(guild.id, userId, type, ref);
    const pending = last?.status === 'pending';
    if (!present && !pending) return null;
    const wait = appeals.nextAllowed(s, last);
    return {
        guildId: guild.id, guildName: guild.name, icon: guild.iconURL?.({ size: 128, extension: 'png' }) ?? null,
        type, ref, active: present, reason: reason ?? last?.reason ?? last?.banReason ?? null, intro: s.intro || null,
        canAppeal: present && !wait, waitUntil: wait && wait !== 'pending' ? wait.toISOString() : null, last: lastOut(last), ...extra
    };
}

const status = guard(async ({ client, session }) => {
    const out = [];
    const uid = session.userId;
    for (const guild of client.guilds.cache.values()) {
        const s = appeals.getSettings(guild.id);
        if (!s.enabled || !s.types.length) continue;
        try {
            if (s.types.includes('ban')) {
                let ban = null;
                try { ban = await guild.bans.fetch({ user: uid, force: true }); } catch { ban = null; }
                out.push(await entryFor(guild, s, uid, { type: 'ban', reason: ban?.reason, present: !!ban }));
            }
            if (s.types.includes('mute')) {
                const m = await guild.members.fetch({ user: uid, force: true }).catch(() => null);
                const until = m?.communicationDisabledUntilTimestamp ?? 0;
                const on = until > Date.now();
                let reason = null;
                if (on) reason = (await caseService.forUser(guild.id, uid, 20).catch(() => [])).find(c => c.type === 'mute')?.reason ?? null;
                out.push(await entryFor(guild, s, uid, { type: 'mute', reason, present: on, extra: on ? { until: new Date(until).toISOString() } : {} }));
            }
            if (s.types.includes('warn')) {
                const ws = await warningService.getUserWarnings(guild.id, uid).catch(() => []);
                for (const w of ws) out.push(await entryFor(guild, s, uid, { type: 'warn', ref: w.caseId, reason: w.reason, present: true, extra: { at: w.createdAt } }));
            }
        } catch (e) { console.error('[appeals] status failed for', guild.id, e.message); }
    }
    return { appeals: out.filter(Boolean), limits: { min: appeals.LIMITS.MIN, max: appeals.LIMITS.MAX } };
});

// POST /api/appeal { guildId, type, ref?, why, unban, extra }
const submit = guard(async ({ client, session, body }) => {
    const guild = client.guilds.cache.get(String(body?.guildId ?? ''));
    const s = guild && appeals.getSettings(guild.id);
    const type = String(body?.type ?? 'ban');
    if (!guild || !s.enabled || !s.types.includes(type)) throw new HttpError(404, 'not_found', 'That server isn’t taking these appeals.');
    const uid = session.userId;
    let target;
    if (type === 'ban') {
        let ban;
        try { ban = await guild.bans.fetch({ user: uid, force: true }); } catch { throw new HttpError(403, 'not_found', 'You aren’t banned from that server.'); }
        target = { type, reason: ban?.reason ?? null };
    } else if (type === 'mute') {
        const m = await guild.members.fetch({ user: uid, force: true }).catch(() => null);
        if (!(m?.communicationDisabledUntilTimestamp > Date.now())) throw new HttpError(403, 'not_found', 'You aren’t muted in that server.');
        const c = (await caseService.forUser(guild.id, uid, 20).catch(() => [])).find(x => x.type === 'mute');
        target = { type, reason: c?.reason ?? null };
    } else {
        const w = (await warningService.getUserWarnings(guild.id, uid).catch(() => [])).find(x => x.caseId === String(body?.ref ?? ''));
        if (!w) throw new HttpError(403, 'not_found', 'That warning isn’t on your record any more.');
        target = { type, ref: w.caseId, reason: w.reason ?? null };
    }
    const user = { id: uid, username: session.username, avatar: session.avatar };
    const doc = await appeals.submit(guild, user, target, body);
    return { ok: true, id: String(doc._id) };
});

// ── staff side ───────────────────────────────────────────────────────────────
const view = async guild => {
    const me = guild.members.me;
    return {
        settings: appeals.getSettings(guild.id),
        channels: [...guild.channels.cache.values()].filter(c => TEXT.has(c.type)).sort((a, b) => a.rawPosition - b.rawPosition)
            .map(c => ({ id: c.id, name: c.name, canSend: !!me && !!c.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) })),
        counts: await appeals.counts(guild.id)
    };
};

const listAppeals = guard(async ({ guild, query }) => {
    const st = ['pending', 'accepted', 'denied', 'all'].includes(query.get('status')) ? query.get('status') : 'pending';
    const page = Math.max(0, parseInt(query.get('page'), 10) || 0);
    const { items, total } = await appeals.list(guild.id, { status: st, page });
    return { ...(await view(guild)), items: items.map(row), total, page, status: st };
});

const putSettings = guard(async ({ guild, body }) => {
    const cur = appeals.getSettings(guild.id);
    const s = { ...cur, ...(body && typeof body === 'object' ? body : {}) };
    if (typeof s.enabled !== 'boolean') throw bad('Turn appeals on or off.');
    if (s.channelId != null && !TEXT.has(guild.channels.cache.get(String(s.channelId))?.type)) throw bad('Pick a text channel from this server.');
    const [lo, hi] = appeals.LIMITS.COOLDOWN_DAYS;
    if (!Number.isInteger(s.cooldownDays) || s.cooldownDays < lo || s.cooldownDays > hi) throw bad(`Wait time must be ${lo} to ${hi} days.`);
    if (!Array.isArray(s.types) || s.types.some(t => !appeals.TYPES.includes(t))) throw bad('Pick which appeals to accept: bans, mutes, warnings.');
    s.types = [...new Set(s.types)];
    if (s.enabled && !s.types.length) throw bad('Pick at least one kind of appeal to accept.');
    s.intro = String(s.intro ?? '').trim();
    if (s.intro.length > appeals.LIMITS.INTRO) throw bad(`The message can be at most ${appeals.LIMITS.INTRO} characters.`);
    if (s.enabled && !s.channelId) throw bad('Pick a channel where appeals are posted before turning appeals on.');
    await appeals.saveSettings(guild.id, { enabled: s.enabled, channelId: s.channelId ?? null, cooldownDays: s.cooldownDays, intro: s.intro, types: s.types });
    return view(guild);
});

// POST /api/guilds/:id/appeals/:appealId/decide { decision: 'accept'|'deny', note? }
const decide = guard(async ({ guild, session, body, params, client }) => {
    if (!['accept', 'deny'].includes(body?.decision)) throw bad('Choose accept or deny.');
    const found = await appeals.get(guild.id, params.caseId);
    if (!found) throw new HttpError(404, 'not_found', 'That appeal no longer exists.');
    const member = await guild.members.fetch(session.userId).catch(() => null);
    if (!member?.permissions.has(appeals.permFor(found))) throw new HttpError(403, 'forbidden', `You need the ${appeals.permNameFor(found)} permission to review this appeal.`);
    const mod = await client.users.fetch(session.userId);
    const a = await appeals.decide(guild, params.caseId, body.decision, mod, body.note);
    return { appeal: row(a) };
});

module.exports = { status, submit, listAppeals, putSettings, decide };
