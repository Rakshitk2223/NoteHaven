import { Link } from "react-router-dom";
import { AuthCard } from "@/components/AuthCard";

// Information only. The resend button was removed (2026-12-20): sign-ups are
// closed, and an unconfirmed sign-up has no session to read the address from,
// so it could only show an error. docs/BACKLOG.md says how to bring it back.
const CheckEmail = () => (
  <AuthCard
    title="Check your email"
    description="We sent a confirmation link to the address you signed up with. Open it to finish, and check spam if it isn't there."
  >
    <Link
      to="/login"
      className="inline-flex items-center font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline touch:min-h-[44px]"
    >
      Back to sign in
    </Link>
  </AuthCard>
);

export default CheckEmail;
