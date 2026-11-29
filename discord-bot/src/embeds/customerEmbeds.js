import { EmbedBuilder } from 'discord.js';
import { CONFIG } from '../../config/constants.js';
import { formatCurrency, formatDate } from '../utils/validators.js';
import { EMOJIS } from '../utils/emojis.js';

export function createProductSelectEmbed() {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.PRIMARY)
        .setTitle(`${EMOJIS.INSTAGRAM} InSightX HQ — Select a Product`)
        .setDescription(
            `Welcome to the official **InSightX HQ** creator portal!\n\n` +
            `Please select the product you wish to purchase from the dropdown menu below.\n` +
            `Every subscription includes instant account provisioning and live tools access.`
        )
        .setFooter({ text: 'InSightX HQ • Official Secure Payment Portal' })
        .setTimestamp();
}

export function createPlanSelectEmbed(productName, description) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.PRIMARY)
        .setTitle(`${EMOJIS.PLAN} Select Subscription Plan — ${productName}`)
        .setDescription(
            `${description || 'Full mobile app & live creator analytics access.'}\n\n` +
            `Choose your desired duration from the options below:`
        )
        .setFooter({ text: 'InSightX HQ • Pricing loaded dynamically from Supabase' })
        .setTimestamp();
}

export function createPaymentEmbed({ productName, planName, durationDays, amount, reference, upiLink }) {
    const customRemark = `Sub ${reference}`;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(upiLink)}`;

    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.INFO)
        .setTitle(`${EMOJIS.PAYMENT} Complete Your UPI Payment`)
        .setDescription(
            `Thank you for initiating your **${productName}** order!\n\n` +
            `**3 Quick Steps to Activate Your Access:**\n` +
            `1. Scan the **UPI QR Code** below or pay to the **UPI ID** / **UPI Link**.\n` +
            `2. Pay the **exact amount** (**${formatCurrency(amount)}**) and include the **Custom Remark** below in your UPI note.\n` +
            `3. Send your **payment screenshot** right here (or click **Upload Payment Screenshot**).`
        )
        .addFields(
            { name: `${EMOJIS.PLAN} Product`, value: `\`${productName}\``, inline: true },
            { name: `${EMOJIS.EXPIRY} Duration`, value: `\`${durationDays} Days\` (${planName})`, inline: true },
            { name: `${EMOJIS.RUPEE} Total Amount`, value: `**${formatCurrency(amount)}**`, inline: true },
            { name: `${EMOJIS.TRANSACTION} Payment Reference`, value: `\`${reference}\``, inline: true },
            { name: `💬 Custom Remark`, value: `\`${customRemark}\``, inline: true },
            { name: `${EMOJIS.UPI} Merchant UPI ID`, value: `\`${CONFIG.UPI_ID}\``, inline: true },
            { name: `${EMOJIS.OWNER} Payee Name`, value: `\`${CONFIG.MERCHANT_NAME}\``, inline: false },
            { name: `🔗 UPI Payment Link`, value: `\`\`\`\n${upiLink}\n\`\`\``, inline: false }
        )
        .setImage(qrUrl)
        .setFooter({ text: 'Important: Keep the custom remark unchanged in your UPI payment note' })
        .setTimestamp();
}

export function createScreenshotSubmittedEmbed(reference) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.SUCCESS} Payment Verification Request Submitted`)
        .setDescription(
            `Your payment verification request for reference **\`${reference}\`** has been received successfully!\n\n` +
            `${EMOJIS.PENDING} **Review in progress**: Our administration team will verify your transaction shortly.\n\n` +
            `${EMOJIS.SECURITY} Once approved, your instant login credentials will be delivered **directly to your Discord DMs**.`
        )
        .setFooter({ text: 'InSightX HQ • Automated Direct Provisioning' })
        .setTimestamp();
}

export function createPaymentReceivedWaitEmbed({ reference, amount, productName, planName }) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.APPROVE} Payment Successful — Amount Received`)
        .setDescription(
            `Your payment of **${formatCurrency(amount)}** for **${productName}** (${planName}) has been verified!\n\n` +
            `${EMOJIS.TRANSACTION} **Reference:** \`${reference}\`\n` +
            `${EMOJIS.PENDING} **Kindly wait** — we are creating and sharing your account credentials shortly...`
        )
        .setFooter({ text: 'InSightX HQ • Provisioning Account' })
        .setTimestamp();
}

export function createPaymentApprovedEmbed({ productName, planName, expiryDate, username, password }) {
    const embed = new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.VERIFIED} Account Ready — Your Login Credentials`)
        .setDescription(
            `Your **${productName}** (${planName}) subscription is now active!\n\n` +
            `**Your App Login Credentials** *(tap spoiler to reveal)*:\n` +
            `• ${EMOJIS.USER} **Username**: ||${username}||\n` +
            (password ? `• ${EMOJIS.SECURITY} **Password**: ||${password}||\n` : `• ${EMOJIS.SECURITY} **Password**: ||Use your existing password||\n`) +
            `• ${EMOJIS.EXPIRY} **Valid Until**: **${formatDate(expiryDate)}**\n\n` +
            `**How to Login:**\n` +
            `1. Open the **InSightX** mobile app.\n` +
            `2. Enter your **Username** and **Password**.\n` +
            `3. Enjoy your full creator access immediately!`
        )
        .setFooter({ text: 'InSightX HQ • Keep your credentials confidential' })
        .setTimestamp();

    return embed;
}

export function createUserCredentialsDmEmbed({ username, password, createdBy = 'Staff', planName = null, expiryDate = null }) {
    const expiryLine = expiryDate
        ? `• ${EMOJIS.EXPIRY} **Access Validity**: **${planName || 'Active Plan'}** (Valid until **${formatDate(expiryDate)}**)\n`
        : '';

    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.VERIFIED} Welcome to InSightX HQ — Your Login Credentials`)
        .setDescription(
            `An official account has been created and linked to your Discord profile by **${createdBy}**!\n\n` +
            `**Your App Login Credentials** *(tap spoiler to reveal)*:\n` +
            `• ${EMOJIS.USER} **Username**: ||${username}||\n` +
            (password ? `• ${EMOJIS.SECURITY} **Password**: ||${password}||\n` : `• ${EMOJIS.SECURITY} **Password**: ||Use your existing password||\n`) +
            expiryLine +
            `\n**How to Log In:**\n` +
            `1. Open the **InSightX** mobile app.\n` +
            `2. Enter your **Username** and **Password**.\n` +
            `3. Your device will be bound upon first login.\n\n` +
            `${EMOJIS.SECURITY} *Keep your credentials confidential and do not share them with anyone.*`
        )
        .setFooter({ text: 'InSightX HQ • Automated Direct Delivery' })
        .setTimestamp();
}

export function createLicenseKeyDmEmbed({ keyCode, durationDays, planName, createdBy = 'Staff' }) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.SUCCESS)
        .setTitle(`${EMOJIS.KEY || '🔑'} Welcome to InSightX HQ — Your License Key`)
        .setDescription(
            `A new license key has been generated for you by **${createdBy}**!\n\n` +
            `**Your License Key** *(tap spoiler to reveal)*:\n` +
            `• ${EMOJIS.KEY || '🔑'} **Key**: ||\`${keyCode}\`||\n` +
            `• ${EMOJIS.EXPIRY} **Plan / Validity**: **${planName || (durationDays >= 36500 ? 'Lifetime Access' : `${durationDays} Days`)}**\n` +
            `• ${EMOJIS.LOCK || '🔒'} **Device Lock**: **Option A — 1 Phone Lock** (Locks to your phone on first activation)\n\n` +
            `**How to Activate:**\n` +
            `1. Download & open the **InSightX** app on your phone.\n` +
            `2. On the login screen, choose **Activate with Key** (or enter your key in the license field).\n` +
            `3. Paste your license key: \`${keyCode}\`.\n` +
            `4. Your device will be locked and activated instantly!\n\n` +
            `${EMOJIS.SECURITY} *Keep your license key confidential. Each key is locked to exactly 1 device.*`
        )
        .setFooter({ text: 'InSightX HQ • License Key Delivery' })
        .setTimestamp();
}

export function createPasswordResetDmEmbed({ username, newPassword, adminTag = 'Administrator' }) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.INFO)
        .setTitle(`${EMOJIS.SECURITY} Password Updated — Your New Credentials`)
        .setDescription(
            `Your **InSightX** app account password has been reset by **${adminTag}**.\n\n` +
            `**Latest Login Credentials** *(tap spoiler to reveal)*:\n` +
            `• ${EMOJIS.USER} **Username:** \`@${username}\`\n` +
            `• ${EMOJIS.SECURITY} **New Password:** ||${newPassword}||\n\n` +
            `**How to Log In:**\n` +
            `1. Open the **InSightX** mobile app.\n` +
            `2. Enter your **Username** and your **New Password**.\n\n` +
            `${EMOJIS.WARNING} *Keep your password private. If you did not request this reset, contact staff immediately.*`
        )
        .setFooter({ text: 'InSightX HQ • Security Notification' })
        .setTimestamp();
}

export function createPaymentRejectedEmbed({ reference, reason }) {
    return new EmbedBuilder()
        .setColor(CONFIG.COLORS.DANGER)
        .setTitle(`${EMOJIS.REJECT} Payment Failed — Verification Declined`)
        .setDescription(
            `Your payment for reference **\`${reference}\`** has **failed** verification.\n\n` +
            `**Reason Provided:**\n> ${reason || 'Transaction could not be verified in merchant records.'}\n\n` +
            `If you believe this was an error, please open a Payment Support ticket or contact an administrator.`
        )
        .setFooter({ text: 'InSightX HQ • Payment Audit' })
        .setTimestamp();
}

export function createExpirationNoticeEmbed({ productName, daysRemaining, expiryDate }) {
    const isToday = daysRemaining <= 0;
    return new EmbedBuilder()
        .setColor(isToday ? CONFIG.COLORS.DANGER : CONFIG.COLORS.WARNING)
        .setTitle(isToday ? `${EMOJIS.WARNING} Subscription Expired` : `${EMOJIS.EXPIRY} Subscription Expiring in ${daysRemaining} Day${daysRemaining > 1 ? 's' : ''}`)
        .setDescription(
            isToday
                ? `Your access to **${productName}** expired on **${formatDate(expiryDate)}**.\n\n` +
                  `To restore access to live Insights and creator tools, renew with \`/purchase\` or \`.purchase\`.`
                : `Your subscription to **${productName}** will expire on **${formatDate(expiryDate)}**.\n\n` +
                  `Renew early to prevent any interruption. Additional days will be added onto your existing expiry date.`
        )
        .setFooter({ text: 'Use /purchase to renew anytime' })
        .setTimestamp();
}
