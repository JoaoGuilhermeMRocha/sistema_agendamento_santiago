// Regras de agenda compartilhadas pelo agendamento do cliente e pelo painel.
// Funções puras: recebem o estado e não gravam nada.
import { config } from "./config.js";

export const pad = valor => String(valor).padStart(2, "0");
export const paraChave = data => `${data.getFullYear()}-${pad(data.getMonth() + 1)}-${pad(data.getDate())}`;
export const daChave = chave => {
  const [ano, mes, dia] = chave.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
};
export const chaveValida = chave => /^\d{4}-\d{2}-\d{2}$/.test(chave) && paraChave(daChave(chave)) === chave;
export const hoje = () => paraChave(new Date());
export const minutos = hora => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
export const horaTexto = total => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
export const sobrepoe = (inicio, fim, outroInicio, outroFim) => inicio < outroFim && outroInicio < fim;

export function somarDias(chave, dias) {
  const data = daChave(chave);
  data.setDate(data.getDate() + dias);
  return paraChave(data);
}

function diasEntre(de, ate) {
  const [a, b] = [daChave(de), daChave(ate)];
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
    Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
}

const formatadores = new Map();
export function formatarData(chave, opcoes = { day: "2-digit", month: "2-digit" }) {
  const id = JSON.stringify(opcoes);
  if (!formatadores.has(id)) formatadores.set(id, new Intl.DateTimeFormat("pt-BR", opcoes));
  return formatadores.get(id).format(daChave(chave));
}

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatarMoeda = valor => moeda.format(valor);

// Serviço removido some das opções, mas continua existindo para os atendimentos antigos.
export const servicosAtivos = estado => estado.servicos.filter(servico => !servico.removido);
export const servicoPorId = (estado, id) => estado.servicos.find(servico => servico.id === id);
export const profissionalPorId = id => config.profissionais.find(pessoa => pessoa.id === id);

// Complementar (pezinho, sobrancelha...) só vale junto com um serviço comum.
export const temServicoComum = (estado, ids) => ids.some(id => servicoPorId(estado, id)?.complementar === false);

// Preço e duração do serviço num dia: a edição programada vale a partir da data dela (o servidor faz a mesma conta).
export function valoresDoServico(servico, data) {
  const programada = servico.programada;
  return programada && data && data >= programada.aPartirDe ? programada : servico;
}

// Sem data, soma os valores de hoje.
export function somarServicos(estado, ids, data = null) {
  const lista = ids.map(id => servicoPorId(estado, id)).filter(Boolean);
  const valores = lista.map(servico => valoresDoServico(servico, data));
  return {
    lista,
    nomes: lista.map(servico => servico.nome).join(" + "),
    duracao: valores.reduce((total, item) => total + item.duracao, 0),
    preco: valores.reduce((total, item) => total + item.preco, 0)
  };
}

const INTERVALO = { semanal: 7, quinzenal: 14, trissemanal: 21 };
export const FREQUENCIAS = {
  nenhuma: "Só desta vez",
  semanal: "Toda semana",
  quinzenal: "A cada 15 dias",
  trissemanal: "A cada 3 semanas",
  mensal: "Todo mês"
};

// A repetição mensal segue o dia da semana do mês ("toda 3ª terça"), para nunca cair
// num dia fechado nem num dia 31 que não existe. A 5ª ocorrência vira "a última do mês".
function regraMensal(chave) {
  const data = daChave(chave);
  const ordem = Math.ceil(data.getDate() / 7);
  return { diaSemana: data.getDay(), ordem: ordem === 5 ? -1 : ordem };
}

function dataMensal(ano, mes, { diaSemana, ordem }) {
  if (ordem === -1) {
    const ultimo = new Date(ano, mes + 1, 0);
    return paraChave(new Date(ano, mes, ultimo.getDate() - (ultimo.getDay() - diaSemana + 7) % 7));
  }
  const avanco = (diaSemana - new Date(ano, mes, 1).getDay() + 7) % 7;
  return paraChave(new Date(ano, mes, 1 + avanco + (ordem - 1) * 7));
}

const NOMES_DOS_DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function descreverMensal(chave) {
  const { diaSemana, ordem } = regraMensal(chave);
  const masculino = diaSemana === 0 || diaSemana === 6;
  const posicao = ordem === -1 ? (masculino ? "último" : "última") : `${ordem}${masculino ? "º" : "ª"}`;
  return `${masculino ? "Todo" : "Toda"} ${posicao} ${NOMES_DOS_DIAS[diaSemana]} do mês`;
}

export function descreverRepeticao({ frequencia, vezes }, primeira = null) {
  if (frequencia === "nenhuma") return FREQUENCIAS.nenhuma;
  const nome = frequencia === "mensal" && primeira ? descreverMensal(primeira) : FREQUENCIAS[frequencia];
  return `${nome} · ${vezes == null ? "sem data para terminar" : `${vezes} atendimentos`}`;
}

// Data da ocorrência número "indice" (0 = a primeira) de uma série.
export function dataDaOcorrencia(primeira, frequencia, indice) {
  if (frequencia !== "mensal") return somarDias(primeira, indice * INTERVALO[frequencia]);
  const base = daChave(primeira);
  return dataMensal(base.getFullYear(), base.getMonth() + indice, regraMensal(primeira));
}

// O contrário de dataDaOcorrencia, para uma data que cai na regra.
export function indiceDaOcorrencia(primeira, frequencia, data) {
  if (frequencia !== "mensal") return Math.floor(diasEntre(primeira, data) / INTERVALO[frequencia]);
  const [inicio, atual] = [daChave(primeira), daChave(data)];
  return (atual.getFullYear() - inicio.getFullYear()) * 12 + atual.getMonth() - inicio.getMonth();
}

// Datas de uma série a partir da primeira. Sem número de vezes, vai até o horizonte configurado.
export function datasDaSerie(primeira, { frequencia, vezes }) {
  if (frequencia === "nenhuma") return [primeira];

  const limite = somarDias(primeira, config.agenda.horizonteRecorrenciaDias);
  const datas = [];
  for (let indice = 0; vezes == null || indice < vezes; indice++) {
    const data = dataDaOcorrencia(primeira, frequencia, indice);
    if (vezes == null && data > limite) break;
    datas.push(data);
  }
  return datas;
}

// Primeira data da regra, a partir de "primeira", que cai em "alvo" ou depois.
function primeiraOcorrenciaDesde(primeira, frequencia, alvo) {
  if (frequencia === "mensal") {
    const base = daChave(primeira);
    const regra = regraMensal(primeira);
    for (let indice = 0; ; indice++) {
      const data = dataMensal(base.getFullYear(), base.getMonth() + indice, regra);
      if (data >= alvo) return data;
    }
  }
  const passos = Math.ceil(Math.max(0, diasEntre(primeira, alvo)) / INTERVALO[frequencia]);
  return somarDias(primeira, passos * INTERVALO[frequencia]);
}

// Onde começa a série quando um atendimento avulso vira recorrente: nele mesmo, se é de hoje
// ou futuro; se já passou, na próxima data da regra (o que passou não é recriado).
export function inicioDaRecorrencia(agendamento, frequencia) {
  if (agendamento.data >= hoje()) return agendamento.data;
  const data = primeiraOcorrenciaDesde(agendamento.data, frequencia, hoje());
  const agora = new Date();
  const jaPassou = data === hoje() && minutos(agendamento.inicio) <= agora.getHours() * 60 + agora.getMinutes();
  return jaPassou ? primeiraOcorrenciaDesde(agendamento.data, frequencia, somarDias(hoje(), 1)) : data;
}

// Segunda-feira da semana da data: o painel mostra a semana de segunda a domingo.
export const inicioDaSemana = chave => somarDias(chave, -((daChave(chave).getDay() + 6) % 7));

export function ocorreEm(agendamento, data) {
  if (data < agendamento.data || (agendamento.ate && data >= agendamento.ate) ||
      agendamento.excecoes.includes(data)) return false;

  const { frequencia, vezes } = agendamento.repeticao;
  if (frequencia === "nenhuma") return data === agendamento.data;

  let indice;
  if (frequencia === "mensal") {
    const [primeira, atual] = [daChave(agendamento.data), daChave(data)];
    if (dataMensal(atual.getFullYear(), atual.getMonth(), regraMensal(agendamento.data)) !== data) return false;
    indice = (atual.getFullYear() - primeira.getFullYear()) * 12 + atual.getMonth() - primeira.getMonth();
  } else {
    const dias = diasEntre(agendamento.data, data);
    if (dias % INTERVALO[frequencia]) return false;
    indice = dias / INTERVALO[frequencia];
  }
  return vezes == null || indice < vezes;
}

export function atendimentosDoDia(estado, data) {
  return estado.agendamentos
    .filter(agendamento => ocorreEm(agendamento, data))
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
}

export function expedienteDoDia(estado, profissionalId, data) {
  return estado.expedientes[profissionalId]?.[daChave(data).getDay()] || null;
}

// Bloqueio ou ausência sem horas vale para o dia inteiro: nunca deixa o intervalo livre.
function intervaloLivre(item, inicio, fim) {
  return Boolean(item.horaInicio) && !sobrepoe(inicio, fim, minutos(item.horaInicio), minutos(item.horaFim));
}

// A pausa só fecha o site: pelo painel, os barbeiros marcam nela (o servidor decide, em na_pausa).
export const naPausa = (expediente, inicio, fim) => Boolean(expediente?.pausaInicio) &&
  sobrepoe(inicio, fim, minutos(expediente.pausaInicio), minutos(expediente.pausaFim));

// Por que o profissional não atende nesse intervalo, sem contar outros clientes. null = pode atender.
// A pausa não entra: no painel ela é horário livre.
export function motivoIndisponivel(estado, profissionalId, data, inicio, duracao) {
  const expediente = expedienteDoDia(estado, profissionalId, data);
  if (!expediente) return "Dia de folga do profissional";

  const fim = inicio + duracao;
  if (inicio < minutos(expediente.inicio) || fim > minutos(expediente.fim)) return "Fora do expediente";

  const bloqueio = estado.bloqueios.find(item => item.data === data && !intervaloLivre(item, inicio, fim));
  if (bloqueio) return `Bloqueio: ${bloqueio.motivo}`;

  if (estado.ausencias.some(ausencia =>
      ausencia.profissionalId === profissionalId && data >= ausencia.inicio && data <= ausencia.fim &&
      !intervaloLivre(ausencia, inicio, fim))) return "Profissional ausente";
  return null;
}

export const conflitoDoAtendimento = (estado, agendamento, data) =>
  motivoIndisponivel(estado, agendamento.profissionalId, data, minutos(agendamento.inicio), agendamento.duracao);

// Atendimentos já marcados, de hoje até o horizonte, que caíram fora do horário de atendimento.
export function conflitosFuturos(estado) {
  const conflitos = [];
  for (let dia = 0; dia <= config.agenda.horizonteRecorrenciaDias; dia++) {
    const data = somarDias(hoje(), dia);
    for (const agendamento of atendimentosDoDia(estado, data)) {
      const motivo = conflitoDoAtendimento(estado, agendamento, data);
      if (motivo) conflitos.push({ agendamento, data, motivo });
    }
  }
  return conflitos;
}

// No painel, o dia de hoje vale inteiro: o que já passou também dá para marcar, para acertar a agenda
// no fim do dia. (Pelo site não: quem decide é o servidor.)
export function profissionalLivre(estado, profissionalId, data, inicio, duracao, ignorarId = null) {
  if (motivoIndisponivel(estado, profissionalId, data, inicio, duracao)) return false;

  if (data < hoje()) return false;

  const fim = inicio + duracao;
  return !estado.agendamentos.some(agendamento =>
    agendamento.id !== ignorarId && agendamento.profissionalId === profissionalId &&
    ocorreEm(agendamento, data) &&
    sobrepoe(inicio, fim, minutos(agendamento.inicio), minutos(agendamento.inicio) + agendamento.duracao)
  );
}

// Datas em que o profissional não pode atender nesse horário, com o motivo. Numa série,
// elas são puladas (viram exceção) em vez de recusar a série inteira.
export function datasIndisponiveis(estado, profissionalId, datas, inicio, duracao, ignorarId = null) {
  return datas
    .filter(data => !profissionalLivre(estado, profissionalId, data, inicio, duracao, ignorarId))
    .map(data => ({ data, motivo: motivoIndisponivel(estado, profissionalId, data, inicio, duracao) || "Horário já ocupado" }));
}

// Com profissional definido, só ele serve. Sem preferência, escolhe entre os livres no primeiro
// dia quem tem menos datas puladas na série e, depois, menos atendimentos nesse dia.
export function escolherProfissional(estado, preferidoId, datas, inicio, duracao) {
  if (!datas.length) return null;
  const candidatos = preferidoId ? [preferidoId] : config.profissionais.map(pessoa => pessoa.id);
  const livres = candidatos.filter(id => profissionalLivre(estado, id, datas[0], inicio, duracao));
  if (livres.length < 2) return livres[0] || null;

  const peso = id => [
    datasIndisponiveis(estado, id, datas.slice(1), inicio, duracao).length,
    atendimentosDoDia(estado, datas[0]).filter(agendamento => agendamento.profissionalId === id).length
  ];
  return livres.sort((a, b) => {
    const [pa, pb] = [peso(a), peso(b)];
    return pa[0] - pb[0] || pa[1] - pb[1];
  })[0];
}

// Só o dia conta: numa série, as outras datas que não derem são puladas.
export function horariosLivres(estado, { data, duracao, profissionalId }) {
  if (!duracao) return [];
  const ids = profissionalId ? [profissionalId] : config.profissionais.map(pessoa => pessoa.id);
  const expedientes = ids.map(id => expedienteDoDia(estado, id, data)).filter(Boolean);
  if (!expedientes.length) return [];

  const primeiro = Math.min(...expedientes.map(item => minutos(item.inicio)));
  const ultimo = Math.max(...expedientes.map(item => minutos(item.fim)));
  // Além da grade de 15 em 15, o fim de cada atendimento do dia: encaixa logo depois sem deixar buraco.
  const candidatos = new Set();
  for (let inicio = primeiro; inicio + duracao <= ultimo; inicio += config.agenda.intervaloMinutos) candidatos.add(inicio);
  for (const agendamento of atendimentosDoDia(estado, data)) {
    if (ids.includes(agendamento.profissionalId)) candidatos.add(minutos(agendamento.inicio) + agendamento.duracao);
  }
  return [...candidatos].sort((a, b) => a - b)
    .filter(inicio => escolherProfissional(estado, profissionalId, [data], inicio, duracao))
    .map(horaTexto);
}

export function diaFechado(estado, data, profissionalId = null) {
  const ids = profissionalId ? [profissionalId] : config.profissionais.map(pessoa => pessoa.id);
  return ids.every(id => !expedienteDoDia(estado, id, data)) ||
    estado.bloqueios.some(bloqueio => bloqueio.data === data && !bloqueio.horaInicio);
}
