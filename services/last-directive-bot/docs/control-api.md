# Integração com a Central de Controle

O bot usa o endpoint informado para a Central de Controle. A base configurada termina em `/api/bot`; o cliente acrescenta os caminhos abaixo e envia `Authorization: Bearer <CENTRAL_API_TOKEN>`. O token fica somente em Replit Secrets ou em um `.env` local ignorado pelo Git.

## Rotas documentadas

| Método e caminho | Permissão | Uso no contrato |
| --- | --- | --- |
| `GET /ping` | — | Verifica a conexão e informa as permissões do token. |
| `GET /announcements` | `announcements:read` | Lista anúncios; filtros aceitos: `status`, `limit`, `id`. |
| `POST /announcements` | `announcements:write` | Cria um anúncio. Publicar como aprovado também exige `announcements:publish`. |
| `GET /cases` | `cases:read` | Lista denúncias; filtros aceitos: `status`, `limit`. |
| `POST /cases` | `cases:write` | Registra uma denúncia enviada pelo Discord. |
| `POST /punishments` | `punishments:write` | Registra advertência, mute, kick ou ban. |
| `GET /punishments` | `punishments:read` | Lista punições; filtros: `target`, `discord_id`, `type`, `status`, `limit`. |
| `POST /punishments/revoke` | `punishments:write` | Registra a revogação de uma punição ativa. |
| `GET /sync` | `sync:read` | Retorna totais de denúncias, anúncios e punições. |
| `POST /publish-due` | `announcements:publish` | Publica anúncios agendados vencidos e encerra punições expiradas. |

## Comportamento implementado

- `/admin bot-status` consulta `GET /ping` e `GET /sync`, exibindo o estado da conexão, permissões reportadas e totais reconhecidos.
- `/admin central announcements`, `/admin central cases` e `/admin central punishments` permitem consultas administrativas. As respostas mostram apenas campos de resumo conhecidos; detalhes das denúncias não são exibidos.
- `/community announce` cria o anúncio na Central. O painel/API é responsável por publicar o embed; o bot não envia uma segunda cópia.
- `/moderation warn`, `ban`, `kick` e `timeout` registram as punições por `POST /punishments` depois da ação Discord. A permissão `punishments:write` é verificada antes da ação local.
- `/community report` envia o relato ao canal privado e cria o caso na Central por `POST /cases`.
- `/moderation unban` e `untimeout` procuram a punição ativa correspondente por ID Discord e tipo, executam a reversão no Discord e chamam `POST /punishments/revoke` quando há um registro correspondente.
- Banimentos, expulsões e mudanças de timeout feitos fora dos comandos do bot são detectados pelos eventos do Discord e registrados/revogados na Central quando as credenciais e escopos permitem. `View Audit Log` melhora a identificação de responsável e motivo; sem ela o bot usa uma identificação genérica da equipe.
- A cada ciclo, o bot consulta casos pendentes e anúncios em revisão e avisa o canal de moderação configurado. IDs já notificados ficam no armazenamento local para evitar avisos repetidos.
- Anúncio aprovado (inclusive o status padrão) exige `announcements:write` e `announcements:publish`; rascunho e em revisão exigem somente `announcements:write`.
- Durações enviadas à Central são minutos inteiros. `/moderation timeout` rejeita segundos ou frações de minuto para não registrar duração diferente da aplicada no Discord.
- O comando `inspect-api` consulta as cinco rotas de leitura e imprime somente a estrutura dos campos, sem valores dos registros.
- Os filtros aceitos são limitados por rota: anúncios aceitam `status`, `limit` e `id`; denúncias aceitam `status` e `limit`; punições não enviam filtros.
- `POST /publish-due` é chamado a cada cinco minutos após a inicialização. Chamadas com erro de rede ou HTTP 429 recebem até duas novas tentativas com espera progressiva. Uma trava em `BOT_DATA_DIR` impede sobreposição entre processos que compartilham esse diretório.
- O cliente limita todas as chamadas a no máximo 90 requisições em qualquer janela de 60 segundos, conta falhas e não imprime o token nem o conteúdo integral recebido.
- Toda auditoria local gerada pelo bot registra `source: discord`.

## Contratos de escrita

`POST /announcements` recebe `title`, `category` e `body`; `channel`, `status` e `responsible` são opcionais. Sem `status`, a Central usa `aprovado`, que também requer `announcements:publish`. Se não houver canal configurado, a Central salva o anúncio com `published: false`; o bot informa que ele não foi publicado.

`POST /punishments` recebe `target`, `type`, `reason` e `moderator`; `discord_id`, `duration_minutes`, `evidence` e `case_id` são opcionais. Os tipos aceitos são `advertencia`, `mute`, `kick` e `ban`. A duração, quando enviada, é um número inteiro de minutos de pelo menos 1; omitida ou `null`, a punição é permanente. Evidências aceitam somente links HTTPS de até 300 caracteres. Kick sempre é registrado como cumprido.

As respostas de gravação precisam conter `ok: true` e o registro correspondente. Respostas de erro HTTP são tratadas sem imprimir o corpo recebido; a aplicação pode mostrar apenas o código seguro do erro. Falha no POST de punição após a ação Discord gera aviso explícito para não repetir a ação.

Anúncios incluem `published_at` e `discord_channel_id`; punições podem incluir `revoked_by`, `revoked_at` e `source` (`discord` ou `painel`). Esses campos são considerados nas consultas de resumo quando presentes.

O painel pode publicar anúncios e executar reversões diretamente no Discord; eventos de banimento, expulsão e timeout são observados pelo bot e sincronizados quando possível. O contrato enviado ainda não define rotas de sincronização de membros/cargos/configuração, comandos remotos nem notificações em tempo real. Os avisos de casos e anúncios pendentes usam consultas periódicas. A trava de publicação protege processos no mesmo armazenamento compartilhado; instâncias em hosts com discos separados ainda dependem de idempotência/trava no backend.

## Configuração

Variáveis obrigatórias:

- `DISCORD_TOKEN` — token da aplicação Discord. O nome antigo `DISCORD_BOT_TOKEN` continua aceito.
- `CENTRAL_API_URL=https://last-directive-hub.base44.app/api/bot` (ou outra base válida fornecida pela equipe do backend).
- `CENTRAL_API_TOKEN` como segredo, nunca em código versionado. O bot aceita o token puro ou com o prefixo `Bearer `.

Variáveis opcionais:

- `DISCORD_GUILD_ID` — registra comandos imediatamente em um servidor de teste.
- `ANNOUNCEMENTS_CHANNEL` — canal padrão de anúncios; `/admin config channel` pode substituí-lo no servidor.
- `MODERATION_CHANNEL` — canal padrão de denúncias/moderação; `/admin config channel` pode substituí-lo.

## Permissões

O usuário do bot precisa de `Send Messages` e `Embed Links` nos canais usados para anúncios e denúncias/moderação. Os comandos Discord de banimento/desbanimento exigem `Ban Members`; kick exige `Kick Members`; timeout e remoção de timeout exigem `Moderate Members`. O bot verifica essas permissões antes de executar as ações locais correspondentes. O painel, que envia diretamente com a credencial Discord configurada nele, também precisa das permissões necessárias.

O token da API Central precisa dos escopos `announcements:read`, `announcements:write`, `announcements:publish`, `punishments:read`, `punishments:write`, `cases:read`, `cases:write` e `sync:read`.

Para testar a conectividade e inspecionar somente o formato das respostas de leitura:

```sh
pnpm --filter @workspace/last-directive-bot run inspect-api
```

O comando imprime status e nomes/tipos de campos, não valores dos registros.
