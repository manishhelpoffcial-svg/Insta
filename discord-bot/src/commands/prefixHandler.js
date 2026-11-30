import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder, AttachmentBuilder } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { getSupabase } from '../database/supabaseClient.js';
import { isAdministrator } from '../interactions/buttons/approve_payment.js';
import { createProductSelectEmbed, createPaymentRejectedEmbed, createUserCredentialsDmEmbed, createPasswordResetDmEmbed, createLicenseKeyDmEmbed } from '../embeds/customerEmbeds.js';
import { createLicenseKey, getLicenseKey, listLicenseKeys, resetLicenseKeyDevice, revokeLicenseKey } from '../database/licenseManager.js';
import { createHelpEmbed, buildHelpPayload, createAdminHelpEmbed, buildAdminHelpPayload } from './help.js';
import { buildPlansEmbed, buildPlansComponents } from './plans.js';
import { getUserAccountEmbed } from './account.js';
import { buildCustomerProfileEmbed } from './customer/profile.js';
import { buildSubscriptionEmbed } from './customer/subscription.js';
import { buildUsageEmbed } from './customer/usage.js';
import { buildPaymentHistoryEmbed } from './customer/payments.js';
import { changeUserPassword, linkAccount, unlinkAccount } from './customer/accountAuth.js';
import { createTicket, addTicketMessage } from './customer/support.js';
import { executeCloseTicketWithReason } from '../tickets/ticketSystem.js';
import { findUser, updateUserAccountStatus, extendUserSubscription, getSystemStatistics } from '../admin/adminActions.js';
import { getOrCreateAccount } from '../accounts/accountManager.js';
import { provisionSubscription } from '../subscriptions/subscriptionManager.js';
import { sendDiscordDm } from '../notifications/notifier.js';
import { sendPaymentRejectedLog } from '../payments/paymentLogger.js';
import { approveAndFulfillPayment } from '../payments/paymentFulfillment.js';
import { createCustomerOverviewEmbed } from '../embeds/adminEmbeds.js';
import { formatCurrency, formatDate } from '../utils/validators.js';
import { processEmojiZip, buildEmojiUploadEmbed } from './admin/uploadEmojis.js';
import { buildAccountListPayload } from './admin/accountList.js';
import { buildAdminDashboardPayload } from '../admin/adminDashboard.js';
import { executeInvoiceGeneration } from './admin/invoiceCmd.js';
import { handlePrefixGiveaway } from './admin/giveawayCmd.js';
import { logUserManagement, logSubscription, logSecurity } from '../utils/channelLogger.js';
import { getUserInvitesData, getGuildInviteLeaderboard } from '../invites/inviteTracker.js';
import { EMOJIS, getEmojiId } from '../utils/emojis.js';
import { CONFIG } from '../../config/constants.js';

export async function handlePrefixCommand(message) {
    const rawContent = message.content.trim();
    let prefix = null;
    if (rawContent.startsWith('.')) {
        prefix = '.';
    } else if (rawContent.startsWith('-')) {
        prefix = '-';
    }

    if (!prefix) return false;

    const withoutPrefix = rawContent.slice(prefix.length).trim();
    if (!withoutPrefix) return false;

    const parts = withoutPrefix.split(/\s+/);
    const command = parts[0].toLowerCase();
    const args = parts.slice(1);

    // If prefix is '-', only process invite-related commands
    if (prefix === '-' && !['i', 'invite', 'invites', 'ilb', 'ileaderboard'].includes(command)) {
        return false;
    }

    const isAdmin = isAdministrator(message.member) || message.author.id === '1120295079026888715' || (CONFIG.OWNER_ID && message.author.id === CONFIG.OWNER_ID);

    // ==========================================
    // 1. CUSTOMER COMMANDS
    // ==========================================

    // ==========================================
    // INVITE TRACKER & LEADERBOARD COMMANDS
    // ==========================================
    // Leaderboard: .invites lb / .invites leaderboard / .ilb / -ilb / .ileaderboard / -ileaderboard
    if (
        command === 'ilb' ||
        command === 'ileaderboard' ||
        ((command === 'invites' || command === 'invite' || command === 'i') && ['lb', 'leaderboard', 'top'].includes(args[0]?.toLowerCase()))
    ) {
        if (!message.guild) {
            await message.reply(`${EMOJIS.ERROR} Invite commands can only be used inside a server.`);
            return true;
        }

        const waitMsg = await message.reply(`${EMOJIS.REFRESH || '🔄'} Calculating invite rankings...`);
        try {
            const leaderboard = await getGuildInviteLeaderboard(message.guild, 10);
            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.PRIMARY || 0x5865F2)
                .setTitle(`${EMOJIS.TROPHY || '🏆'} InSightX HQ — Server Invite Leaderboard`)
                .setDescription(
                    `Top inviters in **${message.guild.name}**:\n\n` +
                    (leaderboard.length === 0
                        ? `*No invite joins recorded yet.*`
                        : leaderboard.map((entry, index) => {
                            const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `\`#${index + 1}\``;
                            return `${medal} <@${entry.userId}> (\`@${entry.user?.username || entry.userId}\`)\n` +
                                   `┗ **${entry.totalUses}** joins • \`${entry.codeCount}\` active link${entry.codeCount === 1 ? '' : 's'} (Top: \`${entry.topCode}\`)`;
                        }).join('\n\n')
                    )
                )
                .setFooter({ text: `InSightX HQ • Server Invite Leaderboard • discord.gg` })
                .setTimestamp();

            await waitMsg.edit({ content: null, embeds: [embed] });
        } catch (err) {
            console.error('[Invite Leaderboard Error]', err);
            await waitMsg.edit({ content: `${EMOJIS.ERROR} Failed to fetch invite leaderboard: ${err.message}` });
        }
        return true;
    }

    // User Invites: -i [@user] / .i [@user] / .invites [@user] / .invite [@user]
    if (command === 'i' || command === 'invite' || command === 'invites') {
        if (!message.guild) {
            await message.reply(`${EMOJIS.ERROR} Invite commands can only be used inside a server.`);
            return true;
        }

        let targetUser = message.mentions.users.first();
        if (!targetUser && args[0] && /^\d+$/.test(args[0])) {
            targetUser = await message.client.users.fetch(args[0]).catch(() => null);
        }
        if (!targetUser) {
            targetUser = message.author;
        }

        const isSelf = targetUser.id === message.author.id;
        const waitMsg = await message.reply(`${EMOJIS.REFRESH || '🔄'} Fetching invite stats for <@${targetUser.id}>...`);

        try {
            const inviteData = await getUserInvitesData(message.guild, targetUser.id);

            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.INFO || 0x5865F2)
                .setTitle(`${EMOJIS.USER} Invite Tracker • ${targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ dynamic: true, size: 256 }))
                .setDescription(
                    `Invite statistics for ${isSelf ? 'your account' : `<@${targetUser.id}>`} in **${message.guild.name}**:\n\n` +
                    `• ${EMOJIS.STAR || '⭐'} **Total Joins:** \`${inviteData.totalUses}\`\n` +
                    `• ${EMOJIS.TROPHY || '🏆'} **Server Rank:** \`#${inviteData.rank}\` of ${inviteData.totalInviters} inviters\n` +
                    `• ${EMOJIS.LINK} **Active Invite Links:** \`${inviteData.codes.length}\`\n`
                );

            if (inviteData.codes.length > 0) {
                const codeList = inviteData.codes.slice(0, 5).map((c, i) => {
                    const maxStr = c.maxUses > 0 ? `/${c.maxUses}` : ' (unlimited)';
                    return `\`${i + 1}.\` [discord.gg/${c.code}](${c.url}) — **${c.uses}** uses${maxStr} (#${c.channel})`;
                }).join('\n');

                embed.addFields({
                    name: `${EMOJIS.ATTACHMENT || '🔗'} Active Invite Codes`,
                    value: codeList + (inviteData.codes.length > 5 ? `\n*...and ${inviteData.codes.length - 5} more*` : '')
                });
            } else {
                embed.addFields({
                    name: `${EMOJIS.ATTACHMENT || '🔗'} Active Invite Codes`,
                    value: `*No active invite links created by this user yet.*`
                });
            }

            embed.setFooter({ text: `Requested by @${message.author.username} • InSightX Invites` })
                .setTimestamp();

            await waitMsg.edit({ content: null, embeds: [embed] });
        } catch (err) {
            console.error('[User Invites Error]', err);
            await waitMsg.edit({ content: `${EMOJIS.ERROR} Failed to fetch user invites: ${err.message}` });
        }
        return true;
    }

    // .help / .commands
    if (command === 'help' || command === 'commands') {
        await message.reply(buildHelpPayload('overview'));
        return true;
    }

    // .adhelp / .adminhelp / .ahelp
    if (command === 'adhelp' || command === 'adminhelp' || command === 'ahelp') {
        if (!isAdmin) {
            await message.reply(`${EMOJIS.ERROR} Administrator access required.`);
            return true;
        }
        await message.reply(buildAdminHelpPayload('overview'));
        return true;
    }

    // .ping
    if (command === 'ping') {
        const start = Date.now();
        const sent = await message.reply(`${EMOJIS.REFRESH} Calculating network latency...`);
        const latency = Date.now() - start;

        const embed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.SUCCESS)
            .setTitle(`${EMOJIS.SYSTEM} InSightX HQ — Ping Telemetry`)
            .addFields(
                { name: `${EMOJIS.SERVER} Message Latency`, value: `\`${latency}ms\``, inline: true },
                { name: `${EMOJIS.API} WebSocket Gateway`, value: `\`${message.client.ws.ping}ms\``, inline: true }
            );

        await sent.edit({ content: null, embeds: [embed] });
        return true;
    }

    // .profile / .myaccount / .dashboard / .account / .me
    if (['profile', 'myaccount', 'dashboard', 'account', 'me'].includes(command)) {
        const embed = await buildCustomerProfileEmbed(message.author.id);
        await message.reply({ embeds: [embed] });
        return true;
    }

    // .subscription / .expiry
    if (command === 'subscription' || command === 'expiry') {
        if (args.length === 0 || !isAdmin) {
            const embed = await buildSubscriptionEmbed(message.author.id);
            await message.reply({ embeds: [embed] });
            return true;
        }
    }

    // .myusage / .mylimit
    if (command === 'myusage' || command === 'mylimit') {
        const embed = await buildUsageEmbed(message.author.id);
        await message.reply({ embeds: [embed] });
        return true;
    }

    // .payment-history / .payment-status
    if (command === 'payment-history' || command === 'payment-status') {
        const embed = await buildPaymentHistoryEmbed(message.author.id);
        await message.reply({ embeds: [embed] });
        return true;
    }

    // .plans / .pricing
    if (command === 'plans' || command === 'pricing') {
        const embed = await buildPlansEmbed();
        const components = buildPlansComponents();
        await message.reply({ embeds: [embed], components });
        return true;
    }

    // .purchase / .buy
    if (command === 'purchase' || command === 'buy') {
        const supabase = getSupabase();
        const { data: products, error } = await supabase.from('products').select('*').eq('is_active', true);

        if (error || !products || products.length === 0) {
            await message.reply(`${EMOJIS.ERROR} No active products are currently available in the catalog.`);
            return true;
        }

        const embed = createProductSelectEmbed();
        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('select_product')
            .setPlaceholder('👉 Choose a product to purchase...')
            .addOptions(
                products.map(p => ({
                    label: p.product_name,
                    description: p.description ? p.description.slice(0, 100) : 'Full creator tools access',
                    value: p.id,
                    emoji: '1574679528972746842'
                }))
            );

        const row = new ActionRowBuilder().addComponents(selectMenu);
        await message.reply({ embeds: [embed], components: [row] });
        return true;
    }

    // .change-password <new_password>
    if (command === 'change-password') {
        const newPass = args[0];
        if (!newPass) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.change-password <new_password_min_6_chars>\``);
        try {
            const profile = await changeUserPassword(message.author.id, newPass);
            await message.reply(`${EMOJIS.SUCCESS} Password for \`@${profile.username}\` updated successfully!`);
        } catch (err) {
            await message.reply(`${EMOJIS.ERROR} ${err.message}`);
        }
        return true;
    }

    // .link-account <username>
    if (command === 'link-account') {
        const username = args[0];
        if (!username) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.link-account <username>\``);
        try {
            const profile = await linkAccount(message.author.id, username);
            await message.reply(`${EMOJIS.VERIFIED} Account \`@${profile.username}\` is now securely linked to your Discord profile!`);
        } catch (err) {
            await message.reply(`${EMOJIS.ERROR} ${err.message}`);
        }
        return true;
    }

    // .unlink-account
    if (command === 'unlink-account') {
        try {
            const profile = await unlinkAccount(message.author.id);
            await message.reply(`${EMOJIS.SUCCESS} Account \`@${profile.username}\` unlinked from Discord.`);
        } catch (err) {
            await message.reply(`${EMOJIS.ERROR} ${err.message}`);
        }
        return true;
    }

    // .forgot-password
    if (command === 'forgot-password') {
        await message.reply(`${EMOJIS.SECURITY} Credentials & resets are managed directly in Discord. Use \`.change-password <new_password>\` or reach out via \`.support create\`.`);
        return true;
    }

    // .support
    if (command === 'support') {
        const subAction = (args[0] || '').toLowerCase();
        const supabase = getSupabase();

        if (subAction === 'create') {
            const subject = args.slice(1).join(' ').trim();
            if (!subject) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.support create <description of issue>\``);
            const ticket = await createTicket(message.author.id, subject);
            return message.reply(`${EMOJIS.TICKET} Support Ticket **#${ticket.ticket_number}** created! Our team will review it.`);
        }

        if (subAction === 'reply') {
            const num = parseInt(args[1], 10);
            const text = args.slice(2).join(' ').trim();
            if (isNaN(num) || !text) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.support reply <ticket_number> <message>\``);
            await addTicketMessage(num, message.author.id, message.author.username, isAdmin, text);
            return message.reply(`${EMOJIS.SUCCESS} Reply added to Ticket **#${num}**.`);
        }

        if (subAction === 'close') {
            const num = parseInt(args[1], 10);
            if (isNaN(num)) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.support close <ticket_number>\``);
            await supabase.from('support_tickets').update({ status: 'closed', updated_at: new Date().toISOString() }).eq('ticket_number', num);
            return message.reply(`${EMOJIS.SUCCESS} Ticket **#${num}** closed.`);
        }

        if (subAction === 'reopen') {
            const num = parseInt(args[1], 10);
            if (isNaN(num)) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.support reopen <ticket_number>\``);
            await supabase.from('support_tickets').update({ status: 'reopened', updated_at: new Date().toISOString() }).eq('ticket_number', num);
            return message.reply(`${EMOJIS.REFRESH} Ticket **#${num}** reopened.`);
        }

        if (subAction === 'list') {
            let q = supabase.from('support_tickets').select('*').order('created_at', { ascending: false }).limit(10);
            if (!isAdmin) q = q.eq('discord_user_id', message.author.id);
            const { data: tickets } = await q;

            if (!tickets || tickets.length === 0) return message.reply(`${EMOJIS.SUPPORT} No support tickets found.`);
            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.INFO)
                .setTitle(`${EMOJIS.SUPPORT} Support Tickets Registry`)
                .setDescription(tickets.map(t => `${EMOJIS.TICKET} **#${t.ticket_number}** — \`${t.status}\` — ${t.subject}`).join('\n'));
            return message.reply({ embeds: [embed] });
        }

        return message.reply(`${EMOJIS.SUPPORT} **Support Commands:**\n• \`.support create <subject>\`\n• \`.support reply <ticket_id> <msg>\`\n• \`.support close <ticket_id>\`\n• \`.support list\``);
    }

    // .upi <amount> [customer_remark]
    if (command === 'upi') {
        const amountStr = args[0];
        if (!amountStr) {
            return message.reply(`${EMOJIS.WARNING || '⚠️'} **Usage:** \`.upi <amount> [customer_remark]\`\n**Example:** \`.upi 499\` or \`.upi 499 Pro License\``);
        }

        const amount = parseFloat(amountStr.replace(/[^0-9.]/g, ''));
        if (isNaN(amount) || amount <= 0) {
            return message.reply(`${EMOJIS.ERROR || '❌'} Please specify a valid amount (e.g. \`.upi 499\`).`);
        }

        const customRemark = args.slice(1).join(' ').trim() || `IX-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        const pa = encodeURIComponent(CONFIG.UPI_ID.trim());
        const pn = encodeURIComponent(CONFIG.MERCHANT_NAME.trim());
        const am = encodeURIComponent(amount.toFixed(2));
        const tn = encodeURIComponent(customRemark.slice(0, 30));
        const upiLink = `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(upiLink)}`;

        const embed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.INFO)
            .setTitle(`${EMOJIS.UPI} Instant UPI Payment — ${formatCurrency(amount)}`)
            .setDescription(
                `Please scan the QR code below or use the payment details to complete your UPI transfer.\n\n` +
                `**Payment Instructions:**\n` +
                `1. Scan the QR code using any UPI app (PhonePe, Google Pay, Paytm, etc.).\n` +
                `2. Verify the Payee Name matches **${CONFIG.MERCHANT_NAME}**.\n` +
                `3. **IMPORTANT:** Copy & paste the **Customer Remark** below into your UPI app's Note/Remark field!`
            )
            .addFields(
                { name: `${EMOJIS.UPI} Merchant UPI ID`, value: `\`${CONFIG.UPI_ID}\``, inline: true },
                { name: `${EMOJIS.USER} Payee Name`, value: `\`${CONFIG.MERCHANT_NAME}\``, inline: true },
                { name: `${EMOJIS.MONEY} Exact Amount`, value: `**${formatCurrency(amount)}**`, inline: true },
                { name: `${EMOJIS.CHAT} Customer Remark (Add in UPI note)`, value: `\`\`\`\n${customRemark}\n\`\`\``, inline: false },
                { name: `${EMOJIS.LINK} Direct UPI Link`, value: `[Tap to Pay via UPI App](${upiLink})`, inline: false }
            )
            .setImage(qrUrl)
            .setFooter({ text: 'InSightX HQ • Take a screenshot after payment and send it here' })
            .setTimestamp();

        return message.reply({ embeds: [embed] });
    }

    // .ticket close [reason] / .ticketclose [reason] / .close [reason]
    if (['ticket', 'ticketclose', 'close'].includes(command)) {
        let sub = (args[0] || '').toLowerCase();
        let reason = args.slice(1).join(' ').trim();
        if (command === 'close' || command === 'ticketclose') {
            reason = args.join(' ').trim();
            sub = 'close';
        }

        if (sub === 'close') {
            const supabase = getSupabase();
            const { data: ticket } = await supabase
                .from('support_tickets')
                .select('*')
                .eq('channel_id', message.channel.id)
                .single();

            if (!ticket) {
                return message.reply(`${EMOJIS.ERROR} This command can only be used inside an active ticket channel.`);
            }

            const isOwner = ticket.discord_user_id === message.author.id;
            if (!isAdmin && !isOwner) {
                return message.reply(`${EMOJIS.ERROR} Only staff or the ticket creator can close this ticket.`);
            }

            const closeReason = reason || 'Issue resolved / Support inquiry completed';
            await executeCloseTicketWithReason({
                channel: message.channel,
                ticket,
                closedById: message.author.id,
                reason: closeReason,
                client: message.client
            });
            return true;
        }

        if (sub === 'claim') {
            if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
            const supabase = getSupabase();
            const { data: ticket } = await supabase
                .from('support_tickets')
                .select('*')
                .eq('channel_id', message.channel.id)
                .single();

            if (!ticket) return message.reply(`${EMOJIS.ERROR} Not an active ticket channel.`);
            await supabase.from('support_tickets').update({ assigned_to: message.author.id }).eq('id', ticket.id);
            return message.reply(`${EMOJIS.SUCCESS} Ticket claimed by <@${message.author.id}>.`);
        }
    }

    // ==========================================
    // 2. ADMINISTRATOR & OWNER COMMANDS
    // ==========================================

    // .dashboard / .admindashboard
    if (['dashboard', 'admindashboard'].includes(command)) {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const payload = await buildAdminDashboardPayload();
        await message.reply(payload);
        return true;
    }

    // .account-list / .accounts / .accountlist [page]
    if (['account-list', 'accounts', 'accountlist'].includes(command)) {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const page = parseInt(args[0], 10) || 1;
        const payload = await buildAccountListPayload(page);
        await message.reply(payload);
        return true;
    }

    // .invoice <@user|id> <amount> [paid|unpaid] [remark...]
    if (command === 'invoice') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);

        if (args.length < 2) {
            return message.reply(
                `${EMOJIS.WARNING} **Usage:** \`.invoice <@user|user_id> <amount> [paid|unpaid] [remark...]\`\n` +
                `*Examples:*\n` +
                `• \`.invoice @user 499 unpaid 1-Month Instagram Access\`\n` +
                `• \`.invoice 112233445566 999 paid Verified UPI Transfer\``
            );
        }

        // Parse target user
        const userArg = args[0];
        const match = userArg.match(/^<@!?(\d+)>$/) || userArg.match(/^(\d+)$/);
        const targetUserId = match ? match[1] : null;

        let targetUser = message.mentions.users.first();
        if (!targetUser && targetUserId) {
            try {
                targetUser = await message.client.users.fetch(targetUserId);
            } catch (_) {}
        }

        if (!targetUser) {
            return message.reply(`${EMOJIS.ERROR} Could not find customer. Please tag the user (\`@user\`) or provide a valid Discord user ID.`);
        }

        // Parse amount
        const amount = parseFloat(args[1]);
        if (isNaN(amount) || amount <= 0) {
            return message.reply(`${EMOJIS.ERROR} Please enter a valid numerical amount in INR (e.g. \`499\`).`);
        }

        // Parse status & remark
        let status = 'unpaid';
        let remarkStartIdx = 2;
        if (args[2] && ['paid', 'unpaid'].includes(args[2].toLowerCase())) {
            status = args[2].toLowerCase();
            remarkStartIdx = 3;
        }

        const remark = args.slice(remarkStartIdx).join(' ') || 'InSightX HQ VIP Subscription';

        const loadingMsg = await message.reply(`${EMOJIS.REFRESH} Generating professional box-shaped invoice and dispatching...`);

        try {
            const result = await executeInvoiceGeneration({
                targetUser,
                adminUser: message.author,
                amount,
                status,
                remark,
                client: message.client
            });

            const channelNotice = result.dmSent
                ? `${EMOJIS.SUCCESS} **Invoice #${result.invoiceNumber} successfully created and dispatched to <@${targetUser.id}>'s DM.**`
                : `${EMOJIS.WARNING} **Invoice #${result.invoiceNumber} created, but could not DM <@${targetUser.id}>** *(User has DMs disabled)*.`;

            await message.reply({
                content: `${channelNotice}\nAdmin Issuer: <@${message.author.id}> | Customer: <@${targetUser.id}>`,
                embeds: [result.embed],
                files: result.files
            });
            await loadingMsg.delete().catch(() => {});
        } catch (err) {
            console.error('[Prefix Invoice Error]', err);
            await loadingMsg.edit({
                content: `${EMOJIS.ERROR} Failed to generate invoice: ${err.message}`
            }).catch(() => {});
        }
        return true;
    }

    // .giveaway / .gstart / .gend / .greroll
    if (['giveaway', 'gstart', 'gend', 'greroll'].includes(command)) {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        await handlePrefixGiveaway(message, args, command);
        return true;
    }

    // .createkey shortcut
    if (command === 'createkey') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        args = ['create', ...args];
        command = 'key';
    }

    // .key <subcommand>
    if (command === 'key') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const sub = (args[0] || '').toLowerCase();
        const target = args[1];

        if (sub === 'create') {
            let durationDays = 30;
            let targetDiscordUser = message.mentions.users.first() || null;
            let notesList = [];

            const remainingArgs = args.slice(1);
            for (const arg of remainingArgs) {
                if (arg.startsWith('<@') || /^\d{17,20}$/.test(arg)) {
                    if (!targetDiscordUser && /^\d{17,20}$/.test(arg)) {
                        targetDiscordUser = await message.client.users.fetch(arg).catch(() => null);
                    }
                } else if (/^(\d+)[dD]?$/.test(arg) || arg.toLowerCase() === 'lifetime') {
                    durationDays = arg.toLowerCase() === 'lifetime' ? 36500 : parseInt(arg, 10);
                } else {
                    notesList.push(arg);
                }
            }

            const notes = notesList.join(' ');
            const planName = durationDays >= 36500 ? 'Lifetime License' : `${durationDays} Days License`;

            const keyData = await createLicenseKey({
                durationDays,
                notes: notes || (targetDiscordUser ? `Assigned to <@${targetDiscordUser.id}>` : ''),
                createdBy: message.author.tag,
                planName
            });

            let dmStatus = '';
            if (targetDiscordUser) {
                const dmEmbed = createLicenseKeyDmEmbed({
                    keyCode: keyData.key_code,
                    durationDays,
                    planName,
                    createdBy: message.author.tag
                });
                const sent = await sendDiscordDm(message.client, targetDiscordUser.id, dmEmbed);
                dmStatus = sent
                    ? `\n📬 **Auto DM:** License key sent directly to <@${targetDiscordUser.id}>!`
                    : `\n⚠️ **Auto DM:** Could not DM <@${targetDiscordUser.id}> (DMs closed).`;
            }

            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.SUCCESS)
                .setTitle(`${EMOJIS.KEY} License Key Generated (New Login Auth)`)
                .setDescription(
                    `New login auth license key created successfully!\n\n` +
                    `**License Key:**\n` +
                    `\`\`\`\n${keyData.key_code}\n\`\`\`\n` +
                    `• **Plan / Validity:** \`${planName}\`\n` +
                    `• **Hardware Lock:** \`New Login Auth (1 Phone per Key)\`\n` +
                    `• **Status:** \`Active (Unbound — locks on first login)\`\n` +
                    (targetDiscordUser ? `• **Assigned User:** <@${targetDiscordUser.id}>\n` : '') +
                    (notes ? `• **Notes:** ${notes}\n` : '') +
                    dmStatus
                )
                .setFooter({ text: `Created by ${message.author.tag} • Tap & copy key above` })
                .setTimestamp();

            await logSecurity(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.SUCCESS)
                .setTitle(`${EMOJIS.KEY} License Key Created`)
                .setDescription(`Admin <@${message.author.id}> generated key \`${keyData.key_code}\` (${planName}) for ${targetDiscordUser ? `<@${targetDiscordUser.id}>` : 'unassigned'}.`)
                .setTimestamp()
            );

            return message.reply({ embeds: [embed] });
        }

        if (sub === 'unlock' || sub === 'reset') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.key reset <license_key>\``);
            const updated = await resetLicenseKeyDevice(target);
            if (!updated) return message.reply(`${EMOJIS.ERROR} License key not found: \`${target}\``);

            await logSecurity(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.WARNING)
                .setTitle(`${EMOJIS.UNLOCK} License Device Lock Cleared`)
                .setDescription(`Admin <@${message.author.id}> reset device lock for key \`${target.toUpperCase()}\`.`)
                .setTimestamp()
            );

            return message.reply(`${EMOJIS.SUCCESS} Device lock cleared for key \`${target.toUpperCase()}\`. The key can now be activated once on a new phone.`);
        }

        if (sub === 'revoke' || sub === 'ban') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.key revoke <license_key>\``);
            const updated = await revokeLicenseKey(target);
            if (!updated) return message.reply(`${EMOJIS.ERROR} License key not found: \`${target}\``);

            return message.reply(`${EMOJIS.SUCCESS} License key \`${target.toUpperCase()}\` has been **revoked**.`);
        }

        if (sub === 'info') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.key info <license_key>\``);
            const keyData = await getLicenseKey(target);
            if (!keyData) return message.reply(`${EMOJIS.ERROR} License key not found: \`${target}\``);

            const statusStr = !keyData.is_active ? `${EMOJIS.EXPIRED} Revoked` : (keyData.is_used ? `${EMOJIS.LOCK} Bound / Active` : `${EMOJIS.AWAITING} Unused (Pending First Activation)`);
            const embed = new EmbedBuilder()
                .setColor(keyData.is_active ? CONFIG.COLORS.INFO : CONFIG.COLORS.DANGER)
                .setTitle(`${EMOJIS.KEY} License Key Details: ${keyData.key_code}`)
                .addFields(
                    { name: 'Status', value: statusStr, inline: true },
                    { name: 'Plan', value: keyData.plan_name || `${keyData.duration_days} Days`, inline: true },
                    { name: 'Hardware Lock', value: 'New Login Auth (1 Phone)', inline: true },
                    { name: 'Bound Device ID', value: keyData.bound_device_id ? `\`${keyData.bound_device_id}\`` : '*Not yet locked*', inline: true },
                    { name: 'Device Name', value: keyData.bound_device_name || '*N/A*', inline: true },
                    { name: 'Created By', value: keyData.created_by || '*Unknown*', inline: true },
                    { name: 'Activated At', value: keyData.activated_at ? formatDate(keyData.activated_at) : '*Not activated*', inline: true },
                    { name: 'Expires At', value: keyData.expires_at ? formatDate(keyData.expires_at) : '*Not activated*', inline: true },
                    { name: 'Notes', value: keyData.notes || '*None*', inline: false }
                )
                .setTimestamp();

            return message.reply({ embeds: [embed] });
        }

        if (sub === 'list') {
            const limit = parseInt(args[1], 10) || 15;
            const keys = await listLicenseKeys(limit);
            if (!keys || keys.length === 0) {
                return message.reply(`${EMOJIS.INFO} No license keys found in the database.`);
            }

            const lines = keys.map(k => {
                const status = !k.is_active ? EMOJIS.EXPIRED : (k.bound_device_id ? EMOJIS.LOCK : EMOJIS.ONLINE);
                return `${status} \`${k.key_code}\` | ${k.plan_name || k.duration_days + 'd'} | ${k.bound_device_id ? 'Locked' : 'Unused'}`;
            });

            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.PRIMARY)
                .setTitle(`${EMOJIS.KEY} License Keys List (${keys.length})`)
                .setDescription(lines.join('\n'))
                .setFooter({ text: 'Locked = Bound to Device | Online = Unused | Expired = Revoked' })
                .setTimestamp();

            return message.reply({ embeds: [embed] });
        }

        return message.reply(`${EMOJIS.KEY} **Usage:** \`.key create [duration] [@user]\` | \`.key info <key>\` | \`.key reset <key>\` | \`.key revoke <key>\` | \`.key list\``);
    }

    // .apk / .download / .app — Official APK Download Card with v1.5 Google Drive link
    if (command === 'apk' || command === 'app' || command === 'download') {
        if (!isAdmin) {
            return message.reply(`${EMOJIS.ERROR} Administrator access required to generate the official APK download card.`);
        }

        const driveUrl = 'https://drive.google.com/file/d/1i46SzBY2wNVf4RxaZcitsSO_K2TNZ7vm/view?usp=drivesdk';
        const version = 'v1.5';

        const embed = new EmbedBuilder()
            .setColor(CONFIG.COLORS.PRIMARY)
            .setTitle(`${EMOJIS.PACKAGE} InSightX Mobile App — Official Release ${version}`)
            .setDescription(
                `The official Android production release for **InSightX** is ready for installation!\n\n` +
                `**Release Highlights & Changelog (${version}):**\n` +
                `• ${EMOJIS.KEY} **New Login Auth License Key** — Dedicated license key unlock screen; secure access with instant device activation.\n` +
                `• ${EMOJIS.INSTAGRAM} **Authentic Brand Design** — Resized top cursive brand logo matching the official scale and sharpness.\n` +
                `• ${EMOJIS.ANALYTICS} **Real-time Insights Sync** — Professional overview dashboard synced with actual views count & interactive edit mode.\n` +
                `• ${EMOJIS.SECURITY} **Credential-Free Security** — Account login & register forms removed; 100% authenticated via secure license keys.\n\n` +
                `**Installation & Activation Process:**\n` +
                `1. Click the **Download APK (${version})** button below to download and install the app on your Android phone (*Allow Install from Unknown Sources* if prompted).\n` +
                `2. Click **Buy License Key** below (or create a support ticket in <#${CONFIG.TICKET_PANEL_CHANNEL_ID}>) to purchase your **New Login Auth License Key**.\n` +
                `3. Open the app, enter your **New Login Auth License Key**, and tap **Activate Device & Unlock** to unlock full access.`
            )
            .addFields(
                { name: `${EMOJIS.PACKAGE} Package ID`, value: '`com.aistudio.instagram.kmpqrz`', inline: true },
                { name: `${EMOJIS.VERIFIED} Version`, value: `\`${version}\` (Build 15)`, inline: true },
                { name: `${EMOJIS.DEVICE} Supported OS`, value: '`Android 7.0+ (API 24-36)`', inline: true },
                { name: `${EMOJIS.ATTACHMENT} File Size`, value: '`~53 MB`', inline: true },
                { name: `${EMOJIS.SECURITY} Architecture`, value: '`arm64-v8a / universal`', inline: true },
                { name: `${EMOJIS.CALENDAR} Release Date`, value: `<t:${Math.floor(Date.now() / 1000)}:D>`, inline: true }
            )
            .setFooter({ text: `InSightX HQ • Verified Release Build • Issued by @${message.author.username}` })
            .setTimestamp();

        const actionRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setLabel(`Download APK (${version})`)
                .setStyle(ButtonStyle.Link)
                .setURL(driveUrl)
                .setEmoji(getEmojiId(EMOJIS.ATTACHMENT) || getEmojiId(EMOJIS.DEVICE_BIND)),
            new ButtonBuilder()
                .setCustomId('ticket_open_buy')
                .setLabel('Buy License Key')
                .setStyle(ButtonStyle.Success)
                .setEmoji(getEmojiId(EMOJIS.KEY) || getEmojiId(EMOJIS.TICKET))
        );

        return message.reply({
            embeds: [embed],
            components: [actionRow]
        });
    }

    // .createuser shortcut (deprecated - points to .key create)
    if (command === 'createuser') {
        return message.reply(`${EMOJIS.INFO || 'ℹ️'} Direct user creation has been replaced with New Login Auth License Keys. Please use \`.key create [duration] [@user]\` instead!`);
    }

    // .user <subcommand>
    if (command === 'user') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const sub = (args[0] || '').toLowerCase();
        const target = args[1];
        const supabase = getSupabase();

        if (sub === 'create') {
            return message.reply(`${EMOJIS.INFO || 'ℹ️'} Direct user creation has been replaced with Option A Hardware License Keys.\n👉 Use \`.key create [duration] [@user]\` to generate a 1-phone hardware locked key!`);
        }

        if (sub === 'list' || sub === 'accounts') {
            const page = parseInt(args[1], 10) || 1;
            const payload = await buildAccountListPayload(page);
            await message.reply(payload);
            return true;
        }

        if (sub === 'unlock-device' || sub === 'reset-device') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user unlock-device <username | discord_id | uuid>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);

            await supabase.from('device_sessions').delete().eq('user_id', profile.id);
            await supabase.from('profiles').update({ is_device_locked: false, locked_device_id: null, locked_at: null }).eq('id', profile.id);

            await logSecurity(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.WARNING)
                .setTitle(`${EMOJIS.SECURITY} Hardware Device Lock Cleared`)
                .setDescription(`Admin <@${message.author.id}> cleared hardware device lock for **@${profile.username}**.`)
                .setTimestamp()
            );

            return message.reply(`${EMOJIS.SUCCESS} Device lock cleared for \`@${profile.username}\`. The user can now log in once on a new device.`);
        }

        if (sub === 'create') {
            const username = args[1];
            if (!username) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user create <username> [password] [duration] [@user/discord_id]\``);

            let pass = null;
            let durationDays = 30;
            let targetDiscordUser = message.mentions.users.first() || null;

            // Parse remaining arguments for password, duration, and target user
            const remainingArgs = args.slice(2);
            for (const arg of remainingArgs) {
                if (arg.startsWith('<@') || /^\d{17,20}$/.test(arg)) {
                    if (!targetDiscordUser && /^\d{17,20}$/.test(arg)) {
                        targetDiscordUser = await message.client.users.fetch(arg).catch(() => null);
                    }
                } else if (/^(\d+)[dD]?$/.test(arg) || arg.toLowerCase() === 'lifetime') {
                    durationDays = arg.toLowerCase() === 'lifetime' ? 36500 : parseInt(arg, 10);
                } else if (!pass) {
                    pass = arg;
                }
            }

            const { profile, plainPassword } = await getOrCreateAccount({
                username,
                password: pass,
                discordUserId: targetDiscordUser ? targetDiscordUser.id : null
            });

            // Automatically provision subscription
            const { subscription } = await provisionSubscription({
                userId: profile.id,
                durationDays
            });

            let dmStatus = '';
            if (targetDiscordUser) {
                const dmEmbed = createUserCredentialsDmEmbed({
                    username: profile.username,
                    password: plainPassword,
                    createdBy: message.author.tag,
                    planName: subscription?.plans?.plan_name || `${durationDays} Days Plan`,
                    expiryDate: subscription?.expiry_date
                });
                const sent = await sendDiscordDm(message.client, targetDiscordUser.id, dmEmbed);
                dmStatus = sent
                    ? `\n📬 **Auto DM:** Login credentials sent directly to <@${targetDiscordUser.id}>!`
                    : `\n⚠️ **Auto DM:** Could not DM <@${targetDiscordUser.id}> (their direct messages may be closed).`;
            }

            // Log User Management
            await logUserManagement(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.SUCCESS)
                .setTitle(`${EMOJIS.USER_ADD} Account Provisioned via Prefix`)
                .addFields(
                    { name: 'Username', value: `@${profile.username}`, inline: true },
                    { name: 'UUID', value: `\`${profile.id}\``, inline: true },
                    { name: 'Discord', value: targetDiscordUser ? `<@${targetDiscordUser.id}>` : '*Unlinked*', inline: true },
                    { name: 'Validity', value: `${durationDays} Days`, inline: true },
                    { name: 'Expiry Date', value: subscription ? formatDate(subscription.expiry_date) : '*N/A*', inline: true }
                )
                .setTimestamp()
            );

            // Log Subscription
            await logSubscription(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.PLAN)
                .setTitle(`${EMOJIS.PLAN} Subscription Provisioned`)
                .setDescription(`Admin <@${message.author.id}> provisioned **${durationDays} days** for user **@${profile.username}**.`)
                .setTimestamp()
            );

            return message.reply(
                `${EMOJIS.USER_ADD} **User Account Created!**\n` +
                `• **Username:** ||${profile.username}||\n` +
                `• **Password:** ||${plainPassword}||\n` +
                `• **Validity:** **${durationDays} Days** (${formatDate(subscription?.expiry_date)})\n` +
                `• **Linked Discord:** ${targetDiscordUser ? `<@${targetDiscordUser.id}>` : '`Unlinked`'}${dmStatus}`
            );
        }

        if (sub === 'info') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user info <username | discord_id>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.INFO)
                .setTitle(`${EMOJIS.PROFILE} User Profile: @${profile.username}`)
                .addFields(
                    { name: 'UUID', value: `\`${profile.id}\``, inline: false },
                    { name: 'Account Status', value: `\`${profile.account_status.toUpperCase()}\``, inline: true },
                    { name: 'Discord', value: profile.discord_user_id ? `<@${profile.discord_user_id}>` : '`None`', inline: true }
                );
            return message.reply({ embeds: [embed] });
        }

        if (sub === 'ban' || sub === 'unban' || sub === 'suspend' || sub === 'unsuspend') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user ${sub} <target>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            const newStatus = (sub === 'unban' || sub === 'unsuspend') ? 'active' : (sub === 'ban' ? 'banned' : 'suspended');
            await updateUserAccountStatus(message.author.id, profile.id, newStatus);
            return message.reply(`${newStatus === 'active' ? EMOJIS.SUCCESS : EMOJIS.WARNING} Account \`@${profile.username}\` set to **${newStatus.toUpperCase()}**.`);
        }

        if (sub === 'reset-password') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user reset-password <target> [new_pass]\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            const newPass = args[2] || `Pass_${Math.random().toString(36).slice(-6)}!`;
            await supabase.auth.admin.updateUserById(profile.id, { password: newPass });

            let dmStatus = '';
            if (profile.discord_user_id) {
                const dmEmbed = createPasswordResetDmEmbed({
                    username: profile.username,
                    newPassword: newPass,
                    adminTag: message.author.tag
                });
                const sent = await sendDiscordDm(message.client, profile.discord_user_id, dmEmbed);
                dmStatus = sent
                    ? `\n📬 **Auto DM:** New password sent directly to <@${profile.discord_user_id}>!`
                    : `\n⚠️ **Auto DM:** Could not DM <@${profile.discord_user_id}> (user DMs may be closed).`;
            } else {
                dmStatus = '\nℹ️ **Auto DM:** No Discord account linked to this user.';
            }

            await logSecurity(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.WARNING)
                .setTitle(`${EMOJIS.SECURITY} Password Reset by Admin`)
                .setDescription(`Admin <@${message.author.id}> reset password for **@${profile.username}**.`)
                .addFields(
                    { name: 'User', value: `@${profile.username}`, inline: true },
                    { name: 'Discord', value: profile.discord_user_id ? `<@${profile.discord_user_id}>` : '*Not linked*', inline: true },
                    { name: 'Admin', value: `<@${message.author.id}>`, inline: true }
                )
                .setTimestamp()
            );

            return message.reply(
                `${EMOJIS.SECURITY} **Password Reset Successful!**\n` +
                `• **User:** \`@${profile.username}\`\n` +
                `• **New Password:** ||${newPass}||${dmStatus}`
            );
        }

        if (sub === 'delete') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.user delete <target>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            await supabase.from('profiles').delete().eq('id', profile.id);
            await supabase.auth.admin.deleteUser(profile.id).catch(() => {});
            return message.reply(`${EMOJIS.USER_REMOVE} Account \`@${profile.username}\` deleted.`);
        }

        return message.reply(`${EMOJIS.USERS} **Usage:** \`.user create\` | \`.user info\` | \`.user ban\` | \`.user suspend\` | \`.user reset-password\` | \`.user delete\``);
    }

    // .subscription <subcommand>
    if (command === 'subscription' && isAdmin && args.length > 0) {
        const sub = (args[0] || '').toLowerCase();
        const target = args[1];
        const supabase = getSupabase();

        if (sub === 'extend' || sub === 'add') {
            const days = parseInt(args[2], 10);
            if (!target || isNaN(days)) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.subscription extend <target> <days>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            const updated = await extendUserSubscription(message.author.id, profile.id, days);
            return message.reply(`${EMOJIS.SUCCESS} Subscription extended by **${days} days**. New expiry: **${formatDate(updated.expiry_date)}**`);
        }

        if (sub === 'expire') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.subscription expire <target>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            await supabase.from('subscriptions').update({ subscription_status: 'expired', expiry_date: new Date().toISOString() }).eq('user_id', profile.id);
            return message.reply(`${EMOJIS.EXPIRY} Subscription for \`@${profile.username}\` marked as expired.`);
        }

        if (sub === 'list' || sub === 'expired' || sub === 'expiring') {
            let q = supabase.from('subscriptions').select('*, profiles(username), plans(plan_name)').limit(10);
            if (sub === 'list') q = q.eq('subscription_status', 'active');
            if (sub === 'expired') q = q.eq('subscription_status', 'expired');
            const { data: subs } = await q;

            if (!subs || subs.length === 0) return message.reply(`${EMOJIS.SUBSCRIPTION} No matching subscriptions.`);
            const embed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.INFO)
                .setTitle(`${EMOJIS.SUBSCRIPTION} Subscriptions (${sub.toUpperCase()})`)
                .setDescription(subs.map(s => `${EMOJIS.PLAN} \`@${s.profiles?.username}\` — **${s.plans?.plan_name}** — ${formatDate(s.expiry_date)}`).join('\n'));
            return message.reply({ embeds: [embed] });
        }
    }

    // .payment <subcommand>
    if (command === 'payment') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const sub = (args[0] || '').toLowerCase();
        const ref = (args[1] || '').toUpperCase();
        const supabase = getSupabase();

        if (sub === 'received' || sub === 'add') {
            const firstArg = args[1];
            if (!firstArg) {
                return message.reply(`${EMOJIS.WARNING || '⚠️'} **Usage:** \`.payment received <amount> <@user> [duration]\` OR \`.payment received <payment_reference>\``);
            }

            if (firstArg.toUpperCase().startsWith('PAY-')) {
                const refCode = firstArg.toUpperCase();
                const { data: payment } = await supabase.from('payments').select('*, products(*), plans(*)').eq('payment_reference', refCode).single();
                if (!payment) return message.reply(`${EMOJIS.ERROR} Payment reference \`${refCode}\` not found.`);

                await approveAndFulfillPayment({
                    client: message.client,
                    payment,
                    adminId: message.author.id
                });

                return message.reply(`${EMOJIS.SUCCESS || '✅'} Payment \`${refCode}\` marked as received and approved! Credentials sent to user.`);
            }

            const amountNum = parseFloat(firstArg.replace(/[^0-9.]/g, ''));
            if (isNaN(amountNum) || amountNum <= 0) {
                return message.reply(`${EMOJIS.ERROR} Please specify a valid amount (e.g. \`.payment received 499 @user 30d\`).`);
            }

            let targetDiscordUser = message.mentions.users.first();
            let durationDays = 30;
            const remaining = args.slice(2);
            for (const arg of remaining) {
                if (arg.startsWith('<@') || /^\d{17,20}$/.test(arg)) {
                    if (!targetDiscordUser && /^\d{17,20}$/.test(arg)) {
                        targetDiscordUser = await message.client.users.fetch(arg).catch(() => null);
                    }
                } else if (/^(\d+)[dD]?$/.test(arg) || arg.toLowerCase() === 'lifetime') {
                    durationDays = arg.toLowerCase() === 'lifetime' ? 36500 : parseInt(arg, 10);
                }
            }

            if (!targetDiscordUser) {
                return message.reply(`${EMOJIS.WARNING} Please mention the user who paid (e.g. \`.payment received ${amountNum} @username 30d\`).`);
            }

            const planName = durationDays >= 36500 ? 'Lifetime License' : `${durationDays} Days License`;
            const keyData = await createLicenseKey({
                durationDays,
                notes: `Payment of ${formatCurrency(amountNum)} received by ${message.author.tag}`,
                createdBy: message.author.tag,
                planName
            });

            const paymentRef = `PAY-REC-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
            await supabase.from('payments').insert([{
                payment_reference: paymentRef,
                discord_user_id: targetDiscordUser.id,
                amount: amountNum,
                currency: 'INR',
                payment_status: 'approved',
                payment_method: 'UPI',
                reviewed_by: message.author.id,
                reviewed_at: new Date().toISOString(),
                created_at: new Date().toISOString()
            }]).catch(() => {});

            const dmEmbed = createLicenseKeyDmEmbed({
                keyCode: keyData.key_code,
                durationDays,
                planName,
                createdBy: message.author.tag
            });
            const sent = await sendDiscordDm(message.client, targetDiscordUser.id, dmEmbed);

            const receiptEmbed = new EmbedBuilder()
                .setColor(CONFIG.COLORS.SUCCESS)
                .setTitle(`${EMOJIS.RECEIPT} Payment Received & Verified`)
                .setDescription(
                    `Payment of **${formatCurrency(amountNum)}** has been recorded and verified!\n` +
                    `Hardware-locked Option A License Key provisioned and delivered.`
                )
                .addFields(
                    { name: 'Customer', value: `<@${targetDiscordUser.id}> (\`${targetDiscordUser.id}\`)`, inline: true },
                    { name: 'Amount Paid', value: `**${formatCurrency(amountNum)}**`, inline: true },
                    { name: 'Duration / Plan', value: `\`${planName}\``, inline: true },
                    { name: 'License Key', value: `\`\`\`\n${keyData.key_code}\n\`\`\``, inline: false },
                    { name: 'Payment Reference', value: `\`${paymentRef}\``, inline: true },
                    { name: 'Verified By', value: `<@${message.author.id}>`, inline: true },
                    { name: 'DM Status', value: sent ? `${EMOJIS.SUCCESS} Direct Message Delivered` : `${EMOJIS.WARNING} DM failed (DMs closed)`, inline: true }
                )
                .setFooter({ text: 'InSightX HQ • Payment Audit System' })
                .setTimestamp();

            await logSecurity(message.client, new EmbedBuilder()
                .setColor(CONFIG.COLORS.SUCCESS)
                .setTitle(`${EMOJIS.RECEIPT} Payment Received via Admin Command`)
                .setDescription(`Admin <@${message.author.id}> verified payment of **${formatCurrency(amountNum)}** from <@${targetDiscordUser.id}>. Key: \`${keyData.key_code}\``)
                .setTimestamp()
            );

            return message.reply({ embeds: [receiptEmbed] });
        }

        if (sub === 'pending') {
            const { data: list } = await supabase.from('payments').select('*, plans(*)').in('payment_status', ['pending_review', 'pending']).limit(10);
            if (!list || list.length === 0) return message.reply(`${EMOJIS.SUCCESS} No pending payments in review queue.`);
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.WARNING).setTitle(`${EMOJIS.PENDING} Payments Pending Review`)
                .setDescription(list.map(p => `${EMOJIS.TRANSACTION} \`${p.payment_reference}\` — ${formatCurrency(p.amount)} — <@${p.discord_user_id}>`).join('\n'));
            return message.reply({ embeds: [embed] });
        }

        if (sub === 'approve') {
            if (!ref) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.payment approve <payment_reference>\``);
            const { data: payment } = await supabase.from('payments').select('*, products(*), plans(*)').eq('payment_reference', ref).single();
            if (!payment) return message.reply(`${EMOJIS.ERROR} Payment ref \`${ref}\` not found.`);

            await approveAndFulfillPayment({
                client: message.client,
                payment,
                adminId: message.author.id
            });

            return message.reply(`${EMOJIS.APPROVE} Payment \`${ref}\` approved! Account credentials sent in Discord DM.`);
        }

        if (sub === 'reject') {
            if (!ref) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.payment reject <payment_reference> [reason]\``);
            const reason = args.slice(2).join(' ') || 'Verification unconfirmed';
            const { data: rejectedPayment } = await supabase
                .from('payments')
                .update({ payment_status: 'rejected', rejection_reason: reason, reviewed_by: message.author.id, reviewed_at: new Date().toISOString() })
                .eq('payment_reference', ref)
                .select()
                .maybeSingle();
            if (rejectedPayment) {
                await sendDiscordDm(
                    message.client,
                    rejectedPayment.discord_user_id,
                    createPaymentRejectedEmbed({ reference: rejectedPayment.payment_reference, reason })
                );
                await sendPaymentRejectedLog(message.client, {
                    payment: rejectedPayment,
                    reason,
                    adminId: message.author.id
                });
            }
            return message.reply(`${EMOJIS.REJECT} Payment \`${ref}\` rejected.`);
        }

        if (sub === 'refund') {
            if (!ref) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.payment refund <payment_reference>\``);
            const { data: p } = await supabase.from('payments').select('*').eq('payment_reference', ref).single();
            if (!p) return message.reply(`${EMOJIS.ERROR} Payment ref \`${ref}\` not found.`);
            await supabase.from('payments').update({ payment_status: 'refunded' }).eq('id', p.id);
            if (p.user_id) await supabase.from('subscriptions').update({ subscription_status: 'cancelled', expiry_date: new Date().toISOString() }).eq('user_id', p.user_id);
            return message.reply(`${EMOJIS.REFUND} Payment \`${ref}\` refunded and access cancelled.`);
        }

        if (sub === 'history' || sub === 'accepted' || sub === 'rejected') {
            let q = supabase.from('payments').select('*, plans(*)').order('created_at', { ascending: false }).limit(10);
            if (sub === 'accepted') q = q.eq('payment_status', 'approved');
            if (sub === 'rejected') q = q.eq('payment_status', 'rejected');
            const { data: list } = await q;

            if (!list || list.length === 0) return message.reply(`${EMOJIS.PAYMENT} No payments recorded.`);
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.INFO).setTitle(`${EMOJIS.PAYMENT} Payments (${sub.toUpperCase()})`)
                .setDescription(list.map(p => `${EMOJIS.TRANSACTION} \`${p.payment_reference}\` — ${formatCurrency(p.amount)} — \`${p.payment_status}\``).join('\n'));
            return message.reply({ embeds: [embed] });
        }
    }

    // .usage <subcommand>
    if (command === 'usage') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const sub = (args[0] || '').toLowerCase();
        const target = args[1];
        const supabase = getSupabase();

        if (sub === 'leaderboard') {
            const { data: list } = await supabase.from('user_usage').select('*, profiles(username)').order('monthly_count', { ascending: false }).limit(10);
            if (!list || list.length === 0) return message.reply(`${EMOJIS.USAGE} No usage records found.`);
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.PRIMARY).setTitle(`${EMOJIS.ANALYTICS} Top Action Leaderboard`)
                .setDescription(list.map((u, i) => `**${i + 1}.** \`@${u.profiles?.username}\` — **${u.monthly_count}** actions`).join('\n'));
            return message.reply({ embeds: [embed] });
        }

        if (sub === 'reset') {
            if (!target) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.usage reset <target>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            await supabase.from('user_usage').upsert({ user_id: profile.id, daily_count: 0 });
            return message.reply(`${EMOJIS.REFRESH} Usage counter reset for \`@${profile.username}\`.`);
        }

        if (sub === 'set-limit') {
            const limit = parseInt(args[2], 10);
            if (!target || isNaN(limit)) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.usage set-limit <target> <limit>\``);
            const profile = await findUser(target);
            if (!profile) return message.reply(`${EMOJIS.ERROR} User not found: \`${target}\``);
            await supabase.from('user_usage').upsert({ user_id: profile.id, custom_limit: limit });
            return message.reply(`${EMOJIS.LIMIT} Limit for \`@${profile.username}\` set to **${limit} actions**.`);
        }
    }

    // .owner <subcommand>
    if (command === 'owner') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Owner access required.`);
        const sub = (args[0] || '').toLowerCase();
        const supabase = getSupabase();

        if (sub === 'setup') {
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.SUCCESS).setTitle(`${EMOJIS.OWNER} InSightX HQ Setup Status`)
                .addFields(
                    { name: 'Database', value: '`ONLINE`', inline: true },
                    { name: 'Plans', value: '`7 Standard Plans (₹99 to ₹1,999)`', inline: true },
                    { name: 'Auth', value: '`Supabase Direct Credentials`', inline: true }
                );
            return message.reply({ embeds: [embed] });
        }

        if (sub === 'maintenance') {
            const mode = args[1] === 'true' || args[1] === 'on' || args[1] === '1';
            await supabase.from('bot_config').upsert({ key: 'maintenance_mode', value: mode });
            return message.reply(`${EMOJIS.SETTINGS} Maintenance mode: **${mode ? 'ACTIVE' : 'OFF'}**.`);
        }

        if (sub === 'broadcast') {
            const msg = args.slice(1).join(' ');
            if (!msg) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.owner broadcast <message>\``);
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.PRIMARY).setTitle(`${EMOJIS.OWNER} InSightX Broadcast`).setDescription(msg);
            await message.channel.send({ embeds: [embed] });
            return message.reply(`${EMOJIS.SUCCESS} Broadcast posted.`);
        }

        if (sub === 'set-prefix') {
            const p = args[1];
            if (!p) return message.reply(`${EMOJIS.WARNING} **Usage:** \`.owner set-prefix <prefix>\``);
            await supabase.from('bot_config').upsert({ key: 'prefix', value: p });
            return message.reply(`${EMOJIS.SUCCESS} Global prefix updated to \`${p}\``);
        }
    }

    // .system <subcommand>
    if (command === 'system') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator access required.`);
        const sub = (args[0] || '').toLowerCase();
        const stats = await getSystemStatistics();

        if (sub === 'status' || sub === 'stats') {
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.PRIMARY).setTitle(`${EMOJIS.SYSTEM} InSightX HQ Telemetry`)
                .addFields(
                    { name: `${EMOJIS.USERS} Users`, value: `Total: \`${stats.totalAccounts}\` | Active: \`${stats.activeAccounts}\``, inline: true },
                    { name: `${EMOJIS.SUBSCRIPTION} Subs`, value: `Active: \`${stats.activeSubs}\` | Expired: \`${stats.expiredSubs}\``, inline: true },
                    { name: `${EMOJIS.MONEY} Revenue`, value: `**${formatCurrency(stats.totalRevenue)}**`, inline: true },
                    { name: `${EMOJIS.SERVER} Uptime`, value: `\`${Math.floor(process.uptime() / 60)}m\``, inline: true }
                );
            return message.reply({ embeds: [embed] });
        }

        if (sub === 'uptime') {
            return message.reply(`${EMOJIS.SERVER} Bot Uptime: **${Math.floor(process.uptime() / 60)} minutes**`);
        }
    }

    // .uploademojis / .emojizip [prefix]
    if (command === 'uploademojis' || command === 'emojizip') {
        if (!isAdmin) return message.reply(`${EMOJIS.ERROR} Administrator or Owner access required.`);
        if (!message.guild) return message.reply(`${EMOJIS.ERROR} This command must be executed within a Discord server.`);

        const attachment = message.attachments.find(a => a.name?.toLowerCase().endsWith('.zip'));
        if (!attachment) {
            return message.reply(`${EMOJIS.WARNING} Please attach a \`.zip\` archive containing image files (PNG, JPG, WEBP, GIF) with your command:\n\`.uploademojis [optional_prefix]\``);
        }

        const prefix = (args[0] || '').trim();
        const progressMsg = await message.reply(`${EMOJIS.REFRESH} Downloading and preparing emoji ZIP archive...`);

        try {
            const results = await processEmojiZip({
                guild: message.guild,
                attachmentUrl: attachment.url,
                attachmentName: attachment.name,
                prefix,
                progressCallback: async (text) => {
                    await progressMsg.edit(text).catch(() => {});
                }
            });

            const embed = buildEmojiUploadEmbed({
                totalFound: results.totalFound,
                uploaded: results.uploaded,
                failed: results.failed,
                guildName: message.guild.name
            });

            await progressMsg.edit({ content: null, embeds: [embed] });
        } catch (err) {
            await progressMsg.edit({ content: `${EMOJIS.ERROR} Error processing emoji zip: ${err.message}` });
        }
        return true;
    }

    // .admin legacy / alias
    if (command === 'admin') {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'stats') {
            const stats = await getSystemStatistics();
            const embed = new EmbedBuilder().setColor(CONFIG.COLORS.PRIMARY).setTitle(`${EMOJIS.ADMIN} InSightX HQ Platform Metrics`)
                .addFields(
                    { name: `${EMOJIS.USERS} Total Accounts`, value: `\`${stats.totalAccounts}\``, inline: true },
                    { name: `${EMOJIS.VERIFIED} Active Accounts`, value: `\`${stats.activeAccounts}\``, inline: true },
                    { name: `${EMOJIS.SUBSCRIPTION} Active Subscriptions`, value: `\`${stats.activeSubs}\``, inline: true },
                    { name: `${EMOJIS.MONEY} Total Revenue`, value: `**${formatCurrency(stats.totalRevenue)}**`, inline: true }
                );
            return message.reply({ embeds: [embed] });
        }
    }

    return false;
}
