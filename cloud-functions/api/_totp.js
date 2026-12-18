import { generateSecret, verify, generateURI } from "otplib";
import QRCode from "qrcode";

export function createTotpSecret() {
  return generateSecret();
}

export function buildTotpUri(secret, username, issuer = "EdgeOne Links") {
  return generateURI({ issuer, label: username, secret });
}

export async function verifyTotp(secret, token) {
  if (!secret || !token) return false;
  try {
    const result = await verify({ secret, token: String(token).trim() });
    return Boolean(result.valid);
  } catch {
    return false;
  }
}

export async function totpQrDataUrl(uri) {
  return QRCode.toDataURL(uri, { margin: 1, width: 220 });
}
