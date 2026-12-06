import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { passwordSignInCredentials, withCaptcha } from "../src/lib/turnstile";

/** Cliente supabase-js real com fetch falso: captura o corpo enviado ao /token do Auth. */
function clientCapturingBody() {
  const bodies: Array<Record<string, unknown>> = [];
  const client = createClient("https://example.supabase.co", "anon-key-de-teste", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        // resposta de erro do Auth: nada de sessão nem tentativas reais
        return new Response(
          JSON.stringify({
            code: 400,
            error_code: "captcha_failed",
            msg: "captcha protection: request disallowed",
          }),
          {
            status: 400,
            headers: { "content-type": "application/json" },
          },
        );
      },
    },
  });
  return { client, bodies };
}

describe("Bloom Student — captchaToken no login por senha", () => {
  it("passwordSignInCredentials coloca o token em options.captchaToken", () => {
    expect(passwordSignInCredentials("a@b.test", "senha123", "tok")).toEqual({
      email: "a@b.test",
      password: "senha123",
      options: { captchaToken: "tok" },
    });
    expect(passwordSignInCredentials("a@b.test", "senha123", undefined)).toEqual({
      email: "a@b.test",
      password: "senha123",
      options: {},
    });
  });

  it("o supabase-js envia o token como gotrue_meta_security.captcha_token", async () => {
    const { client, bodies } = clientCapturingBody();
    await client.auth.signInWithPassword(
      passwordSignInCredentials("a@b.test", "senha123", "tok-ok"),
    );
    expect(bodies[0]?.gotrue_meta_security).toEqual({ captcha_token: "tok-ok" });
  });

  it("regressão: token no nível de cima (forma antiga do login do aluno) não era enviado", async () => {
    const { client, bodies } = clientCapturingBody();
    await client.auth.signInWithPassword(
      withCaptcha({ email: "a@b.test", password: "senha123" }, "tok-perdido"),
    );
    expect(
      (bodies[0]?.gotrue_meta_security as { captcha_token?: string })?.captcha_token,
    ).toBeUndefined();
  });

  it("login e ativação do aluno usam o formato correto", () => {
    for (const file of [
      "src/components/student-portal/StudentLogin.tsx",
      "src/components/student-portal/StudentActivate.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("passwordSignInCredentials(");
      expect(src).not.toMatch(/signInWithPassword\(\s*withCaptcha\(/);
    }
  });
});
