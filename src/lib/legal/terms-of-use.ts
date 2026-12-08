/**
 * Termos de Uso da Bloom (texto fornecido pela responsável, em português). Os trechos
 * "[A DEFINIR: …]" são pendências do próprio texto e precisam ser preenchidos antes da publicação.
 * Alterou o texto? Atualize LEGAL_TERMS_VERSION (src/lib/legal-documents.ts) e
 * public.legal_settings.terms_version juntos: o aceite anterior deixa de valer para a nova versão.
 */
import type { LegalDocument } from "./types";

export const TERMS_OF_USE: LegalDocument = {
  title: "Termos de Uso da Bloom",
  updatedAt: "Última atualização: [A DEFINIR: data de publicação]",
  sections: [
    {
      heading: "1. Quem somos e aceitação dos termos",
      blocks: [
        {
          type: "p",
          text: 'A Bloom é oferecida por Bloom Tool, [A DEFINIR: razão social registrada no CNPJ], microempreendedor individual inscrito no CNPJ 58.651.939/0001-04, com sede em [A DEFINIR: cidade/UF] ("Bloom", "nós").',
        },
        {
          type: "p",
          text: "Estes Termos de Uso regem o uso da plataforma Bloom, disponível em [A DEFINIR: site/app]. Ao criar uma conta, você confirma que leu e concorda com estes termos e com a nossa Política de Privacidade. Se não concordar, não use a plataforma.",
        },
        {
          type: "p",
          text: "A Bloom é destinada a professores maiores de 18 anos, que usam a plataforma para organizar sua atividade profissional.",
        },
      ],
    },
    {
      heading: "2. O que é a Bloom",
      blocks: [
        {
          type: "p",
          text: "A Bloom é uma ferramenta de organização para professores autônomos. Nela você pode cadastrar seus alunos, registrar ganhos e gastos, montar planos de aula e manter suas informações profissionais em um só lugar.",
        },
        {
          type: "p",
          text: "A Bloom é uma ferramenta de apoio. Ela não é uma escola, não intermedeia a relação entre você e seus alunos e não processa pagamentos entre vocês. Os registros financeiros servem para o seu controle pessoal e não substituem contabilidade, emissão de nota fiscal ou orientação de um contador.",
        },
        {
          type: "p",
          text: "Podemos adicionar, alterar ou remover funcionalidades ao longo do tempo. Mudanças relevantes serão comunicadas conforme a seção 11.",
        },
      ],
    },
    {
      heading: "3. Cadastro e conta",
      blocks: [
        {
          type: "p",
          text: "Para usar a Bloom, você precisa criar uma conta com informações verdadeiras e mantê-las atualizadas. Cada conta é pessoal e intransferível.",
        },
        {
          type: "p",
          text: "Você é responsável por manter sua senha em sigilo e por tudo o que acontece na sua conta. Se perceber qualquer acesso não autorizado, avise-nos imediatamente pelo e-mail [A DEFINIR: e-mail de contato].",
        },
        { type: "h3", text: "IDADE MÍNIMA E CAPACIDADE PARA CONTRATAR" },
        {
          type: "p",
          text: "A criação de contas de professor, a contratação de assinaturas e a utilização da plataforma Bloom como titular da conta são permitidas exclusivamente a pessoas físicas com 18 (dezoito) anos completos ou mais.",
        },
        {
          type: "p",
          text: "Ao criar uma conta ou contratar um plano, o usuário declara que possui a idade mínima exigida e capacidade legal para assumir as obrigações previstas nestes Termos.",
        },
        {
          type: "p",
          text: "O usuário compromete-se a fornecer informações verdadeiras durante o cadastro. A Bloom poderá solicitar comprovação de elegibilidade quando houver necessidade legítima e, respeitada a legislação aplicável, restringir ou encerrar contas que não atendam aos requisitos de utilização.",
        },
        {
          type: "p",
          text: "Essa exigência se aplica aos titulares das contas de professor. Ela não impede que alunos menores de idade utilizem o Bloom Student mediante autorização e supervisão apropriadas, observadas as responsabilidades do professor descritas na seção 6.",
        },
      ],
    },
    {
      heading: "4. Período de teste",
      blocks: [
        {
          type: "p",
          text: "Toda conta nova começa com um período de teste gratuito de 4 dias, contados a partir da criação da conta. Durante o teste você tem acesso às funcionalidades da Bloom sem precisar cadastrar cartão nem fazer qualquer pagamento. Nenhuma cobrança automática acontece ao final do teste.",
        },
        { type: "p", text: "Quando os 4 dias terminam e você não assina um plano:" },
        {
          type: "ol",
          items: [
            "Sua conta é bloqueada e você deixa de ter acesso às funcionalidades da plataforma.",
            "Seus dados ficam guardados por 45 dias. Nesse período, você pode assinar a qualquer momento e recuperar tudo como estava.",
            'Mesmo com a conta bloqueada, você pode pedir uma cópia dos seus dados [A DEFINIR: pelo botão "Exportar meus dados" na tela de bloqueio ou pelo e-mail de contato].',
            "Antes de apagar os dados, enviaremos avisos para o e-mail cadastrado.",
            "Depois de 45 dias sem assinatura, todos os dados da conta, incluindo os dados dos seus alunos, são apagados de forma definitiva e não podem ser recuperados.",
          ],
        },
        {
          type: "p",
          text: "O período de teste é oferecido uma única vez por pessoa. Podemos encerrar testes criados repetidamente para evitar a assinatura.",
        },
      ],
    },
    {
      heading: "5. Assinatura, pagamento e cancelamento",
      blocks: [
        {
          type: "p",
          text: "Para continuar usando a Bloom depois do teste, é preciso assinar um plano. Os planos, valores e periodicidade estão descritos em [A DEFINIR: página de preços; planos mensal e/ou anual].",
        },
        {
          type: "p",
          label: "Pagamento.",
          text: "A assinatura é paga principalmente por cartão de crédito, processado pela Stripe. A Bloom não armazena os dados completos do seu cartão.",
        },
        {
          type: "p",
          label: "Renovação.",
          text: "A assinatura se renova automaticamente ao fim de cada período, com cobrança no mesmo meio de pagamento, até que você cancele.",
        },
        {
          type: "p",
          label: "Direito de arrependimento.",
          text: "Você pode desistir da sua primeira assinatura em até 7 dias após a contratação e receber o valor pago de volta, integralmente, conforme o art. 49 do Código de Defesa do Consumidor. Basta [A DEFINIR: cancelar pela plataforma ou escrever para o e-mail de contato].",
        },
        {
          type: "p",
          label: "Cancelamento.",
          text: "Você pode cancelar a qualquer momento, pela própria plataforma. O cancelamento interrompe as próximas cobranças, e você continua com acesso até o fim do período já pago. Fora do prazo de arrependimento, não há reembolso proporcional do período em curso.",
        },
        {
          type: "p",
          label: "Falta de pagamento.",
          text: "Se uma cobrança falhar, avisaremos por e-mail. Se o pagamento não for regularizado em [A DEFINIR: número de dias], a conta é bloqueada e segue as mesmas regras de guarda e exclusão de dados da seção 4.",
        },
        {
          type: "p",
          label: "Reajustes.",
          text: "Mudanças de preço serão avisadas com pelo menos 30 dias de antecedência e só valem a partir da renovação seguinte ao aviso.",
        },
      ],
    },
    {
      heading: "6. Dados dos seus alunos",
      blocks: [
        {
          type: "p",
          text: "Os dados dos alunos que você cadastra na Bloom (como nome, contato, CPF, data de nascimento e endereço) são seus e de seus alunos. Pela Lei Geral de Proteção de Dados (LGPD), você é o controlador desses dados e a Bloom é a operadora: nós apenas os guardamos e processamos para que a plataforma funcione para você.",
        },
        { type: "p", text: "Suas responsabilidades como controlador:" },
        {
          type: "ul",
          items: [
            "Cadastrar apenas os dados de que você realmente precisa para dar suas aulas e cuidar da sua atividade.",
            "Ter uma base legal para usar esses dados e informar seus alunos de que você os registra em uma ferramenta de organização.",
            "No caso de alunos menores de 18 anos, ter o consentimento de um dos pais ou responsável legal, conforme o art. 14 da LGPD.",
            "Evitar registrar dados sensíveis, como informações de saúde, nos campos de observação, a menos que seja necessário e você tenha base legal para isso.",
            "Atender os pedidos dos seus alunos sobre os dados deles (acesso, correção, exclusão).",
          ],
        },
        { type: "p", text: "Nossos compromissos como operadora:" },
        {
          type: "ul",
          items: [
            "Usar os dados dos seus alunos somente para prestar o serviço da Bloom a você. Nunca vendemos esses dados nem os usamos para publicidade.",
            "Adotar medidas de segurança adequadas para protegê-los.",
            "Avisar você em caso de incidente de segurança que envolva esses dados.",
            "Apagar os dados quando sua conta for excluída, conforme as seções 4 e 10.",
          ],
        },
        {
          type: "p",
          text: "Os dados são armazenados com o apoio de fornecedores de infraestrutura, como o Supabase. [A DEFINIR: confirmar a região do servidor. Se ficar fora do Brasil, a transferência internacional precisa ser informada aqui e na Política de Privacidade.]",
        },
        {
          type: "p",
          text: "O tratamento dos seus próprios dados como professor está descrito na nossa Política de Privacidade.",
        },
      ],
    },
    {
      heading: "7. Regras de uso",
      blocks: [
        { type: "p", text: "Ao usar a Bloom, você concorda em não:" },
        {
          type: "ul",
          items: [
            "usar a plataforma para fins ilegais ou para violar direitos de terceiros;",
            "cadastrar dados de pessoas sem ter autorização ou base legal para isso;",
            "compartilhar sua conta ou revender o acesso à Bloom;",
            "tentar acessar contas, dados ou áreas da plataforma que não sejam suas;",
            "copiar, fazer engenharia reversa ou tentar extrair o código da plataforma;",
            "sobrecarregar a plataforma ou usar robôs e ferramentas automatizadas sem nossa autorização.",
          ],
        },
        {
          type: "p",
          text: "Se essas regras forem descumpridas, podemos suspender ou encerrar a conta, conforme a seção 10.",
        },
      ],
    },
    {
      heading: "8. Propriedade intelectual",
      blocks: [
        {
          type: "p",
          text: "A marca Bloom, o nome, o logotipo, o design, o código e os textos da plataforma pertencem à Bloom. Estes termos dão a você apenas o direito de usar a plataforma enquanto sua conta estiver ativa, sem transferir nenhum desses direitos.",
        },
        {
          type: "p",
          text: "Tudo o que você registra na Bloom (planos de aula, anotações, registros financeiros e dados de alunos) continua sendo seu. Você nos autoriza a armazenar e processar esse conteúdo apenas na medida necessária para o funcionamento da plataforma.",
        },
      ],
    },
    {
      heading: "9. Disponibilidade e limitação de responsabilidade",
      blocks: [
        {
          type: "p",
          text: "Trabalhamos para manter a Bloom no ar e funcionando bem, mas não conseguimos garantir que ela estará disponível o tempo todo ou livre de erros. Podem ocorrer interrupções por manutenção, falhas técnicas ou problemas em fornecedores. Sempre que possível, avisaremos as manutenções programadas com antecedência.",
        },
        {
          type: "p",
          text: "Recomendamos que você exporte seus dados periodicamente e mantenha uma cópia própria das informações mais importantes.",
        },
        { type: "p", text: "Na extensão permitida pela lei, a Bloom não se responsabiliza por:" },
        {
          type: "ul",
          items: [
            "decisões que você tomar com base nas informações registradas na plataforma, inclusive financeiras e fiscais;",
            "dados incorretos ou incompletos cadastrados por você;",
            "o uso que você fizer dos dados dos seus alunos fora das regras da seção 6;",
            "prejuízos causados por acesso à sua conta decorrente da divulgação da sua senha;",
            "lucros cessantes ou danos indiretos.",
          ],
        },
        {
          type: "p",
          text: "Quando houver responsabilidade da Bloom, ela fica limitada ao valor que você pagou nos 12 meses anteriores ao fato. [A DEFINIR com advogado: o Código de Defesa do Consumidor pode limitar a validade desta cláusula.]",
        },
      ],
    },
    {
      heading: "10. Encerramento e exclusão de conta",
      blocks: [
        {
          type: "p",
          label: "Por você.",
          text: "Você pode excluir sua conta a qualquer momento, diretamente nas configurações da plataforma. Antes de excluir, recomendamos exportar seus dados. A exclusão apaga de forma definitiva os seus dados e os dados dos seus alunos em até [A DEFINIR: prazo, ex. 30 dias], exceto as informações que a lei nos obrigue a guardar, como registros de acesso (Marco Civil da Internet) e dados de cobrança.",
        },
        {
          type: "p",
          text: "Excluir a conta não gera reembolso do período já pago, exceto dentro do prazo de arrependimento da seção 5.",
        },
        {
          type: "p",
          label: "Por nós.",
          text: "Podemos suspender ou encerrar uma conta que descumpra estes termos, use a plataforma de forma ilegal ou coloque em risco a segurança de outros usuários. Sempre que possível, avisaremos antes e daremos a chance de corrigir o problema e exportar os dados.",
        },
      ],
    },
    {
      heading: "11. Alterações, lei aplicável e contato",
      blocks: [
        {
          type: "p",
          label: "Alterações.",
          text: "Podemos atualizar estes termos, por exemplo quando lançarmos novas funcionalidades ou parcerias. Mudanças relevantes serão avisadas por e-mail ou na plataforma com pelo menos 15 dias de antecedência. Se você continuar usando a Bloom depois disso, entenderemos que concorda com a nova versão. Se não concordar, pode cancelar e excluir sua conta.",
        },
        {
          type: "p",
          label: "Lei aplicável e foro.",
          text: "Estes termos seguem as leis do Brasil. Eventuais conflitos serão resolvidos no foro da comarca do seu domicílio.",
        },
        {
          type: "p",
          label: "Contato.",
          text: "Dúvidas, pedidos sobre dados ou reclamações: [A DEFINIR: e-mail de contato]. Respondemos em até [A DEFINIR: prazo, ex. 5 dias úteis].",
        },
      ],
    },
  ],
};
