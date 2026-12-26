<div align="center">

# Agenda para barbearias

**O cliente marca sozinho pelo celular. A barbearia vê a semana inteira num painel só.**

Agendamento online, vitrine de produtos e painel de gestão, feitos para barbearias. Primeiro cliente: **Santiago Barbearia**, de Arapoti (PR).

[![Ver no ar](https://img.shields.io/badge/ver_no_ar-santiago.arsystems.com.br-c69434?style=for-the-badge)](https://santiago.arsystems.com.br)

![Python](https://img.shields.io/badge/Python_3.12-3776AB?style=flat-square&logo=python&logoColor=white)
![Django](https://img.shields.io/badge/Django-092E20?style=flat-square&logo=django&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![LGPD](https://img.shields.io/badge/LGPD-em_dia-2e7d32?style=flat-square)

</div>

<p align="center">
  <img src=".github/imagens/painel-agenda.jpg" alt="Painel dos barbeiros: semana com os atendimentos de cada dia, por barbeiro, com o total de atendimentos e de valores" width="74%">
  &nbsp;
  <img src=".github/imagens/agendar-capa.jpg" alt="Página de agendamento no celular, com o logo da barbearia" width="21%">
</p>

<p align="center"><sub>Prints com dados de exemplo.</sub></p>

## O que tem

**Para o cliente**

- **Agendar em poucos toques**: escolhe serviços, barbeiro, dia e horário, e o horário fica confirmado na hora.
- **Confirmou, vai para o WhatsApp** da barbearia com a mensagem pronta, e pode **pôr na agenda do celular** com lembrete 24 h antes.
- **Vitrine de produtos**, com pergunta direto pelo WhatsApp.
- **Política de privacidade** clara, com prazo de guarda e como pedir para apagar os dados.

**Para a barbearia**

- **Agenda da semana** por barbeiro, que cabe inteira na tela, com folgas, pausas e atendimentos recorrentes (semanal, quinzenal, mensal ou sem data para terminar).
- **Gestão completa**: expedientes, horário por ordem de chegada, serviços, preços (com mudança programada para uma data), produtos e fotos.
- **Relatórios** no estilo BI: faturamento, ticket médio, ocupação, gráficos à escolha, CSV para o Excel e versão para imprimir em PDF.
- **Login por barbeiro**: cada um vê só o valor dos próprios atendimentos.

**Por baixo**

- **Quem decide é o servidor**: as regras da agenda ficam no Python e o banco tem travas contra reserva dupla.
- **LGPD**: dados de quem não volta há 2 anos são anonimizados automaticamente.
- **Proteção de login**: 5 senhas erradas seguidas bloqueiam o usuário por 15 minutos.
- **Backup diário**, na VPS e fora dela.

## Uma cópia por barbearia

Cada barbearia recebe uma cópia própria do sistema. As funcionalidades são as mesmas; mudam só a identidade visual, os textos e os contatos, que ficam em `web/config.js`, `web/tema.css` e `clientes/<slug>/`.

| Página | Para quem | O que faz |
| --- | --- | --- |
| `/agendar` | Cliente | Escolhe serviços, barbeiro, dia e horário, e confirma na hora |
| `/loja` | Cliente | Vitrine de produtos, com contato pelo WhatsApp |
| `/privacidade` | Cliente | Política de privacidade (LGPD) |
| `/barbeiros` | Barbeiros, com login | Agenda, horários, serviços, produtos e relatórios |
| `/admin/` | Administrador | Admin do Django: barbeiros, logins e pedidos da LGPD |

## Rodar no computador

Precisa do [uv](https://docs.astral.sh/uv/) (ele instala o Python e as dependências) e do Podman (com Docker, os comandos são os mesmos).

<details>
<summary><b>Primeira vez</b></summary>

<br>

1. Crie o banco, com os mesmos dados do `.env.exemplo`:

   ```bash
   podman run -d --name agenda-postgres -p 127.0.0.1:5432:5432 \
     -e POSTGRES_DB=santiago -e POSTGRES_USER=agenda -e POSTGRES_PASSWORD=agenda \
     -v agenda-postgres:/var/lib/postgresql/data docker.io/library/postgres:16
   ```

   Na primeira vez ele leva alguns segundos para ficar pronto. Se a migração do passo 3 disser que não conseguiu conectar, espere um pouco e rode de novo.

2. Copie o modelo de configuração e preencha `DJANGO_SECRET_KEY` (o comando para gerar a chave está no próprio arquivo):

   ```bash
   cp .env.exemplo .env
   ```

3. Prepare o banco e crie o seu usuário:

   ```bash
   uv run python manage.py migrate
   uv run python manage.py createcachetable
   uv run python manage.py loaddata clientes/santiago/dados_iniciais.json
   uv run python manage.py createsuperuser
   ```

4. Ligue o servidor e abra <http://127.0.0.1:8000/agendar>:

   ```bash
   uv run python manage.py runserver
   ```

O superusuário entra no `/barbeiros` e vê tudo. Para testar como barbeiro, crie um usuário no `/admin/` e ligue-o ao cadastro em **Profissionais**.

</details>

<details>
<summary><b>No dia a dia</b></summary>

<br>

```bash
podman start agenda-postgres
uv run python manage.py migrate      # quando vier migração nova
uv run python manage.py runserver
```

Com `DJANGO_DEBUG=1`, o rodapé do painel tem "Gerar dados de exemplo", que **troca todos os atendimentos** por uma base de teste.

</details>

<details>
<summary><b>Testes</b></summary>

<br>

```bash
uv run python manage.py test barbearia
```

Precisa do Postgres ligado. Os testes usam um banco próprio e não mexem nos seus dados.

</details>

<details>
<summary><b>Pastas</b></summary>

<br>

| Pasta | O que tem |
| --- | --- |
| `arsystems/` | Configuração do Django |
| `barbearia/` | Regras da agenda, API, tabelas e testes |
| `web/` | As páginas. `config.js` e `tema.css` guardam o que muda de um cliente para outro |
| `clientes/` | Dados iniciais de cada barbearia |
| `deploy/` | Scripts e serviços da VPS |

</details>

<details>
<summary><b>Barbearia nova e deploy</b></summary>

<br>

Para uma barbearia nova:

1. Edite `web/config.js`: textos, contatos, fotos provisórias dos profissionais e o `slug`.
2. Edite `web/tema.css`: fontes, cores e caminhos das imagens.
3. Troque os arquivos de `web/imagens/`, o `favicon.png` (96px) e o `apple-touch-icon.png` (180px).
4. Ajuste o `<meta name="theme-color">` das páginas HTML para a cor de fundo do tema.
5. Crie `clientes/<slug>/dados_iniciais.json` com profissionais, expedientes, serviços e produtos.

Na VPS, depois do push:

```bash
sudo /srv/arsystems/deploy/atualizar.sh <slug>                # atualiza (faz backup antes)
sudo /srv/arsystems/deploy/novo_cliente.sh <slug> <domínio>   # põe uma barbearia nova no ar
```

</details>

## Licença

Em definição. A marca, o logo e as imagens da Santiago Barbearia pertencem a ela.

---

<div align="center">
<sub>Feito por <a href="https://arsystems.com.br"><b>A.R Systems</b></a> · quer um desses para a sua barbearia? <a href="https://arsystems.com.br">Fale comigo</a></sub>
</div>
