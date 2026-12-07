# Sistema de agendamento para barbearias

Protótipo de um sistema que o João vai **vender para barbearias**. O primeiro cliente é a **Santiago Barbearia** (Arapoti, PR). Não é multi-tenant: é um **modelo replicado por contratante**. Cada cliente recebe uma cópia própria, em que só mudam a identidade visual, os textos e os contatos. As funcionalidades são as mesmas para todos.

Responda ao usuário em português do Brasil, num tom direto e informal.

## Como rodar

O front fala com um backend Django + PostgreSQL pela API em `/api/`. O caminho até o sistema no ar e o andamento estão no `PLANO.md`.

```bash
podman start agenda-postgres          # PostgreSQL 16 local, num container
uv run python manage.py runserver
```

- `http://127.0.0.1:8000/agendar`: área do cliente para marcar horário
- `http://127.0.0.1:8000/loja`: vitrine de produtos
- `http://127.0.0.1:8000/barbeiros`: painel dos barbeiros
- `http://127.0.0.1:8000/privacidade`: política de privacidade (pública)
- `http://127.0.0.1:8000/admin/`: admin do Django (só do João)

Em produção: `https://santiago.arsystems.com.br` (veja **No ar**, mais abaixo).

O front é HTML, CSS e JavaScript puro, com módulos ES, sem build, e fica em `web/`. O backend é Python 3.12 (preso pelo `uv`, igual à VPS) com Django e PostgreSQL. Senhas e banco vêm do `.env` (modelo em `.env.exemplo`), que nunca vai para o Git.

No computador (`DJANGO_DEBUG=1`), o Django entrega as páginas e qualquer arquivo de `web/` com extensão, inclusive os de `web/imagens/`. Na VPS, quem entrega `web/` é o Caddy.

## Regras de navegação

- `/agendar`, `/loja` e `/privacidade` são públicas. Agendar e loja linkam uma para a outra, e as três têm o link da política no rodapé.
- `/barbeiros` é a área administrativa. Ela linka para as páginas públicas, mas **nenhuma página pública pode linkar para o painel**. O painel tem `noindex` (meta e cabeçalho `X-Robots-Tag`).
- **Login**: o painel exige login (usuário do Django ligado ao barbeiro em `Profissional.usuario`, criado pelo admin). Sem login, o `/barbeiros` mostra a tela de entrar (`#entrar`, com `body[data-entrar]` escondendo abas e painel), e o `barbeiros.js` só continua depois que o login dá certo (`await carregarPainel()` no topo do módulo). "Sair" fica no rodapé. **Todos os barbeiros podem alterar tudo** (decisão do João); a única restrição é o valor: cada um vê só o dos próprios atendimentos.

## Arquivos

Os arquivos do front abaixo ficam em `web/`.

| Arquivo | Papel |
| --- | --- |
| `config.js` | **Textos e contatos do cliente**: nome, slogan, endereço, link do Google Maps, WhatsApp, Instagram, a foto provisória de cada profissional (vale enquanto não houver uma enviada; nome e descrição vêm do servidor, que substitui `config.profissionais` ao carregar) e os parâmetros da agenda (os mesmos de `AGENDA` no `settings.py`) |
| `tema.css` | **Identidade visual por cliente**: fontes, cores (tokens `--cor-*`, incluindo a cor de cada símbolo de serviço), imagens (`--imagem-*`) e cores do xadrez |
| `imagens/` | Imagens do cliente: `capa.jpg` (capa do agendamento), `loja.jpg` (topo da loja), `logo.webp` (logo completo, na capa do `/agendar`; o nome vai num `<h1>` só para leitores de tela), `emblema.webp` (o selo redondo do logo, no topo e no login do painel), `arabesco.svg` (ornamento) e o retrato de cada profissional (hoje `santiago.svg` e `damigo.svg`, silhuetas provisórias até chegarem as fotos) |
| `agenda.js` | Regras de agenda, em **funções puras**: datas, recorrência, disponibilidade, escolha de profissional e conflitos |
| `dados.js` | **Camada de dados**: as chamadas à API (`fetch` com o cabeçalho de CSRF). Toda função devolve uma Promise de `{ ok: true, ... }` ou `{ ok: false, erro, status }` e nunca lança erro (sem internet também vira `{ ok: false }`). `aoMudar(buscar, callback)` confere a cada 30 s e quando a aba volta a aparecer |
| `ui.js` | Peças de interface compartilhadas: `el()`, ícones SVG, `preencherMarca()`, máscara de telefone, links de WhatsApp e Google Maps, aviso flutuante e confirmação com dois toques |
| `base.css` | Base comum: reset, cabeçalho, botões, campos, chips, folha (`<dialog>`) e ornamentos (`.filete`, `.faixa`, `.arabescos`, `.xadrez`, `.capitone`) |
| `agendar.*`, `loja.*`, `barbeiros.*`, `privacidade.*` | HTML, CSS e JS de cada página. O texto da política (`privacidade.html`) fala do prazo de guarda: mudou `LGPD_GUARDA_DIAS`, mude o texto |
| `relatorios.js`, `relatorios.css` | Aba Relatórios do painel: filtros, indicadores, agrupamento, tabela, CSV e a versão impressa (PDF) |
| `exemplo.js` | Gerador de dados de exemplo (botão "Gerar dados de exemplo" no rodapé do painel, só com `DJANGO_DEBUG=1`; os serviços são achados pelo símbolo, porque os ids vêm do banco): 150 atendimentos em agosto, 150 em setembro e 100 em outubro do ano atual, com 4 séries recorrentes, e a **semana atual lotada** (todo horário livre de cada profissional ganha um atendimento que caiba no espaço). Respeita as regras da agenda e é determinístico (semente fixa). As metas ficam em `METAS` |
| `graficos.js` | Gráficos em SVG puro (colunas, barras, linha e rosca), com dica no mouse, toque e teclado |
| `referencias/` | Material de referência da Santiago (logo, posts e fotos do salão). Não é servido nem usado pelo sistema |

Backend, na raiz:

| Arquivo | Papel |
| --- | --- |
| `arsystems/` | Projeto Django: `settings.py` (lê o `.env`) e `urls.py` (páginas, admin e, no computador, os arquivos de `web/`) |
| `barbearia/` | O app: `models.py` (tabelas, com `CheckConstraint` garantindo as regras no banco), `admin.py` e `views.py` |
| `barbearia/agenda.py` | **As regras da agenda em Python** (tradução do `agenda.js`), em funções puras sobre um `Estado` montado por `carregar_estado()`. É o servidor que decide; o `agenda.js` só desenha o painel. **Mudou uma regra num, mude no outro** |
| `barbearia/dados.py` | **Validação e gravação**, com as mensagens que aparecem na tela. Recusa com `Recusado("mensagem")`. Tempo do atendimento: `ler_duracao` (5 em 5 até 240, os limites do serviço); valor: `ler_preco_do_atendimento` (0 vale, para cortesia). Marcar horário trava as linhas dos profissionais (`select_for_update`) antes de conferir a agenda: é a trava contra reserva dupla. `{ simular }` aplica a mudança numa transação, devolve os conflitos novos e desfaz. A foto do produto chega em data URL, é conferida pelo Pillow e vira arquivo em `midia/` |
| `barbearia/api.py`, `barbearia/urls.py` | **API JSON** em `/api/`. Respostas `{ ok: true, ... }` ou `{ ok: false, erro }` (status 400; falha de CSRF também responde assim, com 403) e campos em camelCase como no front. `/api/publico/` (vitrine, horários e agendar) nunca devolve dado de outros clientes. `/api/painel/` devolve o estado inteiro e recebe as alterações. `painel/exemplo` e `painel/dados-de-teste` só existem com `DJANGO_DEBUG=1`. Login por `painel/entrar` e `painel/sair`. `painel/eu` diz quem está logado (401 sem login). Sem login, o painel responde 401; usuário sem barbeiro ativo, 403. 5 senhas erradas seguidas bloqueiam o usuário por 15 minutos. No estado, o `preco` dos atendimentos dos colegas vem `null`; o superusuário (o João, no suporte) vê tudo. Os POST, PUT e DELETE precisam do cabeçalho `X-CSRFToken` (cookie `csrftoken`, entregue pela vitrine e pelo estado) |
| `barbearia/management/commands/atualizar_valores_das_series.py` | Põe o preço e a duração atuais dos serviços nas próximas datas das séries já marcadas (sem `--aplicar`, só lista) |
| `barbearia/management/commands/anonimizar_antigos.py` | LGPD: tira nome e WhatsApp de quem não tem atendimento há mais de `LGPD_GUARDA_DIAS` (730 dias, no `settings.py`). Conta pelo cliente (telefone), não pelo atendimento, e série sem fim nunca vence. Na VPS, roda todo dia |
| `barbearia/tests/` | Testes automáticos (`uv run python manage.py test barbearia`). O "agora" dos testes é fixo (segunda, 02/11/2026, 10h) |
| `clientes/<slug>/dados_iniciais.json` | Dados iniciais de cada barbearia (profissionais, expedientes, serviços e produtos), carregados com `manage.py loaddata` |
| `pyproject.toml`, `uv.lock`, `.python-version` | Dependências e versão do Python, gerenciadas pelo `uv` |
| `video/` | Vídeo de lançamento (9:16). `cenas.html` (30 s, com porta, salão e os 10 anos) e `cenas_curto.html` (15 s: logo com o recado e a demonstração do agendamento, mais lenta) desenham cada quadro em função do tempo (`quadro(t)`); `gravar_agendar.py` grava a tela real do `/agendar` (precisa de um Django com banco de rascunho na 8001); `renderizar.py` tira os prints no Brave headless e monta o MP4 com o `ffmpeg` (`--cenas cenas_curto.html --nome lancamento_15s` para a curta; a trilha atual é a Good News instrumental com `--inicio 2:14`); `musica_provisoria.py` sintetiza a trilha provisória. Saída em `video/saida/` (fora do Git, junto com `video/gravacao/`). Fotos e vídeos do salão ainda são provisórios |
| `deploy/` | Scripts da VPS (veja **No ar**): `preparar_servidor.sh`, `novo_cliente.sh`, `atualizar.sh`, `manage.sh`, `backup.sh`, o modelo do site no Caddy (`cliente.caddy`) e os modelos do systemd (`systemd/*@.service` e `*@.timer`, em que `%i` é o slug) |

As páginas preenchem nome, endereço e contatos a partir do `config.js` (`data-marca="chave"`, `data-link="whatsapp|instagram|mapa"`). O endereço abre o Google Maps: usa `config.mapa` se preenchido, senão busca pelo endereço. O texto escrito no HTML é só um valor provisório.

## Replicar para um novo cliente

1. Editar `config.js`: textos, contatos e a foto provisória de cada profissional. Trocar o `slug`.
2. Editar `tema.css`: fontes, cores e caminhos das imagens.
3. Trocar os arquivos de `imagens/`, o `favicon.png` (96px) e o `apple-touch-icon.png` (180px). Mudou a proporção do `logo.webp`? Ajuste `--logo-proporcao` no `tema.css`. O logo da Santiago saiu do PDF do Illustrator dela (vetor → PNG/WebP), em 840px de largura.
4. Ajustar o `<meta name="theme-color">` dos três HTML para a cor de fundo do tema.
5. Criar `clientes/<slug>/dados_iniciais.json` com profissionais, expedientes, serviços e produtos.

Não espalhe dado de cliente pelo código: o que for específico de uma barbearia vai para `config.js`, `tema.css` ou `clientes/<slug>/`.

## Funcionalidades

**Cliente (`/agendar`)**
- Fluxo em 4 etapas: serviços (vários, somando preço e duração; começa sem nenhum marcado), profissional ("Sem preferência" ou um barbeiro), dia e horário (horários a cada 15 min e também no fim de cada atendimento do dia, para não sobrar buraco depois de um serviço de 20 min) e dados (nome e WhatsApp com máscara).
- **Dias**: a faixa mostra os próximos 15 dias (`config.agenda.diasNaLista`) e, no lugar do 16º, "Ver mais datas", que abre um calendário (`#calendario`, mês a mês, de segunda a domingo) até 90 dias (`diasParaAgendar`, igual a `dias_para_agendar` no `settings.py`). O calendário só busca os 90 dias quando é aberto (`horariosDisponiveis({ dias })`); se não houver nada livre nos 15, busca sozinho. Dia escolhido no calendário aparece no lugar do botão "Ver mais datas". Com mouse (`hover: hover` e `pointer: fine`), a faixa ganha setas dos lados (`.faixa-dias__seta`, `data-rolar`) e os dias ganham largura para caberem inteiros entre elas: 7, ou 5 se a faixa tiver menos de 580px (`--dias-visiveis`, container query). Cada clique anda uma página de dias, as setas ficam desativadas nas pontas e somem se tudo couber (`data-cabe`); no toque não aparecem. O Brave headless se declara `pointer: none`: para testar, troque a condição por `all` no CSS interceptado.
- **Serviço complementar** (`complementar` no `Servico`, ex.: pezinho, sobrancelha): no `/agendar` fica escondido em "Quer completar?" até o cliente escolher um serviço comum, e sai da escolha se ele desmarcar o último comum. O servidor recusa atendimento só com complementares, **também no painel** (decisão do João), e sempre sobra pelo menos um serviço comum (não deixa marcar o último como complementar nem removê-lo). Sem serviço escolhido, os horários usam o comum mais curto.
- **Pausa = horário só do painel** (pedido do Santiago, 22/11/2026: "só eu e o Damigo agendamos nesses horários"): a pausa do expediente fecha só o site. O `/agendar` não mostra horário que pegue a pausa e a rota pública recusa (`na_pausa` + `pelo_site=True` em `escolher_profissional`); pelo painel, os barbeiros marcam, reagendam e ajustam nela como num horário livre, sem alerta de conflito. No quadro, a pausa aparece como `.quadro__pausa` ("Pausa · só painel", tracejada e com `pointer-events: none`, para o toque abrir o novo atendimento). Para ninguém marcar mesmo, use ausência ou bloqueio. Na ocupação dos relatórios, a pausa continua fora do tempo disponível.
- **Horário sequencial (fila)**: período opcional em cada dia do expediente de cada barbeiro ("Sequencial das" e "até", em Horários → Expediente; `fila_inicio` e `fila_fim` no `Expediente`, dentro do expediente). Nesse período, o `/agendar` mostra só o **primeiro horário livre** dele (`primeiro_livre`), e o servidor recusa outro horário pela rota pública; fora do período, todos os horários livres aparecem. Com o barbeiro escolhido, a rota de horários manda o período do dia (`sequencial`) e a página avisa acima dos horários. Em "Sem preferência", junta o primeiro horário de quem está no período com todos os horários de quem não está. O painel continua marcando em qualquer horário livre.
- A página recebe só a vitrine (serviços, profissionais e produtos). **Os horários livres vêm prontos do servidor** (`horariosDisponiveis`), sem dado de quem já marcou, e são conferidos de novo a cada minuto. O botão de confirmar trava enquanto o servidor responde.
- **Profissional com foto**: cada barbeiro é um cartão (`.profissional`) com retrato redondo, nome e `descricao`, vindos do servidor (a foto cai na do `config.js` enquanto não houver uma enviada). Sem foto, aparece a inicial (`retrato--inicial`). "Sem preferência" mostra os retratos de todos, encavalados. Com 4 barbeiros ou mais, a fileira rola para o lado. O retrato pequeno (`retrato--mini`) aparece também no resumo e na confirmação. Fotos: quadradas, rosto centralizado, 400×400px basta.
- O cliente marca **um atendimento por vez**. Repetição só pelo painel (decisão da barbearia): a rota pública do servidor ignora a repetição.
- O agendamento é **confirmado na hora**: não há etapa de aprovar ou recusar.
- No celular, uma barra fixa embaixo mostra o valor e o próximo passo. No computador, o resumo fica num cartão lateral fixo.
- **Confirmou, vai para o WhatsApp** (pedido da barbearia): 0,8 s depois de a confirmação aparecer (`ATRASO_PARA_O_WHATSAPP`), a página leva o cliente, **na mesma aba** (`location.assign`; uma aba nova cairia no bloqueio de popup, porque já passou a resposta do servidor), ao WhatsApp da barbearia com a `mensagemDeConfirmacao` pronta. A confirmação fica guardada em `sessionStorage` por 2 h (`guardarConfirmacao`): na volta do WhatsApp o navegador costuma recarregar a página, e ela reaparece sem redirecionar de novo, para o cliente não achar que não marcou. "Marcar outro horário" esquece a confirmação.
- A tela de confirmação tem "Marcar outro horário", "Falar com a barbearia" (WhatsApp) e "Adicionar à minha agenda". Junto, sobe um popup (`#lembrete`) com "Confirmar no WhatsApp", que abre a conversa com a barbearia já com a mensagem de confirmação (serviço, dia, profissional e nome, `mensagemDeConfirmacao`), e também "Adicionar à minha agenda". Some sozinho em 30 s (`DURACAO_DO_LEMBRETE`, com a barra de tempo embaixo), no X, no Esc ou ao tocar no link do WhatsApp.
- **Adicionar à minha agenda** (`[data-agenda]`, link de `linkDaAgenda` em `dados.js`): aponta para `/api/publico/agenda.ics`, que devolve um evento com **lembrete 24 h antes** (`VALARM`, `TRIGGER:-PT24H`). É link comum, sem `download` nem nova aba: assim o Safari do iPhone abre direto no Calendário. A rota não lê o banco: só monta o arquivo com o que a página manda (título e local do `config.js`, dia, hora e duração) e converte a hora do fuso da barbearia para UTC.

**Loja (`/loja`)**
- Mostra os produtos cadastrados no painel, com foto, descrição e preço. Não vende online.
- O botão "Perguntar" abre o WhatsApp da barbearia com o nome do produto.

**Painel (`/barbeiros`)**: abas embaixo no celular e no topo no computador, navegadas por `#hash`.
- **Agenda**: no computador, semana de segunda a domingo em colunas (estilo kanban), com as horas na esquerda. **No celular (abaixo de 900px) é sempre um dia só**, com uma coluna por profissional (ou uma, com o filtro), cabeçalho com o nome, a quantidade e o valor, e a faixa `.dias` com os 7 dias da semana para trocar de dia (com quantos atendimentos cada um tem). Deslizar o dedo no quadro anda de dia. `colunasDoQuadro()` monta as colunas (`{ data, ids }`) das duas visões, e `visao.dia` guarda o dia escolhido (a semana sai dele). **O quadro cabe inteiro na tela, sem rolagem própria**: `ajustarEscala()` calcula `--px-min` (pixels por minuto) pelo espaço que sobra, com mínimo de 0,72 no celular e 1 no computador (abaixo disso a página rola um pouco). Coluna sem expediente ocupa só a largura do cabeçalho (`max-content`), a não ser que todas estejam fechadas.
  - **Faixa de opções** (`.agenda__faixa`, acima do quadro, numa linha só no computador): `˅ Out 2026` abre o mini calendário (no computador cada linha é uma semana; no celular cada dia é um botão; ponto vermelho nos dias com conflito), depois "Hoje" e as setas (com o calendário fechado andam de dia no celular e de semana no computador; aberto, andam de mês). Ao lado, o seletor deslizante de **qual agenda está aberta** (`.seletor`, `role="radiogroup"`: Santiago, Damigo, com a cor de cada um, sem "Todos"; aceita toque, arrasto e as setas do teclado). Por último, o botão com o total da semana (no celular, do dia) de quem está aberto, que abre a lista dos atendimentos por dia; tocar num item abre o detalhe. Calendário e lista são `.suspenso`: abrem por cima do quadro (não mudam a escala), um de cada vez, e fecham com Esc ou clique fora.
  - **Agenda aberta e colegas recolhidos** (pedido da barbearia): cada dia tem uma coluna por profissional. A de quem está aberto (`visao.aberto`, começa com quem entrou; o administrador começa com o primeiro) é larga; a dos colegas é uma faixa estreita (`quadro__coluna--recolhida`, largura `--coluna-recolhida`: 60px no celular, 22px no computador), com os atendimentos como barras na cor do colega (`barraDoAtendimento`, sem texto), sem rótulos de pausa ou folga. Tocar na faixa (ou, no celular, no nome dela no cabeçalho, que é um botão) abre a agenda dele e recolhe a sua; as colunas não mudam de lugar. No computador o cabeçalho do dia cobre as colunas dele (`grid-column: span`) e mostra a quantidade e o valor só de quem está aberto; dia em que ninguém trabalha vira uma coluna só (`fechada`). Contagens da faixa de dias, lista da semana e pontos de conflito também são de quem está aberto. A faixa estreita não marca horário: para marcar para o colega, abra a agenda dele.
  - A legenda dos símbolos fica numa coluna estreita à esquerda do quadro no computador e embaixo dele no celular. Não há botão de novo atendimento: marca-se tocando num horário livre.
  - Atendimento = bloco com o **nome inteiro** do cliente (pedido da barbearia: o sobrenome diferencia clientes de mesmo nome) e símbolos: repetição, o ícone de cada serviço e alerta de conflito. O nome quebra em até duas linhas: no computador quando o bloco tem 58px ou mais (`bloco--alto`); no celular sempre que o bloco não é `--curto`/`--mini`, com os símbolos ao lado. Se o horário não couber embaixo, sai (`bloco--apertado`, medido no `ajustarEscala()`); continua na dica do mouse e no detalhe. Atendimentos no mesmo horário dividem a coluna lado a lado.
  - Trechos sem atendimento (fora do expediente, folga, ausência, bloqueio) ficam hachurados, com o motivo (só na coluna aberta). Dia em que ninguém trabalha vira coluna estreita. Linha vermelha marca a hora atual.
  - Tocar num horário livre abre a janela de novo atendimento (`#janelaNovo`, uma `.folha`) com dia, hora e profissional da coluna.
  - Tocar num atendimento abre uma folha com os detalhes, o lembrete pronto no WhatsApp (sem número cadastrado, no lugar dele vem "Adicionar número", que grava o WhatsApp em todas as datas da série por `PUT painel/agendamentos/<id>/telefone`), "Reagendar" (`painelReagendar`: profissional, dia e horário livre; numa série, chips "Só este dia" e "Toda a série", com prévia de quantos atendimentos vão e quais datas ficam de fora; os horários saem de `estadoSemOcorrencia`, para o atendimento não esbarrar nele mesmo), **"Ajustar tempo e valor"** (`painelAjuste`, `POST painel/agendamentos/<id>/ajustar` com `data`, `duracao`, `preco` e `escopo`; numa série, "Só este dia" vira exceção + avulso e "Toda a série" usa o `_mover_serie` no próprio dia; vale também para o que já passou, para acertar o valor cobrado; mais tempo só passa se couber em todas as datas futuras, senão recusa dizendo onde não cabe), "Tornar recorrente" (só em avulsos, de qualquer data), "cancelar só este dia" e "encerrar repetição a partir deste dia".
- **Novo atendimento** (janela aberta pelo horário livre do quadro, não é mais aba nem botão): agendamento manual, com **WhatsApp opcional** (só no painel; pelo site é obrigatório), com repetição opcional (semanal, quinzenal, a cada 3 semanas ou mensal, com 2 a 52 atendimentos ou **sem data para terminar**). O seletor mostra só horários livres no dia escolhido; o resumo avisa as datas da série que vão ficar de fora. Complementares ficam travados até um serviço comum ser marcado (`travarComplementaresNovo`). **Tempo e valor** (pedido do Santiago: cliente que demora mais ou menos, e encaixar antes de uma pausa): começam com a soma dos serviços e seguem ela até o barbeiro mexer (`ajusteNovo`); aí aparece "Os serviços somam…" com "Usar a soma". Só vai para o servidor o que foi mexido (`duracao`/`preco` null = soma). Os horários livres usam o tempo escolhido, e o horário tocado no quadro continua preferido até ele escolher outro (diminuir o tempo faz ele voltar à lista). Pelo site vale sempre a soma. Blocos baixos ganham `bloco--curto` (sem horário) ou `bloco--mini` (uma linha só). Na visão do dia o bloco mostra o nome inteiro do cliente.
- **Horários**: expediente individual de cada profissional por dia da semana (início, fim, pausa e horário sequencial), **perfil no agendamento** (nome, descrição e foto; a foto é cortada quadrada em 400px antes de enviar, com `reduzirFoto(arquivo, 400, { quadrada: true })`), folgas e ausências por profissional, feriados e bloqueios da barbearia toda. Incluir ou tirar barbeiro e criar o login dele é pelo admin. Os quatro cartões recolhem (`<details class="cartao cartao--recolhivel">`, seta à direita do título) e começam fechados.
- **Serviços**: cadastrar, editar e remover (nome, preço, complementar, duração de 5 em 5 min até 240, com o seletor mostrando em horas a partir de 60, como "1h15 (75 min)", e símbolo na agenda, de `ICONES_DE_SERVICO` em `dados.js`). Cada símbolo tem uma cor própria (tokens `--cor-icone-*` no `tema.css`, aplicados pela classe `icone-servico--<nome>`), para reconhecer o serviço só pela cor. Os serviços ficam no banco; os iniciais vêm do `dados_iniciais.json`. Remover só marca `removido: true` (e apaga a edição programada), para os atendimentos antigos continuarem com o nome, e o último serviço não pode ser removido.
  - **Mudar preço ou duração**: o agendamento guarda `preco` e `duracao`, então **avulso já marcado não muda**. **Séries recorrentes mudam das próximas datas em diante** (decisão de 17/11/2026): `_reprecificar_series` (em `barbearia/dados.py`) divide a série no primeiro dia afetado que ainda não começou (`_pedaco_a_partir`, que usa o `_mover_serie`) e soma a **diferença** ao pedaço (assim tempo e valor ajustados à mão continuam ajustados). O que já passou fica como estava, para os relatórios.
  - **Programar edição** (só na edição de um serviço existente; alternador `programar` + campo `aPartirDe`, a partir de amanhã, até 2 anos): o preço e a duração novos ficam em `EdicaoProgramada` (uma por serviço; programar de novo substitui) e valem a partir do dia, no `/agendar`, no painel e nas séries já marcadas (divididas na hora em que se programa). Nome, símbolo e complementar mudam na hora. Os valores de um dia saem de `valores_do_servico`/`somar_servicos` (Python) e `valoresDoServico`/`somarServicos(estado, ids, data)` (JS); a vitrine e o estado mandam `programada: { aPartirDe, preco, duracao }` em cada serviço, e a rota de horários usa a duração de cada dia. Série criada, tornada recorrente ou reagendada depois também segue a edição (`seguir_programadas`). No dia, `aplicar_programadas_vencidas` (chamada pela vitrine e pelo estado) passa a edição para o próprio serviço. "Cancelar programação" (`DELETE painel/servicos/<id>/programada`) devolve as séries aos valores de antes; avulso marcado pelo site com o valor novo fica com ele. A lista mostra a edição pendente embaixo do serviço, e o `/agendar` avisa no cartão ("A partir de 08/12: R$ 40,00 · 45 min").
  - Antes de salvar uma edição, o painel simula (`simular: true`) e mostra quem fica em conflito, **incluindo clientes que passam a se encavalar** (`encavalados_futuros`, só nessa simulação), com "Salvar mesmo assim".
  - Correção pontual: `manage.py atualizar_valores_das_series` lista as séries cujo valor difere da soma atual dos serviços; com `--aplicar` (ou `--ids 12,15`) põe a soma atual das próximas datas em diante. Atenção: tempo e valor ajustados à mão também viram a soma.
- **Produtos**: cadastrar, **editar** (reaproveita o formulário) e remover. A foto é reduzida para 900px em JPEG antes de salvar.
- **Relatórios**: funciona como um painel de BI. Filtros numa faixa só no topo (período com atalhos ou datas, profissional, serviço, origem e tipo); indicadores (faturamento, atendimentos, ticket médio, clientes e ocupação da agenda) com variação contra o período anterior; um gráfico em que o barbeiro escolhe o que mostrar (faturamento, atendimentos, horas ou ticket), como agrupar (dia, semana, mês, dia da semana, horário, profissional, serviço, origem, tipo ou cliente) e o tipo (colunas, barras, linha, rosca ou só tabela); e a tabela com os mesmos números, sempre visível.
  - Os números saem das ocorrências no período (repetições abertas dia a dia, `atendimentosDoDia`). Atendimento com vários serviços conta em cada um, com valor e tempo divididos na proporção do preço e da duração dos serviços.
  - Linha só para agrupamentos de tempo; rosca só para categorias com soma (não para ticket nem cliente), com no máximo 5 fatias com cor própria + "Outros". No gráfico, clientes viram os 9 maiores + "Outros"; a tabela traz todos.
  - **CSV**: os atendimentos filtrados, um por linha, no padrão do Excel em português (`;`, vírgula decimal, BOM). Nome começando com `= + - @` ganha um apóstrofo para não virar fórmula.
  - **PDF**: `window.print()` (o barbeiro escolhe "Salvar como PDF"). O `@media print` do `relatorios.css` mostra só o relatório, com cabeçalho da barbearia e filtros; as cores de papel ficam no `@media print` do `tema.css`.
- **Valores**: o servidor manda `preco: null` nos atendimentos dos colegas, e só quem faz o atendimento (ou o administrador) pode pôr ou mudar o valor dele (`ve_valor`; no front, `podeMudarValor` esconde o campo). O tempo qualquer barbeiro muda. A agenda soma só os próprios (`somaDosValores` e `temValor`): cabeçalho, lista e detalhe não mostram valor de colega. O relatório fica travado em quem está logado (`barbeiroTravado()`), sem o filtro e sem o agrupamento por profissional; o administrador vê tudo.
- O painel atualiza sozinho quando outro aparelho muda os dados (`aoMudar`, a cada 30 s e ao voltar para a aba). Cada envio de formulário trava o botão enquanto o servidor responde (`enviando()`), e a resposta passa por `resultado()`, que mostra o erro ou recarrega o estado.

**LGPD**
- Base legal do agendamento: execução do serviço pedido pelo cliente (art. 7º, V). Por isso **não há caixinha de consentimento** (decisão do João): o `/agendar` mostra um aviso com link para a `/privacidade` logo acima da confirmação.
- A barbearia é a controladora; a AR Systems (o João) é a operadora.
- Pedido de apagar: no admin, em Agendamentos, busque o cliente, marque um atendimento dele e rode a ação "LGPD: apagar nome e WhatsApp destes clientes" (`anonimizar_cliente`). Cliente marcado sem WhatsApp é achado pelo nome (`chave_do_cliente`), o mesmo critério do prazo de guarda e da contagem de clientes nos relatórios. Troca nome e telefone por "Cliente removido" e `0000000000` em todos os atendimentos dele, apaga os futuros e encerra as séries. Os números dos relatórios ficam.
- Prazo de guarda: **2 anos sem atendimento** (decisão do João), pelo comando `anonimizar_antigos`.

## Regras de negócio (em `agenda.js` e `barbearia/agenda.py`)

Os nomes em Python são os mesmos em `snake_case` (`profissionalLivre` → `profissional_livre`). Lá, horas são minutos (int), datas são `date`, e o "agora" vem no `Estado`.

- **Disponibilidade** (`profissionalLivre`): o horário cabe no expediente do dia, não está no passado e não bate com bloqueio, ausência ou outro atendimento. `motivoIndisponivel` devolve o motivo sem considerar outros clientes.
- **Sem preferência** (`escolherProfissional`): entre os livres no primeiro dia, escolhe o que tem menos datas puladas na série e, depois, menos atendimentos nesse dia.
- **Datas puladas** (`datasIndisponiveis`, decisão do João): ao criar uma série (novo atendimento, "Tornar recorrente" ou reagendar a série), só o primeiro dia precisa estar livre. Cada outra data em que o profissional não pode atender (folga, ausência, bloqueio, feriado ou horário já ocupado) vira exceção, e a resposta da API traz `puladas: [{ data, motivo }]`, que o painel mostra no aviso ("Ficou de fora: 01/12 (profissional ausente)") e já antes de salvar, na prévia. A série **não** ganha datas a mais para compensar. Folga ou ausência cadastrada **depois** continua como antes: a ocorrência fica com o alerta de conflito. Por isso os horários livres do formulário consideram só o dia escolhido.
- **Pausa e fila** (só em Python, porque valem só para o site: `na_pausa`, `na_fila`, `primeiro_livre` e o `pelo_site=True` de `escolher_profissional` e `horarios_livres`). A pausa não é motivo de indisponibilidade (`motivoIndisponivel`): ela só fecha o site. No JS, `naPausa` serve para desenhar o quadro, o gerador de exemplo e a ocupação dos relatórios.
- **Fila**: horário que começa dentro do período sequencial do expediente só serve, pela rota pública, se for o primeiro livre desse período (a grade a partir do início do período e o fim de cada atendimento dele, depois de agora).
- **Recorrência**: o agendamento guarda a regra (`repeticao: { frequencia, vezes }`) e não as datas. `ocorreEm(agendamento, data)` calcula se ele cai num dia, considerando `excecoes` (dias cancelados) e `ate` (repetição encerrada).
- **Tornar recorrente** (`tornarRecorrente` em `dados.js`): atendimento de hoje ou futuro vira o primeiro da série (com o tempo e o valor dele, ajustados ou não). Se já passou, ele fica como está e nasce um agendamento novo na próxima data da regra (`inicioDaRecorrencia`), com o preço e a duração atuais dos serviços (o ajuste não passa para a série nova). As datas em que o profissional não está livre são puladas; só recusa se não sobrar nenhuma.
- **Reagendar** (`reagendar` em `barbearia/dados.py`, `POST painel/agendamentos/<id>/reagendar` com `data`, `novaData`, `inicio`, `profissionalId` e `escopo`): muda dia, horário e profissional, mantendo cliente, serviços, preço, duração e origem. Avulso muda no próprio registro. Numa série, `escopo: "dia"` cancela aquela data (exceção) e cria um avulso no novo horário; `escopo: "serie"` encerra a série original naquele dia (`ate`) e cria uma nova a partir do novo dia com as ocorrências que faltavam (`_mover_serie`; se for a primeira, muda a própria série). O que já passou fica como está. Os dias cancelados vão para a posição equivalente da série nova (`indice_da_ocorrencia`/`data_da_ocorrencia`). Se sobra só uma ocorrência, vira avulso. O servidor aplica a mudança, confere com `profissional_livre(..., ignorar_id)` e desfaz tudo se o novo horário não estiver livre.
- **A cada 3 semanas** (`trissemanal`): de 21 em 21 dias, como a semanal e a quinzenal.
- **Mensal = mesmo dia da semana do mês** ("toda 3ª terça"). A 5ª ocorrência vira "a última do mês". Decisão do usuário: assim o atendimento nunca cai em dia fechado nem num dia 31 que não existe.
- **Sem data para terminar**: os conflitos de uma nova série são conferidos até `config.agenda.horizonteRecorrenciaDias` (180 dias).
- **Mudança de horário com cliente já marcado**: antes de salvar expediente, ausência ou bloqueio, o painel pede ao servidor para simular a mudança (`{ simular: true }`), que devolve só os conflitos novos. Se alguém for atingido, mostra a lista agrupada por cliente e pede "Salvar mesmo assim". Os atendimentos afetados continuam na agenda, com alerta, para o barbeiro remarcar ou cancelar.

## Formato do estado (`GET /api/painel/estado`)

As tabelas estão em `barbearia/models.py`. O front recebe o estado neste formato, o mesmo do antigo `localStorage`:

```js
{
  hoje, ferramentasDeTeste,                                                  // ferramentasDeTeste = DJANGO_DEBUG
  eu: { usuario, nome, profissionalId, administrador },
  profissionais: [{ id, nome, descricao, foto }],
  agendamentos: [{ id, cliente: { nome, telefone }, servicos: [ids], profissionalId, data, inicio,
                   duracao, preco, repeticao: { frequencia, vezes }, excecoes: [datas], ate, origem, criadoEm }],
                                                                             // preco = null nos atendimentos dos colegas
  ausencias:   [{ id, profissionalId, inicio, fim, horaInicio, horaFim }],  // horas vazias = dia inteiro
  bloqueios:   [{ id, data, motivo, horaInicio, horaFim }],
  expedientes: { [profissionalId]: { 0..6: { inicio, fim, pausaInicio, pausaFim, filaInicio, filaFim } | null } },
  servicos:    [{ id, nome, preco, duracao, icone, complementar, removido?,
                  programada: { aPartirDe, preco, duracao } | null }],      // id em texto
  produtos:    [{ id, nome, preco, descricao, foto }]                        // foto = endereço em /midia/ ou null
}
```

Datas são strings `AAAA-MM-DD` e horas são `HH:MM`. Telefones são guardados só com dígitos (10 ou 11, sem DDI), ou vazios no atendimento marcado pelo painel sem número.

## Convenções de código

- **Nomes em português** (funções, variáveis, classes CSS), seguindo o código existente. Classes CSS no estilo BEM: `bloco__elemento--modificador`.
- Comentários curtos e só onde explicam o porquê.
- **Mobile-first**: a maioria dos usuários abre pelo celular. Alvos de toque com pelo menos 44px, campos com 16px de fonte (evita o zoom do iOS) e `env(safe-area-inset-*)`. Teste também em 360px.
- **Gráficos**: as cores (`--cor-grafico` para uma série, `--cor-grafico-1..6` e `--cor-grafico-outros` para a rosca) foram validadas com o script do dataviz (faixa de luminosidade, daltonismo e contraste) contra `--cor-superficie` e contra o papel. Ao trocar o tema de um cliente, valide de novo.
- **Cores só por token.** Use `--cor-destaque` (dourado: ações, horário escolhido), `--cor-enfase` (creme: opções escolhidas, botão `.botao--enfase`) e `--cor-barra` (barras e avisos sobrepostos). Não coloque cor fixa no CSS das páginas.
- Fontes: `--fonte-letreiro` (Rye, só para nome, títulos grandes e bordões, com a classe `.letreiro`), `--fonte-titulo` (Roboto Slab) e `--fonte-texto` (Manrope).
- Elementos criados com `el(tag, atributos, ...filhos)` de `ui.js`. Os filhos `false` e `null` são ignorados, mas **em `replaceChildren` não são**: use `cond ? el(...) : ""`.
- Ação destrutiva usa `confirmarNoBotao` (segundo toque no próprio botão), nunca `window.confirm`.
- Animações curtas com `var(--mola)`, respeitando `prefers-reduced-motion`.
- Num grid que contém texto `nowrap`, use `grid-template-columns: minmax(0, 1fr)`, senão a página estoura na horizontal.

## Como testar

- **Backend**: `uv run python manage.py test barbearia` (regras, API, login, fotos e a reserva dupla com dois pedidos simultâneos). Precisa do container do Postgres ligado.
- **Front**: sem testes automáticos no projeto. Na etapa 6 o teste foi feito com o Brave (Flatpak) em headless (`flatpak run com.brave.Browser --headless=new --remote-debugging-port=9222`) e o Playwright ligado nele por CDP (`uv run --with playwright`), contra um **segundo servidor na porta 8001 com um banco de rascunho** (`POSTGRES_DB=rascunho`, que tem prioridade sobre o `.env`), para não mexer nos dados do João. Em 360, 390 e 1280px, conferindo erros de console (o 401 de antes do login e o 400 de senha errada são esperados).
- "Gerar dados de exemplo" troca os atendimentos por uma base de agosto a outubro, com a semana atual lotada (bom para testar agenda e relatórios). "Apagar dados de teste" apaga atendimentos, ausências e bloqueios. Os dois só aparecem com `DJANGO_DEBUG=1`.

## No ar (VPS)

Hostinger, Ubuntu 24.04, IP `187.41.112.224`, no Brasil. Acesso só por chave SSH, com o usuário `joao` (o root não entra). Firewall com 22, 80 e 443, fail2ban e atualizações de segurança automáticas. O domínio `arsystems.com.br` tem o DNS na Cloudflare, com um registro A curinga (`*`) apontando para a VPS, **só DNS** (nuvem cinza: o Caddy precisa ver o IP real para o limite por IP e para tirar o certificado).

```
internet → Caddy (HTTPS automático, /etc/caddy/clientes/<slug>.caddy)
             ├── web/  e  midia/            arquivos, direto do disco
             └── /api/  e  /admin/          → Gunicorn (agenda@<slug>, socket em /run/agenda-<slug>/) → Django → PostgreSQL
```

- `/srv/arsystems`: cópia do repositório só com os scripts (é de onde se roda o `deploy/`).
- `/srv/clientes/<slug>/`: casa do usuário de sistema `<slug>` (sem login), com `codigo/` (outro clone, com o `.env` de produção, só leitura para o usuário), `midia/` e `backups/`. O Caddy está no grupo `<slug>` para ler os arquivos e o socket (o Gunicorn roda com `umask 007`).
- Banco `<slug>`, com papel `<slug>` e **sem senha**: o Django entra pelo socket do Postgres e o Postgres confere o usuário do sistema (peer).
- Tarefas: `backup@<slug>.timer` (3h: `pg_dump` + `midia/`, guarda 14 dias na VPS) e `manutencao@<slug>.timer` (4h: `anonimizar_antigos` e `clearsessions`).
- **Backup fora da VPS**: Cloudflare R2, bucket `arsystems-backups` (uma pasta por slug), com regra que apaga o que passar de 90 dias. A chave fica em `/etc/arsystems/rclone.conf` (remoto `fora`, dono `root:arsystems`, `640`); cada usuário de barbearia está no grupo `arsystems` (o `novo_cliente.sh` já põe).
- **Monitoramento**: UptimeRobot testa `/api/publico/vitrine` a cada 5 minutos (passa pelo Caddy, pelo Django e pelo Postgres) e avisa o João se cair.
- Logs: `journalctl -u agenda@<slug>` (o `LOGGING` manda os erros do Django para a saída padrão).

Comandos, sempre com `sudo` na VPS:

| Para | Comando |
| --- | --- |
| Pôr no ar o que está no GitHub (faz backup antes) | `sudo /srv/arsystems/deploy/atualizar.sh santiago` |
| Barbearia nova | criar `clientes/<slug>/` no repositório, dar push e `sudo /srv/arsystems/deploy/novo_cliente.sh <slug> <slug>.arsystems.com.br` |
| Comando do Django | `sudo /srv/arsystems/deploy/manage.sh santiago <comando>` (ex.: `createsuperuser`) |
| Backup agora | `sudo systemctl start backup@santiago` |
| Ver o que está no R2 | `sudo rclone --config /etc/arsystems/rclone.conf ls fora:arsystems-backups/santiago` |
| Restaurar o banco | parar o site (`sudo systemctl stop agenda@santiago`), copiar o `.dump` com `sudo install -o postgres -m 600 <arquivo> /tmp/banco.dump`, `sudo -u postgres pg_restore --clean --if-exists --no-owner --role=santiago -d santiago /tmp/banco.dump` e ligar de novo. Fotos: `tar -xzf midia-AAAA-MM-DD.tar.gz -C /srv/clientes/santiago`. Testado em 02/11/2026 num banco à parte |

**Pegadinha do `sudo` com `*`**: as pastas `/srv/clientes/<slug>` são fechadas (`750`), e o `*` é expandido pelo shell do `joao` antes de o `sudo` entrar. Para listar ou escolher arquivos lá dentro, use `sudo sh -c 'ls -t /srv/clientes/santiago/backups/banco-*.dump | head -1'`.

Em produção (`DJANGO_DEBUG` vazio), o `settings.py` liga HTTPS obrigatório, cookies seguros, HSTS e `CSRF_TRUSTED_ORIGINS` a partir de `DJANGO_HOSTS`. O cache fica no banco (`createcachetable`) para as contagens valerem nos dois processos do Gunicorn. O agendamento público aceita 10 por IP por hora (`AGENDAMENTOS_POR_IP`).

## Pendências (fora do protótipo)

- O front ainda calcula "hoje" e "agora" pelo relógio do aparelho (o servidor usa o fuso da barbearia). Só faz diferença em celular com a hora errada; quem decide se o horário está livre é o servidor.
- Cliente consultar e desmarcar o próprio horário. Lembrete automático no WhatsApp (hoje é um toque, via link `wa.me`).
- Incluir um barbeiro novo pelo painel (hoje é pelo admin: cadastro, expediente e login).
- A política de privacidade foi escrita pelo Claude, sem revisão jurídica. Vale um advogado dar uma olhada antes de vender para muitos clientes.
- Trocar os retratos provisórios pelas fotos reais do Santiago e do Damigo e confirmar as descrições ("Fundador da casa" e "Barbeiro" foram inventadas). Já dá para fazer pelo painel, em Horários → Perfil no agendamento.
- Avaliações no Google: o Google não aceita avaliação enviada pelo site (a API só lê e responde). O caminho é o link direto de avaliação do perfil, pedido pelo WhatsApp depois do atendimento e no rodapé. Regras do Google: não filtrar quem é mandado para lá pela nota e não dar brinde em troca.
