"""Validação e gravação: o equivalente de web/dados.js no servidor.

Cada função confere tudo o que recebe (o pedido pode vir de qualquer lugar, não só das
nossas páginas) e recusa com uma mensagem para o usuário levantando Recusado.
"""

import base64
import binascii
import re
from datetime import date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from io import BytesIO

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from PIL import Image, UnidentifiedImageError

from . import agenda
from .models import (ICONES_DE_SERVICO, Agendamento, Ausencia, Bloqueio, EdicaoProgramada, Excecao, Expediente, Produto,
                     Profissional, Servico)

FREQUENCIAS = {"nenhuma", "semanal", "quinzenal", "trissemanal", "mensal"}
PRECO_MAXIMO = Decimal("99999.99")  # cabe no DecimalField(max_digits=8)


class Recusado(Exception):
    """Pedido inválido ou que fere uma regra. A mensagem vai para a tela."""


def ler_data(valor, erro):
    if not isinstance(valor, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", valor):
        raise Recusado(erro)
    try:
        return date.fromisoformat(valor)
    except ValueError:
        raise Recusado(erro) from None


def ler_hora(valor, erro):
    if not isinstance(valor, str) or not re.fullmatch(r"\d{2}:\d{2}", valor):
        raise Recusado(erro)
    try:
        return time.fromisoformat(valor)
    except ValueError:
        raise Recusado(erro) from None


def ler_valor(valor):
    """Número vindo do JSON (30, 30.5 ou "30.5") em Decimal com centavos. None se não for número."""
    if isinstance(valor, bool) or valor is None or str(valor).strip() == "":
        return None
    try:
        numero = Decimal(str(valor).strip())
    except InvalidOperation:
        return None
    return numero.quantize(Decimal("0.01")) if numero.is_finite() else None


def ler_duracao(valor, erro):
    """Minutos de 5 em 5, até o máximo da agenda (os mesmos limites do cadastro de serviço)."""
    passo = settings.AGENDA["passo_duracao_minutos"]
    maxima = settings.AGENDA["duracao_maxima_minutos"]
    if not isinstance(valor, int) or isinstance(valor, bool) or not passo <= valor <= maxima or valor % passo:
        raise Recusado(erro)
    return valor


def ler_preco_do_atendimento(valor):
    preco = ler_valor(valor)
    if preco is None or not 0 <= preco <= PRECO_MAXIMO:
        raise Recusado("Confira o valor do atendimento.")
    return preco


def so_digitos(texto):
    return re.sub(r"\D", "", str(texto or ""))


def _horas_opcionais(hora_inicio, hora_fim, erro):
    """As duas horas vazias (dia inteiro) ou as duas preenchidas e em ordem."""
    if not hora_inicio and not hora_fim:
        return None, None
    if not hora_inicio or not hora_fim:
        raise Recusado(erro)
    inicio, fim = ler_hora(hora_inicio, erro), ler_hora(hora_fim, erro)
    if inicio >= fim:
        raise Recusado(erro)
    return inicio, fim


def _travar_profissionais(ids):
    """Trava as linhas dos profissionais até o fim da transação.

    Dois clientes pedindo o mesmo horário ao mesmo tempo: o segundo espera o primeiro
    gravar e, quando confere a agenda, já vê o horário ocupado. A ordem fixa evita que
    dois pedidos fiquem um esperando o outro para sempre (deadlock).
    """
    list(Profissional.objects.select_for_update().filter(id__in=ids).order_by("id"))


def _atendimento(agendamento):
    """Agendamento do banco -> Atendimento das regras."""
    return agenda.Atendimento(
        id=agendamento.id, profissional=agendamento.profissional_id, data=agendamento.data,
        inicio=agenda.minutos(agendamento.inicio), duracao=agendamento.duracao,
        frequencia=agendamento.frequencia, vezes=agendamento.vezes, ate=agendamento.ate,
        excecoes=frozenset(agendamento.excecoes.values_list("data", flat=True)),
    )


def _buscar(modelo, id, erro):
    try:
        return modelo.objects.get(pk=id)
    except (modelo.DoesNotExist, ValueError, TypeError):
        raise Recusado(erro) from None


# Agendamentos

def normalizar_repeticao(repeticao):
    repeticao = repeticao or {}
    frequencia = repeticao.get("frequencia")
    if frequencia not in FREQUENCIAS or frequencia == "nenhuma":
        return "nenhuma", 1
    vezes = repeticao.get("vezes")
    if vezes is None:
        return frequencia, None
    if not isinstance(vezes, int) or isinstance(vezes, bool) or not 2 <= vezes <= settings.AGENDA["max_atendimentos_repetidos"]:
        raise Recusado("Número de atendimentos inválido.")
    return frequencia, vezes


def servicos_escolhidos(ids):
    """Serviços ativos com esses ids, na ordem pedida. Recusa id que não existe ou foi removido."""
    ativos = {str(servico.id): servico for servico in Servico.objects.filter(removido=False)}
    escolhidos = []
    for id in dict.fromkeys(str(id) for id in (ids if isinstance(ids, list) else [])):
        if id not in ativos:
            raise Recusado("Um dos serviços não está mais disponível. Recarregue a página.")
        escolhidos.append(ativos[id])
    return escolhidos


def criar_agendamento(*, nome, telefone, servicos, profissional_id, data, inicio, repeticao=None, origem="cliente",
                      duracao=None, preco=None, ve_valor=None):
    """duracao e preco: o barbeiro pode trocar a soma dos serviços pelo tempo e valor dele (só no painel).
    ve_valor(profissional_id) diz se quem pede pode pôr o valor no atendimento desse profissional."""
    painel = origem == "painel"
    nome = str(nome or "").strip()
    telefone = so_digitos(telefone)
    if len(nome) < 2:
        raise Recusado("Informe o nome do cliente.")
    # No painel o número é opcional (cliente que marcou no balcão ou por telefone fixo).
    if not re.fullmatch(r"\d{10,11}", telefone) and not (painel and not telefone):
        raise Recusado("Informe um WhatsApp com DDD.")

    escolhidos = servicos_escolhidos(servicos)
    if not escolhidos:
        raise Recusado("Escolha pelo menos um serviço.")
    if all(servico.complementar for servico in escolhidos):
        raise Recusado(f"{' e '.join(servico.nome for servico in escolhidos)} só pode ser marcado junto com outro serviço.")
    ativos = list(Profissional.objects.filter(ativo=True).values_list("id", flat=True))
    if profissional_id and profissional_id not in ativos:
        raise Recusado("Profissional inválido.")
    data = ler_data(data, "Escolha o dia e o horário.")
    inicio = ler_hora(inicio, "Escolha o dia e o horário.")

    # Só o painel cria repetição: o que vem do site vira um atendimento único.
    frequencia, vezes = normalizar_repeticao(repeticao if painel else None)
    hoje = timezone.localdate()
    if not painel and (data - hoje).days >= settings.AGENDA["dias_para_agendar"]:
        raise Recusado("Esse dia ainda não está aberto para agendamento.")
    datas = agenda.datas_da_serie(data, frequencia, vezes)
    # Pelo site vale sempre a soma dos serviços.
    soma_preco, soma_duracao = somar_servicos(escolhidos, data)
    duracao = ler_duracao(duracao, "Escolha a duração do atendimento.") if painel and duracao is not None \
        else soma_duracao
    preco = ler_preco_do_atendimento(preco) if painel and preco is not None else None

    with transaction.atomic():
        _travar_profissionais([profissional_id] if profissional_id else ativos)
        estado = agenda.carregar_estado()
        # Pelo site, a pausa fica fechada e, no horário sequencial, só vale o primeiro horário livre.
        escolhido = agenda.escolher_profissional(
            estado, profissional_id or None, datas, agenda.minutos(inicio), duracao, pelo_site=not painel)
        if not escolhido:
            raise Recusado("Esse horário não está mais livre. Escolha outro.")
        if preco is not None and ve_valor and not ve_valor(escolhido):
            raise Recusado("Só quem faz o atendimento pode mudar o valor dele.")
        puladas = agenda.datas_indisponiveis(estado, escolhido, datas[1:], agenda.minutos(inicio), duracao)
        agendamento = Agendamento.objects.create(
            cliente_nome=nome[:80], cliente_telefone=telefone, profissional_id=escolhido, data=data, inicio=inicio,
            duracao=duracao, preco=soma_preco if preco is None else preco,
            frequencia=frequencia, vezes=vezes, origem="painel" if painel else "cliente",
        )
        agendamento.servicos.set(escolhidos)
        _pular(agendamento, puladas)
        seguir_programadas(agendamento, data)
    return agendamento, datas, puladas


def _pular(agendamento, puladas):
    """Datas da série em que o profissional não pode atender viram exceção (dia cancelado)."""
    Excecao.objects.bulk_create([Excecao(agendamento=agendamento, data=data) for data, _ in puladas])


def cancelar_data(id, data):
    """Cancela uma única data. Num agendamento avulso, isso apaga o registro."""
    agendamento = _buscar(Agendamento, id, "Agendamento não encontrado.")
    data = ler_data(data, "Data inválida.")
    if agendamento.frequencia == "nenhuma":
        agendamento.delete()
    else:
        Excecao.objects.get_or_create(agendamento=agendamento, data=data)


def tornar_recorrente(id, repeticao):
    """Um avulso passa a se repetir com o mesmo cliente, serviços, profissional e horário.
    Se já passou, fica como está e a série nasce num novo agendamento, na próxima data da regra."""
    original = _buscar(Agendamento, id, "Agendamento não encontrado.")
    if original.frequencia != "nenhuma":
        raise Recusado("Este atendimento já se repete.")
    frequencia, vezes = normalizar_repeticao(repeticao)
    if frequencia == "nenhuma":
        raise Recusado("Escolha de quanto em quanto tempo ele se repete.")
    servicos = list(original.servicos.all())
    if any(servico.removido for servico in servicos):
        raise Recusado("Um dos serviços deste atendimento foi removido. Marque um novo horário na agenda.")

    with transaction.atomic():
        _travar_profissionais([original.profissional_id])
        estado = agenda.carregar_estado()
        primeira = agenda.inicio_da_recorrencia(estado, _atendimento(original), frequencia)
        no_proprio = primeira == original.data
        datas = agenda.datas_da_serie(primeira, frequencia, vezes)
        soma_preco, soma_duracao = somar_servicos(servicos, primeira)
        duracao = original.duracao if no_proprio else soma_duracao
        inicio = agenda.minutos(original.inicio)
        # As datas em que ele não pode atender são puladas; só recusa se não sobrar nenhuma.
        puladas = agenda.datas_indisponiveis(
            estado, original.profissional_id, datas[1:] if no_proprio else datas, inicio, duracao)
        if not no_proprio and len(puladas) == len(datas):
            raise Recusado(f"{original.profissional.nome} não está livre em nenhuma data dessa repetição.")

        if no_proprio:
            original.frequencia, original.vezes = frequencia, vezes
            original.save(update_fields=["frequencia", "vezes"])
            _pular(original, puladas)
            seguir_programadas(original, original.data)
            return original, datas, puladas
        serie = Agendamento.objects.create(
            cliente_nome=original.cliente_nome, cliente_telefone=original.cliente_telefone,
            profissional_id=original.profissional_id, data=primeira, inicio=original.inicio,
            duracao=duracao, preco=soma_preco,
            frequencia=frequencia, vezes=vezes, origem="painel",
        )
        serie.servicos.set(servicos)
        _pular(serie, puladas)
        seguir_programadas(serie, primeira)
    return serie, datas, puladas


def _copiar(original, **campos):
    """Novo agendamento com o cliente, os serviços, o preço, a duração, a origem e a data de confirmação do original."""
    copia = Agendamento.objects.create(**{
        "cliente_nome": original.cliente_nome, "cliente_telefone": original.cliente_telefone,
        "duracao": original.duracao, "preco": original.preco, "origem": original.origem,
        "criado_em": original.criado_em, **campos})
    copia.servicos.set(original.servicos.all())
    return copia


def _mover_serie(original, data, nova_data, inicio, profissional_id):
    """Leva a ocorrência de `data` e as seguintes para o novo dia e horário. As anteriores ficam
    como estão (o que passou não muda nos relatórios). Os dias cancelados continuam cancelados,
    na posição equivalente da série nova. Devolve o agendamento novo e as exceções dele."""
    frequencia = original.frequencia
    atual = agenda.indice_da_ocorrencia(original.data, frequencia, data)
    restantes = None if original.vezes is None else original.vezes - atual
    if original.ate:  # repetição encerrada: conta quantas ocorrências faltavam até o fim
        quantas = 0
        while ((restantes is None or quantas < restantes)
               and agenda.data_da_ocorrencia(original.data, frequencia, atual + quantas) < original.ate):
            quantas += 1
        restantes = quantas
    excecoes = sorted({
        agenda.data_da_ocorrencia(
            nova_data, frequencia, agenda.indice_da_ocorrencia(original.data, frequencia, excecao) - atual)
        for excecao in original.excecoes.filter(data__gt=data).values_list("data", flat=True)
        if restantes is None or agenda.indice_da_ocorrencia(original.data, frequencia, excecao) - atual < restantes
    })
    if restantes == 1:  # sobrou só esta: vira atendimento avulso
        frequencia, vezes, excecoes = "nenhuma", 1, []
    else:
        vezes = restantes

    campos = {"data": nova_data, "inicio": inicio, "profissional_id": profissional_id,
              "frequencia": frequencia, "vezes": vezes, "ate": None}
    if atual == 0:
        original.excecoes.all().delete()
        for campo, valor in campos.items():
            setattr(original, campo, valor)
        original.save()
        alvo = original
    else:
        original.ate = data
        original.save(update_fields=["ate"])
        alvo = _copiar(original, **campos)
    Excecao.objects.bulk_create([Excecao(agendamento=alvo, data=excecao) for excecao in excecoes])
    return alvo, excecoes


def reagendar(id, *, data, nova_data, inicio, profissional_id, escopo="dia"):
    """Muda dia, horário e profissional de um atendimento. Numa série, escopo "dia" muda só a
    ocorrência de `data` (ela vira um atendimento avulso) e "serie" muda essa e as seguintes."""
    original = _buscar(Agendamento, id, "Agendamento não encontrado.")
    data = ler_data(data, "Data inválida.")
    nova_data = ler_data(nova_data, "Escolha o novo dia e horário.")
    inicio = ler_hora(inicio, "Escolha o novo dia e horário.")
    profissional = Profissional.objects.filter(id=profissional_id or "", ativo=True).first()
    if not profissional:
        raise Recusado("Profissional inválido.")
    if escopo not in ("dia", "serie"):
        raise Recusado("Escolha se muda só este dia ou a série.")
    if not agenda.ocorre_em(_atendimento(original), data):
        raise Recusado("Este atendimento não acontece nesse dia. Recarregue a página.")
    minuto = agenda.minutos(inicio)

    with transaction.atomic():
        _travar_profissionais(sorted({original.profissional_id, profissional.id}))
        excecoes = []
        if original.frequencia == "nenhuma":
            original.data, original.inicio, original.profissional = nova_data, inicio, profissional
            original.save(update_fields=["data", "inicio", "profissional"])
            alvo = original
        elif escopo == "dia":
            Excecao.objects.get_or_create(agendamento=original, data=data)
            alvo = _copiar(original, data=nova_data, inicio=inicio, profissional=profissional,
                           frequencia="nenhuma", vezes=1)
        else:
            alvo, excecoes = _mover_serie(original, data, nova_data, inicio, profissional.id)

        # Confere com a mudança já aplicada; se não der, a transação desfaz tudo.
        estado = agenda.carregar_estado()
        if not agenda.profissional_livre(estado, profissional.id, nova_data, minuto, alvo.duracao,
                                         ignorar_id=alvo.id, hoje_inteiro=True):
            motivo = agenda.motivo_indisponivel(estado, profissional.id, nova_data, minuto, alvo.duracao)
            raise Recusado(f"{profissional.nome} não está livre em {nova_data:%d/%m} às {inicio:%H:%M}"
                           f"{f' ({motivo.lower()})' if motivo else ''}. Escolha outro horário.")
        datas = agenda.datas_da_serie(nova_data, alvo.frequencia, alvo.vezes)
        puladas = agenda.datas_indisponiveis(
            estado, profissional.id, [item for item in datas[1:] if item not in excecoes], minuto, alvo.duracao,
            ignorar_id=alvo.id)
        _pular(alvo, puladas)
        # O valor veio da data de onde a série saiu; no novo lugar, vale o de cada data.
        seguir_programadas(alvo, data)
    return alvo, datas, puladas


def ajustar(id, *, data, duracao, preco=None, escopo="dia", ve_valor=None):
    """Troca o tempo e o valor de um atendimento (o cliente que demora mais ou menos que o normal).
    Numa série, escopo "dia" muda só a ocorrência de `data` e "serie" muda essa e as seguintes.
    preco None mantém o valor. Mais tempo só passa se couber em todas as datas que ainda vão acontecer."""
    original = _buscar(Agendamento, id, "Agendamento não encontrado.")
    data = ler_data(data, "Data inválida.")
    duracao = ler_duracao(duracao, "Escolha a duração do atendimento.")
    if preco is not None:
        preco = ler_preco_do_atendimento(preco)
        if ve_valor and not ve_valor(original.profissional_id):
            raise Recusado("Só quem faz o atendimento pode mudar o valor dele.")
    if escopo not in ("dia", "serie"):
        raise Recusado("Escolha se muda só este dia ou a série.")
    if not agenda.ocorre_em(_atendimento(original), data):
        raise Recusado("Este atendimento não acontece nesse dia. Recarregue a página.")
    campos = {"duracao": duracao, **({"preco": preco} if preco is not None else {})}

    with transaction.atomic():
        _travar_profissionais([original.profissional_id])
        if original.frequencia == "nenhuma":
            alvo = original
        elif escopo == "dia":
            Excecao.objects.get_or_create(agendamento=original, data=data)
            alvo = _copiar(original, data=data, inicio=original.inicio, profissional_id=original.profissional_id,
                           frequencia="nenhuma", vezes=1)
        else:
            alvo, _ = _mover_serie(original, data, data, original.inicio, original.profissional_id)
        for campo, valor in campos.items():
            setattr(alvo, campo, valor)
        alvo.save(update_fields=list(campos))

        # O que já passou não precisa caber (o barbeiro pode acertar o tempo depois do atendimento).
        estado = agenda.carregar_estado()
        inicio = agenda.minutos(alvo.inicio)
        atendimento = _atendimento(alvo)
        nao_cabe = [
            (dia, agenda.motivo_indisponivel(estado, alvo.profissional_id, dia, inicio, duracao) or "Horário já ocupado")
            for dia in agenda.datas_da_serie(alvo.data, alvo.frequencia, alvo.vezes)
            if agenda.ocorre_em(atendimento, dia)
            and (dia > estado.hoje or (dia == estado.hoje and inicio > estado.minuto_atual))
            and not agenda.profissional_livre(estado, alvo.profissional_id, dia, inicio, duracao, ignorar_id=alvo.id)
        ]
        if nao_cabe:
            dia, motivo = nao_cabe[0]
            outras = f" e em mais {len(nao_cabe) - 1} {'data' if len(nao_cabe) == 2 else 'datas'}" if len(nao_cabe) > 1 else ""
            raise Recusado(f"Com {duracao} min não cabe em {dia:%d/%m} às {alvo.inicio:%H:%M} ({motivo.lower()}){outras}. "
                           "Diminua o tempo ou reagende.")
    return alvo


def salvar_telefone(id, telefone):
    """Põe (ou troca) o WhatsApp de um atendimento, em todas as datas da série."""
    agendamento = _buscar(Agendamento, id, "Agendamento não encontrado.")
    telefone = so_digitos(telefone)
    if not re.fullmatch(r"\d{10,11}", telefone) or telefone == TELEFONE_REMOVIDO:
        raise Recusado("Informe um WhatsApp com DDD.")
    agendamento.cliente_telefone = telefone
    agendamento.save(update_fields=["cliente_telefone"])
    return agendamento


def encerrar_repeticao(id, data):
    """A data informada e as seguintes deixam de existir."""
    agendamento = _buscar(Agendamento, id, "Agendamento não encontrado.")
    data = ler_data(data, "Data inválida.")
    if data <= agendamento.data:
        agendamento.delete()
    else:
        agendamento.ate = data
        agendamento.save(update_fields=["ate"])


# Expediente, ausências e bloqueios

def _com_simulacao(mudanca, simular, encavalados=False):
    """Aplica a mudança e devolve os atendimentos que ela deixou em conflito (os que já
    estavam em conflito antes não contam). Com simular, desfaz tudo no final. Com encavalados,
    conta também os clientes que passaram a se sobrepor (a duração de um serviço aumentou)."""
    def conflitos():
        estado = agenda.carregar_estado()
        return agenda.conflitos_futuros(estado) + (agenda.encavalados_futuros(estado) if encavalados else [])

    # Pelo profissional, dia e hora, e não pelo id: mudar o valor de um serviço divide as séries em
    # agendamentos novos, e o conflito que já existia não pode aparecer como novo.
    with transaction.atomic():
        antes = {(item.profissional, data, item.inicio) for item, data, _ in conflitos()}
        mudanca()
        novos = list({(item.profissional, data, item.inicio): (item, data, motivo) for item, data, motivo in conflitos()
                      if (item.profissional, data, item.inicio) not in antes}.values())
        clientes = Agendamento.objects.in_bulk({item.id for item, _, _ in novos})
        conflitos = [
            {"id": item.id, "cliente": clientes[item.id].cliente_nome, "profissionalId": item.profissional,
             "data": data.isoformat(),
             "inicio": f"{item.inicio // 60:02d}:{item.inicio % 60:02d}", "motivo": motivo}
            for item, data, motivo in novos
        ]
        if simular:
            transaction.set_rollback(True)
    return conflitos


def salvar_expediente(profissional_id, dias, simular=False):
    profissional = _buscar(Profissional, profissional_id, "Profissional inválido.")
    if not isinstance(dias, (dict, list)):
        raise Recusado("Confira o início e o fim de cada dia de trabalho.")
    novos = []
    for dia in range(7):
        item = dias.get(str(dia)) if isinstance(dias, dict) else (dias[dia] if dia < len(dias) else None)
        if not item:
            continue
        erro = "Confira o início e o fim de cada dia de trabalho."
        inicio, fim = ler_hora(item.get("inicio"), erro), ler_hora(item.get("fim"), erro)
        if inicio >= fim:
            raise Recusado(erro)
        pausa_inicio, pausa_fim = _horas_opcionais(
            item.get("pausaInicio"), item.get("pausaFim"), "A pausa precisa ter início e fim dentro do expediente.")
        if pausa_inicio and not (inicio < pausa_inicio and pausa_fim < fim):
            raise Recusado("A pausa precisa ter início e fim dentro do expediente.")
        erro_fila = "O horário sequencial precisa ter início e fim dentro do expediente."
        fila_inicio, fila_fim = _horas_opcionais(item.get("filaInicio"), item.get("filaFim"), erro_fila)
        if fila_inicio and not (inicio <= fila_inicio and fila_fim <= fim):
            raise Recusado(erro_fila)
        novos.append(Expediente(profissional=profissional, dia_semana=dia, inicio=inicio, fim=fim,
                                pausa_inicio=pausa_inicio, pausa_fim=pausa_fim,
                                fila_inicio=fila_inicio, fila_fim=fila_fim))

    def mudanca():
        profissional.expedientes.all().delete()
        Expediente.objects.bulk_create(novos)
    return _com_simulacao(mudanca, simular)


def criar_ausencia(*, profissional_id, inicio, fim, hora_inicio="", hora_fim="", simular=False):
    if not Profissional.objects.filter(pk=profissional_id).exists():
        raise Recusado("Escolha o profissional.")
    erro = "Confira o primeiro e o último dia."
    inicio, fim = ler_data(inicio, erro), ler_data(fim, erro)
    if fim < inicio:
        raise Recusado(erro)
    horas = _horas_opcionais(hora_inicio, hora_fim, "Para ausência parcial, informe as duas horas em ordem.")
    return _com_simulacao(lambda: Ausencia.objects.create(
        profissional_id=profissional_id, inicio=inicio, fim=fim, hora_inicio=horas[0], hora_fim=horas[1]), simular)


def criar_bloqueio(*, data, motivo, hora_inicio="", hora_fim="", simular=False):
    data = ler_data(data, "Escolha a data.")
    motivo = str(motivo or "").strip()
    if not motivo:
        raise Recusado("Informe o motivo.")
    horas = _horas_opcionais(hora_inicio, hora_fim, "Para bloqueio parcial, informe as duas horas em ordem.")
    return _com_simulacao(lambda: Bloqueio.objects.create(
        data=data, motivo=motivo[:60], hora_inicio=horas[0], hora_fim=horas[1]), simular)


def remover_ausencia(id):
    Ausencia.objects.filter(pk=id).delete()


def remover_bloqueio(id):
    Bloqueio.objects.filter(pk=id).delete()


# Serviços

def _campos_do_servico(id, dados):
    nome = str(dados.get("nome") or "").strip()
    preco = ler_valor(dados.get("preco"))
    duracao = dados.get("duracao")
    passo = settings.AGENDA["passo_duracao_minutos"]
    maxima = settings.AGENDA["duracao_maxima_minutos"]
    if not nome:
        raise Recusado("Informe o nome do serviço.")
    if Servico.objects.filter(removido=False, nome__iexact=nome).exclude(pk=id).exists():
        raise Recusado("Já existe um serviço com esse nome.")
    if preco is None or preco < 0:
        raise Recusado("Informe o preço do serviço.")
    if not isinstance(duracao, int) or isinstance(duracao, bool) or not passo <= duracao <= maxima or duracao % passo:
        raise Recusado("Escolha a duração do serviço.")
    icone = dados.get("icone")
    complementar = dados.get("complementar") is True
    if complementar and not Servico.objects.filter(removido=False, complementar=False).exclude(pk=id).exists():
        raise Recusado("Mantenha pelo menos um serviço que não seja complementar.")
    return {"nome": nome[:60], "preco": preco, "duracao": duracao,
            "icone": icone if icone in dict(ICONES_DE_SERVICO) else "tesoura", "complementar": complementar}


def criar_servico(dados):
    return Servico.objects.create(**_campos_do_servico(None, dados))


def programada_do(servico):
    """A edição programada do serviço, ou None."""
    try:
        return servico.programada
    except EdicaoProgramada.DoesNotExist:
        return None


def linha_do_tempo(servico):
    """[(desde, preço, duração)] do serviço: os valores atuais e, se houver, os da edição programada.
    Lê do banco (e não do cache do objeto), porque é usada para comparar antes e depois de uma mudança."""
    linha = [(date.min, servico.preco, servico.duracao)]
    programada = EdicaoProgramada.objects.filter(servico_id=servico.pk).first()
    if programada:
        linha.append((programada.a_partir_de, programada.preco, programada.duracao))
    return linha


def valores_na_linha(linha, data):
    return next((preco, duracao) for desde, preco, duracao in reversed(linha) if desde <= data)


def valores_do_servico(servico, data):
    """Preço e duração que valem para o serviço nesse dia."""
    programada = programada_do(servico)
    if programada and data >= programada.a_partir_de:
        return programada.preco, programada.duracao
    return servico.preco, servico.duracao


def somar_servicos(servicos, data):
    """Preço e duração somados dos serviços, com os valores que valem nesse dia."""
    valores = [valores_do_servico(servico, data) for servico in servicos]
    return sum((preco for preco, _ in valores), Decimal("0.00")), sum(duracao for _, duracao in valores)


def aplicar_programadas_vencidas():
    """No dia da edição programada, ela vira o preço e a duração do serviço. As séries já foram
    divididas quando ela foi programada, então aqui é só arrumação: as contas por data já usam a edição."""
    hoje = timezone.localdate()
    if not EdicaoProgramada.objects.filter(a_partir_de__lte=hoje).exists():
        return
    with transaction.atomic():
        for programada in EdicaoProgramada.objects.select_for_update().select_related("servico").filter(a_partir_de__lte=hoje):
            servico = programada.servico
            servico.preco, servico.duracao = programada.preco, programada.duracao
            servico.save(update_fields=["preco", "duracao"])
            programada.delete()


def _primeira_a_partir(agendamento, desde, estado):
    """Primeira data em que a série acontece a partir de `desde` e que ainda não começou (ou None)."""
    atendimento = _atendimento(agendamento)
    frequencia = agendamento.frequencia
    data = agenda.primeira_ocorrencia_desde(agendamento.data, frequencia, max(desde, agendamento.data))
    indice = agenda.indice_da_ocorrencia(agendamento.data, frequencia, data)
    inicio = agenda.minutos(agendamento.inicio)
    for _ in range(600):  # exceções seguidas não passam disso; o limite só evita laço sem fim
        if (agendamento.vezes is not None and indice >= agendamento.vezes) or (agendamento.ate and data >= agendamento.ate):
            return None
        if agenda.ocorre_em(atendimento, data) and (
                data > estado.hoje or (data == estado.hoje and inicio > estado.minuto_atual)):
            return data
        indice += 1
        data = agenda.data_da_ocorrencia(agendamento.data, frequencia, indice)
    return None


def _pedaco_a_partir(agendamento, desde, estado):
    """Divide a série: devolve o agendamento com as datas a partir de `desde` (o próprio, se a série
    toda está nesse trecho), ou None se não sobrar data. As anteriores ficam com os valores de antes."""
    if agendamento.frequencia == "nenhuma":
        return agendamento if agendamento.data >= desde else None
    data = _primeira_a_partir(agendamento, desde, estado)
    if data is None:
        return None
    if data == agendamento.data:
        return agendamento
    pedaco, _ = _mover_serie(agendamento, data, data, agendamento.inicio, agendamento.profissional_id)
    return pedaco


def _reprecificar_series(servico_id, antes, depois, ids=None):
    """Leva às séries recorrentes que usam o serviço a diferença entre duas linhas do tempo de valores.

    Cada trecho de datas em que o preço ou a duração mudou vira um agendamento próprio, com o valor
    dele somado da diferença (assim o tempo e o valor ajustados pelo barbeiro continuam ajustados).
    O que já aconteceu fica como está. Atendimentos avulsos não mudam: o cliente marcou com aquele valor.
    ids limita a esses agendamentos. Devolve os ids de todos os pedaços (os originais e os novos)."""
    estado = agenda.carregar_estado()
    hoje = estado.hoje
    pontos = sorted({hoje} | {desde for desde, _, _ in antes + depois if desde > hoje})
    trechos = []
    for indice, inicio in enumerate(pontos):
        (preco_antes, duracao_antes), (preco_depois, duracao_depois) = valores_na_linha(antes, inicio), valores_na_linha(depois, inicio)
        trechos.append((inicio, pontos[indice + 1] if indice + 1 < len(pontos) else None,
                        preco_depois - preco_antes, duracao_depois - duracao_antes))

    series = Agendamento.objects.filter(servicos=servico_id).exclude(frequencia="nenhuma").filter(
        Q(ate__isnull=True) | Q(ate__gt=hoje))
    if ids is not None:
        series = series.filter(pk__in=ids)
    passo = settings.AGENDA["passo_duracao_minutos"]
    maxima = settings.AGENDA["duracao_maxima_minutos"]
    pedacos = set(ids or [])
    for serie in series:
        atual = serie
        pedacos.add(serie.pk)
        for inicio, fim, diferenca_preco, diferenca_duracao in trechos:
            if not diferenca_preco and not diferenca_duracao:
                continue
            pedaco = _pedaco_a_partir(atual, inicio, estado)
            if pedaco is None:
                break
            resto = _pedaco_a_partir(pedaco, fim, estado) if fim and pedaco.frequencia != "nenhuma" else None
            pedaco.preco = max(Decimal("0.00"), pedaco.preco + diferenca_preco)
            pedaco.duracao = min(maxima, max(passo, pedaco.duracao + diferenca_duracao))
            pedaco.save(update_fields=["preco", "duracao"])
            pedacos.update({pedaco.pk, *([resto.pk] if resto else [])})
            if resto is None:
                break
            atual = resto
    return pedacos


def seguir_programadas(agendamento, base):
    """Série nova (ou mudada) com valores de `base`: as datas a partir de uma edição programada
    ficam com os valores dela, como as séries que já estavam marcadas."""
    if agendamento.frequencia == "nenhuma":
        return
    ids = {agendamento.pk}
    for servico in agendamento.servicos.all():
        programada = EdicaoProgramada.objects.filter(servico=servico).first()
        if programada:
            ids = _reprecificar_series(
                servico.pk, [(date.min, *valores_do_servico(servico, base))], linha_do_tempo(servico), ids)


def atualizar_servico(id, dados, simular=False):
    """Salva o serviço. Com aPartirDe, o preço e a duração novos ficam programados para esse dia
    (nome, símbolo e complementar mudam na hora). Os atendimentos avulsos já marcados ficam como estão;
    nas séries recorrentes, as datas a partir de quando a mudança vale passam a ter os valores novos.
    Devolve o serviço e os atendimentos que ficaram em conflito (duração maior que o espaço)."""
    servico = Servico.objects.filter(pk=id, removido=False).first() if str(id).isdigit() else None
    if not servico:
        raise Recusado("Esse serviço não existe mais.")
    campos = _campos_do_servico(servico.pk, dados)
    a_partir_de = None
    if dados.get("aPartirDe"):
        a_partir_de = ler_data(dados.get("aPartirDe"), "Escolha o dia em que os valores novos começam.")
        if a_partir_de <= timezone.localdate():
            raise Recusado("Escolha um dia depois de hoje. Para valer já, salve sem programar.")
        if (a_partir_de - timezone.localdate()).days > 730:
            raise Recusado("Escolha um dia dentro dos próximos 2 anos.")

    def mudanca():
        _travar_profissionais(Profissional.objects.values_list("id", flat=True))
        antes = linha_do_tempo(servico)
        preco, duracao = campos.pop("preco"), campos.pop("duracao")
        for campo, valor in campos.items():
            setattr(servico, campo, valor)
        if a_partir_de:
            EdicaoProgramada.objects.update_or_create(
                servico=servico, defaults={"a_partir_de": a_partir_de, "preco": preco, "duracao": duracao})
        else:
            servico.preco, servico.duracao = preco, duracao
        servico.save()
        # Edição que não muda nada em relação ao que já vale não precisa ficar guardada.
        EdicaoProgramada.objects.filter(servico=servico, preco=servico.preco, duracao=servico.duracao).delete()
        _reprecificar_series(servico.pk, antes, linha_do_tempo(servico))

    conflitos = _com_simulacao(mudanca, simular, encavalados=True)
    servico = Servico.objects.select_related("programada").get(pk=servico.pk)
    return servico, conflitos


def valores_atuais_nas_series(aplicar=False, ids=None):
    """Séries recorrentes cujo preço ou duração difere da soma atual dos serviços (comando
    atualizar_valores_das_series). Com aplicar, as próximas datas passam a ter a soma atual;
    as que já passaram ficam como estão. Atenção: tempo e valor ajustados à mão também viram a soma."""
    estado = agenda.carregar_estado()
    series = (Agendamento.objects.exclude(frequencia="nenhuma").filter(Q(ate__isnull=True) | Q(ate__gt=estado.hoje))
              .select_related("profissional").prefetch_related("servicos"))
    if ids:
        series = series.filter(pk__in=ids)
    mudancas = []
    for serie in series:
        servicos = list(serie.servicos.all())
        proxima = _primeira_a_partir(serie, estado.hoje, estado)
        if not servicos or any(servico.removido for servico in servicos) or proxima is None:
            continue
        preco, duracao = somar_servicos(servicos, proxima)
        if (preco, duracao) == (serie.preco, serie.duracao):
            continue
        mudancas.append({"id": serie.pk, "cliente": serie.cliente_nome, "profissional": serie.profissional.nome,
                         "proxima": proxima, "antes": (serie.preco, serie.duracao), "depois": (preco, duracao)})
        if aplicar:
            with transaction.atomic():
                pedaco = _pedaco_a_partir(serie, estado.hoje, estado)
                pedaco.preco, pedaco.duracao = preco, duracao
                pedaco.save(update_fields=["preco", "duracao"])
                seguir_programadas(pedaco, proxima)
    return mudancas


def cancelar_programada(id):
    """Desiste da edição programada: as séries voltam aos valores de antes nas datas dela."""
    servico = Servico.objects.filter(pk=id, removido=False).first() if str(id).isdigit() else None
    if not servico:
        raise Recusado("Esse serviço não existe mais.")

    def mudanca():
        _travar_profissionais(Profissional.objects.values_list("id", flat=True))
        antes = linha_do_tempo(servico)
        EdicaoProgramada.objects.filter(servico=servico).delete()
        _reprecificar_series(servico.pk, antes, linha_do_tempo(servico))
    return _com_simulacao(mudanca, False, encavalados=True)


def remover_servico(id):
    """Só marca como removido, para os atendimentos antigos continuarem mostrando o nome."""
    with transaction.atomic():
        ativos = list(Servico.objects.select_for_update().filter(removido=False))
        servico = next((item for item in ativos if str(item.pk) == str(id)), None)
        if not servico:
            raise Recusado("Esse serviço não existe mais.")
        if len(ativos) == 1:
            raise Recusado("Mantenha pelo menos um serviço para os clientes escolherem.")
        if not servico.complementar and not any(not item.complementar for item in ativos if item != servico):
            raise Recusado("Mantenha pelo menos um serviço que não seja complementar.")
        servico.removido = True
        servico.save(update_fields=["removido"])
        EdicaoProgramada.objects.filter(servico=servico).delete()


# Produtos

FOTO_MAXIMA = 3 * 1024 * 1024  # bytes; o painel já reduz a foto para 900px antes de mandar


def ler_foto(endereco, nome="produto"):
    """Foto em data URL (data:image/jpeg;base64,...) -> arquivo pronto para o ImageField.

    Abre com o Pillow para garantir que é mesmo uma imagem, e não outra coisa com a extensão trocada.
    """
    achado = re.fullmatch(r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)", str(endereco or ""))
    if not achado:
        raise Recusado("Use uma foto JPG, PNG ou WebP.")
    try:
        bruto = base64.b64decode(achado[2], validate=True)
    except binascii.Error:
        raise Recusado("Não deu para ler essa foto.") from None
    if len(bruto) > FOTO_MAXIMA:
        raise Recusado("A foto é grande demais. Tente outra.")
    try:
        Image.open(BytesIO(bruto)).verify()
    except (UnidentifiedImageError, OSError, SyntaxError):
        raise Recusado("Não deu para ler essa foto.") from None
    return ContentFile(bruto, name=f"{nome}.{'jpg' if achado[1] == 'jpeg' else achado[1]}")

def _campos_do_produto(dados):
    nome = str(dados.get("nome") or "").strip()
    preco = ler_valor(dados.get("preco"))
    if not nome:
        raise Recusado("Informe o nome do produto.")
    if preco is None or preco <= 0:
        raise Recusado("Informe um preço maior que zero.")
    return {"nome": nome[:80], "preco": preco, "descricao": str(dados.get("descricao") or "").strip()[:200]}


def criar_produto(dados):
    produto = Produto(**_campos_do_produto(dados))
    if dados.get("foto"):
        produto.foto = ler_foto(dados["foto"])
    produto.save()
    return produto


def _trocar_foto(objeto, foto, nome):
    """foto: data URL troca, vazio/None tira. Apaga o arquivo antigo do disco."""
    nova = ler_foto(foto, nome) if foto else None
    if objeto.foto:
        objeto.foto.delete(save=False)
    objeto.foto = nova


def atualizar_produto(id, dados):
    """foto: ausente mantém a atual, null remove, data URL troca."""
    produto = _buscar(Produto, id, "Esse produto não existe mais.")
    for campo, valor in _campos_do_produto(dados).items():
        setattr(produto, campo, valor)
    if "foto" in dados:
        _trocar_foto(produto, dados["foto"], "produto")
    produto.save()
    return produto


def remover_produto(id):
    produto = Produto.objects.filter(pk=id).first() if str(id).isdigit() else None
    if produto:
        if produto.foto:
            produto.foto.delete(save=False)
        produto.delete()


# Profissionais (incluir e tirar barbeiro, e criar o login, fica no admin)

def atualizar_profissional(id, dados):
    """Nome, descrição e foto que aparecem no /agendar. foto: ausente mantém, null tira, data URL troca."""
    profissional = _buscar(Profissional, id, "Profissional inválido.")
    nome = str(dados.get("nome") or "").strip()
    if len(nome) < 2:
        raise Recusado("Informe o nome do profissional.")
    profissional.nome = nome[:40]
    profissional.descricao = str(dados.get("descricao") or "").strip()[:80]
    if "foto" in dados:
        _trocar_foto(profissional, dados["foto"], profissional.id)
    profissional.save()
    return profissional


# LGPD

CLIENTE_REMOVIDO = "Cliente removido"
TELEFONE_REMOVIDO = "0000000000"


def chave_do_cliente(telefone, nome):
    """Quem é o cliente: o WhatsApp ou, para quem foi marcado sem número, o nome."""
    return telefone or f"nome:{' '.join(nome.split()).casefold()}"


def _do_cliente(chave):
    if chave.startswith("nome:"):
        return Agendamento.objects.filter(pk__in=[
            item.pk for item in Agendamento.objects.filter(cliente_telefone="")
            if chave_do_cliente("", item.cliente_nome) == chave])
    return Agendamento.objects.filter(cliente_telefone=chave)


def anonimizar_cliente(telefone, nome=""):
    """Direito de apagar (LGPD, art. 18): tira o nome e o WhatsApp do cliente de todos os atendimentos.
    Sem telefone, o cliente é achado pelo nome entre os atendimentos sem número.

    Os atendimentos que já aconteceram continuam nos relatórios, sem identificação. Os que ainda
    vão acontecer são cancelados, porque não dá mais para avisar ninguém.
    """
    telefone = so_digitos(telefone)
    if telefone == TELEFONE_REMOVIDO or not (re.fullmatch(r"\d{10,11}", telefone) or (not telefone and nome.strip())):
        raise Recusado("Informe o WhatsApp do cliente, com DDD.")
    hoje = timezone.localdate()
    with transaction.atomic():
        do_cliente = _do_cliente(chave_do_cliente(telefone, nome))
        do_cliente.filter(frequencia="nenhuma", data__gte=hoje).delete()
        do_cliente.exclude(frequencia="nenhuma").filter(data__gte=hoje).delete()
        do_cliente.exclude(frequencia="nenhuma").filter(Q(ate__isnull=True) | Q(ate__gt=hoje)).update(ate=hoje)
        return do_cliente.update(cliente_nome=CLIENTE_REMOVIDO, cliente_telefone=TELEFONE_REMOVIDO)


def _ultima_data(agendamento):
    """Último dia em que o atendimento acontece (ou None, se a série não tem fim)."""
    if agendamento.frequencia == "nenhuma":
        return agendamento.data
    fim_da_serie = (agenda.datas_da_serie(agendamento.data, agendamento.frequencia, agendamento.vezes)[-1]
                    if agendamento.vezes else None)
    limites = [data for data in (fim_da_serie, agendamento.ate) if data]
    return min(limites) if limites else None


def anonimizar_antigos(dias=None):
    """Prazo de guarda (LGPD): tira nome e WhatsApp de quem não tem atendimento há mais de `dias`.

    Conta pelo cliente (telefone, ou o nome de quem não tem número), não pelo atendimento: o
    cliente fiel que voltou mês passado continua com o histórico inteiro.
    """
    dias = settings.LGPD_GUARDA_DIAS if dias is None else dias
    limite = timezone.localdate() - timedelta(days=dias)
    ultima_por_cliente, ids_por_cliente = {}, {}
    for agendamento in Agendamento.objects.exclude(cliente_telefone=TELEFONE_REMOVIDO):
        chave = chave_do_cliente(agendamento.cliente_telefone, agendamento.cliente_nome)
        ultima = _ultima_data(agendamento)
        anterior = ultima_por_cliente.get(chave, date.min)
        ultima_por_cliente[chave] = date.max if ultima is None else max(anterior, ultima)
        ids_por_cliente.setdefault(chave, []).append(agendamento.pk)
    antigos = [pk for chave, ultima in ultima_por_cliente.items() if ultima < limite for pk in ids_por_cliente[chave]]
    return Agendamento.objects.filter(pk__in=antigos).update(
        cliente_nome=CLIENTE_REMOVIDO, cliente_telefone=TELEFONE_REMOVIDO)


# Ferramentas de teste (só com DJANGO_DEBUG=1)

@transaction.atomic
def carregar_exemplo(agendamentos):
    """Troca todos os atendimentos pelos de exemplo (web/exemplo.js). Grava direto, sem as
    travas de horário no passado, porque o exemplo inclui meses que já passaram."""
    Agendamento.objects.all().delete()
    servicos = {str(servico.id): servico for servico in Servico.objects.all()}
    for item in agendamentos:
        repeticao = item.get("repeticao") or {}
        agendamento = Agendamento.objects.create(
            cliente_nome=item["cliente"]["nome"], cliente_telefone=item["cliente"]["telefone"],
            profissional_id=item["profissionalId"], data=date.fromisoformat(item["data"]),
            inicio=time.fromisoformat(item["inicio"]), duracao=item["duracao"], preco=ler_valor(item["preco"]),
            frequencia=repeticao.get("frequencia", "nenhuma"), vezes=repeticao.get("vezes", 1),
            ate=date.fromisoformat(item["ate"]) if item.get("ate") else None,
            origem=item.get("origem", "cliente"),
            criado_em=datetime.fromisoformat(item["criadoEm"]) if item.get("criadoEm") else timezone.now(),
        )
        agendamento.servicos.set([servicos[str(id)] for id in item["servicos"] if str(id) in servicos])
        Excecao.objects.bulk_create(
            [Excecao(agendamento=agendamento, data=date.fromisoformat(data)) for data in item.get("excecoes", [])])
    return len(agendamentos)


@transaction.atomic
def apagar_dados_de_teste():
    """Apaga atendimentos, ausências e bloqueios. Serviços, produtos e expedientes ficam."""
    Agendamento.objects.all().delete()
    Ausencia.objects.all().delete()
    Bloqueio.objects.all().delete()
