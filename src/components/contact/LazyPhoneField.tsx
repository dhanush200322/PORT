"use client";

import { useEffect } from "react";
import PhoneInput from "react-phone-number-input";
import "react-phone-number-input/style.css";

export interface LazyPhoneFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  onReady?: () => void;
}

export default function LazyPhoneField({
  id,
  value,
  onChange,
  className,
  disabled = false,
  onReady,
}: LazyPhoneFieldProps) {
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  return (
    <PhoneInput
      id={id}
      international
      defaultCountry="IN"
      value={value}
      disabled={disabled}
      onChange={(nextValue) => onChange(nextValue?.toString() || "")}
      className={className}
    />
  );
}
