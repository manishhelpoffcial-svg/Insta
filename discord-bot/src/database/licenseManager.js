import crypto from 'crypto';
import { getSupabase } from './supabaseClient.js';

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
 * Creates a new license key in Supabase.
 * Uses 'license_keys' table if available, falls back to 'bot_config'.
 */
export async function createLicenseKey({ durationDays = 30, notes = '', createdBy = 'Admin', planName = 'Pro License' }) {
    const supabase = getSupabase();
    const keyCode = generateLicenseCode('IX');

    const keyData = {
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
        notes: notes,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
    };

    // 1. Try public.license_keys
    const { data, error } = await supabase.from('license_keys').insert([keyData]).select().single();
    if (!error && data) {
        return data;
    }

    // 2. Fallback to bot_config
    await supabase.from('bot_config').upsert({
        key: `license_key:${keyCode}`,
        value: keyData,
        updated_at: new Date().toISOString()
    });

    return keyData;
}

/**
 * Retrieves a license key record.
 */
export async function getLicenseKey(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();

    // 1. Try public.license_keys
    const { data, error } = await supabase.from('license_keys').select('*').eq('key_code', cleanKey).maybeSingle();
    if (!error && data) {
        return data;
    }

    // 2. Fallback to bot_config
    const { data: configData } = await supabase.from('bot_config').select('value').eq('key', `license_key:${cleanKey}`).maybeSingle();
    return configData ? configData.value : null;
}

/**
 * Lists license keys.
 */
export async function listLicenseKeys(limit = 20) {
    const supabase = getSupabase();

    // 1. Try public.license_keys
    const { data, error } = await supabase.from('license_keys').select('*').order('created_at', { ascending: false }).limit(limit);
    if (!error && data && data.length > 0) {
        return data;
    }

    // 2. Fallback to bot_config
    const { data: configData } = await supabase.from('bot_config').select('value').like('key', 'license_key:%').limit(limit);
    if (configData && configData.length > 0) {
        return configData.map(c => c.value);
    }

    return [];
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
        return data;
    }

    // Fallback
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
        return existing;
    }
    return null;
}

/**
 * Revokes / deactivates a license key.
 */
export async function revokeLicenseKey(keyCode) {
    const supabase = getSupabase();
    const cleanKey = keyCode.trim().toUpperCase();
    const now = new Date().toISOString();

    const { data, error } = await supabase
        .from('license_keys')
        .update({ is_active: false, updated_at: now })
        .eq('key_code', cleanKey)
        .select()
        .maybeSingle();

    if (!error && data) {
        return data;
    }

    // Fallback
    const existing = await getLicenseKey(cleanKey);
    if (existing) {
        existing.is_active = false;
        existing.updated_at = now;
        await supabase.from('bot_config').upsert({
            key: `license_key:${cleanKey}`,
            value: existing,
            updated_at: now
        });
        return existing;
    }
    return null;
}

/**
 * Activates / validates a license key for a given deviceId.
 * Enforces Option A: 1 phone per license key.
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
        return {
            success: true,
            message: 'License active on this device.',
            key: cleanKey,
            expiresAt: key.expires_at,
            planName: key.plan_name
        };
    }

    // First-time activation: bind device and calculate expiry
    const expiresAt = new Date(now.getTime() + (key.duration_days * 24 * 60 * 60 * 1000)).toISOString();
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

    // Fallback to bot_config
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
