import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { Layout } from './components/Layout';
import { Loading, ToastProvider } from './components/ui';
import './index.css';
import { ApiError } from './lib/api';
import { AuthProvider, useAuth } from './lib/auth';
import { AdminPage } from './pages/Admin';
import { AuditPage } from './pages/Audit';
import { AuthPage } from './pages/Auth';
import { CustomerPage, CustomersPage } from './pages/Customers';
import { DashboardPage } from './pages/Dashboard';
import { InboxPage } from './pages/Inbox';
import { OrderPage } from './pages/Order';
import { OrdersPage } from './pages/Orders';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/Password';
import { PricingPage } from './pages/Pricing';
import { ProductPage } from './pages/Product';
import { ProductsPage } from './pages/Products';
import { SettingsPage } from './pages/Settings';
import { ShopsPage } from './pages/Shops';
import { TeamPage } from './pages/Team';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

function Protected({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { pathname } = useLocation();
  if (status === 'loading') return <Loading />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: pathname }} />; // a link from Telegram must survive signing in
  return children;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const from = (useLocation().state as { from?: string } | null)?.from;
  if (status === 'loading') return <Loading />;
  if (status === 'authenticated') return <Navigate to={from ?? '/'} replace />;
  return children;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<PublicOnly><AuthPage mode="login" /></PublicOnly>} />
              <Route path="/register" element={<PublicOnly><AuthPage mode="register" /></PublicOnly>} />
              <Route path="/forgot-password" element={<PublicOnly><ForgotPasswordPage /></PublicOnly>} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route element={<Protected><Layout /></Protected>}>
                <Route index element={<DashboardPage />} />
                <Route path="orders" element={<OrdersPage />} />
                <Route path="orders/:id" element={<OrderPage />} />
                <Route path="inbox" element={<InboxPage />} />
                <Route path="inbox/:id" element={<InboxPage />} />
                <Route path="customers" element={<CustomersPage />} />
                <Route path="customers/:id" element={<CustomerPage />} />
                <Route path="products" element={<ProductsPage />} />
                <Route path="products/:id" element={<ProductPage />} />
                <Route path="pricing" element={<PricingPage />} />
                <Route path="shops" element={<ShopsPage />} />
                <Route path="team" element={<TeamPage />} />
                <Route path="audit" element={<AuditPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="admin" element={<AdminPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
