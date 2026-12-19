import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { AuthCard } from "@/components/AuthCard";

const NotFound = () => {
  const location = useLocation();
  const { user } = useAuth();

  useEffect(() => {
    console.error(
      "404 Error: User attempted to access non-existent route:",
      location.pathname
    );
  }, [location.pathname]);

  // A signed-in user hitting a bad URL was previously sent to the login page,
  // which looked like being logged out. Send them home instead.
  const target = user ? "/dashboard" : "/login";
  const label = user ? "Go to Dashboard" : "Sign in";

  return (
    <AuthCard title="Page not found" description="This link doesn't go anywhere in NoteHaven. It may have moved, or the address has a typo.">
      <Button asChild className="w-full">
        <Link to={target}>{label}</Link>
      </Button>
    </AuthCard>
  );
};

export default NotFound;
