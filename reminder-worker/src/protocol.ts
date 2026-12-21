/** Backend-only protocol; never imported by the PWA bundle. No network or storage side effects. */
export const MAX_SCHEDULE_AHEAD_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_REQUEST_BYTES = 4096;
export interface PushSubscriptionData { endpoint: string; expirationTime: number | null; keys: { p256dh: string; auth: string } }
export interface PlanCommand { revision: number; action: 'schedule' | 'cancel'; remindAt: number | null }
export class ProtocolError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) { super(message); this.name = 'ProtocolError'; this.code = code; this.status = status; }
}
function fail(code: string, message: string, status = 400): never { throw new ProtocolError(code, message, status); }
function object(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('invalid_body', '请求必须是对象');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !allowed.includes(key))) return fail('unknown_field', '请求包含不支持的字段');
  return record;
}
function canonicalBytes(value: unknown, length: number): Uint8Array {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length > 128) return fail('invalid_key', '密钥编码无效');
  let raw: string;
  try { raw = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)); }
  catch { return fail('invalid_key', '密钥编码无效'); }
  const canonical = btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  if (raw.length !== length || canonical !== value) return fail('invalid_key', '密钥长度或编码无效');
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}
export function opaqueId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(value)) return fail('invalid_id', '标识无效');
  return value;
}
/** Scope deliberately limited to iPhone/APNs until other providers are separately verified. */
export function applePushEndpoint(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) return fail('invalid_endpoint', '推送地址无效');
  let url: URL;
  try { url = new URL(value); } catch { return fail('invalid_endpoint', '推送地址无效'); }
  if (url.protocol !== 'https:' || url.hostname !== 'web.push.apple.com' || url.port || url.username || url.password || url.hash || url.pathname === '/') {
    return fail('unsupported_endpoint', '目前只支持已验证的iPhone推送服务地址');
  }
  // Reject parser-normalized variants; the endpoint is an opaque service-issued URL.
  if (url.href !== value) return fail('invalid_endpoint', '推送地址格式无效');
  return url.href;
}
export async function parseSubscription(value: unknown): Promise<PushSubscriptionData> {
  const body = object(value, ['endpoint', 'expirationTime', 'keys']);
  const endpoint = applePushEndpoint(body.endpoint);
  const keys = object(body.keys, ['p256dh', 'auth']);
  const point = canonicalBytes(keys.p256dh, 65);
  canonicalBytes(keys.auth, 16);
  if (point[0] !== 4) return fail('invalid_key', '订阅公钥无效');
  try { await crypto.subtle.importKey('raw', point, { name: 'ECDH', namedCurve: 'P-256' }, false, []); }
  catch { return fail('invalid_key', '订阅公钥无效'); }
  const expirationTime = body.expirationTime ?? null;
  if (expirationTime !== null && (typeof expirationTime !== 'number' || !Number.isSafeInteger(expirationTime) || expirationTime < 0 || expirationTime > 8640000000000000)) return fail('invalid_expiration', '订阅过期时间无效');
  return { endpoint, expirationTime, keys: { p256dh: keys.p256dh as string, auth: keys.auth as string } };
}
export async function parseRegistration(value: unknown): Promise<{ deviceId: string; subscription: PushSubscriptionData }> {
  const body = object(value, ['deviceId', 'subscription']);
  return { deviceId: opaqueId(body.deviceId), subscription: await parseSubscription(body.subscription) };
}
export function bearerSecret(header: string | null): string {
  const match = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i);
  if (!match) return fail('invalid_authorization', '需要有效的设备凭据', 401);
  try { canonicalBytes(match[1], 32); }
  catch { return fail('invalid_authorization', '需要有效的设备凭据', 401); }
  return match[1];
}
export async function secretHash(secret: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}
/** Parse canonical payload before checking stored revision/idempotency. */
export function parsePlanCommand(value: unknown): PlanCommand {
  const body = object(value, ['revision', 'action', 'remindAt']);
  if (typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision) || body.revision < 1 || body.revision > 2147483647) return fail('invalid_revision', '提醒版本无效');
  if (body.action !== 'schedule' && body.action !== 'cancel') return fail('invalid_action', '提醒操作无效');
  if (body.action === 'cancel') {
    if (body.remindAt !== null && body.remindAt !== undefined) return fail('invalid_time', '取消操作不能安排提醒时间');
    return { revision: body.revision, action: 'cancel', remindAt: null };
  }
  if (typeof body.remindAt !== 'number' || !Number.isSafeInteger(body.remindAt) || body.remindAt < 0 || body.remindAt > 8640000000000000) return fail('invalid_time', '提醒时间无效');
  return { revision: body.revision, action: 'schedule', remindAt: body.remindAt };
}
/** Apply only to a NEW revision: replaying an accepted command must stay idempotent after its due time. */
export function assertScheduleWindow(command: PlanCommand, now: number): void {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid server clock');
  if (command.action === 'cancel') return;
  if (command.remindAt === null || command.remindAt <= now) return fail('past_reminder', '提醒时间必须在未来');
  if (command.remindAt - now > MAX_SCHEDULE_AHEAD_MS) return fail('reminder_too_far', '最多安排90天内的提醒');
}
export function commandFingerprint(command: PlanCommand): string {
  // Contains only canonical action/time, no personal task text or secrets.
  return `${command.action}:${command.remindAt ?? '-'}`;
}
