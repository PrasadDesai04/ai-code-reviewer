import { Loader2 } from 'lucide-react';
import { AuthView } from './components/AuthView';
import { ReviewWorkspace } from './components/ReviewWorkspace';
import { AuthProvider, useAuth } from './context/AuthContext';

function AppShell() {
  const { user, isBootstrapping } = useAuth();

  if (isBootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-blue-500" />
          <span>Restoring session...</span>
        </div>
      </div>
    );
  }

  return user ? <ReviewWorkspace /> : <AuthView />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
