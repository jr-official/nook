# Commands

Slash commands work everywhere Nook is. Prefix commands start with `!`. Slash commands can take up to an hour to show up after a deploy.
Nook also checks your permission before running any moderation command, so a command you can't use simply tells you why.

Time lengths use `10m`, `1h`, `1d`, `1w`. Where a command takes several people, give mentions or IDs separated by spaces.

## Moderation
| Command | Permission | What it does |
|---|---|---|
| `/ban user reason [duration] [soft] [purge_days] [hack] [dm] [proof_url] [proof_file]` | Ban Members | Ban one or more people. `duration` makes it temporary. `soft` bans then unbans to clear messages. `purge_days` deletes 0–7 days of messages. `hack` bans someone who isn't in the server. |
| `/unban user [reason] [dm]` | Ban Members | Unban by ID or username. |
| `/kick user reason [dm] [proof_url] [proof_file]` | Kick Members | Remove people from the server. |
| `/mute user duration reason [dm] [proof_…]` | Moderate Members | Timeout people, up to 28 days. |
| `/unmute user [reason] [dm] [proof_…]` | Moderate Members | Remove a timeout. |
| `/warn add user reason [severity] [dm] [proof_…]` | Moderate Members | Warn people. `severity` is 0–3 points. |
| `/warn remove user` | Moderate Members | Pick and remove one of a member's warnings. |
| `/warns view [user]` | Moderate Members | A member's active warnings, or the server leaderboard if you leave user blank. |
| `/case view id` | Moderate Members | Show one case, for example `BAN-A3X9KQ`. |
| `/case history user` | Moderate Members | Every case for a member. |

Prefix forms: `!ban <user> <reason> [--soft] [--hack] [--no-dm] [--purge=<days>] [--duration=<time>] [--proof=<url>]`,
`!kick <user> <reason>`, `!mute <user> <duration> <reason> [--no-dm] [--proof=<url>]`, `!unmute`, `!unban`, `!warn`, `!warns`, `!case <id>`.
Example: `!ban @user spam --soft --purge=7 --duration=1d`.

## Messages and channels
| Command | Permission | What it does |
|---|---|---|
| `/purge count` or `!purge <1-500>` | Manage Messages | Delete the latest messages in this channel. |
| `/purgeuntil message_link` or `!purgeuntil <link>` | Manage Messages | Delete everything from a message (inclusive) up to now. |
| `/lock [channel] [reason] [duration]` | Manage Channels | Stop members sending messages. `duration` unlocks automatically. |
| `/unlock [channel]` | Manage Channels | Let people talk again. |
| `/lockdown confirm:true [reason]` | Manage Channels | Lock every public text channel (for raids). |
| `/unlockdown` | Manage Channels | Undo `/lockdown`. |

Staff roles chosen in Moderation → Settings can still talk in locked channels.

## Shortcuts
| Command | Permission | What it does |
|---|---|---|
| `/alias add name command options` | Manage Server | Save a shortcut, e.g. `name:spam command:warn options:reason="Spamming" severity=1`. |
| `/alias list`, `/alias remove name` | Manage Server | See or delete shortcuts (up to 25). |
| `/run alias users` or `!<alias> <users>` | Moderate Members | Run a shortcut on people. The usual permission for the underlying command still applies. |
| `/rp users` or `!rp <users>` | Moderate Members | Repeat your previous ban, kick, mute, unmute, unban or warn on other people. Forgotten on restart. |

Shortcuts work with ban, kick, mute, unmute, unban and warn. Names are lowercase, start with a letter, up to 20 characters, and can't reuse a command name.

## Leveling
| Command | Who | What it does |
|---|---|---|
| `/rank [member]` | everyone | Rank card image. |
| `/level progress [member]` | everyone | Level and XP progress, private to you. |
| `/level rewards` | everyone | Role rewards and which you have unlocked. |
| `/leaderboard [period]` | everyone | All-time, weekly or monthly leaderboard. |
| `/level-config` | Manage Server | Settings panel: XP, announcements, ignored places, role rewards, manual XP. |

## Media library (allow-listed users only)
| Command | What it does |
|---|---|
| `/media` | Open your library: browse, preview, send, rename, delete, share. |
| `/media file name [type]` | Add an item (`image`, `gif` or `sticker`). |
| `/media shared:true` | Open the shared library (also works with `file` and `name` to add to it). |
| `/sticker name [library]` | Send one of your items (or from `shared`). Works in DMs with friends if User Install is on. |
| `/shared` or `!shared` | Post the shared library as a menu everyone in the channel can see. |
| `!sticker_<name>`, `!gif_<name>`, `!img_<name>` | Send your item. Nook deletes your command where Discord allows. |
| `!shared_<name>` | Send an item from the shared library. |

## Setup commands (messages)
| Message | Permission | What it does |
|---|---|---|
| `!setup-tickets` | Administrator | Post the ticket panel (a dropdown to choose Partnership, Moderation or Information) in the current channel. |
| `!roles-setup` | Administrator | Post the role menus (location, interest, ping). Older panels are cleaned up. |

## Tickets
The panel dropdown offers **Partnership**, **Moderation** and **Information**. Choosing one opens a private channel for you and the Staff role (the role must be named `Staff`).
- Each person can have up to 3 open tickets and must wait 30 seconds between new ones.
- Inside a ticket: **Close Ticket** (the opener or staff), then confirm with **Yes, Close** or **Cancel**.
- After closing, staff get **Transcript** (sends an HTML transcript to the logs channel), **Open** (reopen) and **Delete** (removes the channel after 10 seconds).
- Closed or idle tickets are cleaned up automatically (about 48 hours), and unanswered ones get a warning first.

## Role menus
`!roles-setup` posts three menus. **Location** (pick one): Global, North America, South America, Europe, Asia, Africa, Australia. **Interests** (pick any): Programming, AI & ML, Art & Design, Writing, Gaming, Chill.
**Pings** (pick any): Announcements, JR. News, Events, Collabs, Challenges. Run it again to replace the old panels. The roles must exist and be below Nook's role.

## Buttons and menus
- **Appeals:** *Accept and unban / unmute / remove warning* and *Deny* on the appeal message in the review channel.
- **Level and media screens:** buttons and dropdowns on `/media`, `/shared`, `/leaderboard` and `/level-config`.
