// features/moderation/commands/alias.js — /alias, /run and /rp (and the ! versions).
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const replay = require('../services/replayService');

const E = MessageFlags.Ephemeral;
const COMMANDS = replay.REPLAYABLE;

// Runs a structured command spec for these users, from a slash interaction or from a chat message.
async function runSpec(context, spec, users, commands) {
    const command = commands.get(spec.name);
    if (!command) return context.reply({ content: '❌ That command isn’t available any more.', flags: E });
    const slashHandler = require('../handlers/slashCommandHandler');
    const target = context.isChatInputCommand?.() ? replay.proxyInteraction(context, spec, users) : replay.messageInteraction(context, spec, users);
    await slashHandler.handle(target, command);
}

const say = (ctx, text) => (ctx.isChatInputCommand?.() ? ctx.reply({ content: text, flags: E }) : ctx.reply(text));

// ── alias ─────────────────────────────────────────────────────────────────────
const aliasCmd = {
    name: 'alias',
    slashCommand: new SlashCommandBuilder().setName('alias').setDescription('Save a moderation command as a shortcut')
        .addSubcommand(s => s.setName('add').setDescription('Create or replace a shortcut')
            .addStringOption(o => o.setName('name').setDescription('Shortcut name, e.g. spam').setRequired(true).setMaxLength(20))
            .addStringOption(o => o.setName('command').setDescription('Command to run').setRequired(true).addChoices(...COMMANDS.map(c => ({ name: c, value: c }))))
            .addStringOption(o => o.setName('options').setDescription('Saved options, e.g. reason="Spamming" duration=1h').setRequired(false)))
        .addSubcommand(s => s.setName('remove').setDescription('Delete a shortcut')
            .addStringOption(o => o.setName('name').setDescription('Shortcut name').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('Show this server’s shortcuts'))
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    async executeSlash(i) {
        const sub = i.options.getSubcommand();
        const out = await this.handle(i, sub, i.options.getString('name'), i.options.getString('command'), i.options.getString('options'));
        return i.reply({ content: out, flags: E });
    },
    async executePrefix(message, args) {
        const sub = (args[0] || '').toLowerCase();
        // !alias add <name> <command> reason="Spamming" duration=1h      !alias remove <name>      !alias list
        const raw = message.content.replace(/^\S+\s+\S+\s*/, '');
        const out = await this.handle(message, sub, args[1], args[2], raw.replace(/^\S+\s+\S+\s*/, ''));
        return message.reply(out);
    },
    async handle(ctx, sub, name, command, optionText) {
        const commands = ctx.client.moderationCommands;
        if (sub === 'list') {
            const list = replay.listAliases(ctx.guild.id);
            return list.length ? `**Shortcuts** (run with \`/run\` or \`!<name> <users>\`)\n${list.map(replay.describe).join('\n')}` : 'No shortcuts yet. Create one with `/alias add`.';
        }
        if (sub === 'remove') return name && await replay.removeAlias(ctx.guild.id, name) ? `🗑️ Removed \`${String(name).toLowerCase()}\`.` : '❌ No shortcut with that name.';
        if (sub !== 'add' || !name || !command) return '❌ Usage: `!alias add <name> <command> key=value …`, `!alias remove <name>`, `!alias list`';
        const built = replay.specFor(commands, String(command).toLowerCase(), replay.parsePairs(optionText));
        if (built.error) return `❌ ${built.error}`;
        const res = await replay.addAlias(ctx.guild.id, name, built.spec, (ctx.user ?? ctx.author).id);
        if (res.error) return `❌ ${res.error}`;
        return `✅ Saved ${replay.describe(res.doc)}\nUse it: \`/run alias:${res.doc.name} user:@someone\` or \`!${res.doc.name} @someone\``;
    }
};

// ── run ───────────────────────────────────────────────────────────────────────
const runCmd = {
    name: 'run',
    slashCommand: new SlashCommandBuilder().setName('run').setDescription('Run a saved shortcut on one or more users')
        .addStringOption(o => o.setName('alias').setDescription('Shortcut name (see /alias list)').setRequired(true))
        .addStringOption(o => o.setName('user').setDescription('User(s): mentions or IDs, space-separated').setRequired(true))
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    async executeSlash(i) { return this.run(i, i.options.getString('alias'), i.options.getString('user')); },
    async executePrefix(message, args) {
        if (args.length < 2) return message.reply('❌ Usage: `!run <alias> <users>`  (or `!<alias> <users>`)');
        return this.run(message, args[0], args.slice(1).join(' '));
    },
    async run(ctx, aliasName, users) {
        const a = replay.getAlias(ctx.guild.id, aliasName);
        if (!a) return say(ctx, `❌ No shortcut called \`${aliasName}\`. See \`/alias list\`.`);
        return runSpec(ctx, { name: a.command, sub: a.sub, opts: a.opts }, users, ctx.client.moderationCommands);
    }
};

// ── rp ────────────────────────────────────────────────────────────────────────
const rpCmd = {
    name: 'rp',
    slashCommand: new SlashCommandBuilder().setName('rp').setDescription('Repeat your previous moderation command on other users')
        .addStringOption(o => o.setName('user').setDescription('User(s): mentions or IDs, space-separated').setRequired(true))
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    async executeSlash(i) { return this.repeat(i, i.options.getString('user')); },
    async executePrefix(message, args) {
        if (!args.length) return message.reply('❌ Usage: `!rp <users>` — repeats your previous command with these users.');
        return this.repeat(message, args.join(' '));
    },
    async repeat(ctx, users) {
        const who = (ctx.user ?? ctx.author).id;
        const prev = replay.recall(ctx.guild.id, who);
        if (!prev) return say(ctx, '❌ I don’t have a previous command from you to repeat. Run a ban, kick, mute, unmute, unban or warn first.');
        const slash = ctx.isChatInputCommand?.();
        if (prev.kind === 'slash') return runSpec(ctx, prev, users, ctx.client.moderationCommands);
        if (slash) return say(ctx, `❌ Your previous command (\`!${prev.name}\`) was typed with \`!\`. Repeat it with \`!rp ${users}\` instead.`);
        const command = ctx.client.moderationCommands.get(prev.name);
        const prefixHandler = require('../handlers/prefixCommandHandler');
        return prefixHandler.handle(ctx, command, replay.swapUsers(prev.args, users));
    }
};

module.exports = { aliasCmd, runCmd, rpCmd };
