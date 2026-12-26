"use client"

// The one select menu. It draws its own field and its own list, so a choice looks and behaves the
// same in every browser and in the desktop app, where a native <select> opens the system's menu.
// Built on Radix Select: arrow keys, typing to jump, Enter, Escape and screen-reader roles come
// from there; the list opens in a portal, so no scrolling panel or dialog can clip it.

import * as React from "react"
import { cn } from "@/lib/utils"
import { fromMenuValue, groupOptions, optionLabel, toMenuValue, type SelectOption } from "@/lib/select"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { Select as SelectPrimitive } from "radix-ui"

export type { SelectOption }

export interface SelectProps<T extends string = string> {
  value: T
  onChange: (value: T) => void
  options: readonly SelectOption<T>[]
  /** Shown while the value is none of the options. */
  placeholder?: string
  /** The field's name for a screen reader, when no <label> points at `id`. */
  label?: string
  id?: string
  /** With a name, the choice is also posted by a form the field sits in. */
  name?: string
  disabled?: boolean
  /** `compact` is for dense rows: a lower field and a tighter list. */
  size?: "default" | "compact"
  /** On the field: its width, and the background of the fields around it. */
  className?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

function Select<T extends string = string>({ value, onChange, options, placeholder, label, id, name, disabled, size = "default", className, ...aria }: SelectProps<T>) {
  const chosen = optionLabel(options, value)
  const compact = size === "compact"
  return (
    <SelectPrimitive.Root value={chosen === null ? "" : toMenuValue(value)} onValueChange={(v) => onChange(fromMenuValue(v) as T)} name={name} disabled={disabled}>
      <SelectPrimitive.Trigger
        id={id}
        aria-label={label}
        // A long name is cut in the field; the whole of it is one hover away.
        title={chosen ?? undefined}
        data-slot="select-trigger"
        data-size={size}
        className={cn(
          "inline-flex min-w-0 max-w-full items-center justify-between gap-1.5 rounded-md bg-panel text-left text-[13px] text-ink ring-1 ring-line-2 ring-inset select-none hover:ring-faint/60 disabled:pointer-events-none disabled:opacity-50 data-[placeholder]:text-faint data-[state=open]:ring-faint/60 max-md:min-h-10",
          compact ? "h-7 pr-1.5 pl-2" : "h-[30px] pr-2 pl-2.5",
          className
        )}
        {...aria}
      >
        <span className="min-w-0 flex-1 truncate">
          <SelectPrimitive.Value placeholder={placeholder}>{chosen ?? undefined}</SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-dim" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          data-slot="select-content"
          position="popper"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-[60] flex max-h-[min(22rem,var(--radix-select-content-available-height))] max-w-[min(26rem,calc(100vw-16px))] min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) flex-col overflow-hidden rounded-[10px] bg-panel text-ink shadow-pop data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-5 shrink-0 cursor-default items-center justify-center border-b border-line text-dim">
            <ChevronUpIcon aria-hidden className="size-3.5" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1">
            {groupOptions(options).map((g, i) => {
              const items = g.options.map((o) => (
                <SelectPrimitive.Item
                  key={o.value}
                  value={toMenuValue(o.value)}
                  disabled={o.disabled}
                  // What typing jumps to: the label, not the hint under it.
                  textValue={o.label}
                  data-slot="select-item"
                  className={cn(
                    "relative flex cursor-default items-start gap-2 rounded-sm pr-8 pl-2 text-[13px] outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-sunk max-md:min-h-10 max-md:items-center",
                    compact ? "py-1" : "py-1.5"
                  )}
                >
                  <span className="flex min-w-0 flex-col">
                    <SelectPrimitive.ItemText>
                      <span className="break-words">{o.label}</span>
                    </SelectPrimitive.ItemText>
                    {o.hint && <span className="text-xs break-words text-dim">{o.hint}</span>}
                  </span>
                  <SelectPrimitive.ItemIndicator className={cn("absolute right-2 flex size-4 items-center justify-center max-md:top-1/2 max-md:-translate-y-1/2", compact ? "top-1.5" : "top-2")}>
                    <CheckIcon aria-hidden className="size-3.5" />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))
              return g.label ? (
                <SelectPrimitive.Group key={`g-${g.label}`} className={i > 0 ? "mt-1 border-t border-line pt-1" : undefined}>
                  <SelectPrimitive.Label className="px-2 py-1 text-xs font-medium text-faint">{g.label}</SelectPrimitive.Label>
                  {items}
                </SelectPrimitive.Group>
              ) : (
                <div key={`u-${i}`} className={i > 0 ? "mt-1 border-t border-line pt-1" : undefined}>
                  {items}
                </div>
              )
            })}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-5 shrink-0 cursor-default items-center justify-center border-t border-line text-dim">
            <ChevronDownIcon aria-hidden className="size-3.5" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export { Select }
