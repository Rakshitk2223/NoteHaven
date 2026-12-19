import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { AuthCard } from "@/components/AuthCard";
import { supabase } from "@/integrations/supabase/client";

const CheckEmail = () => {
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Try to resend confirmation email
  const handleResend = async () => {
    setResending(true);
    setError(null);
    setResent(false);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !user.email) {
        setError("No user email found. Please sign up again.");
        setResending(false);
        return;
      }
      const { error } = await supabase.auth.resend({ type: "signup", email: user.email });
      if (error) {
        setError(error.message);
      } else {
        setResent(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend email.");
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthCard
      title="Check your email"
      description="We sent a confirmation link to the address you signed up with. Open it to finish, and check spam if it isn't there."
      footer={
        <Link to="/login" className="inline-flex items-center font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline touch:min-h-[44px]">
          Back to sign in
        </Link>
      }
    >
      <Button variant="outline" onClick={handleResend} disabled={resending} className="w-full">
        {resending ? "Sending…" : "Send the link again"}
      </Button>
      <div aria-live="polite" className="mt-3 text-sm empty:hidden">
        {resent && <p className="text-success">Sent. Check your inbox.</p>}
        {error && <p className="text-destructive">{error}</p>}
      </div>
    </AuthCard>
  );
};

export default CheckEmail;
