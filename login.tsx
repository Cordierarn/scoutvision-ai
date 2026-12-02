import React from 'react';
import ReactDOM from 'react-dom/client';
import LoginPage from './components/auth/LoginPage';
import { accountPageFor } from './components/auth/account/AccountPages';
import './styles/index.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Could not find root element to mount to');

// Bundle public : connexion historique (/login) ou pages des comptes Supabase (/compte/…), selon le chemin
const AccountPage = accountPageFor(window.location.pathname);

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    {AccountPage ? <AccountPage /> : <LoginPage />}
  </React.StrictMode>
);
