"""Edição programada de serviço: preço e duração novos a partir de um dia, também nas séries já marcadas."""

from datetime import time, timedelta
from decimal import Decimal

from django.core.management import call_command
from django.utils import timezone

from barbearia import dados
from barbearia.models import Agendamento, EdicaoProgramada, Servico

from .test_api import BARBA, CABELO, ApiTestCase, proxima


class EdicaoProgramadaTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.client.force_login(self.barbeiro("santiago"))
        self.terca = proxima(2)
        self.dia = self.terca + timedelta(days=14)  # a 3ª ocorrência de uma série semanal que começa na terça

    def novo(self, **campos):
        corpo = {"nome": "Ana", "telefone": "43999998888", "servicos": [CABELO], "profissionalId": "santiago",
                 "data": self.terca.isoformat(), "inicio": "10:00", **campos}
        return self.chamar("post", "/api/painel/agendamentos", corpo)

    def programar(self, preco=40, duracao=45, dia=None, simular=False, servico=CABELO, nome="Cabelo"):
        return self.chamar("put", f"/api/painel/servicos/{servico}", {
            "nome": nome, "preco": preco, "duracao": duracao, "icone": "tesoura",
            "aPartirDe": (dia or self.dia).isoformat(), "simular": simular})

    def valores(self, agendamento):
        return float(agendamento.preco), agendamento.duracao

    def test_divide_a_serie_e_nao_muda_o_servico_antes_do_dia(self):
        _, serie = self.novo(repeticao={"frequencia": "semanal", "vezes": 6})
        _, avulso = self.novo(nome="Bruno", inicio="11:00", data=(self.dia + timedelta(days=7)).isoformat())
        status, resposta = self.programar()
        self.assertEqual(status, 200)
        self.assertEqual(resposta["servico"]["programada"], {"aPartirDe": self.dia.isoformat(), "preco": 40.0, "duracao": 45})
        self.assertEqual(resposta["servico"]["preco"], 30.0)

        original = Agendamento.objects.get(pk=serie["agendamento"]["id"])
        self.assertEqual((original.ate, self.valores(original)), (self.dia, (30.0, 30)))
        nova = Agendamento.objects.exclude(pk__in=[original.pk, avulso["agendamento"]["id"]]).get()
        self.assertEqual((nova.data, nova.vezes, nova.frequencia, self.valores(nova)), (self.dia, 4, "semanal", (40.0, 45)))
        # Avulso marcado antes fica com o valor combinado.
        self.assertEqual(self.valores(Agendamento.objects.get(pk=avulso["agendamento"]["id"])), (30.0, 30))

        _, estado = self.chamar("get", "/api/painel/estado")
        cabelo = next(item for item in estado["servicos"] if item["id"] == CABELO)
        self.assertEqual(cabelo["programada"]["aPartirDe"], self.dia.isoformat())

    def test_tempo_e_valor_ajustados_ganham_a_diferenca(self):
        _, serie = self.novo(repeticao={"frequencia": "semanal", "vezes": None}, preco=50, duracao=40)
        self.programar(preco=40, duracao=45)
        nova = Agendamento.objects.exclude(pk=serie["agendamento"]["id"]).get()
        self.assertEqual((nova.data, nova.vezes, self.valores(nova)), (self.dia, None, (60.0, 55)))

    def test_cliente_que_marca_depois_do_dia_paga_o_valor_novo(self):
        self.programar()
        _, antes = self.agendar(profissionalId="santiago", data=(self.dia - timedelta(days=7)).isoformat())
        _, depois = self.agendar(profissionalId="santiago", data=self.dia.isoformat(), nome="Carla", telefone="43988887777")
        self.assertEqual((antes["agendamento"]["preco"], antes["agendamento"]["duracao"]), (30.0, 30))
        self.assertEqual((depois["agendamento"]["preco"], depois["agendamento"]["duracao"]), (40.0, 45))

        # 17:30 cabe com 30 min, mas não com 45 (o expediente acaba às 18h).
        _, resposta = self.chamar("get", f"/api/publico/horarios?servicos={CABELO}&profissional=santiago&dias=30")
        dias = {dia["data"]: dia["horarios"] for dia in resposta["dias"]}
        self.assertIn("17:30", dias[(self.dia - timedelta(days=7)).isoformat()])
        self.assertNotIn("17:30", dias[self.dia.isoformat()])
        self.assertIn("17:15", dias[self.dia.isoformat()])

    def test_serie_marcada_depois_tambem_segue_a_edicao(self):
        self.programar()
        _, serie = self.novo(repeticao={"frequencia": "semanal", "vezes": 5})
        original = Agendamento.objects.get(pk=serie["agendamento"]["id"])
        nova = Agendamento.objects.exclude(pk=original.pk).get()
        self.assertEqual((original.ate, self.valores(original)), (self.dia, (30.0, 30)))
        self.assertEqual((nova.data, nova.vezes, self.valores(nova)), (self.dia, 3, (40.0, 45)))

    def test_cancelar_devolve_os_valores_de_antes(self):
        self.novo(repeticao={"frequencia": "semanal", "vezes": 6})
        self.programar()
        status, _ = self.chamar("delete", f"/api/painel/servicos/{CABELO}/programada")
        self.assertEqual(status, 200)
        self.assertFalse(EdicaoProgramada.objects.exists())
        self.assertEqual({self.valores(item) for item in Agendamento.objects.all()}, {(30.0, 30)})

    def test_reprogramar_para_outro_dia_e_valor(self):
        self.novo(repeticao={"frequencia": "semanal", "vezes": 6})
        self.programar()
        self.programar(preco=35, duracao=30, dia=self.dia + timedelta(days=7))
        por_data = {}
        for item in Agendamento.objects.all():
            for data in [item.data + timedelta(days=7 * indice) for indice in range(item.vezes)]:
                if not item.ate or data < item.ate:
                    por_data[data] = self.valores(item)
        self.assertEqual([por_data[self.terca + timedelta(days=7 * indice)] for indice in range(6)],
                         [(30.0, 30)] * 3 + [(35.0, 30)] * 3)

    def test_simular_avisa_o_conflito_e_nao_grava(self):
        self.novo(repeticao={"frequencia": "semanal", "vezes": 6})
        self.novo(nome="Bruno", inicio="10:30", data=self.dia.isoformat())
        _, resposta = self.programar(simular=True)
        self.assertEqual(sorted((item["cliente"], item["data"]) for item in resposta["conflitos"]),
                         [("Ana", self.dia.isoformat()), ("Bruno", self.dia.isoformat())])
        self.assertFalse(EdicaoProgramada.objects.exists())
        self.assertEqual(Agendamento.objects.count(), 2)

    def test_mudar_so_o_preco_nao_mostra_conflito_que_ja_existia(self):
        _, serie = self.novo(repeticao={"frequencia": "semanal", "vezes": 6})
        # Ausência cadastrada depois da série: a 4ª data já está em conflito.
        self.chamar("post", "/api/painel/ausencias", {"profissionalId": "santiago",
                                                      "inicio": (self.dia + timedelta(days=7)).isoformat(),
                                                      "fim": (self.dia + timedelta(days=7)).isoformat()})
        _, resposta = self.programar(duracao=30, simular=True)
        self.assertEqual(resposta["conflitos"], [])

    def test_editar_na_hora_muda_as_proximas_datas_das_series(self):
        passada = timezone.localdate() - timedelta(days=14)
        serie = Agendamento.objects.create(
            cliente_nome="Ana", cliente_telefone="43999998888", profissional_id="santiago", data=passada,
            inicio=time(23, 59), duracao=30, preco=Decimal("30"), frequencia="semanal", vezes=None)
        serie.servicos.set([CABELO])
        self.chamar("put", f"/api/painel/servicos/{CABELO}", {"nome": "Cabelo", "preco": 35, "duracao": 30, "icone": "tesoura"})
        serie.refresh_from_db()
        nova = Agendamento.objects.exclude(pk=serie.pk).get()
        # O que já passou fica com o valor antigo; de hoje em diante, o novo.
        self.assertEqual((serie.ate, self.valores(serie)), (timezone.localdate(), (30.0, 30)))
        self.assertEqual((nova.data, self.valores(nova)), (timezone.localdate(), (35.0, 30)))

    def test_no_dia_a_edicao_vira_o_valor_do_servico(self):
        EdicaoProgramada.objects.create(servico_id=CABELO, a_partir_de=timezone.localdate(), preco=42, duracao=40)
        _, vitrine = self.chamar("get", "/api/publico/vitrine")
        cabelo = next(item for item in vitrine["servicos"] if item["id"] == CABELO)
        self.assertEqual((cabelo["preco"], cabelo["duracao"], cabelo["programada"]), (42.0, 40, None))
        self.assertEqual((Servico.objects.get(pk=CABELO).preco, EdicaoProgramada.objects.count()), (42, 0))

    def test_validacoes(self):
        _, resposta = self.programar(dia=timezone.localdate())
        self.assertEqual(resposta["erro"], "Escolha um dia depois de hoje. Para valer já, salve sem programar.")
        _, resposta = self.programar(duracao=22)
        self.assertEqual(resposta["erro"], "Escolha a duração do serviço.")
        # Programar os mesmos valores de hoje não guarda nada.
        self.programar(preco=30, duracao=30)
        self.assertFalse(EdicaoProgramada.objects.exists())
        # Serviço removido leva a edição junto.
        self.programar(servico=BARBA, nome="Barba")
        self.chamar("delete", f"/api/painel/servicos/{BARBA}")
        self.assertFalse(EdicaoProgramada.objects.exists())

    def test_comando_poe_o_valor_atual_nas_series_ja_marcadas(self):
        passada = timezone.localdate() - timedelta(days=7)
        serie = Agendamento.objects.create(
            cliente_nome="Ana", cliente_telefone="43999998888", profissional_id="santiago", data=passada,
            inicio=time(10), duracao=30, preco=Decimal("25"), frequencia="semanal", vezes=10)
        serie.servicos.set([CABELO])
        call_command("atualizar_valores_das_series", stdout=open("/dev/null", "w"))
        self.assertEqual(Agendamento.objects.count(), 1)  # sem --aplicar, só mostra

        mudancas = dados.valores_atuais_nas_series(aplicar=True)
        self.assertEqual(len(mudancas), 1)
        serie.refresh_from_db()
        nova = Agendamento.objects.exclude(pk=serie.pk).get()
        self.assertEqual(self.valores(serie), (25.0, 30))
        self.assertEqual((self.valores(nova), nova.vezes), ((30.0, 30), 10 - (nova.data - passada).days // 7))
        self.assertEqual(dados.valores_atuais_nas_series(), [])
