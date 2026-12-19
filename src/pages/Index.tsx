import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { getCachedPrefs } from "@/lib/preferences";
import { RouteFallback } from "@/components/RouteFallback";

// "/" is where the installed app opens. Signed in: straight to his start page.
// Signed out: the login form. Both replace "/", so Back never lands on a redirect
// (it used to go "/" → /login → start page, flashing the login form each cold open).
const Index = () => {
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (!alive) return;
      navigate(session ? getCachedPrefs().defaultLanding || "/dashboard" : "/login", { replace: true });
    });
    return () => { alive = false; };
  }, [navigate]);

  return <RouteFallback />;
};

export default Index;
