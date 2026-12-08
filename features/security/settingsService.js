// features/security/settingsService.js — anti-raid and anti-nuke settings per server (collection `securitysettings`).
// Everything is OFF until switched on from the dashboard. `normalize` validates a whole settings object.
const databaseService = require('../tickets/services/databaseService');

const COLLECTION = 'securitysettings';
const cache = new Map();
const col = () => databaseService.getCollection(COLLECTION);

const RAID_ACTIONS = ['kick', 'ban', 'timeout'];
const NEW_ACTIONS = ['kick', 'ban'];
const NUKE_ACTIONS = ['strip', 'kick', 'ban'];
const NUKE_KINDS = ['channels', 'roles', 'bans', 'kicks'];
const LIMITS = { JOINS: [3, 50], JOIN_SECS: [5, 120], DURATION: [1, 120], ACCOUNT_DAYS: [1, 60], NUKE_COUNT: [2, 20], NUKE_SECS: [5, 120], TRUSTED: 25 };

const defaults = () => ({
    alertChannelId: null,
    raid: {
        enabled: false, joins: 10, seconds: 10, action: 'kick', durationMinutes: 10,
        newAccounts: { enabled: false, days: 3, action: 'kick' }
    },
    nuke: {
        enabled: false, action: 'strip', trusted: [],
        channels: { enabled: true, limit: 3, seconds: 20 },
        roles:    { enabled: true, limit: 3, seconds: 20 },
        bans:     { enabled: true, limit: 4, seconds: 20 },
        kicks:    { enabled: true, limit: 4, seconds: 20 }
    }
});

function get(guildId) {
    const d = defaults(), s = cache.get(guildId);
    if (!s) return d;
    const nuke = { ...d.nuke, ...s.nuke };
    for (const k of NUKE_KINDS) nuke[k] = { ...d.nuke[k], ...(s.nuke?.[k] ?? {}) };
    return { ...d, alertChannelId: s.alertChannelId ?? null, raid: { ...d.raid, ...s.raid, newAccounts: { ...d.raid.newAccounts, ...(s.raid?.newAccounts ?? {}) } }, nuke };
}

async function load() {
    try { for (const d of await col().find({}).toArray()) cache.set(d.guildId, d); }
    catch (e) { console.error('[security] could not load settings:', e.message); }
}

async function save(guildId, value) {
    await col().updateOne({ guildId }, { $set: { guildId, ...value, updatedAt: new Date() } }, { upsert: true });
    cache.set(guildId, { guildId, ...value });
    return get(guildId);
}

const isInt = (v, [min, max]) => Number.isInteger(v) && v >= min && v <= max;
const isSnowflake = v => typeof v === 'string' && /^\d{15,25}$/.test(v);

/** Returns { ok: true, value } or { ok: false, error }. `raw` is a full settings object. */
function normalize(raw) {
    const fail = error => ({ ok: false, error });
    if (!raw || typeof raw !== 'object') return fail('Send the full security settings.');
    const out = { alertChannelId: null };
    if (raw.alertChannelId != null) {
        if (!isSnowflake(raw.alertChannelId)) return fail('Pick a channel for security alerts.');
        out.alertChannelId = raw.alertChannelId;
    }

    const r = raw.raid;
    if (!r || typeof r !== 'object') return fail('Missing anti-raid settings.');
    if (!isInt(r.joins, LIMITS.JOINS)) return fail('Raid: joins must be 3 to 50.');
    if (!isInt(r.seconds, LIMITS.JOIN_SECS)) return fail('Raid: time window must be 5 to 120 seconds.');
    if (!RAID_ACTIONS.includes(r.action)) return fail('Raid: action must be kick, ban or timeout.');
    if (!isInt(r.durationMinutes, LIMITS.DURATION)) return fail('Raid: lockdown length must be 1 to 120 minutes.');
    const na = r.newAccounts;
    if (!na || typeof na !== 'object') return fail('Missing new-account settings.');
    if (!isInt(na.days, LIMITS.ACCOUNT_DAYS)) return fail('New accounts: age must be 1 to 60 days.');
    if (!NEW_ACTIONS.includes(na.action)) return fail('New accounts: action must be kick or ban.');
    out.raid = { enabled: !!r.enabled, joins: r.joins, seconds: r.seconds, action: r.action, durationMinutes: r.durationMinutes,
        newAccounts: { enabled: !!na.enabled, days: na.days, action: na.action } };

    const n = raw.nuke;
    if (!n || typeof n !== 'object') return fail('Missing anti-nuke settings.');
    if (!NUKE_ACTIONS.includes(n.action)) return fail('Anti-nuke: action must be remove roles, kick or ban.');
    const trusted = n.trusted ?? [];
    if (!Array.isArray(trusted) || trusted.length > LIMITS.TRUSTED || !trusted.every(isSnowflake)) return fail(`Trusted people: at most ${LIMITS.TRUSTED} valid Discord IDs.`);
    out.nuke = { enabled: !!n.enabled, action: n.action, trusted: [...new Set(trusted)] };
    for (const k of NUKE_KINDS) {
        const x = n[k];
        if (!x || typeof x !== 'object') return fail(`Missing anti-nuke ${k} settings.`);
        if (!isInt(x.limit, LIMITS.NUKE_COUNT)) return fail(`Anti-nuke ${k}: limit must be 2 to 20.`);
        if (!isInt(x.seconds, LIMITS.NUKE_SECS)) return fail(`Anti-nuke ${k}: time window must be 5 to 120 seconds.`);
        out.nuke[k] = { enabled: !!x.enabled, limit: x.limit, seconds: x.seconds };
    }
    return { ok: true, value: out };
}

module.exports = { get, load, save, defaults, normalize, LIMITS, RAID_ACTIONS, NEW_ACTIONS, NUKE_ACTIONS, NUKE_KINDS };
