import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { AuthCard } from "@/components/AuthCard";

// New sign-ups are off (2026-12-01). The route stays so old links land somewhere
// calm instead of a form that can't work; the Supabase setting is the real guard.
const SignUp = () => (
  <AuthCard title="Sign-ups are closed" description="NoteHaven isn’t taking new accounts. If you already have one, sign in.">
    <Button asChild className="w-full">
      <Link to="/login">Sign in</Link>
    </Button>
  </AuthCard>
);

export default SignUp;
