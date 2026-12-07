import { useLayoutEffect, useRef, useState } from "react";
import type { ReceiptModel } from "@/lib/receipt";
import type { ReceiptBranding } from "@/lib/receipt-branding";
import { DEFAULT_RECEIPT_BRANDING, RECEIPT_LAYOUT as L, receiptLogoBox, receiptSignatureBox } from "@/lib/receipt-pdf";

const MM_PX = 96 / 25.4;
/** Distance from the top of the 5 mm place/date line box to its text baseline (10.5pt). */
const PLACE_BASELINE = 3.8;

/**
 * On-screen A4 preview of the receipt. It is laid out in millimetres with the same coordinates and
 * palette as renderReceiptPdf, then scaled to the available width, so what the teacher sees is what
 * the PDF contains (long values wrap instead of overflowing).
 */
export function ReceiptDocument({
  model,
  branding = DEFAULT_RECEIPT_BRANDING,
  fit = "width",
}: {
  model: ReceiptModel;
  branding?: ReceiptBranding;
  /** "width": fills the available width (page scrolls with its container). "page": the whole A4
   * page fits inside the container's width and height, so no inner scrolling is needed. */
  fit?: "width" | "page";
}) {
  const P = branding.palette;
  const C = { page: P.page, forest: P.accent, cream: P.accentText, text: P.text, muted: P.muted, border: P.border, white: P.white };
  const logo = receiptLogoBox(branding.logo);
  // Signature box relative to the line: same size/offset as the PDF (sigY = 0 → box above the line).
  const signatureBox = receiptSignatureBox(branding.signature, 0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const byWidth = el.clientWidth / (L.page.width * MM_PX);
      const byHeight = fit === "page" && el.clientHeight > 0 ? el.clientHeight / (L.page.height * MM_PX) : Infinity;
      setScale(Math.max(0.1, Math.min(1, byWidth, byHeight)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fit]);

  const mm = (v: number) => `${v}mm`;
  const last = model.rows.length - 1;

  return (
    <div
      ref={wrapRef}
      className={fit === "page" ? "flex h-full w-full items-start justify-center" : "w-full"}
      style={fit === "page" ? undefined : { height: L.page.height * MM_PX * scale }}
    >
      <div className="shrink-0" style={{ width: L.page.width * MM_PX * scale, height: L.page.height * MM_PX * scale }}>
      <div
        data-testid="receipt-document"
        aria-label={`${model.title} ${model.numberLabel}`}
        className="relative overflow-hidden shadow-[var(--shadow-lg)] ring-1 ring-black/5"
        style={{
          width: mm(L.page.width),
          height: mm(L.page.height),
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          background: C.page,
          color: C.text,
          fontFamily: "Helvetica, Arial, sans-serif",
        }}
      >
        <div className="absolute inset-x-0 top-0" style={{ height: mm(L.accentBar), background: C.forest }} />

        {logo && branding.logo && (
          <img
            src={branding.logo.dataUrl}
            alt=""
            data-testid="receipt-logo"
            className="absolute max-w-none"
            style={{ left: mm(logo.x), top: mm(logo.y), width: mm(logo.w), height: mm(logo.h) }}
          />
        )}
        <h2 className="absolute m-0 font-bold leading-none" style={{ left: mm(logo ? logo.titleX : L.margin), top: mm(L.titleY - 8.3), fontSize: "30pt", color: C.forest }}>
          {model.title}
        </h2>
        <p className="absolute m-0 leading-none" style={{ right: mm(L.margin), top: mm(18.5), fontSize: "9.5pt", color: C.muted }}>
          {model.numberLabel}
        </p>
        <div
          className="absolute flex items-center justify-center whitespace-nowrap font-bold"
          style={{ right: mm(L.margin), top: mm(25), height: mm(12), padding: `0 ${mm(6)}`, borderRadius: mm(3), background: C.forest, color: C.white, fontSize: "16pt" }}
        >
          {model.amountText}
        </div>
        <div className="absolute" style={{ left: mm(L.margin), right: mm(L.margin), top: mm(L.dividerY), borderTop: `0.3mm solid ${C.border}` }} />

        <div className="absolute" style={{ left: mm(L.margin), right: mm(L.margin), top: mm(L.statementY - 4.2) }}>
          <p className="m-0 [overflow-wrap:anywhere]" style={{ fontSize: `${L.statementSize}pt`, lineHeight: mm(L.statementLine) }}>{model.statement}</p>

          <div className="overflow-hidden" style={{ marginTop: mm(L.tableGap - 1.4), background: C.white, border: `0.3mm solid ${C.border}`, borderRadius: mm(2.5) }}>
            {model.rows.map((row, index) => (
              <div
                key={row.label}
                className="grid"
                style={{ gridTemplateColumns: `${mm(L.labelWidth)} minmax(0,1fr)`, padding: mm(L.rowPadding), borderTop: index ? `0.3mm solid ${C.border}` : undefined }}
              >
                <span className="font-bold uppercase" style={{ fontSize: `${L.labelSize}pt`, lineHeight: mm(L.rowLine), color: C.muted, paddingLeft: mm(1) }}>{row.label}</span>
                <span
                  className="[overflow-wrap:anywhere]"
                  style={{ fontSize: `${L.valueSize}pt`, lineHeight: mm(L.rowLine), fontWeight: index === last ? 700 : 400, color: index === last ? C.forest : C.text }}
                >
                  {row.value}
                </span>
              </div>
            ))}
          </div>

          {model.placeAndDate && (
            <p className="m-0 text-right" style={{ marginTop: mm(L.placeGap - PLACE_BASELINE), fontSize: `${L.valueSize}pt`, lineHeight: mm(L.placeLine) }}>{model.placeAndDate}</p>
          )}

          {/* Signature follows the content, at the same distances as the PDF. */}
          <div
            className="mx-auto text-center"
            style={{
              width: mm(120),
              marginTop: mm(model.placeAndDate ? L.signatureAfterPlace - (L.placeLine - PLACE_BASELINE) : L.signatureAfterTable),
            }}
          >
            <div className="relative mx-auto" style={{ width: mm(L.signatureWidth), borderTop: `0.35mm solid ${C.forest}` }}>
              {signatureBox && branding.signature && (
                <img
                  src={branding.signature.dataUrl}
                  alt=""
                  data-testid="receipt-signature"
                  className="absolute max-w-none"
                  style={{
                    left: "50%",
                    transform: "translateX(-50%)",
                    bottom: mm(-signatureBox.y - signatureBox.h + 0.35),
                    width: mm(signatureBox.w),
                    height: mm(signatureBox.h),
                  }}
                />
              )}
            </div>
            <p className="m-0 font-bold [overflow-wrap:anywhere] line-clamp-2" style={{ marginTop: mm(1.6), fontSize: "11pt", lineHeight: mm(5) }}>{model.signatureName}</p>
            {model.signatureDocument && <p className="m-0 truncate" style={{ fontSize: "9pt", lineHeight: mm(5), color: C.muted }}>{model.signatureDocument}</p>}
          </div>
        </div>

        <footer className="absolute inset-x-0 bottom-0 text-center" style={{ top: mm(L.footerY), background: C.forest, color: C.cream, padding: `${mm(7)} ${mm(L.margin)} 0` }}>
          {model.footerLines.map((line) => (
            <p key={line} className="m-0 truncate" style={{ fontSize: "9pt", lineHeight: mm(5) }}>{line}</p>
          ))}
          <p className="absolute inset-x-0 m-0" style={{ bottom: mm(4.2), fontSize: "7.5pt", color: P.footerMuted }}>{model.disclaimer}</p>
        </footer>
      </div>
      </div>
    </div>
  );
}
