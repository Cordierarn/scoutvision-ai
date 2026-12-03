/**
 * Tessera - tiroir de navigation des petits écrans
 *
 * Boîte de dialogue native ouverte par `showModal()` : le navigateur garde le focus à l'intérieur, rend le reste
 * de la page inerte, ferme sur Échap. Le contenu n'est rendu qu'ouvert (une seule navigation dans la page).
 * À la fermeture, le focus revient au bouton qui a ouvert le tiroir. Un clic sur le voile ferme le tiroir.
 */
import React, { useEffect, useRef } from 'react';
import { closeDrawer, openDrawer } from './shellState';

interface NavDrawerProps {
  id: string;
  open: boolean;
  onClose: () => void;
  /** Bouton qui a ouvert le tiroir : il reprend le focus à la fermeture */
  triggerRef: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}

export const NavDrawer: React.FC<NavDrawerProps> = ({ id, open, onClose, triggerRef, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) { openDrawer(ref.current); wasOpen.current = true; }
    else if (wasOpen.current) { closeDrawer(ref.current, triggerRef.current); wasOpen.current = false; }
  }, [open, triggerRef]);

  return (
    <dialog
      ref={ref}
      id={id}
      aria-label="Menu de navigation"
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="sv-drawer fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(18rem,calc(100vw-3rem))] max-w-none p-0 bg-surface text-ink-2 border-r border-line backdrop:bg-canvas/70"
    >
      {open && <div className="h-full flex flex-col overflow-y-auto overscroll-contain">{children}</div>}
    </dialog>
  );
};
