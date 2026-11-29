import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    PermissionFlagsBits,
    AttachmentBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from 'discord.js';
import { getSupabase } from '../database/supabaseClient.js';
import { CONFIG } from '../../config/constants.js';
import { EMOJIS, getEmojiId } from '../utils/emojis.js';
import { isAdministrator } from '../interactions/buttons/approve_payment.js';
import { sendDiscordDm } from '../notifications/notifier.js';
import { formatDate } from '../utils/validators.js';

const TICKET_TYPES = {
    support: {
        label: 'Support',
        emoji: EMOJIS.SUPPORT,
        buttonEmoji: getEmojiId(EMOJIS.SUPPORT),
        prefix: 'support',
        description: 'General support, account help & technical inquiries',
        color: CONFIG.COLORS.INFO
    },
    buy: {
        label: 'Buy Subscription',
        emoji: EMOJIS.PLAN,
        buttonEmoji: getEmojiId(EMOJIS.PLAN),
        prefix: 'buy',
        description: 'Purchase plans, payment help & subscription inquiries',
        color: CONFIG.COLORS.SUCCESS
    },
    bug: {
        label: 'Bug Report',
        emoji: EMOJIS.WARNING,
        buttonEmoji: getEmojiId(EMOJIS.WARNING),
        prefix: 'bug',
        description: 'Report mobile app glitches, bugs, or system issues',
        color: CONFIG.COLORS.WARNING
    },
    partnership: {
        label: 'Partnership',
        emoji: EMOJIS.USERS,
        buttonEmoji: getEmojiId(EMOJIS.USERS),
        prefix: 'partner',
        description: 'Creator collaborations, promotions & business inquiries',
        color: CONFIG.COLORS.PRIMARY
    }
};

/**
 * Ensures the main ticket creation panel is posted in TICKET_PANEL_CHANNEL_ID (1574677967680839680).
 * If panel already exists, updates it with custom emojis.
 */
export async function ensureGeneralTicketPanel(client) {
    const channelId = CONFIG.TICKET_PANEL_CHANNEL_ID;
    if (!channelId) return;

    try {
        const channel = await client.channels.fetch(channelId);
        if (!channel || !channel.isTextBased()) return;

        const embed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.PRIMARY)
            .setTitle(`${EMOJIS.TICKET} InSightX HQ — Official Support Center`)
            .setDescription(
                `Welcome to the **InSightX HQ Support Hub**!\n\n` +
                `Need help with your account, want to buy a plan, report an issue, or discuss partnerships?\n` +
                `Click the appropriate button below to open a **private ticket** with our team:\n\n` +
                `${EMOJIS.SUPPORT} **Support** — General help & technical troubleshooting\n` +
                `${EMOJIS.PLAN} **Buy Subscription** — Purchase assistance & UPI inquiries\n` +
                `${EMOJIS.WARNING} **Bug Report** — Report mobile app issues or errors\n` +
                `${EMOJIS.USERS} **Partnership** — Creator collaborations & sponsorships\n\n` +
                `${EMOJIS.SECURITY} *Tickets are completely private. Only you and authorized staff can view your ticket.*`
            )
            .setFooter({ text: 'InSightX HQ • Dedicated Support Team' })
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('ticket_open_support')
                .setLabel('Support')
                .setStyle(ButtonStyle.Primary)
                .setEmoji(TICKET_TYPES.support.buttonEmoji),
            new ButtonBuilder()
                .setCustomId('ticket_open_buy')
                .setLabel('Buy Subscription')
                .setStyle(ButtonStyle.Success)
                .setEmoji(TICKET_TYPES.buy.buttonEmoji),
            new ButtonBuilder()
                .setCustomId('ticket_open_bug')
                .setLabel('Bug Report')
                .setStyle(ButtonStyle.Danger)
                .setEmoji(TICKET_TYPES.bug.buttonEmoji),
            new ButtonBuilder()
                .setCustomId('ticket_open_partnership')
                .setLabel('Partnership')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji(TICKET_TYPES.partnership.buttonEmoji)
        );

        const messages = await channel.messages.fetch({ limit: 25 }).catch(() => null);
        const existingPanelMsg = messages?.find(
            msg =>
                msg.author?.id === client.user?.id &&
                msg.components?.some(r =>
                    r.components?.some(comp => comp.customId?.startsWith('ticket_open_'))
                )
        );

        if (existingPanelMsg) {
            await existingPanelMsg.edit({ embeds: [embed], components: [row] });
            console.log(`[TicketSystem] Updated existing ticket panel with custom emojis in channel ${channelId}`);
            return;
        }

        await channel.send({ embeds: [embed], components: [row] });
        console.log(`[TicketSystem] Posted ticket creation panel in channel ${channelId}`);
    } catch (err) {
        console.error('[TicketSystem] Failed to post ticket panel:', err.message);
    }
}

/**
 * Handles clicking a ticket creation button from the main panel.
 */
export async function handleOpenCategoryTicket(interaction) {
    if (!interaction.guild) {
        return interaction.reply({
            content: `${EMOJIS.ERROR} Tickets can only be opened inside the server.`,
            ephemeral: true
        });
    }

    const typeKey = interaction.customId.replace('ticket_open_', '');
    const ticketConfig = TICKET_TYPES[typeKey] || TICKET_TYPES.support;

    await interaction.deferReply({ ephemeral: true });
    const supabase = getSupabase();

    try {
        // 1. Check if user already has an active ticket of this category
        const { data: existingTickets } = await supabase
            .from('support_tickets')
            .select('id, ticket_number, discord_channel_id, subject')
            .eq('discord_user_id', interaction.user.id)
            .in('status', ['open', 'reopened', 'in_progress'])
            .ilike('subject', `%${ticketConfig.label}%`)
            .not('discord_channel_id', 'is', null)
            .order('created_at', { ascending: false })
            .limit(1);

        const existing = existingTickets?.[0];
        if (existing?.discord_channel_id) {
            const existingChannel = await interaction.guild.channels.fetch(existing.discord_channel_id).catch(() => null);
            if (existingChannel) {
                return interaction.editReply(
                    `${EMOJIS.WARNING} You already have an open **${ticketConfig.label}** ticket: <#${existingChannel.id}>`
                );
            }
        }

        // 2. Fetch linked profile if any
        const { data: profile } = await supabase
            .from('profiles')
            .select('id, username')
            .eq('discord_user_id', interaction.user.id)
            .maybeSingle();

        // 3. Insert ticket into Supabase
        const { data: ticket, error: insertErr } = await supabase
            .from('support_tickets')
            .insert({
                user_id: profile?.id || null,
                discord_user_id: interaction.user.id,
                subject: ticketConfig.label,
                status: 'open',
                priority: typeKey === 'buy' || typeKey === 'bug' ? 'high' : 'normal'
            })
            .select()
            .single();

        if (insertErr) throw insertErr;

        // 4. Set up private channel permissions
        const permissionOverwrites = [
            {
                id: interaction.guild.roles.everyone.id,
                deny: [PermissionFlagsBits.ViewChannel]
            },
            {
                id: interaction.user.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks
                ]
            },
            {
                id: interaction.client.user.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks
                ]
            }
        ];

        if (CONFIG.ADMIN_ROLE_ID) {
            permissionOverwrites.push({
                id: CONFIG.ADMIN_ROLE_ID,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks
                ]
            });
        }

        const cleanUserName = interaction.user.username.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase().slice(0, 15);
        const channelName = `${ticketConfig.prefix}-${cleanUserName || 'ticket'}-${ticket.ticket_number}`;

        const ticketChannel = await interaction.guild.channels.create({
            name: channelName,
            type: ChannelType.GuildText,
            parent: CONFIG.TICKET_CATEGORY_ID || undefined,
            topic: `Ticket #${ticket.ticket_number} | Category: ${ticketConfig.label} | User: ${interaction.user.tag} (${interaction.user.id})`,
            permissionOverwrites
        });

        // 5. Update ticket with channel ID
        await supabase
            .from('support_tickets')
            .update({ discord_channel_id: ticketChannel.id })
            .eq('id', ticket.id);

        // 6. Build channel welcome embed with Claim, Close & Transcript buttons
        const welcomeEmbed = new EmbedBuilder()
            .setColor(ticketConfig.color)
            .setTitle(`${ticketConfig.emoji} ${ticketConfig.label} Ticket #${ticket.ticket_number}`)
            .setDescription(
                `Welcome <@${interaction.user.id}>! Our staff team has been notified and will assist you shortly.\n\n` +
                `**Ticket Information:**\n` +
                `• **Creator:** <@${interaction.user.id}> (\`${interaction.user.id}\`)\n` +
                `• **Category:** ${ticketConfig.emoji} **${ticketConfig.label}**\n` +
                `• **Linked App Account:** ${profile ? `\`@${profile.username}\`` : '*Not linked*'}\n` +
                `• **Status:** \`OPEN\`\n\n` +
                `Please describe your question or issue in detail below:`
            )
            .setFooter({ text: 'InSightX HQ • Staff Control Active' })
            .setTimestamp();

        const actionRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`ticket_claim_${ticket.id}`)
                .setLabel('Claim Ticket')
                .setStyle(ButtonStyle.Success)
                .setEmoji(getEmojiId(EMOJIS.APPROVE)),
            new ButtonBuilder()
                .setCustomId(`ticket_close_${ticket.id}`)
                .setLabel('Close Ticket')
                .setStyle(ButtonStyle.Danger)
                .setEmoji(getEmojiId(EMOJIS.SECURITY)),
            new ButtonBuilder()
                .setCustomId(`ticket_transcript_${ticket.id}`)
                .setLabel('Transcript')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji(getEmojiId(EMOJIS.LOGS))
        );

        const adminMention = CONFIG.ADMIN_ROLE_ID ? `<@&${CONFIG.ADMIN_ROLE_ID}> ` : '';
        await ticketChannel.send({
            content: `${adminMention}<@${interaction.user.id}>`,
            embeds: [welcomeEmbed],
            components: [actionRow]
        });

        return interaction.editReply(
            `${EMOJIS.SUCCESS} Your private **${ticketConfig.label}** ticket has been created: <#${ticketChannel.id}>`
        );
    } catch (err) {
        console.error('[TicketSystem] Error creating category ticket:', err);
        return interaction.editReply(`${EMOJIS.ERROR} Could not create ticket: ${err.message}`);
    }
}

/**
 * Handles an administrator claiming a ticket.
 */
export async function handleClaimTicket(interaction) {
    if (!isAdministrator(interaction.member)) {
        return interaction.reply({
            content: `${EMOJIS.ERROR} Only administrators or staff can claim tickets.`,
            ephemeral: true
        });
    }

    const ticketId = interaction.customId.replace('ticket_claim_', '');
    const supabase = getSupabase();

    const { data: ticket, error } = await supabase
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .single();

    if (error || !ticket) {
        return interaction.reply({ content: `${EMOJIS.ERROR} Ticket record not found.`, ephemeral: true });
    }

    if (ticket.assigned_to) {
        return interaction.reply({
            content: `${EMOJIS.WARNING} This ticket has already been claimed by <@${ticket.assigned_to}>.`,
            ephemeral: true
        });
    }

    // 1. Update in database
    await supabase
        .from('support_tickets')
        .update({
            assigned_to: interaction.user.id,
            status: 'in_progress',
            updated_at: new Date().toISOString()
        })
        .eq('id', ticketId);

    // 2. Announce in ticket channel
    await interaction.channel.send({
        content: `${EMOJIS.APPROVE} <@${interaction.user.id}> has **claimed** this ticket! They will be assisting you.`
    });

    // 3. Update buttons on the original message if possible
    try {
        const updatedRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`ticket_claimed_by_${ticket.id}`)
                .setLabel(`Claimed by @${interaction.user.username}`)
                .setStyle(ButtonStyle.Success)
                .setEmoji(getEmojiId(EMOJIS.APPROVE))
                .setDisabled(true),
            new ButtonBuilder()
                .setCustomId(`ticket_close_${ticket.id}`)
                .setLabel('Close Ticket')
                .setStyle(ButtonStyle.Danger)
                .setEmoji(getEmojiId(EMOJIS.SECURITY)),
            new ButtonBuilder()
                .setCustomId(`ticket_transcript_${ticket.id}`)
                .setLabel('Transcript')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji(getEmojiId(EMOJIS.LOGS))
        );

        await interaction.update({ components: [updatedRow] });
    } catch {
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: `${EMOJIS.SUCCESS} Ticket #${ticket.ticket_number} claimed.`, ephemeral: true });
        }
    }

    // 4. Send DM to the user who created the ticket
    const claimDmEmbed = new EmbedBuilder()
        .setColor(CONFIG.COLORS.INFO)
        .setTitle(`${EMOJIS.SUPPORT} Ticket Claimed — #${ticket.ticket_number}`)
        .setDescription(
            `Hello <@${ticket.discord_user_id}>!\n\n` +
            `Your **${ticket.subject}** ticket has been claimed by staff member **<@${interaction.user.id}>** (${interaction.user.tag}).\n\n` +
            `They will help you shortly in your ticket channel: <#${interaction.channelId}>.`
        )
        .setFooter({ text: 'InSightX HQ • Dedicated Staff Support' })
        .setTimestamp();

    await sendDiscordDm(interaction.client, ticket.discord_user_id, claimDmEmbed);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function formatMarkdownToHtml(text) {
    if (!text) return '';
    let html = escapeHtml(text);
    html = html.replace(/```([a-z0-9_+-]*)\n?([\s\S]*?)```/gi, '<pre class="code-block"><code>$2</code></pre>');
    html = html.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/^&gt;\s?(.*)$/gm, '<blockquote class="quote">$1</blockquote>');
    html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    html = html.replace(/\n/g, '<br>');
    return html;
}

export function buildHtmlTranscript({ ticket, channel, closedByUser, creatorUser, assignedUser, reason, messages }) {
    const creatorTag = creatorUser ? `${creatorUser.tag || creatorUser.username}` : `User (${ticket.discord_user_id})`;
    const closedByTag = closedByUser ? `${closedByUser.tag || closedByUser.username}` : 'Administrator';
    const assignedTag = assignedUser ? `${assignedUser.tag || assignedUser.username}` : 'Unassigned';

    const renderedMessages = messages.map(msg => {
        const isBot = msg.author.bot;
        const authorTag = escapeHtml(msg.author.tag || msg.author.username);
        const avatarUrl = msg.author.displayAvatarURL ? msg.author.displayAvatarURL({ extension: 'png', size: 128 }) : 'https://cdn.discordapp.com/embed/avatars/0.png';
        const timestamp = new Date(msg.createdTimestamp).toLocaleString('en-US', {
            dateStyle: 'medium',
            timeStyle: 'short'
        });

        const bodyHtml = formatMarkdownToHtml(msg.cleanContent || '');

        let attachmentsHtml = '';
        if (msg.attachments && msg.attachments.size > 0) {
            attachmentsHtml = '<div class="attachments">';
            msg.attachments.forEach(att => {
                const isImage = att.contentType && att.contentType.startsWith('image/');
                if (isImage) {
                    attachmentsHtml += `
                        <div class="attachment-image">
                            <a href="${escapeHtml(att.url)}" target="_blank">
                                <img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name || 'Image')}" loading="lazy" />
                            </a>
                        </div>`;
                } else {
                    attachmentsHtml += `
                        <div class="attachment-file">
                            <span class="file-icon">📎</span>
                            <a href="${escapeHtml(att.url)}" target="_blank" class="file-name">${escapeHtml(att.name || 'Download File')}</a>
                            <span class="file-size">${Math.round(att.size / 1024)} KB</span>
                        </div>`;
                }
            });
            attachmentsHtml += '</div>';
        }

        let embedsHtml = '';
        if (msg.embeds && msg.embeds.length > 0) {
            embedsHtml = '<div class="embeds-container">';
            msg.embeds.forEach(em => {
                const embedColor = em.hexColor || '#5865F2';
                const emTitle = em.title ? `<div class="embed-title">${escapeHtml(em.title)}</div>` : '';
                const emDesc = em.description ? `<div class="embed-desc">${formatMarkdownToHtml(em.description)}</div>` : '';
                let emFields = '';
                if (em.fields && em.fields.length > 0) {
                    emFields = '<div class="embed-fields">';
                    em.fields.forEach(f => {
                        emFields += `
                            <div class="embed-field ${f.inline ? 'inline' : ''}">
                                <div class="field-name">${escapeHtml(f.name)}</div>
                                <div class="field-value">${formatMarkdownToHtml(f.value)}</div>
                            </div>`;
                    });
                    emFields += '</div>';
                }
                const emImg = em.image ? `<div class="embed-image"><img src="${escapeHtml(em.image.url)}" loading="lazy" /></div>` : '';

                embedsHtml += `
                    <div class="discord-embed" style="border-left-color: ${embedColor};">
                        ${emTitle}
                        ${emDesc}
                        ${emFields}
                        ${emImg}
                    </div>`;
            });
            embedsHtml += '</div>';
        }

        return `
            <div class="message-row">
                <img src="${avatarUrl}" class="avatar" alt="${authorTag}" />
                <div class="message-content">
                    <div class="message-header">
                        <span class="author-name">${authorTag}</span>
                        ${isBot ? '<span class="bot-tag">BOT</span>' : ''}
                        <span class="timestamp">${timestamp}</span>
                    </div>
                    ${bodyHtml ? `<div class="message-body">${bodyHtml}</div>` : ''}
                    ${attachmentsHtml}
                    ${embedsHtml}
                </div>
            </div>`;
    }).join('\n');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Transcript #${ticket.ticket_number} — ${escapeHtml(ticket.subject)} | InSightX HQ</title>
    <style>
        :root {
            --bg-primary: #1e1f22;
            --bg-secondary: #2b2d31;
            --bg-tertiary: #313338;
            --text-primary: #f2f3f5;
            --text-secondary: #949ba4;
            --accent: #5865f2;
            --accent-green: #23a55a;
            --accent-red: #f23f43;
            --card-border: rgba(255, 255, 255, 0.08);
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            background-color: var(--bg-primary);
            color: var(--text-primary);
            line-height: 1.5;
            padding: 24px;
        }
        .container {
            max-width: 960px;
            margin: 0 auto;
            background: var(--bg-secondary);
            border-radius: 14px;
            overflow: hidden;
            box-shadow: 0 12px 36px rgba(0,0,0,0.4);
            border: 1px solid var(--card-border);
        }
        .header {
            background: linear-gradient(135deg, #18191c 0%, #2b2d31 100%);
            padding: 28px 32px;
            border-bottom: 1px solid var(--card-border);
            position: relative;
        }
        .brand {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-bottom: 16px;
        }
        .brand-badge {
            background: var(--accent);
            color: #fff;
            padding: 4px 10px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.5px;
            text-transform: uppercase;
        }
        .brand-title {
            font-size: 20px;
            font-weight: 800;
            color: #fff;
            letter-spacing: -0.3px;
        }
        .ticket-title {
            font-size: 26px;
            font-weight: 700;
            color: #fff;
            margin-bottom: 8px;
        }
        .reason-box {
            background: rgba(242, 63, 67, 0.12);
            border: 1px solid rgba(242, 63, 67, 0.35);
            color: #ff9da1;
            padding: 12px 16px;
            border-radius: 8px;
            margin-top: 14px;
            font-size: 14px;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .reason-label {
            font-weight: 700;
            color: #fff;
        }
        .meta-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
            gap: 12px;
            margin-top: 20px;
            padding-top: 20px;
            border-top: 1px solid var(--card-border);
        }
        .meta-item {
            background: var(--bg-tertiary);
            padding: 10px 14px;
            border-radius: 8px;
            border: 1px solid var(--card-border);
        }
        .meta-title {
            font-size: 11px;
            color: var(--text-secondary);
            text-transform: uppercase;
            font-weight: 700;
            margin-bottom: 2px;
        }
        .meta-value {
            font-size: 14px;
            font-weight: 600;
            color: var(--text-primary);
        }
        .messages-container {
            padding: 24px 32px;
            display: flex;
            flex-direction: column;
            gap: 20px;
        }
        .message-row {
            display: flex;
            gap: 16px;
            align-items: flex-start;
            padding: 8px 12px;
            border-radius: 8px;
            transition: background 0.15s ease;
        }
        .message-row:hover {
            background: rgba(255, 255, 255, 0.02);
        }
        .avatar {
            width: 42px;
            height: 42px;
            border-radius: 50%;
            object-fit: cover;
            flex-shrink: 0;
            background: #111;
        }
        .message-content {
            flex: 1;
            min-width: 0;
        }
        .message-header {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 4px;
        }
        .author-name {
            font-weight: 600;
            font-size: 15px;
            color: #fff;
        }
        .bot-tag {
            background: var(--accent);
            color: #fff;
            font-size: 10px;
            font-weight: 700;
            padding: 2px 5px;
            border-radius: 4px;
            line-height: 1;
        }
        .timestamp {
            font-size: 12px;
            color: var(--text-secondary);
        }
        .message-body {
            font-size: 14.5px;
            color: #dbdee1;
            word-break: break-word;
        }
        .message-body a { color: #00a8fc; text-decoration: none; }
        .message-body a:hover { text-decoration: underline; }
        .inline-code {
            background: #232428;
            padding: 2px 6px;
            border-radius: 4px;
            font-family: Consolas, monospace;
            font-size: 13px;
        }
        .code-block {
            background: #18191c;
            padding: 12px;
            border-radius: 8px;
            font-family: Consolas, monospace;
            font-size: 13px;
            overflow-x: auto;
            margin: 8px 0;
            border: 1px solid var(--card-border);
        }
        .quote {
            border-left: 4px solid var(--accent);
            padding-left: 12px;
            margin: 6px 0;
            color: var(--text-secondary);
        }
        .attachments {
            margin-top: 10px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .attachment-image img {
            max-width: 440px;
            max-height: 320px;
            border-radius: 8px;
            border: 1px solid var(--card-border);
        }
        .attachment-file {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            background: var(--bg-tertiary);
            padding: 8px 14px;
            border-radius: 8px;
            border: 1px solid var(--card-border);
            font-size: 13px;
        }
        .discord-embed {
            background: var(--bg-tertiary);
            border-left: 4px solid var(--accent);
            border-radius: 4px 8px 8px 4px;
            padding: 14px 18px;
            margin-top: 10px;
            max-width: 520px;
        }
        .embed-title { font-weight: 700; font-size: 15px; color: #fff; margin-bottom: 6px; }
        .embed-desc { font-size: 13.5px; color: #dbdee1; margin-bottom: 8px; }
        .embed-fields { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
        .embed-field.inline { min-width: 140px; flex: 1; }
        .field-name { font-size: 12px; font-weight: 700; color: var(--text-secondary); }
        .field-value { font-size: 13px; color: #fff; }
        .embed-image img { max-width: 100%; border-radius: 6px; margin-top: 8px; }
        .footer {
            background: #18191c;
            padding: 20px 32px;
            text-align: center;
            font-size: 13px;
            color: var(--text-secondary);
            border-top: 1px solid var(--card-border);
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <div class="brand">
                <span class="brand-badge">Official Archive</span>
                <span class="brand-title">InSightX HQ Support</span>
            </div>
            <div class="ticket-title">#${ticket.ticket_number} — ${escapeHtml(ticket.subject)}</div>
            <div class="reason-box">
                <span class="reason-label">Close Reason:</span>
                <span>${escapeHtml(reason || 'Issue resolved / Support inquiry completed')}</span>
            </div>
            <div class="meta-grid">
                <div class="meta-item">
                    <div class="meta-title">Ticket Creator</div>
                    <div class="meta-value">${escapeHtml(creatorTag)}</div>
                </div>
                <div class="meta-item">
                    <div class="meta-title">Claimed Staff</div>
                    <div class="meta-value">${escapeHtml(assignedTag)}</div>
                </div>
                <div class="meta-item">
                    <div class="meta-title">Closed By</div>
                    <div class="meta-value">${escapeHtml(closedByTag)}</div>
                </div>
                <div class="meta-item">
                    <div class="meta-title">Opened Date</div>
                    <div class="meta-value">${formatDate(ticket.created_at)}</div>
                </div>
            </div>
        </div>
        <div class="messages-container">
            ${renderedMessages || '<div style="color: var(--text-secondary); text-align: center; padding: 20px;">No conversation messages logged.</div>'}
        </div>
        <div class="footer">
            InSightX HQ • Secure Support Transcript Archive • Exported on ${new Date().toUTCString()}
        </div>
    </div>
</body>
</html>`;
}

/**
 * Generates an HTML website-style transcript and uploads it to TRANSCRIPT_CHANNEL_ID and customer DM.
 */
export async function generateAndSendTranscript(channel, ticket, closedById, reason = 'Issue resolved', client) {
    const transcriptChannelId = CONFIG.TRANSCRIPT_CHANNEL_ID;

    try {
        const fetchedMessages = await channel.messages.fetch({ limit: 100 });
        const messages = Array.from(fetchedMessages.values()).reverse();

        const creatorUser = await client.users.fetch(ticket.discord_user_id).catch(() => null);
        const closedByUser = await client.users.fetch(closedById).catch(() => null);
        const assignedUser = ticket.assigned_to ? await client.users.fetch(ticket.assigned_to).catch(() => null) : null;

        const htmlContent = buildHtmlTranscript({
            ticket,
            channel,
            closedByUser,
            creatorUser,
            assignedUser,
            reason,
            messages
        });

        const htmlBuffer = Buffer.from(htmlContent, 'utf-8');
        const htmlFile = new AttachmentBuilder(htmlBuffer, { name: `transcript-ticket-${ticket.ticket_number}.html` });

        const logEmbed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.INFO)
            .setTitle(`${EMOJIS.LOGS || '📜'} Ticket Transcript (HTML) — #${ticket.ticket_number}`)
            .addFields(
                { name: `${EMOJIS.TICKET || '🎫'} Category`, value: `\`${ticket.subject}\``, inline: true },
                { name: `${EMOJIS.USER || '👤'} Creator`, value: `<@${ticket.discord_user_id}> (\`${ticket.discord_user_id}\`)`, inline: true },
                { name: `${EMOJIS.ADMIN || '🛡️'} Closed By`, value: `<@${closedById}>`, inline: true },
                { name: `${EMOJIS.VERIFIED || '✅'} Claimed By`, value: ticket.assigned_to ? `<@${ticket.assigned_to}>` : '`Unclaimed`', inline: true },
                { name: `${EMOJIS.LOGS || '📜'} Messages`, value: `\`${messages.length} messages\``, inline: true },
                { name: `📝 Close Reason`, value: `\`${reason}\``, inline: false },
                { name: `${EMOJIS.EXPIRY || '⏰'} Created Date`, value: formatDate(ticket.created_at), inline: true }
            )
            .setFooter({ text: `Ticket ID: ${ticket.id} • InSightX HQ Web Transcript Archive` })
            .setTimestamp();

        // 1. Post to transcript channel
        if (transcriptChannelId) {
            const transcriptChannel = await client.channels.fetch(transcriptChannelId).catch(() => null);
            if (transcriptChannel && transcriptChannel.isTextBased()) {
                await transcriptChannel.send({ embeds: [logEmbed], files: [htmlFile] }).catch(console.error);
            }
        }

        // 2. DM the HTML file directly to creator
        try {
            if (creatorUser) {
                const userCopy = new AttachmentBuilder(htmlBuffer, { name: `transcript-ticket-${ticket.ticket_number}.html` });
                await creatorUser.send({
                    content: `📄 Here is your official HTML website transcript for ticket **#${ticket.ticket_number}** (*open in browser to view*):`,
                    files: [userCopy]
                }).catch(() => {});
            }
        } catch (_) {}

        return true;
    } catch (err) {
        console.error('[TicketSystem] Error generating transcript:', err.message);
        return false;
    }
}

/**
 * Handles manual transcript button click.
 */
export async function handleManualTranscript(interaction) {
    const ticketId = interaction.customId.replace('ticket_transcript_', '');
    const supabase = getSupabase();

    const { data: ticket } = await supabase
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .single();

    if (!ticket) {
        return interaction.reply({ content: `${EMOJIS.ERROR} Ticket record not found.`, ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    const success = await generateAndSendTranscript(
        interaction.channel,
        ticket,
        interaction.user.id,
        'Manual Export by Staff',
        interaction.client
    );

    if (success) {
        return interaction.editReply(
            `${EMOJIS.LOGS || '📜'} **HTML Transcript Generated!** The full web transcript has been archived to <#${CONFIG.TRANSCRIPT_CHANNEL_ID}> and sent to the customer.`
        );
    } else {
        return interaction.editReply(
            `${EMOJIS.ERROR} Could not post transcript to channel. Please ensure the transcript channel is accessible.`
        );
    }
}

/**
 * Prompt Close Ticket Modal to capture the closing reason.
 */
export async function handleCloseTicket(interaction) {
    const ticketId = interaction.customId.replace('ticket_close_', '');

    const modal = new ModalBuilder()
        .setCustomId(`modal_ticket_close_${ticketId}`)
        .setTitle('Close Support Ticket');

    const reasonInput = new TextInputBuilder()
        .setCustomId('close_reason')
        .setLabel('Reason for Closing')
        .setPlaceholder('Enter reason (e.g. Issue resolved, Support inquiry completed)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(500);

    modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
    return await interaction.showModal(modal);
}

/**
 * Handles the modal submit when closing a ticket.
 */
export async function handleCloseTicketModal(interaction) {
    await interaction.deferReply({ ephemeral: true }).catch(() => {});
    const ticketId = interaction.customId.replace('modal_ticket_close_', '');
    const reason = interaction.fields.getTextInputValue('close_reason').trim() || 'Issue resolved / Completed';

    const supabase = getSupabase();
    const { data: ticket, error } = await supabase
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .single();

    if (error || !ticket) {
        return interaction.editReply({ content: `${EMOJIS.ERROR} Ticket record not found.` });
    }

    const isOwner = ticket.discord_user_id === interaction.user.id;
    if (!isAdministrator(interaction.member) && !isOwner) {
        return interaction.editReply({
            content: `${EMOJIS.ERROR} Only administrators or the ticket creator can close this ticket.`
        });
    }

    await executeCloseTicketWithReason({
        channel: interaction.channel,
        ticket,
        closedById: interaction.user.id,
        reason,
        client: interaction.client,
        replyTarget: interaction
    });
}

/**
 * Executes closing ticket: writes HTML transcript, updates DB, DMs user, and cleans up channel.
 */
export async function executeCloseTicketWithReason({ channel, ticket, closedById, reason, client, replyTarget = null }) {
    // 1. Generate and upload HTML transcript
    await generateAndSendTranscript(channel, ticket, closedById, reason, client);

    // 2. Mark ticket closed in database
    const supabase = getSupabase();
    await supabase
        .from('support_tickets')
        .update({
            status: 'closed',
            updated_at: new Date().toISOString()
        })
        .eq('id', ticket.id);

    // 3. Send DM to ticket creator with Rating Buttons & Reason
    const ratingEmbed = new EmbedBuilder()
        .setColor(CONFIG.COLORS.PRIMARY)
        .setTitle(`${EMOJIS.TICKET || '🎫'} Ticket Closed — Rate Your Experience`)
        .setDescription(
            `Your **${ticket.subject}** ticket (Ticket **#${ticket.ticket_number}**) has been closed.\n\n` +
            `📝 **Reason for Closure:**\n> ${reason || 'Issue resolved'}\n\n` +
            `How was your experience with our support team?\n` +
            `Please rate our service using the buttons below:`
        )
        .setFooter({ text: 'InSightX HQ • Your feedback helps us improve' })
        .setTimestamp();

    const starEmojiId = getEmojiId(EMOJIS.VERIFIED);
    const ratingRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ticket_rate_${ticket.id}_1`).setLabel('1 Star').setStyle(ButtonStyle.Secondary).setEmoji(starEmojiId),
        new ButtonBuilder().setCustomId(`ticket_rate_${ticket.id}_2`).setLabel('2 Stars').setStyle(ButtonStyle.Secondary).setEmoji(starEmojiId),
        new ButtonBuilder().setCustomId(`ticket_rate_${ticket.id}_3`).setLabel('3 Stars').setStyle(ButtonStyle.Secondary).setEmoji(starEmojiId),
        new ButtonBuilder().setCustomId(`ticket_rate_${ticket.id}_4`).setLabel('4 Stars').setStyle(ButtonStyle.Primary).setEmoji(starEmojiId),
        new ButtonBuilder().setCustomId(`ticket_rate_${ticket.id}_5`).setLabel('5 Stars').setStyle(ButtonStyle.Success).setEmoji(starEmojiId)
    );

    await sendDiscordDm(client, ticket.discord_user_id, ratingEmbed, [ratingRow]);

    const msgText = `${EMOJIS.SECURITY} **Ticket Closed** by <@${closedById}>.\n` +
        `• **Reason:** ${reason || 'Issue resolved'}\n` +
        `• HTML web transcript sent to <#${CONFIG.TRANSCRIPT_CHANNEL_ID}> & creator DM\n` +
        `• Feedback request DM sent to <@${ticket.discord_user_id}>\n\n` +
        `*This channel will be deleted in 5 seconds...*`;

    if (replyTarget) {
        if (replyTarget.replied || replyTarget.deferred) {
            await replyTarget.editReply(msgText).catch(() => {});
        } else {
            await replyTarget.reply(msgText).catch(() => {});
        }
    } else {
        await channel.send(msgText).catch(() => {});
    }

    setTimeout(() => {
        channel?.delete('Ticket closed with HTML transcript').catch(() => {});
    }, 5000);
}

/**
 * Handles rating button click from user DM.
 */
export async function handleRateTicket(interaction) {
    const parts = interaction.customId.split('_'); // ticket_rate_{ticketId}_{stars}
    const ticketId = parts[2];
    const stars = parseInt(parts[3], 10) || 5;
    const supabase = getSupabase();

    const { data: ticket } = await supabase
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .maybeSingle();

    // Log rating to database
    try {
        await supabase
            .from('support_tickets')
            .update({ rating: stars })
            .eq('id', ticketId);
    } catch {}

    const starString = EMOJIS.VERIFIED.repeat(stars);

    // Disable buttons and update DM
    const updatedEmbed = new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.SUCCESS} Thank You for Your Feedback!`)
        .setDescription(
            `You rated your experience **${stars} / 5 Stars** (${starString}).\n\n` +
            `Thank you for using **InSightX HQ** support! If you ever need help again, feel free to open a new ticket anytime.`
        )
        .setFooter({ text: 'InSightX HQ Support' })
        .setTimestamp();

    await interaction.update({ embeds: [updatedEmbed], components: [] });

    // Send rating notification to transcript channel
    if (CONFIG.TRANSCRIPT_CHANNEL_ID) {
        try {
            const transcriptChannel = await interaction.client.channels.fetch(CONFIG.TRANSCRIPT_CHANNEL_ID).catch(() => null);
            if (transcriptChannel && transcriptChannel.isTextBased()) {
                const feedbackEmbed = new EmbedBuilder()
                    .setColor(CONFIG.COLORS.SUCCESS)
                    .setTitle(`${EMOJIS.VERIFIED} Feedback Received — Ticket #${ticket?.ticket_number || ''}`)
                    .setDescription(
                        `**Customer:** <@${interaction.user.id}> (\`${interaction.user.id}\`)\n` +
                        `**Category:** \`${ticket?.subject || 'Support'}\`\n` +
                        `**Rating:** **${stars} / 5 Stars** ${starString}\n` +
                        `**Claimed Staff:** ${ticket?.assigned_to ? `<@${ticket.assigned_to}>` : '`None`'}`
                    )
                    .setTimestamp();

                await transcriptChannel.send({ embeds: [feedbackEmbed] });
            }
        } catch (err) {
            console.error('[TicketSystem] Error logging rating to transcript channel:', err.message);
        }
    }
}
