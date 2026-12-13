import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useGradebook } from '../../context/GradebookContext';
import { evaluatePassphraseStrength, MIN_PASSPHRASE_LENGTH } from '../../services/vaultCrypto';

export const VaultLockScreen: React.FC = () => {
  const {
    user,
    vaultStatus,
    vaultNotice,
    setupEncryptedVault,
    unlockVault,
    signOutGoogle,
  } = useGradebook();

  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = vaultStatus === 'NEEDS_SETUP';
  const isChecking = vaultStatus === 'CHECKING';
  const strength = evaluatePassphraseStrength(passphrase);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passphrase) return;

    if (isSetup) {
      if (!strength.valid) {
        setError(`La contraseña maestra debe tener al menos ${MIN_PASSPHRASE_LENGTH} caracteres.`);
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setError('Las dos contraseñas no coinciden.');
        return;
      }
      setBusy(true);
      try {
        await setupEncryptedVault(passphrase);
        setPassphrase('');
        setConfirmPassphrase('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo activar el cifrado.');
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      await unlockVault(passphrase);
      setPassphrase('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Contraseña maestra incorrecta.');
    } finally {
      setBusy(false);
    }
  };

  if (isChecking) {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-700">
        <div className="bg-white border border-slate-200 shadow-lg rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" />
          </div>
          <h1 className="text-base font-bold text-slate-900">Verificando bóveda cifrada...</h1>
          <p className="text-xs text-slate-500">
            Comprobando el estado de cifrado de extremo a extremo de tu cuaderno.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-100 via-blue-50/40 to-slate-100 flex flex-col items-center justify-center p-4">
      <div className="bg-white border border-slate-200/90 shadow-xl rounded-3xl p-6 sm:p-8 max-w-md w-full space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm ${
              isSetup
                ? 'bg-emerald-600 text-white'
                : 'bg-blue-600 text-white'
            }`}
          >
            {isSetup ? <ShieldCheck className="w-7 h-7" /> : <Lock className="w-7 h-7" />}
          </div>
          <h1 className="text-lg font-extrabold text-slate-900">
            {isSetup ? 'Activar Cifrado Total (E2EE)' : 'Cuaderno Protegido'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            {isSetup
              ? 'Tus datos se cifrarán en este dispositivo con AES-256 antes de subirse a la nube. Ni Firebase ni terceros podrán leer nombres, notas ni comentarios.'
              : 'Introduce tu contraseña maestra para descifrar tus clases en memoria. Puedes guardarla en el Llavero de Apple (Face ID / Touch ID).'}
          </p>
          {user?.email && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700">
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              <span>{user.email}</span>
            </div>
          )}
        </div>

        {vaultNotice && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{vaultNotice}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Hidden/readonly username field so Apple Keychain / Face ID / Chrome Password Manager bind cleanly */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={user?.email ? `cuaderno-vault::${user.email}` : 'cuaderno-vault'}
            readOnly
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              {isSetup ? 'Crea tu Contraseña Maestra' : 'Contraseña Maestra'}
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                name="password"
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                autoFocus
                required
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={isSetup ? 'Ej. 3-4 palabras fáciles de recordar...' : 'Tu contraseña maestra'}
                className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none text-sm text-slate-900"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                tabIndex={-1}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                title={showPass ? 'Ocultar' : 'Mostrar'}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {isSetup && (
              <div className="flex items-center justify-between pt-1 text-[11px]">
                <span
                  className={
                    strength.score >= 2
                      ? 'text-emerald-700 font-semibold'
                      : strength.valid
                        ? 'text-amber-700 font-medium'
                        : 'text-slate-500'
                  }
                >
                  {strength.label}
                </span>
                <div className="flex gap-1">
                  {[1, 2, 3].map((lvl) => (
                    <span
                      key={lvl}
                      className={`h-1.5 w-6 rounded-full ${
                        strength.score >= lvl
                          ? lvl === 3
                            ? 'bg-emerald-500'
                            : lvl === 2
                              ? 'bg-blue-500'
                              : 'bg-amber-400'
                          : 'bg-slate-200'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {isSetup && (
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Repite la Contraseña Maestra
              </label>
              <input
                type={showPass ? 'text' : 'password'}
                name="confirm-password"
                autoComplete="new-password"
                required
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                placeholder="Vuelve a escribirla"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none text-sm text-slate-900"
              />
            </div>
          )}

          {isSetup && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200/80 text-[11px] text-blue-950 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Guárdala en el Llavero de Apple / Gestor de contraseñas</span>
              </div>
              <p className="text-blue-900/80 leading-relaxed">
                Al ser cifrado real de conocimiento cero, <strong>nadie puede recuperar esta contraseña</strong> si la olvidas. Guárdala en tu Llavero (Face ID / Touch ID) para abrir rápido en Mac, iPad y móvil.
              </p>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !passphrase || (isSetup && !confirmPassphrase)}
            className={`w-full py-2.5 px-4 rounded-xl font-bold text-sm text-white shadow-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 ${
              isSetup
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isSetup ? 'Cifrando cuaderno...' : 'Descifrando...'}</span>
              </>
            ) : (
              <>
                {isSetup ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                <span>{isSetup ? 'Cifrar y Proteger mi Cuaderno' : 'Desbloquear Cuaderno'}</span>
              </>
            )}
          </button>
        </form>

        {user && (
          <div className="pt-2 border-t border-slate-100 flex justify-center">
            <button
              type="button"
              disabled={busy}
              onClick={() => void signOutGoogle()}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-rose-600 transition-colors font-medium"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Cerrar sesión y limpiar datos locales</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
