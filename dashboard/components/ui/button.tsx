import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

// Four weights. The main button is neutral (near-white on dark, near-black on light) so the actor
// colours keep their meaning; the rest are an outline or plain text. Edges are inset rings, not
// borders, so a button's size never shifts. The focus ring is the page-wide outline.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-bad aria-invalid:ring-inset [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-main text-on-main hover:bg-main/90",
        destructive: "bg-bad text-on-accent hover:bg-bad/90",
        outline:
          "bg-transparent text-ink ring-1 ring-line-2 ring-inset hover:bg-sunk hover:ring-faint",
        secondary:
          "bg-transparent text-ink ring-1 ring-line-2 ring-inset hover:bg-sunk hover:ring-faint",
        ghost: "text-dim hover:bg-sunk hover:text-ink",
        link: "text-masna underline-offset-4 hover:underline",
      },
      size: {
        default: "h-[30px] px-3 has-[>svg]:px-2.5",
        xs: "h-6 gap-1 rounded-sm px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-[26px] gap-1.5 rounded-[7px] px-2.5 text-[12.5px] has-[>svg]:px-2",
        lg: "h-9 px-4 has-[>svg]:px-3",
        icon: "size-[30px]",
        "icon-xs": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-[26px] rounded-[7px]",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
