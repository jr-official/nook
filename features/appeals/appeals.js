// features/appeals/appeals.js — Accept / Deny buttons on appeals posted in the review channel.
const { Events, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const service = require('./appealService');

const E = MessageFlags.Ephemeral;
const reply = (i, content) => (i.deferred || i.replied ? i.followUp({ content, flags: E }) : i.reply({ content, flags: E })).catch(() => {});

async function run(i, decision, id, note) {
    try {
        const a = await service.decide(i.guild, id, decision, i.user, note);
        await reply(i, decision === 'accept' ? `✅ Appeal accepted. ${a.username} ${service.DONE[service.typeOf(a)]}.` : '🚫 Appeal denied.');
    } catch (e) {
        if (!e.appealCode) console.error('[appeals]', e);
        await reply(i, `❌ ${e.userMessage || 'Something went wrong.'}`);
    }
}

module.exports = (client) => {
    service.loadSettings();
    client.once(Events.ClientReady, () => service.ensureIndexes());
    client.on(Events.InteractionCreate, async (i) => {
        if (!i.guild || !(i.isButton() || i.isModalSubmit()) || !i.customId.startsWith('appeal:')) return;
        const [, action, id] = i.customId.split(':');
        const found = await service.get(i.guild.id, id).catch(() => null);
        if (!found) return reply(i, '❌ That appeal no longer exists.');
        if (!i.memberPermissions?.has(service.permFor(found))) return reply(i, `❌ You need the ${service.permNameFor(found)} permission to review this appeal.`);

        if (i.isModalSubmit()) {
            await i.deferReply({ flags: E });
            return run(i, 'deny', id, i.fields.getTextInputValue('note'));
        }
        if (action === 'accept') { await i.deferReply({ flags: E }); return run(i, 'accept', id, ''); }
        if (action === 'deny') {
            return i.showModal(new ModalBuilder().setCustomId(`appeal:denyyes:${id}`).setTitle('Deny appeal').addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note').setLabel('Note for the record (optional)')
                    .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(service.LIMITS.NOTE))));
        }
    });
    console.log('📨 Appeals initialized');
};
