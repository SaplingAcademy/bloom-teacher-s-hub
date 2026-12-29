import { Check } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { formatOnboardingPaymentMethod } from "@/lib/i18n";
import { paymentMethodChoices, paymentMethodIdentity } from "@/lib/teacher-payment-methods";

/** Values the package forms have always stored in packages.method (Permuta and custom ones follow). */
export const BASE_PACKAGE_METHODS = ["Pix", "Bank Transfer", "Credit Card", "Cash"];

interface Props {
  value: string[];
  onChange: (next: string[]) => void;
  /** Teacher's custom payment methods (labels), offered after the built-ins and Permuta. */
  extraMethods?: string[];
  tone?: "light" | "dark";
  "aria-describedby"?: string;
}

/** Multi-select of how students pay for a package (toggle chips; presentation only). */
export function PaymentMethodChips({ value, onChange, extraMethods = [], tone = "light", ...rest }: Props) {
  const { lang } = useLanguage();
  const options = paymentMethodChoices(BASE_PACKAGE_METHODS, extraMethods, value);
  const same = (a: string, b: string) => paymentMethodIdentity(a) === paymentMethodIdentity(b);
  const toggle = (option: string) =>
    onChange(value.some((m) => same(m, option)) ? value.filter((m) => !same(m, option)) : [...value, option]);

  return (
    <div className="flex flex-wrap gap-1.5" data-testid="package-methods" aria-describedby={rest["aria-describedby"]}>
      {options.map((option) => {
        const selected = value.some((m) => same(m, option));
        const look =
          tone === "dark"
            ? selected
              ? "bg-[#F4EBE1] text-[#163020] border-[#F4EBE1]"
              : "bg-transparent text-emerald-50 border-emerald-700 hover:bg-emerald-900/40"
            : selected
              ? "bg-[#163020] text-[#F4EBE1] border-[#163020]"
              : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50";
        return (
          <button
            key={option}
            type="button"
            role="checkbox"
            aria-checked={selected}
            onClick={() => toggle(option)}
            className={`inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-bold transition-colors cursor-pointer ${look}`}
          >
            {selected && <Check className="h-3 w-3 stroke-[3]" aria-hidden="true" />}
            {formatOnboardingPaymentMethod(option, lang)}
          </button>
        );
      })}
    </div>
  );
}
