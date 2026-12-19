import { useRef, useState } from 'react';
import { Plus, Trash2, Landmark, Banknote, CreditCard } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  createAccount, updateAccount, deleteAccount,
  ACCOUNT_KINDS, ACCOUNT_KIND_ORDER,
  type LedgerAccount, type AccountKind,
} from '@/lib/accounts';

const KIND_ICON: Record<AccountKind, typeof Landmark> = { bank: Landmark, cash: Banknote, card: CreditCard };
// px heights (UI-RULES §1): rem heights shrank to 28 px at his Small text size.
const FIELD = 'h-[40px] touch:min-h-[44px]';
// No native spinner on the amount fields: a white stepper on a dark field.
const NO_SPIN = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

function AccountRow({ account, onChanged }: { account: LedgerAccount; onChanged: () => Promise<void> }) {
  const { toast } = useToast();
  const [name, setName] = useState(account.name);
  const [kind, setKind] = useState<AccountKind>((account.kind as AccountKind) || 'bank');
  const [opening, setOpening] = useState(String(account.opening_balance ?? 0));
  const [busy, setBusy] = useState(false);
  // Removing an account unassigns its entries and visibly moves the
  // "Money in hand" tiles, so it needs a confirm step like every other delete.
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Compare the opening balance as a number: "1000.50" against a stored 1000.5
  // kept Save on screen after it had saved.
  const dirty = name !== account.name || kind !== account.kind || (parseFloat(opening) || 0) !== Number(account.opening_balance ?? 0);
  const Icon = KIND_ICON[kind] || Landmark;

  const save = async () => {
    setBusy(true);
    try {
      await updateAccount(account.id, { name: name.trim() || account.name, kind, opening_balance: parseFloat(opening) || 0 });
      await onChanged();
      toast({ title: 'Account saved' });
    } catch { toast({ title: 'Failed to save', variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await deleteAccount(account.id);
      await onChanged();
      toast({ title: 'Account removed', description: 'Its entries are kept (now unassigned).' });
    } catch { toast({ title: 'Failed to remove', variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  return (
    // Phone: the name gets its own line (it was squeezed to ~20 px and Save pushed
    // Remove out of the sheet); from sm up it's one row again.
    <li className="flex flex-wrap items-center gap-2 py-3 sm:flex-nowrap">
      <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-md bg-secondary text-muted-foreground">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <Input value={name} onChange={(e) => setName(e.target.value)} className={`${FIELD} min-w-0 flex-1 basis-[calc(100%-2.5rem)] sm:basis-auto`} placeholder="Account name" aria-label="Account name" />
      <Select value={kind} onValueChange={(v) => setKind(v as AccountKind)}>
        <SelectTrigger className={`${FIELD} w-[132px] flex-shrink-0`} aria-label="Account type"><SelectValue /></SelectTrigger>
        <SelectContent>
          {ACCOUNT_KIND_ORDER.map((k) => <SelectItem key={k} value={k}>{ACCOUNT_KINDS[k].label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Input
        type="number" inputMode="decimal" step="0.01" value={opening} onChange={(e) => setOpening(e.target.value)}
        className={`${FIELD} ${NO_SPIN} w-28 min-w-0 flex-1 text-right tabular-nums sm:flex-none`} placeholder="Opening" aria-label="Opening balance"
      />
      {/* Outline, not primary: two edited rows must not put two primaries on screen. */}
      {dirty && <Button variant="outline" className={`${FIELD} flex-shrink-0`} disabled={busy} onClick={save}>Save</Button>}
      <Button size="icon" variant="ghost" className="h-[40px] w-[40px] flex-shrink-0 text-muted-foreground hover:text-destructive touch:h-[44px] touch:w-[44px]" disabled={busy} onClick={() => setConfirmOpen(true)} aria-label={`Remove ${account.name}`}>
        <Trash2 className="h-4 w-4" aria-hidden />
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={() => { setConfirmOpen(false); void remove(); }}
        title="Remove this account?"
        description={`"${account.name}" will be removed. Its transactions are kept but become unassigned, which changes your Money in hand totals.`}
        confirmText="Remove"
      />
    </li>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: LedgerAccount[];
  onChanged: () => Promise<void>;
}

export function AccountsManager({ open, onOpenChange, accounts, onChanged }: Props) {
  const { toast } = useToast();
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<AccountKind>('bank');
  const [newOpening, setNewOpening] = useState('');
  const [busy, setBusy] = useState(false);
  // Opening focused the first account's name, fully selected: one keystroke renamed it.
  const newNameRef = useRef<HTMLInputElement>(null);

  const add = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await createAccount({ name: newName.trim(), kind: newKind, opening_balance: parseFloat(newOpening) || 0 });
      setNewName(''); setNewKind('bank'); setNewOpening('');
      await onChanged();
      toast({ title: 'Account added' });
    } catch { toast({ title: 'Failed to add account', variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" onOpenAutoFocus={(e) => { e.preventDefault(); newNameRef.current?.focus({ preventScroll: true }); }}>
        <DialogHeader>
          <DialogTitle>Accounts</DialogTitle>
          <DialogDescription>
            Where your money lives. Set each account's opening balance — money in hand = opening balances + income − expenses − subscriptions.
          </DialogDescription>
        </DialogHeader>

        {accounts.length === 0
          ? <p className="text-sm text-muted-foreground">No accounts yet. Add one below.</p>
          : <ul className="divide-y divide-border border-y border-border">
              {accounts.map((a) => <AccountRow key={a.id} account={a} onChanged={onChanged} />)}
            </ul>}

        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <Input ref={newNameRef} value={newName} onChange={(e) => setNewName(e.target.value)} className={`${FIELD} min-w-0 flex-1 basis-full sm:basis-auto`} placeholder="New account (e.g. HDFC, Cash)" aria-label="New account name" onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
          <Select value={newKind} onValueChange={(v) => setNewKind(v as AccountKind)}>
            <SelectTrigger className={`${FIELD} w-[132px] flex-shrink-0`} aria-label="New account type"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ACCOUNT_KIND_ORDER.map((k) => <SelectItem key={k} value={k}>{ACCOUNT_KINDS[k].label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input type="number" inputMode="decimal" step="0.01" value={newOpening} onChange={(e) => setNewOpening(e.target.value)} className={`${FIELD} ${NO_SPIN} w-28 min-w-0 flex-1 text-right tabular-nums sm:flex-none`} placeholder="Opening" aria-label="New account opening balance" />
          <Button variant="outline" size="icon" className="h-[40px] w-[40px] flex-shrink-0 touch:h-[44px] touch:w-[44px]" disabled={busy || !newName.trim()} onClick={add} aria-label="Add account">
            <Plus className="h-4 w-4" aria-hidden />
          </Button>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AccountsManager;
