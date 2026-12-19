import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

// New sign-ups are off (2026-12-01). The route stays so old links land somewhere
// calm instead of a form that can't work; the Supabase setting is the real guard.
const SignUp = () => (
  <main className="relative z-10 min-h-screen flex items-center justify-center p-4">
    <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 sm:p-8 text-center space-y-4">
      <img src="/icon-512.png" alt="" className="mx-auto h-12 w-12 rounded-xl object-cover" />
      <h1 className="text-h1 font-heading text-foreground">Sign-ups are closed</h1>
      <p className="text-muted-foreground">NoteHaven isn’t taking new accounts. If you already have one, sign in.</p>
      <Button asChild className="w-full">
        <Link to="/login">Sign in</Link>
      </Button>
    </div>
  </main>
);

export default SignUp;
