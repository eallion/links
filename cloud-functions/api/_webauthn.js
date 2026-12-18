import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} from "@simplewebauthn/server";
import { HttpError } from "./_http.js";

export function getWebAuthnConfig(context, settings) {
  const requestUrl = new URL(context.request.url);
  const headers = context.request.headers;
  let browserOrigin = "";
  const originHeader = headers.get("origin") || "";
  const referer = headers.get("referer") || "";
  for (const candidate of [originHeader, referer]) {
    if (!candidate || candidate === "null") continue;
    try {
      browserOrigin = new URL(candidate).origin;
      break;
    } catch {
      // ignore invalid header
    }
  }
  if (!browserOrigin) browserOrigin = requestUrl.origin;

  const origin = String(context.env?.WEBAUTHN_ORIGIN || browserOrigin).trim().replace(/\/+$/, "");
  let rpID = String(context.env?.WEBAUTHN_RP_ID || "").trim();
  if (!rpID) {
    try {
      rpID = new URL(origin).hostname;
    } catch {
      rpID = requestUrl.hostname;
    }
  }
  return {
    rpID,
    origin,
    rpName: settings?.siteTitle || "EdgeOne Links"
  };
}

export async function createRegistrationOptions(config, account, passkeys = []) {
  return generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: account.username,
    userDisplayName: account.username,
    userID: new TextEncoder().encode(account.id),
    excludeCredentials: passkeys.map((item) => ({
      id: item.credentialId,
      transports: item.transports
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred"
    }
  });
}

export async function verifyRegistration(config, response, challenge) {
  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID
    });
    if (!verification.verified || !verification.registrationInfo) {
      throw new HttpError(400, "Passkey 注册验证失败");
    }
    return verification.registrationInfo;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Passkey 注册验证失败");
  }
}

export async function createAuthenticationOptions(config, passkeys = []) {
  const allowCredentials = passkeys.length
    ? passkeys.map((item) => ({ id: item.credentialId, transports: item.transports }))
    : undefined;
  return generateAuthenticationOptions({
    rpID: config.rpID,
    allowCredentials,
    userVerification: "preferred"
  });
}

export async function verifyAuthentication(config, response, challenge, passkey) {
  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
        counter: passkey.counter,
        transports: passkey.transports
      }
    });
    if (!verification.verified) {
      throw new HttpError(401, "Passkey 验证失败");
    }
    return verification.authenticationInfo;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, "Passkey 验证失败");
  }
}
