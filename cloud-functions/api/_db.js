import { createClient } from "@edgeone/makers-pg";
import { HttpError } from "./_http.js";

export const LINK_COLUMNS = "id,title,author,protocol,url,description,avatar_type,avatar,avatar_url,favicon,status,pinned,sort_order,created_at,updated_at";
export const UNION_COLUMNS = "id,name,official_url,url,website_icon,description,icon_type,icon_light,icon_dark,status,sort_order,created_at,updated_at";

export function getDb(env) {
  if (!env?.LINKS_URL || !env?.LINKS_SECRET_KEY) {
    throw new HttpError(500, "数据库环境变量未配置，请检查绑定并重新部署");
  }
  return createClient(env.LINKS_URL, env.LINKS_SECRET_KEY);
}

export async function rpc(db, name, args = {}) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

export async function rpcFirst(db, name, args = {}) {
  const data = await rpc(db, name, args);
  return Array.isArray(data) ? data[0] : data;
}

export async function getSettings(db) {
  const { data, error } = await db
    .from("site_settings")
    .select("data,updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  return {
    data: data?.data || {},
    updatedAt: data?.updated_at || null
  };
}

export async function saveSettings(db, data) {
  const { error } = await db
    .from("site_settings")
    .update({ data, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) throw error;
}

function toMs(value) {
  if (typeof value === "number") return value;
  const ms = Date.parse(value || "");
  return Number.isNaN(ms) ? null : ms;
}

export function mapLinkRow(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    protocol: row.protocol,
    url: row.url,
    description: row.description,
    avatarType: row.avatar_type,
    avatar: row.avatar,
    avatarUrl: row.avatar_url,
    favicon: row.favicon,
    status: row.status,
    pinned: Boolean(row.pinned),
    order: row.sort_order,
    createdAt: toMs(row.created_at),
    updatedAt: toMs(row.updated_at)
  };
}

export function mapUnionRow(row) {
  return {
    id: row.id,
    name: row.name,
    officialUrl: row.official_url,
    url: row.url,
    websiteIcon: row.website_icon,
    description: row.description,
    iconType: row.icon_type,
    iconLight: row.icon_light,
    iconDark: row.icon_dark,
    status: row.status,
    order: row.sort_order,
    createdAt: toMs(row.created_at),
    updatedAt: toMs(row.updated_at)
  };
}
