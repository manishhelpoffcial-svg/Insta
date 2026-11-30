import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { CONFIG, validateConfig } from '../config/constants.js';
import { onReady } from './events/ready.js';
import { onInteractionCreate } from './events/interactionCreate.js';
import { onMessageCreate } from './events/messageCreate.js';
import { startExpirationScheduler } from './scheduler/expirationCron.js';
import { initInviteTracker, handleGuildMemberAdd } from './invites/inviteTracker.js';
import { initGiveaways } from './giveaways/giveawayManager.js';
import { ensurePlansChannelPost } from './plans/planSync.js';

validateConfig();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
    ],
    partials: [
        Partials.Channel,
        Partials.Message,
        Partials.User
    ],
    rest: {
        timeout: 300000
    }
});

client.once('ready', () => {
    onReady(client);
    startExpirationScheduler(client);
    initInviteTracker(client);
    initGiveaways(client);
    ensurePlansChannelPost(client);
});

client.on('guildMemberAdd', (member) => handleGuildMemberAdd(member, client));
client.on('interactionCreate', onInteractionCreate);
client.on('messageCreate', onMessageCreate);

async function connectWithRetry() {
    if (!CONFIG.DISCORD_BOT_TOKEN) {
        console.warn('[Discord Bot] DISCORD_BOT_TOKEN not configured yet.');
        return;
    }
    while (true) {
        try {
            console.log('[Discord Bot] Connecting to Discord Gateway...');
            await client.login(CONFIG.DISCORD_BOT_TOKEN);
            break;
        } catch (err) {
            console.error('[Discord Bot Login Error]', err.message, '- retrying in 5 seconds...');
            await new Promise(r => setTimeout(r, 5000));
        }
    }
}

connectWithRetry();
