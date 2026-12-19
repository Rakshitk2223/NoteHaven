import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// ONE button family. Every button in the app routes through this primitive.
// Shared anatomy: radius-sm, h-padding space-4, 14px/600, icon+label gap space-2,
// 100 ms ease-out for hover; the press (scale 0.97 + tint) lands at once (active:duration-0), visible focus ring.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm text-sm font-semibold transition-[color,background-color,border-color,opacity,transform] duration-fast ease-out-soft active:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 active:scale-[0.97]",
  {
    variants: {
      variant: {
        // primary — exactly ONE per screen (docs/UI-RULES.md §4). Solid accent, no glow.
        default:
          "bg-primary text-primary-foreground hover:bg-[hsl(var(--accent-hover))]",
        // gradient — retired (UI-RULES §4); kept as an alias of primary so old call sites read right.
        gradient:
          "bg-primary text-primary-foreground hover:bg-[hsl(var(--accent-hover))]",
        // destructive — the primary of a confirm dialog only.
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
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
        default: "h-10 px-4 py-2",       // md — 40px
        sm: "h-10 px-3 md:h-8",           // 32px dense desktop; 40px touch below md
        lg: "h-12 px-6",                  // 48px
        icon: "h-10 w-10",               // icon-only, 40×40
        "icon-sm": "h-10 w-10 md:h-8 md:w-8", // icon-only, 32×32 desktop; 40×40 touch
      },
    },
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
