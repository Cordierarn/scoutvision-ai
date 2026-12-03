/**
 * Tessera - cadre et éléments de formulaire des pages de compte (même langage visuel que la page de connexion)
 */

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';

const Mark: React.FC = () => (
  <svg viewBox="0 0 80 96" className="w-9 h-11" aria-hidden>
    <polygon points="0,0 40,0 80,48 54,48 26,16 0,16" className="fill-ink" />
    <polygon points="80,96 40,96 0,48 26,48 54,80 80,80" className="fill-accent" />
  </svg>
);

export const AuthShell: React.FC<{ title: string; titleId: string; children: React.ReactNode; footer?: React.ReactNode }> = ({ title, titleId, children, footer }) => (
  <div className="fixed inset-0 overflow-y-auto bg-canvas">
    <main className="min-h-full flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[24rem]">
        <div className="flex flex-col items-center text-center mb-8">
          <Mark />
          <p className="mt-4 text-ink text-[15px] font-semibold tracking-[0.32em] pl-[0.32em]">SCOUTVISION</p>
          <p className="mt-1.5 text-[13px] text-ink-3">Football scouting, measured.</p>
        </div>
        <section className="sv-panel p-5 sm:p-6" aria-labelledby={titleId}>
          <h1 id={titleId} className="sv-label mb-4">{title}</h1>
          {children}
        </section>
        {footer && <div className="mt-5 text-center text-[13px] text-ink-3 space-y-2">{footer}</div>}
      </div>
    </main>
  </div>
);

export const Notice: React.FC<{ kind: 'error' | 'success' | 'info'; id?: string; children: React.ReactNode }> = ({ kind, id, children }) => {
  const tone = kind === 'error' ? 'border-neg/40 bg-neg/10' : kind === 'success' ? 'border-pos/40 bg-pos/10' : 'border-line bg-raised';
  return (
    <div id={id} role={kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-md border px-3 py-2 text-[13px] text-ink ${tone}`}>
      {kind === 'error' ? <AlertCircle className="w-4 h-4 mt-px shrink-0 text-neg" aria-hidden />
        : kind === 'success' ? <CheckCircle2 className="w-4 h-4 mt-px shrink-0 text-pos" aria-hidden /> : null}
      <span>{children}</span>
    </div>
  );
};

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> { id: string; label: string; hint?: string; invalid?: boolean }

export const Field = React.forwardRef<HTMLInputElement, FieldProps>(({ id, label, hint, invalid, className, ...input }, ref) => (
  <div>
    <label htmlFor={id} className="block text-[13px] text-ink-2 mb-1.5">{label}</label>
    <input ref={ref} id={id} aria-invalid={invalid || undefined} aria-describedby={hint ? `${id}-hint` : undefined}
      className={`sv-input h-10 text-[15px] ${className ?? ''}`} {...input} />
    {hint && <p id={`${id}-hint`} className="mt-1 text-2xs text-ink-4">{hint}</p>}
  </div>
));
Field.displayName = 'Field';

export const PasswordField = React.forwardRef<HTMLInputElement, FieldProps>(({ id, label, hint, invalid, ...input }, ref) => {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] text-ink-2 mb-1.5">{label}</label>
      <div className="relative">
        <input ref={ref} id={id} type={visible ? 'text' : 'password'} aria-invalid={invalid || undefined} aria-describedby={hint ? `${id}-hint` : undefined}
          className="sv-input h-10 text-[15px] pr-11" {...input} />
        <button type="button" onClick={() => setVisible(v => !v)} aria-controls={id} aria-pressed={visible}
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-ink-3 hover:text-ink hover:bg-overlay transition-colors">
          {visible ? <EyeOff className="w-4 h-4" aria-hidden /> : <Eye className="w-4 h-4" aria-hidden />}
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1 text-2xs text-ink-4">{hint}</p>}
    </div>
  );
});
PasswordField.displayName = 'PasswordField';

export const Submit: React.FC<{ busy: boolean; label: string; busyLabel: string; variant?: 'primary' | 'secondary' }> = ({ busy, label, busyLabel, variant = 'primary' }) => (
  <>
    <button type="submit" disabled={busy} className={`sv-btn ${variant === 'primary' ? 'sv-btn-primary' : 'sv-btn-secondary'} w-full h-10 text-[14px]`}>
      {busy && <span className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin" aria-hidden />}
      {busy ? busyLabel : label}
    </button>
    <p role="status" className="sr-only">{busy ? busyLabel : ''}</p>
  </>
);

export const Link: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} className="text-accent hover:text-accent-strong underline-offset-2 hover:underline">{children}</a>
);
