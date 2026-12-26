"use client"

import * as React from "react"
import { cn } from "@/libs/utils"
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select"
import { ChevronDown } from "lucide-react"

interface SelectItem {
  label: string
  value: string
}

interface PremiumSelectProps {
  label?: string
  description?: string
  error?: boolean
  required?: boolean
  placeholder?: string
  items?: SelectItem[]
}

const PremiumSelect = React.forwardRef<HTMLButtonElement, PremiumSelectProps>(({ label, description, error, required, placeholder = "Select an option...", items, ...props }, ref) => (
  <Select>
    <SelectTrigger ref={ref} className={cn("shadow-xs")}>
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent>
      {items?.map((item: { label: string; value: string }) => (
        <SelectItem key={item.value} value={item.value}>
          {item.label}
        </SelectItem>
      ))}
      {items?.length === 0 && (
        <div className="px-2 py-4 text-center text-muted-foreground">
          No options available
        </div>
      )}
    </SelectContent>
  </Select>
))
PremiumSelect.displayName = "PremiumSelect"

export { PremiumSelect }
export type { PremiumSelectProps }