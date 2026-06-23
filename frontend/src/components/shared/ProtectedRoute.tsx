// Route guard — redirects to /login when there's no auth token.
import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";

import { useAuthStore } from "../../store/authStore";

export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />;
}
