import { getSupabase } from '../database/supabaseClient.js';
import { CONFIG } from '../../config/constants.js';
import { buildPlansEmbed, buildPlansComponents } from '../commands/plans.js';

export const STANDARD_PLANS = [
    { plan_name: '1 Day Plan', duration_days: 1, price: 99, usdt_price: '2.99 USDT', description: '1 Day Access (₹99 / 2.99 USDT)' },
    { plan_name: 'Weekly Plan', duration_days: 7, price: 249, usdt_price: '4.99 USDT', description: '7 Days Access (₹249 / 4.99 USDT)' },
    { plan_name: 'Monthly Plan', duration_days: 30, price: 499, usdt_price: '9.99 USDT', description: '30 Days Access (₹499 / 9.99 USDT)' },
    { plan_name: 'Quarterly Plan', duration_days: 90, price: 799, usdt_price: '14.99 USDT', description: '90 Days Access (₹799 / 14.99 USDT)' },
    { plan_name: 'Half-Yearly Plan', duration_days: 180, price: 1199, usdt_price: '29.99 USDT', description: '180 Days Access (₹1,199 / 29.99 USDT)' },
    { plan_name: 'Yearly Plan', duration_days: 365, price: 1599, usdt_price: '39.99 USDT', description: '365 Days Access (₹1,599 / 39.99 USDT)' },
    { plan_name: 'Lifetime Plan', duration_days: 36500, price: 1999, usdt_price: '59.99 USDT', description: 'Unlimited Lifetime Access (₹1,999 / 59.99 USDT)' }
];

export async function ensureStandardPlans() {
    try {
        const supabase = getSupabase();

        // 1. Find or create primary product
        let { data: product } = await supabase
            .from('products')
            .select('*')
            .eq('is_active', true)
            .order('created_at', { ascending: true })
            .limit(1)
            .maybeSingle();

        if (!product) {
            const { data: created, error: prodErr } = await supabase
                .from('products')
                .insert({
                    product_name: 'InSightX',
                    description: 'Full Instagram Creator insights, scraper & editing tools',
                    is_active: true
                })
                .select()
                .single();
            if (prodErr) throw prodErr;
            product = created;
        }

        // 2. Fetch existing plans for this product
        const { data: existingPlans } = await supabase
            .from('plans')
            .select('*')
            .eq('product_id', product.id);

        const matchedIds = new Set();

        for (const spec of STANDARD_PLANS) {
            const match = existingPlans?.find(p => p.duration_days === spec.duration_days && !matchedIds.has(p.id));
            if (match) {
                matchedIds.add(match.id);
                await supabase
                    .from('plans')
                    .update({
                        plan_name: spec.plan_name,
                        price: spec.price,
                        description: spec.description,
                        is_active: true
                    })
                    .eq('id', match.id);
            } else {
                const { data: inserted } = await supabase
                    .from('plans')
                    .insert({
                        product_id: product.id,
                        plan_name: spec.plan_name,
                        duration_days: spec.duration_days,
                        price: spec.price,
                        description: spec.description,
                        is_active: true
                    })
                    .select('id')
                    .single();
                if (inserted?.id) matchedIds.add(inserted.id);
            }
        }

        // Deactivate any extra/stale plans on this product not in the standard 7
        const extraIds = (existingPlans || [])
            .filter(p => !matchedIds.has(p.id) && p.is_active)
            .map(p => p.id);

        if (extraIds.length > 0) {
            await supabase.from('plans').update({ is_active: false }).in('id', extraIds);
        }

        console.log('[Plans] Synchronized all 7 standard plans in Supabase (India INR & USDT).');
    } catch (err) {
        console.error('[Plans] Failed to sync standard plans:', err.message);
    }
}

export async function ensurePlansChannelPost(client) {
    const channelId = CONFIG.PLANS_CHANNEL_ID;
    if (!channelId) return;

    try {
        const channel = await client.channels.fetch(channelId);
        if (!channel || !channel.isTextBased()) return;

        const embed = await buildPlansEmbed();
        const components = buildPlansComponents();
        const messages = await channel.messages.fetch({ limit: 25 }).catch(() => null);
        const existingMsg = messages?.find(
            msg =>
                msg.author?.id === client.user?.id &&
                msg.embeds?.some(e => e.title?.includes('InSightX – Subscription Plans') || e.title?.includes('Subscription Plans'))
        );

        if (existingMsg) {
            await existingMsg.edit({ embeds: [embed], components });
            console.log(`[Plans] Updated plans embed & Buy Subscription button in channel ${channelId}`);
        } else {
            await channel.send({ embeds: [embed], components });
            console.log(`[Plans] Posted plans embed & Buy Subscription button in channel ${channelId}`);
        }
    } catch (err) {
        console.error('[Plans] Failed to post plans embed:', err.message);
    }
}
