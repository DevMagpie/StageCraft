import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { stripRefreshQueryParam } from './hooks/usePWA';
import './index.css';

stripRefreshQueryParam();
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
