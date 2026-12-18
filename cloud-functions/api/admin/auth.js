import { getDb, getSettings, rpcFirst } from "../_db.js";
import {
  hashPassword,
  verifyPassword,
  issueToken,
  issueTwoFactorToken,
  verifyTwoFactorToken,
  issueChallengeToken,
  verifyChallengeToken,
  requireAuth,
  getAccountById,
  getAccountByUsername,
  mapAccount,
  mapPasskey,
  publicAccount,
  verifyTurnstile,
  PASSKEY_COLUMNS
} from "../_auth.js";
import { verifyTotp } from "../_totp.js";
import {
  getWebAuthnConfig,
  createAuthenticationOptions,
  verifyAuthentication
} from "../_webauthn.js";
import { HttpError, readJson, router } from "../_http.js";
import { loginSchema, parse, usernameSchema } from "../_validation.js";

async function publicAuthConfig(context) {
  try {
    const db = getDb(context.env);
    const settings = (await getSettings(db)).data;
    const { data: existing, error } = await db.from("accounts").select("id").limit(1);
    if (error) throw error;
    const hasAccounts = Array.isArray(existing) && existing.length > 0;
    const settingEnabled = Boolean(settings.registrationEnabled);
    return {
      turnstileEnabled: Boolean(settings.turnstileEnabled),
      turnstileSiteKey:
        settings.turnstileSiteKey || context.env?.TURNSTILE_SITE_KEY || "1x00000000000000000000AA",
      registrationEnabled: settingEnabled || !hasAccounts,
      hasAccounts
    };
  } catch {
    return {
      turnstileEnabled: false,
      turnstileSiteKey: "1x00000000000000000000AA",
      registrationEnabled: false,
      hasAccounts: true
    };
  }
}

async function checkTurnstile(context, settings, body) {
  if (!settings.turnstileEnabled) return;
  const secret = settings.turnstileSecretKey || context.env?.TURNSTILE_SECRET_KEY || "";
  const ok = await verifyTurnstile(body.turnstileToken || "", secret, context.clientIp);
  if (!ok) throw new HttpError(400, "请先完成 Cloudflare Turnstile 人机验证");
}

export const onRequest = router({
  GET: (context) => publicAuthConfig(context),

  POST: async (context) => {
    const body = parse(loginSchema, await readJson(context.request));
    const action = body.action || "login";

    if (action === "login") {
      if (!String(body.username || "").trim()) throw new HttpError(400, "请输入账号名");
      const username = parse(usernameSchema, body.username || "");
      const inputPassword = body.password || "";
      if (!inputPassword) throw new HttpError(400, "请输入密码");
      const db = getDb(context.env);
      const settings = (await getSettings(db)).data;
      await checkTurnstile(context, settings, body);

      const account = await getAccountByUsername(db, username);
      const check = verifyPassword(inputPassword, account?.passwordHash || "");
      if (!account || !check.ok) throw new HttpError(401, "账号或密码错误");

      if (check.needsUpgrade) {
        const nextHash = hashPassword(inputPassword);
        const { error } = await db
          .from("accounts")
          .update({ ["password_hash"]: nextHash, updated_at: new Date().toISOString() })
          .eq("id", account.id);
        if (error) throw error;
        account.passwordHash = nextHash;
      }

      if (account.totpEnabled) {
        return {
          requires2FA: true,
          twoFactorToken: await issueTwoFactorToken(context.env, account)
        };
      }
      const token = await issueToken(context.env, account);
      return { success: true, token, account: publicAccount(account) };
    }

    if (action === "login-2fa") {
      const payload = await verifyTwoFactorToken(context.env, body.twoFactorToken || "");
      if (!payload) throw new HttpError(401, "两步验证已过期，请重新登录");
      const db = getDb(context.env);
      const account = await getAccountById(db, payload.sub);
      if (!account || account.authVersion !== Number(payload.ver) || !account.totpEnabled) {
        throw new HttpError(401, "两步验证状态已变化，请重新登录");
      }
      if (!(await verifyTotp(account.totpSecret, body.totpCode || ""))) {
        throw new HttpError(401, "动态验证码错误");
      }
      const token = await issueToken(context.env, account);
      return { success: true, token, account: publicAccount(account) };
    }

    if (action === "register") {
      if (!String(body.username || "").trim()) throw new HttpError(400, "请输入账号名");
      const username = parse(usernameSchema, body.username || "");
      const inputPassword = body.password || "";
      if (inputPassword.length < 6) throw new HttpError(400, "密码长度不得少于 6 位");
      const db = getDb(context.env);
      const settings = (await getSettings(db)).data;
      await checkTurnstile(context, settings, body);

      const result = await rpcFirst(db, "register_account", {
        p_username: username,
        ["p_password_hash"]: hashPassword(inputPassword),
        p_registration_enabled: Boolean(settings.registrationEnabled)
      });
      if (!result?.ok) {
        if (result?.error === "REGISTRATION_CLOSED") throw new HttpError(403, "当前未开放注册");
        if (result?.error === "USERNAME_TAKEN") throw new HttpError(409, "账号名已被使用");
        throw new HttpError(400, "注册失败");
      }
      const account = mapAccount(result.account);
      const token = await issueToken(context.env, account);
      return { success: true, token, account: publicAccount(account) };
    }

    if (action === "passkey-login-options") {
      const db = getDb(context.env);
      const settings = (await getSettings(db)).data;
      const config = getWebAuthnConfig(context, settings);
      const options = await createAuthenticationOptions(config, []);
      const challengeToken = await issueChallengeToken(context.env, {
        kind: "passkey-auth",
        ch: options.challenge
      });
      return { options, challengeToken };
    }

    if (action === "passkey-login-verify") {
      const payload = await verifyChallengeToken(context.env, body.challengeToken || "", "passkey-auth");
      if (!payload) throw new HttpError(400, "Passkey 验证已过期，请重试");
      const response = body.response;
      if (!response || typeof response !== "object" || !response.id) {
        throw new HttpError(400, "缺少 Passkey 响应");
      }
      const db = getDb(context.env);
      const { data: passkeyRow, error } = await db
        .from("passkeys")
        .select(PASSKEY_COLUMNS)
        .eq("credential_id", response.id)
        .maybeSingle();
      if (error) throw error;
      if (!passkeyRow) throw new HttpError(401, "Passkey 未绑定");
      const passkey = mapPasskey(passkeyRow);
      const account = await getAccountById(db, passkey.accountId);
      if (!account) throw new HttpError(401, "账号不存在");
      const settings = (await getSettings(db)).data;
      const config = getWebAuthnConfig(context, settings);
      const info = await verifyAuthentication(config, response, payload.ch, passkey);
      await db
        .from("passkeys")
        .update({ counter: info.newCounter, last_used_at: new Date().toISOString() })
        .eq("id", passkey.id);
      const token = await issueToken(context.env, account);
      return { success: true, token, account: publicAccount(account) };
    }

    if (action === "verify") {
      const auth = await requireAuth(context);
      return { success: true, valid: true, account: publicAccount(auth.account) };
    }

    if (action === "change-password") {
      const auth = await requireAuth(context);
      const oldPassword = body.oldPassword || "";
      const newPassword = body.newPassword || "";
      if (!newPassword || newPassword.length < 6) {
        throw new HttpError(400, "新密码长度不得少于 6 位");
      }
      if (!verifyPassword(oldPassword, auth.account.passwordHash).ok) {
        throw new HttpError(400, "原密码不正确");
      }
      const nextHash = hashPassword(newPassword);
      const nextVersion = auth.account.authVersion + 1;
      const { error } = await auth.db
        .from("accounts")
        .update({
          ["password_hash"]: nextHash,
          auth_version: nextVersion,
          updated_at: new Date().toISOString()
        })
        .eq("id", auth.account.id);
      if (error) throw error;
      const token = await issueToken(context.env, {
        ...auth.account,
        passwordHash: nextHash,
        authVersion: nextVersion
      });
      return { success: true, token, message: "密码修改成功" };
    }

    throw new HttpError(400, "未知操作类型");
  }
});
