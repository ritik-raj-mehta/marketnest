import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "accent" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}) {
  const variants = {
    primary: "bg-[#163A32] text-white hover:bg-[#0F2A24] border border-transparent",
    secondary: "bg-white text-[#1B2420] border border-[#D4CBB9] hover:bg-[#F2ECE1]",
    accent: "bg-[#C2562D] text-white hover:bg-[#A84722] border border-transparent",
    ghost: "bg-transparent text-[#1B2420] hover:bg-[#F2ECE1] border border-transparent",
    danger: "bg-[#A62626] text-white hover:bg-[#871E1E] border border-transparent",
  };
  const sizes = {
    sm: "min-h-9 px-3 py-1.5 text-sm",
    md: "min-h-11 px-4 py-2 text-sm font-medium",
    lg: "min-h-12 px-6 py-3 text-base font-medium",
  };

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-xl border border-[#E3DACB] bg-white shadow-xs ${className}`}>
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "brand" | "accent" | "success" | "warning" | "danger";
}) {
  const tones = {
    neutral: "bg-[#F2ECE1] text-[#3E4A44] border-[#E3DACB]",
    brand: "bg-[#E6EFEA] text-[#163A32] border-[#C3D8CE]",
    accent: "bg-[#FAEAE3] text-[#9A3E1C] border-[#F0C8B8]",
    success: "bg-[#E4F4EB] text-[#165937] border-[#BBE0CA]",
    warning: "bg-[#FDF3DF] text-[#7D4B00] border-[#F1D59B]",
    danger: "bg-[#FCEAEA] text-[#911E1E] border-[#F2C0C0]",
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function FormField({
  id,
  label,
  error,
  hint,
  ...inputProps
}: InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-[#1B2420]">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`w-full min-h-11 rounded-lg border bg-white px-3.5 py-2 text-sm text-[#1B2420] placeholder:text-[#6E7A73] ${
          error ? "border-[#A62626]" : "border-[#D4CBB9]"
        }`}
        {...inputProps}
      />
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-xs text-[#526059]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-[#A62626]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
