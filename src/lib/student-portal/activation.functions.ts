import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

/**
 * Ativa a conta do aluno (ou define nova senha) com o código individual emitido pelo professor.
 * Pública por natureza (o aluno ainda não tem sessão): a autorização é o código de uso único
 * (~244 bits). Só códigos estáveis voltam ao navegador.
 */
export const activateStudentAccess = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const value = (input ?? {}) as { code?: unknown; password?: unknown };
    if (typeof value.code !== "string" || typeof value.password !== "string")
      throw new Error("INVALID_CODE");
    if (value.code.length > 128 || value.password.length > 256) throw new Error("INVALID_CODE");
    return { code: value.code, password: value.password };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { activateStudentAccount, StudentActivationError } = await import("./activation.server");
    try {
      return await activateStudentAccount(data);
    } catch (error) {
      throw new Error(error instanceof StudentActivationError ? error.code : "ACTIVATION_FAILED");
    }
  });
