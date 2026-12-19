import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// ONE button family. Every button in the app routes through this primitive.
// Shared anatomy: radius-sm, h-padding space-4, 14px/600, icon+label gap space-2,
// 100 ms ease-out for hover; the press (scale 0.97 + tint) lands at once (active:duration-0), visible focus ring.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm text-[14px] font-semibold transition-[color,background-color,border-color,opacity,transform] duration-fast ease-out-soft active:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 active:scale-[0.97]",
  {
    variants: {
      variant: {
        // primary — exactly ONE per screen (docs/UI-RULES.md §4). Solid accent, no glow.
        // Disabled, a filled button turns muted (fill and label) instead of a see-through accent.
        default:
          "bg-primary text-primary-foreground hover:bg-[hsl(var(--accent-hover))] disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        // gradient — retired (UI-RULES §4); kept as an alias of primary so old call sites read right.
        gradient:
          "bg-primary text-primary-foreground hover:bg-[hsl(var(--accent-hover))] disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        // destructive — the primary of a confirm dialog only.
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        // secondary — folded into outline (UI-RULES §4).
        secondary:
          "border border-border bg-transparent text-foreground hover:bg-secondary hover:border-border-strong",
        // outline — neutral, kept distinct (transparent + border).
        outline:
          "border border-border bg-transparent text-foreground hover:bg-secondary hover:border-border-strong",
        // ghost — tertiary / toolbar / "View All →".
        ghost: "bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground",
        // icon — alias of ghost styling for icon-only buttons (pair with size="icon").
        icon: "bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        // Sizes are px, not rem: his Text size setting changes the root font size, and a
        // rem height shrank with it (h-10 was 35 px at "Small"). On a touch screen every
        // button is at least 44 × 44 (UI-RULES §1).
        default: "h-[40px] px-4 py-2 touch:min-h-[44px]",
        sm: "h-[40px] px-3 md:h-[32px] touch:min-h-[44px]",   // 32 dense desktop, 40 narrow
        lg: "h-[48px] px-6",
        icon: "h-[40px] w-[40px] touch:min-h-[44px] touch:min-w-[44px]",
        "icon-sm": "h-[40px] w-[40px] md:h-[32px] md:w-[32px] touch:min-h-[44px] touch:min-w-[44px]",
      },
    },
    // An inline text link keeps its line height on touch screens.
    compoundVariants: [{ variant: "link", className: "touch:min-h-0 touch:min-w-0" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
