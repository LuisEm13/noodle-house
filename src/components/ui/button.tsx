import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { twMerge } from "tailwind-merge";
import type { ComponentProps } from "react";
export const buttonVariants = cva(
  "btn inline-flex min-w-0 max-w-full items-center justify-center gap-2 whitespace-normal rounded-lg font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "primary",
        outline: "outlineBtn",
        ghost: "ghost",
        danger: "danger",
      },
      size: { default: "normal", sm: "small", icon: "icon" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
export function Button({
  asChild,
  variant,
  size,
  className,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button";
  return (
    <Tag
      className={twMerge(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
