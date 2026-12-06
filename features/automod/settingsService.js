// features/automod/settingsService.js — AutoMod rules per server, saved from the dashboard (collection `automodsettings`).
// Everything is OFF until switched on. `normalize` validates a whole settings object and is used by the API.
const databaseService = require('../tickets/services/databaseService');

const COLLECTION = 'automodsettings';
const cache = new Map();
const col = () => databaseService.getCollection(COLLECTION);

const ACTIONS = ['delete', 'warn', 'mute'];
const LIMITS = { SPAM_MSGS: [3, 20], SPAM_SECS: [2, 30], DUPES: [2, 10], MENTIONS: [2, 50], MUTE_MIN: [1, 1440], SEVERITY: [0, 3],
    WORDS: 100, WORD_LEN: 32, DOMAINS: 50, IGNORED: 50 };

const defaults = () => ({
    enabled: false,
    muteMinutes: 10,        // used by rules whose action is "mute"
    warnSeverity: 1,        // points per automatic warning (0-3)
    ignoredChannels: [],
    ignoredRoles: [],
    spam:     { enabled: false, messages: 5, seconds: 5, duplicates: 3, action: 'warn' },
    links:    { enabled: false, mode: 'invites', allowed: [], action: 'warn' },
    mentions: { enabled: false, max: 5, action: 'warn' },
    words:    { enabled: false, list: [], action: 'delete' }
});

function get(guildId) {
    const d = defaults(), s = cache.get(guildId);
    if (!s) return d;
    return { ...d, ...s, spam: { ...d.spam, ...s.spam }, links: { ...d.links, ...s.links }, mentions: { ...d.mentions, ...s.mentions }, words: { ...d.words, ...s.words } };
}

async function load() {
    try { for (const d of await col().find({}).toArray()) cache.set(d.guildId, d); }
    catch (e) { console.error('[automod] could not load settings:', e.message); }
}

async function save(guildId, value) {
    await col().updateOne({ guildId }, { $set: { guildId, ...value, updatedAt: new Date() } }, { upsert: true });
    cache.set(guildId, { guildId, ...value });
    return get(guildId);
}

// ── validation ────────────────────────────────────────────────────────────────
const isInt = (v, [min, max]) => Number.isInteger(v) && v >= min && v <= max;
const isSnowflake = v => typeof v === 'string' && /^\d{15,25}$/.test(v);
const cleanDomain = d => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

/** Returns { ok: true, value } or { ok: false, error }. `raw` is a full settings object. */
function normalize(raw) {
    const d = defaults();
    const fail = error => ({ ok: false, error });
    if (!raw || typeof raw !== 'object') return fail('Send the full AutoMod settings.');
    const out = { enabled: !!raw.enabled };

    out.muteMinutes = raw.muteMinutes ?? d.muteMinutes;
    if (!isInt(out.muteMinutes, LIMITS.MUTE_MIN)) return fail('Mute length must be 1 to 1440 minutes.');
    out.warnSeverity = raw.warnSeverity ?? d.warnSeverity;
    if (!isInt(out.warnSeverity, LIMITS.SEVERITY)) return fail('Warning points must be 0 to 3.');

    for (const key of ['ignoredChannels', 'ignoredRoles']) {
        const v = raw[key] ?? [];
        if (!Array.isArray(v) || v.length > LIMITS.IGNORED || !v.every(isSnowflake)) return fail(`Pick at most ${LIMITS.IGNORED} ${key === 'ignoredChannels' ? 'channels' : 'roles'}.`);
        out[key] = [...new Set(v)];
    }

    const rule = (name, label) => {
        const r = raw[name];
        if (!r || typeof r !== 'object') return fail(`Missing ${label} settings.`);
        if (!ACTIONS.includes(r.action)) return fail(`${label}: action must be delete, warn or mute.`);
        return { ok: true, r };
    };

    let x = rule('spam', 'Spam'); if (!x.ok) return x;
    const s = x.r;
    if (!isInt(s.messages, LIMITS.SPAM_MSGS)) return fail('Spam: messages must be 3 to 20.');
    if (!isInt(s.seconds, LIMITS.SPAM_SECS)) return fail('Spam: seconds must be 2 to 30.');
    if (!isInt(s.duplicates, LIMITS.DUPES)) return fail('Spam: repeated messages must be 2 to 10.');
    out.spam = { enabled: !!s.enabled, messages: s.messages, seconds: s.seconds, duplicates: s.duplicates, action: s.action };

    x = rule('links', 'Links'); if (!x.ok) return x;
    const l = x.r;
    if (!['all', 'invites'].includes(l.mode)) return fail('Links: choose all links or invites only.');
    if (!Array.isArray(l.allowed ?? []) || (l.allowed ?? []).length > LIMITS.DOMAINS) return fail(`Links: at most ${LIMITS.DOMAINS} allowed sites.`);
    const allowed = [...new Set((l.allowed ?? []).map(cleanDomain).filter(Boolean))];
    if (!allowed.every(a => /^[a-z0-9.-]{3,100}$/.test(a) && a.includes('.'))) return fail('Links: allowed sites must look like example.com.');
    out.links = { enabled: !!l.enabled, mode: l.mode, allowed, action: l.action };

    x = rule('mentions', 'Mentions'); if (!x.ok) return x;
    if (!isInt(x.r.max, LIMITS.MENTIONS)) return fail('Mentions: limit must be 2 to 50.');
    out.mentions = { enabled: !!x.r.enabled, max: x.r.max, action: x.r.action };

    x = rule('words', 'Blocked words'); if (!x.ok) return x;
    const list = x.r.list ?? [];
    if (!Array.isArray(list) || list.length > LIMITS.WORDS) return fail(`Blocked words: at most ${LIMITS.WORDS}.`);
    const words = [...new Set(list.map(w => String(w).trim().toLowerCase()).filter(Boolean))];
    if (words.some(w => w.length > LIMITS.WORD_LEN)) return fail(`Blocked words: each can be at most ${LIMITS.WORD_LEN} characters.`);
    out.words = { enabled: !!x.r.enabled, list: words, action: x.r.action };

    return { ok: true, value: out };
}

module.exports = { get, load, save, defaults, normalize, LIMITS, ACTIONS };
