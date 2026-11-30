import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { getSupabase } from '../database/supabaseClient.js';
import { CONFIG } from '../../config/constants.js';
import { formatCurrency } from '../utils/validators.js';
import { EMOJIS, getEmojiId } from '../utils/emojis.js';

export const data = new SlashCommandBuilder()
    .setName('plans')
    .setDescription('View all InSightX subscription plans, India & International USDT pricing, and payment methods');

export const DEFAULT_PLANS = [
    { plan_name: '1 Day Plan', duration_days: 1, price: 99, usdt_price: '2.99 USDT', emoji: EMOJIS.EXPIRY },
    { plan_name: 'Weekly Plan', duration_days: 7, price: 249, usdt_price: '4.99 USDT', emoji: EMOJIS.WEEKLY },
    { plan_name: 'Monthly Plan', duration_days: 30, price: 499, usdt_price: '9.99 USDT', emoji: EMOJIS.MONTHLY },
    { plan_name: 'Quarterly Plan', duration_days: 90, price: 799, usdt_price: '14.99 USDT', emoji: EMOJIS.QUARTERLY },
    { plan_name: 'Half-Yearly Plan', duration_days: 180, price: 1199, usdt_price: '29.99 USDT', emoji: EMOJIS.HALFYEARLY },
    { plan_name: 'Yearly Plan', duration_days: 365, price: 1599, usdt_price: '39.99 USDT', emoji: EMOJIS.YEARLY },
    { plan_name: 'Lifetime Plan', duration_days: 36500, price: 1999, usdt_price: '59.99 USDT', emoji: EMOJIS.LIFETIME }
];

function getPlanEmoji(days) {
    if (days <= 1) return EMOJIS.EXPIRY;
    if (days <= 7) return EMOJIS.WEEKLY;
    if (days <= 30) return EMOJIS.MONTHLY;
    if (days <= 90) return EMOJIS.QUARTERLY;
    if (days <= 180) return EMOJIS.HALFYEARLY;
    if (days <= 365) return EMOJIS.YEARLY;
    return EMOJIS.LIFETIME;
}

function formatDuration(days) {
    if (days >= 36500) return 'Unlimited';
    if (days === 1) return '1 Day';
    return `${days} Days`;
}

export async function buildPlansEmbed() {
    let plans = DEFAULT_PLANS;

    try {
        const supabase = getSupabase();
        const { data: dbPlans } = await supabase
            .from('plans')
            .select('plan_name, duration_days, price, description')
            .eq('is_active', true)
            .order('duration_days', { ascending: true });

        if (dbPlans && dbPlans.length > 0) {
            plans = dbPlans.map(dbP => {
                const defaultMatch = DEFAULT_PLANS.find(dp => dp.duration_days === dbP.duration_days);
                return {
                    plan_name: dbP.plan_name || defaultMatch?.plan_name,
                    duration_days: dbP.duration_days,
                    price: dbP.price,
                    usdt_price: defaultMatch?.usdt_price || 'USDT',
                    emoji: getPlanEmoji(dbP.duration_days)
                };
            });
        }
    } catch (err) {
        console.warn('[Plans] Using fallback plan list:', err.message);
    }

    const planSections = plans.map(p => {
        const icon = p.emoji || getPlanEmoji(p.duration_days);
        const duration = formatDuration(p.duration_days);
        const formattedPrice = formatCurrency(p.price);
        return (
            `• ${icon} **${p.plan_name}**\n` +
            `  ${EMOJIS.TIMER} **Duration:** \`${duration}\`\n` +
            `  ${EMOJIS.RUPEE} **India:** **${formattedPrice}** • ${EMOJIS.USDT} **International:** **${p.usdt_price}**`
        );
    });

    const paymentMethodsText = [
        `${EMOJIS.CARD} **Accepted Payment Methods:**\n` +
        `• ${EMOJIS.CRYPTO} **Crypto:** \`USDT\` *(TRC-20 / BEP-20 / SOL)*\n` +
        `• ${EMOJIS.PAYPAL} **PayPal:** International & USD Invoices\n` +
        `• ${EMOJIS.UPI} **UPI:** \`${CONFIG.UPI_ID}\` *(Instant QR / Intent)*\n` +
        `• ${EMOJIS.GPAY} **Google Pay** • ${EMOJIS.PHONEPE} **PhonePe** • ${EMOJIS.PAYTM} **Paytm**\n` +
        `• ${EMOJIS.BANK} **Bank Transfer:** Direct IMPS / NEFT Transfer`
    ].join('\n');

    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.PRIMARY)
        .setTitle(`${EMOJIS.PREMIUM} InSightX HQ — Subscription Plans`)
        .setDescription(
            `${EMOJIS.STAR} Unlock full **InSightX** creator tools, scraping, unlimited accounts, and VIP features.\n\n` +
            planSections.join('\n\n') +
            `\n\n${paymentMethodsText}\n\n` +
            `${EMOJIS.CLAIM} **How to Purchase:** Click the **Buy Subscription** button below to open a private order ticket instantly!`
        )
        .setFooter({ text: 'InSightX HQ • Instant Delivery • 24/7 Verified Gateway' })
        .setTimestamp();
}

export function buildPlansComponents() {
    const buyButton = new ButtonBuilder()
        .setCustomId('ticket_open_buy')
        .setLabel('Buy Subscription')
        .setStyle(ButtonStyle.Success)
        .setEmoji(getEmojiId(EMOJIS.PLAN));

    const helpButton = new ButtonBuilder()
        .setCustomId('ticket_open_support')
        .setLabel('Payment Support')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji(getEmojiId(EMOJIS.SUPPORT));

    return [new ActionRowBuilder().addComponents(buyButton, helpButton)];
}

export async function execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    const embed = await buildPlansEmbed();
    const components = buildPlansComponents();
    await interaction.editReply({ embeds: [embed], components });
}
