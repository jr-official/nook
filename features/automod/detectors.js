// features/automod/detectors.js — pure text checks (no Discord objects) so they can be tested on their own.

const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|discord\.io|dsc\.gg|invite\.gg)\/[a-z0-9-]+/i;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|gg|co|me|xyz|tv|info|ly|link|app|dev|cc|ru|top|site|online|club|shop|store)(?:\/[^\s<>()]*)?\b/gi;
// Always fine in "all links" mode: Discord's own CDN and the GIF pickers.
const BUILT_IN_ALLOWED = ['cdn.discordapp.com', 'media.discordapp.net', 'tenor.com', 'giphy.com'];

const stripInvisible = s => String(s ?? '').replace(/[​-‍⁠﻿]/g, '');

function hostOf(url) {
    const m = String(url).replace(/^https?:\/\//i, '').replace(/^www\./i, '').match(/^[^/?#:\s]+/);
    return m ? m[0].toLowerCase() : '';
}
const hostAllowed = (host, allowed) => allowed.some(a => host === a || host.endsWith('.' + a));

/** Returns the first offending link/invite, or null. */
function findLink(text, { mode, allowed = [] }) {
    const t = stripInvisible(text);
    const ok = [...allowed, ...(mode === 'all' ? BUILT_IN_ALLOWED : [])];
    const inv = t.match(INVITE);
    if (inv && !hostAllowed(hostOf(inv[0]), ok)) return inv[0];
    if (mode !== 'all') return null;
    for (const m of t.matchAll(URL_RE)) {
        const host = hostOf(m[0]);
        if (host && !hostAllowed(host, ok)) return m[0];
    }
    return null;
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word (or whole-phrase) match, case-insensitive. Returns the matched word or null. */
function findWord(text, list) {
    const t = ' ' + stripInvisible(text).toLowerCase().replace(/\s+/g, ' ') + ' ';
    for (const w of list) {
        if (new RegExp(`(?<![a-z0-9])${esc(w)}(?![a-z0-9])`, 'i').test(t)) return w;
    }
    return null;
}

/** Per-user rolling window for the spam rule. entries: { t, key, id, channelId } */
class SpamTracker {
    constructor() { this.users = new Map(); }
    /** Records a message and says whether it trips the burst or repeat limit. Returns { kind, ids } or null. */
    push(userKey, { t, key, id, channelId }, { messages, seconds, duplicates }) {
        const win = seconds * 1000;
        const list = (this.users.get(userKey) ?? []).filter(e => t - e.t <= Math.max(win, 30000));
        list.push({ t, key, id, channelId });
        this.users.set(userKey, list);

        const burst = list.filter(e => t - e.t <= win);
        if (burst.length >= messages) { this.users.delete(userKey); return { kind: 'burst', entries: burst }; }
        const same = key ? list.filter(e => e.key === key && t - e.t <= 30000) : [];
        if (same.length >= duplicates) { this.users.delete(userKey); return { kind: 'repeat', entries: same }; }
        return null;
    }
    sweep(now) { for (const [k, l] of this.users) if (!l.length || now - l[l.length - 1].t > 60000) this.users.delete(k); }
}

module.exports = { findLink, findWord, SpamTracker, BUILT_IN_ALLOWED, stripInvisible };
