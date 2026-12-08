// features/security/nuke.js — anti-nuke: when one person (or bot) deletes channels/roles or bans/kicks people faster than the
// limits set on the dashboard, Nook punishes them (remove roles / kick / ban) and posts an alert. It reads the audit log, so Nook
// needs View Audit Log. The server owner, Nook itself and "trusted people" are never touched. Deleted things are NOT restored.
const { Events, AuditLogEvent: A, PermissionFlagsBits: P, EmbedBuilder } = require('discord.js');
const settings = require('./settingsService');
const { logModeration } = require('../moderation/utils/moderationUtils');
const { generateCaseId } = require('../moderation/utils/caseID');

const AUDIT = { channels: A.ChannelDelete, roles: A.RoleDelete, bans: A.MemberBanAdd, kicks: A.MemberKick };
const LABEL = { channels: 'channels deleted', roles: 'roles deleted', bans: 'members banned', kicks: 'members kicked' };
const FRESH_MS = 8000;        // an audit entry older than this isn't the action we just saw

const hits = new Map();       // guild:user:kind -> [timestamps]
const punished = new Map();   // guild:user -> time (one punishment per burst)

/** Records one action; true when this actor just went over the limit. */
function record(key, limit, seconds, now = Date.now()) {
    const list = (hits.get(key) ?? []).filter(t => now - t <= seconds * 1000);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 120000) hits.delete(k);
    return list.length >= limit;
}

async function whoDid(guild, kind, targetId, tries = 2) {
    for (let i = 0; i < tries; i++) {
        try {
            const logs = await guild.fetchAuditLogs({ type: AUDIT[kind], limit: 5 });
            const e = logs.entries.find(x => x.targetId === targetId && Date.now() - x.createdTimestamp <= FRESH_MS);
            if (e) return e.executor ?? null;
        } catch { return null; }
        if (i < tries - 1) await new Promise(r => setTimeout(r, 1200));   // the audit entry can land a moment late
    }
    return null;
}

async function punish(guild, cfg, executor, kind, count) {
    const key = `${guild.id}:${executor.id}`;
    if (Date.now() - (punished.get(key) ?? 0) < 60000) return;
    punished.set(key, Date.now());
    const member = await guild.members.fetch(executor.id).catch(() => null);
    const why = `Anti-nuke: too many ${LABEL[kind]}`;
    let result = 'Could not act (check that Nook’s role is above theirs and has the permissions)';
    try {
        if (cfg.nuke.action === 'ban') { await guild.members.ban(executor.id, { reason: why }); result = 'Banned'; }
        else if (cfg.nuke.action === 'kick' && member) { await member.kick(why); result = 'Kicked'; }
        else if (member) {
            const me = guild.members.me;
            const strip = member.roles.cache.filter(r => r.id !== guild.id && !r.managed && me && r.position < me.roles.highest.position);
            await member.roles.remove([...strip.keys()], why);
            // a bot with its own managed role can't be stripped; kick it instead
            if (member.user.bot && member.roles.cache.some(r => r.id !== guild.id)) { await member.kick(why); result = 'Kicked (bot)'; }
            else result = `Removed ${strip.size} role${strip.size === 1 ? '' : 's'}`;
        }
    } catch (e) { result += `: ${e.message}`; }

    const ch = cfg.alertChannelId ? guild.channels.cache.get(cfg.alertChannelId) : null;
    if (ch?.isTextBased?.()) {
        await ch.send({ embeds: [new EmbedBuilder().setColor(0xed4245).setTitle('🛡️ Anti-nuke triggered')
            .setDescription(`<@${executor.id}> (${executor.tag ?? executor.username}, \`${executor.id}\`)\n**${count}** ${LABEL[kind]} within ${cfg.nuke[kind].seconds} seconds.\nResult: **${result}**`).setTimestamp()],
        allowedMentions: { parse: [] } }).catch(() => {});
    }
    if (['Banned', 'Kicked'].some(w => result.startsWith(w))) {
        const type = result.startsWith('Banned') ? 'ban' : 'kick';
        try { await logModeration(guild, { type, caseId: generateCaseId(type), target: executor, moderator: guild.client.user, reason: why, dmSent: false }); } catch { /* log channel missing */ }
    }
}

async function handle(guild, kind, targetId) {
    const cfg = settings.get(guild.id);
    if (!cfg.nuke.enabled || !cfg.nuke[kind].enabled) return;
    const executor = await whoDid(guild, kind, targetId);
    if (!executor || executor.id === guild.client.user.id || executor.id === guild.ownerId || cfg.nuke.trusted.includes(executor.id)) return;
    const k = cfg.nuke[kind];
    const key = `${guild.id}:${executor.id}:${kind}`;
    if (record(key, k.limit, k.seconds)) await punish(guild, cfg, executor, kind, hits.get(key).length);
}

function init(client) {
    client.on(Events.ChannelDelete, c => { if (c.guild) handle(c.guild, 'channels', c.id).catch(e => console.error('[nuke]', e.message)); });
    client.on(Events.GuildRoleDelete, r => handle(r.guild, 'roles', r.id).catch(e => console.error('[nuke]', e.message)));
    client.on(Events.GuildBanAdd, b => handle(b.guild, 'bans', b.user.id).catch(e => console.error('[nuke]', e.message)));
    client.on(Events.GuildMemberRemove, m => handle(m.guild, 'kicks', m.id).catch(e => console.error('[nuke]', e.message)));
}

module.exports = { init, record, handle, _hits: hits, _punished: punished };
