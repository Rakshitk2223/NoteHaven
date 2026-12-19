import * as React from "react";
import { Menu, Search } from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/contexts/SidebarContext";
import { cn } from "@/lib/utils";
import { useDocumentTitle } from "@/hooks/use-document-title";

interface PageShellProps {
  /** Page title — rendered as a gradient heading in the header. */
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Accepted for existing call sites; no longer rendered (the sidebar shows the page icon). */
  icon?: React.ElementType;
  /** Right-aligned header actions (desktop). */
  actions?: React.ReactNode;
  /** Right action shown in the compact mobile header. */
  mobileActions?: React.ReactNode;
  children: React.ReactNode;
  /** Extra classes on the scrolling content region. */
  contentClassName?: string;
  /** Full-height layout for split-pane pages (Notes); disables default padding + page scroll. */
  fullHeight?: boolean;
  /** Drop the default content padding. */
  noPadding?: boolean;
  /** Constrain content width and center it (nice for forms/reading). */
  maxWidth?: "none" | "5xl" | "6xl" | "7xl";
  /** Browser-tab title, when the visible heading isn't a good tab name (the
   *  Dashboard's heading is a greeting, which made a useless history entry). */
  documentTitle?: string;
  /** Hide the phone header's Search icon, for a page that has its own search in
   *  the content (the Dashboard's "Go to a page" bar): one control per action. */
  hideSearch?: boolean;
  /** Controls that live in `actions` on desktop but must stay reachable below
   *  lg — e.g. a search box. `actions` render only in the lg+ header, so pages
   *  used to lose their search on a phone (audit F-X08). Shown as a row at the
   *  top of the content, phones/tablets only. */
  mobileToolbar?: React.ReactNode;
}

const maxWidthMap: Record<NonNullable<PageShellProps["maxWidth"]>, string> = {
  none: "",
  "5xl": "max-w-5xl mx-auto w-full",
  "6xl": "max-w-6xl mx-auto w-full",
  "7xl": "max-w-7xl mx-auto w-full",
};

/**
 * PageShell — the shared app frame: Aurora rail + a glassy header with a
 * gradient title, plus a transparent content region so the ambient backdrop
 * glows through behind cards. The route wrapper in App.tsx owns the one entrance fade.
 */
export function PageShell({
  title,
  subtitle,
  actions,
  mobileActions,
  mobileToolbar,
  children,
  contentClassName,
  fullHeight,
  noPadding,
  maxWidth = "none",
  hideSearch,
  documentTitle,
}: PageShellProps) {
  const { toggle } = useSidebar();
  useDocumentTitle(documentTitle ?? title);

  return (
    <div className={cn("relative flex", fullHeight ? "h-dvh overflow-hidden" : "min-h-dvh")}>
      <AppSidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile header — pt/h account for the iOS status bar in installed (standalone) mode */}
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-2 px-3 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] border-b border-border/60 bg-background/70 backdrop-blur-xl">
          <Button variant="ghost" size="icon" onClick={toggle} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </Button>
          <h1 className="text-h2 font-heading text-foreground truncate">{title}</h1>
          <div className="flex min-w-9 items-center justify-end gap-1">
            {/* One tap to search on the phone (the sidebar's Search… needs two). */}
            {!hideSearch && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
                aria-label="Search"
              >
                <Search className="h-5 w-5" />
              </Button>
            )}
            {mobileActions}
          </div>
        </header>

        {/* Desktop header */}
        {(title || actions) && (
          <header className="hidden lg:flex items-center px-6 xl:px-8 h-20 border-b border-border/60 shrink-0">
            {/* The same column as the content below, so a narrow page's title and actions line up with it. */}
            <div className={cn("flex min-w-0 flex-1 items-center justify-between gap-4", maxWidthMap[maxWidth])}>
              {/* Title + one-line subtitle, plain text: the sidebar already shows the page's icon (UI-RULES §5). */}
              <div className="min-w-0">
                <h1 className="text-h1 font-heading text-foreground truncate">{title}</h1>
                {subtitle && <p className="text-sm text-muted-foreground truncate">{subtitle}</p>}
              </div>
              {actions && <div className="flex items-center gap-2 flex-shrink-0">{actions}</div>}
            </div>
          </header>
        )}

        {/* Content */}
        <main
          className={cn(
            fullHeight ? "flex-1 min-h-0 overflow-hidden" : "flex-1",
            !noPadding && !fullHeight && "p-4 sm:p-6 xl:p-8",
            contentClassName
          )}
        >
          {fullHeight ? (
            children
          ) : (
            <>
              {mobileToolbar && <div className="lg:hidden mb-4">{mobileToolbar}</div>}
              {/* One entrance per route change: App.tsx fades the route; this used to fade it a second time. */}
              <div className={maxWidthMap[maxWidth]}>{children}</div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default PageShell;
