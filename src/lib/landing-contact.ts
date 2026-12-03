/** Bloom Escolas contact (public business WhatsApp), used by the landing Plans section. */
export const SCHOOLS_WHATSAPP_NUMBER = "5543984161384";

export function schoolsWhatsAppUrl(message: string): string {
  return `https://wa.me/${SCHOOLS_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}
