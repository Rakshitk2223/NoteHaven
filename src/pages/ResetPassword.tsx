import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { AuthCard } from '@/components/AuthCard';

// Password recovery — the app previously had no route back in for a user who
// forgot their password (audit ACC-01).
//
// One page, two modes:
//   request → email a recovery link (supabase.auth.resetPasswordForEmail)
//   set     → the link lands back here with a recovery session; set a new password
//
// Supabase fires a PASSWORD_RECOVERY auth event when the emailed link is opened,
// which is how we know to show the second mode.

const ResetPassword = () => {
  const { toast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'request' | 'set'>('request');
  const [email, setEmail] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    // The recovery link opens the app with a session already established.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setMode('set');
    });

    // Also handle a hard reload on the callback URL, where the event may have
    // fired before this component mounted.
    if (window.location.hash.includes('type=recovery')) setMode('set');

    return () => subscription.unsubscribe();
  }, []);

  const sendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    try {
      setBusy(true);
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      // Always report success — telling the caller whether an address exists
      // would turn this form into an account-enumeration oracle.
      setSent(true);
    } catch {
      setSent(true);
    } finally {
      setBusy(false);
    }
  };

  const setPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw1 !== pw2) {
      return toast({ title: "Passwords don't match", description: 'Re-enter the same password in both fields.', variant: 'destructive' });
    }
    if (pw1.length < 8) {
      return toast({ title: 'Password too short', description: 'Use at least 8 characters.', variant: 'destructive' });
    }
    try {
      setBusy(true);
      const { error } = await supabase.auth.updateUser({ password: pw1 });
      if (error) throw error;
      toast({ title: 'Password updated', description: 'You can sign in with your new password.' });
      navigate('/dashboard');
    } catch (err) {
      toast({
        title: 'Could not update password',
        description: err instanceof Error ? err.message : 'The recovery link may have expired — request a new one.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link to="/login" className="inline-flex items-center font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline touch:min-h-[44px]">
      Back to sign in
    </Link>
  );

  if (mode === 'set') {
    return (
      <AuthCard title="Choose a new password" description="At least 8 characters." footer={back}>
        <form onSubmit={setPassword} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pw1">New password</Label>
            <Input id="pw1" type="password" autoComplete="new-password" value={pw1} onChange={(e) => setPw1(e.target.value)} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw2">Confirm new password</Label>
            <Input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </div>
          <Button type="submit" className="w-full" disabled={busy || !pw1 || !pw2}>
            {busy ? 'Updating…' : 'Update password'}
          </Button>
        </form>
      </AuthCard>
    );
  }

  if (sent) {
    return (
      <AuthCard
        title="Check your email"
        description={
          <>
            If an account exists for <span className="font-medium text-foreground">{email}</span>, a reset link is on
            its way. It can take a minute; check spam too.
          </>
        }
        footer={back}
      >
        <Button variant="outline" className="w-full" onClick={() => { setSent(false); setEmail(''); }}>
          Use a different email
        </Button>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Reset your password" description="We'll email you a link to choose a new one." footer={back}>
      <form onSubmit={sendLink} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
        </div>
        <Button type="submit" className="w-full" disabled={busy || !email.trim()}>
          {busy ? 'Sending…' : 'Email me a reset link'}
        </Button>
      </form>
    </AuthCard>
  );
};

export default ResetPassword;
