"use client";

import PhoneInput from "react-phone-number-input";
import "react-phone-number-input/style.css";

interface LazyPhoneFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

export default function LazyPhoneField({
  id,
  value,
  onChange,
  className,
}: LazyPhoneFieldProps) {
  return (
    <PhoneInput
      id={id}
      international
      defaultCountry="IN"
      value={value}
      onChange={(nextValue) => onChange(nextValue?.toString() || "")}
      className={className}
    />
  );
}
