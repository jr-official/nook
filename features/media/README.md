# Media library (private stickers / images / GIFs)

Personal libraries for a fixed allow-list of users. Each user's library is private.

## Setup (Railway → Variables)
- `MEDIA_ALLOWED_USER_IDS` – comma-separated Discord user IDs. **Empty = feature disabled.**
- Optional: `MEDIA_MAX_USER_MB` (40), `MEDIA_MAX_FILE_MB` (8), `MEDIA_MAX_ITEMS` (100).
- No new credentials: files are stored in the existing MongoDB (`media_items`, `media_files`).
- The bot needs the **Message Content** privileged intent (already used) and, in servers,
  *Send Messages*, *Attach Files* and (to delete `!sticker_x` commands) *Manage Messages*.

## Use
- `/media` – opens your library (browse, preview, send, rename, delete).
- `/media file:<upload> name:<name> [type:image|gif|sticker]` – add an item. Stickers are resized to fit 320×320.
- `/sticker name:<name>` – same as the prefix command, with autocomplete; also works in DMs with friends
  (needs User Install enabled for the app, see below).
- **Share button:** on any of your own items, **🌐 Share** copies it into the shared library (you can pick the shared name).
- **Shared library:** `/media shared:true` opens it (or adds when combined with `file`/`name`); `!shared_<name>` and
  `/sticker library:shared` send from it. Every allowed user can add and use items; each item shows who added it, and
  only that person can rename/delete it. Quota: `MEDIA_MAX_SHARED_MB` (150) / `MEDIA_MAX_SHARED_ITEMS` (300).
- **Public menu:** `/shared` or `!shared` posts the shared library as a normal (visible-to-everyone) message in the
  chat. Approved users can pick an item to preview/send it (the preview is private to whoever clicked).
- `!sticker_<name>` (also `!gif_<name>`, `!img_<name>`) – sends your item; the command message is deleted
  where Discord allows (servers with Manage Messages; never in DMs).

## Troubleshooting
Set `MEDIA_DEBUG=1` in Railway to log every prefix command the bot sees (DM or server) and why it was ignored.

## Security
Allow-list is enforced in every handler and again in `mediaService` (all queries are scoped by `ownerId`).
Outsiders get an ephemeral "not available" on `/media` and are silently ignored for `!` commands.

Slash commands are registered by the moderation feature in one `commands.set()` call
(`client.extraSlashCommands`), so media must be initialised before moderation in `main.js`.

## Website
Allowed users also get a **Stickers** page at `jrofficial.org/nook/dashboard/stickers`: browse, search, preview,
multi-upload (drag & drop), rename, delete, and copy items to the shared library. It uses the same allow-list,
quotas and storage as the commands. Endpoints (Bearer session, allow-listed users only, own rate limit):
`GET /api/media?scope=personal|shared`, `GET /api/media/:id/file[?thumb=1]`, `POST /api/media/upload?name=&type=&scope=`
(raw image body, one file per request, taken names become `_2`, `_3`…), `PUT /api/media/:id`, `DELETE /api/media/:id`,
`POST /api/media/:id/share`. `GET /api/me` includes `media: true` for allowed users.

## Copy shared → personal
Shared library screens (`/media shared:true`, `/shared` → Browse all) have **📥 Add all to my library**, a multi-select
**📥 Select several…** menu, and **📥 Add to mine** on each shared item. A name already used in your library gets `_2`, `_3`…
The website does the same (Stickers → Shared library; `POST /api/media/copy {ids?}`).
