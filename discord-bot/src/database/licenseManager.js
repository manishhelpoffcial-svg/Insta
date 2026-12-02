import crypto from 'crypto';
import { getSupabase } from './supabaseClient.js';
import { EMOJIS } from '../utils/emojis.js';

/**
 * Generates a formatted license key, e.g. IX-8F2A-4B9C-1E7D
 */
export function generateLicenseCode(prefix = 'IX') {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // base32 without easily confused characters
    function getSegment(len = 4) {
        let seg = '';
        const bytes = crypto.randomBytes(len);
        for (let i = 0; i < len; i++) {
            seg += chars[bytes[i] % chars.length];
        }
        return seg;
    }
    return `${prefix}-${getSegment()}-${getSegment()}-${getSegment()}`;
}

/**
 * Extracts linked Discord ID & username and duration minutes from a key record
 * (supports dedicated DB columns as well as legacy notes formatting).
 */
export function normalizeKeyRecord(k) {
    if (!k) return null;
    const notes = k.notes || '';

    let discordUserId = k.discord_user_id || null;
    let discordUsername = k.discord_username || null;
    let durationMinutes = k.duration_minutes ? Number(k.duration_minutes) : null;

    if (!discordUserId) {
        const mentionMatch = notes.match(/<@!?(\d{17,20})>/);
        const tagMetaMatch = notes.match(/\[discord:([^|\]]+)\|(\d{17,20})\]/);
        if (tagMetaMatch) {
            discordUsername = tagMetaMatch[1];
            discordUserId = tagMetaMatch[2];
        } else if (mentionMatch) {
            discordUserId = mentionMatch[1];
        }
    }

    if (!durationMinutes) {
        const durMetaMatch = notes.match(/\[dur_mins:(\d+)\]/);
        if (durMetaMatch) {
            durationMinutes = parseInt(durMetaMatch[1], 10);
        } else if (k.duration_days) {
            durationMinutes = Number(k.duration_days) * 1440;
        }
    }

    const cleanNotes = notes
        .replace(/\s*\[discord:[^\]]+\]/g, '')
        .replace(/\s*\[dur_mins:\d+\]/g, '')
        .trim();

    return {
        ...k,
        discord_user_id: discordUserId,
        discord_username: discordUsername,
        duration_minutes: durationMinutes,
        clean_notes: cleanNotes
    };
}

/**
 * Computes accurate license key status object
 */
export function getKeyStatusInfo(k) {
    const now = new Date();
    const isExpired = Boolean(k.expires_at && new Date(k.expires_at) <= now);

    if (k.is_active === false) {
        return {
            category: 'revoked',
            label: 'Revoked',
            shortLabel: 'Revoked',
            emoji: EMOJIS.ERROR || EMOJIS.EXPIRED
        };
    }

    if (isExpired) {
        return {
            category: 'expired',
            label: 'Expired',
            shortLabel: 'Expired',
            emoji: EMOJIS.EXPIRED
        };
    }

    if (k.bound_device_id) {
        return {
            category: 'active',
            label: 'Active (Device Locked)',
            shortLabel: 'Active • Locked',
            emoji: EMOJIS.LOCK
        };
    }

    if (k.is_used) {
        return {
            category: 'active',
            label: 'Active (Device Unlocked)',
            shortLabel: 'Active • Unlocked',
            emoji: EMOJIS.UNLOCK || EMOJIS.VERIFIED
        };
    }

    return {
        category: 'unused',
        label: 'Unused (Ready)',
        shortLabel: 'Unused',
        emoji: EMOJIS.ONLINE
    };
}

/**
 * Returns clear device bond & key usage status fields for UI rendering
 */
export function getKeyDeviceInfo(k) {
    if (k.bound_device_id) {
        const deviceName = k.bound_device_name || 'Android Device';
        return {
            isBound: true,
            isUsed: true,
            deviceName,
            deviceId: k.bound_device_id,
            bondStatus: `${EMOJIS.LOCK} Bound (${deviceName})`,
            shortBond: `Bound: ${deviceName}`,
            usedStatus: `${EMOJIS.VERIFIED} Yes (Key Used & Device Bound)`
        };
    }

    if (k.is_used) {
        return {
            isBound: false,
            isUsed: true,
            deviceName: 'Not Bound (Reset by Admin)',
            deviceId: 'None (Reset)',
            bondStatus: `${EMOJIS.UNLOCK || EMOJIS.ONLINE} Not Bound (Device Unlocked)`,
            shortBond: 'Not Bound (Key Used)',
            usedStatus: `${EMOJIS.VERIFIED} Yes (Activated • Device Reset)`
        };
    }

    return {
        isBound: false,
        isUsed: false,
        deviceName: 'Not Bound',
        deviceId: 'Not Bound',
        bondStatus: `${EMOJIS.AWAITING || EMOJIS.ONLINE} Not Bound (Pending 1st Login)`,
        shortBond: 'Not Bound (Unused)',
        usedStatus: `${EMOJIS.PENDING || EMOJIS.AWAITING} No (Not Used Yet)`
    };
}

/**
 * Finds and permanently deletes all expired license keys whose duration has ended.
 * Lifetime keys (duration_days >= 36500) are preserved.
 */
export async function purgeExpiredLicenseKeys() {
    const supabase = getSupabase();
    const nowIso = new Date().toISOString();
    const deletedKeys = [];

    // 1. Delete expired keys in public.license_keys
    const { data: expiredRows, error: fetchErr } = await supabase
        .from('license_keys')
        .select('*')
        .not('expires_at', 'is', null)
        .lte('expires_at', nowIso)
        .lt('duration_days', 36500);

    if (!fetchErr && expiredRows && expiredRows.length > 0) {
        const ids = expiredRows.map(r => r.id);
        const { data: removed } = await supabase
            .from('license_keys')
            .delete()
            .in('id', ids)
            .select();

        for (const row of (removed || expiredRows)) {
            deletedKeys.push(normalizeKeyRecord(row));
        }
    }

    // 2. Also clean up expired fallback keys in bot_config if any
    const { data: configRows } = await supabase
        .from('bot_config')
        .select('key, value')
        .like('key', 'license_key:%');

    if (configRows && configRows.length > 0) {
        const nowMs = Date.now();
        for (const row of configRows) {
            const val = row.value;
            if (
                val?.expires_at &&
                new Date(val.expires_at).getTime() <= nowMs &&
                Number(val.duration_days || 0) < 36500
            ) {
                await supabase.from('bot_config').delete().eq('key', row.key);
                deletedKeys.push(normalizeKeyRecord(val));
            }
        }
    }

    return deletedKeys;
}

/**
 * Creates a new license key in Supabase.
 * Uses 'license_keys' table if available, falls back cleanly if extra columns aren't migrated yet.
 */
export async function createLicenseKey({
    durationDays = 30,
    durationMinutes = null,
    notes = '',
    createdBy = 'Admin',
    planName = 'Pro License',
    discordUserId = null,
    discordUsername = null
}) {
    const supabase = getSupabase();
    const keyCode = generateLicenseCode('IX');
    const nowIso = new Date().toISOString();
    const effectiveMinutes = durationMinutes || (durationDays * 1440);

    // Prepare meta-tagged fallback notes in case extended columns aren't migrated yet
    const metaTags = [];
    if (discordUserId) metaTags.push(`[discord:${discordUsername || 'user'}|${discordUserId}]`);
    if (effectiveMinutes) metaTags.push(`[dur_mins:${effectiveMinutes}]`);
    const fallbackNotes = [notes, ...metaTags].filter(Boolean).join(' ').trim();

    const fullPayload = {
        key_code: keyCode,
        duration_days: durationDays,
        duration_minutes: effectiveMinutes,
        plan_name: planName,
        is_active: true,
        is_used: false,
        bound_device_id: null,
        bound_device_name: null,
        bound_user_id: null,
        discord_user_id: discordUserId,
        discord_username: discordUsername,
        activated_at: null,
        expires_at: null,
        created_by: createdBy,
        notes: notes || (discordUserId ? `Assigned to <@${discordUserId}>` : ''),
        created_at: nowIso,
        updated_at: nowIso
    };

    // 1. Try full schema insert
    const { data, error } = await supabase.from('license_keys').insert([fullPayload]).select().single();
    if (!error && data) {
        return normalizeKeyRecord(data);
    }

    // 2. Retry with base 006_license_keys schema if 007 columns aren't added yet
    const basePayload = {
        key_code: keyCode,
        duration_days: durationDays,
        plan_name: planName,
        is_active: true,
        is_used: false,
        bound_device_id: null,
        bound_device_name: null,
        bound_user_id: null,
        activated_at: null,
        expires_at: null,
        created_by: createdBy,
        notes: fallbackNotes,
        created_at: nowIso,
        updated_at: nowIso
    };

    const { data: baseData, error: baseErr } = await supabase.from('license_keys').insert([basePayload]).select().single();
    if (!baseErr && baseData) {
        return normalizeKeyRecord(baseData);
    }

    // 3. Fallback to bot_config
    const botConfigRecord = {
        ...fullPayload,
        notes: fallbackNotes
    };
    await supabase.from('bot_config').upsert({
        key: `license_key:${keyCode}`,
        value: botConfigRecord,
        updated_at: nowIso
    });

    return normalizeKeyRecord(botConfigRecord);
}

/**
 * Retrieves a license key record.
 */
export async function getLicenseKey(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();

    const { data, error } = await supabase.from('license_keys').select('*').eq('key_code', cleanKey).maybeSingle();
    if (!error && data) {
        return normalizeKeyRecord(data);
    }

    const { data: configData } = await supabase.from('bot_config').select('value').eq('key', `license_key:${cleanKey}`).maybeSingle();
    return configData ? normalizeKeyRecord(configData.value) : null;
}

/**
 * Lists all license keys merged from license_keys and fallback bot_config, sorted newest first.
 */
export async function listLicenseKeys(limit = 500) {
    const supabase = getSupabase();
    await purgeExpiredLicenseKeys().catch(err => console.warn('[LicenseManager Purge Warning]', err.message));
    const byCode = new Map();

    const { data: rows } = await supabase
        .from('license_keys')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);

    if (rows && rows.length > 0) {
        for (const r of rows) {
            const norm = normalizeKeyRecord(r);
            if (norm?.key_code) byCode.set(norm.key_code, norm);
        }
    }

    const { data: configData } = await supabase
        .from('bot_config')
        .select('value')
        .like('key', 'license_key:%')
        .limit(limit);

    if (configData && configData.length > 0) {
        for (const c of configData) {
            const norm = normalizeKeyRecord(c.value);
            if (norm?.key_code && !byCode.has(norm.key_code)) {
                byCode.set(norm.key_code, norm);
            }
        }
    }

    return Array.from(byCode.values()).sort(
        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
}

/**
 * Resets the device lock on a license key.
 */
export async function resetLicenseKeyDevice(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();
    const now = new Date().toISOString();

    const { data, error } = await supabase
        .from('license_keys')
        .update({ bound_device_id: null, bound_device_name: null, updated_at: now })
        .eq('key_code', cleanKey)
        .select()
        .maybeSingle();

    if (!error && data) {
        return normalizeKeyRecord(data);
    }

    const existing = await getLicenseKey(cleanKey);
    if (existing) {
        existing.bound_device_id = null;
        existing.bound_device_name = null;
        existing.updated_at = now;
        await supabase.from('bot_config').upsert({
            key: `license_key:${cleanKey}`,
            value: existing,
            updated_at: now
        });
        return normalizeKeyRecord(existing);
    }
    return null;
}

/**
 * Permanently revokes & deletes a license key from the database.
 */
export async function revokeLicenseKey(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();

    let deletedRecord = null;

    // 1. Delete from public.license_keys
    const { data, error } = await supabase
        .from('license_keys')
        .delete()
        .eq('key_code', cleanKey)
        .select()
        .maybeSingle();

    if (!error && data) {
        deletedRecord = normalizeKeyRecord(data);
    }

    // 2. Also delete any fallback entry in bot_config
    const { data: configData } = await supabase
        .from('bot_config')
        .select('value')
        .eq('key', `license_key:${cleanKey}`)
        .maybeSingle();

    if (configData) {
        if (!deletedRecord) {
            deletedRecord = normalizeKeyRecord(configData.value);
        }
        await supabase
            .from('bot_config')
            .delete()
            .eq('key', `license_key:${cleanKey}`);
    }

    return deletedRecord;
}

/**
 * Restores a revoked license key back to active.
 */
export async function restoreLicenseKey(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();
    const now = new Date().toISOString();

    const { data, error } = await supabase
        .from('license_keys')
        .update({ is_active: true, updated_at: now })
        .eq('key_code', cleanKey)
        .select()
        .maybeSingle();

    if (!error && data) {
        return normalizeKeyRecord(data);
    }

    const existing = await getLicenseKey(cleanKey);
    if (existing) {
        existing.is_active = true;
        existing.updated_at = now;
        await supabase.from('bot_config').upsert({
            key: `license_key:${cleanKey}`,
            value: existing,
            updated_at: now
        });
        return normalizeKeyRecord(existing);
    }
    return null;
}

/**
 * Activates / validates a license key for a given deviceId.
 * Enforces 1 phone per license key.
 */
export async function activateLicenseKey({ keyCode, deviceId, deviceName = 'Android Device' }) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();
    const key = await getLicenseKey(cleanKey);

    if (!key) {
        return { success: false, message: 'Invalid license key. Please check the code.' };
    }
    if (!key.is_active) {
        return { success: false, message: 'This license key has been revoked by an administrator.' };
    }

    const now = new Date();

    // If key was already activated:
    if (key.is_used && key.expires_at) {
        const expiry = new Date(key.expires_at);
        if (now > expiry) {
            return { success: false, message: `License key expired on ${expiry.toLocaleDateString()}.` };
        }
        // Device check
        if (key.bound_device_id && key.bound_device_id !== deviceId) {
            return {
                success: false,
                message: `This license key is locked to another device (${key.bound_device_name || 'Registered Device'}). Ask an admin to reset device lock.`
            };
        }

        // If unlocked by admin, bind to this device now
        if (!key.bound_device_id) {
            await supabase
                .from('license_keys')
                .update({ bound_device_id: deviceId, bound_device_name: deviceName, updated_at: now.toISOString() })
                .eq('key_code', cleanKey);
        }

        return {
            success: true,
            message: 'License active on this device.',
            key: cleanKey,
            expiresAt: key.expires_at,
            planName: key.plan_name
        };
    }

    // First-time activation: bind device and calculate exact expiry
    const durationMs = (key.duration_minutes || (key.duration_days * 1440)) * 60 * 1000;
    const expiresAt = new Date(now.getTime() + durationMs).toISOString();
    const nowIso = now.toISOString();

    const updatePayload = {
        is_used: true,
        bound_device_id: deviceId,
        bound_device_name: deviceName,
        activated_at: nowIso,
        expires_at: expiresAt,
        updated_at: nowIso
    };

    const { data: updated, error } = await supabase
        .from('license_keys')
        .update(updatePayload)
        .eq('key_code', cleanKey)
        .select()
        .maybeSingle();

    if (!error && updated) {
        return {
            success: true,
            message: 'License key activated and locked to this device successfully!',
            key: cleanKey,
            expiresAt: expiresAt,
            planName: key.plan_name
        };
    }

    Object.assign(key, updatePayload);
    await supabase.from('bot_config').upsert({
        key: `license_key:${cleanKey}`,
        value: key,
        updated_at: nowIso
    });

    return {
        success: true,
        message: 'License key activated and locked to this device successfully!',
        key: cleanKey,
        expiresAt: expiresAt,
        planName: key.plan_name
    };
}
