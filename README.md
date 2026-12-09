# Nook

Nook is a Discord bot for moderation, community tools and a web dashboard. It is built for the Wonders Hangout server and
runs on Railway with MongoDB. Most settings live on the dashboard at **jrofficial.org/nook/dashboard**, not in code.

| | |
|---|---|
| Stack | Node 22, discord.js v14, MongoDB (database `junior-bot`), sharp, @napi-rs/canvas |
| Hosting | Railway (bot and dashboard API), Vercel (website) |
| Prefix | `!` (every moderation command also exists as a slash command) |
| Website repo | `Wonders0FFICIAL/jr-website` |

## Features

### Moderation
Ban, kick, mute (timeout), unmute, unban and warn, one or many people at once, with reasons, proof (link or file) and
optional DMs to the person. Every action gets a **case ID** (for example `BAN-A3X9KQ`) and a log entry. Warnings carry
points (0–3) that add up, can decay over time, alert staff at a threshold and can trigger **automatic escalation**
(for example a mute at 3 points). `/purge` and `/purgeuntil` clear messages. `/lock`, `/unlock`, `/lockdown` and
`/unlockdown` stop people talking in one channel or every public channel. See [MODERATION.md](MODERATION.md) and [COMMANDS.md](COMMANDS.md).

### Shortcuts
`/alias` saves a named shortcut for a moderation command with its options (for example `spam` = warn for "Spamming", 1 point).
`/run` or `!spam @a @b` runs it on several people. `/rp` repeats your last moderation command on new people.

### AutoMod
Rules for spam, links and invites, mass mentions and blocked words. Each rule can delete, delete and warn, or delete and
mute. Staff, bots, ignored channels and ignored roles are never touched. Everything is off until switched on.

### Appeals
Banned, muted or warned people appeal on the website (`jrofficial.org/nook/appeal`) after logging in with Discord. Staff
get the appeal in a private channel with Accept and Deny buttons, or review it on the dashboard. Accepting unbans, lifts the
mute or removes the warning. Appeals are never handled by tickets.

### Security
**Anti-raid:** a burst of joins turns on raid mode; newcomers (and the burst) are kicked, banned or timed out. Optionally
blocks accounts younger than a set age. **Anti-nuke:** limits on channels or roles deleted and members banned or kicked in a time
window; whoever goes over loses their roles or is kicked or banned, and staff get an alert.

### Logging
Moderation, member, join/leave, message, server and voice logs, each with its own channel and per-event switches.

### Leveling
XP for chatting, levels, role rewards, rank cards and weekly/monthly leaderboards. `/rank`, `/level`, `/leaderboard`,
`/level-config`. See [features/leveling/README.md](features/leveling/README.md).

### Tickets
A ticket panel (`!setup-tickets`, a dropdown) with types Partnership, Moderation and Information. Private channels per ticket, staff
controls, transcripts, and automatic clean-up of old tickets.

### Reaction roles
`!roles-setup` posts role menus (location, interest and ping roles) that members pick from dropdowns.

### Media library (allow-listed users)
Private and shared libraries of stickers, images and GIFs, sent with `!sticker_name` or `/sticker`. Managed from Discord
or the website Stickers page. See [features/media/README.md](features/media/README.md).

### Dashboard
Log in with Discord, pick a server you manage and edit settings for Leveling, Moderation, AutoMod, Security, Appeals,
Tickets (view) and Logging. Details in [features/dashboard/README.md](features/dashboard/README.md).

## Quick start
1. Create the bot in the Discord Developer Portal (Nook's application ID is `1386703962798821549`), turn on **Server Members Intent** and **Message Content Intent**.
2. Add the Railway variables listed in [SETUP.md](SETUP.md) and deploy.
3. Invite Nook with [this link](https://discord.com/oauth2/authorize?client_id=1386703962798821549) or the dashboard's "Add to Discord" button, and give its role the permissions in [SETUP.md](SETUP.md).
4. Open the dashboard and switch on the features you want.

Running locally: `npm install`, create `.env` with the required variables, then `npm start`.

## Docs
| File | What is in it |
|---|---|
| [SETUP.md](SETUP.md) | Variables, intents, permissions, first-time checklist |
| [COMMANDS.md](COMMANDS.md) | Every command, who can use it, options |
| [MODERATION.md](MODERATION.md) | Moderation, AutoMod, Appeals, Security, Shortcuts in depth |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Things that go wrong and how to fix them |
| `features/leveling/README.md` | Leveling internals and data |
| `features/media/README.md` | Media library |
| `features/dashboard/README.md` | Dashboard API |

## Project layout
```
main.js                      starts the client, connects MongoDB, loads features
features/
  moderation/                commands, warnings, cases, escalation, shortcuts
  automod/                   message rules
  appeals/                   ban, mute and warning appeals
  security/                  anti-raid, anti-nuke
  logging/                   log channels and events
  leveling/                  XP, ranks, leaderboards
  tickets/  roles/  media/   tickets, reaction roles, media library
  dashboard/                 the HTTP API the website talks to
```
Each feature is a function that takes the client. `main.js` connects the database first, then starts the features.

## License
See `license.txt`.
