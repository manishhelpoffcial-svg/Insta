-- 006_license_keys.sql: Option A License Keys with 1-phone hardware lock

CREATE TABLE IF NOT EXISTS public.license_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key_code TEXT NOT NULL UNIQUE,
    duration_days INTEGER NOT NULL DEFAULT 30,
    plan_name TEXT NOT NULL DEFAULT 'Pro License',
    is_active BOOLEAN NOT NULL DEFAULT true,
    is_used BOOLEAN NOT NULL DEFAULT false,
    bound_device_id TEXT,
    bound_device_name TEXT,
    bound_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    activated_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    created_by TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_license_keys_code ON public.license_keys(key_code);
CREATE INDEX IF NOT EXISTS idx_license_keys_device ON public.license_keys(bound_device_id);

-- Enable RLS
ALTER TABLE public.license_keys ENABLE ROW LEVEL SECURITY;

-- Allow anon and authenticated to query by key_code or insert/update via service role
CREATE POLICY "Allow public select license keys" ON public.license_keys
    FOR SELECT USING (true);

CREATE POLICY "Allow public activate license key" ON public.license_keys
    FOR UPDATE USING (true)
    WITH CHECK (true);

-- RPC for secure atomic license activation
CREATE OR REPLACE FUNCTION public.activate_license_key(
    p_key_code TEXT,
    p_device_id TEXT,
    p_device_name TEXT DEFAULT 'Android Device'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_key public.license_keys%ROWTYPE;
    v_now TIMESTAMPTZ := now();
    v_expires_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO v_key
    FROM public.license_keys
    WHERE key_code = UPPER(TRIM(p_key_code));

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'message', 'Invalid license key.');
    END IF;

    IF NOT v_key.is_active THEN
        RETURN jsonb_build_object('success', false, 'message', 'This license key has been revoked by an administrator.');
    END IF;

    -- Already activated before
    IF v_key.is_used AND v_key.expires_at IS NOT NULL THEN
        IF v_now > v_key.expires_at THEN
            RETURN jsonb_build_object('success', false, 'message', 'This license key has expired.');
        END IF;

        IF v_key.bound_device_id IS NOT NULL AND v_key.bound_device_id <> p_device_id THEN
            RETURN jsonb_build_object('success', false, 'message', 'License key is locked to another device. Contact support to reset hardware lock.');
        END IF;

        RETURN jsonb_build_object(
            'success', true,
            'message', 'License key active on this device.',
            'key_code', v_key.key_code,
            'plan_name', v_key.plan_name,
            'expires_at', v_key.expires_at
        );
    END IF;

    -- First activation: bind device
    v_expires_at := v_now + (v_key.duration_days || ' days')::INTERVAL;

    UPDATE public.license_keys
    SET is_used = true,
        bound_device_id = p_device_id,
        bound_device_name = p_device_name,
        activated_at = v_now,
        expires_at = v_expires_at,
        updated_at = v_now
    WHERE id = v_key.id;

    RETURN jsonb_build_object(
        'success', true,
        'message', 'License key activated and locked to this device successfully!',
        'key_code', v_key.key_code,
        'plan_name', v_key.plan_name,
        'expires_at', v_expires_at
    );
END;
$$;
