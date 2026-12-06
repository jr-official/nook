// features/dashboard/api/automodApi.js — AutoMod settings (spam, links, mentions, blocked words).
const { ChannelType } = require('discord.js');
const automod = require('../../automod/settingsService');
const { HttpError } = require('../services/guildAccess');

const KINDS = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildCategory]);

function view(guild) {
    const channels = [...guild.channels.cache.values()].filter(c => KINDS.has(c.type))
        .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
        .map(c => ({ id: c.id, name: c.name, kind: c.type === ChannelType.GuildCategory ? 'category' : c.type === ChannelType.GuildForum ? 'forum' : [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(c.type) ? 'voice' : 'text' }));
    const roles = [...guild.roles.cache.values()].filter(r => r.id !== guild.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map(r => ({ id: r.id, name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null }));
    return { settings: automod.get(guild.id), channels, roles, limits: automod.LIMITS };
}

async function getAutomod({ guild }) { return view(guild); }

// Body: any part of the settings; omitted rules keep their saved values.
async function putAutomod({ guild, body }) {
    if (!body || typeof body !== 'object') throw new HttpError(400, 'invalid', 'Send the AutoMod settings.');
    const cur = automod.get(guild.id);
    const merged = { ...cur, ...body };
    for (const k of ['spam', 'links', 'mentions', 'words']) merged[k] = { ...cur[k], ...(body[k] && typeof body[k] === 'object' ? body[k] : {}) };
    const res = automod.normalize(merged);
    if (!res.ok) throw new HttpError(400, 'invalid', res.error);
    if (res.value.ignoredChannels.some(id => !guild.channels.cache.has(id))) throw new HttpError(400, 'invalid', 'One of the ignored channels no longer exists.');
    if (res.value.ignoredRoles.some(id => !guild.roles.cache.has(id))) throw new HttpError(400, 'invalid', 'One of the ignored roles no longer exists.');
    await automod.save(guild.id, res.value);
    return view(guild);
}

module.exports = { getAutomod, putAutomod };
