// features/automod/automod.js — watches messages and applies the rules set on the dashboard.
// Actions: delete (message only), warn (delete + a real warning, so points and escalation apply), mute (delete + timeout).
// Staff (Manage Messages / Moderate Members / Administrator), the owner, bots and ignored channels/roles are never touched.
const { Events, PermissionFlagsBits: P, EmbedBuilder } = require('discord.js');
const settings = require('./settingsService');
const { findLink, findWord, SpamTracker, stripInvisible } = require('./detectors');
const warningService = require('../moderation/services/warningService');
const escalationService = require('../moderation/services/escalationService');
const { sendDM, logModeration } = require('../moderation/utils/moderationUtils');
const { generateCaseId } = require('../moderation/utils/caseID');

const tracker = new SpamTracker();
const cooldown = new Map();          // guild:user:rule -> time of last punishment (one punishment per burst)
const COOLDOWN_MS = 15000;
const RULE_LABEL = { spam: 'Spam', links: 'Link', mentions: 'Mass mention', words: 'Blocked word' };
const STAFF = P.ManageMessages | P.ModerateMembers | P.Administrator | P.ManageGuild;

function exempt(message, cfg) {
    const m = message.member;
    if (!m || message.author.bot || message.webhookId || message.system) return true;
    if (m.id === message.guild.ownerId || m.permissions.has(STAFF, true)) return true;
    if (cfg.ignoredChannels.includes(message.channelId) || (message.channel.parentId && cfg.ignoredChannels.includes(message.channel.parentId))) return true;
    return m.roles.cache.some(r => cfg.ignoredRoles.includes(r.id));
}

async function deleteMessages(channel, ids) {
    try {
        if (ids.length > 1 && channel.bulkDelete) await channel.bulkDelete(ids, true);
        else await channel.messages.delete(ids[0]);
    } catch { /* already gone or no permission */ }
}

async function notice(channel, user, text) {
    try {
        const m = await channel.send({ content: `⚠️ <@${user.id}>, ${text}`, allowedMentions: { users: [user.id] } });
        setTimeout(() => m.delete().catch(() => {}), 6000).unref?.();
    } catch { /* can't talk here */ }
}

async function punish(message, rule, detail, cfg) {
    const { guild, member, author: user, client } = message;
    const key = `${guild.id}:${user.id}:${rule}`;
    if (Date.now() - (cooldown.get(key) ?? 0) < COOLDOWN_MS) return;
    cooldown.set(key, Date.now());

    const action = cfg[rule].action;
    const label = RULE_LABEL[rule];
    const reason = `AutoMod: ${label.toLowerCase()}${detail ? ` (${detail})` : ''}`;
    const channel = message.channel;

    try {
        if (action === 'delete') {
            await notice(channel, user, `${label === 'Link' ? 'links aren’t allowed here' : label === 'Spam' ? 'please slow down' : label === 'Mass mention' ? 'too many mentions' : 'that word isn’t allowed here'}.`);
            const { send } = require('../logging/config');
            await send(guild, 'mod', new EmbedBuilder().setColor('#f5a623').setTitle('🤖 AutoMod removed a message')
                .addFields({ name: 'User', value: `${user.tag} (${user.id})`, inline: true }, { name: 'Channel', value: `<#${channel.id}>`, inline: true }, { name: 'Rule', value: reason })
                .setTimestamp());
            return;
        }

        if (action === 'warn') {
            const severity = warningService.clampSeverity(cfg.warnSeverity);
            const before = await warningService.getUserPoints(guild.id, user.id);
            const warning = await warningService.addWarning(guild.id, user, client.user, reason, null, false, severity);
            const total = await warningService.getUserWarningCount(guild.id, user.id);
            const points = before + severity;
            let dmSent = false;
            try { await sendDM(user, { type: 'warn', guild: guild.name, reason, moderatorTag: client.user.tag, moderatorId: client.user.id, caseId: warning.caseId }); dmSent = true; } catch { /* DMs closed */ }
            await warningService.markDmSent(warning._id, dmSent).catch(() => {});
            await logModeration(guild, { type: 'warn', caseId: warning.caseId, target: user, moderator: client.user, reason, totalWarnings: total, dmSent, severity, points, threshold: 0, thresholdCrossed: false });
            await notice(channel, user, `${label === 'Link' ? 'links aren’t allowed here' : label === 'Spam' ? 'please stop spamming' : label === 'Mass mention' ? 'too many mentions' : 'that word isn’t allowed here'}. You got a warning.`);
            await escalationService.maybeEscalate(guild, member, user, before, points, warning.caseId, client);
            return;
        }

        // mute
        const ms = cfg.muteMinutes * 60000;
        const caseId = generateCaseId('mute');
        const duration = `${cfg.muteMinutes} minute${cfg.muteMinutes === 1 ? '' : 's'}`;
        const expiresAt = new Date(Date.now() + ms);
        if (!member.moderatable) {
            await notice(channel, user, 'that isn’t allowed here.');
            return;
        }
        let dmSent = false;
        try { await sendDM(user, { type: 'mute', guild: guild.name, reason, duration, expiresAt, moderatorTag: client.user.tag, moderatorId: client.user.id, caseId }); dmSent = true; } catch { /* DMs closed */ }
        await member.timeout(ms, reason);
        await logModeration(guild, { type: 'mute', caseId, target: user, moderator: client.user, reason, duration, expiresAt, dmSent });
        await notice(channel, user, `you were muted for ${duration} (${label.toLowerCase()}).`);
    } catch (e) {
        console.error('[automod] action failed:', e.message);
    }
}

async function check(message, edited) {
    if (!message.guild || !message.author) return;
    const cfg = settings.get(message.guild.id);
    if (!cfg.enabled) return;
    if (message.partial) { try { await message.fetch(); } catch { return; } }
    if (exempt(message, cfg)) return;

    const text = stripInvisible(message.content);

    // Mass mentions
    if (cfg.mentions.enabled) {
        const n = message.mentions.users.filter(u => u.id !== message.author.id && !u.bot).size + message.mentions.roles.size;
        if (n >= cfg.mentions.max) {
            await deleteMessages(message.channel, [message.id]);
            return punish(message, 'mentions', `${n} mentions`, cfg);
        }
    }
    // Links / invites
    if (cfg.links.enabled && text) {
        const hit = findLink(text, cfg.links);
        if (hit) {
            await deleteMessages(message.channel, [message.id]);
            return punish(message, 'links', hit.slice(0, 60), cfg);
        }
    }
    // Blocked words
    if (cfg.words.enabled && cfg.words.list.length && text) {
        const hit = findWord(text, cfg.words.list);
        if (hit) {
            await deleteMessages(message.channel, [message.id]);
            return punish(message, 'words', null, cfg);
        }
    }
    // Spam (only new messages count; edits don't)
    if (cfg.spam.enabled && !edited) {
        const key = text ? text.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200) : null;
        const hit = tracker.push(`${message.guild.id}:${message.author.id}`, { t: Date.now(), key, id: message.id, channelId: message.channelId }, cfg.spam);
        if (hit) {
            const byChannel = new Map();
            for (const e of hit.entries) byChannel.set(e.channelId, [...(byChannel.get(e.channelId) ?? []), e.id]);
            for (const [chId, ids] of byChannel) {
                const ch = message.guild.channels.cache.get(chId);
                if (ch) await deleteMessages(ch, ids);
            }
            return punish(message, 'spam', hit.kind === 'repeat' ? 'repeated message' : `${hit.entries.length} messages in ${cfg.spam.seconds}s`, cfg);
        }
    }
}

module.exports = (client) => {
    settings.load();
    client.on(Events.MessageCreate, m => check(m, false).catch(e => console.error('[automod]', e.message)));
    client.on(Events.MessageUpdate, (_old, m) => check(m, true).catch(e => console.error('[automod]', e.message)));
    setInterval(() => tracker.sweep(Date.now()), 60000).unref?.();
    console.log('🤖 AutoMod initialized');
};
module.exports.check = check;
