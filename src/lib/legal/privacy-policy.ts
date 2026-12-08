/**
 * Política de Privacidade da Bloom. PENDENTE: o texto ainda não foi fornecido. Enquanto isso, a
 * página mostra apenas a identificação da empresa e o aviso de pendência; o cadastro público não
 * deve ser liberado (migration 20261216120000) antes de o texto definitivo estar aqui.
 * Alterou o texto? Atualize LEGAL_PRIVACY_VERSION (src/lib/legal-documents.ts) e
 * public.legal_settings.privacy_version juntos.
 */
import type { LegalDocument } from "./types";

export const PRIVACY_POLICY: LegalDocument = {
  title: "Política de Privacidade da Bloom",
  updatedAt: "Última atualização: [A DEFINIR: data de publicação]",
  sections: [
    {
      heading: "Quem é responsável pelos seus dados",
      blocks: [
        {
          type: "p",
          text: "A Bloom é oferecida por Bloom Tool, [A DEFINIR: razão social registrada no CNPJ], inscrita no CNPJ 58.651.939/0001-04.",
        },
        {
          type: "p",
          text: "[A DEFINIR: texto completo da Política de Privacidade.]",
        },
      ],
    },
  ],
};
