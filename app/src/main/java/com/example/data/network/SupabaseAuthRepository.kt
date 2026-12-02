package com.example.data.network

import com.example.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class AuthSession(
    val userId: String,
    val email: String,
    val username: String?,
    val accessToken: String,
    val refreshToken: String,
    val expiresAt: Long,
)

data class SubscriptionAccessResult(
    val isAllowed: Boolean,
    val accountStatus: String,
    val subscriptionStatus: String?,
    val expiryDate: String?,
    val productName: String?,
    val message: String,
)

class LicenseInvalidException(message: String) : IllegalStateException(message)
class NetworkOfflineException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

class SupabaseAuthRepository {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun getSupabaseUrl(): String {
        return try {
            val url = BuildConfig.SUPABASE_URL.trim().trimEnd('/')
            if (url.startsWith("http://") || url.startsWith("https://")) url else ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun getPublishableKey(): String {
        return try {
            val key = BuildConfig.SUPABASE_PUBLISHABLE_KEY.trim()
            if (key.isNotBlank() && key != "MY_SUPABASE_PUBLISHABLE_KEY") key else ""
        } catch (_: Exception) {
            ""
        }
    }

    /**
     * Resolves a username to its corresponding Supabase Auth email using a security-definer RPC function.
     * Never exposes user email lists to client queries.
     */
    suspend fun resolveUsernameToEmail(username: String): Result<String> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase configuration is not set in .env"))
        }

        try {
            val payload = JSONObject().apply {
                put("p_username", username.trim())
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/rest/v1/rpc/resolve_username_to_email")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $apiKey")
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    return@withContext Result.failure(RuntimeException("Username lookup failed (${response.code})"))
                }

                // If function returns string directly or json string
                val cleanEmail = body.trim().removeSurrounding("\"")
                if (cleanEmail.isBlank() || cleanEmail == "null") {
                    return@withContext Result.failure(IllegalArgumentException("No account found for username @$username"))
                }

                Result.success(cleanEmail)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Authenticates with Email or Username and Password.
     */
    suspend fun login(identifier: String, password: String): Result<AuthSession> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase URL and API Key must be configured in .env"))
        }

        val cleanIdentifier = identifier.trim()
        val emailToUse = if (cleanIdentifier.contains("@")) {
            cleanIdentifier
        } else {
            val resolveResult = resolveUsernameToEmail(cleanIdentifier)
            if (resolveResult.isSuccess) {
                resolveResult.getOrThrow()
            } else {
                "${cleanIdentifier.lowercase()}@insta.app"
            }
        }

        try {
            val payload = JSONObject().apply {
                put("email", emailToUse)
                put("password", password)
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/auth/v1/token?grant_type=password")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                val json = if (body.isNotBlank()) JSONObject(body) else JSONObject()

                if (!response.isSuccessful) {
                    val errMsg = json.optString("error_description", json.optString("msg", "Invalid credentials."))
                    return@withContext Result.failure(RuntimeException(errMsg))
                }

                val accessToken = json.getString("access_token")
                val refreshToken = json.getString("refresh_token")
                val expiresIn = json.optLong("expires_in", 3600L)
                val userObj = json.getJSONObject("user")
                val userId = userObj.getString("id")
                val email = userObj.optString("email", emailToUse)

                // Fetch username from profiles table
                val username = fetchUsernameForUser(userId, accessToken)

                Result.success(
                    AuthSession(
                        userId = userId,
                        email = email,
                        username = username,
                        accessToken = accessToken,
                        refreshToken = refreshToken,
                        expiresAt = System.currentTimeMillis() + (expiresIn * 1000L),
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Registers a new account with email, username, and password.
     */
    suspend fun register(email: String, username: String, password: String): Result<AuthSession> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase URL and API Key must be configured in .env"))
        }

        val cleanEmail = email.trim().lowercase()
        val cleanUsername = username.trim().lowercase()

        try {
            val payload = JSONObject().apply {
                put("email", cleanEmail)
                put("password", password)
                put("data", JSONObject().apply {
                    put("username", cleanUsername)
                })
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/auth/v1/signup")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                val json = if (body.isNotBlank()) JSONObject(body) else JSONObject()

                if (!response.isSuccessful) {
                    val errMsg = json.optString("msg", json.optString("error_description", "Registration failed."))
                    return@withContext Result.failure(RuntimeException(errMsg))
                }

                val userObj = json.optJSONObject("user") ?: json
                val userId = userObj.optString("id", "")
                val accessToken = json.optString("access_token", "")
                val refreshToken = json.optString("refresh_token", "")

                // Insert into public.profiles
                if (accessToken.isNotBlank()) {
                    createProfileRecord(userId, cleanUsername, cleanEmail, accessToken)
                }

                Result.success(
                    AuthSession(
                        userId = userId,
                        email = cleanEmail,
                        username = cleanUsername,
                        accessToken = accessToken,
                        refreshToken = refreshToken,
                        expiresAt = System.currentTimeMillis() + 3600000L,
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Sends password recovery / reset email.
     */
    suspend fun sendPasswordReset(email: String): Result<Unit> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase configuration missing."))
        }

        try {
            val payload = JSONObject().apply {
                put("email", email.trim().lowercase())
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/auth/v1/recover")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    val body = response.body?.string().orEmpty()
                    return@withContext Result.failure(RuntimeException("Could not send reset email (${response.code}): $body"))
                }
                Result.success(Unit)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Verifies whether the account exists, is active, has an unexpired subscription,
     * and checks device lock if deviceId is provided.
     */
    suspend fun verifyUserAccess(
        userId: String,
        accessToken: String,
        deviceId: String? = null,
    ): Result<SubscriptionAccessResult> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase configuration missing."))
        }

        try {
            val rpcEndpoint = if (!deviceId.isNullOrBlank()) "verify_user_access_with_device" else "verify_user_access"
            val payload = JSONObject().apply {
                put("p_user_id", userId)
                if (!deviceId.isNullOrBlank()) {
                    put("p_device_id", deviceId)
                }
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/rest/v1/rpc/$rpcEndpoint")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $accessToken")
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    if (!deviceId.isNullOrBlank()) {
                        return@withContext verifyUserAccess(userId, accessToken, null)
                    }
                    return@withContext Result.failure(RuntimeException("Verification check failed (${response.code})"))
                }

                val array = JSONArray(body)
                if (array.length() == 0) {
                    return@withContext Result.success(
                        SubscriptionAccessResult(
                            isAllowed = false,
                            accountStatus = "inactive",
                            subscriptionStatus = null,
                            expiryDate = null,
                            productName = null,
                            message = "You don't have active subscription",
                        )
                    )
                }

                val row = array.getJSONObject(0)
                val isAllowed = row.optBoolean("is_allowed", false)
                val rawMessage = row.optString("message", "").trim()
                val finalMessage = if (!isAllowed && (rawMessage.isBlank() || rawMessage.contains("no subscription", ignoreCase = true))) {
                    "You don't have active subscription"
                } else {
                    rawMessage.ifBlank { if (isAllowed) "Active" else "You don't have active subscription" }
                }
                Result.success(
                    SubscriptionAccessResult(
                        isAllowed = isAllowed,
                        accountStatus = row.optString("account_status", "active"),
                        subscriptionStatus = row.optString("subscription_status", null),
                        expiryDate = row.optString("expiry_date", null),
                        productName = row.optString("product_name", null),
                        message = finalMessage,
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Refreshes an expired access token using the persisted refresh token so users stay logged in.
     */
    suspend fun refreshSession(refreshToken: String): Result<AuthSession> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()

        if (baseUrl.isBlank() || apiKey.isBlank() || refreshToken.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Missing refresh credentials"))
        }

        try {
            val payload = JSONObject().apply {
                put("refresh_token", refreshToken)
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/auth/v1/token?grant_type=refresh_token")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Content-Type", "application/json")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                val json = if (body.isNotBlank()) JSONObject(body) else JSONObject()
                if (!response.isSuccessful) {
                    val errMsg = json.optString("error_description", json.optString("msg", "Session refresh failed"))
                    return@withContext Result.failure(RuntimeException(errMsg))
                }
                val accessToken = json.getString("access_token")
                val newRefresh = json.optString("refresh_token", refreshToken)
                val expiresIn = json.optLong("expires_in", 3600L)
                val userObj = json.getJSONObject("user")
                val userId = userObj.getString("id")
                val email = userObj.optString("email", "")
                val username = fetchUsernameForUser(userId, accessToken)
                Result.success(
                    AuthSession(
                        userId = userId,
                        email = email,
                        username = username,
                        accessToken = accessToken,
                        refreshToken = newRefresh,
                        expiresAt = System.currentTimeMillis() + (expiresIn * 1000L),
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Locks the account to the first device that signs in, rejecting any other device.
     */
    suspend fun verifyAndLockDevice(
        userId: String,
        accessToken: String,
        deviceId: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()
        if (baseUrl.isBlank() || apiKey.isBlank() || userId.isBlank() || deviceId.isBlank()) {
            return@withContext Result.success(Unit)
        }

        try {
            // 1. Primary: Call dedicated stored procedure lock_user_device(p_user_id, p_device_id)
            val rpcPayload = JSONObject().apply {
                put("p_user_id", userId)
                put("p_device_id", deviceId)
            }.toString()

            val rpcReq = Request.Builder()
                .url("$baseUrl/rest/v1/rpc/lock_user_device")
                .post(rpcPayload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $accessToken")
                .header("Content-Type", "application/json")
                .build()

            var rpcHandled = false
            try {
                client.newCall(rpcReq).execute().use { rpcResp ->
                    val rpcBody = rpcResp.body?.string().orEmpty()
                    if (rpcResp.isSuccessful && rpcBody.isNotBlank()) {
                        val arr = JSONArray(rpcBody)
                        if (arr.length() > 0) {
                            val obj = arr.getJSONObject(0)
                            val success = obj.optBoolean("success", false)
                            val message = obj.optString("message", "Account is locked to another device. Cannot login on multiple devices.")
                            if (!success) {
                                return@withContext Result.failure(IllegalStateException(message))
                            }
                            rpcHandled = true
                        }
                    }
                }
            } catch (e: Exception) {
                if (e is IllegalStateException) return@withContext Result.failure(e)
            }

            if (rpcHandled) {
                return@withContext Result.success(Unit)
            }

            // 2. Direct database query check on locked_device_id in public.profiles
            val getReq = Request.Builder()
                .url("$baseUrl/rest/v1/profiles?id=eq.$userId&select=locked_device_id,is_device_locked")
                .get()
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $accessToken")
                .build()

            client.newCall(getReq).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (resp.isSuccessful && body.isNotBlank()) {
                    val arr = JSONArray(body)
                    if (arr.length() > 0) {
                        val row = arr.getJSONObject(0)
                        val lockedDevice = row.optString("locked_device_id", "").trim()
                        val isLocked = row.optBoolean("is_device_locked", false)
                        if (isLocked && lockedDevice.isNotBlank() && lockedDevice != "null" && lockedDevice != deviceId) {
                            return@withContext Result.failure(
                                IllegalStateException("Account is locked to another device. Cannot login on multiple devices.")
                            )
                        }
                        if (lockedDevice.isBlank() || lockedDevice == "null") {
                            // Bind device
                            val patchPayload = JSONObject().apply {
                                put("locked_device_id", deviceId)
                                put("is_device_locked", true)
                            }.toString()
                            val patchReq = Request.Builder()
                                .url("$baseUrl/rest/v1/profiles?id=eq.$userId")
                                .patch(patchPayload.toRequestBody(jsonMediaType))
                                .header("apikey", apiKey)
                                .header("Authorization", "Bearer $accessToken")
                                .header("Content-Type", "application/json")
                                .build()
                            client.newCall(patchReq).execute().close()
                        }
                    }
                }
            }

            Result.success(Unit)
        } catch (e: Exception) {
            if (e is IllegalStateException) {
                Result.failure(e)
            } else {
                Result.success(Unit)
            }
        }
    }

    private fun fetchUsernameForUser(userId: String, accessToken: String): String? {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()
        return try {
            val request = Request.Builder()
                .url("$baseUrl/rest/v1/profiles?id=eq.$userId&select=username")
                .get()
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $accessToken")
                .build()

            client.newCall(request).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                val arr = JSONArray(body)
                if (arr.length() > 0) arr.getJSONObject(0).optString("username", null) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun createProfileRecord(userId: String, username: String, email: String, accessToken: String) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()
        try {
            val payload = JSONObject().apply {
                put("id", userId)
                put("username", username)
                put("email", email)
                put("account_status", "active")
            }.toString()

            val request = Request.Builder()
                .url("$baseUrl/rest/v1/profiles")
                .post(payload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $accessToken")
                .header("Prefer", "resolution=merge-duplicates")
                .build()

            client.newCall(request).execute().close()
        } catch (_: Exception) {}
    }

    suspend fun activateLicenseKey(
        keyCode: String,
        deviceId: String,
        deviceName: String = "Android Device"
    ): Result<SubscriptionAccessResult> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()
        val cleanKey = keyCode.trim().uppercase()

        if (cleanKey.isBlank()) {
            return@withContext Result.failure(IllegalArgumentException("Please enter a valid license key"))
        }
        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Supabase configuration is not available"))
        }

        try {
            // 1. Try RPC activate_license_key
            val rpcPayload = JSONObject().apply {
                put("p_key_code", cleanKey)
                put("p_device_id", deviceId)
                put("p_device_name", deviceName)
            }.toString()

            val rpcReq = Request.Builder()
                .url("$baseUrl/rest/v1/rpc/activate_license_key")
                .post(rpcPayload.toRequestBody(jsonMediaType))
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $apiKey")
                .header("Content-Type", "application/json")
                .build()

            try {
                client.newCall(rpcReq).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (resp.isSuccessful && body.isNotBlank()) {
                        val obj = if (body.trim().startsWith("[")) {
                            JSONArray(body).optJSONObject(0)
                        } else {
                            JSONObject(body)
                        }
                        if (obj != null) {
                            val success = obj.optBoolean("success", false)
                            val message = obj.optString("message", "")
                            if (success) {
                                val planName = obj.optString("plan_name", "Pro License")
                                val expiresAt = obj.optString("expires_at", null)
                                return@withContext Result.success(
                                    SubscriptionAccessResult(
                                        isAllowed = true,
                                        accountStatus = "active",
                                        subscriptionStatus = "active",
                                        expiryDate = expiresAt,
                                        productName = planName,
                                        message = message.ifBlank { "License key active" }
                                    )
                                )
                            } else {
                                return@withContext Result.failure(IllegalStateException(message.ifBlank { "Invalid license key" }))
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                if (e is IllegalStateException) return@withContext Result.failure(e)
            }

            // 2. Fallback: Query license_keys directly via REST (in case RPC isn't installed)
            try {
                val directReq = Request.Builder()
                    .url("$baseUrl/rest/v1/license_keys?key_code=eq.$cleanKey&select=*")
                    .get()
                    .header("apikey", apiKey)
                    .header("Authorization", "Bearer $apiKey")
                    .build()

                client.newCall(directReq).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (resp.isSuccessful && body.isNotBlank()) {
                        val arr = JSONArray(body)
                        if (arr.length() > 0) {
                            val row = arr.getJSONObject(0)
                            val isActive = row.optBoolean("is_active", true)
                            if (!isActive) {
                                return@withContext Result.failure(LicenseInvalidException("This license key has been revoked by an administrator."))
                            }
                            val boundDevice = row.optString("bound_device_id", "")
                            val isUsed = row.optBoolean("is_used", false)
                            val expiresAtStr = row.optString("expires_at", "")
                            val planName = row.optString("plan_name", "Pro License")

                            if (isUsed && isExpiryPassed(expiresAtStr)) {
                                return@withContext Result.failure(LicenseInvalidException("This license key has expired."))
                            }
                            if (isUsed && boundDevice.isNotBlank() && boundDevice != "null" && boundDevice != deviceId) {
                                val devName = row.optString("bound_device_name", "Registered Device")
                                return@withContext Result.failure(
                                    LicenseInvalidException("This license key is locked to another device ($devName). Contact admin to reset device lock.")
                                )
                            }

                            val now = System.currentTimeMillis()
                            val durationDays = row.optInt("duration_days", 30)
                            val finalExpiry = if (isUsed && expiresAtStr.isNotBlank() && expiresAtStr != "null") {
                                expiresAtStr
                            } else {
                                formatUtcIso(now + (durationDays.toLong() * 86400000L))
                            }

                            if (!isUsed || boundDevice.isBlank() || boundDevice == "null") {
                                val patchPayload = JSONObject().apply {
                                    put("is_used", true)
                                    put("bound_device_id", deviceId)
                                    put("bound_device_name", deviceName)
                                    put("activated_at", formatUtcIso(now))
                                    put("expires_at", finalExpiry)
                                    put("updated_at", formatUtcIso(now))
                                }.toString()

                                val patchReq = Request.Builder()
                                    .url("$baseUrl/rest/v1/license_keys?key_code=eq.$cleanKey")
                                    .patch(patchPayload.toRequestBody(jsonMediaType))
                                    .header("apikey", apiKey)
                                    .header("Authorization", "Bearer $apiKey")
                                    .header("Content-Type", "application/json")
                                    .build()
                                client.newCall(patchReq).execute().close()
                            }

                            return@withContext Result.success(
                                SubscriptionAccessResult(
                                    isAllowed = true,
                                    accountStatus = "active",
                                    subscriptionStatus = "active",
                                    expiryDate = finalExpiry,
                                    productName = planName,
                                    message = "License key activated successfully!"
                                )
                            )
                        }
                    }
                }
            } catch (e: Exception) {
                if (e is LicenseInvalidException || e is IllegalStateException) return@withContext Result.failure(e)
            }

            // 3. Fallback: Query bot_config directly via REST
            val configReq = Request.Builder()
                .url("$baseUrl/rest/v1/bot_config?key=eq.license_key:$cleanKey&select=value")
                .get()
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $apiKey")
                .build()

            client.newCall(configReq).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (resp.isSuccessful && body.isNotBlank()) {
                    val arr = JSONArray(body)
                    if (arr.length() > 0) {
                        val valObj = arr.getJSONObject(0).optJSONObject("value")
                        if (valObj != null) {
                            val isActive = valObj.optBoolean("is_active", true)
                            if (!isActive) {
                                return@withContext Result.failure(LicenseInvalidException("This license key has been revoked by an administrator."))
                            }
                            val boundDevice = valObj.optString("bound_device_id", "")
                            val isUsed = valObj.optBoolean("is_used", false)
                            val expiresAtStr = valObj.optString("expires_at", "")
                            val planName = valObj.optString("plan_name", "Pro License")

                            if (isUsed && isExpiryPassed(expiresAtStr)) {
                                return@withContext Result.failure(LicenseInvalidException("This license key has expired."))
                            }

                            if (isUsed && boundDevice.isNotBlank() && boundDevice != "null" && boundDevice != deviceId) {
                                val devName = valObj.optString("bound_device_name", "Registered Device")
                                return@withContext Result.failure(
                                    LicenseInvalidException("This license key is locked to another device ($devName). Contact admin to reset device lock.")
                                )
                            }

                            // If not bound, bind now
                            val now = System.currentTimeMillis()
                            val durationDays = valObj.optInt("duration_days", 30)
                            val finalExpiry = if (isUsed && expiresAtStr.isNotBlank() && expiresAtStr != "null") {
                                expiresAtStr
                            } else {
                                formatUtcIso(now + (durationDays.toLong() * 86400000L))
                            }

                            if (!isUsed || boundDevice.isBlank() || boundDevice == "null") {
                                valObj.put("is_used", true)
                                valObj.put("bound_device_id", deviceId)
                                valObj.put("bound_device_name", deviceName)
                                valObj.put("activated_at", formatUtcIso(now))
                                valObj.put("expires_at", finalExpiry)

                                val patchPayload = JSONObject().apply {
                                    put("key", "license_key:$cleanKey")
                                    put("value", valObj)
                                    put("updated_at", formatUtcIso(now))
                                }.toString()

                                val upsertReq = Request.Builder()
                                    .url("$baseUrl/rest/v1/bot_config")
                                    .post(patchPayload.toRequestBody(jsonMediaType))
                                    .header("apikey", apiKey)
                                    .header("Authorization", "Bearer $apiKey")
                                    .header("Prefer", "resolution=merge-duplicates")
                                    .build()
                                client.newCall(upsertReq).execute().close()
                            }

                            return@withContext Result.success(
                                SubscriptionAccessResult(
                                    isAllowed = true,
                                    accountStatus = "active",
                                    subscriptionStatus = "active",
                                    expiryDate = finalExpiry,
                                    productName = planName,
                                    message = "License key activated successfully!"
                                )
                            )
                        }
                    }
                }
            }

            Result.failure(LicenseInvalidException("Invalid license key. Please check the code."))
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * External security check: verifies against Supabase that an already-logged-in license key
     * still exists (not revoked/deleted), is active, is not expired, and is still bound to this deviceId.
     */
    suspend fun verifyLicenseKeyAccess(
        keyCode: String,
        deviceId: String,
    ): Result<SubscriptionAccessResult> = withContext(Dispatchers.IO) {
        val baseUrl = getSupabaseUrl()
        val apiKey = getPublishableKey()
        val cleanKey = keyCode.trim().uppercase()

        if (cleanKey.isBlank() || deviceId.isBlank()) {
            return@withContext Result.failure(LicenseInvalidException("Invalid session credentials. Please log in again."))
        }
        if (baseUrl.isBlank() || apiKey.isBlank()) {
            return@withContext Result.failure(NetworkOfflineException("Supabase configuration missing."))
        }

        try {
            var serverResponded = false
            var keyRecord: JSONObject? = null

            // 1. Check public.license_keys
            val licReq = Request.Builder()
                .url("$baseUrl/rest/v1/license_keys?key_code=eq.$cleanKey&select=*")
                .get()
                .header("apikey", apiKey)
                .header("Authorization", "Bearer $apiKey")
                .build()

            client.newCall(licReq).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (resp.isSuccessful && body.isNotBlank()) {
                    serverResponded = true
                    val arr = JSONArray(body)
                    if (arr.length() > 0) {
                        keyRecord = arr.getJSONObject(0)
                    }
                }
            }

            // 2. If not in license_keys, check bot_config fallback
            if (keyRecord == null) {
                val cfgReq = Request.Builder()
                    .url("$baseUrl/rest/v1/bot_config?key=eq.license_key:$cleanKey&select=value")
                    .get()
                    .header("apikey", apiKey)
                    .header("Authorization", "Bearer $apiKey")
                    .build()

                client.newCall(cfgReq).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (resp.isSuccessful && body.isNotBlank()) {
                        serverResponded = true
                        val arr = JSONArray(body)
                        if (arr.length() > 0) {
                            keyRecord = arr.getJSONObject(0).optJSONObject("value")
                        }
                    }
                }
            }

            if (!serverResponded) {
                return@withContext Result.failure(NetworkOfflineException("Unable to reach security server."))
            }

            val record = keyRecord
                ?: return@withContext Result.failure(
                    LicenseInvalidException("Your license key was revoked or deleted. Please log in with a valid key.")
                )

            val isActive = record.optBoolean("is_active", true)
            if (!isActive) {
                return@withContext Result.failure(
                    LicenseInvalidException("This license key has been revoked by an administrator.")
                )
            }

            val expiresAtStr = record.optString("expires_at", "")
            if (isExpiryPassed(expiresAtStr)) {
                return@withContext Result.failure(
                    LicenseInvalidException("Your license key has expired. Please enter a new license key.")
                )
            }

            val boundDevice = record.optString("bound_device_id", "")
            if (boundDevice.isBlank() || boundDevice == "null") {
                return@withContext Result.failure(
                    LicenseInvalidException("Device lock was reset by an administrator. Please log in again.")
                )
            }
            if (boundDevice != deviceId) {
                val devName = record.optString("bound_device_name", "another device")
                return@withContext Result.failure(
                    LicenseInvalidException("This license key is bound to $devName. Logged out from this device.")
                )
            }

            val planName = record.optString("plan_name", "Pro License")
            Result.success(
                SubscriptionAccessResult(
                    isAllowed = true,
                    accountStatus = "active",
                    subscriptionStatus = "active",
                    expiryDate = expiresAtStr.takeIf { it.isNotBlank() && it != "null" },
                    productName = planName,
                    message = "License active on this device."
                )
            )
        } catch (e: LicenseInvalidException) {
            Result.failure(e)
        } catch (e: Exception) {
            Result.failure(NetworkOfflineException(e.message ?: "Network error", e))
        }
    }

    fun isExpiryPassed(isoStr: String?): Boolean {
        if (isoStr.isNullOrBlank() || isoStr == "null") return false
        val cleaned = isoStr.trim()
        val formats = listOf(
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
            "yyyy-MM-dd'T'HH:mm:ss"
        )
        for (fmt in formats) {
            try {
                val sdf = java.text.SimpleDateFormat(fmt, java.util.Locale.US).apply {
                    timeZone = java.util.TimeZone.getTimeZone("UTC")
                }
                val parsed = sdf.parse(cleaned)
                if (parsed != null) {
                    return System.currentTimeMillis() > parsed.time
                }
            } catch (_: Exception) {}
        }
        return false
    }

    private fun formatUtcIso(millis: Long): String {
        return java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).apply {
            timeZone = java.util.TimeZone.getTimeZone("UTC")
        }.format(java.util.Date(millis))
    }
}
