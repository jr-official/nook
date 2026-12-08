// features/dashboard/server.js
// Tiny dependency-free HTTP API (Node's built-in http). Bearer-token auth, strict CORS,
// per-token / per-IP rate limits, 64 KB body cap, JSON errors that never leak internals.
const http = require('http');
const cfg = require('./config/dashboardConfig');
const sessionService = require('./services/sessionService');
const oauth = require('./services/discordOAuth');
const { requireManager, HttpError } = require('./services/guildAccess');
const levelingApi = require('./api/levelingApi');
const publicApi = require('./api/publicApi');
const moderationApi = require('./api/moderationApi');
const loggingApi = require('./api/loggingApi');
const modSettingsApi = require('./api/modSettingsApi');
const automodApi = require('./api/automodApi');
const securityApi = require('./api/securityApi');
const appealsApi = require('./api/appealsApi');
const ticketsApi = require('./api/ticketsApi');
const mediaApi = require('./api/mediaApi');
const mediaAccess = require('../media/services/accessService');
const mediaCfg = require('../media/config/mediaConfig');
const { PermissionFlagsBits } = require('discord.js');

const MANAGE_GUILD = PermissionFlagsBits.ManageGuild;

// ── rate limiting (fixed one-minute windows, in memory) ──────────────────────
const buckets = new Map();
function limited(key, max) {
    const minute = Math.floor(Date.now() / 60000);
    const b = buckets.get(key);
    if (!b || b.minute !== minute) { buckets.set(key, { minute, n: 1 }); return false; }
    return ++b.n > max;
}
setInterval(() => { const m = Math.floor(Date.now() / 60000); for (const [k, b] of buckets) if (b.minute < m) buckets.delete(k); }, 60000).unref?.();

const ip = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';

function send(res, status, data, headers = {}) {
    const body = data === undefined ? '' : JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(body);
}

async function readJson(req) {
    const chunks = []; let size = 0;
    for await (const c of req) {
        size += c.length;
        if (size > cfg.MAX_BODY_BYTES) throw new HttpError(413, 'too_large', 'Request body too large.');
        chunks.push(c);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new HttpError(400, 'invalid_json', 'Body must be valid JSON.'); }
}

// Raw upload body (sticker files), capped at the media file-size limit.
async function readRaw(req, max) {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > max) throw new HttpError(413, 'too_large', 'That file is too large.');
    const chunks = []; let size = 0;
    for await (const c of req) {
        size += c.length;
        if (size > max) throw new HttpError(413, 'too_large', 'That file is too large.');
        chunks.push(c);
    }
    return Buffer.concat(chunks);
}

function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin || !cfg.ORIGINS.includes(origin)) return {};
    return {
        'Access-Control-Allow-Origin': origin, 'Vary': 'Origin',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
        'Access-Control-Max-Age': '600'
    };
}

const redirect = (res, url) => { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }); res.end(); };
const back = (hash) => `${cfg.SITE_URL}/nook/dashboard/callback#${hash}`;

function createServer(client) {
    const ready = () => { if (!client.isReady()) throw new HttpError(503, 'starting', 'The bot is still starting up. Try again in a moment.'); };

    // Route table: [method, regex, handler, needsGuild]
    const guildRoutes = [
        ['GET',  /^\/api\/guilds\/(\d+)$/,                          levelingApi.getGuild],
        ['PUT',  /^\/api\/guilds\/(\d+)\/leveling$/,                levelingApi.putSettings],
        ['GET',  /^\/api\/guilds\/(\d+)\/leveling\/leaderboard$/,   levelingApi.getLeaderboard],
        ['GET',  /^\/api\/guilds\/(\d+)\/leveling\/members\/(\d+)$/, levelingApi.getMember],
        ['POST', /^\/api\/guilds\/(\d+)\/leveling\/xp$/,            levelingApi.postXp],
        ['POST', /^\/api\/guilds\/(\d+)\/leveling\/ladder$/,        levelingApi.postLadder],
        ['GET',  /^\/api\/guilds\/(\d+)\/moderation$/,              moderationApi.getModeration],
        ['GET',  /^\/api\/guilds\/(\d+)\/moderation\/warnings$/,     moderationApi.listWarnings],
        ['GET',  /^\/api\/guilds\/(\d+)\/moderation\/cases$/,        moderationApi.listCases],
        ['DELETE', /^\/api\/guilds\/(\d+)\/moderation\/warnings\/([A-Za-z0-9-]{1,32})$/, moderationApi.removeWarning],
        ['GET',  /^\/api\/guilds\/(\d+)\/moderation\/settings$/,     modSettingsApi.getModSettings],
        ['PUT',  /^\/api\/guilds\/(\d+)\/moderation\/settings$/,     modSettingsApi.putModSettings],
        ['GET',  /^\/api\/guilds\/(\d+)\/automod$/,                  automodApi.getAutomod],
        ['PUT',  /^\/api\/guilds\/(\d+)\/automod$/,                  automodApi.putAutomod],
        ['GET',  /^\/api\/guilds\/(\d+)\/security$/,                 securityApi.getSecurity],
        ['PUT',  /^\/api\/guilds\/(\d+)\/security$/,                 securityApi.putSecurity],
        ['POST', /^\/api\/guilds\/(\d+)\/security\/raid\/end$/,       securityApi.endRaid],
        ['GET',  /^\/api\/guilds\/(\d+)\/appeals$/,                  appealsApi.listAppeals],
        ['PUT',  /^\/api\/guilds\/(\d+)\/appeals\/settings$/,         appealsApi.putSettings],
        ['POST', /^\/api\/guilds\/(\d+)\/appeals\/([a-f0-9]{24})\/decide$/, appealsApi.decide],
        ['GET',  /^\/api\/guilds\/(\d+)\/logging$/,                  loggingApi.getLogging],
        ['PUT',  /^\/api\/guilds\/(\d+)\/logging$/,                  loggingApi.putLogging],
        ['GET',  /^\/api\/guilds\/(\d+)\/tickets$/,                 ticketsApi.getTickets],
        ['GET',  /^\/api\/guilds\/(\d+)\/tickets\/list$/,            ticketsApi.listTickets]
    ];

    async function handle(req, res) {
        const url = new URL(req.url, 'http://x');
        const path = url.pathname.replace(/\/+$/, '') || '/';
        const cors = corsHeaders(req);

        if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
        if (path === '/health' || path === '/') return send(res, 200, { ok: true }, cors);

        // ── OAuth ────────────────────────────────────────────────────────────
        if (path === '/auth/login' && req.method === 'GET') {
            if (limited(`auth:${ip(req)}`, cfg.RATE.AUTH_PER_MIN)) throw new HttpError(429, 'rate_limited', 'Too many attempts.');
            ready();
            return redirect(res, oauth.authUrl(client, await sessionService.createState()));
        }
        if (path === '/auth/callback' && req.method === 'GET') {
            if (limited(`auth:${ip(req)}`, cfg.RATE.AUTH_PER_MIN)) return redirect(res, back('error=rate_limited'));
            const code = url.searchParams.get('code'), state = url.searchParams.get('state');
            if (url.searchParams.get('error')) return redirect(res, back('error=denied'));
            if (!code || !(await sessionService.consumeState(state))) return redirect(res, back('error=bad_state'));
            try {
                ready();
                const accessToken = await oauth.exchange(client, code);
                const { user, guilds } = await oauth.fetchIdentity(accessToken);
                oauth.revoke(client, accessToken);
                const mine = guilds.map(g => ({
                    id: g.id, name: g.name, icon: g.icon, owner: !!g.owner,
                    manage: !!g.owner || (BigInt(g.permissions || 0) & BigInt(MANAGE_GUILD)) !== 0n
                })).filter(g => g.manage).map(({ manage, ...g }) => g);
                const token = await sessionService.createSession(user, mine);
                return redirect(res, back(`token=${encodeURIComponent(token)}`));
            } catch (err) {
                console.error('❌ [dashboard] login failed:', err.message);
                return redirect(res, back('error=login_failed'));
            }
        }

        // ── public config ────────────────────────────────────────────────────
        if (path === '/api/config' && req.method === 'GET') {
            ready();
            const id = oauth.clientId(client);
            const invite = `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot%20applications.commands&permissions=${cfg.INVITE_PERMISSIONS}`;
            const avatarUrl = client.user ? client.user.displayAvatarURL({ size: 256, extension: 'png' }) : null;
            return send(res, 200, { clientId: id, inviteUrl: invite, avatarUrl }, { ...cors, 'Cache-Control': 'public, max-age=300' });
        }

        // ── public leaderboards (opt-in per server, read-only, no login) ─────
        const pub = path.match(/^\/api\/public\/leaderboard\/([a-z0-9-]{1,40})$/);
        if (pub && req.method === 'GET') {
            if (limited(`pub:${ip(req)}`, 60)) throw new HttpError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
            ready();
            return send(res, 200, await publicApi.getLeaderboard({ client, key: pub[1], query: url.searchParams }), { ...cors, 'Cache-Control': 'public, max-age=30' });
        }

        // ── everything below needs a session ────────────────────────────────
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const session = await sessionService.getSession(token);
        if (!session) throw new HttpError(401, 'unauthorized', 'Please log in again.');
        // Sticker pages load many thumbnails and bulk uploads, so they get their own, larger bucket.
        const isMedia = path === '/api/media' || path.startsWith('/api/media/');
        if (limited(`${isMedia ? 'med' : 'tok'}:${session.tokenHash}`, isMedia ? 900 : cfg.RATE.API_PER_MIN)) throw new HttpError(429, 'rate_limited', 'Slow down a little.');

        if (path === '/auth/logout' && req.method === 'POST') { await sessionService.deleteSession(token); return send(res, 200, { ok: true }, cors); }

        if (path === '/api/me' && req.method === 'GET') {
            ready();
            return send(res, 200, {
                user: { id: session.userId, username: session.username, globalName: session.globalName, avatar: session.avatar },
                guilds: session.guilds.map(g => ({ ...g, botIn: client.guilds.cache.has(g.id) })),
                media: mediaAccess.isAllowed(session.userId),
                expiresAt: session.expireAt
            }, cors);
        }

        // ── sticker library (per user, allow-listed) ────────────────────────
        if (isMedia) {
            const q = url.searchParams;
            const ctx = { client, session, query: q };
            if (path === '/api/media' && req.method === 'GET') return send(res, 200, await mediaApi.getLibrary(ctx), cors);
            if (path === '/api/media/upload' && req.method === 'POST') {
                if (!mediaAccess.isAllowed(session.userId)) throw new HttpError(403, 'forbidden', 'The sticker library isn’t available for your account.');
                return send(res, 200, await mediaApi.upload({ ...ctx, raw: await readRaw(req, mediaCfg.MAX_FILE_BYTES) }), cors);
            }
            if (path === '/api/media/copy' && req.method === 'POST') return send(res, 200, await mediaApi.copy({ ...ctx, body: await readJson(req) }), cors);
            const m = path.match(/^\/api\/media\/([a-f0-9]{24})(\/file|\/share)?$/i);
            if (m) {
                const id = m[1];
                if (m[2] === '/file' && req.method === 'GET') {
                    const f = await mediaApi.getFile({ ...ctx, id });
                    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': f.buffer.length, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', ...cors });
                    return res.end(f.buffer);
                }
                if (m[2] === '/share' && req.method === 'POST') return send(res, 200, await mediaApi.share({ ...ctx, id, body: await readJson(req) }), cors);
                if (!m[2] && req.method === 'PUT') return send(res, 200, await mediaApi.rename({ ...ctx, id, body: await readJson(req) }), cors);
                if (!m[2] && req.method === 'DELETE') return send(res, 200, await mediaApi.remove({ ...ctx, id }), cors);
            }
            throw new HttpError(404, 'not_found', 'No such endpoint.');
        }

        // ── ban appeals (the logged-in user's own; no server permissions needed) ──
        if (path === '/api/appeal') {
            ready();
            if (req.method === 'GET') return send(res, 200, await appealsApi.status({ client, session }), cors);
            if (req.method === 'POST') return send(res, 200, await appealsApi.submit({ client, session, body: await readJson(req) }), cors);
            throw new HttpError(405, 'method', 'Use GET or POST.');
        }

        for (const [method, re, fn] of guildRoutes) {
            const m = path.match(re);
            if (!m || method !== req.method) continue;
            ready();
            const guild = await requireManager(client, session, m[1]);
            const body = method === 'PUT' || method === 'POST' ? await readJson(req) : undefined;
            const result = await fn({ client, session, guild, body, query: url.searchParams, params: { userId: m[2], caseId: m[2] } });
            return send(res, 200, result, cors);
        }
        throw new HttpError(404, 'not_found', 'No such endpoint.');
    }

    return http.createServer((req, res) => {
        handle(req, res).catch(err => {
            const cors = corsHeaders(req);
            if (err instanceof HttpError) return send(res, err.status, { error: err.code, message: err.message }, cors);
            console.error('❌ [dashboard] Unhandled error:', err);
            send(res, 500, { error: 'server_error', message: 'Something went wrong.' }, cors);
        });
    });
}

module.exports = { createServer };
