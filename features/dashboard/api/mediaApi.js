// features/dashboard/api/mediaApi.js
// Website sticker library. Per-USER (not per-server): every handler requires the logged-in
// Discord user to be on MEDIA_ALLOWED_USER_IDS, and mediaService re-checks that and scopes
// every query by the caller's id, so nobody can reach another person's personal items.
const sharp = require('sharp');
const config = require('../../media/config/mediaConfig');
const access = require('../../media/services/accessService');
const mediaService = require('../../media/services/mediaService');
const uploadService = require('../../media/services/uploadService');
const { MediaError, AccessDeniedError } = require('../../media/utils/errors');
const { TYPES, normalizeName } = require('../../media/utils/mediaUtils');
const { HttpError } = require('../services/guildAccess');

const scopeOf = q => (q.get('scope') === 'shared' ? 'shared' : 'personal');
const nameOf = session => String(session.globalName || session.username || 'unknown');

function allow(session) {
    if (!access.isAllowed(session.userId)) throw new HttpError(403, 'forbidden', 'The sticker library isn’t available for your account.');
}

// MediaError / AccessDenied → clean HTTP errors (messages are already user-safe).
function wrap(err) {
    if (err instanceof HttpError) return err;
    if (err instanceof AccessDeniedError) return new HttpError(403, 'forbidden', 'The sticker library isn’t available for your account.');
    if (err instanceof MediaError) {
        const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'FORBIDDEN' ? 403 : err.code === 'NAME_TAKEN' ? 409 : err.code === 'QUOTA' ? 413 : 400;
        return new HttpError(status, err.code.toLowerCase(), err.userMessage);
    }
    return err;
}
const guard = fn => async ctx => { try { return await fn(ctx); } catch (e) { throw wrap(e); } };

const view = (it, userId) => ({
    id: String(it._id), name: it.name, type: it.type, mime: it.mime, size: it.size,
    width: it.width, height: it.height, animated: !!it.animated,
    addedByName: it.addedByName, mine: it.addedById === userId,
    createdAt: it.createdAt
});

const usageOf = async (userId, scope) => {
    const u = await mediaService.getUsage(userId, scope);
    return { count: u.count, bytes: u.bytes, maxCount: u.maxCount, maxBytes: u.maxBytes };
};

const limits = () => ({ maxFileBytes: config.MAX_FILE_BYTES, nameMax: config.NAME_MAX_LENGTH, types: TYPES });

// GET /api/media?scope=personal|shared
const getLibrary = guard(async ({ session, query }) => {
    allow(session);
    const scope = scopeOf(query);
    const items = await mediaService.listAll(session.userId, scope);
    return {
        scope, items: items.map(i => view(i, session.userId)),
        usage: { personal: await usageOf(session.userId, 'personal'), shared: await usageOf(session.userId, 'shared') },
        limits: limits()
    };
});

// GET /api/media/:id/file?scope=&thumb=1  → image bytes (binary; handled by server.js)
async function getFile({ session, query, id }) {
    try {
        allow(session);
        const scope = scopeOf(query);
        const item = await mediaService.getItem(session.userId, id, scope);
        const buf = await mediaService.getFileBuffer(session.userId, item);
        if (query.get('thumb') !== '1') return { buffer: buf, mime: item.mime };
        try {
            const out = await sharp(buf, { limitInputPixels: 50_000_000 })   // first frame only
                .resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 82 }).toBuffer();
            return { buffer: out, mime: 'image/webp' };
        } catch { return { buffer: buf, mime: item.mime }; }
    } catch (e) { throw wrap(e); }
}

// POST /api/media/upload?scope=&name=&type=   body = raw image bytes (one file per request)
// A taken name gets _2, _3, … so bulk uploads never fail on duplicates.
const upload = guard(async ({ session, query, raw }) => {
    allow(session);
    const scope = scopeOf(query);
    const type = TYPES.includes(query.get('type')) ? query.get('type') : 'sticker';
    const first = normalizeName(query.get('name') || 'sticker');
    if (!first.ok) throw new MediaError(first.error);
    if (!raw || !raw.length) throw new MediaError('That file is empty.');

    for (let i = 1; i <= 30; i++) {
        const suffix = i === 1 ? '' : `_${i}`;
        const name = first.name.slice(0, config.NAME_MAX_LENGTH - suffix.length) + suffix;
        try {
            const item = await uploadService.addFromBuffer(session.userId, { buffer: raw, name, type, scope, addedByName: nameOf(session) });
            return { item: view(item, session.userId), renamed: name !== first.name };
        } catch (e) {
            if (!(e instanceof MediaError) || e.code !== 'NAME_TAKEN') throw e;
        }
    }
    throw new MediaError(`Too many items called \`${first.name}\`. Pick another name.`, 'NAME_TAKEN');
});

// PUT /api/media/:id   { name, scope }
const rename = guard(async ({ session, body, id }) => {
    allow(session);
    const scope = body?.scope === 'shared' ? 'shared' : 'personal';
    const item = await mediaService.rename(session.userId, id, body?.name, scope);
    return { item: view(item, session.userId) };
});

// DELETE /api/media/:id?scope=
const remove = guard(async ({ session, query, id }) => {
    allow(session);
    await mediaService.remove(session.userId, id, scopeOf(query));
    return { ok: true };
});

// POST /api/media/:id/share   { name? }   personal → shared (copy)
const share = guard(async ({ session, body, id }) => {
    allow(session);
    const item = await mediaService.shareItem(session.userId, id, body?.name || undefined, nameOf(session));
    return { item: view(item, session.userId) };
});

// POST /api/media/copy   { ids?: string[] }   shared → personal (omit ids = everything). Taken names get _2, _3, …
const copy = guard(async ({ session, body }) => {
    allow(session);
    const ids = Array.isArray(body?.ids) ? body.ids.filter(x => typeof x === 'string').slice(0, 500) : null;
    const res = await mediaService.copySharedToPersonal(session.userId, ids, nameOf(session));
    return {
        added: res.added.map(a => ({ from: a.from, name: a.name })),
        failed: res.failed, stopped: res.stopped, remaining: res.remaining || 0
    };
});

module.exports = { copy, getLibrary, getFile, upload, rename, remove, share, wrap };
