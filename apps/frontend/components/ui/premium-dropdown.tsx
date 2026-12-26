"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/libs/utils"
import { Check, ChevronDown, ChevronUp } from "lucide-react"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from "@radix-ui/react-dropdown-menu"

const dropdownVariants = cva(
  "flex h-10 w-full items-center justify-between rounded-md border bg-background px-3 py-2 text-sm transition-all duration-150 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
  {
    variants: {
      variant: {
        default:
          "border-border bg-background text-foreground shadow-sm hover:border-accent focus:ring-2 focus:ring-ring focus:ring-offset-2",
        destructive:
          "border-destructive bg-destructive/5 text-destructive shadow-sm hover:border-destructive/70 focus:ring-2 focus:ring-destructive focus:ring-offset-2",
      },
      size: {
        sm: "h-8 px-2 text-xs",
        default: "h-10 px-3 text-sm",
        lg: "h-12 px-4 text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface PremiumDropdownItem {
  value: string
  label: string
  icon?: React.ReactNode
  disabled?: boolean
}

export interface PremiumDropdownProps {
  value?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  items: PremiumDropdownItem[]
  className?: string
  variant?: "default" | "destructive"
  size?: "sm" | "default" | "lg"
  label?: string
  description?: string
  error?: string
  required?: boolean
  emptyMessage?: string
}

const PremiumDropdown = React.forwardRef<
  HTMLDivElement,
  PremiumDropdownProps
>(({
  value,
  onValueChange,
  placeholder = "Select an option...",
  items,
  className,
  variant = "default",
  size = "default",
  label,
  description,
  error,
  required,
  emptyMessage = "No options available",
  ...props
}: PremiumDropdownProps, ref) => {
  const selectedItem = items.find(item => item.value === value)

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label className="flex items-center gap-1 text-sm font-medium">
          {label}
          {required && <span className="text-destructive">*</span>}
        </label>
      )}
      <DropdownMenu open={false} onOpenChange={() => {}}>
        <DropdownMenuTrigger
          className={cn(
            dropdownVariants({ variant, size, className }),
            "shadow-xs"
          )}
        >
          <span className="flex flex-col text-left">
            <span className="truncate">{selectedItem?.label || placeholder}</span>
            {selectedItem?.icon && (
              <span className="text-xs text-muted-foreground mt-0.5">
                {selectedItem.icon}
              </span>
            )}
          </span>
          {items.length > 0 && (
            <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="relative z-50 min-w-[8rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2">
          <div className="p-1">
            {items.length > 0 ? (
              items.map((item) => (
                <DropdownMenuItem
                  key={item.value}
                  onSelect={() => onValueChange?.(item.value)}
                  disabled={item.disabled}
                  className="relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                >
                  <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                    <Check className="h-4 w-4" />
                  </span>
                  <span className="flex items-center gap-2">
                    {item.icon && <span className="text-muted-foreground">{item.icon}</span>}
                    <span>{item.label}</span>
                  </span>
                </DropdownMenuItem>
              ))
            ) : (
              <div className="px-2 py-4 text-center text-muted-foreground">
                {emptyMessage}
              </div>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {description && !error && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
})
PremiumDropdown.displayName = "PremiumDropdown"

// Dropdown with checkbox items
interface CheckboxDropdownItem {
  value: string
  label: string
  checked: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
}

export interface CheckboxDropdownProps {
  value: string[]
  onValueChange?: (value: string[]) => void
  placeholder?: string
  items: CheckboxDropdownItem[]
  className?: string
  label?: string
  description?: string
  error?: string
  required?: boolean
  emptyMessage?: string
}

const CheckboxDropdown = React.forwardRef<
  HTMLDivElement,
  CheckboxDropdownProps
>(({
  value,
  onValueChange,
  placeholder = "Select options...",
  items,
  className,
  label,
  description,
  error,
  required,
  emptyMessage = "No options available",
  ...props
}: CheckboxDropdownProps, ref) => {
  const selectedItems = items.filter(item => value.includes(item.value))

  const toggleItem = (itemValue: string) => {
    const newValue = value.includes(itemValue)
      ? value.filter(v => v !== itemValue)
      : [...value, itemValue]
    onValueChange?.(newValue)
  }

  const toggleAll = () => {
    const allSelected = items.every(item => value.includes(item.value))
    if (allSelected) {
      onValueChange?.([])
    } else {
      onValueChange?.(items.map(i => i.value))
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label className="flex items-center gap-1 text-sm font-medium">
          {label}
          {required && <span className="text-destructive">*</span>}
        </label>
      )}
      <DropdownMenu open={false} onOpenChange={() => {}}>
        <DropdownMenuTrigger
          className={cn(
            "flex h-10 w-full items-center justify-between rounded-md border bg-background px-3 py-2 text-sm transition-all duration-150 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
            "border-border bg-background text-foreground shadow-sm hover:border-accent focus:ring-2 focus:ring-ring focus:ring-offset-2",
            className
          )}
        >
          <span className="flex flex-col text-left">
            <span className="truncate">
              {value.length > 0
                ? `${value.length} of ${items.length} selected`
                : placeholder}
            </span>
          </span>
          <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="relative z-50 min-w-[8rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2">
          <div className="p-1 max-h-60 overflow-y-auto">
            {items.length > 0 ? (
              <>
                <DropdownMenuItem
                  onSelect={toggleAll}
                  className="relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-3 pr-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground"
                >
                  <div
                    className="flex items-center rounded border px-2 py-0.5 gap-1.5
                    hover:bg-muted transition-colors"
                    onClick={() => {}}
                  >
                    <div
                      className="flex h-3.5 w-3.5 items-center justify-center rounded-sm border"
                      style={{
                        borderColor: value.length === items.length ? 'hsl(222.2 84% 95.1%)' : 'hsl(210 20% 98%)',
                        backgroundColor: value.length === items.length ? 'hsl(222.2 84% 95.1%)' : 'transparent'
                      }}
                    >
                      {value.length === items.length && (
                        <Check className="h-3 w-3" />
                      )}
                    </div>
                    <span className="text-sm font-medium">Select All</span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="-mx-1 my-1 h-px bg-muted" />
                {items.map((item) => (
                  <DropdownMenuItem
                    key={item.value}
                    onSelect={() => toggleItem(item.value)}
                    disabled={item.disabled}
                    className="relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                  >
                    <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                      <Check className="h-4 w-4" />
                    </span>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={value.includes(item.value)}
                        onChange={() => {}}
                        disabled={item.disabled}
                        className="h-4 w-4 rounded border border-input bg-background text-primary focus:ring-ring focus:ring-offset-0"
                      />
                      <span>{item.label}</span>
                    </label>
                  </DropdownMenuItem>
                ))}
              </>
            ) : (
              <div className="px-2 py-4 text-center text-muted-foreground">
                No options available
              </div>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {description && !error && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
})
CheckboxDropdown.displayName = "CheckboxDropdown"

export { PremiumDropdown, CheckboxDropdown }