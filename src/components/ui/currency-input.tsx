import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface CurrencyInputProps
  extends Omit<React.ComponentProps<"input">, "value" | "onChange"> {
  value: number; // Valor numérico em reais (ex: 1500.50)
  onChange: (value: number) => void;
}

export function formatCentsToBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export const CurrencyInput = React.forwardRef<HTMLInputElement, CurrencyInputProps>(
  ({ value, onChange, className, disabled, ...props }, ref) => {
    const cents = Math.round((Number.isFinite(value) ? value : 0) * 100);
    const displayValue = formatCentsToBRL(cents);

    function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
      const rawDigits = e.target.value.replace(/\D/g, "");
      const newCents = Number(rawDigits || "0");
      onChange(newCents / 100);
    }

    return (
      <Input
        ref={ref}
        type="text"
        inputMode="numeric"
        value={displayValue}
        onChange={handleChange}
        disabled={disabled}
        className={cn("font-mono", className)}
        {...props}
      />
    );
  },
);
CurrencyInput.displayName = "CurrencyInput";
