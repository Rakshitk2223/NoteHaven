import { NavLink, useLocation } from "react-router-dom";
import { useState, useEffect, useRef } from "react";
import {
  LayoutDashboard,
  Monitor,
  CheckSquare,
  FileText,
  LogOut,
  Search,
  Settings as SettingsIcon,
  Cake,
  Wallet,
  CreditCard,
  Calendar,
  Library,
  FolderLock,
  Compass,
  ChefHat,
  Gift,
  Briefcase
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useSidebar } from "@/contexts/SidebarContext";
import { prefetchRoute } from "@/lib/route-prefetch";
import { useMediaQuery } from "@/hooks/use-media-query";

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

// Default order follows his use: home, then Media ≫ Library > Notes > Vault, then the rest
// (CLAUDE.md "Who it's for"). A saved order (Settings → Sidebar) still wins.
const defaultMainNavigation: NavItem[] = [
  { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { name: "Media", href: "/media", icon: Monitor },
  { name: "Library", href: "/library", icon: Library },
  { name: "Notes", href: "/notes", icon: FileText },
  { name: "Vault", href: "/vault", icon: FolderLock },
  { name: "Calendar", href: "/calendar", icon: Calendar },
  { name: "Tasks", href: "/tasks", icon: CheckSquare },
  { name: "Work", href: "/work", icon: Briefcase },
  { name: "Money Ledger", href: "/ledger", icon: Wallet },
  { name: "Subscriptions", href: "/subscriptions", icon: CreditCard },
  { name: "Wishlist", href: "/wishlist", icon: Gift },
  { name: "Recipes", href: "/recipes", icon: ChefHat },
  { name: "Birthdays", href: "/birthdays", icon: Cake },
  { name: "Bucket List", href: "/bucket-list", icon: Compass },
];

const STORAGE_KEY = 'sidebar-order';

const bottomNavigation: NavItem[] = [
  { name: "Settings", href: "/settings", icon: SettingsIcon },
];

interface SidebarItemProps {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  name: string;
  isActive: boolean;
  isCollapsed: boolean;
  isExternal?: boolean;
  onNavigate?: () => void;
  onPress?: (href: string) => void;
}

const SidebarItem = ({ href, icon: Icon, name, isActive, isCollapsed, isExternal, onNavigate, onPress }: SidebarItemProps) => {
  const baseClasses = cn(
    "flex items-center gap-3 rounded-lg font-body font-medium transition-all duration-fast relative group",
    isActive
      ? "bg-primary/15 text-foreground font-semibold"
      : "text-muted-foreground hover:text-foreground hover:bg-secondary/70",
    isCollapsed
      ? "lg:justify-center lg:w-[40px] lg:h-[40px] lg:p-0 lg:mx-auto touch:min-h-[44px] touch:min-w-[44px]"
      : "px-3 py-2.5 touch:min-h-[44px]"
  );

  const content = (
    <>
      {/* Active indicator — a glowing gradient bar */}
      {isActive && (
        <span className={cn(
          "absolute left-0 top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-r-full bg-gradient-to-b from-primary to-accent-2 shadow-glow",
          isCollapsed && "lg:left-0"
        )} />
      )}
      <Icon className={cn(
        "h-5 w-5 flex-shrink-0 transition-colors",
        isActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
      )} />
      <span className={cn(
        "whitespace-nowrap",
        isCollapsed && "lg:hidden"
      )}>
        {name}
      </span>
      {/* Tooltip for collapsed state */}
      {isCollapsed && (
        <span className="hidden lg:group-hover:block lg:absolute lg:left-full lg:ml-3 lg:px-2.5 lg:py-1.5 glass lg:text-popover-foreground lg:text-sm lg:rounded-lg lg:whitespace-nowrap lg:z-50">
          {name}
        </span>
      )}
    </>
  );

  if (isExternal) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={baseClasses}
      >
        {content}
      </a>
    );
  }

  return (
    <NavLink
      to={href}
      className={baseClasses}
      onMouseEnter={() => prefetchRoute(href)}
      onFocus={() => prefetchRoute(href)}
      // Touch has no hover: start loading the page on finger-down, ~100 ms before the click.
      onPointerDown={() => prefetchRoute(href)}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) onPress?.(href);
        onNavigate?.();
      }}
    >
      {content}
    </NavLink>
  );
};

const AppSidebar = () => {
  const location = useLocation();
  const { signOut } = useAuth();
  const { isCollapsed, toggle, setCollapsed } = useSidebar();

  // Below lg the rail is a slide-over menu. Landing on a page must close it — every
  // mobile navigation used to land behind the still-open menu, and the open state
  // was persisted, so the app could even reopen with the page covered (audit F-X09).
  // Feel (UI-RULES §12): the tapped item lights up on press, before its page has loaded.
  // Navigations run in a transition, so the URL only moves once the page is ready.
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  useEffect(() => { setPendingHref(null); }, [location.pathname]);
  const isCurrent = (href: string) => (pendingHref ?? location.pathname) === href;
  const isSlideOver = () => window.matchMedia?.('(max-width: 1023px)').matches ?? false;
  const closeIfSlideOver = () => { if (isSlideOver()) setCollapsed(true); };
  useEffect(() => {
    closeIfSlideOver();
    // setCollapsed is a fresh function each render; this is keyed on the route only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);
  const [mainNavigation, setMainNavigation] = useState<NavItem[]>(() => {
    // Load synchronously during initialization to prevent flash
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const validNames = new Set(defaultMainNavigation.map(item => item.name));
        const validItems = parsed.filter((item: { name: string }) => validNames.has(item.name));

        const orderedNav = validItems
          .map((item: { name: string; href: string }) => {
            const fullItem = defaultMainNavigation.find(nav => nav.name === item.name);
            return fullItem || null;
          })
          .filter(Boolean) as NavItem[];

        // Append any nav items added since this order was saved (e.g. new tabs)
        // so they still appear for users who already have a saved order.
        const merged = [
          ...orderedNav,
          ...defaultMainNavigation.filter(d => !orderedNav.some(o => o.name === d.name)),
        ];

        return merged.length > 0 ? merged : defaultMainNavigation;
      } catch (e) {
        return defaultMainNavigation;
      }
    }
    return defaultMainNavigation;
  });

  // Function to reload sidebar order when changed from Settings
  const loadSidebarOrder = () => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const validNames = new Set(defaultMainNavigation.map(item => item.name));
        const validItems = parsed.filter((item: { name: string }) => validNames.has(item.name));

        const orderedNav = validItems
          .map((item: { name: string; href: string }) => {
            const fullItem = defaultMainNavigation.find(nav => nav.name === item.name);
            return fullItem || null;
          })
          .filter(Boolean) as NavItem[];

        const merged = [
          ...orderedNav,
          ...defaultMainNavigation.filter(d => !orderedNav.some(o => o.name === d.name)),
        ];

        if (merged.length > 0) {
          setMainNavigation(merged);
        }
      } catch (e) {
        console.error('Failed to parse sidebar order:', e);
      }
    }
  };

  useEffect(() => {
    // Listen for sidebar order changes from Settings page (only, not initial load)
    const handleSidebarOrderChange = () => {
      loadSidebarOrder();
    };

    window.addEventListener('sidebar-order-changed', handleSidebarOrderChange);

    // Cleanup listener on unmount
    return () => {
      window.removeEventListener('sidebar-order-changed', handleSidebarOrderChange);
    };
  }, []);

  const handleLogout = async () => {
    try {
      await signOut();
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  // The closed phone drawer sits off screen: `inert` keeps Tab and screen readers out of it.
  // (On lg+ the collapsed rail is live.) Set by hand: React 18 has no `inert` prop.
  const isDrawerMode = useMediaQuery('(max-width: 1023px)');
  const railRef = useRef<HTMLDivElement>(null);
  // More pages below the fold (an iPad in landscape, a short laptop): the list fades out at the
  // bottom, so it reads as "scroll for more" instead of a cut-off icon. Gone at the end.
  const navRef = useRef<HTMLElement>(null);
  const [navMore, setNavMore] = useState(false);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const check = () => setNavMore(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    // No first check() here: reading scrollHeight mid-render forced a full layout (~50 ms at 4× CPU on a
    // repeat open). The observer's first callback, which runs after layout, does the first check.
    const ro = new ResizeObserver(check);
    ro.observe(el);
    el.addEventListener('scroll', check, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', check); };
  }, [mainNavigation.length, isCollapsed]);
  useEffect(() => {
    railRef.current?.toggleAttribute('inert', isCollapsed && isDrawerMode);
  }, [isCollapsed, isDrawerMode]);

  // On the phone the drawer closes as the palette opens, so it isn't left open behind it.
  const openPalette = () => {
    if (!isCollapsed && window.matchMedia('(max-width: 1023px)').matches) toggle();
    window.dispatchEvent(new Event('open-command-palette'));
  };

  return (
    <>
      {/* Mobile overlay */}
      {!isCollapsed && (
        <div
          className="lg:hidden fixed inset-0 bg-black/50 backdrop-blur-sm z-40"
          onClick={toggle}
        />
      )}

      {/* Sidebar — Aurora glass rail */}
      <div ref={railRef} className={cn(
        "fixed lg:sticky lg:top-0 lg:self-start lg:h-screen inset-y-0 left-0 z-50",
        "bg-sidebar/85 backdrop-blur-xl border-r border-sidebar-border",
        "flex flex-col h-full lg:h-screen transition-[width] duration-base ease-out-soft",
        isCollapsed
          ? "-translate-x-full lg:translate-x-0 lg:w-16"
          : "translate-x-0 w-64 lg:w-64"
      )}>
        {/* Header / brand — safe-area padding keeps it below the iOS status bar in standalone mode */}
        <div className={cn(
          "flex items-center border-b border-sidebar-border h-[calc(4rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] lg:h-16 lg:pt-0",
          isCollapsed ? "lg:justify-center lg:px-2" : "justify-between px-4"
        )}>
          {/* The logo is the collapse / expand toggle (no separate arrow button). */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggle}
                aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!isCollapsed}
                className="flex min-w-0 items-center gap-2.5 rounded-lg p-1 -m-1 touch:min-h-[44px] touch:min-w-[44px] transition-[background-color,transform] duration-fast ease-out-soft hover:bg-secondary/60 active:scale-[0.96] active:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <img src="/icon-192.png" alt="" className="h-[36px] w-[36px] flex-shrink-0 rounded-xl object-cover shadow-glow ring-1 ring-white/10" />
                <span className={cn(
                  "font-heading font-bold text-lg gradient-text-soft truncate",
                  isCollapsed && "lg:hidden"
                )}>
                  NoteHaven
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-lg:hidden">
              {isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            </TooltipContent>
          </Tooltip>
        </div>

        {/* Search / command trigger */}
        <div className={cn("pt-3", isCollapsed ? "lg:px-2" : "px-3")}>
          <button
            onClick={openPalette}
            title="Search (⌘K)"
            className={cn(
              "group flex items-center rounded-lg border border-sidebar-border bg-secondary/40 text-muted-foreground transition-all hover:border-primary/40 hover:text-foreground hover:bg-secondary/70 w-full touch:min-h-[44px]",
              isCollapsed ? "lg:justify-center lg:h-[40px] lg:w-[40px] lg:mx-auto lg:p-0 touch:min-w-[44px]" : "gap-2 px-3 py-2"
            )}
          >
            <Search className="h-4 w-4 flex-shrink-0" />
            <span className={cn("text-sm", isCollapsed && "lg:hidden")}>Search…</span>
            <kbd className={cn(
              "ml-auto rounded border border-border bg-background/60 px-1.5 py-0.5 text-[12px] font-medium tracking-wider",
              isCollapsed && "lg:hidden"
            )}>
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Main Navigation */}
        <nav ref={navRef} className={cn(
          "flex-1 min-h-0 py-4 overflow-y-auto",
          navMore && "[mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]",
          isCollapsed ? "lg:px-2 lg:space-y-2" : "px-3 space-y-1"
        )}>
          {mainNavigation.map((item) => (
            <SidebarItem
              key={item.name}
              href={item.href}
              icon={item.icon}
              name={item.name}
              isActive={isCurrent(item.href)}
              isCollapsed={isCollapsed}
              onNavigate={closeIfSlideOver}
              onPress={setPendingHref}
            />
          ))}
        </nav>

        {/* Bottom Actions - Settings & Logout */}
        <div className={cn(
          "border-t border-sidebar-border mt-auto flex flex-col",
          isCollapsed
            ? "lg:p-2 lg:space-y-2"
            : "p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:pb-3 space-y-1"
        )}>
          {bottomNavigation.map((item) => (
            <SidebarItem
              key={item.name}
              href={item.href}
              icon={item.icon}
              name={item.name}
              isActive={isCurrent(item.href)}
              isCollapsed={isCollapsed}
              onNavigate={closeIfSlideOver}
              onPress={setPendingHref}
            />
          ))}

          {/* Logout */}
          <button
            onClick={handleLogout}
            className={cn(
              "flex items-center rounded-lg font-body font-medium transition-all duration-fast w-full relative group touch:min-h-[44px]",
              "text-muted-foreground hover:text-destructive hover:bg-destructive/10",
              isCollapsed
                ? "lg:justify-center lg:w-[40px] lg:h-[40px] lg:p-0 lg:mx-auto touch:min-w-[44px]"
                : "justify-start gap-3 px-3 py-2.5"
            )}
          >
            <LogOut className="h-5 w-5 flex-shrink-0" />
            <span className={cn(
              "whitespace-nowrap",
              isCollapsed && "lg:hidden"
            )}
          >
              Logout
            </span>
            {/* Tooltip for collapsed state */}
            {isCollapsed && (
              <span className="hidden lg:group-hover:block lg:absolute lg:left-full lg:ml-3 lg:px-2.5 lg:py-1.5 glass lg:text-popover-foreground lg:text-sm lg:rounded-lg lg:whitespace-nowrap lg:z-50">
                Logout
              </span>
            )}
          </button>
        </div>
      </div>
    </>
  );
};

export default AppSidebar;
