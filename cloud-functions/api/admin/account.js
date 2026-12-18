import {
  ACCOUNT_COLUMNS,
  PASSKEY_COLUMNS,
  mapAccount,
  mapPasskey,
  publicAccount,
  requireAuth,
  issueChallengeToken,
  verifyChallengeToken
} from "../_auth.js";
import { createTotpSecret, buildTotpUri, verifyTotp, totpQrDataUrl } from "../_totp.js";
import {
  getWebAuthnConfig,
  createRegistrationOptions,
  verifyRegistration
} from "../_webauthn.js";
import { HttpError, readJson, router } from "../_http.js";
import { loginSchema, parse, usernameSchema } from "../_validation.js";

function serializePasskey(passkey) {
  return {
    id: passkey.id,
    name: passkey.name,
    deviceType: passkey.deviceType,
    backedUp: passkey.backedUp,
    createdAt: passkey.createdAt,
    lastUsedAt: passkey.lastUsedAt
  };
}

function serializeUser(account) {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    totpEnabled: Boolean(account.totpEnabled),
    createdAt: account.createdAt
  };
}

async function loadAccountPasskeys(db, accountId) {
  const { data, error } = await db
    .from("passkeys")
    .select(PASSKEY_COLUMNS)
    .eq("account_id", accountId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []).map(mapPasskey);
}

export const onRequest = router(
  {
    GET: async (context) => {
      const auth = context.authData;
      const passkeys = await loadAccountPasskeys(auth.db, auth.account.id);
      let users = null;
      if (auth.account.role === "admin") {
        const { data, error } = await auth.db
          .from("accounts")
          .select("id,username,role,totp_enabled,created_at")
          .order("created_at", { ascending: true });
        if (error) throw error;
        users = (data || []).map((row) => ({
          id: row.id,
          username: row.username,
          role: row.role,
          totpEnabled: Boolean(row.totp_enabled),
          createdAt: row.created_at
        }));
      }
      return {
        success: true,
        account: publicAccount(auth.account),
        passkeys: passkeys.map(serializePasskey),
        users
      };
    },

    POST: async (context) => {
      const auth = context.authData;
      const db = auth.db;
      const account = auth.account;
      const body = parse(loginSchema, await readJson(context.request));
      const action = body.action || "";

      if (action === "change-username") {
        const username = parse(usernameSchema, body.username || "");
        const { error } = await db
          .from("accounts")
          .update({ username, updated_at: new Date().toISOString() })
          .eq("id", account.id);
        if (error) throw error;
        return { success: true, account: publicAccount({ ...account, username }) };
      }

      if (action === "totp-setup") {
        if (account.totpEnabled) throw new HttpError(400, "两步验证已开启，请先关闭");
        const secret = createTotpSecret();
        const { error } = await db
          .from("accounts")
          .update({ totp_secret: secret, totp_enabled: false, updated_at: new Date().toISOString() })
          .eq("id", account.id);
        if (error) throw error;
        const issuer = auth.settings?.siteTitle || "EdgeOne Links";
        const otpauthUrl = buildTotpUri(secret, account.username, issuer);
        const qrDataUrl = await totpQrDataUrl(otpauthUrl);
        return { success: true, secret, otpauthUrl, qrDataUrl };
      }

      if (action === "totp-enable") {
        const code = body.code || body.totpCode || "";
        if (!account.totpSecret) throw new HttpError(400, "请先获取两步验证二维码");
        if (!(await verifyTotp(account.totpSecret, code))) {
          throw new HttpError(400, "动态验证码错误");
        }
        const { error } = await db
          .from("accounts")
          .update({ totp_enabled: true, updated_at: new Date().toISOString() })
          .eq("id", account.id);
        if (error) throw error;
        return {
          success: true,
          account: publicAccount({ ...account, totpEnabled: true })
        };
      }

      if (action === "totp-disable") {
        const code = body.code || body.totpCode || "";
        if (!(await verifyTotp(account.totpSecret, code))) {
          throw new HttpError(400, "动态验证码错误");
        }
        const { error } = await db
          .from("accounts")
          .update({ totp_enabled: false, totp_secret: "", updated_at: new Date().toISOString() })
          .eq("id", account.id);
        if (error) throw error;
        return {
          success: true,
          account: publicAccount({ ...account, totpEnabled: false })
        };
      }

      if (action === "passkey-register-options") {
        const existing = await loadAccountPasskeys(db, account.id);
        const config = getWebAuthnConfig(context, auth.settings);
        const options = await createRegistrationOptions(config, account, existing);
        const challengeToken = await issueChallengeToken(context.env, {
          kind: "passkey-reg",
          ch: options.challenge,
          aid: account.id
        });
        return { success: true, options, challengeToken };
      }

      if (action === "passkey-register-verify") {
        const payload = await verifyChallengeToken(
          context.env,
          body.challengeToken || "",
          "passkey-reg"
        );
        if (!payload || payload.aid !== account.id) {
          throw new HttpError(400, "Passkey 注册已过期，请重试");
        }
        if (!body.response || typeof body.response !== "object") {
          throw new HttpError(400, "缺少 Passkey 响应");
        }
        const config = getWebAuthnConfig(context, auth.settings);
        const registrationInfo = await verifyRegistration(config, body.response, payload.ch);
        const credential = registrationInfo.credential;
        const transports = Array.isArray(body.response.response?.transports)
          ? body.response.response.transports
          : credential.transports || [];
        const name = String(body.name || "Passkey").trim().slice(0, 64) || "Passkey";
        const { data: created, error } = await db
          .from("passkeys")
          .insert({
            account_id: account.id,
            credential_id: credential.id,
            public_key: Buffer.from(credential.publicKey).toString("base64url"),
            counter: credential.counter || 0,
            transports,
            device_type: registrationInfo.credentialDeviceType || "singleDevice",
            backed_up: Boolean(registrationInfo.credentialBackedUp),
            name
          })
          .select(PASSKEY_COLUMNS)
          .single();
        if (error) throw error;
        return { success: true, passkey: serializePasskey(mapPasskey(created)) };
      }

      if (action === "passkey-delete") {
        if (!body.id) throw new HttpError(400, "缺少 Passkey ID");
        const { data, error } = await db
          .from("passkeys")
          .delete()
          .eq("id", body.id)
          .eq("account_id", account.id)
          .select("id");
        if (error) throw error;
        if (!data?.length) throw new HttpError(404, "Passkey 不存在");
        return { success: true };
      }

      if (action === "update-user") {
        if (account.role !== "admin") throw new HttpError(403, "需要管理员权限");
        if (!body.id) throw new HttpError(400, "缺少账号 ID");
        const { data: targetRow, error: findError } = await db
          .from("accounts")
          .select(ACCOUNT_COLUMNS)
          .eq("id", body.id)
          .maybeSingle();
        if (findError) throw findError;
        if (!targetRow) throw new HttpError(404, "账号不存在");
        const target = mapAccount(targetRow);
        const patch = { updated_at: new Date().toISOString() };
        if (body.username !== undefined) {
          patch.username = parse(usernameSchema, body.username);
        }
        if (body.role !== undefined && body.role !== target.role) {
          if (target.role === "admin" && body.role === "user") {
            const { data: admins, error: countError } = await db
              .from("accounts")
              .select("id")
              .eq("role", "admin");
            if (countError) throw countError;
            if (!admins || admins.length <= 1) {
              throw new HttpError(400, "至少需要保留一个管理员");
            }
          }
          patch.role = body.role;
        }
        const { data: updated, error: updateError } = await db
          .from("accounts")
          .update(patch)
          .eq("id", target.id)
          .select("id,username,role,totp_enabled,created_at")
          .single();
        if (updateError) throw updateError;
        return {
          success: true,
          user: {
            id: updated.id,
            username: updated.username,
            role: updated.role,
            totpEnabled: Boolean(updated.totp_enabled),
            createdAt: updated.created_at
          }
        };
      }

      throw new HttpError(400, "未知操作类型");
    }
  },
  { auth: requireAuth }
);
