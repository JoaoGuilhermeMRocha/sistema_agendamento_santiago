# Sistema de agendamento para barbearias

Agendamento online, vitrine de produtos e painel de gestão para barbearias. O primeiro cliente é a **Santiago Barbearia**, de Arapoti (PR): [santiago.arsystems.com.br](https://santiago.arsystems.com.br).

Cada barbearia recebe uma cópia própria do sistema. As funcionalidades são as mesmas; mudam a identidade visual, os textos e os contatos.

| Página | Para quem | O que faz |
| --- | --- | --- |
| `/agendar` | Cliente | Escolhe serviços, barbeiro, dia e horário, e confirma na hora |
| `/loja` | Cliente | Vitrine de produtos, com contato pelo WhatsApp |
| `/privacidade` | Cliente | Política de privacidade (LGPD) |
| `/barbeiros` | Barbeiros, com login | Agenda, horários, serviços, produtos e relatórios |
| `/admin/` | Administrador | Admin do Django: barbeiros, logins e pedidos da LGPD |

**Tecnologia:** Python 3.12, Django e PostgreSQL 16 no backend; HTML, CSS e JavaScript puro no front, sem build.

## Rodar no computador

Precisa do [uv](https://docs.astral.sh/uv/) (ele instala o Python e as dependências) e do Podman (com Docker, os comandos são os mesmos).

### Primeira vez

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

### No dia a dia

```bash
podman start agenda-postgres
uv run python manage.py migrate      # quando vier migração nova
uv run python manage.py runserver
```

Com `DJANGO_DEBUG=1`, o rodapé do painel tem "Gerar dados de exemplo", que **troca todos os atendimentos** por uma base de teste.

## Testes

```bash
uv run python manage.py test barbearia
```

Precisa do Postgres ligado. Os testes usam um banco próprio e não mexem nos seus dados.

## Pastas

| Pasta | O que tem |
| --- | --- |
| `arsystems/` | Configuração do Django |
| `barbearia/` | Regras da agenda, API, tabelas e testes |
| `web/` | As páginas. `config.js` e `tema.css` guardam o que muda de um cliente para outro |
| `clientes/` | Dados iniciais de cada barbearia |
| `deploy/` | Scripts e serviços da VPS |

## Barbearia nova e deploy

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
