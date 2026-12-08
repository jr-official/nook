// features/dashboard/api/securityApi.js — anti-raid and anti-nuke settings.
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const security = require('../../security/settingsService');
const raid = require('../../security/raid');
const { HttpError } = require('../services/guildAccess');

const TEXT = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);

function view(guild) {
    const me = guild.members.me;
    const channels = [...guild.channels.cache.values()].filter(c => TEXT.has(c.type)).sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
        .map(c => ({ id: c.id, name: c.name, canSend: !!me && !!c.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) }));
    const has = p => !!me?.permissions.has(p);
    return {
        settings: security.get(guild.id), channels, limits: security.LIMITS, raid: raid.status(guild.id),
        perms: { kick: has(P.KickMembers), ban: has(P.BanMembers), timeout: has(P.ModerateMembers), auditLog: has(P.ViewAuditLog), manageRoles: has(P.ManageRoles) }
    };
}

const getSecurity = async ({ guild }) => view(guild);

// Body: any part of the settings; omitted parts keep their saved values.
async function putSecurity({ guild, body }) {
    if (!body || typeof body !== 'object') throw new HttpError(400, 'invalid', 'Send the security settings.');
    const cur = security.get(guild.id);
    const merged = { ...cur, ...body, raid: { ...cur.raid, ...(body.raid ?? {}), newAccounts: { ...cur.raid.newAccounts, ...(body.raid?.newAccounts ?? {}) } },
        nuke: { ...cur.nuke, ...(body.nuke ?? {}) } };
    for (const k of security.NUKE_KINDS) merged.nuke[k] = { ...cur.nuke[k], ...(body.nuke?.[k] ?? {}) };
    const res = security.normalize(merged);
    if (!res.ok) throw new HttpError(400, 'invalid', res.error);
    if (res.value.alertChannelId && !TEXT.has(guild.channels.cache.get(res.value.alertChannelId)?.type)) throw new HttpError(400, 'invalid', 'Pick a text channel from this server for alerts.');
    await security.save(guild.id, res.value);
    return view(guild);
}

async function endRaid({ guild }) { raid.manualEnd(guild); return view(guild); }

module.exports = { getSecurity, putSecurity, endRaid };
