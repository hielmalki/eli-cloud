import { LivePlatform } from './pages/platform/LivePlatform'
import { ConnectDialog } from './pages/projects/ConnectDialog'
import { ProjectSetup } from './pages/platform/ProjectSetup'
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom'
import { AuthProvider, RedirectIfAuthed, RequireAuth } from './auth/AuthContext'
import { AppShell } from './layout/AppShell'
import { Root } from './layout/Root'
import { AuthLayout, AuthPending } from './pages/auth/AuthLayout'
import { Forgot } from './pages/auth/Forgot'
import { Login } from './pages/auth/Login'
import { Register } from './pages/auth/Register'
import { Verify } from './pages/auth/Verify'
import { PublicExperience } from './pages/landing/PublicExperience'
import { Contact } from './pages/landing/Contact'
import { ComingSoon } from './pages/Pages'
import { Plans } from './pages/platform/Plans'
import { LegacyRedirect } from './layout/LegacyRedirect'
import { ApproveAgent, AuthorizeAgent } from './pages/connect/AgentConsent'

export const router = createBrowserRouter([
  {
    element: <PublicExperience />,
    children: [
      { index: true, element: null },
      { path: '/contact', element: <Contact /> },
      {
        element: (
          <AuthProvider pendingView={(error, retry) => <AuthPending error={error} retry={retry} />}>
            <Outlet />
          </AuthProvider>
        ),
        children: [
          {
            element: <RedirectIfAuthed />,
            children: [
              {
                element: <AuthLayout />,
                children: [
                  { path: 'sign-in', element: <Login />, handle: { title: 'Sign in' } },
                  { path: 'sign-up', element: <Register />, handle: { title: 'Create account' } },
                  { path: 'forgot-password', element: <Forgot />, handle: { title: 'Forgot password' } },
                  { path: 'code', element: <Verify />, handle: { title: 'Enter code' } },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
  {
    element: <AuthProvider><Root /></AuthProvider>,
    children: [
      {
        element: <RequireAuth />,
        children: [
          // Zustimmung für ein KI-Werkzeug, bewusst ohne die Navigation der App.
          { path: 'connect/authorize', element: <AuthorizeAgent />, handle: { title: 'Connect your AI tool' } },
          { path: 'connect/approve', element: <ApproveAgent />, handle: { title: 'Connect your AI tool' } },
          {
            element: <AppShell />,
            children: [
              { path: 'projects', element: <LivePlatform view="home" />, handle: { title: 'Home' } },
              { path: 'projects/new', element: <><div inert><LivePlatform view="home" /></div><ConnectDialog /></>, handle: { title: 'Bring an app' } },
              { path: 'projects/:id', element: <ProjectSetup />, handle: { title: 'App' } },
              { path: 'shared/:id', element: <ProjectSetup />, handle: { title: 'Shared app' } },
              { path: 'apps', element: <LivePlatform view="apps" />, handle: { title: 'Apps' } },
              { path: 'people', element: <LivePlatform view="people" />, handle: { title: 'People' } },
              { path: 'settings', element: <LivePlatform view="settings" />, handle: { title: 'Settings' } },
              { path: 'admin', element: <LivePlatform view="admin" />, handle: { title: 'Platform administration' } },
              { path: 'billing', element: <Plans />, handle: { title: 'Plans' } },
              { path: 'support', element: <ComingSoon title="Support" />, handle: { title: 'Support' } },
              // Frühere Adressen bleiben gültig, auch für gespeicherte Lesezeichen.
              { path: 'team', element: <LegacyRedirect to="/people" /> },
              { path: 'account', element: <LegacyRedirect to="/settings" /> },
            ],
          },
        ],
      },
    ],
  },
])
