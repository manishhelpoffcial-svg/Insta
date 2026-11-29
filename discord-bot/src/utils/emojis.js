/**
 * InSightX HQ Custom Server Emojis Mapping
 * Configured with live guild custom emojis.
 */
/**
 * InSightX HQ Custom Server Emojis Mapping
 * Configured with live guild custom emojis.
 */
export const EMOJIS = {
    HOME: '<:ix_home:1574679459317948416>',
    DASHBOARD: '<:ix_dashboard:1574679425180639332>',
    SETTINGS: '<:ix_settings:1574679578419531806>',
    SUCCESS: '<:ix_success:1576629589986250842>',
    ERROR: '<:ix_error:1576629516758155435>',
    WARNING: '<:ix_warning:1576629626309054476>',
    PENDING: '<:ix_pending:1576629565487456286>',
    REFRESH: '<:ix_refresh:1574679548459483226>',
    USER: '<:ix_user:1576629621930201200>',
    USERS: '<:ix_user:1576629621930201200>',
    USER_ADD: '<:ix_user_add:1574679634480599060>',
    USER_REMOVE: '<:ix_user_remove:1574679639807238144>',
    PROFILE: '<:ix_profile:1574679538493816893>',
    VERIFIED: '<:ix_verified:1574679652268646522>',
    SECURITY: '<:ix_security:1576629584819130421>',
    OWNER: '<:ix_owner:1574679514955386890>',
    ADMIN: '<:ix_admin:1574679404548857947>',
    MODERATOR: '<:ix_moderator:1574679500346621953>',
    SUBSCRIPTION: '<:ix_subscription:1574679583763071036>',
    PLAN: '<:ix_package:1576629556192739559>',
    WEEKLY: '<:ix_weekly:1574679661521145870>',
    MONTHLY: '<:ix_monthly:1574679510010298488>',
    QUARTERLY: '<:ix_quarterly:1574679543443230790>',
    HALFYEARLY: '<:ix_halfyearly:1574679454612193290>',
    YEARLY: '<:ix_yearly:1574679666265034804>',
    LIFETIME: '<:ix_lifetime:1574679479945662514>',
    EXPIRY: '<:ix_expired:1576629521422098586>',
    EXPIRED: '<:ix_expired:1576629521422098586>',
    PREMIUM: '<:ix_premium:1574679533565640705>',
    PAYMENT: '<:ix_payment:1576629561062326322>',
    MONEY: '<:ix_money:1576629542020186364>',
    RUPEE: '<:ix_rupee:1574679563231825971>',
    UPI: '<:ix_upi:1576629615844270245>',
    GPAY: '<:ix_gpay:1574679449717317733>',
    APPROVE: '<:ix_approve:1574679419161677834>',
    REJECT: '<:ix_reject:1574679558060245103>',
    REFUND: '<:ix_refund:1574679553278738493>',
    TRANSACTION: '<:ix_transaction:1574679615627198474>',
    USAGE: '<:ix_usage:1574679625185894440>',
    LIMIT: '<:ix_limit:1574679487197749298>',
    FETCH: '<:ix_fetch:1574679444646396006>',
    INSTAGRAM: '<:ix_instagram:1574679464141389845>',
    ANALYTICS: '<:ix_analytics:1576629452807606402>',
    API: '<:ix_api:1574679414002819175>',
    DATABASE: '<:ix_database:1574679430000017418>',
    SUPABASE: '<:ix_supabase:1574679594139656274>',
    SERVER: '<:ix_server:1574679573319258192>',
    SYSTEM: '<:ix_system:1574679605824987218>',
    LOGS: '<:ix_transcript:1576629604716781751>',
    SUPPORT: '<:ix_support:1574679599743373442>',
    TICKET: '<:ix_ticket:1576629594377818171>',

    // Newly added and mapped custom emojis
    ATTACHMENT: '<:ix_attachment:1576629457719136406>',
    AWAITING: '<:ix_awaiting:1576629465298116879>',
    BOT: '<:ix_bot:1576629470218031366>',
    CALENDAR: '<:ix_calendar:1576629475506913290>',
    DATE: '<:ix_calendar:1576629475506913290>',
    CARD: '<:ix_card:1576629479839764732>',
    CHAT: '<:ix_chat:1576629484675665991>',
    DEVICE: '<:ix_device:1576629489578934363>',
    PHONE: '<:ix_device:1576629489578934363>',
    DEVICE_BIND: '<:ix_device_bind:1576629511582261409>',
    KEY: '<:ix_key:1576629526962905311>',
    LINK: '<:ix_link:1576629532264243330>',
    LOCK: '<:ix_lock:1576629536756473989>',
    NOTE: '<:ix_note:1576629546394853517>',
    ONLINE: '<:ix_online:1576629551247917166>',
    PACKAGE: '<:ix_package:1576629556192739559>',
    RECEIPT: '<:ix_receipt:1576629570927460512>',
    SCREENSHOT: '<:ix_screenshot:1576629575985795234>',
    SEARCH: '<:ix_search:1576629580742000842>',
    TIMER: '<:ix_timer:1576629599830286500>',
    TRANSCRIPT: '<:ix_transcript:1576629604716781751>',
    UNLOCK: '<:ix_unlock:1576629610261512322>',

    // Other customer emojis
    BANK: '<:ix_bank:1576580622737211515>',
    CLAIM: '<:ix_claim:1576580627594088619>',
    CRYPTO: '<:ix_crypto:1576580632442835164>',
    GIFT: '<:ix_gift:1576580638692348095>',
    GIVEAWAY: '<:ix_giveaway:1576580643716993074>',
    INVOICE: '<:ix_invoice:1576580648125202542>',
    PAYPAL: '<:ix_paypal:1576580657730031789>',
    PAYTM: '<:ix_paytm:1576580662138507387>',
    PHONEPE: '<:ix_phonepe:1576580666861158520>',
    STAR: '<:ix_star:1576580675971326216>',
    TROPHY: '<:ix_trophy:1576580681801408532>',
    USDT: '<:ix_usdt:1576580703980626061>',
    WINNER: '<:ix_winner:1576580710041526426>',
};

/**
 * Extracts snowflake ID from custom emoji string, or returns input as-is.
 * E.g., '<:ix_ticket:1574679610694696971>' -> '1574679610694696971'
 */
export function getEmojiId(emojiTag) {
    if (!emojiTag) return null;
    const match = emojiTag.match(/:(\d+)>$/);
    return match ? match[1] : emojiTag;
}

export default EMOJIS;
