import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { DataPreloadProvider } from './context/DataPreloadContext.tsx';
import { DataCacheProvider } from './context/DataCacheContext.tsx';
import './index.css';
import './App.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <DataPreloadProvider>
          <DataCacheProvider>
            <App />
          </DataCacheProvider>
        </DataPreloadProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>
);
