# Moderation, AutoMod, Appeals and Security

All of these are off or empty until you set them up. Most settings live on the dashboard.

## Cases and logs
Every ban, kick, mute, unmute, unban, warning and removed warning gets a case ID such as `WARN-K2P7MX`, saved in the database and posted to the
moderation log channel. Look one up with `/case view`, or list a member's history with `/case history`. The person is DMed (unless you turn that
off) with the reason and, for temporary actions, the length. Proof can be a link or an uploaded file.

Log channels are chosen on the **Logging** page: moderation, member, join/leave, message, server and voice. A kind with no channel falls back
(join/leave → member → moderation, voice → member → moderation, message and server → moderation). Nook needs View Channel, Send Messages, Embed Links and Attach Files there.

## Warnings and escalation
A warning has a weight of 0–3 points. Points add up per member. On **Moderation → Settings** you can:
- set the point total that alerts staff in the mod log,
- let warnings **decay** after a number of days (0 = never),
- turn on **automatic escalation**: tiers such as "3 points → mute 1 hour", "5 points → kick", "8 points → ban". When a warning crosses a tier,
  Nook applies the highest tier crossed and logs it as Nook. If the action fails (missing permission, role too low) it posts a warning in the mod log.
- choose **staff roles** that may talk in locked channels, and see which channels are locked.

## Locking
`/lock` stops `@everyone` from sending in a channel, optionally for a set time. `/lockdown` does it for every public text channel and remembers which
ones, so `/unlockdown` restores only those. Locked channels survive restarts.

## Shortcuts
Save a moderation command with its options once, then run it on people in one go.
```
/alias add name:spam command:warn options:reason="Spamming" severity=1
/run alias:spam user:@a @b          or          !spam @a @b
/rp user:@c                         repeat my last moderation command on @c
```
Options are checked against the real command when you save, so a typo is caught immediately.

## AutoMod (Dashboard → AutoMod)
Turn it on, then enable the rules you want. Each rule picks what happens:
**Delete only**, **Delete and warn** (adds warning points), or **Delete and mute** (timeout for the length you set).

| Rule | What it catches | Settings |
|---|---|---|
| Spam | too many messages quickly, or the same message repeated | messages (3–20) within seconds (2–30); repeats (2–10) in 30 s |
| Links | Discord invites only, or all links | allowed sites (up to 50). Discord attachments, Tenor and Giphy are always allowed |
| Mass mentions | one message pinging many people or roles | mentions per message (2–50) |
| Blocked words | whole words or phrases you list | up to 100 entries; matches whole words only, ignores capitals |

Never touched: staff (Manage Messages, Moderate Members, Manage Server), the server owner, bots, ignored channels (a category covers its channels) and ignored roles.
Nook needs Manage Messages (delete) and Moderate Members plus a higher role (mute). A person is only punished once per rule every 15 seconds.

## Appeals (Dashboard → Appeals)
1. Turn on **appeals**, choose a private staff **channel**, pick what can be appealed (bans, mutes, warnings), the wait before a refused person can try again (0–90 days) and an optional intro message.
2. People go to **jrofficial.org/nook/appeal**, log in with Discord and see everything they can appeal. They answer two questions (20–1000 characters) and may add extra context.
3. The appeal appears in the review channel with **Accept** and **Deny** buttons. It also shows on the dashboard Appeals page (Pending, Accepted, Denied), which refreshes by itself.
4. **Accept** undoes it: unbans, removes the timeout, or removes that warning. A case is logged and the person is DMed. **Deny** asks for an optional note that the person sees.
5. Ban appeals are reviewed with **Ban Members**, mute and warning appeals with **Moderate Members**. Only one appeal per ban, mute or warning can be waiting at a time. Only a refusal starts the wait.

Appeals are never handled in tickets or by DM. Appealing needs the person to be banned, currently muted, or to have the warning still on their record.

## Security (Dashboard → Security)
**Alerts** go to the channel you pick (use a private staff channel).

**Anti-raid**
- *N joins within X seconds* starts **raid mode** for a number of minutes. The members of the burst and everyone who joins during raid mode get the action: kick, ban or timeout.
- Raid mode ends by itself, or press **End raid mode** on the dashboard. It is kept in memory, so a restart ends it.
- **New accounts:** optionally kick or ban accounts younger than a number of days. Bots are skipped.
- Needs Kick Members, Ban Members or Moderate Members depending on the action.

**Anti-nuke**
- Limits (2–20 actions within 5–120 seconds) for channels deleted, roles deleted, members banned and members kicked. Each can be switched off.
- Whoever goes over is punished once: remove their roles, kick or ban. An alert says who and how many. Bans and kicks also get a case.
- Never touched: the server owner, Nook itself and **trusted people** (Discord user IDs you add).
- Needs View Audit Log, and Manage Roles to strip roles. Nook's role must be higher than the person it acts on.
- Deleted channels and roles are **not** brought back. Anti-nuke stops the damage, it doesn't undo it.

**Also use** `/lockdown` by hand if a raid gets through.

## Good starting settings
- AutoMod: invites blocked (Delete and warn), mass mentions at 5, spam at 5 messages in 5 seconds (Delete and mute for 10 minutes).
- Escalation: 3 points → mute 1 hour, 6 points → kick, 10 points → ban.
- Anti-raid: 8 joins in 10 seconds, kick, 10 minutes. New accounts under 3 days: kick.
- Anti-nuke: leave the defaults (3 channels or roles, 4 bans or kicks, within 20 seconds), action *Remove their roles*, trust your other admins.
