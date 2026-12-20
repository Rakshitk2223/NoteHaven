import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-background/70 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:duration-slow data-[state=closed]:duration-base",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

/**
 * Where every dialog sits (the approved Media design):
 * - under sm, a bottom sheet: full width, rounded top, grab bar, room for the
 *   home indicator, sliding up from the bottom edge within thumb reach;
 * - from sm, top-anchored (8vh) instead of centred, so a dialog that grows as
 *   results arrive grows downward and its input never jumps. It is at most
 *   84vh tall (8vh free below too) and scrolls inside, so a footer stays on screen.
 * alert-dialog.tsx carries the same list: keep the two in step.
 */
const dialogSurface = cn(
  "glass text-foreground fixed z-50 grid grid-cols-1 gap-4 overflow-y-auto overflow-x-hidden data-[state=open]:duration-slow data-[state=closed]:duration-base",
  "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
  // Phone: bottom sheet.
  "inset-x-0 bottom-0 w-full max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top))] rounded-b-none rounded-t-3xl px-4 pt-8 pb-[calc(1.25rem+env(safe-area-inset-bottom))]",
  "data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom",
  // sm and up: top-anchored, centred horizontally (the -50% is kept through the animation).
  "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-[8vh] sm:w-[calc(100%-2rem)] sm:max-w-lg sm:max-h-[calc(84vh-env(safe-area-inset-bottom))] sm:-translate-x-1/2 sm:rounded-2xl sm:p-6",
  "sm:data-[state=open]:slide-in-from-left-1/2 sm:data-[state=closed]:slide-out-to-left-1/2 sm:data-[state=open]:slide-in-from-top-2 sm:data-[state=closed]:slide-out-to-top-2 sm:data-[state=open]:zoom-in-[0.98] sm:data-[state=closed]:zoom-out-[0.98]",
);

/** The sheet's grab bar (phone only; decorative: the scrim and the close button dismiss). */
const DialogGrabBar = () => (
  <div aria-hidden className="pointer-events-none absolute left-1/2 top-2.5 h-1 w-10 -translate-x-1/2 rounded-full bg-border-strong sm:hidden" />
);

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(dialogSurface, className)}
      {...props}
    >
      <DialogGrabBar />
      {children}
      <DialogPrimitive.Close className="absolute right-2 top-2 inline-flex h-[44px] w-[44px] items-center justify-center rounded-full text-muted-foreground transition-colors duration-fast hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none sm:right-3 sm:top-3">
        <X className="h-4 w-4" />
        <span className="sr-only">Close</span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      // Clear of the 44px close button: both sides on the phone (title stays centred), the right from sm.
      "flex flex-col space-y-1.5 px-10 text-center sm:pl-0 sm:pr-10 sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      // Cancel, then the primary on the right; on a phone they stack with the primary on top (UI-RULES §6).
      "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
      // Sticky to the dialog's bottom edge, so Save stays on screen in a long form (an iPad in
      // landscape). It spans the surface's padding (px-4 / sm:p-6 and the phone's safe-area bottom)
      // with an opaque background, so fields scroll under it, never through it. Sticky insets count
      // from inside the scroller's padding, so `bottom` is minus that padding: flush with the edge.
      "sticky -bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-10 -mx-4 -mb-[calc(1.25rem+env(safe-area-inset-bottom))] border-t border-border bg-popover px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]",
      "sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogGrabBar,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
