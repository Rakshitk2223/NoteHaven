import type { ReactNode } from "react";
import { useDocumentTitle } from "@/hooks/use-document-title";

interface AuthCardProps {
  title: string;
  /** One plain line under the title; leave it out rather than fill it. */
  description?: ReactNode;
  children?: ReactNode;
  /** A quiet link or two under the card ("Back to sign in"). */
  footer?: ReactNode;
  /** The browser tab's name when it should differ from the title. */
  documentTitle?: string;
}

/**
 * The frame for every page outside the app: sign in, password reset, sign-ups
 * closed, check email and 404. The mark, a plain title, one card, one primary.
 * Transparent around the card so the backdrop shows through, like every page.
 */
export function AuthCard({ title, description, children, footer, documentTitle }: AuthCardProps) {
  useDocumentTitle(documentTitle ?? title);
  return (
    <main className="relative z-10 flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="rounded-lg border border-border bg-card p-6 sm:p-8">
          <img src="/icon-192.png" alt="NoteHaven" className="mb-6 h-12 w-12 rounded-md object-cover" />
          <h1 className="text-h1 font-heading text-foreground">{title}</h1>
          {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
          {children && <div className="mt-6">{children}</div>}
        </div>
        {footer && <div className="mt-4 text-center text-sm">{footer}</div>}
      </div>
    </main>
  );
}
