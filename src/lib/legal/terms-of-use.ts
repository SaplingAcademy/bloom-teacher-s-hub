/**
 * Termos de Uso da Bloom — versão 2026-12-11 (cláusula "Alunos menores de idade" na seção 6, aprovada pela
 * responsável em 11/12/2026); versão anterior 2026-12-08, publicada em 08/12/2026 (texto fornecido pela responsável, ajustado à operação
 * real: gateway AbacatePay, Bloom Pro R$ 89/mês no cartão, 4 dias de teste com cartão obrigatório,
 * cancelamento pela página Assinatura). Aprovada pela responsável (LEGAL_DOCUMENTS_APPROVED em src/lib/legal/status.ts).
 * Alterou o texto? Atualize LEGAL_TERMS_VERSION (src/lib/legal-documents.ts) e
 * public.legal_settings.terms_version juntos: o aceite anterior deixa de valer para a nova versão.
 */
import type { LegalDocument } from "./types";

export const TERMS_OF_USE: LegalDocument = {
  title: "Termos de Uso da Bloom",
  updatedAt: "Vigente a partir de 11/12/2026. Última atualização: 11/12/2026",
  sections: [
    {
      heading: "1. Quem somos e aceitação dos termos",
      blocks: [
        {
          type: "p",
          text: 'A Bloom é oferecida por Bloom Tool, nome empresarial 58.651.939 Natalia Caroline Dias dos Santos, microempreendedor individual inscrito no CNPJ 58.651.939/0001-04, com sede na Avenida Roberto Conceição, 692, Cambé/PR, CEP 86192-550 ("Bloom", "nós").',
        },
        {
          type: "p",
          text: "Estes Termos de Uso regem o uso da plataforma Bloom, disponível em https://bloomtool.com.br. Ao criar uma conta, você confirma que leu e concorda com estes termos e com a nossa Política de Privacidade. Se não concordar, não use a plataforma.",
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
          text: "A Bloom é uma ferramenta de organização para professores autônomos. Nela você pode cadastrar seus alunos e turmas, organizar sua agenda, montar planos de aula, registrar presença e progresso, controlar pacotes, contratos e recebimentos, emitir recibos e manter suas informações profissionais em um só lugar. Algumas funcionalidades, como o Bloom Student (área dos alunos), podem ser disponibilizadas gradualmente.",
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
          text: "Você é responsável por manter sua senha em sigilo e por tudo o que acontece na sua conta. Se perceber qualquer acesso não autorizado, avise-nos imediatamente pelo e-mail contato.bloomtool@gmail.com.",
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
      heading: "4. Período de teste do Bloom Pro",
      blocks: [
        {
          type: "p",
          text: "O Bloom Pro pode ser experimentado gratuitamente por 4 (quatro) dias. Para iniciar o teste, é obrigatório cadastrar um cartão de crédito no ambiente de pagamento da AbacatePay. O teste começa quando a AbacatePay confirma o cadastro do cartão e termina 4 dias depois; a data de término aparece na página Assinatura da plataforma.",
        },
        {
          type: "p",
          text: "Durante o teste nenhum valor é cobrado. Se você não cancelar até o fim do teste, a assinatura do Bloom Pro passa a ser cobrada automaticamente no cartão cadastrado, no valor de R$ 89,00 (oitenta e nove reais), e depois a cada mês, conforme a seção 5.",
        },
        {
          type: "p",
          text: "Se você cancelar durante o teste, nenhuma cobrança é feita e o acesso ao Bloom Pro continua até o fim dos 4 dias.",
        },
        {
          type: "p",
          text: "O período de teste é oferecido uma única vez por conta. Podemos encerrar testes criados repetidamente para evitar a assinatura.",
        },
        { type: "p", text: "Se o teste terminar sem uma assinatura ativa:" },
        {
          type: "ol",
          items: [
            "o acesso às funcionalidades da plataforma fica bloqueado, e apenas a página de assinatura continua disponível;",
            "seus dados não são apagados automaticamente: eles continuam guardados e voltam a ficar disponíveis quando você assinar;",
            "você pode pedir uma cópia dos seus dados pelo canal de contato da seção 11 ou excluir sua conta, conforme a seção 10.",
          ],
        },
      ],
    },
    {
      heading: "5. Assinatura, pagamento e cancelamento",
      blocks: [
        {
          type: "p",
          text: "Para continuar usando a Bloom depois do teste, é preciso manter a assinatura do Bloom Pro: plano mensal, no valor de R$ 89,00 (oitenta e nove reais) por mês, pago com cartão de crédito em cobrança recorrente. O valor vigente também aparece na página Assinatura antes da contratação.",
        },
        {
          type: "p",
          label: "Pagamento.",
          text: "Os pagamentos são processados pela AbacatePay, empresa responsável pelo ambiente de pagamento. Os dados do cartão são informados diretamente à AbacatePay: a Bloom não recebe nem armazena o número completo do cartão nem o código de segurança.",
        },
        {
          type: "p",
          label: "Renovação.",
          text: "Depois do teste, a assinatura é cobrada e renovada automaticamente a cada mês, no mesmo cartão, até que você cancele.",
        },
        {
          type: "p",
          label: "Direito de arrependimento.",
          text: "Você pode desistir da contratação do Bloom Pro em até 7 (sete) dias contados da contratação, conforme o art. 49 do Código de Defesa do Consumidor. Quando a assinatura começa pelo teste grátis, a contratação ocorre no início do teste, com o cadastro do cartão; como o teste dura 4 dias, a primeira cobrança acontece dentro desse prazo de 7 dias e, se você desistir depois dela e ainda dentro do prazo, o valor pago é devolvido integralmente. Se desistir durante o teste, basta cancelar: nenhuma cobrança é feita. Para isso, cancele pela página Assinatura e peça o reembolso pelo canal de contato da seção 11; os reembolsos são analisados e feitos pela Bloom, não automaticamente.",
        },
        {
          type: "p",
          label: "Cancelamento.",
          text: "Você pode cancelar a qualquer momento, pela página Assinatura da plataforma. Durante o teste, o cancelamento evita qualquer cobrança e o acesso continua até o fim do teste. Depois de uma cobrança, o cancelamento interrompe as próximas cobranças e você continua com acesso ao Bloom Pro até o fim do período já pago. Fora do prazo de arrependimento, não há reembolso proporcional do período em curso.",
        },
        {
          type: "p",
          label: "Falta de pagamento.",
          text: "Se a cobrança no cartão falhar, a AbacatePay pode tentar novamente por até 3 vezes, uma vez por dia. Se o pagamento não for confirmado até o fim do período já pago, o acesso ao Bloom Pro é suspenso e a conta segue as regras de guarda de dados da seção 4. Uma cobrança confirmada depois disso restabelece o acesso.",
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
          text: "Os dados dos alunos e interessados que você cadastra na Bloom (como nome, contatos, observações, histórico de aulas, presença, progresso, contratos, recebimentos e o documento do pagador em recibos) são seus e de seus alunos. Pela Lei Geral de Proteção de Dados (LGPD), você é o controlador desses dados e a Bloom é a operadora: nós apenas os guardamos e processamos para que a plataforma funcione para você.",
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
            "Apagar os dados quando sua conta for excluída, conforme a seção 10.",
          ],
        },
        {
          type: "p",
          text: "Os dados são armazenados e processados com o apoio de fornecedores de infraestrutura, como o Supabase (banco de dados e arquivos) e a Vercel (hospedagem), que podem armazenar e processar dados em servidores localizados fora do Brasil, inclusive nos Estados Unidos. A transferência internacional e suas salvaguardas estão descritas na Política de Privacidade.",
        },
        {
          type: "p",
          label: "Alunos menores de idade.",
          text: "Caso cadastre alunos menores de idade, você se compromete a informar seus pais ou responsáveis legais sobre o uso da plataforma e o tratamento dos dados necessários às atividades educacionais. Você confirma esse compromisso uma única vez, ao aceitar estes Termos. Essa confirmação é uma declaração sua, como professor, e não constitui nem substitui a autorização ou o consentimento dos pais ou responsáveis, que continua sendo de sua responsabilidade obter quando exigido por lei, como indicado acima.",
        },
        {
          type: "p",
          label: "Bloom Student.",
          text: "Quando disponível, você pode criar acessos para seus alunos à área Bloom Student, para que vejam aulas, atividades, materiais, jogos e o próprio progresso que você publicar. Os acessos são criados apenas por você, com código de uso único, e você é responsável por obter a autorização dos pais ou responsáveis no caso de alunos menores de 18 anos e por acompanhar esse uso. Ao excluir sua conta, os acessos de aluno criados por você também são excluídos.",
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
          text: "Recomendamos que você mantenha uma cópia própria das informações mais importantes (por exemplo, os relatórios e recibos em PDF gerados pela plataforma).",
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
          text: "Nada nestes termos afasta ou limita direitos que a lei garante a você, inclusive os previstos no Código de Defesa do Consumidor, quando aplicável.",
        },
      ],
    },
    {
      heading: "10. Encerramento e exclusão de conta",
      blocks: [
        {
          type: "p",
          label: "Por você.",
          text: 'Você pode excluir sua conta a qualquer momento em Meu Perfil, pela opção "Excluir minha conta", ou pedir a exclusão pelo canal de contato da seção 11. Por segurança, a exclusão pelo perfil exige que você digite a confirmação solicitada e que tenha entrado na conta recentemente; se necessário, pediremos que entre novamente. Antes de excluir a conta, a Bloom cancela a sua assinatura na AbacatePay e confirma o cancelamento com a AbacatePay. Se houver um pagamento em aberto que ainda possa ser concluído, ou se o cancelamento não puder ser confirmado, a exclusão é interrompida, a conta continua ativa e você é avisado. Concluída a exclusão, o seu perfil, os seus alunos, aulas, agenda, planos, relatórios, contratos, arquivos, registros financeiros dos seus alunos e os acessos Bloom Student criados por você são apagados de forma definitiva; a remoção dos arquivos armazenados é concluída logo depois da exclusão da conta e, em caso de falha temporária, é repetida até terminar. Ficam guardadas apenas as informações que a lei nos obriga a manter, como registros de acesso (Marco Civil da Internet) e registros mínimos de assinatura e cobrança, com acesso restrito e pelo prazo descrito na Política de Privacidade.',
        },
        {
          type: "p",
          text: "Excluir a conta não gera reembolso do período já pago, exceto dentro do prazo de arrependimento da seção 5.",
        },
        {
          type: "p",
          label: "Por nós.",
          text: "Podemos suspender ou encerrar uma conta que descumpra estes termos, use a plataforma de forma ilegal ou coloque em risco a segurança de outros usuários. Sempre que possível, avisaremos antes e daremos a chance de corrigir o problema e de pedir uma cópia dos seus dados.",
        },
      ],
    },
    {
      heading: "11. Alterações, lei aplicável e contato",
      blocks: [
        {
          type: "p",
          label: "Alterações.",
          text: "Podemos atualizar estes termos, por exemplo quando lançarmos novas funcionalidades ou parcerias. Mudanças relevantes serão avisadas na plataforma com pelo menos 15 dias de antecedência e poderão exigir um novo aceite. Se você continuar usando a Bloom depois disso, entenderemos que concorda com a nova versão. Se não concordar, pode cancelar e excluir sua conta.",
        },
        {
          type: "p",
          label: "Lei aplicável e foro.",
          text: "Estes termos seguem as leis do Brasil. Eventuais conflitos serão resolvidos no foro da comarca do seu domicílio.",
        },
        {
          type: "p",
          label: "Contato.",
          text: "O canal oficial da Bloom é o e-mail contato.bloomtool@gmail.com, para atendimento, dúvidas sobre assinaturas, reclamações, solicitações de privacidade e proteção de dados e exercício dos direitos dos titulares de dados. Respondemos em até 15 (quinze) dias.",
        },
      ],
    },
  ],
};
