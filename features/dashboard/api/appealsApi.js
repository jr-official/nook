// features/dashboard/api/appealsApi.js — ban appeals: the public (logged-in user) side and the staff side.
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const appeals = require('../../appeals/appealService');
const { HttpError } = require('../services/guildAccess');

const bad = m => new HttpError(400, 'invalid', m);
const TEXT = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const asHttp = e => (e?.appealCode ? new HttpError({ not_found: 404, decided: 409, pending: 409, cooldown: 429, disabled: 403, failed: 502 }[e.appealCode] ?? 400, e.appealCode, e.userMessage) : e);
const guard = fn => async c => { try { return await fn(c); } catch (e) { throw asHttp(e); } };

const row = a => ({
    id: String(a._id), userId: a.userId, username: a.username, avatar: a.avatar, banReason: a.banReason, answers: a.answers,
    status: a.status, createdAt: a.createdAt, decidedAt: a.decidedAt ?? null, decidedByTag: a.decidedByTag ?? null, note: a.note ?? null
});

// ── user side ────────────────────────────────────────────────────────────────
// GET /api/appeal → every server (with appeals on) that currently has this user banned.
const status = guard(async ({ client, session }) => {
    const out = [];
    for (const guild of client.guilds.cache.values()) {
        const s = appeals.getSettings(guild.id);
        if (!s.enabled) continue;
        let ban = null;
        try { ban = await guild.bans.fetch({ user: session.userId, force: true }); } catch { ban = null; }
        const last = await appeals.latestFor(guild.id, session.userId);
        if (!ban && !(last && last.status === 'pending')) continue;
        const wait = appeals.nextAllowed(s, last);
        out.push({
            guildId: guild.id, guildName: guild.name, icon: guild.iconURL?.({ size: 128, extension: 'png' }) ?? null,
            banned: !!ban, banReason: ban?.reason ?? last?.banReason ?? null, intro: s.intro || null,
            canAppeal: !!ban && !wait, waitUntil: wait && wait !== 'pending' ? wait.toISOString() : null,
            last: last ? { status: last.status, createdAt: last.createdAt, decidedAt: last.decidedAt ?? null, note: last.note ?? null } : null
        });
    }
    return { appeals: out, limits: { min: appeals.LIMITS.MIN, max: appeals.LIMITS.MAX } };
});

// POST /api/appeal { guildId, why, unban, extra }
const submit = guard(async ({ client, session, body }) => {
    const guild = client.guilds.cache.get(String(body?.guildId ?? ''));
    if (!guild || !appeals.getSettings(guild.id).enabled) throw new HttpError(404, 'not_found', 'That server isn’t taking appeals.');
    let ban;
    try { ban = await guild.bans.fetch({ user: session.userId, force: true }); } catch { throw new HttpError(403, 'not_banned', 'You aren’t banned from that server.'); }
    const user = { id: session.userId, username: session.username, avatar: session.avatar };
    const doc = await appeals.submit(guild, user, ban, body);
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
    s.intro = String(s.intro ?? '').trim();
    if (s.intro.length > appeals.LIMITS.INTRO) throw bad(`The message can be at most ${appeals.LIMITS.INTRO} characters.`);
    if (s.enabled && !s.channelId) throw bad('Pick a channel where appeals are posted before turning appeals on.');
    await appeals.saveSettings(guild.id, { enabled: s.enabled, channelId: s.channelId ?? null, cooldownDays: s.cooldownDays, intro: s.intro });
    return view(guild);
});

// POST /api/guilds/:id/appeals/:appealId/decide { decision: 'accept'|'deny', note? }
const decide = guard(async ({ guild, session, body, params, client }) => {
    if (!['accept', 'deny'].includes(body?.decision)) throw bad('Choose accept or deny.');
    const member = await guild.members.fetch(session.userId).catch(() => null);
    if (!member?.permissions.has(PermissionFlagsBits.BanMembers)) throw new HttpError(403, 'forbidden', 'You need the Ban Members permission to review appeals.');
    const mod = await client.users.fetch(session.userId);
    const a = await appeals.decide(guild, params.caseId, body.decision, mod, body.note);
    return { appeal: row(a) };
});

module.exports = { status, submit, listAppeals, putSettings, decide };
