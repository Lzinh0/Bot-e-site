# Last Directive Discord Bot

Bot independente em JavaScript e Discord.js para moderar e organizar o servidor oficial de Last Directive. Ele não acessa o banco de dados do site; mantém os dados de moderação no diretório local do serviço e usa a API documentada da Central de Controle.

## O que já funciona

- Comandos Slash de moderação: banir, desbanir, expulsar, silenciar, retirar silenciamento, advertir, consultar advertências e histórico, apagar mensagens e bloquear/desbloquear canais.
- Informações públicas do servidor e dos membros, estado do bot e configuração de canais/categorias, cargos de equipe, cargos de moderação e funções automatizadas.
- Boas-vindas e despedidas, registro de alterações de cargos, metadados de mensagens apagadas/editadas, alertas básicos de atividade, sugestões, denúncias, enquetes, publicação de regras, verificação por cargo, anúncios oficiais e avisos à equipe.
- Checagens de permissões do Discord, hierarquia de cargos e limites de duração do timeout.
- Registro local das ações; consulta autenticada de permissões, anúncios, denúncias, punições e totais da Central de Controle por `/admin central`, com filtros de punições.
- Criação de anúncios na Central por `/community announce`, sem duplicar os embeds publicados pelo painel; denúncias registradas no canal privado e na Central; registro e revogação sincronizados de punições aplicadas pelo bot ou detectadas no Discord.
- DM ao membro ao registrar advertência e avisos periódicos no canal de moderação para novos casos pendentes e anúncios em revisão.

Os registros de mensagens guardam metadados e comprimentos eventualmente disponíveis em cache. O bot não pede a intenção privilegiada `MessageContent` e não armazena o texto de mensagens apagadas/editadas.

## Configuração

1. Crie uma aplicação dedicada no [Discord Developer Portal](https://discord.com/developers/applications) e adicione um usuário Bot.
2. Ative **Server Members Intent** nas opções de intents privilegiadas. O bot não precisa da intenção de conteúdo de mensagens.
3. Guarde o token do bot como o segredo `DISCORD_TOKEN` no Replit. O nome legado `DISCORD_BOT_TOKEN` continua aceito durante a transição. Nunca coloque o token em arquivos versionados ou mensagens.
4. Convide o bot com os escopos `bot` e `applications.commands`. Conceda apenas as permissões de que o servidor precisa: View Channels, Send Messages, Embed Links, Add Reactions, Read Message History, Manage Messages, Manage Channels, Kick Members, Ban Members e Moderate Members. Conceda Manage Roles somente se for usar `/community verify`. Não é necessário conceder Administrator.
   `View Audit Log` é opcional e permite identificar melhor o responsável e o motivo de punições aplicadas fora dos comandos do bot; sem ela, a integração registra um responsável genérico.
5. Defina `CENTRAL_API_URL` (terminando em `/api/bot`) e `CENTRAL_API_TOKEN` em Secrets para habilitar a integração, além do token Discord. `ANNOUNCEMENTS_CHANNEL` e `MODERATION_CHANNEL` são opções para canais padrão; as configurações por servidor podem substituí-los. Para atualizar Slash Commands imediatamente durante testes, defina `DISCORD_GUILD_ID` com o ID do servidor de teste. Sem essa variável, os comandos são sincronizados globalmente e podem levar algum tempo para aparecer. A inicialização atualiza apenas os grupos `/moderation`, `/admin` e `/community`, sem apagar outros comandos da aplicação.
6. Inicie o processo com `pnpm --filter @workspace/last-directive-bot run dev`.
7. No Discord, use `/admin config channel` e `/admin config category` para escolher canais e categorias, `/admin config moderator-role` e `/admin config staff-role` para cargos, e `/admin config verification-role` para o cargo de verificação. Apenas o proprietário ou quem tem Administrator pode alterar essas configurações.

Para habilitar `/community verify`, dê ao bot Manage Roles e coloque o cargo do bot acima do cargo neutro de verificação. Configure manualmente as permissões de `@everyone` e do cargo verificado; o bot não presume quais canais devem ficar bloqueados.

No computador local, copie `.env.example` para `.env` e adicione o token somente ao arquivo local ignorado pelo Git. No Replit, prefira Secrets. O arquivo `data/` contém configurações, advertências, histórico e IDs de avisos enviados; ele é excluído do Git.

## Execução e validação

- `pnpm --filter @workspace/last-directive-bot run dev` — execução com reinício automático em desenvolvimento.
- `pnpm --filter @workspace/last-directive-bot start` — inicia o bot.
- `pnpm --filter @workspace/last-directive-bot test` — testes unitários de duração, isolamento de dados, integração de leitura/escrita, limites e agendamento.
- `pnpm --filter @workspace/last-directive-bot check` — verifica a sintaxe JavaScript.
- `pnpm --filter @workspace/last-directive-bot run inspect-api` — verifica as rotas de leitura e exibe somente o formato das respostas.

Uma conexão Discord real também exige que a aplicação exista, que o bot esteja convidado para o servidor e que as permissões estejam corretas. Falhas de login e de API são mostradas nos logs do processo, sem imprimir o token.

## Persistência e implantação

Advertências, histórico e configuração usam arquivos JSON locais com escrita atômica e permissões restritas. Isso atende ao desenvolvimento e a uma instância única; não substitui armazenamento durável compartilhado em várias instâncias. Mantenha o processo do bot ativo.

O bot consulta anúncios, denúncias e punições pela Central, registra anúncios e punições com os corpos documentados e executa `POST /publish-due` a cada cinco minutos. Consulte [`docs/control-api.md`](docs/control-api.md) para os limites do contrato e o comportamento em caso de falha.

## Segurança e privacidade

- Cada ação usa a permissão correspondente do Discord e verifica se o cargo do alvo pode ser gerenciado pelo bot.
- Anúncios e publicações não permitem menções automáticas a `@everyone`, cargos ou usuários.
- O conteúdo de denúncias é encaminhado apenas ao canal configurado para a equipe; esse canal deve ser privado.
- O bot não usa acesso direto ao banco de dados da Central de Controle.
- O conector OAuth do Discord é separado do token do usuário Bot: o OAuth permite ler dados da conta conectada, mas não mantém um bot online.

## Escopo atual

Sistema de tickets e botões de verificação não foram ativados: a solicitação os indicava como opcionais e ainda não há regras de fluxo ou política de verificação definidas. Alertas de atividade são sinais para revisão humana, não punições automáticas. A API documentada não oferece rotas para sincronizar membros/cargos/configurações, receber comandos remotos nem enviar eventos em tempo real; avisos de casos e aprovações usam consultas periódicas. A trava do agendador evita concorrência entre processos que compartilham o mesmo `BOT_DATA_DIR`; várias máquinas com armazenamento separado ainda precisam de idempotência/trava no backend.
