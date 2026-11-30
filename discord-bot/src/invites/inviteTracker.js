import { EmbedBuilder } from 'discord.js';
import { CONFIG } from '../../config/constants.js';
import { EMOJIS } from '../utils/emojis.js';
import { logUserManagement } from '../utils/channelLogger.js';

// Cache structure: Map<guildId, Map<inviteCode, uses>>
const guildInvitesCache = new Map();
const guildVanityUsesCache = new Map();

/**
 * Initializes invite cache for all guilds the client is currently in
 */
export async function initInviteTracker(client) {
    try {
        for (const [guildId, guild] of client.guilds.cache) {
            try {
                const invites = await guild.invites.fetch();
                guildInvitesCache.set(guildId, new Map(invites.map(inv => [inv.code, inv.uses || 0])));
                if (guild.vanityURLCode) {
                    guildVanityUsesCache.set(guildId, guild.vanityURLUses || 0);
                }
                console.log(`[InviteTracker] Cached ${invites.size} invites for guild: ${guild.name} (${guildId})`);
            } catch (err) {
                console.warn(`[InviteTracker] Could not fetch invites for guild ${guild.name}: ${err.message}`);
            }
        }
    } catch (err) {
        console.error('[InviteTracker Init Error]', err);
    }
}

/**
 * Handles guildMemberAdd event: tracks invite source and sends welcome message
 */
export async function handleGuildMemberAdd(member, client) {
    try {
        const guild = member.guild;
        const cachedInvites = guildInvitesCache.get(guild.id) || new Map();

        let inviter = null;
        let usedCode = null;
        let totalUses = 0;
        let inviteType = 'unknown';

        // 1. Fetch current invites to find which invite was used
        try {
            const currentInvites = await guild.invites.fetch();
            for (const [code, inv] of currentInvites) {
                const previousUses = cachedInvites.get(code) || 0;
                if ((inv.uses || 0) > previousUses) {
                    inviter = inv.inviter;
                    usedCode = code;
                    totalUses = inv.uses;
                    inviteType = 'invite_code';
                    break;
                }
            }

            // Update cache with fresh invites
            guildInvitesCache.set(guild.id, new Map(currentInvites.map(inv => [inv.code, inv.uses || 0])));
        } catch (err) {
            console.warn(`[InviteTracker] Failed to refresh invites on member join: ${err.message}`);
        }

        // 2. Check vanity URL if no regular invite was matched
        if (!inviter && guild.vanityURLCode) {
            try {
                const prevVanity = guildVanityUsesCache.get(guild.id) || 0;
                if (guild.vanityURLUses > prevVanity) {
                    inviteType = 'vanity';
                    usedCode = guild.vanityURLCode;
                    totalUses = guild.vanityURLUses;
                    guildVanityUsesCache.set(guild.id, guild.vanityURLUses);
                }
            } catch (_) {}
        }

        // 3. Format inviter string
        let inviteDisplay = `${EMOJIS.WARNING} *Direct Link / Unknown / Discord Discovery*`;
        let inviterLog = 'Direct Link / Unknown';

        if (inviter) {
            inviteDisplay = `<@${inviter.id}> (\`@${inviter.username}\`) • Code: \`${usedCode}\` (\`${totalUses}\` invites)`;
            inviterLog = `@${inviter.username} (${inviter.id}) via ${usedCode} (${totalUses} uses)`;
        } else if (inviteType === 'vanity') {
            inviteDisplay = `🔗 **Vanity URL** (\`discord.gg/${usedCode}\`) • \`${totalUses}\` joins`;
            inviterLog = `Vanity URL discord.gg/${usedCode}`;
        }

        const memberTag = member.user.username;
        const memberCount = guild.memberCount;
        const accountAge = `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`;

        const welcomeEmbed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.INFO)
            .setTitle(`${EMOJIS.USER_ADD} Welcome to InSightX HQ, @${memberTag}!`)
            .setDescription(
                `🎉 We are thrilled to have you here! Welcome to the official **InSightX HQ** creator and tools community.\n\n` +
                `• ${EMOJIS.USER} **Member:** <@${member.id}> (\`@${memberTag}\`)\n` +
                `• ${EMOJIS.USERS} **Server Member Count:** \`#${memberCount}\`\n` +
                `• ${EMOJIS.VERIFIED} **Invited By:** ${inviteDisplay}\n` +
                `• ${EMOJIS.SECURITY} **Account Created:** ${accountAge}\n\n` +
                `📌 **Getting Started:**\n` +
                `• ${EMOJIS.PLAN} Browse subscription plans in <#${CONFIG.PLANS_CHANNEL_ID}>\n` +
                `• ${EMOJIS.TICKET} Need assistance? Open a ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}>\n` +
                `• ${EMOJIS.HOME} Check customer commands using \`.help\` or \`/help\``
            )
            .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
            .setFooter({ text: `Member Joined • User ID: ${member.id} • InSightX HQ` })
            .setTimestamp();

        // 5. Send welcome message to welcome channel (1574677184960925848)
        const welcomeChannelId = CONFIG.WELCOME_CHANNEL_ID || '1574677184960925848';
        try {
            const welcomeChannel = await guild.channels.fetch(welcomeChannelId).catch(() => null);
            if (welcomeChannel && welcomeChannel.isTextBased()) {
                await welcomeChannel.send({
                    content: `👋 Welcome <@${member.id}> to **${guild.name}**!`,
                    embeds: [welcomeEmbed]
                });
            } else {
                console.warn(`[InviteTracker] Welcome channel ${welcomeChannelId} not found or not text-based.`);
            }
        } catch (err) {
            console.error('[InviteTracker] Failed to send welcome message:', err);
        }

        // 6. Send dedicated Invite Log to channel 1576573999784403024
        const inviteLogChannelId = CONFIG.INVITE_LOG_CHANNEL_ID || '1576573999784403024';
        try {
            const inviteLogChannel = await client.channels.fetch(inviteLogChannelId).catch(() => null);
            if (inviteLogChannel && inviteLogChannel.isTextBased()) {
                const inviteLogEmbed = new EmbedBuilder()
                    .setColor(CONFIG.COLORS.SUCCESS)
                    .setTitle(`${EMOJIS.USER_ADD} Member Joined • Invite Log`)
                    .setDescription(
                        `• **Joined Member:** <@${member.id}> (\`@${memberTag}\` | \`${member.id}\`)\n` +
                        `• **Invited By:** ${inviteDisplay}\n` +
                        `• **Invite Method:** \`${inviteType}\`\n` +
                        `• **Server Member #:** \`#${memberCount}\`\n` +
                        `• **Account Created:** ${accountAge}`
                    )
                    .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
                    .setFooter({ text: `Invite Tracking • User ID: ${member.id}` })
                    .setTimestamp();

                await inviteLogChannel.send({ embeds: [inviteLogEmbed] });
            }
        } catch (err) {
            console.error('[InviteTracker] Failed to send invite log:', err);
        }

        // 7. Also log join telemetry to User Management Log
        await logUserManagement(client, new EmbedBuilder()
            .setColor(CONFIG.COLORS.SUCCESS)
            .setTitle(`${EMOJIS.USER_ADD} Member Joined Server`)
            .setDescription(
                `• **User:** <@${member.id}> (\`@${memberTag}\` | \`${member.id}\`)\n` +
                `• **Inviter:** ${inviteDisplay}\n` +
                `• **Invite Type:** \`${inviteType}\`\n` +
                `• **Member Count:** \`#${memberCount}\`\n` +
                `• **Account Created:** ${accountAge}`
            )
            .setTimestamp()
        ).catch(() => {});

    } catch (err) {
        console.error('[InviteTracker Member Join Error]', err);
    }
}

/**
 * Fetches user invite analytics: total uses, rank in server, and active codes
 */
export async function getUserInvitesData(guild, userId) {
    let invites = new Map();
    try {
        invites = await guild.invites.fetch();
        guildInvitesCache.set(guild.id, new Map(invites.map(inv => [inv.code, inv.uses || 0])));
    } catch (err) {
        console.warn(`[InviteTracker] Could not fetch invites: ${err.message}`);
    }

    const userCodes = [];
    let totalUses = 0;
    const inviterUsesMap = new Map();

    for (const [, inv] of invites) {
        if (!inv.inviter) continue;
        const inviterId = inv.inviter.id;
        const uses = inv.uses || 0;
        inviterUsesMap.set(inviterId, (inviterUsesMap.get(inviterId) || 0) + uses);

        if (inviterId === userId) {
            userCodes.push({
                code: inv.code,
                url: inv.url,
                uses: uses,
                maxUses: inv.maxUses || 0,
                expiresAt: inv.expiresAt,
                channel: inv.channel?.name || 'chat'
            });
            totalUses += uses;
        }
    }

    const sortedLeaderboard = Array.from(inviterUsesMap.entries()).sort((a, b) => b[1] - a[1]);
    const rankIndex = sortedLeaderboard.findIndex(([id]) => id === userId);
    const rank = rankIndex !== -1 ? rankIndex + 1 : sortedLeaderboard.length + 1;

    userCodes.sort((a, b) => b.uses - a.uses);

    return {
        userId,
        totalUses,
        rank,
        totalInviters: sortedLeaderboard.length,
        codes: userCodes
    };
}

/**
 * Fetches guild invite leaderboard (top inviters)
 */
export async function getGuildInviteLeaderboard(guild, limit = 10) {
    let invites = new Map();
    try {
        invites = await guild.invites.fetch();
        guildInvitesCache.set(guild.id, new Map(invites.map(inv => [inv.code, inv.uses || 0])));
    } catch (err) {
        console.warn(`[InviteTracker] Could not fetch invites: ${err.message}`);
    }

    const userStats = new Map();

    for (const [, inv] of invites) {
        if (!inv.inviter) continue;
        const inviter = inv.inviter;
        const uses = inv.uses || 0;

        if (!userStats.has(inviter.id)) {
            userStats.set(inviter.id, {
                userId: inviter.id,
                user: inviter,
                totalUses: 0,
                codeCount: 0,
                topCode: inv.code,
                topCodeUses: uses
            });
        }

        const data = userStats.get(inviter.id);
        data.totalUses += uses;
        data.codeCount += 1;
        if (uses > data.topCodeUses) {
            data.topCode = inv.code;
            data.topCodeUses = uses;
        }
    }

    const leaderboard = Array.from(userStats.values())
        .filter(entry => entry.totalUses > 0)
        .sort((a, b) => b.totalUses - a.totalUses)
        .slice(0, limit);

    return leaderboard;
}
