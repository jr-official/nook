# Nook setup

Almost everything is configured on the dashboard (jrofficial.org/nook/dashboard). Railway only holds secrets and the few
settings the bot needs before it can talk to Discord.

## First-time checklist
1. **Developer Portal → Bot:** turn ON *Server Members Intent* and *Message Content Intent*. (Voice States and Emoji intents need no toggle.)
2. **Developer Portal → OAuth2:** add the redirect `<DASHBOARD_PUBLIC_URL>/auth/callback` (for example `https://nook-bot.up.railway.app/auth/callback`, the Railway address) and copy the client secret.
3. **Railway → Variables:** add the required variables below. Redeploy.
4. **Invite Nook** with `https://discord.com/oauth2/authorize?client_id=1386703962798821549` (add `&scope=bot%20applications.commands&permissions=...` to preselect permissions) or from the dashboard ("Add to Discord"). Place its role **above** the members it moderates.
5. **Dashboard:** switch on Logging, Moderation settings, AutoMod, Security, Appeals and Leveling as you like. All are off until you do.
6. **Discord:** run `!setup-tickets` and `!roles-setup` (Administrator only) in the channels where the ticket and role panels should live.

New slash commands can take up to an hour to appear after a deploy (Discord caches global commands).

## Railway variables

**Required**
| Variable | What it is |
|---|---|
| `DISCORD_TOKEN` | the bot token |
| `MONGODB_URI` | the database connection string (database name must stay `junior-bot`) |
| `DISCORD_CLIENT_SECRET` | OAuth2 client secret for dashboard login. **Only ever put this in Railway.** |
| `DASHBOARD_PUBLIC_URL` | this service's public URL, e.g. `https://nook-bot.up.railway.app` |
| `DASHBOARD_ORIGIN` | the website allowed to call the API, e.g. `https://jrofficial.org` |
| `MEDIA_ALLOWED_USER_IDS` | Discord IDs allowed to use the media library (empty = media library off) |

**Optional**
| Variable | Default |
|---|---|
| `DISCORD_CLIENT_ID` | the bot's own application ID (`1386703962798821549`) |
| `DASHBOARD_SITE_URL` | first `DASHBOARD_ORIGIN` |
| `DASHBOARD_INVITE_PERMISSIONS` | a ready-made permission set for the "Add to Discord" link |
| `MEDIA_MAX_FILE_MB`, `MEDIA_MAX_USER_MB`, `MEDIA_MAX_ITEMS`, `MEDIA_MAX_SHARED_MB`, `MEDIA_MAX_SHARED_ITEMS` | 8 / 40 / 100 / 150 / 300 |
| `NODE_ENV=production`, `PORT` | Railway sets these |

**Delete if still set** (replaced by the dashboard): `MOD_LOGS_CHANNEL_ID`, `MEMBER_LOGS_CHANNEL_ID`, `JOINLEAVE_LOGS_CHANNEL_ID`,
`MESSAGE_LOGS_CHANNEL_ID`, `SERVER_LOGS_CHANNEL_ID`, `VOICE_LOGS_CHANNEL_ID`, `LOG_IGNORED_CHANNEL_IDS`, `LOG_EVENTS_ON`, `LOG_EVENTS_OFF`
(Logging page), `WARN_POINT_THRESHOLD`, `WARN_DECAY_DAYS` (Moderation settings), `LEVELING_DEFAULT_ENABLED` (Leveling page), `MEDIA_DEBUG` (debug only).

`TICKET_CHANNEL_ID`, `TICKET_CATEGORY_ID` and `TICKET_LOGS_CHANNEL_ID` have built-in defaults for the Wonders Hangout server.
Leave them unset unless the ticket channels change.

Saved dashboard settings always win. Old variables are only read as starting values.

The Vercel website needs one public variable, `VITE_NOOK_API_URL` (the Railway URL). It is not a secret.

## Permissions for the Nook role
| Permission | Used for |
|---|---|
| Ban Members | `/ban`, `/unban`, ban appeals, anti-raid/anti-nuke bans |
| Kick Members | `/kick`, anti-raid and anti-nuke kicks |
| Moderate Members | mute, warn, AutoMod mutes, mute and warning appeals, raid timeouts |
| Manage Messages | `/purge`, AutoMod deletes, hiding `!sticker` commands |
| Read Message History | purge, tickets, transcripts |
| **View Audit Log** | anti-nuke (finding who did it) |
| Manage Channels + Manage Roles | `/lock`, `/lockdown`, ticket channels |
| Manage Roles | level rewards, reaction roles, anti-nuke role stripping |
| In log, alert and appeals channels | View Channel, Send Messages, Embed Links, Attach Files |

Nook's role must sit above any role it needs to change (members it moderates, level reward roles).

## Where things are configured
| Dashboard page | What it controls |
|---|---|
| Logging | log channels, event switches, ignored channels |
| Moderation → Settings | warning-point alert and decay, automatic escalation, staff roles allowed in locked channels, locked channels |
| AutoMod | spam, links, mentions and blocked-word rules, exceptions |
| Security | anti-raid, new-account filter, anti-nuke limits, trusted people, alert channel |
| Appeals | on/off, review channel, which kinds can be appealed, wait time, intro text |
| Leveling | XP, announcements, role rewards |
| Tickets | browse the server's tickets |
| Stickers | media library (allow-listed users only) |

## Data
MongoDB database `junior-bot`. Do not rename it. Main collections: `modcases`, `warnings`, `modsettings`, `channellocks`, `logsettings`,
`automodsettings`, `securitysettings`, `appeals`, `appealsettings`, `modaliases`, `level_*`, `media_*`. If you recreate the database, settings
and history start empty and media items must be uploaded again.
