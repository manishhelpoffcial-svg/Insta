import fs from 'node:fs';
import path from 'node:path';
import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} from 'discord.js';
import { CONFIG } from '../../config/constants.js';
import { EMOJIS, getEmojiId } from '../utils/emojis.js';
import { logAdminActivity } from '../utils/channelLogger.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.resolve(DATA_DIR, 'giveaways.json');

// In-memory giveaway store
let giveaways = {};
const activeTimers = new Map();

function ensureDataDir() {
    try {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }
        if (!fs.existsSync(DATA_FILE)) {
            fs.writeFileSync(DATA_FILE, JSON.stringify({}), 'utf-8');
        }
    } catch (err) {
        console.error('[GiveawayManager] Error ensuring data directory:', err);
    }
}

export function loadGiveaways() {
    ensureDataDir();
    try {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        giveaways = JSON.parse(raw || '{}');
    } catch (err) {
        console.error('[GiveawayManager] Error loading giveaways:', err);
        giveaways = {};
    }
    return giveaways;
}

export function saveGiveaways() {
    ensureDataDir();
    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(giveaways, null, 2), 'utf-8');
    } catch (err) {
        console.error('[GiveawayManager] Error saving giveaways:', err);
    }
}

/**
 * Builds the active giveaway embed
 */
export function buildGiveawayEmbed(g) {
    const endUnix = Math.floor(g.endsAt / 1000);

    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.PRIMARY || 0xE1306C)
        .setTitle(`${EMOJIS.PREMIUM} GIVEAWAY: ${g.prize}`)
        .setDescription(
            `🎉 An official InSightX HQ giveaway has started! Click the **Enter Giveaway** button below to participate!\n\n` +
            `• ${EMOJIS.PLAN} **Prize:** **${g.prize}**\n` +
            `• ${EMOJIS.USERS} **Winners:** \`${g.winnerCount}\` winner(s)\n` +
            `• ${EMOJIS.EXPIRY} **Ends:** <t:${endUnix}:R> (<t:${endUnix}:f>)\n` +
            `• ${EMOJIS.ADMIN} **Hosted By:** <@${g.hostId}>\n` +
            `• ${EMOJIS.VERIFIED} **Total Entrants:** \`${g.entrants?.length || 0}\` participants`
        )
        .setFooter({ text: `Giveaway ID: ${g.id} • InSightX HQ Event System` })
        .setTimestamp(new Date(g.endsAt));
}

/**
 * Builds buttons for the giveaway message
 */
export function buildGiveawayComponents(giveawayId, disabled = false) {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`giveaway_enter_${giveawayId}`)
                .setLabel('Enter Giveaway')
                .setStyle(ButtonStyle.Primary)
                .setEmoji(getEmojiId(EMOJIS.PREMIUM))
                .setDisabled(disabled),
            new ButtonBuilder()
                .setCustomId(`giveaway_view_${giveawayId}`)
                .setLabel('View Entries')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji(getEmojiId(EMOJIS.USERS))
        )
    ];
}

/**
 * Starts a new giveaway in the specified channel
 */
export async function startGiveaway({
    client,
    channel,
    hostUser,
    prize,
    durationMs,
    winnerCount = 1
}) {
    loadGiveaways();
    const endsAt = Date.now() + durationMs;
    const tempId = `gw_${Date.now()}`;

    const initialData = {
        id: tempId,
        channelId: channel.id,
        guildId: channel.guild.id,
        hostId: hostUser.id,
        prize,
        winnerCount: Math.max(1, parseInt(winnerCount, 10) || 1),
        endsAt,
        ended: false,
        entrants: [],
        winners: []
    };

    const embed = buildGiveawayEmbed(initialData);
    const components = buildGiveawayComponents(tempId);

    const message = await channel.send({
        content: `🎉 **NEW GIVEAWAY STARTED!** 🎉`,
        embeds: [embed],
        components
    });

    initialData.id = message.id;
    initialData.messageId = message.id;

    // Update components with real message id
    await message.edit({
        embeds: [buildGiveawayEmbed(initialData)],
        components: buildGiveawayComponents(message.id)
    });

    giveaways[message.id] = initialData;
    saveGiveaways();

    // Schedule auto-end timer
    scheduleGiveawayEnd(message.id, durationMs, client);

    await logAdminActivity(client, new EmbedBuilder()
        .setColor(CONFIG.COLORS.INFO)
        .setTitle(`${EMOJIS.PREMIUM} Giveaway Launched`)
        .setDescription(
            `• **Prize:** **${prize}**\n` +
            `• **Host:** <@${hostUser.id}>\n` +
            `• **Channel:** <#${channel.id}>\n` +
            `• **Winners:** \`${initialData.winnerCount}\`\n` +
            `• **Duration:** \`${Math.round(durationMs / 60000)} minutes\``
        )
        .setTimestamp()
    ).catch(() => {});

    return initialData;
}

/**
 * Schedules auto-end of a giveaway
 */
function scheduleGiveawayEnd(giveawayId, delayMs, client) {
    if (activeTimers.has(giveawayId)) {
        clearTimeout(activeTimers.get(giveawayId));
    }

    const timer = setTimeout(() => {
        endGiveaway(giveawayId, client).catch(err => {
            console.error(`[GiveawayManager] Error ending giveaway ${giveawayId}:`, err);
        });
    }, Math.max(0, delayMs));

    activeTimers.set(giveawayId, timer);
}

/**
 * Ends a giveaway, selects winner(s), and announces results
 */
export async function endGiveaway(giveawayId, client) {
    loadGiveaways();
    const g = giveaways[giveawayId];
    if (!g || g.ended) return null;

    g.ended = true;
    saveGiveaways();

    if (activeTimers.has(giveawayId)) {
        clearTimeout(activeTimers.get(giveawayId));
        activeTimers.delete(giveawayId);
    }

    let channel = null;
    let message = null;

    try {
        channel = await client.channels.fetch(g.channelId);
        if (channel) {
            message = await channel.messages.fetch(giveawayId);
        }
    } catch (err) {
        console.warn(`[GiveawayManager] Could not fetch channel/message for ending giveaway ${giveawayId}:`, err.message);
    }

    const entrants = g.entrants || [];
    let winners = [];

    if (entrants.length === 0) {
        if (message) {
            const endedEmbed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.DARK || 0x2C2F33)
                .setTitle(`${EMOJIS.WARNING} GIVEAWAY ENDED: ${g.prize}`)
                .setDescription(
                    `• **Prize:** **${g.prize}**\n` +
                    `• **Winners:** *No entries submitted!*\n` +
                    `• **Hosted By:** <@${g.hostId}>\n` +
                    `• **Ended:** <t:${Math.floor(Date.now() / 1000)}:R>`
                )
                .setFooter({ text: 'Giveaway Ended • No Winners' })
                .setTimestamp();

            await message.edit({
                embeds: [endedEmbed],
                components: buildGiveawayComponents(giveawayId, true)
            }).catch(() => {});

            await channel.send({
                content: `${EMOJIS.WARNING} Giveaway for **${g.prize}** has ended with **no participants**! 😢`
            }).catch(() => {});
        }
        return g;
    }

    // Pick random winners
    const shuffled = [...entrants].sort(() => Math.random() - 0.5);
    const winCount = Math.min(g.winnerCount, shuffled.length);
    winners = shuffled.slice(0, winCount);
    g.winners = winners;
    saveGiveaways();

    const winnersDisplay = winners.map(w => `<@${w}>`).join(', ');

    if (message) {
        const endedEmbed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.SUCCESS)
            .setTitle(`${EMOJIS.SUCCESS} GIVEAWAY CONCLUDED: ${g.prize}`)
            .setDescription(
                `🎉 **The giveaway has officially ended!**\n\n` +
                `• ${EMOJIS.PLAN} **Prize:** **${g.prize}**\n` +
                `• ${EMOJIS.VERIFIED} **Winner(s):** ${winnersDisplay}\n` +
                `• ${EMOJIS.USERS} **Total Entries:** \`${entrants.length}\`\n` +
                `• ${EMOJIS.ADMIN} **Hosted By:** <@${g.hostId}>\n\n` +
                `🏆 *Congratulations to all winners! Please open a ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}> to claim your reward.*`
            )
            .setFooter({ text: 'Giveaway Ended • Winner(s) Selected' })
            .setTimestamp();

        await message.edit({
            embeds: [endedEmbed],
            components: buildGiveawayComponents(giveawayId, true)
        }).catch(() => {});

        await channel.send({
            content: `🎊 **CONGRATULATIONS ${winnersDisplay}!** 🎊\nYou won the giveaway for **${g.prize}**! Hosted by <@${g.hostId}>.\n👉 Open a support ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}> to claim!`
        }).catch(() => {});
    }

    // Auto-DM winners
    for (const winnerId of winners) {
        try {
            const winnerUser = await client.users.fetch(winnerId);
            if (winnerUser) {
                await winnerUser.send({
                    content:
                        `🎉 **CONGRATULATIONS!** 🎉\n` +
                        `You just won the **${g.prize}** giveaway in **InSightX HQ**!\n\n` +
                        `• **Prize:** **${g.prize}**\n` +
                        `• **Hosted By:** <@${g.hostId}>\n` +
                        `• **Claim Instructions:** Head over to <#${CONFIG.TICKET_PANEL_CHANNEL_ID}> and open a support ticket to claim your prize!`
                });
            }
        } catch (_) {}
    }

    return g;
}

/**
 * Rerolls a giveaway to select new winner(s)
 */
export async function rerollGiveaway(giveawayId, client, newCount = 1) {
    loadGiveaways();
    const g = giveaways[giveawayId];
    if (!g) return null;

    const entrants = g.entrants || [];
    if (entrants.length === 0) return { error: 'No participants entered this giveaway.' };

    const shuffled = [...entrants].sort(() => Math.random() - 0.5);
    const winCount = Math.min(newCount, shuffled.length);
    const winners = shuffled.slice(0, winCount);

    g.winners = winners;
    saveGiveaways();

    const channel = await client.channels.fetch(g.channelId).catch(() => null);
    const winnersDisplay = winners.map(w => `<@${w}>`).join(', ');

    if (channel) {
        await channel.send({
            content: `🎲 **GIVEAWAY REROLLED!**\nNew Winner(s): ${winnersDisplay} for **${g.prize}**!\nCongratulations! Open a support ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}> to claim.`
        });
    }

    // Auto-DM new winners
    for (const winnerId of winners) {
        try {
            const winnerUser = await client.users.fetch(winnerId);
            if (winnerUser) {
                await winnerUser.send({
                    content: `🎉 **REROLL WINNER!** You have been selected as a new winner for **${g.prize}** in InSightX HQ! Please open a ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}> to claim.`
                });
            }
        } catch (_) {}
    }

    return { winners, prize: g.prize };
}

/**
 * Handles giveaway button clicks (Enter / View)
 */
export async function handleGiveawayButton(interaction) {
    const { customId, user } = interaction;
    loadGiveaways();

    if (customId.startsWith('giveaway_enter_')) {
        const giveawayId = customId.replace('giveaway_enter_', '');
        const g = giveaways[giveawayId];

        if (!g) {
            return interaction.reply({
                content: `${EMOJIS.ERROR} Giveaway record not found.`,
                ephemeral: true
            });
        }

        if (g.ended || Date.now() >= g.endsAt) {
            return interaction.reply({
                content: `${EMOJIS.WARNING} This giveaway has already concluded.`,
                ephemeral: true
            });
        }

        if (!g.entrants) g.entrants = [];

        const existingIdx = g.entrants.indexOf(user.id);
        if (existingIdx !== -1) {
            // Toggle leave
            g.entrants.splice(existingIdx, 1);
            saveGiveaways();

            // Update live message
            await interaction.message.edit({
                embeds: [buildGiveawayEmbed(g)]
            }).catch(() => {});

            return interaction.reply({
                content: `❌ You have left the giveaway for **${g.prize}**. (Entries left: ${g.entrants.length})`,
                ephemeral: true
            });
        }

        // Add user
        g.entrants.push(user.id);
        saveGiveaways();

        // Update live message
        await interaction.message.edit({
            embeds: [buildGiveawayEmbed(g)]
        }).catch(() => {});

        return interaction.reply({
            content: `${EMOJIS.SUCCESS} You have successfully entered the giveaway for **${g.prize}**! Good luck! 🎉\n*(Total participants: ${g.entrants.length})*`,
            ephemeral: true
        });
    }

    if (customId.startsWith('giveaway_view_')) {
        const giveawayId = customId.replace('giveaway_view_', '');
        const g = giveaways[giveawayId];

        if (!g) {
            return interaction.reply({
                content: `${EMOJIS.ERROR} Giveaway not found.`,
                ephemeral: true
            });
        }

        const count = g.entrants?.length || 0;
        if (count === 0) {
            return interaction.reply({
                content: `${EMOJIS.USERS} There are currently **0 entrants** in this giveaway. Be the first to enter!`,
                ephemeral: true
            });
        }

        const sample = g.entrants.slice(0, 25).map(id => `<@${id}>`).join(', ');
        const extra = count > 25 ? `\n*...and ${count - 25} more participants*` : '';

        return interaction.reply({
            content: `${EMOJIS.USERS} **Total Entrants (${count}):**\n${sample}${extra}`,
            ephemeral: true
        });
    }
}

/**
 * Re-initializes timers for active giveaways on bot startup
 */
export function initGiveaways(client) {
    loadGiveaways();
    const now = Date.now();
    let reloadedCount = 0;

    for (const [id, g] of Object.entries(giveaways)) {
        if (!g.ended) {
            if (g.endsAt <= now) {
                endGiveaway(id, client).catch(() => {});
            } else {
                scheduleGiveawayEnd(id, g.endsAt - now, client);
                reloadedCount++;
            }
        }
    }

    console.log(`[GiveawayManager] Loaded giveaways. ${reloadedCount} active giveaways scheduled.`);
}
