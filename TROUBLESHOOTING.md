# Troubleshooting

**A new command doesn't show up.** Global slash commands can take up to an hour after a deploy. Prefix commands (`!command`) work right away.

**"I do not have permission…"** Nook's role is missing that permission, or sits below the member. Move Nook's role up and check [SETUP.md](SETUP.md).

**Nothing happens on `!` commands.** Turn on **Message Content Intent** in the Developer Portal. Check that Nook can see and send in the channel.

**Can't log in to the dashboard.** Check `DISCORD_CLIENT_SECRET`, `DASHBOARD_PUBLIC_URL` and `DASHBOARD_ORIGIN` on Railway, and that the OAuth2 redirect is `<DASHBOARD_PUBLIC_URL>/auth/callback`. You also need Manage Server in the server you open.

**The website says it can't reach the bot.** Check `VITE_NOOK_API_URL` on Vercel (the Railway URL, no trailing slash), that Railway is running, and that `DASHBOARD_ORIGIN` is exactly your site address.

**A server isn't listed on the dashboard.** Nook must be in it, and you need Manage Server there.

**Logs don't appear.** Pick the channel on the Logging page and give Nook View Channel, Send Messages, Embed Links and Attach Files there.

**AutoMod isn't deleting.** AutoMod is switched on and the specific rule is enabled? Staff, bots, ignored channels and ignored roles are skipped on purpose. Nook needs Manage Messages.

**Appeals page says nothing to appeal.** The server must have appeals on with a channel chosen, and that kind of appeal ticked. Bans, active mutes and warnings still on the record are the only things listed. The page refreshes about every 20 seconds.

**Accepting an appeal fails.** Nook needs Ban Members (bans) or Moderate Members (mutes, warnings) and a role above the person. The appeal stays pending so you can retry.

**Anti-nuke did nothing.** It needs View Audit Log and the right limits to be crossed. The owner, Nook and trusted people are exempt. Raid mode and its timer reset when the bot restarts.

**Settings changed on the dashboard but nothing happened.** Click **Save changes** on the bottom bar. The bot picks up saved changes straight away.

**Everything was lost after changing MongoDB.** The database must be named `junior-bot`. A new database starts empty; media items have to be uploaded again.

**Media library says "not available".** Your Discord ID must be in `MEDIA_ALLOWED_USER_IDS` on Railway. Set `MEDIA_DEBUG=1` temporarily to see why prefix commands are ignored.

**Level-ups or role rewards missing.** Nook needs Manage Roles with its role above the reward roles, and leveling must be on in `/level-config`.
