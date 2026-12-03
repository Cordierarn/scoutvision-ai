import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import SessionGate from './components/auth/SessionGate';
import { installSessionGuard } from './services/authService';
import { installErrorReporting } from './services/errorReporting';
import './styles/index.css';
import { applyTheme, currentTheme } from './theme/theme';

// Filet de sécurité : theme/boot.js a déjà posé le thème avant le premier rendu ; on le confirme ici
applyTheme(currentTheme());

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// Erreurs fatales signalées au serveur (build de production), avant le garde de session : fetch d'origine
installErrorReporting();
// Session expirée (401) ou page restaurée depuis le cache après déconnexion : retour à la connexion
installSessionGuard();

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <SessionGate>
      <App />
    </SessionGate>
  </React.StrictMode>
);
