import { HttpError, badInput, bearer, conflict, hashToken, readJson, sessionToken } from './http.mjs';

const encoder = new TextEncoder();
// Workers Web Crypto accepts up to 100,000 PBKDF2 iterations.
const passwordIterations = 100_000;
const lockDuration = 5 * 60_000;
const sessionDuration = 7 * 24 * 60 * 60_000;
const dummySalt = new Uint8Array(16);

function validUsername(value) {
  return typeof value === 'string' && value.length >= 3 && value.length <= 16 && !/[^a-z0-9]/i.test(value);
}

function loginFailed() {
  return new HttpError(401, 'invalid_credentials', '帳號或密碼錯誤');
}

async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt, iterations: passwordIterations,
  }, key, 256);
  return new Uint8Array(bits);
}

export async function registerAccount(db, request) {
  const { username, password } = await readJson(request);
  if (!validUsername(username)) throw badInput('帳號須為 3 至 16 個英文字母或數字。');
  if (typeof password !== 'string' || !password.isWellFormed() || [...password].length < 8) {
    throw badInput('密碼至少需要 8 個有效字元。');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(password, salt);
  const result = await db.prepare(`
    INSERT INTO accounts (account_key, username, password_salt, password_hash)
    VALUES (?, ?, ?, ?) ON CONFLICT(account_key) DO NOTHING
  `).bind(username.toLowerCase(), username, salt.toBase64(), hash.toBase64()).run();
  if (!result.meta.changes) throw conflict('這個帳號已被使用。');
  return { username };
}

export async function loginAccount(db, request) {
  const { username, password } = await readJson(request).catch(error => {
    if (error instanceof HttpError) throw loginFailed();
    throw error;
  });
  if (!validUsername(username) || typeof password !== 'string') throw loginFailed();

  const accountKey = username.toLowerCase();
  const account = await db.prepare(`
    SELECT username, password_salt, password_hash, locked_until FROM accounts WHERE account_key = ?
  `).bind(accountKey).first();
  const salt = account ? Uint8Array.fromBase64(account.password_salt) : dummySalt;
  const hash = await derivePassword(password, salt);
  const now = Date.now();
  if (!account || account.locked_until > now) throw loginFailed();

  if (!password.isWellFormed() || !crypto.subtle.timingSafeEqual(hash, Uint8Array.fromBase64(account.password_hash))) {
    // The update uses the current counter so simultaneous failures all count.
    await db.prepare(`
      UPDATE accounts SET
        failed_attempts = CASE WHEN locked_until = 0 THEN failed_attempts + 1 ELSE 1 END,
        locked_until = CASE WHEN locked_until = 0 AND failed_attempts = 4 THEN ? ELSE 0 END
      WHERE account_key = ? AND locked_until <= ?
    `).bind(now + lockDuration, accountKey, now).run();
    throw loginFailed();
  }

  const token = sessionToken();
  const tokenHash = await hashToken(token);
  const [session] = await db.batch([
    db.prepare(`
      INSERT INTO account_sessions (token_hash, account_key, expires_at)
      SELECT ?, account_key, ? FROM accounts WHERE account_key = ? AND locked_until <= ?
    `).bind(tokenHash, now + sessionDuration, accountKey, now),
    db.prepare(`
      UPDATE accounts SET failed_attempts = 0, locked_until = 0 WHERE account_key = ? AND locked_until <= ?
    `).bind(accountKey, now),
    db.prepare('DELETE FROM account_sessions WHERE account_key = ? AND expires_at <= ?').bind(accountKey, now),
  ]);
  if (!session.meta.changes) throw loginFailed();
  return { username: account.username, token };
}

async function accountTokenHash(request) {
  try { return await hashToken(bearer(request)); }
  catch (error) {
    if (error instanceof HttpError) throw new HttpError(401, 'unauthorized', '請重新登入。');
    throw error;
  }
}

export async function authorizedAccount(db, request, now) {
  const tokenHash = await accountTokenHash(request);
  const session = await db.prepare(`
    SELECT accounts.account_key, accounts.username FROM account_sessions JOIN accounts USING (account_key)
    WHERE token_hash = ? AND expires_at > ?
  `).bind(tokenHash, now).first();
  if (!session) throw new HttpError(401, 'unauthorized', '請重新登入。');
  return session;
}

export async function accountSession(db, request, now) {
  const { username } = await authorizedAccount(db, request, now);
  return { username };
}

export async function logoutAccount(db, request) {
  const tokenHash = await accountTokenHash(request);
  await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(tokenHash).run();
  return { status: 'ok' };
}
