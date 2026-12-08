// features/security/raid.js — anti-raid: a burst of joins puts the server in "raid mode" for a while;
// everyone who joins during it (and the burst itself) gets the chosen action. Optionally blocks very new accounts.
// Raid mode lives in memory: a restart ends it. Nook needs Kick / Ban / Moderate Members for the chosen action.
const { EmbedBuilder } = require('discord.js');
const settings = require('./settingsService');

const joins = new Map();    // guildId -> [{ id, at }]
const active = new Map();   // guildId -> { until, timer, count }

const status = guildId => { const a = active.get(guildId); return a && a.until > Date.now() ? { active: true, until: new Date(a.until).toISOString(), count: a.count } : { active: false, until: null, count: 0 }; };

async function alert(guild, cfg, title, lines, color) {
    const ch = cfg.alertChannelId ? guild.channels.cache.get(cfg.alertChannelId) : null;
    if (!ch?.isTextBased?.()) return;
    await ch.send({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(lines.join('\n')).setTimestamp()], allowedMentions: { parse: [] } }).catch(() => {});
}

async function act(guild, member, action, why, minutes) {
    try {
        if (action === 'kick') await member.kick(why);
        else if (action === 'ban') await guild.members.ban(member.id, { reason: why });
        else await member.timeout(minutes * 60000, why);
        return true;
    } catch { return false; }
}

function endRaid(guild, cfg) {
    const a = active.get(guild.id);
    if (!a) return;
    clearTimeout(a.timer); active.delete(guild.id);
    alert(guild, cfg, '✅ Raid mode ended', [`${a.count} member${a.count === 1 ? '' : 's'} were handled during this raid.`], 0x2ecc71);
}

async function startRaid(guild, cfg, burst) {
    const until = Date.now() + cfg.raid.durationMinutes * 60000;
    const a = { until, count: 0, timer: null };
    a.timer = setTimeout(() => endRaid(guild, settings.get(guild.id)), cfg.raid.durationMinutes * 60000); a.timer.unref?.();
    active.set(guild.id, a);
    let done = 0;
    for (const j of burst) {
        const m = guild.members.cache.get(j.id);
        if (m && await act(guild, m, cfg.raid.action, 'Anti-raid: join burst', cfg.raid.durationMinutes)) done++;
    }
    a.count += done;
    await alert(guild, cfg, '🚨 Raid mode on', [
        `${burst.length} members joined within ${cfg.raid.seconds} seconds.`,
        `Action: **${cfg.raid.action}** for everyone who joins in the next ${cfg.raid.durationMinutes} minutes. Handled so far: ${done}.`,
        'End it early from Dashboard → Security.'], 0xed4245);
}

/** Called for every new member. Returns nothing; all effects are side effects. */
async function onJoin(member) {
    const guild = member.guild, cfg = settings.get(guild.id);
    if (!cfg.raid.enabled) return;
    const r = cfg.raid;

    const a = active.get(guild.id);
    if (a && a.until > Date.now()) {
        if (await act(guild, member, r.action, 'Anti-raid: raid mode is on', r.durationMinutes)) a.count++;
        return;
    }
    if (a) endRaid(guild, cfg);

    if (r.newAccounts.enabled && !member.user.bot) {
        const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
        if (ageDays < r.newAccounts.days && await act(guild, member, r.newAccounts.action, `Anti-raid: account is only ${Math.floor(ageDays)} day(s) old`, 0)) {
            await alert(guild, cfg, 'New account blocked', [`<@${member.id}> (${member.user.tag}) — account created <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>. Action: **${r.newAccounts.action}**.`], 0xf5a623);
            return;
        }
    }

    const now = Date.now();
    const list = (joins.get(guild.id) ?? []).filter(j => now - j.at <= r.seconds * 1000);
    list.push({ id: member.id, at: now });
    joins.set(guild.id, list);
    if (list.length >= r.joins) { joins.delete(guild.id); await startRaid(guild, cfg, list); }
}

/** Staff pressed "End raid mode". */
function manualEnd(guild) { const was = status(guild.id).active; endRaid(guild, settings.get(guild.id)); return was; }

module.exports = { onJoin, status, manualEnd, _active: active, _joins: joins };
