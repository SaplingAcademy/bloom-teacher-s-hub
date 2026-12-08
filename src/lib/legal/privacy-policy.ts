/**
 * Política de Privacidade da Bloom — versão 2026-12-08, publicada em 08/12/2026. Redigida exclusivamente a partir dos fluxos
 * de dados existentes no código (Supabase Auth/DB/Storage com região a confirmar no painel, Vercel em iad1/EUA, Cloudflare
 * Turnstile, login com Google, AbacatePay, e-mails transacionais pelo Resend, Bloom Student
 * desativado por padrão, sem analytics/anúncios/IA). Aprovada pela responsável (LEGAL_DOCUMENTS_APPROVED em src/lib/legal/status.ts).
 * Alterou o texto? Atualize LEGAL_PRIVACY_VERSION (src/lib/legal-documents.ts) e
 * public.legal_settings.privacy_version juntos.
 */
import type { LegalDocument } from "./types";

export const PRIVACY_POLICY: LegalDocument = {
  title: "Política de Privacidade da Bloom",
  updatedAt: "Vigente a partir de 08/12/2026. Última atualização: 08/12/2026",
  sections: [
    {
      heading: "1. Quem somos",
      blocks: [
        {
          type: "p",
          text: 'A Bloom é oferecida por Bloom Tool, nome empresarial 58.651.939 Natalia Caroline Dias dos Santos, microempreendedor individual inscrito no CNPJ 58.651.939/0001-04, com sede na Avenida Roberto Conceição, 692, Cambé/PR, CEP 86192-550 ("Bloom", "nós"). Site: https://bloomtool.com.br.',
        },
        {
          type: "p",
          text: "Esta Política explica quais dados pessoais tratamos quando você usa a Bloom, por que tratamos, com quem compartilhamos e quais são os seus direitos, nos termos da Lei Geral de Proteção de Dados (Lei nº 13.709/2018 — LGPD).",
        },
        {
          type: "p",
          label: "Encarregado pelo tratamento de dados pessoais (DPO):",
          text: "Natalia Caroline Dias dos Santos — contato: contato.bloomtool@gmail.com. Este é também o canal oficial para solicitações de privacidade e proteção de dados e para o exercício dos direitos dos titulares.",
        },
      ],
    },
    {
      heading: "2. Papéis no tratamento de dados",
      blocks: [
        {
          type: "p",
          label: "Dados da sua conta de professor:",
          text: "a Bloom é a controladora. Decidimos como esses dados são usados para oferecer a plataforma, cobrar a assinatura e manter a segurança.",
        },
        {
          type: "p",
          label: "Dados dos seus alunos e responsáveis:",
          text: "você, professor, é o controlador. A Bloom atua como operadora: armazena e processa esses dados apenas para que você os use na plataforma, segundo as suas instruções. Cabe a você ter base legal para cadastrá-los e informá-los sobre esse uso.",
        },
      ],
    },
    {
      heading: "3. Dados que tratamos",
      blocks: [
        { type: "h3", text: "3.1 Cadastro e acesso" },
        {
          type: "ul",
          items: [
            "Nome, e-mail e senha (a senha é armazenada pelo provedor de autenticação apenas em formato criptografado; nós não temos acesso a ela).",
            "Se você entrar com o Google: nome, e-mail e foto de perfil fornecidos pela sua conta Google.",
            "Registro do aceite destes documentos: versões aceitas, data e hora definidas pelo nosso servidor.",
          ],
        },
        { type: "h3", text: "3.2 Perfil e configurações" },
        {
          type: "ul",
          items: [
            "Foto, idioma, fuso horário, disponibilidade de horários, dias de folga, metas e preferências da plataforma.",
            "Dados de identificação que você decidir incluir nos recibos (nome do emissor, documento, logotipo e assinatura).",
          ],
        },
        { type: "h3", text: "3.3 Conteúdo que você cadastra" },
        {
          type: "ul",
          items: [
            "Alunos e responsáveis: nome, e-mail, telefone, observações, turmas, período do curso e outras informações que você escolher registrar.",
            "Agenda, aulas, presença, planos de aula, tarefas, registros de progresso e relatórios.",
            "Pacotes, parcelas e recebimentos que você registra para o seu controle financeiro, recibos emitidos (incluindo, quando você informar, o documento do pagador) e contratos enviados por você, armazenados em área privada.",
          ],
        },
        { type: "h3", text: "3.4 Assinatura e pagamentos" },
        {
          type: "ul",
          items: [
            "Situação da sua assinatura Bloom Pro (teste, ativa, cancelada), datas do período contratado, valores cobrados e identificadores da transação informados pela AbacatePay.",
            "Os dados do cartão são informados diretamente na página de pagamento da AbacatePay. A Bloom não recebe nem armazena número de cartão ou código de segurança. Para criar a cobrança, enviamos à AbacatePay apenas um identificador interno da sua conta.",
          ],
        },
        { type: "h3", text: "3.5 Bloom Student (área dos alunos)" },
        {
          type: "p",
          text: "Quando disponibilizado e ativado por você, o Bloom Student permite que seus alunos acessem conteúdos que você publicar. O acesso do aluno é criado com um código de uso único emitido por você; tratamos o e-mail de acesso do aluno, o vínculo com o professor, os conteúdos publicados, as respostas e pontuações em atividades e jogos, e os itens que o aluno salvar na biblioteca. Anotações privadas do professor não são exibidas aos alunos.",
        },
        { type: "h3", text: "3.6 Diagnóstico Inicial" },
        {
          type: "p",
          text: "Professores que responderam ao antigo questionário de Diagnóstico Inicial tiveram suas respostas guardadas para melhorar a Bloom. Esse questionário não é mais aplicado; as respostas existentes são acessadas apenas pela equipe administrativa da Bloom.",
        },
        { type: "h3", text: "3.7 Dados técnicos" },
        {
          type: "ul",
          items: [
            "Endereço IP, data e hora de acesso, navegador e registros técnicos gerados pelos nossos provedores de hospedagem e autenticação, usados para segurança e funcionamento.",
            "Verificação antirrobô do Cloudflare Turnstile no login, na recuperação de senha e no cadastro, que analisa sinais técnicos do navegador para impedir acessos automatizados.",
            "Armazenamento local do navegador (localStorage/sessionStorage) para manter sua sessão e preferências, separado por usuário e limpo ao sair da conta.",
            "A Bloom não usa cookies de publicidade nem ferramentas de análise de comportamento (analytics), e não vende nem aluga dados pessoais.",
          ],
        },
      ],
    },
    {
      heading: "4. Finalidades e bases legais",
      blocks: [
        {
          type: "ul",
          items: [
            "Criar e manter sua conta e oferecer as funcionalidades da Bloom — execução de contrato (art. 7º, V).",
            "Processar a assinatura, o período de teste e as cobranças do Bloom Pro — execução de contrato (art. 7º, V).",
            "Guardar registros de cobrança e de acesso exigidos por lei, como os registros de acesso a aplicações previstos no Marco Civil da Internet — cumprimento de obrigação legal (art. 7º, II).",
            "Prevenir fraudes, abusos e acessos automatizados (Turnstile, registros de segurança) — legítimo interesse (art. 7º, IX) e prevenção à fraude e segurança do titular.",
            "Exercer direitos em processos e responder a autoridades — exercício regular de direitos (art. 7º, VI).",
            "Tratar dados de alunos e responsáveis em nome do professor — conforme as instruções do professor, que é o controlador e define a base legal aplicável.",
          ],
        },
        {
          type: "p",
          text: "Não enviamos comunicações de marketing sem uma autorização separada e opcional, que nunca é condição para usar a Bloom.",
        },
      ],
    },
    {
      heading: "5. Com quem compartilhamos",
      blocks: [
        {
          type: "p",
          text: "Compartilhamos dados apenas com fornecedores necessários para operar a Bloom, que os tratam em nosso nome:",
        },
        {
          type: "ul",
          items: [
            "Supabase — banco de dados, autenticação e armazenamento de arquivos.",
            "Resend — envio dos e-mails transacionais da plataforma, como confirmação de cadastro e recuperação de senha.",
            "Vercel — hospedagem e entrega da aplicação.",
            "Cloudflare — verificação antirrobô (Turnstile).",
            "Google — somente se você optar por entrar com a sua conta Google.",
            "AbacatePay — processamento da assinatura e dos pagamentos do Bloom Pro.",
          ],
        },
        {
          type: "p",
          text: "Também podemos compartilhar dados quando exigido por lei, ordem judicial ou autoridade competente. Os dados dos seus alunos nunca são compartilhados com outros professores.",
        },
      ],
    },
    {
      heading: "6. Transferência internacional",
      blocks: [
        {
          type: "p",
          text: "Os dados tratados pela plataforma podem ser armazenados e processados em servidores localizados fora do Brasil, inclusive nos Estados Unidos. A aplicação é executada em servidores da Vercel, e o banco de dados, a autenticação e os arquivos são mantidos pelo Supabase, em infraestrutura que pode estar localizada fora do Brasil. Cloudflare, Google e Resend também podem processar dados técnicos fora do Brasil. Essas transferências internacionais são feitas apenas para prestar o serviço, com fundamento no art. 33 da LGPD e na regulamentação da ANPD, por meio das salvaguardas contratuais de proteção de dados adotadas com esses fornecedores.",
        },
      ],
    },
    {
      heading: "7. Por quanto tempo guardamos",
      blocks: [
        {
          type: "ul",
          items: [
            "Enquanto sua conta existir, seus dados permanecem disponíveis para você. A Bloom não apaga dados automaticamente quando o período de teste termina ou a assinatura é cancelada.",
            'Você pode excluir sua conta pela opção "Excluir minha conta", em Meu Perfil, ou pedir a exclusão pelo canal de contato. Antes de qualquer exclusão, a assinatura é cancelada e o cancelamento é confirmado com a AbacatePay; se isso não for possível, a conta não é excluída. Em seguida, seus dados de uso, alunos, conteúdos e arquivos são apagados de forma definitiva. A remoção dos arquivos armazenados é concluída logo depois da exclusão da conta e, em caso de falha temporária, é repetida até terminar.',
            "Registros de assinatura, cobrança e pagamento são mantidos enquanto forem necessários para cumprir obrigações legais, fiscais e regulatórias e para o exercício regular de direitos em processos, pelos prazos previstos na legislação aplicável, e depois eliminados ou anonimizados.",
            "O art. 15 do Marco Civil da Internet obriga provedores de aplicações a guardar registros de acesso (data, hora e endereço IP), sob sigilo e em ambiente seguro, pelo prazo de 6 (seis) meses, ou por prazo maior se houver requisição de autoridade competente. Esses registros são tratados apenas para cumprir essa obrigação e só são fornecidos a terceiros mediante ordem judicial.",
            "Cópias de segurança mantidas pelos nossos fornecedores de infraestrutura podem conter dados por um período limitado depois da exclusão, até serem substituídas nos ciclos de retenção desses fornecedores; elas não são usadas para outra finalidade.",
          ],
        },
      ],
    },
    {
      heading: "8. Seus direitos",
      blocks: [
        {
          type: "p",
          text: "Você pode solicitar, a qualquer momento: confirmação de que tratamos seus dados; acesso; correção de dados incompletos ou desatualizados; anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desconformidade; portabilidade; informação sobre compartilhamentos; e revisão de decisões, nos termos do art. 18 da LGPD.",
        },
        {
          type: "p",
          text: 'Muitos dados podem ser corrigidos diretamente na plataforma. Você também pode baixar uma cópia dos seus dados a qualquer momento em Meu Perfil, pela opção "Exportar meus dados": um arquivo ZIP com os seus registros em formato JSON e os arquivos que você enviou, acompanhado de um guia que indica qualquer item que não tenha sido incluído. Para os demais pedidos, inclusive uma cópia de dados que não estejam nesse arquivo, escreva para contato.bloomtool@gmail.com. Responderemos em até 15 (quinze) dias, conforme o art. 19 da LGPD.',
        },
        {
          type: "p",
          text: "Alunos e responsáveis devem dirigir seus pedidos ao professor, que é o controlador desses dados; a Bloom apoiará o professor no atendimento. Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).",
        },
      ],
    },
    {
      heading: "9. Segurança",
      blocks: [
        {
          type: "p",
          text: "Adotamos medidas técnicas e administrativas para proteger os dados, como conexões criptografadas, senhas armazenadas apenas de forma criptografada pelo provedor de autenticação, isolamento dos dados de cada professor no banco de dados (cada conta acessa somente os próprios registros), arquivos de contratos em área privada com links temporários e verificação antirrobô. Nenhum sistema é totalmente imune a incidentes; se ocorrer um incidente que possa gerar risco ou dano relevante, comunicaremos os titulares afetados e a ANPD, conforme a lei.",
        },
      ],
    },
    {
      heading: "10. Crianças e adolescentes",
      blocks: [
        {
          type: "p",
          text: "Contas de professor são exclusivas para maiores de 18 anos. Alunos menores de idade podem ter dados cadastrados pelo professor e, quando o Bloom Student estiver disponível, acessar a área dos alunos com acesso criado pelo professor. Nesses casos, cabe ao professor obter a autorização do responsável legal, e os dados são tratados no melhor interesse da criança e do adolescente (art. 14 da LGPD). A área dos alunos não exibe anúncios nem rankings públicos, e os dados não são usados para outros fins.",
        },
      ],
    },
    {
      heading: "11. Alterações e contato",
      blocks: [
        {
          type: "p",
          text: "Podemos atualizar esta Política. Quando houver mudança relevante, avisaremos na plataforma e poderemos pedir um novo aceite. A data da última atualização aparece no início do documento.",
        },
        {
          type: "p",
          text: "Dúvidas sobre privacidade, solicitações de proteção de dados e exercício dos direitos dos titulares: contato.bloomtool@gmail.com.",
        },
      ],
    },
  ],
};
