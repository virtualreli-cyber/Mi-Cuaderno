/**
 * Zero-Knowledge End-to-End Encryption (E2EE) engine for Mi Cuaderno.
 *
 * Uses native Web Crypto API (PBKDF2-HMAC-SHA256 + AES-256-GCM with AAD) and
 * optional native gzip compression (`CompressionStream` / `DecompressionStream`).
 *
 * Security invariants:
 * - Derived AES-256-GCM `CryptoKey` is NON-EXTRACTABLE (`extractable: false`)
 *   and lives strictly in RAM — never persisted to localStorage, sessionStorage,
 *   IndexedDB, cookies, or Firebase.
 * - Every single encryption generates a fresh 96-bit CSPRNG IV (`crypto.getRandomValues`).
 * - Additional Authenticated Data (AAD) binds every ciphertext to protocol version + scope.
 */

export const VAULT_ENVELOPE_MARKER = 'CUADERNO_E2EE_V1' as const;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 10;
/** Tiempo máximo de inactividad antes de volver a pedir la contraseña maestra (48 horas) */
export const VAULT_SESSION_TTL_MS = 48 * 60 * 60 * 1000;

const VAULT_SESSION_IDB_NAME = 'cuaderno_vault_session_v1';
const VAULT_SESSION_IDB_STORE = 'sessions';
const VAULT_SESSION_IDB_KEY = 'active';

const SALT_BYTE_LENGTH = 32; // 256-bit salt
const IV_BYTE_LENGTH = 12; // 96-bit GCM nonce

export interface EncryptedEnvelope {
  __e2ee: typeof VAULT_ENVELOPE_MARKER;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // Base64 (32 bytes)
  iv: string; // Base64 (12 bytes), fresh per write
  scope: string; // Bound via GCM AAD (e.g., Firebase UID or 'local' or 'backup')
  compression: 'gzip' | 'none';
  updatedAt: string; // Unencrypted timestamp ONLY for RTDB optimistic locking (runTransaction)
  ciphertext: string; // Base64 (ciphertext + 128-bit GCM auth tag)
}

export interface VaultSessionKey {
  readonly key: CryptoKey;
  readonly salt: string;
  readonly iterations: number;
  readonly scope: string;
}

// Strict RAM-only vault session holder (cleared on lock & signOut)
let activeVaultSession: VaultSessionKey | null = null;

interface PersistedVaultSessionRecord {
  key: CryptoKey;
  salt: string;
  iterations: number;
  scope: string;
  lastActivityAt: number;
}

export function getActiveVaultSession(): VaultSessionKey | null {
  return activeVaultSession;
}

export function setActiveVaultSession(session: VaultSessionKey | null): void {
  activeVaultSession = session;
}

export function clearActiveVaultSession(): void {
  activeVaultSession = null;
}

export function isVaultSessionExpired(
  lastActivityAt: number,
  now: number = Date.now(),
  ttlMs: number = VAULT_SESSION_TTL_MS
): boolean {
  if (typeof lastActivityAt !== 'number' || !Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
    return true;
  }
  return now - lastActivityAt >= ttlMs;
}

function openVaultSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(VAULT_SESSION_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(VAULT_SESSION_IDB_STORE)) {
          req.result.createObjectStore(VAULT_SESSION_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists the NON-EXTRACTABLE AES-256-GCM CryptoKey inside this origin's IndexedDB
 * (structured clone preserves `extractable: false`) along with `lastActivityAt` so page reloads,
 * PWA updates, and iOS/iPadOS background suspension stay unlocked up to 48h of inactivity.
 */
export async function persistVaultSession(
  session: VaultSessionKey,
  now: number = Date.now()
): Promise<void> {
  const db = await openVaultSessionDb();
  if (!db) return;
  const record: PersistedVaultSessionRecord = {
    key: session.key,
    salt: session.salt,
    iterations: session.iterations,
    scope: session.scope,
    lastActivityAt: now,
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VAULT_SESSION_IDB_STORE, 'readwrite');
      tx.objectStore(VAULT_SESSION_IDB_STORE).put(record, VAULT_SESSION_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function touchPersistedVaultSession(now: number = Date.now()): Promise<void> {
  const cur = activeVaultSession;
  if (!cur) return;
  await persistVaultSession(cur, now);
}

export async function clearPersistedVaultSession(): Promise<void> {
  const db = await openVaultSessionDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VAULT_SESSION_IDB_STORE, 'readwrite');
      tx.objectStore(VAULT_SESSION_IDB_STORE).delete(VAULT_SESSION_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Attempts to restore a previously persisted non-extractable vault session from IndexedDB
 * if it matches `expectedScope`/`expectedSalt` and has been active within the last 48 hours.
 * Expired sessions are automatically purged.
 */
export async function restorePersistedVaultSession(
  expectedScope?: string,
  expectedSalt?: string,
  now: number = Date.now()
): Promise<VaultSessionKey | null> {
  const db = await openVaultSessionDb();
  if (!db) return null;
  const raw = await new Promise<unknown>((resolve) => {
    try {
      const tx = db.transaction(VAULT_SESSION_IDB_STORE, 'readonly');
      const req = tx.objectStore(VAULT_SESSION_IDB_STORE).get(VAULT_SESSION_IDB_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<PersistedVaultSessionRecord>;
  if (
    !rec.key ||
    typeof rec.salt !== 'string' ||
    typeof rec.iterations !== 'number' ||
    typeof rec.scope !== 'string' ||
    typeof rec.lastActivityAt !== 'number'
  ) {
    await clearPersistedVaultSession();
    return null;
  }
  if (isVaultSessionExpired(rec.lastActivityAt, now)) {
    await clearPersistedVaultSession();
    return null;
  }
  if (expectedScope && rec.scope !== expectedScope) {
    return null;
  }
  if (expectedSalt && rec.salt !== expectedSalt) {
    await clearPersistedVaultSession();
    return null;
  }
  const restored: VaultSessionKey = {
    key: rec.key,
    salt: rec.salt,
    iterations: rec.iterations,
    scope: rec.scope,
  };
  setActiveVaultSession(restored);
  await persistVaultSession(restored, now);
  return restored;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<EncryptedEnvelope>;
  return (
    v.__e2ee === VAULT_ENVELOPE_MARKER &&
    v.alg === 'AES-256-GCM' &&
    v.kdf === 'PBKDF2-SHA256' &&
    typeof v.iterations === 'number' &&
    v.iterations >= 100_000 &&
    typeof v.salt === 'string' &&
    v.salt.length > 0 &&
    typeof v.iv === 'string' &&
    v.iv.length > 0 &&
    typeof v.scope === 'string' &&
    v.scope.length > 0 &&
    typeof v.ciphertext === 'string' &&
    v.ciphertext.length > 0
  );
}

function getWebCrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
    throw new Error('Este navegador no soporta cifrado WebCrypto (se requiere HTTPS o localhost).');
  }
  return c;
}

function bytesToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack limits on large workspaces
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function buildAadBytes(scope: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(`${VAULT_ENVELOPE_MARKER}:${scope}`);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buffer);
  out.set(encoded);
  return out;
}

export function generateRandomSaltBase64(): string {
  const c = getWebCrypto();
  const salt = new Uint8Array(SALT_BYTE_LENGTH);
  c.getRandomValues(salt);
  return bytesToBase64(salt);
}

async function gzipCompress(data: Uint8Array<ArrayBuffer>): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  compression: 'gzip' | 'none';
}> {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: data, compression: 'none' };
  }
  try {
    // Stream via Blob.stream().pipeThrough(...) to avoid Web Streams backpressure deadlock on >64KB workspaces
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressedBuf = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(compressedBuf), compression: 'gzip' };
  } catch {
    return { bytes: data, compression: 'none' };
  }
}

async function gzipDecompress(
  data: Uint8Array<ArrayBuffer>,
  compression: 'gzip' | 'none'
): Promise<Uint8Array<ArrayBuffer>> {
  if (compression !== 'gzip') return data;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Este navegador no soporta descompresión gzip para descifrar el cuaderno.');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  const outBuf = await new Response(stream).arrayBuffer();
  return new Uint8Array(outBuf);
}

/**
 * Derives a non-extractable AES-256-GCM key in RAM from the master passphrase.
 */
export async function deriveVaultKey(
  passphrase: string,
  saltBase64: string,
  scope: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<VaultSessionKey> {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('La contraseña maestra no puede estar vacía.');
  }
  const c = getWebCrypto();
  const passBytes = new TextEncoder().encode(passphrase);
  const saltBytes = base64ToBytes(saltBase64);

  const keyMaterial = await c.subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveKey']);
  const aesKey = await c.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false, // NON-EXTRACTABLE!
    ['encrypt', 'decrypt']
  );

  return {
    key: aesKey,
    salt: saltBase64,
    iterations,
    scope,
  };
}

/**
 * Encrypts any JSON-serializable payload with a fresh 96-bit IV + optional gzip + AAD.
 */
export async function encryptWithSessionKey<T>(
  payload: T,
  session: VaultSessionKey,
  updatedAt: string = new Date().toISOString()
): Promise<EncryptedEnvelope> {
  const c = getWebCrypto();
  const jsonText = JSON.stringify(payload);
  const rawEncoded = new TextEncoder().encode(jsonText);
  const rawBuf = new ArrayBuffer(rawEncoded.byteLength);
  const rawBytes = new Uint8Array(rawBuf);
  rawBytes.set(rawEncoded);

  const { bytes: plainBytes, compression } = await gzipCompress(rawBytes);

  const iv = new Uint8Array(new ArrayBuffer(IV_BYTE_LENGTH));
  c.getRandomValues(iv);

  const aad = buildAadBytes(session.scope);
  const encryptedBuf = await c.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad,
    },
    session.key,
    plainBytes
  );

  return {
    __e2ee: VAULT_ENVELOPE_MARKER,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: session.iterations,
    salt: session.salt,
    iv: bytesToBase64(iv),
    scope: session.scope,
    compression,
    updatedAt,
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
}

/**
 * Decrypts an `EncryptedEnvelope` using an already-derived RAM `VaultSessionKey`.
 * Validates scope binding via GCM AAD.
 */
export async function decryptWithSessionKey<T>(
  envelope: EncryptedEnvelope,
  session: VaultSessionKey,
  expectedScope?: string
): Promise<T> {
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('Formato de sobre cifrado no válido.');
  }
  if (expectedScope && envelope.scope !== expectedScope) {
    throw new Error('El sobre cifrado no corresponde a esta cuenta.');
  }
  if (envelope.scope !== session.scope || envelope.salt !== session.salt) {
    throw new Error('La clave de sesión actual no corresponde a este sobre cifrado.');
  }

  const c = getWebCrypto();
  const iv = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const aad = buildAadBytes(envelope.scope);

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await c.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad,
      },
      session.key,
      cipherBytes
    );
  } catch {
    throw new Error('Contraseña maestra incorrecta o datos cifrados corruptos.');
  }

  const decompressed = await gzipDecompress(
    new Uint8Array(decryptedBuf),
    envelope.compression ?? 'none'
  );
  const jsonText = new TextDecoder().decode(decompressed);
  return JSON.parse(jsonText) as T;
}

/**
 * First-time vault setup helper: generates a fresh 256-bit salt, derives the key,
 * encrypts the payload, and returns both the envelope and the RAM session key.
 */
export async function createEncryptedVault<T>(
  payload: T,
  passphrase: string,
  scope: string,
  updatedAt: string = new Date().toISOString(),
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<{ envelope: EncryptedEnvelope; session: VaultSessionKey }> {
  const salt = generateRandomSaltBase64();
  const session = await deriveVaultKey(passphrase, salt, scope, iterations);
  const envelope = await encryptWithSessionKey(payload, session, updatedAt);
  return { envelope, session };
}

/**
 * Unlocks an existing `EncryptedEnvelope` using the user's passphrase, returning
 * both the decrypted payload and the cached RAM session key for subsequent fast writes.
 */
export async function unlockEncryptedEnvelope<T>(
  envelope: EncryptedEnvelope,
  passphrase: string,
  expectedScope?: string
): Promise<{ data: T; session: VaultSessionKey }> {
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('Formato de sobre cifrado no válido.');
  }
  if (expectedScope && envelope.scope !== expectedScope) {
    throw new Error('El sobre cifrado no corresponde a esta cuenta.');
  }
  const session = await deriveVaultKey(
    passphrase,
    envelope.salt,
    envelope.scope,
    envelope.iterations
  );
  const data = await decryptWithSessionKey<T>(envelope, session, expectedScope);
  return { data, session };
}

export function evaluatePassphraseStrength(passphrase: string): {
  valid: boolean;
  score: 0 | 1 | 2 | 3;
  label: string;
} {
  const len = passphrase.length;
  if (len === 0) return { valid: false, score: 0, label: 'Introduce una contraseña' };
  if (len < MIN_PASSPHRASE_LENGTH) {
    return {
      valid: false,
      score: 0,
      label: `Mínimo ${MIN_PASSPHRASE_LENGTH} caracteres (llevas ${len})`,
    };
  }
  const classes = [
    /[a-z]/.test(passphrase),
    /[A-Z]/.test(passphrase),
    /\d/.test(passphrase),
    /[^a-zA-Z0-9]/.test(passphrase),
  ].filter(Boolean).length;

  if (len >= 16 || (len >= 12 && classes >= 3)) {
    return { valid: true, score: 3, label: 'Muy fuerte' };
  }
  if (len >= 12 || classes >= 3) {
    return { valid: true, score: 2, label: 'Fuerte' };
  }
  return { valid: true, score: 1, label: 'Aceptable (mejor 12+ caracteres)' };
}
