import { execute as executePurchase } from '../commands/purchase.js';
import { execute as executePlans } from '../commands/plans.js';
import { execute as executeAdmin } from '../commands/admin.js';
import { execute as executeHelp } from '../commands/help.js';
import { execute as executePing } from '../commands/ping.js';
import { execute as executeAccount } from '../commands/account.js';
import { execute as executeProfile } from '../commands/customer/profile.js';
import { execute as executeSubCustomer } from '../commands/customer/subscription.js';
import { execute as executeUsageCustomer } from '../commands/customer/usage.js';
import { execute as executePaymentHistory } from '../commands/customer/payments.js';
import { execute as executeChangePassword } from '../commands/customer/accountAuth.js';
import { execute as executeSupport } from '../commands/customer/support.js';
import { execute as executeUserAdmin } from '../commands/admin/userCmds.js';
import { execute as executeSubAdmin } from '../commands/admin/subCmds.js';
import { execute as executePaymentAdmin } from '../commands/admin/paymentCmds.js';
import { execute as executeUsageAdmin } from '../commands/admin/usageCmds.js';
import { execute as executeOwner } from '../commands/owner/ownerCmds.js';
import { execute as executeSystem } from '../commands/system/systemCmds.js';
import { execute as executeUploadEmojis } from '../commands/admin/uploadEmojis.js';
import { execute as executeAccountList, handleAccountListSelectUser, handleAccountListUnlockUserButton } from '../commands/admin/accountList.js';
import { execute as executeInvoice } from '../commands/admin/invoiceCmd.js';
import { execute as executeGiveaway } from '../commands/admin/giveawayCmd.js';
import { handleGiveawayButton } from '../giveaways/giveawayManager.js';
import { handleAccountListPageButton } from '../interactions/buttons/account_list_page.js';
import { handleAdminDashboardButton, handleAdminUnlockModal } from '../admin/adminDashboard.js';
import { handleSelectProduct } from '../interactions/selects/select_product.js';
import { handleSelectPlan } from '../interactions/selects/select_plan.js';
import { handleHelpCategorySelect, handleAdminHelpCategorySelect } from '../interactions/selects/select_help.js';
import { handleEmailModal } from '../interactions/modals/email_modal.js';
import { handleUploadScreenshotButton } from '../interactions/buttons/upload_screenshot.js';
import { handleApprovePayment } from '../interactions/buttons/approve_payment.js';
import { handleRejectPaymentButton } from '../interactions/buttons/reject_payment.js';
import { handleRejectionModal } from '../interactions/modals/rejection_modal.js';
import { handleViewCustomerButton } from '../interactions/buttons/view_customer.js';
import { handleOpenPaymentTicket, handleClosePaymentTicket } from '../interactions/buttons/payment_ticket.js';
import { EMOJIS } from '../utils/emojis.js';
import {
    handleOpenCategoryTicket,
    handleClaimTicket,
    handleCloseTicket,
    handleCloseTicketModal,
    handleManualTranscript,
    handleRateTicket
} from '../tickets/ticketSystem.js';

export async function onInteractionCreate(interaction) {
    try {
        // 1. Slash Commands
        if (interaction.isChatInputCommand()) {
            if (interaction.commandName === 'purchase') {
                return await executePurchase(interaction);
            }
            if (interaction.commandName === 'plans') {
                return await executePlans(interaction);
            }
            if (interaction.commandName === 'admin') {
                return await executeAdmin(interaction);
            }
            if (interaction.commandName === 'help') {
                return await executeHelp(interaction);
            }
            if (interaction.commandName === 'ping') {
                return await executePing(interaction);
            }
            if (interaction.commandName === 'account') {
                return await executeAccount(interaction);
            }
            if (interaction.commandName === 'profile') {
                return await executeProfile(interaction);
            }
            if (interaction.commandName === 'subscription') {
                return await executeSubCustomer(interaction);
            }
            if (interaction.commandName === 'myusage') {
                return await executeUsageCustomer(interaction);
            }
            if (interaction.commandName === 'payment-history') {
                return await executePaymentHistory(interaction);
            }
            if (interaction.commandName === 'change-password') {
                return await executeChangePassword(interaction);
            }
            if (interaction.commandName === 'support') {
                return await executeSupport(interaction);
            }
            if (interaction.commandName === 'user') {
                return await executeUserAdmin(interaction);
            }
            if (interaction.commandName === 'subscription-admin') {
                return await executeSubAdmin(interaction);
            }
            if (interaction.commandName === 'payment') {
                return await executePaymentAdmin(interaction);
            }
            if (interaction.commandName === 'usage') {
                return await executeUsageAdmin(interaction);
            }
            if (interaction.commandName === 'owner') {
                return await executeOwner(interaction);
            }
            if (interaction.commandName === 'system') {
                return await executeSystem(interaction);
            }
            if (interaction.commandName === 'uploademojis') {
                return await executeUploadEmojis(interaction);
            }
            if (interaction.commandName === 'account-list') {
                return await executeAccountList(interaction);
            }
            if (interaction.commandName === 'invoice') {
                return await executeInvoice(interaction);
            }
            if (interaction.commandName === 'giveaway') {
                return await executeGiveaway(interaction);
            }
        }

        // 2. Select Menus
        if (interaction.isStringSelectMenu()) {
            if (interaction.customId === 'select_product') {
                return await handleSelectProduct(interaction);
            }
            if (interaction.customId === 'select_plan') {
                return await handleSelectPlan(interaction);
            }
            if (interaction.customId === 'help_category') {
                return await handleHelpCategorySelect(interaction);
            }
            if (interaction.customId === 'adhelp_category') {
                return await handleAdminHelpCategorySelect(interaction);
            }
            if (interaction.customId === 'acctlist_select_user') {
                return await handleAccountListSelectUser(interaction);
            }
        }

        // 3. Modals
        if (interaction.isModalSubmit()) {
            if (interaction.customId.startsWith('modal_ticket_close_')) {
                return await handleCloseTicketModal(interaction);
            }
            if (interaction.customId.startsWith('email_modal_')) {
                return await handleEmailModal(interaction);
            }
            if (interaction.customId.startsWith('rejection_modal_')) {
                return await handleRejectionModal(interaction);
            }
            if (interaction.customId === 'admin_modal_unlock') {
                return await handleAdminUnlockModal(interaction);
            }
        }

        // 4. Buttons
        if (interaction.isButton()) {
            if (interaction.customId.startsWith('admin_dash_')) {
                return await handleAdminDashboardButton(interaction);
            }
            if (interaction.customId.startsWith('acctlist_unlock_')) {
                return await handleAccountListUnlockUserButton(interaction);
            }
            if (interaction.customId.startsWith('upload_shot_')) {
                return await handleUploadScreenshotButton(interaction);
            }
            if (interaction.customId.startsWith('approve_pay_')) {
                return await handleApprovePayment(interaction);
            }
            if (interaction.customId.startsWith('reject_pay_')) {
                return await handleRejectPaymentButton(interaction);
            }
            if (interaction.customId.startsWith('view_cust_')) {
                return await handleViewCustomerButton(interaction);
            }
            if (interaction.customId === 'open_payment_ticket') {
                return await handleOpenPaymentTicket(interaction);
            }
            if (interaction.customId.startsWith('close_payment_ticket_')) {
                return await handleClosePaymentTicket(interaction);
            }
            if (interaction.customId.startsWith('acctlist_page_')) {
                return await handleAccountListPageButton(interaction);
            }
            if (interaction.customId.startsWith('ticket_open_')) {
                return await handleOpenCategoryTicket(interaction);
            }
            if (interaction.customId.startsWith('ticket_claim_')) {
                return await handleClaimTicket(interaction);
            }
            if (interaction.customId.startsWith('ticket_close_')) {
                return await handleCloseTicket(interaction);
            }
            if (interaction.customId.startsWith('ticket_transcript_')) {
                return await handleManualTranscript(interaction);
            }
            if (interaction.customId.startsWith('ticket_rate_')) {
                return await handleRateTicket(interaction);
            }
            if (interaction.customId.startsWith('giveaway_')) {
                return await handleGiveawayButton(interaction);
            }
        }
    } catch (err) {
        console.error('Interaction execution error:', err);
        const errorMsg = `${EMOJIS.ERROR} An error occurred while processing this interaction.`;
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: errorMsg, ephemeral: true }).catch(() => {});
        } else {
            await interaction.reply({ content: errorMsg, ephemeral: true }).catch(() => {});
        }
    }
}
