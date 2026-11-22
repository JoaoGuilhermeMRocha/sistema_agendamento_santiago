from django.core.management.base import BaseCommand

from barbearia.dados import valores_atuais_nas_series


class Command(BaseCommand):
    help = ("Põe nas séries recorrentes já marcadas o preço e a duração que os serviços têm hoje, das próximas "
            "datas em diante (as que já passaram não mudam). Sem --aplicar, só mostra o que mudaria.")

    def add_arguments(self, parser):
        parser.add_argument("--aplicar", action="store_true", help="Grava a mudança (sem isso, só mostra).")
        parser.add_argument("--ids", help="Só estes agendamentos, separados por vírgula (ex.: 12,15).")

    def handle(self, *args, aplicar=False, ids=None, **opcoes):
        ids = [int(id) for id in ids.split(",") if id.strip()] if ids else None
        mudancas = valores_atuais_nas_series(aplicar=aplicar, ids=ids)
        for item in mudancas:
            (preco_antes, duracao_antes), (preco, duracao) = item["antes"], item["depois"]
            self.stdout.write(
                f"#{item['id']} {item['cliente']} ({item['profissional']}), a partir de {item['proxima']:%d/%m/%Y}: "
                f"R$ {preco_antes} e {duracao_antes} min -> R$ {preco} e {duracao} min")
        if not mudancas:
            self.stdout.write("Nenhuma série com valor diferente dos serviços.")
        elif aplicar:
            self.stdout.write(self.style.SUCCESS(f"{len(mudancas)} série(s) atualizada(s)."))
        else:
            self.stdout.write(f"{len(mudancas)} série(s) mudariam. Confira (tempo e valor ajustados à mão também "
                              "viram a soma dos serviços) e rode de novo com --aplicar, ou com --ids para escolher.")
