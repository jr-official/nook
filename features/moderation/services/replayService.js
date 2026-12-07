// features/moderation/services/replayService.js — "repeat the last command with other users" (/rp, !rp)
// and saved shortcuts (aliases). Replays go through the normal command handlers, so permission checks,
// role hierarchy and logging are exactly the same as typing the command again.
const databaseService = require('../../tickets/services/databaseService');

const REPLAYABLE = ['ban', 'kick', 'mute', 'unmute', 'unban', 'warn'];
const RESERVED = new Set([...REPLAYABLE, 'warns', 'case', 'purge', 'purgeuntil', 'lock', 'unlock', 'lockdown', 'unlockdown', 'alias', 'run', 'rp', 'help']);
const MAX_ALIASES = 25;
const NAME_RE = /^[a-z][a-z0-9_-]{0,19}$/;
const col = () => databaseService.getCollection('modaliases');

// ── last command per moderator (in memory: a restart simply forgets it) ───────
const last = new Map();
const key = (guildId, userId) => `${guildId}:${userId}`;

/** spec: { name, sub, opts }  — structured, from a slash command / alias.  Or { name, args } — raw prefix command. */
const remember = (guildId, userId, rec) => { last.set(key(guildId, userId), { ...rec, at: Date.now() }); if (last.size > 2000) last.delete(last.keys().next().value); };
const recall = (guildId, userId) => last.get(key(guildId, userId)) ?? null;

function recordSlash(interaction, command) {
    if (!REPLAYABLE.includes(command.name) || !interaction.guildId) return;
    const data = interaction.options?.data ?? [];
    const sub = data[0]?.type === 1 ? data[0].name : null;
    const list = sub ? data[0].options ?? [] : data;
    const opts = {};
    for (const o of list) if ([3, 4, 5, 10].includes(o.type)) opts[o.name] = o.value;
    if (typeof opts.user !== 'string') return;
    remember(interaction.guildId, interaction.user.id, { kind: 'slash', name: command.name, sub, opts });
}
function recordPrefix(message, command, args) {
    if (!REPLAYABLE.includes(command.name) || !message.guild || !args.length) return;
    remember(message.guild.id, message.author.id, { kind: 'prefix', name: command.name, args: [...args] });
}

// Replace the leading run of user tokens (mentions / ids) — or the first word — with new users.
const USER_TOKEN = /^(<@!?\d+>|\d{15,20})$/;
function swapUsers(args, users) {
    let i = 0;
    while (i < args.length && USER_TOKEN.test(args[i])) i++;
    return [users, ...args.slice(i || 1)];
}

// ── adapters ──────────────────────────────────────────────────────────────────
function optionsFor(spec, users) {
    const opts = { ...spec.opts, user: users };
    const get = (n, t) => (typeof opts[n] === t ? opts[n] : null);
    const nothing = () => null;
    const list = Object.entries(opts).map(([name, value]) => ({ name, value, type: typeof value === 'string' ? 3 : typeof value === 'boolean' ? 5 : 4 }));
    return {
        data: spec.sub ? [{ type: 1, name: spec.sub, options: list }] : list, getString: n => get(n, 'string'), getBoolean: n => get(n, 'boolean'), getInteger: n => get(n, 'number'), getNumber: n => get(n, 'number'),
        getSubcommand: () => spec.sub, getSubcommandGroup: nothing, getAttachment: nothing, getUser: nothing, getMember: nothing, getChannel: nothing, getRole: nothing
    };
}

/** A real slash interaction that behaves as if the replayed command was typed. */
function proxyInteraction(interaction, spec, users) {
    const options = optionsFor(spec, users);
    return new Proxy(interaction, {
        get(t, k) {
            if (k === 'options') return options;
            if (k === 'commandName') return spec.name;
            const v = t[k];
            return typeof v === 'function' ? v.bind(t) : v;
        }
    });
}

/** Lets slash-style command code run from a chat message (!run, !rp, !<alias>). */
function messageInteraction(message, spec, users) {
    let deferred = false, replied = false, sent = null;
    const clean = p => { const o = typeof p === 'string' ? { content: p } : { ...p }; delete o.flags; delete o.ephemeral; return o; };
    const reply = async p => { sent = await message.reply(clean(p)); replied = true; return sent; };
    return {
        commandName: spec.name, guild: message.guild, guildId: message.guild.id, member: message.member, user: message.author,
        client: message.client, channel: message.channel, channelId: message.channelId, options: optionsFor(spec, users),
        get deferred() { return deferred; }, get replied() { return replied; },
        isChatInputCommand: () => true,
        deferReply: async () => { deferred = true; message.channel.sendTyping?.().catch(() => {}); },
        reply, editReply: async p => (sent ? sent.edit(clean(p)) : reply(p)),
        followUp: async p => message.channel.send(clean(p)),
        deleteReply: async () => { await sent?.delete().catch(() => {}); }
    };
}

// ── aliases ───────────────────────────────────────────────────────────────────
const aliases = new Map();   // guildId -> Map(name -> doc)
async function loadAliases() {
    try { for (const d of await col().find({}).toArray()) { if (!aliases.has(d.guildId)) aliases.set(d.guildId, new Map()); aliases.get(d.guildId).set(d.name, d); } }
    catch (e) { console.error('[aliases] could not load:', e.message); }
}
const getAlias = (guildId, name) => aliases.get(guildId)?.get(String(name).toLowerCase()) ?? null;
const listAliases = guildId => [...(aliases.get(guildId)?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name));

/** "reason=\"Spamming\" severity=1" → { reason: 'Spamming', severity: '1' } */
function parsePairs(text) {
    const out = {};
    for (const m of String(text ?? '').matchAll(/([a-z_]+)=("([^"]*)"|\S+)/gi)) out[m[1].toLowerCase()] = m[3] ?? m[2];
    return out;
}

function specFor(commands, commandName, pairs) {
    const cmd = commands.get(commandName);
    if (!cmd || !REPLAYABLE.includes(commandName)) return { error: `Aliases can use: ${REPLAYABLE.join(', ')}.` };
    const json = cmd.slashCommand.toJSON();
    const sub = json.options.find(o => o.type === 1 && o.name === 'add') ? 'add' : null;
    const defs = sub ? json.options.find(o => o.name === 'add').options : json.options;
    const opts = {};
    for (const [k, raw] of Object.entries(pairs)) {
        const def = defs.find(d => d.name === k);
        if (!def || k === 'user' || def.type === 11) return { error: `\`${k}\` isn’t an option you can save for /${commandName}. Options: ${defs.filter(d => d.name !== 'user' && d.type !== 11).map(d => d.name).join(', ')}.` };
        if (def.type === 4) { const n = Number(raw); if (!Number.isInteger(n)) return { error: `\`${k}\` must be a whole number.` }; opts[k] = n; }
        else if (def.type === 5) { if (!/^(true|false)$/i.test(raw)) return { error: `\`${k}\` must be true or false.` }; opts[k] = raw.toLowerCase() === 'true'; }
        else opts[k] = raw;
    }
    const missing = defs.filter(d => d.required && d.name !== 'user' && !(d.name in opts)).map(d => d.name);
    if (missing.length) return { error: `/${commandName} also needs: ${missing.join(', ')}. Example: \`${missing.map(m => `${m}=...`).join(' ')}\`` };
    return { spec: { name: commandName, sub, opts } };
}

async function addAlias(guildId, name, spec, by) {
    name = String(name).toLowerCase();
    if (!NAME_RE.test(name)) return { error: 'Alias names use lowercase letters, numbers, _ and -, starting with a letter (max 20).' };
    if (RESERVED.has(name) || /^(sticker|shared)_/.test(name)) return { error: `\`${name}\` is already a command name.` };
    const mine = aliases.get(guildId) ?? new Map();
    if (!mine.has(name) && mine.size >= MAX_ALIASES) return { error: `You can have up to ${MAX_ALIASES} aliases. Remove one first.` };
    const doc = { guildId, name, command: spec.name, sub: spec.sub, opts: spec.opts, createdBy: by, createdAt: new Date() };
    await col().updateOne({ guildId, name }, { $set: doc }, { upsert: true });
    mine.set(name, doc); aliases.set(guildId, mine);
    return { doc };
}
async function removeAlias(guildId, name) {
    name = String(name).toLowerCase();
    if (!aliases.get(guildId)?.has(name)) return false;
    await col().deleteOne({ guildId, name });
    aliases.get(guildId).delete(name);
    return true;
}

const describe = a => `\`${a.name}\` → /${a.command}${a.sub ? ` ${a.sub}` : ''} ${Object.entries(a.opts).map(([k, v]) => `${k}=${typeof v === 'string' && /\s/.test(v) ? `"${v}"` : v}`).join(' ')}`.trim();

module.exports = { REPLAYABLE, MAX_ALIASES, recordSlash, recordPrefix, recall, remember, swapUsers, proxyInteraction, messageInteraction,
    loadAliases, getAlias, listAliases, parsePairs, specFor, addAlias, removeAlias, describe };
