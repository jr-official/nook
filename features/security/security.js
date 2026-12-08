// features/security/security.js — wires anti-raid and anti-nuke into the client.
const { Events } = require('discord.js');
const settings = require('./settingsService');
const raid = require('./raid');
const nuke = require('./nuke');

module.exports = (client) => {
    settings.load();
    client.on(Events.GuildMemberAdd, m => raid.onJoin(m).catch(e => console.error('[raid]', e.message)));
    nuke.init(client);
    console.log('🛡️ Security (anti-raid, anti-nuke) initialized');
};
