import { describe, expect, it } from 'vitest';
import {
  createEncryptedVault,
  decryptWithSessionKey,
  encryptWithSessionKey,
  evaluatePassphraseStrength,
  isEncryptedEnvelope,
  isVaultSessionExpired,
  unlockEncryptedEnvelope,
  VAULT_ENVELOPE_MARKER,
  VAULT_SESSION_TTL_MS,
} from '../../services/vaultCrypto';

const TEST_ITERATIONS = 100_000; // fast in unit tests while staying >= min guard

describe('vaultCrypto (Zero-Knowledge E2EE)', () => {
  it('encrypts and decrypts a workspace payload with gzip and hides all PII in ciphertext', async () => {
    const sample = {
      version: 4,
      updatedAt: '2026-12-12T10:00:00.000Z',
      classes: [
        {
          id: 'bk_1',
          name: '2º ESO A',
          school: 'Colegio Privado Test',
          tutor: 'Tutora Ejemplo',
          students: [
            {
              id: 'stu_1',
              firstName: 'Lucía',
              lastName: 'García Pérez',
              tags: ['NEAE', 'SALUD'],
              notes: 'Alergia grave a frutos secos',
            },
          ],
        },
      ],
    };

    const { envelope, session } = await createEncryptedVault(
      sample,
      'MiFraseSecreta2026!',
      'uid_docente_123',
      sample.updatedAt,
      TEST_ITERATIONS
    );

    expect(isEncryptedEnvelope(envelope)).toBe(true);
    expect(envelope.__e2ee).toBe(VAULT_ENVELOPE_MARKER);
    expect(envelope.alg).toBe('AES-256-GCM');
    expect(envelope.scope).toBe('uid_docente_123');
    expect(envelope.updatedAt).toBe(sample.updatedAt);

    // Zero PII must appear anywhere in the serialized envelope
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('Lucía');
    expect(serialized).not.toContain('García');
    expect(serialized).not.toContain('Alergia');
    expect(serialized).not.toContain('Colegio');
    expect(serialized).not.toContain('Tutora');

    // Non-extractable key in RAM
    expect(session.key.extractable).toBe(false);

    // Fast decrypt with RAM session key
    const decryptedFast = await decryptWithSessionKey<typeof sample>(
      envelope,
      session,
      'uid_docente_123'
    );
    expect(decryptedFast).toEqual(sample);

    // Cold unlock with passphrase on another device
    const unlocked = await unlockEncryptedEnvelope<typeof sample>(
      envelope,
      'MiFraseSecreta2026!',
      'uid_docente_123'
    );
    expect(unlocked.data).toEqual(sample);
  });

  it('generates a fresh unique IV on every encryption with the same session key', async () => {
    const { envelope: e1, session } = await createEncryptedVault(
      { ok: 1 },
      'MiFraseSecreta2026!',
      'uid_1',
      '2026-12-12T10:00:00.000Z',
      TEST_ITERATIONS
    );
    const e2 = await encryptWithSessionKey({ ok: 1 }, session, '2026-12-12T10:00:01.000Z');

    expect(e1.iv).not.toBe(e2.iv);
    expect(e1.ciphertext).not.toBe(e2.ciphertext);
  });

  it('rejects wrong passphrase, tampered ciphertext, and cross-UID scope substitution', async () => {
    const { envelope } = await createEncryptedVault(
      { secret: 'alumnos' },
      'ContrasenaCorrecta!99',
      'uid_real',
      '2026-12-12T10:00:00.000Z',
      TEST_ITERATIONS
    );

    await expect(
      unlockEncryptedEnvelope(envelope, 'ContrasenaIncorrecta!99', 'uid_real')
    ).rejects.toThrow(/incorrecta/i);

    await expect(
      unlockEncryptedEnvelope(envelope, 'ContrasenaCorrecta!99', 'uid_otro_usuario')
    ).rejects.toThrow(/no corresponde/i);

    // Tamper 1 byte in ciphertext -> GCM auth tag must reject
    const tampered = {
      ...envelope,
      ciphertext:
        (envelope.ciphertext[0] === 'A' ? 'B' : 'A') + envelope.ciphertext.slice(1),
    };
    await expect(
      unlockEncryptedEnvelope(tampered, 'ContrasenaCorrecta!99', 'uid_real')
    ).rejects.toThrow(/incorrecta|corruptos/i);

    // Tamper scope -> AAD mismatch must reject
    const scopeTampered = { ...envelope, scope: 'uid_atacante' };
    await expect(
      unlockEncryptedEnvelope(scopeTampered, 'ContrasenaCorrecta!99', 'uid_atacante')
    ).rejects.toThrow(/incorrecta|corruptos/i);
  });

  it('encrypts and decrypts a large (>500KB) workspace without CompressionStream backpressure deadlock', async () => {
    const bigPayload = {
      updatedAt: '2026-12-13T18:00:00.000Z',
      classes: Array.from({ length: 45 }, (_, ci) => ({
        id: `bk_${ci}`,
        name: `Clase ${ci}`,
        students: Array.from({ length: 30 }, (_, si) => ({
          id: `s_${ci}_${si}`,
          firstName: `Nombre${si}`,
          lastName: `Apellido${si} SegundoApellido${ci}`,
          notes: 'Nota de prueba suficientemente larga para superar el buffer interno de 64KB de CompressionStream en navegadores.',
        })),
        cells: Object.fromEntries(
          Array.from({ length: 30 }, (_, si) => [
            `s_${ci}_${si}::col_1`,
            { grade: 8.5, comment: 'Buen trabajo durante toda la evaluación en clase y actividades.' },
          ])
        ),
      })),
    };
    const rawSize = JSON.stringify(bigPayload).length;
    expect(rawSize).toBeGreaterThan(400_000);

    const { envelope } = await createEncryptedVault(
      bigPayload,
      'FraseMaestraGrande2026!',
      'uid_big',
      bigPayload.updatedAt,
      TEST_ITERATIONS
    );
    const unlocked = await unlockEncryptedEnvelope<typeof bigPayload>(
      envelope,
      'FraseMaestraGrande2026!',
      'uid_big'
    );
    expect(unlocked.data.classes).toHaveLength(45);
    expect(unlocked.data.classes[44].students[29].firstName).toBe('Nombre29');
  });

  it('evaluates passphrase strength accurately', () => {
    expect(evaluatePassphraseStrength('corta').valid).toBe(false);
    expect(evaluatePassphraseStrength('diezletras').valid).toBe(true);
    expect(evaluatePassphraseStrength('MiFraseMuyFuerte2026!').score).toBe(3);
  });

  it('keeps persisted vault sessions alive up to 48 hours of inactivity and expires at >= 48h', () => {
    expect(VAULT_SESSION_TTL_MS).toBe(48 * 60 * 60 * 1000);
    const t0 = 1_700_000_000_000;
    expect(isVaultSessionExpired(t0, t0 + 47 * 60 * 60 * 1000 + 59 * 60 * 1000)).toBe(false);
    expect(isVaultSessionExpired(t0, t0 + 48 * 60 * 60 * 1000)).toBe(true);
    expect(isVaultSessionExpired(t0, t0 + 72 * 60 * 60 * 1000)).toBe(true);
    expect(isVaultSessionExpired(0, t0)).toBe(true);
  });
});
