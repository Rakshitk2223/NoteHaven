import * as React from "react";
import { motion, type Variants, type Transition } from "framer-motion";
import { cn } from "@/lib/utils";

/**
 * Shared Aurora motion language. One set of springy, out-soft eased variants so
 * every page entrance / list stagger / hover feels like the same product.
 * Drop-in wrappers (PageTransition, Stagger, StaggerItem, FadeIn) keep call
 * sites tiny and consistent.
 */

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

// Module-private: these back the wrappers below. They were exported, but no
// other file ever imported them (audit DEAD-03) — and exporting non-components
// from this file also trips react-refresh/only-export-components.
// docs/UI-RULES.md §12: a route change is a 120 ms fade, lists appear together
// (no per-item stagger), and nothing lifts on hover.
const pageEnter: Transition = { duration: 0.12, ease: EASE_OUT };

const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.12 } },
};

export const staggerItem: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.12, ease: EASE_OUT } },
};

/** Wrap a route's content for a crisp enter transition. */
export function PageTransition({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={pageEnter}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Single element fade-in-up, with an optional delay (seconds). */
export function FadeIn({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12, ease: EASE_OUT, delay: Math.min(delay, 0.1) }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Stagger container — children animate in sequence as they mount. */
export function Stagger({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** A child of <Stagger>. `hover` is accepted for old call sites and ignored: no lift (UI-RULES §10). */
export function StaggerItem({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
}) {
  return (
    <motion.div
      variants={staggerItem}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export { motion };
