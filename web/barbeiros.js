import { config } from "./config.js";
import {
  FREQUENCIAS, atendimentosDoDia, conflitoDoAtendimento, daChave, dataDaOcorrencia, datasDaSerie, datasIndisponiveis,
  descreverMensal, indiceDaOcorrencia,
  descreverRepeticao, diaFechado, escolherProfissional, expedienteDoDia, formatarData, formatarMoeda, hoje, horaTexto, horariosLivres,
  inicioDaRecorrencia, inicioDaSemana, minutos, motivoIndisponivel, naPausa, paraChave, profissionalPorId, servicoPorId,
  servicosAtivos, somarDias, somarServicos, temServicoComum
} from "./agenda.js";
import {
  ICONES_DE_SERVICO, aoMudar, apagarDadosDeTeste, cancelarData, cancelarProgramada, carregar, carregarExemplo, criarAgendamento, criarAusencia,
  criarBloqueio, atualizarProduto, atualizarProfissional, atualizarServico, criarProduto, criarServico, encerrarRepeticao, entrar, removerAusencia,
  ajustarAtendimento, reagendar, removerBloqueio, removerProduto, removerServico, sair, salvarExpediente, salvarTelefone,
  tornarRecorrente
} from "./dados.js";
import {
  $, aplicarIcones, avisar, capitalizar, confirmarNoBotao, el, formatarTelefone, icone, linkWhatsApp,
  mascararTelefone, preencherMarca
} from "./ui.js";
import { atualizarRelatorios, iniciarRelatorios } from "./relatorios.js";
import { gerarExemplo } from "./exemplo.js";

const DIAS_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const ORDEM_DA_SEMANA = [1, 2, 3, 4, 5, 6, 0];

/* Entrar */

// Mostra a tela de entrar e só termina quando o login dá certo.
function pedirLogin(mensagem) {
  const form = $("#formEntrar");
  const erro = form.querySelector(".campo__erro");
  const botao = form.querySelector('[type="submit"]');
  document.body.dataset.entrar = "";
  $("#entrar").hidden = false;
  erro.textContent = mensagem;
  form.elements.usuario.focus();
  return new Promise(resolver => {
    form.onsubmit = async evento => {
      evento.preventDefault();
      if (botao.disabled) return;
      botao.disabled = true;
      const retorno = await entrar(form.elements.usuario.value.trim(), form.elements.senha.value);
      botao.disabled = false;
      erro.textContent = retorno.ok ? "" : retorno.erro;
      if (!retorno.ok) return;
      form.reset();
      resolver();
    };
  });
}

// O painel só começa a ser montado depois que o estado chega do servidor (o resto do arquivo espera aqui).
async function carregarPainel() {
  let resposta = await carregar();
  while (!resposta.ok) {
    await pedirLogin(resposta.status === 401 ? "" : resposta.erro);
    resposta = await carregar();
  }
  delete document.body.dataset.entrar;
  $("#entrar").hidden = true;
  return resposta;
}

let estado = await carregarPainel();
const visao = {
  // Profissional com a agenda aberta (coluna larga); os colegas ficam numa faixa estreita ao lado.
  // Começa com quem entrou; o administrador começa com o primeiro.
  aberto: config.profissionais.some(pessoa => pessoa.id === estado.eu.profissionalId)
    ? estado.eu.profissionalId : config.profissionais[0].id,
  // Dia escolhido: no celular a agenda mostra só ele; no computador, a semana dele.
  dia: hoje(),
  // Para que lado o quadro desliza ao trocar de dia ou de semana (-1, 0 ou 1).
  direcao: 0,
  // Mês mostrado no mini calendário (pode ser outro que o do dia escolhido).
  ano: new Date().getFullYear(),
  mes: new Date().getMonth(),
  profissionalExpediente: config.profissionais[0].id,
  profissionalPerfil: config.profissionais[0].id
};

const indiceProfissional = id => config.profissionais.findIndex(pessoa => pessoa.id === id);
const nomeProfissional = id => profissionalPorId(id)?.nome ?? "—";
const opcoesProfissionais = () => config.profissionais.map(pessoa => el("option", { value: pessoa.id }, pessoa.nome));

async function recarregar() {
  const novo = await carregar();
  if (novo.ok) estado = novo;
}

// Espera a resposta do servidor: no erro, mostra a mensagem; no acerto, recarrega o estado e avisa.
async function resultado(pedido, mensagem, alvoErro) {
  const retorno = await pedido;
  if (alvoErro) alvoErro.textContent = retorno.ok ? "" : retorno.erro;
  if (!retorno.ok) {
    avisar(retorno.erro, "erro");
    // A sessão acabou (expirou ou alguém saiu em outra aba): volta para a tela de entrar.
    if (retorno.status === 401) setTimeout(() => location.reload(), 1500);
    return false;
  }
  await recarregar();
  avisar(typeof mensagem === "function" ? mensagem(retorno) : mensagem);
  return true;
}

// "Ficou de fora: 28/11 (profissional ausente)": as datas da série que foram puladas.
function textoPuladas(puladas = []) {
  if (!puladas.length) return "";
  const lista = puladas.slice(0, 3).map(({ data, motivo }) => `${formatarData(data)} (${motivo.toLowerCase()})`).join(", ");
  return ` Ficou de fora: ${lista}${puladas.length > 3 ? ` e mais ${puladas.length - 3}` : ""}.`;
}
const comPuladas = texto => retorno => texto + textoPuladas(retorno.puladas);

// Trava o botão de envio do formulário enquanto o servidor responde, contra toque duplo.
async function enviando(form, tarefa) {
  const botao = form.querySelector('[type="submit"]');
  if (botao.disabled) return;
  botao.disabled = true;
  try {
    await tarefa();
  } finally {
    botao.disabled = false;
  }
}

/* Abas */

function abrirAba(nome) {
  const aba = document.querySelector(`[data-secao="${nome}"]`) ? nome : "agenda";
  for (const secao of document.querySelectorAll("[data-secao]")) secao.hidden = secao.dataset.secao !== aba;
  for (const link of document.querySelectorAll("[data-aba]")) {
    if (link.dataset.aba === aba) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.body.dataset.aba = aba;
  // Escondido, o quadro não tem tamanho; a escala só pode ser calculada com a aba aberta.
  if (aba === "agenda") ajustarEscala();
  if (aba === "relatorios") atualizarRelatorios();
  window.scrollTo({ top: 0 });
}

window.addEventListener("hashchange", () => abrirAba(location.hash.slice(1)));

/* Agenda: no computador, a semana em colunas; no celular, um dia. Em cada dia, uma coluna por profissional:
   a de quem está aberto é larga, a dos colegas é uma faixa estreita que abre com um toque. */

const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const CELULAR = matchMedia("(max-width: 899px)");
const visaoDiaria = () => CELULAR.matches;
const ROTULOS_INDISPONIVEL = {
  "Dia de folga do profissional": "Folga",
  "Profissional ausente": "Ausente"
};

const agoraEmMinutos = () => new Date().getHours() * 60 + new Date().getMinutes();
const jaPassou = (data, horario) => data < hoje() || (data === hoje() && minutos(horario) <= agoraEmMinutos());

// Opções do seletor de horário. As que já passaram de hoje valem, mas vêm avisadas; sem uma escolha
// válida, fica marcado o próximo horário, e não o começo do dia.
function opcoesDeHorario(horarios, data, escolhido) {
  const marcado = horarios.includes(escolhido) ? escolhido
    : horarios.find(horario => !jaPassou(data, horario)) ?? horarios.at(-1);
  return horarios.map(horario => el("option", { value: horario, selected: horario === marcado },
    jaPassou(data, horario) ? `${horario} · já passou` : horario));
}
const semanaEscolhida = () => inicioDaSemana(visao.dia);
const diasDaSemana = () => Array.from({ length: 7 }, (_, indice) => somarDias(semanaEscolhida(), indice));
// Contagens, lista e conflitos da faixa de opções são de quem está aberto.
const doDia = data => atendimentosDoDia(estado, data).filter(item => item.profissionalId === visao.aberto);
const daColuna = coluna => atendimentosDoDia(estado, coluna.data).filter(item => coluna.ids.includes(item.profissionalId));
// O servidor manda o valor só dos atendimentos de quem está logado: nos dos colegas, preco vem null.
// Mudar o valor também é só do próprio atendimento (o servidor confere).
const podeMudarValor = profissionalId => estado.eu.administrador || estado.eu.profissionalId === profissionalId;
// "1.250,50" -> "1250.50" (o servidor confere se é número). Vazio -> null.
const lerPreco = texto => String(texto ?? "").trim() ? String(texto).replace(/\./g, "").replace(",", ".") : null;
const textoDoPreco = valor => valor.toFixed(2).replace(".", ",");
const somaDosValores = atendimentos => atendimentos.reduce((soma, item) => soma + (item.preco ?? 0), 0);
const temValor = atendimentos => atendimentos.some(item => item.preco != null);

// Cada coluna do quadro é um dia e um profissional; as dos colegas vêm recolhidas. No computador, dia em
// que ninguém trabalha nem tem atendimento vira uma coluna só, estreita (fechada).
function colunasDoQuadro() {
  const ids = config.profissionais.map(pessoa => pessoa.id);
  const diaria = visaoDiaria();
  return (diaria ? [visao.dia] : diasDaSemana()).flatMap(data => {
    const fechado = !diaria && ids.every(id => diaFechado(estado, data, id)) && !atendimentosDoDia(estado, data).length;
    return fechado
      ? [{ data, ids, fechada: true }]
      : ids.map(id => ({ data, ids: [id], recolhida: id !== visao.aberto }));
  });
}
const iconeDeServico = nome => icone(nome, `icone icone-servico icone-servico--${nome}`);
const pxPorMinuto = () => parseFloat(getComputedStyle($("#quadro")).getPropertyValue("--px-min")) || 1.6;

// Qual agenda fica aberta: um seletor deslizante com os profissionais. O cursor anda até a opção escolhida;
// dá para tocar, arrastar ou usar as setas do teclado. Tocar na faixa estreita de um colega faz o mesmo.
const OPCOES_DO_FILTRO = config.profissionais;

function escolherFiltro(id, focar = false) {
  if (visao.aberto !== id) {
    visao.aberto = id;
    desenharAgenda();
  }
  if (focar) $(`#filtroAgenda [aria-checked="true"]`).focus();
}

function montarFiltro() {
  const filtro = $("#filtroAgenda");
  filtro.hidden = OPCOES_DO_FILTRO.length < 2;
  filtro.style.setProperty("--opcoes", OPCOES_DO_FILTRO.length);
  filtro.replaceChildren(
    el("span", { class: "seletor__cursor", "aria-hidden": "true" }),
    ...OPCOES_DO_FILTRO.map(pessoa => el("button", {
      type: "button",
      class: "seletor__opcao",
      role: "radio",
      onclick: () => escolherFiltro(pessoa.id)
    },
    el("span", { class: "chip__cor", "data-profissional": indiceProfissional(pessoa.id) % 4 }),
    el("span", { class: "seletor__nome" }, pessoa.nome))));

  const opcaoNoPonto = evento => {
    const caixa = filtro.getBoundingClientRect();
    const indice = Math.floor((evento.clientX - caixa.left) / caixa.width * OPCOES_DO_FILTRO.length);
    return OPCOES_DO_FILTRO[Math.min(OPCOES_DO_FILTRO.length - 1, Math.max(0, indice))].id;
  };
  let arrastando = false;
  // Com o ponteiro capturado, o clique não chega ao botão: a escolha já acontece no toque.
  filtro.addEventListener("pointerdown", evento => {
    arrastando = true;
    filtro.setPointerCapture(evento.pointerId);
    escolherFiltro(opcaoNoPonto(evento));
  });
  filtro.addEventListener("pointermove", evento => {
    if (arrastando) escolherFiltro(opcaoNoPonto(evento));
  });
  filtro.addEventListener("pointerup", () => { arrastando = false; });
  filtro.addEventListener("pointercancel", () => { arrastando = false; });

  filtro.addEventListener("keydown", evento => {
    const atual = OPCOES_DO_FILTRO.findIndex(pessoa => pessoa.id === visao.aberto);
    const ultimo = OPCOES_DO_FILTRO.length - 1;
    const alvo = { ArrowLeft: atual - 1, ArrowUp: atual - 1, ArrowRight: atual + 1, ArrowDown: atual + 1, Home: 0, End: ultimo }[evento.key];
    if (alvo === undefined) return;
    evento.preventDefault();
    escolherFiltro(OPCOES_DO_FILTRO[Math.min(ultimo, Math.max(0, alvo))].id, true);
  });
}

function desenharFiltro() {
  const escolhida = OPCOES_DO_FILTRO.findIndex(pessoa => pessoa.id === visao.aberto);
  $("#filtroAgenda").style.setProperty("--escolhida", escolhida);
  $("#filtroAgenda").querySelectorAll(".seletor__opcao").forEach((opcao, indice) => {
    opcao.setAttribute("aria-checked", String(indice === escolhida));
    opcao.tabIndex = indice === escolhida ? 0 : -1;
  });
}

function irPara(data) {
  visao.direcao = Math.sign(data.localeCompare(visao.dia));
  visao.dia = data;
  abrirMiniCalendario(false);
  desenharAgenda();
}

// Escolher outra semana mantém o dia da semana (de terça para terça), para o celular não pular de dia.
const irParaSemana = segunda => irPara(somarDias(segunda, (daChave(visao.dia).getDay() + 6) % 7));

// Calendário e lista da semana abrem por cima do quadro, um de cada vez, sem mudar o tamanho dele.
const estaAberto = id => !$(`#${id}`).hidden;

function mostrarSuspenso(botao, aberto) {
  botao.setAttribute("aria-expanded", String(aberto));
  $(`#${botao.getAttribute("aria-controls")}`).hidden = !aberto;
}

function abrirMiniCalendario(aberto) {
  if (aberto) mostrarSuspenso($("#semanaResumo"), false);
  mostrarSuspenso($("#mesTitulo"), aberto);
  // Ao fechar sem escolher, volta para o mês do dia (ou da semana) escolhido.
  if (!aberto) {
    const meio = daChave(visaoDiaria() ? visao.dia : somarDias(semanaEscolhida(), 3));
    visao.ano = meio.getFullYear();
    visao.mes = meio.getMonth();
  }
  desenharMiniCalendario();
}

function abrirListaSemana(aberto) {
  if (aberto) abrirMiniCalendario(false);
  mostrarSuspenso($("#semanaResumo"), aberto);
}

document.addEventListener("pointerdown", evento => {
  if (estaAberto("painelCalendario") && !evento.target.closest("#miniCalendario")) abrirMiniCalendario(false);
  if (estaAberto("listaSemana") && !evento.target.closest("#resumoSemana")) abrirListaSemana(false);
});
document.addEventListener("keydown", evento => {
  if (evento.key !== "Escape") return;
  if (estaAberto("painelCalendario")) {
    abrirMiniCalendario(false);
    $("#mesTitulo").focus();
  }
  if (estaAberto("listaSemana")) {
    abrirListaSemana(false);
    $("#semanaResumo").focus();
  }
});

// Com o calendário fechado, as setas andam de dia (celular) ou de semana; aberto, andam de mês.
const setasAndamNaAgenda = () => !estaAberto("painelCalendario");
const temConflito = data => data >= hoje() && doDia(data).some(item => conflitoDoAtendimento(estado, item, data));

// No computador, cada linha do calendário é uma semana para escolher; no celular, cada dia é um botão.
function desenharMiniCalendario() {
  const primeiro = new Date(visao.ano, visao.mes, 1);
  const ultimo = paraChave(new Date(visao.ano, visao.mes + 1, 0));
  const mes = new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(primeiro).replace(".", "");
  $("#mesNome").textContent = `${capitalizar(mes)} ${visao.ano}`;
  const naAgenda = setasAndamNaAgenda();
  const diaria = visaoDiaria();
  const passo = diaria ? ["Dia anterior", "Próximo dia"] : ["Semana anterior", "Próxima semana"];
  $("#mesAnterior").setAttribute("aria-label", naAgenda ? passo[0] : "Mês anterior");
  $("#mesSeguinte").setAttribute("aria-label", naAgenda ? passo[1] : "Próximo mês");

  const diaDoCalendario = data => {
    const classes = ["mini-calendario__dia"];
    if (daChave(data).getMonth() !== visao.mes) classes.push("mini-calendario__dia--fora");
    if (data === hoje()) classes.push("mini-calendario__dia--hoje");
    if (temConflito(data)) classes.push("mini-calendario__dia--conflito");
    if (!diaria) return el("span", { class: classes.join(" ") }, daChave(data).getDate());
    return el("button", {
      type: "button",
      class: classes.join(" "),
      "aria-pressed": String(data === visao.dia),
      "aria-label": capitalizar(formatarData(data, { weekday: "long", day: "numeric", month: "long" })),
      onclick: () => irPara(data)
    }, daChave(data).getDate());
  };

  const semanas = [];
  for (let segunda = inicioDaSemana(paraChave(primeiro)); segunda <= ultimo; segunda = somarDias(segunda, 7)) {
    const domingo = somarDias(segunda, 6);
    const dias = Array.from({ length: 7 }, (_, indice) => diaDoCalendario(somarDias(segunda, indice)));
    semanas.push(diaria ? el("div", { class: "mini-calendario__semana" }, dias) : el("button", {
      type: "button",
      class: "mini-calendario__semana",
      "aria-pressed": String(segunda === semanaEscolhida()),
      "aria-label": `Semana de ${formatarData(segunda, { day: "numeric", month: "long" })} a ${formatarData(domingo, { day: "numeric", month: "long" })}`,
      onclick: () => irParaSemana(segunda)
    }, dias));
  }
  $("#semanasDoMes").replaceChildren(...semanas);
}

// Celular: faixa com os sete dias da semana do dia escolhido, com quantos atendimentos cada um tem.
function desenharDias() {
  if (!visaoDiaria()) return;
  $("#diasSemana").replaceChildren(...diasDaSemana().map(data => {
    const quantos = doDia(data).length;
    const classes = ["dias__dia"];
    if (data === hoje()) classes.push("dias__dia--hoje");
    if (diaFechado(estado, data, visao.aberto) && !quantos) classes.push("dias__dia--fechado");
    if (temConflito(data)) classes.push("dias__dia--conflito");
    return el("button", {
      type: "button",
      class: classes.join(" "),
      "aria-pressed": String(data === visao.dia),
      "aria-label": `${capitalizar(formatarData(data, { weekday: "long", day: "numeric", month: "long" }))}: ` +
        (quantos ? `${quantos} ${quantos === 1 ? "atendimento" : "atendimentos"}` : "nenhum atendimento"),
      onclick: () => irPara(data)
    },
    el("span", { class: "dias__semana" }, DIAS_CURTOS[daChave(data).getDay()]),
    el("strong", { class: "dias__numero numeros" }, daChave(data).getDate()),
    el("span", { class: "dias__quantos numeros" }, quantos || ""));
  }));
}

// Faixa de horas do quadro: do primeiro início ao último fim das colunas, em horas cheias.
function faixaDoQuadro(colunas) {
  let inicio = Infinity;
  let fim = -Infinity;
  for (const coluna of colunas) {
    for (const id of coluna.ids) {
      const expediente = expedienteDoDia(estado, id, coluna.data);
      if (!expediente) continue;
      inicio = Math.min(inicio, minutos(expediente.inicio));
      fim = Math.max(fim, minutos(expediente.fim));
    }
    for (const agendamento of daColuna(coluna)) {
      inicio = Math.min(inicio, minutos(agendamento.inicio));
      fim = Math.max(fim, minutos(agendamento.inicio) + agendamento.duracao);
    }
  }
  if (inicio === Infinity) return { inicio: 8 * 60, fim: 18 * 60 };
  return { inicio: Math.floor(inicio / 60) * 60, fim: Math.ceil(fim / 60) * 60 };
}

// Trechos em que ninguém da coluna atende: fora do expediente, folga, ausência ou bloqueio.
function trechosIndisponiveis(coluna, faixa, comRotulo = true) {
  const passo = config.agenda.intervaloMinutos;
  const trechos = [];
  for (let inicio = faixa.inicio; inicio < faixa.fim; inicio += passo) {
    const motivos = coluna.ids.map(id => motivoIndisponivel(estado, id, coluna.data, inicio, passo));
    if (motivos.some(motivo => !motivo)) continue;
    const motivo = motivos.every(item => item === motivos[0]) ? motivos[0] : "";
    const rotulo = !comRotulo ? "" : motivo.startsWith("Bloqueio: ") ? motivo.slice(10) : ROTULOS_INDISPONIVEL[motivo] ?? "";
    const anterior = trechos.at(-1);
    if (anterior && anterior.fim === inicio && anterior.rotulo === rotulo) anterior.fim += passo;
    else trechos.push({ inicio, fim: inicio + passo, rotulo });
  }
  return trechos;
}

// A pausa fecha só o site: no quadro ela aparece marcada, mas continua aceitando o toque para marcar.
function trechosDaPausa(coluna, faixa) {
  if (coluna.ids.length !== 1) return [];
  const passo = config.agenda.intervaloMinutos;
  const expediente = expedienteDoDia(estado, coluna.ids[0], coluna.data);
  const trechos = [];
  for (let inicio = faixa.inicio; inicio < faixa.fim; inicio += passo) {
    if (!naPausa(expediente, inicio, inicio + passo)) continue;
    const anterior = trechos.at(-1);
    if (anterior && anterior.fim === inicio) anterior.fim += passo;
    else trechos.push({ inicio, fim: inicio + passo });
  }
  return trechos;
}

// Escala mínima do quadro (pixels por minuto) e altura mínima de um bloco, para um serviço de 5 min
// continuar legível. A altura mínima também está no .bloco do barbeiros.css: mudou uma, mude a outra.
const ESCALA_MINIMA = { celular: 0.72, computador: 1 };
const ALTURA_MINIMA_BLOCO = 22;

// Atendimentos que se sobrepõem dividem a largura da coluna, lado a lado. Um bloco curto ocupa na tela
// mais que a sua duração (a altura mínima), então quem começa logo depois dele também vai para o lado.
function distribuirEmFaixas(atendimentos) {
  const escala = CELULAR.matches ? ESCALA_MINIMA.celular : ESCALA_MINIMA.computador;
  const minimo = Math.ceil(ALTURA_MINIMA_BLOCO / escala);
  const itens = atendimentos
    .map(agendamento => {
      const inicio = minutos(agendamento.inicio);
      return { agendamento, inicio, fim: inicio + agendamento.duracao, fimNaTela: inicio + Math.max(agendamento.duracao, minimo) };
    })
    .sort((a, b) => a.inicio - b.inicio || b.fim - a.fim);
  let grupo = [];
  let fimDoGrupo = -1;
  const fecharGrupo = () => {
    const faixas = Math.max(...grupo.map(item => item.faixa)) + 1;
    for (const item of grupo) item.faixas = faixas;
    grupo = [];
  };
  for (const item of itens) {
    if (grupo.length && item.inicio >= fimDoGrupo) fecharGrupo();
    let faixa = 0;
    while (grupo.some(outro => outro.faixa === faixa && outro.fimNaTela > item.inicio)) faixa++;
    item.faixa = faixa;
    grupo.push(item);
    fimDoGrupo = Math.max(fimDoGrupo, item.fimNaTela);
  }
  if (grupo.length) fecharGrupo();
  return itens;
}

// Na faixa estreita do colega, o atendimento é só uma barra na cor dele: mostra se está ocupado.
// O toque vai para a coluna, que abre a agenda dele.
function barraDoAtendimento(item, coluna, faixa) {
  const { agendamento } = item;
  const classes = ["bloco", "bloco--barra"];
  if (coluna.data >= hoje() && conflitoDoAtendimento(estado, agendamento, coluna.data)) classes.push("bloco--conflito");
  if (coluna.data < hoje() || (coluna.data === hoje() && item.fim <= agoraEmMinutos())) classes.push("bloco--passado");
  return el("span", {
    class: classes.join(" "),
    "aria-hidden": "true",
    "data-profissional": indiceProfissional(agendamento.profissionalId) % 4,
    style: `--inicio: ${item.inicio - faixa.inicio}; --duracao: ${agendamento.duracao}; --faixa: ${item.faixa}; --faixas: ${item.faixas}`
  });
}

function blocoDoAtendimento(item, coluna, faixa) {
  const { agendamento } = item;
  const { data } = coluna;
  const servicos = agendamento.servicos.map(id => servicoPorId(estado, id)).filter(Boolean);
  const repete = agendamento.repeticao.frequencia !== "nenhuma";
  const conflito = data >= hoje() && conflitoDoAtendimento(estado, agendamento, data);
  const passado = data < hoje() || (data === hoje() && item.fim <= agoraEmMinutos());
  const fim = horaTexto(item.fim);
  const classes = ["bloco"];
  if (conflito) classes.push("bloco--conflito");
  if (passado) classes.push("bloco--passado");
  // Dica do mouse no computador: o bloco corta o nome e só mostra os símbolos dos serviços.
  const dica = [
    agendamento.cliente.nome,
    `${agendamento.inicio}–${fim} · ${nomeProfissional(agendamento.profissionalId)}`,
    servicos.map(servico => servico.nome).join(" + "),
    repete && descreverRepeticao(agendamento.repeticao, agendamento.data),
    conflito && `⚠ ${conflito}`
  ].filter(Boolean).join("\n");

  return el("button", {
    type: "button",
    class: classes.join(" "),
    title: dica,
    "data-profissional": indiceProfissional(agendamento.profissionalId) % 4,
    style: `--inicio: ${item.inicio - faixa.inicio}; --duracao: ${agendamento.duracao}; --faixa: ${item.faixa}; --faixas: ${item.faixas}`,
    "aria-label": `${agendamento.inicio} a ${fim}, ${agendamento.cliente.nome}: ${servicos.map(servico => servico.nome).join(" + ")}, ` +
      `com ${nomeProfissional(agendamento.profissionalId)}${repete ? ", recorrente" : ""}${conflito ? `. ${conflito}` : ""}`,
    onclick: () => abrirDetalhe(agendamento.id, data)
  },
  el("span", { class: "bloco__linha" },
    // Nome inteiro: a barbearia diferencia os clientes de mesmo nome pelo sobrenome.
    el("strong", { class: "bloco__nome" }, agendamento.cliente.nome),
    el("span", { class: "bloco__simbolos" },
      conflito && icone("alerta", "icone icone--alerta"),
      repete && icone("repetir"),
      servicos.map(servico => iconeDeServico(servico.icone)))),
  el("span", { class: "bloco__hora numeros" },
    `${agendamento.inicio}–${fim}`, coluna.ids.length > 1 ? ` · ${nomeProfissional(agendamento.profissionalId)}` : ""));
}

function colunaDoQuadro(coluna, faixa, fechada) {
  const { data, recolhida } = coluna;
  const agora = agoraEmMinutos();
  const classes = ["quadro__coluna"];
  if (data < hoje()) classes.push("quadro__coluna--passado");
  if (fechada) classes.push("quadro__coluna--fechada");
  if (recolhida) classes.push("quadro__coluna--recolhida");
  const atendimentos = daColuna(coluna);
  return el("div", {
    class: classes.join(" "),
    "data-dia": data,
    // Coluna de um profissional só: o horário livre tocado já abre com ele escolhido.
    "data-profissional-id": coluna.ids.length === 1 ? coluna.ids[0] : null,
    "data-profissional": recolhida ? indiceProfissional(coluna.ids[0]) % 4 : null,
    title: recolhida ? `${nomeProfissional(coluna.ids[0])}: ${atendimentos.length || "nenhum"} ` +
      `${atendimentos.length === 1 ? "atendimento" : "atendimentos"}. ${matchMedia("(hover: hover)").matches ? "Clique" : "Toque"} para abrir` : null,
    style: `--minutos: ${faixa.fim - faixa.inicio}`
  },
  !recolhida && trechosDaPausa(coluna, faixa).map(trecho => el("div", {
    class: "quadro__pausa",
    title: "Pausa: o site não oferece esse horário, mas pelo painel dá para marcar",
    style: `--inicio: ${trecho.inicio - faixa.inicio}; --duracao: ${trecho.fim - trecho.inicio}`
  }, el("span", {}, "Pausa · só painel"))),
  trechosIndisponiveis(coluna, faixa, !recolhida).map(trecho => el("div", {
    class: "quadro__fechado",
    style: `--inicio: ${trecho.inicio - faixa.inicio}; --duracao: ${trecho.fim - trecho.inicio}`
  }, trecho.rotulo && el("span", {}, trecho.rotulo))),
  data === hoje() && agora > faixa.inicio && agora < faixa.fim &&
    el("div", { class: "quadro__agora", style: `--inicio: ${agora - faixa.inicio}` }),
  distribuirEmFaixas(atendimentos).map(item => recolhida
    ? barraDoAtendimento(item, coluna, faixa) : blocoDoAtendimento(item, coluna, faixa)));
}

// No computador, o cabeçalho do dia cobre as colunas dos profissionais dele (colunas = quantas).
function cabecalhoDoDia(data, atendimentos, fechada, colunas) {
  const classes = ["quadro__dia"];
  if (data === hoje()) classes.push("quadro__dia--hoje");
  if (fechada) classes.push("quadro__dia--fechado");
  return el("div", { class: classes.join(" "), style: `grid-column: span ${colunas}` },
    el("span", { class: "quadro__semana" }, DIAS_CURTOS[daChave(data).getDay()]),
    el("strong", { class: "quadro__numero numeros" }, daChave(data).getDate()),
    el("span", { class: "quadro__total numeros" }, atendimentos.length
      ? [String(atendimentos.length), temValor(atendimentos)
        ? el("span", { class: "quadro__valor" }, ` · ${formatarMoeda(somaDosValores(atendimentos))}`) : ""] : ""));
}

// No celular, o cabeçalho é o nome do profissional; no do colega (recolhido), tocar abre a agenda dele.
function cabecalhoDoProfissional(id, atendimentos, recolhida) {
  return el("button", {
    type: "button",
    class: `quadro__dia quadro__dia--profissional${recolhida ? " quadro__dia--recolhida" : ""}`,
    "aria-pressed": String(!recolhida),
    "aria-label": recolhida ? `Abrir a agenda de ${nomeProfissional(id)}` : `Agenda de ${nomeProfissional(id)}, aberta`,
    onclick: () => escolherFiltro(id)
  },
    el("span", { class: "quadro__profissional" },
      el("span", { class: "chip__cor", "data-profissional": indiceProfissional(id) % 4 }), el("span", {}, nomeProfissional(id))),
    // Na coluna estreita só cabe a quantidade.
    el("span", { class: "quadro__total numeros" }, atendimentos.length
      ? `${atendimentos.length}${!recolhida && temValor(atendimentos) ? ` · ${formatarMoeda(somaDosValores(atendimentos))}` : ""}` : ""));
}

function desenharQuadro() {
  const colunas = colunasDoQuadro();
  const faixa = faixaDoQuadro(colunas);
  // Dia fechado fica só com a largura do cabeçalho (se a semana toda está fechada, dividem o espaço).
  // A faixa do colega tem largura fixa (--coluna-recolhida).
  const todasFechadas = colunas.every(coluna => coluna.fechada);
  const estreita = coluna => coluna.fechada && !todasFechadas;
  const larguras = colunas.map(coluna => estreita(coluna) ? "max-content"
    : coluna.recolhida ? "var(--coluna-recolhida)" : "minmax(0, 1fr)");

  const cabecalhos = visaoDiaria()
    ? colunas.map(coluna => cabecalhoDoProfissional(coluna.ids[0], daColuna(coluna), coluna.recolhida))
    : diasDaSemana().map(data => {
      const doDiaNoQuadro = colunas.filter(coluna => coluna.data === data);
      return cabecalhoDoDia(data, doDia(data), estreita(doDiaNoQuadro[0]), doDiaNoQuadro.length);
    });

  const horas = [];
  for (let hora = faixa.inicio; hora < faixa.fim; hora += 60) {
    horas.push(el("span", { class: "numeros", style: `--inicio: ${hora - faixa.inicio}` }, horaTexto(hora)));
  }

  const classes = ["quadro__grade"];
  if (visao.direcao) classes.push(visao.direcao > 0 ? "quadro__grade--avanca" : "quadro__grade--volta");
  visao.direcao = 0;
  const grade = el("div", {
    class: classes.join(" "),
    style: `grid-template-columns: var(--coluna-horas) ${larguras.join(" ")}`
  },
  el("div", { class: "quadro__canto" }),
  cabecalhos,
  el("div", { class: "quadro__horas", style: `--minutos: ${faixa.fim - faixa.inicio}` }, horas),
  colunas.map(coluna => colunaDoQuadro(coluna, faixa, estreita(coluna))));
  grade.dataset.inicio = faixa.inicio;
  grade.dataset.minutos = faixa.fim - faixa.inicio;

  $("#quadro").setAttribute("aria-label", (visaoDiaria()
    ? `Atendimentos de ${formatarData(visao.dia, { weekday: "long", day: "numeric", month: "long" })}`
    : "Atendimentos da semana") + `, agenda de ${nomeProfissional(visao.aberto)} aberta`);
  $("#quadro").replaceChildren(grade);
  ajustarEscala();
}

// O quadro inteiro cabe na tela, sem rolar: os minutos se esticam ou encolhem conforme
// o espaço que sobra embaixo dele. Abaixo do mínimo, a página rola um pouco em vez de espremer os blocos.
function ajustarEscala() {
  const quadro = $("#quadro");
  const grade = quadro.querySelector(".quadro__grade");
  if (!grade || !quadro.offsetParent) return;
  const celular = CELULAR.matches;
  const topo = quadro.getBoundingClientRect().top + window.scrollY;
  const cabecalho = quadro.querySelector(".quadro__canto").offsetHeight;
  const abas = celular ? $(".abas").offsetHeight : 0;
  const sobra = window.innerHeight - topo - cabecalho - abas - 10;
  const px = Math.min(2.4, Math.max(celular ? ESCALA_MINIMA.celular : ESCALA_MINIMA.computador, sobra / Number(grade.dataset.minutos)));
  quadro.style.setProperty("--px-min", `${px}px`);
  for (const bloco of quadro.querySelectorAll(".bloco")) {
    const altura = Math.max(Number(bloco.style.getPropertyValue("--duracao")) * px, ALTURA_MINIMA_BLOCO);
    // Abaixo de duas linhas, nome e símbolos dividem uma linha só; abaixo de três, o horário sai.
    bloco.classList.toggle("bloco--mini", altura < 28);
    bloco.classList.toggle("bloco--curto", altura >= 28 && altura < 40);
    // Com altura para duas linhas, o nome pode quebrar (o sobrenome diferencia clientes de mesmo nome).
    bloco.classList.toggle("bloco--alto", altura >= 58);
    bloco.classList.remove("bloco--apertado");
  }
  // Horário que não coube inteiro (nome em duas linhas, símbolos na linha de baixo) sai do bloco; continua
  // na dica do mouse e no detalhe. Lê tudo antes de escrever, para não recalcular o layout a cada bloco.
  const apertados = [...quadro.querySelectorAll(".bloco:not(.bloco--curto, .bloco--mini)")]
    .filter(bloco => bloco.scrollHeight > bloco.clientHeight + 1);
  for (const bloco of apertados) bloco.classList.add("bloco--apertado");
}

let ajustePendente = false;
window.addEventListener("resize", () => {
  if (ajustePendente) return;
  ajustePendente = true;
  requestAnimationFrame(() => {
    ajustePendente = false;
    ajustarEscala();
  });
});
window.addEventListener("load", ajustarEscala);
// Girar o celular ou redimensionar a janela pode trocar entre a visão do dia e a da semana.
CELULAR.addEventListener("change", () => {
  abrirMiniCalendario(false);
  abrirListaSemana(false);
  desenharAgenda();
});

// Horário livre sob o ponteiro, em passos da agenda. null = dia anterior, fechado ou ocupado.
function horarioLivreNoPonto(evento) {
  const coluna = evento.target.closest(".quadro__coluna");
  if (!coluna || evento.target !== coluna || coluna.classList.contains("quadro__coluna--recolhida")) return null;
  const passo = config.agenda.intervaloMinutos;
  const inicio = Number(coluna.parentElement.dataset.inicio) + Math.floor(evento.offsetY / pxPorMinuto() / passo) * passo;
  const data = coluna.dataset.dia;
  // Atendimentos lado a lado não cobrem a coluna inteira: o vão ao lado deles não é horário livre.
  if (!escolherProfissional(estado, coluna.dataset.profissionalId || null, [data], inicio, 1)) return null;
  return { coluna, data, inicio };
}

$("#quadro").addEventListener("click", evento => {
  const recolhida = evento.target.closest(".quadro__coluna--recolhida");
  if (recolhida) {
    escolherFiltro(recolhida.dataset.profissionalId);
    return;
  }
  const livre = horarioLivreNoPonto(evento);
  if (!livre) return;
  abrirNovo(livre.data, horaTexto(livre.inicio), livre.coluna.dataset.profissionalId);
});

// Celular: deslizar o dedo para o lado troca de dia.
let toqueInicial = null;
$("#quadro").addEventListener("touchstart", evento => {
  toqueInicial = evento.touches.length === 1 ? { x: evento.touches[0].clientX, y: evento.touches[0].clientY } : null;
}, { passive: true });
$("#quadro").addEventListener("touchend", evento => {
  if (!toqueInicial || !visaoDiaria()) return;
  const dx = evento.changedTouches[0].clientX - toqueInicial.x;
  const dy = evento.changedTouches[0].clientY - toqueInicial.y;
  toqueInicial = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) irPara(somarDias(visao.dia, dx < 0 ? 1 : -1));
}, { passive: true });

// No computador, um contorno mostra o horário livre antes do clique.
const fantasma = el("div", { class: "quadro__fantasma", "aria-hidden": "true" });
$("#quadro").addEventListener("pointermove", evento => {
  if (evento.pointerType !== "mouse") return;
  const livre = horarioLivreNoPonto(evento);
  if (!livre) {
    fantasma.remove();
    return;
  }
  const inicioQuadro = Number(livre.coluna.parentElement.dataset.inicio);
  fantasma.style.cssText = `--inicio: ${livre.inicio - inicioQuadro}; --duracao: ${config.agenda.intervaloMinutos}`;
  fantasma.textContent = `+ ${horaTexto(livre.inicio)}`;
  if (fantasma.parentElement !== livre.coluna) livre.coluna.append(fantasma);
});
$("#quadro").addEventListener("pointerleave", () => fantasma.remove());

// Atendimentos da semana (no celular, do dia): o botão mostra quantos e quanto; aberto, lista um por um, por dia.
function itemDaLista(agendamento, data) {
  const servicos = agendamento.servicos.map(id => servicoPorId(estado, id)).filter(Boolean);
  const conflito = data >= hoje() && conflitoDoAtendimento(estado, agendamento, data);
  return el("li", {}, el("button", {
    type: "button",
    class: `lista-semana__item${conflito ? " lista-semana__item--conflito" : ""}`,
    "data-profissional": indiceProfissional(agendamento.profissionalId) % 4,
    onclick: () => {
      abrirListaSemana(false);
      abrirDetalhe(agendamento.id, data);
    }
  },
  el("span", { class: "lista-semana__hora numeros" }, agendamento.inicio),
  el("span", { class: "lista-semana__texto" },
    el("strong", {}, agendamento.cliente.nome),
    el("span", {}, servicos.map(servico => servico.nome).join(" + "))),
  el("span", { class: "lista-semana__simbolos" },
    conflito && icone("alerta", "icone icone--alerta"),
    agendamento.repeticao.frequencia !== "nenhuma" && icone("repetir"))));
}

function desenharResumoDaSemana() {
  const diaria = visaoDiaria();
  const dias = diaria ? [visao.dia] : diasDaSemana();
  const atendimentos = dias.flatMap(data => doDia(data).map(agendamento => ({ agendamento, data })));
  const doPeriodo = atendimentos.map(item => item.agendamento);
  const total = somaDosValores(doPeriodo);
  const valor = temValor(doPeriodo) ? formatarMoeda(total) : "";
  const conflitos = atendimentos.filter(({ agendamento, data }) =>
    data >= hoje() && conflitoDoAtendimento(estado, agendamento, data)).length;
  const quantos = `${atendimentos.length} ${atendimentos.length === 1 ? "atendimento" : "atendimentos"}`;

  const botao = $("#semanaResumo");
  botao.setAttribute("aria-label", `${quantos} ${diaria ? "no dia" : "na semana"}${valor ? `, ${valor}` : ""}` +
    (conflitos ? `, ${conflitos} para remarcar` : "") + ". Ver lista");
  botao.replaceChildren(
    icone("lista", "icone resumo-semana__lista"),
    el("strong", {}, atendimentos.length),
    el("span", { class: "resumo-semana__rotulo" }, atendimentos.length === 1 ? " atendimento" : " atendimentos"),
    valor ? el("span", { class: "resumo-semana__valor" }, ` · ${valor}`) : "",
    conflitos ? icone("alerta", "icone icone--alerta") : "",
    icone("seta", "icone suspenso__seta"));

  const porDia = dias.map(data => ({ data, itens: doDia(data) })).filter(dia => dia.itens.length);
  $("#listaSemana").replaceChildren(
    el("p", { class: "lista-semana__total numeros" }, `${quantos}${valor ? ` · ${valor}` : ""}`,
      conflitos ? el("span", {}, ` · ${conflitos} para remarcar`) : ""),
    ...porDia.map(({ data, itens }) => el("section", { class: "lista-semana__dia" },
      el("h3", { class: "lista-semana__data" },
        capitalizar(formatarData(data, { weekday: "long", day: "numeric", month: "short" })),
        temValor(itens) ? el("span", { class: "numeros" }, formatarMoeda(somaDosValores(itens))) : ""),
      el("ul", {}, itens.map(agendamento => itemDaLista(agendamento, data))))),
    porDia.length ? "" : el("p", { class: "lista-semana__vazia" },
      `Nenhum atendimento ${diaria ? "neste dia" : "nesta semana"}. Toque num horário livre da agenda para marcar.`));
}

function desenharLegenda() {
  $("#legendaAgenda").replaceChildren(
    el("span", {}, icone("repetir"), "Recorrente"),
    ...servicosAtivos(estado).map(servico => el("span", {}, iconeDeServico(servico.icone), servico.nome)),
    el("span", {}, icone("alerta", "icone icone--alerta"), "Remarcar"),
    el("span", { class: "legenda__dica" }, icone("mais"),
      `Horário livre: ${matchMedia("(hover: hover)").matches ? "clique" : "toque"} para marcar`),
    config.profissionais.length > 1 ? el("span", { class: "legenda__dica" }, icone("seta"),
      `Coluna estreita: ${matchMedia("(hover: hover)").matches ? "clique" : "toque"} para abrir a agenda do colega`) : "");
}

function desenharAgenda() {
  desenharFiltro();
  desenharMiniCalendario();
  desenharResumoDaSemana();
  desenharDias();
  desenharQuadro();
  desenharLegenda();
}

function mudarMes(diferenca) {
  const alvo = new Date(visao.ano, visao.mes + diferenca, 1);
  visao.ano = alvo.getFullYear();
  visao.mes = alvo.getMonth();
  desenharMiniCalendario();
}

const andar = direcao => setasAndamNaAgenda()
  ? irPara(somarDias(visao.dia, direcao * (visaoDiaria() ? 1 : 7)))
  : mudarMes(direcao);
$("#mesAnterior").addEventListener("click", () => andar(-1));
$("#mesSeguinte").addEventListener("click", () => andar(1));
$("#irHoje").addEventListener("click", () => irPara(hoje()));
$("#mesTitulo").addEventListener("click", () => abrirMiniCalendario(!estaAberto("painelCalendario")));
$("#semanaResumo").addEventListener("click", () => abrirListaSemana(!estaAberto("listaSemana")));

/* Detalhe de um atendimento */

// O servidor manda no fuso da barbearia ("2026-12-19T14:32:05-03:00"): lê o texto, sem converter para o do aparelho.
const quandoFoiConfirmado = criadoEm =>
  `${formatarData(criadoEm.slice(0, 10), { day: "2-digit", month: "2-digit", year: "numeric" })} às ${criadoEm.slice(11, 16)}`;

function abrirDetalhe(id, data) {
  const agendamento = estado.agendamentos.find(item => item.id === id);
  if (!agendamento) return;

  const { nomes } = somarServicos(estado, agendamento.servicos);
  const profissional = nomeProfissional(agendamento.profissionalId);
  const fim = horaTexto(minutos(agendamento.inicio) + agendamento.duracao);
  const repete = agendamento.repeticao.frequencia !== "nenhuma";
  const lembrete =
    `Olá, ${agendamento.cliente.nome.split(" ")[0]}! Passando para lembrar do seu horário na ${config.nome}: ` +
    `${formatarData(data, { weekday: "long", day: "2-digit", month: "2-digit" })} às ${agendamento.inicio}, ` +
    `${nomes.toLowerCase()} com ${profissional}. Até lá!`;

  const cancelar = el("button", { type: "button", class: "botao botao--perigo botao--largo" },
    repete ? "Cancelar só este dia" : "Cancelar atendimento");
  confirmarNoBotao(cancelar, "Toque de novo para cancelar", async () => {
    if (await resultado(cancelarData(id, data), "Atendimento cancelado.")) fecharDetalhe();
  });

  let encerrar = null;
  if (repete) {
    encerrar = el("button", { type: "button", class: "botao botao--perigo botao--largo" }, "Encerrar repetição a partir deste dia");
    confirmarNoBotao(encerrar, "Toque de novo para encerrar", async () => {
      if (await resultado(encerrarRepeticao(id, data), "Repetição encerrada.")) fecharDetalhe();
    });
  }

  const conflito = data >= hoje() && conflitoDoAtendimento(estado, agendamento, data);
  $("#detalheConteudo").replaceChildren(
    conflito ? el("p", { class: "detalhe__conflito" }, icone("alerta"),
      el("span", {}, el("strong", {}, conflito), " Avise o cliente e remarque, ou cancele este dia.")) : "",
    el("p", { class: "detalhe__quando numeros" },
      `${capitalizar(formatarData(data, { weekday: "long", day: "numeric", month: "long" }))} · ${agendamento.inicio}–${fim}`),
    el("h2", { id: "detalheTitulo", class: "detalhe__nome" }, agendamento.cliente.nome),
    el("dl", { class: "detalhe__lista" },
      [["Serviços", `${nomes} · ${rotuloDaDuracao(agendamento.duracao)}`],
        ["Profissional", profissional],
        agendamento.preco != null && ["Valor", formatarMoeda(agendamento.preco)],
        ["WhatsApp", agendamento.cliente.telefone ? formatarTelefone(agendamento.cliente.telefone) : "Não informado"],
        ["Repetição", descreverRepeticao(agendamento.repeticao, agendamento.data)],
        ["Marcado", agendamento.origem === "cliente" ? "Pelo cliente, no site" : "Pelo painel"],
        ["Confirmado", quandoFoiConfirmado(agendamento.criadoEm)]
      ].filter(Boolean).map(([rotulo, valor]) => el("div", {}, el("dt", {}, rotulo), el("dd", {}, valor)))),
    el("div", { class: "detalhe__acoes" },
      agendamento.cliente.telefone
        ? el("a", {
          class: "botao botao--destaque botao--largo",
          href: linkWhatsApp(agendamento.cliente.telefone, lembrete),
          target: "_blank",
          rel: "noopener"
        }, icone("mensagem"), "Enviar lembrete no WhatsApp")
        : painelTelefone(agendamento, data),
      painelReagendar(agendamento, data),
      painelAjuste(agendamento, data),
      repete ? "" : painelRecorrencia(agendamento),
      cancelar,
      encerrar,
      el("button", { type: "button", class: "botao botao--contorno botao--largo", onclick: fecharDetalhe }, "Fechar")));

  $("#detalhe").showModal();
}

// Atendimento marcado sem número: no lugar do lembrete, um campo para pôr o WhatsApp
// (vale para todas as datas da série). Depois de salvo, o detalhe abre de novo, já com o lembrete.
function painelTelefone(agendamento, data) {
  const area = el("form", { class: "recorrencia", hidden: true, novalidate: true });
  const abrir = el("button", { type: "button", class: "botao botao--destaque botao--largo", "aria-expanded": "false" },
    icone("mais"), "Adicionar número");
  const campo = el("input", {
    name: "telefone", class: "entrada numeros", type: "tel", inputmode: "tel", placeholder: "(00) 00000-0000",
    maxlength: 15, autocomplete: "off", "aria-label": "WhatsApp com DDD"
  });
  const erro = el("p", { class: "campo__erro", role: "alert" });
  mascararTelefone(campo);

  area.append(
    el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "WhatsApp com DDD"), campo),
    erro,
    el("button", { type: "submit", class: "botao botao--destaque botao--largo" }, "Salvar número"));
  area.addEventListener("submit", evento => {
    evento.preventDefault();
    enviando(area, async () => {
      if (await resultado(salvarTelefone(agendamento.id, campo.value), "Número salvo.", erro)) abrirDetalhe(agendamento.id, data);
    });
  });

  abrir.addEventListener("click", () => {
    area.hidden = !area.hidden;
    abrir.setAttribute("aria-expanded", String(!area.hidden));
    if (!area.hidden) {
      area.scrollIntoView({ block: "nearest", behavior: "smooth" });
      campo.focus();
    }
  });
  return [abrir, area];
}

// Quantas ocorrências a série ainda tem a partir de "data" (essa inclusa), contando vezes e encerramento.
// Mesma conta do servidor (_mover_serie); serve só para a prévia.
function restoDaSerie(agendamento, data) {
  const { frequencia, vezes } = agendamento.repeticao;
  const atual = indiceDaOcorrencia(agendamento.data, frequencia, data);
  let restantes = vezes == null ? null : vezes - atual;
  if (agendamento.ate) {
    let quantas = 0;
    while ((restantes == null || quantas < restantes) &&
      dataDaOcorrencia(agendamento.data, frequencia, atual + quantas) < agendamento.ate) quantas++;
    restantes = quantas;
  }
  return restantes;
}

// O estado sem a ocorrência que vai mudar, para os horários livres não esbarrarem nela mesma.
function estadoSemOcorrencia(agendamento, data, escopo) {
  const outros = estado.agendamentos.filter(item => item.id !== agendamento.id);
  const repete = agendamento.repeticao.frequencia !== "nenhuma";
  if (!repete || (escopo === "serie" && data === agendamento.data)) return { ...estado, agendamentos: outros };
  const resto = escopo === "serie"
    ? { ...agendamento, ate: data }
    : { ...agendamento, excecoes: [...agendamento.excecoes, data] };
  return { ...estado, agendamentos: [...outros, resto] };
}

// "Reagendar": outro dia, horário ou profissional. Numa série, só este dia ou a série deste dia em diante.
function painelReagendar(agendamento, data) {
  const repete = agendamento.repeticao.frequencia !== "nenhuma";
  const area = el("form", { class: "recorrencia", hidden: true, novalidate: true });
  const abrir = el("button", { type: "button", class: "botao botao--contorno botao--largo", "aria-expanded": "false" },
    icone("relogio"), "Reagendar");
  const profissional = el("select", { class: "entrada", "aria-label": "Profissional" }, opcoesProfissionais());
  const dia = el("input", { class: "entrada", type: "date", min: hoje(), "aria-label": "Novo dia" });
  const horario = el("select", { class: "entrada numeros", "aria-label": "Novo horário" });
  const previa = el("p", { class: "recorrencia__previa numeros" });
  const erro = el("p", { class: "campo__erro", role: "alert" });
  const confirmar = el("button", { type: "submit", class: "botao botao--destaque botao--largo" }, "Confirmar novo horário");
  profissional.value = agendamento.profissionalId;
  dia.value = data >= hoje() ? data : hoje();

  // Enquanto ele não escolhe, sugere o horário de antes; noutro dia, só se ainda não passou.
  let escolhido = null;
  horario.addEventListener("change", () => { escolhido = horario.value; });

  const escopo = () => area.querySelector('input[name="reEscopo"]:checked')?.value || "dia";
  const atualizar = () => {
    const simulado = estadoSemOcorrencia(agendamento, data, escopo());
    const sugerido = dia.value === data || !jaPassou(dia.value, agendamento.inicio) ? agendamento.inicio : null;
    const livres = dia.value
      ? horariosLivres(simulado, { data: dia.value, duracao: agendamento.duracao, profissionalId: profissional.value }) : [];
    horario.replaceChildren(...(livres.length
      ? opcoesDeHorario(livres, dia.value, escolhido ?? sugerido)
      : [el("option", { value: "" }, "Nenhum horário livre neste dia")]));
    horario.disabled = confirmar.disabled = !livres.length;

    let texto = "";
    if (repete && escopo() === "serie" && horario.value) {
      const restantes = restoDaSerie(agendamento, data);
      const datas = datasDaSerie(dia.value, restantes === 1
        ? { frequencia: "nenhuma" } : { frequencia: agendamento.repeticao.frequencia, vezes: restantes });
      // Os dias já cancelados continuam cancelados na série nova (mesma conta do servidor).
      const { frequencia } = agendamento.repeticao;
      const atual = indiceDaOcorrencia(agendamento.data, frequencia, data);
      const canceladas = new Set(agendamento.excecoes.filter(excecao => excecao > data).map(excecao =>
        dataDaOcorrencia(dia.value, frequencia, indiceDaOcorrencia(agendamento.data, frequencia, excecao) - atual)));
      const puladas = datasIndisponiveis(simulado, profissional.value,
        datas.slice(1).filter(item => !canceladas.has(item)), minutos(horario.value), agendamento.duracao);
      texto = (data > agendamento.data ? `Os atendimentos antes de ${formatarData(data)} ficam como estão. ` : "") +
        (restantes == null ? "A série continua sem data para terminar." : `${restantes} ${restantes === 1 ? "atendimento" : "atendimentos"} no novo horário.`) +
        textoPuladas(puladas).replace(" Ficou de fora:", " Vai ficar de fora:");
    } else if (repete) {
      texto = "Só este dia muda; a série continua no horário de sempre.";
    }
    previa.textContent = texto;
    previa.hidden = !texto;
  };

  area.append(
    repete ? el("div", { class: "chips", role: "radiogroup", "aria-label": "O que muda" },
      [["dia", "Só este dia"], ["serie", "Toda a série"]].map(([valor, rotulo], indice) => el("label", { class: "chip" },
        el("input", { type: "radio", name: "reEscopo", value: valor, checked: indice === 0 }), rotulo))) : "",
    el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "Profissional"), profissional),
    el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "Dia"), dia),
    el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "Horário livre"), horario),
    previa, erro, confirmar);
  area.addEventListener("change", atualizar);
  area.addEventListener("submit", evento => {
    evento.preventDefault();
    if (!horario.value) return;
    enviando(area, async () => {
      const pedido = reagendar(agendamento.id, {
        data, novaData: dia.value, inicio: horario.value, profissionalId: profissional.value, escopo: escopo()
      });
      if (!(await resultado(pedido, comPuladas("Horário alterado."), erro))) return;
      fecharDetalhe();
      irPara(dia.value);
    });
  });

  abrir.addEventListener("click", () => {
    area.hidden = !area.hidden;
    abrir.setAttribute("aria-expanded", String(!area.hidden));
    if (!area.hidden) {
      atualizar();
      area.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });
  return [abrir, area];
}

// "Ajustar tempo e valor": o cliente que demora mais ou menos que a soma dos serviços. Vale também
// para o que já passou (acertar o valor cobrado). O valor só aparece no atendimento de quem está logado.
function painelAjuste(agendamento, data) {
  const repete = agendamento.repeticao.frequencia !== "nenhuma";
  const comValor = agendamento.preco != null && podeMudarValor(agendamento.profissionalId);
  const area = el("form", { class: "recorrencia", hidden: true, novalidate: true });
  const abrir = el("button", { type: "button", class: "botao botao--contorno botao--largo", "aria-expanded": "false" },
    icone("lapis"), comValor ? "Ajustar tempo e valor" : "Ajustar tempo");
  const duracao = el("select", { class: "entrada numeros", "aria-label": "Tempo" }, opcoesDeDuracao(agendamento.duracao));
  const preco = comValor ? el("input", {
    class: "entrada numeros", inputmode: "decimal", placeholder: "0,00", autocomplete: "off",
    value: textoDoPreco(agendamento.preco), "aria-label": "Valor total"
  }) : null;
  const soma = somarServicos(estado, agendamento.servicos, data);
  const previa = el("p", { class: "recorrencia__previa numeros" });
  const erro = el("p", { class: "campo__erro", role: "alert" });
  const escopo = () => area.querySelector('input[name="ajEscopo"]:checked')?.value || "dia";

  const atualizar = () => {
    const fim = horaTexto(minutos(agendamento.inicio) + Number(duracao.value));
    previa.textContent = `${agendamento.inicio}–${fim}. Os serviços somam ${soma.duracao} min` +
      (comValor ? ` · ${formatarMoeda(soma.preco)}` : "") + "." +
      (repete ? escopo() === "dia" ? " Só este dia muda." : " Muda este dia e os seguintes; os anteriores ficam como estão." : "");
  };

  area.append(
    repete ? el("div", { class: "chips", role: "radiogroup", "aria-label": "O que muda" },
      [["dia", "Só este dia"], ["serie", "Toda a série"]].map(([valor, rotulo], indice) => el("label", { class: "chip" },
        el("input", { type: "radio", name: "ajEscopo", value: valor, checked: indice === 0 }), rotulo))) : "",
    el("div", { class: "formulario__grade formulario__grade--par" },
      el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "Tempo"), duracao),
      comValor ? el("label", { class: "campo" }, el("span", { class: "campo__rotulo" }, "Valor total (R$)"), preco) : ""),
    previa, erro,
    el("button", { type: "submit", class: "botao botao--destaque botao--largo" }, "Salvar"));
  area.addEventListener("change", atualizar);
  area.addEventListener("input", atualizar);
  area.addEventListener("submit", evento => {
    evento.preventDefault();
    if (comValor && lerPreco(preco.value) == null) {
      erro.textContent = "Informe o valor do atendimento.";
      return;
    }
    enviando(area, async () => {
      const pedido = ajustarAtendimento(agendamento.id, {
        data, duracao: Number(duracao.value), preco: comValor ? lerPreco(preco.value) : null, escopo: escopo()
      });
      if (await resultado(pedido, "Atendimento ajustado.", erro)) fecharDetalhe();
    });
  });

  abrir.addEventListener("click", () => {
    area.hidden = !area.hidden;
    abrir.setAttribute("aria-expanded", String(!area.hidden));
    if (!area.hidden) {
      atualizar();
      area.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });
  return [abrir, area];
}

// "Tornar recorrente": vale para atendimento avulso de qualquer data (passado, hoje ou futuro).
function painelRecorrencia(agendamento) {
  const area = el("div", { class: "recorrencia", hidden: true });
  const abrir = el("button", { type: "button", class: "botao botao--contorno botao--largo", "aria-expanded": "false" },
    icone("repetir"), "Tornar recorrente");
  const vezes = el("input", {
    class: "entrada numeros", type: "number", min: 2, max: config.agenda.maxAtendimentosRepetidos, value: 4,
    inputmode: "numeric", "aria-label": "Quantos atendimentos"
  });
  const semFim = el("input", { type: "checkbox" });
  const previa = el("p", { class: "recorrencia__previa numeros" });
  const erro = el("p", { class: "campo__erro", role: "alert" });

  const ler = () => ({
    frequencia: area.querySelector('input[name="recFrequencia"]:checked').value,
    vezes: semFim.checked ? null : Number(vezes.value)
  });

  const atualizar = () => {
    const regra = ler();
    vezes.disabled = semFim.checked;
    const primeira = inicioDaRecorrencia(agendamento, regra.frequencia);
    const datas = datasDaSerie(primeira, { ...regra, vezes: regra.vezes == null ? null : Math.max(2, regra.vezes || 2) });
    const lista = datas.slice(0, 4).map(data => formatarData(data, { weekday: "short", day: "2-digit", month: "2-digit" })).join(", ");
    const conferir = primeira === agendamento.data ? datas.slice(1) : datas;
    const puladas = datasIndisponiveis(estado, agendamento.profissionalId, conferir, minutos(agendamento.inicio),
      agendamento.duracao, agendamento.id);
    previa.textContent =
      (primeira !== agendamento.data ? `Este já passou: a repetição começa em ${formatarData(primeira)}. ` : "") +
      (regra.frequencia === "mensal" ? `${descreverMensal(primeira)}: ` : "") +
      lista + (regra.vezes == null || datas.length > 4 ? "…" : ".") +
      textoPuladas(puladas).replace(" Ficou de fora:", " Vai ficar de fora:");
  };

  const confirmar = el("button", {
    type: "button",
    class: "botao botao--destaque botao--largo",
    onclick: async evento => {
      const botao = evento.currentTarget;
      if (botao.disabled) return;
      botao.disabled = true;
      const pronto = await resultado(tornarRecorrente(agendamento.id, ler()), comPuladas("Pronto, o horário agora se repete."), erro);
      botao.disabled = false;
      if (pronto) fecharDetalhe();
    }
  }, "Confirmar repetição");

  area.append(
    el("span", { class: "campo__rotulo" }, "De quanto em quanto tempo?"),
    el("div", { class: "chips", role: "radiogroup", "aria-label": "Frequência" },
      ["semanal", "quinzenal", "trissemanal", "mensal"].map((frequencia, indice) => el("label", { class: "chip" },
        el("input", { type: "radio", name: "recFrequencia", value: frequencia, checked: indice === 0 }), FREQUENCIAS[frequencia]))),
    el("span", { class: "campo__rotulo" }, "Quantos atendimentos?"),
    el("div", { class: "quantidade" }, vezes, el("label", { class: "chip" }, semFim, "Sem fim")),
    previa, erro, confirmar);
  area.addEventListener("input", atualizar);
  area.addEventListener("change", atualizar);

  abrir.addEventListener("click", () => {
    area.hidden = !area.hidden;
    abrir.setAttribute("aria-expanded", String(!area.hidden));
    if (!area.hidden) {
      atualizar();
      area.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });
  return [abrir, area];
}

function fecharDetalhe() {
  $("#detalhe").close();
  desenharAgenda();
}

// Tocar fora da folha, ou no X, fecha.
for (const folha of document.querySelectorAll(".folha")) {
  folha.addEventListener("click", evento => {
    if (evento.target === folha || evento.target.closest("[data-fechar]")) folha.close();
  });
}

/* Novo agendamento pelo painel */

const formNovo = $("#formNovo");

// Mantém os serviços já marcados quando a lista muda; sem nenhum comum, marca o primeiro comum.
function desenharServicosNovo() {
  const ativos = servicosAtivos(estado);
  const marcados = new FormData(formNovo).getAll("servico").filter(id => ativos.some(servico => servico.id === id));
  if (!temServicoComum(estado, marcados)) marcados.push(ativos.find(servico => !servico.complementar)?.id);
  $("#novoServicos").replaceChildren(...ativos.map(servico => el("label", { class: "chip" },
    el("input", { type: "checkbox", name: "servico", value: servico.id, checked: marcados.includes(servico.id) }),
    `${servico.nome} · ${formatarMoeda(servico.preco)}`)));
  travarComplementaresNovo();
}

// Complementar só vale junto com um serviço comum: sem nenhum comum marcado, ele desmarca e trava.
function travarComplementaresNovo() {
  const comum = temServicoComum(estado, new FormData(formNovo).getAll("servico"));
  for (const caixa of $("#novoServicos").querySelectorAll('input[name="servico"]')) {
    if (!servicoPorId(estado, caixa.value)?.complementar) continue;
    if (!comum) caixa.checked = false;
    caixa.disabled = !comum;
  }
}

function desenharFormNovo() {
  desenharServicosNovo();
  $("#novoProfissional").replaceChildren(...opcoesProfissionais());
  $("#novoData").min = hoje();
  $("#novoData").value = proximoDiaAberto(hoje());
  $("#novoVezes").max = config.agenda.maxAtendimentosRepetidos;
}

function proximoDiaAberto(data) {
  for (let dia = 0; dia < 14 && diaFechado(estado, data); dia++) data = somarDias(data, 1);
  return data;
}

// Tempo e valor seguem a soma dos serviços até o barbeiro mexer neles.
const ajusteNovo = { duracao: false, preco: false };

function tempoEValorNovo(servicos, profissionalId, data) {
  const soma = somarServicos(estado, servicos, data);
  const campoDuracao = $("#novoDuracao");
  const campoPreco = $("#novoPreco");
  const mostraValor = podeMudarValor(profissionalId);
  $("#novoCampoValor").hidden = !mostraValor;
  if (!mostraValor) ajusteNovo.preco = false;
  if (!ajusteNovo.duracao) campoDuracao.replaceChildren(...opcoesDeDuracao(soma.duracao));
  if (!ajusteNovo.preco) campoPreco.value = soma.lista.length ? textoDoPreco(soma.preco) : "";

  const duracao = ajusteNovo.duracao ? Number(campoDuracao.value) : soma.duracao;
  const digitado = lerPreco(campoPreco.value);
  const preco = !ajusteNovo.preco ? soma.preco : digitado == null ? NaN : Number(digitado);
  const mudou = soma.lista.length && (duracao !== soma.duracao || (mostraValor && preco !== soma.preco));
  $("#novoAjuste").hidden = !mudou;
  $("#novoAjusteTexto").textContent = mudou
    ? `Os serviços somam ${soma.duracao} min${mostraValor ? ` · ${formatarMoeda(soma.preco)}` : ""}.` : "";
  return { duracao, preco, soma };
}

for (const campo of ["#novoDuracao", "#novoPreco"]) {
  $(campo).addEventListener("input", () => { ajusteNovo[campo === "#novoDuracao" ? "duracao" : "preco"] = true; });
}
$("#novoPadrao").addEventListener("click", () => {
  ajusteNovo.duracao = ajusteNovo.preco = false;
  atualizarHorariosNovo();
});

function lerFormNovo() {
  const valores = new FormData(formNovo);
  const frequencia = valores.get("frequencia");
  return {
    servicos: valores.getAll("servico"),
    profissionalId: valores.get("profissional"),
    data: valores.get("data"),
    repeticao: frequencia === "nenhuma"
      ? { frequencia, vezes: 1 }
      : { frequencia, vezes: $("#novoSemFim").checked ? null : Number(valores.get("vezes")) }
  };
}

function atualizarHorariosNovo() {
  travarComplementaresNovo();
  const { servicos, profissionalId, data, repeticao } = lerFormNovo();
  const { duracao, preco } = tempoEValorNovo(servicos, profissionalId, data);
  const repete = repeticao.frequencia !== "nenhuma";

  $("#novoQuantidade").hidden = !repete;
  $("#novoVezes").disabled = $("#novoSemFim").checked;

  // O horário tocado no quadro continua preferido até o barbeiro escolher outro: se não couber com a soma
  // dos serviços, volta a aparecer quando ele diminui o tempo.
  const anterior = horarioDesejado ?? $("#novoHorario").value;
  const quantidadeValida = repeticao.frequencia === "nenhuma" || repeticao.vezes == null || repeticao.vezes >= 2;
  const horarios = data && duracao && quantidadeValida
    ? horariosLivres(estado, { data, duracao, profissionalId }) : [];
  // Se o horário tocado não comporta o tempo dos serviços, fica o livre mais próximo depois dele (ou antes),
  // e não o primeiro do dia.
  const escolhido = horarios.includes(anterior) || !horarioDesejado ? anterior
    : horarios.find(horario => horario >= horarioDesejado) ?? horarios.at(-1);
  $("#novoHorario").replaceChildren(...(horarios.length
    ? opcoesDeHorario(horarios, data, escolhido)
    : [el("option", { value: "" }, duracao ? "Nenhum horário livre neste dia" : "Escolha um serviço")]));
  $("#novoHorario").disabled = !horarios.length;
  atualizarQuandoNovo();

  const regra = repeticao.frequencia === "mensal" && data ? ` · ${descreverMensal(data)}` : "";
  const horario = $("#novoHorario").value;
  const puladas = repete && quantidadeValida && horario
    ? datasIndisponiveis(estado, profissionalId, datasDaSerie(data, repeticao).slice(1), minutos(horario), duracao) : [];
  const valorValido = Number.isFinite(preco);
  $("#novoResumo").textContent = duracao
    ? `${duracao} min${valorValido ? ` · ${formatarMoeda(preco)}` : ""}${repete ? " por atendimento" : ""}${regra}.` +
      textoPuladas(puladas).replace(" Ficou de fora:", " Vai ficar de fora:") : "";
}

// Janela de novo atendimento: vem com o dia e a hora tocados no quadro e o profissional da coluna
// (ou do filtro).
let horarioDesejado = null;
function abrirNovo(data, horario = null, profissionalId = visao.aberto) {
  formNovo.elements.nome.value = "";
  formNovo.elements.telefone.value = "";
  ajusteNovo.duracao = ajusteNovo.preco = false;
  $("#novoErro").textContent = "";
  $("#novoData").value = data;
  horarioDesejado = horario;
  if (profissionalId) $("#novoProfissional").value = profissionalId;
  atualizarHorariosNovo();
  $("#janelaNovo").showModal();
  // No celular, focar o nome já abriria o teclado por cima da janela.
  if (matchMedia("(hover: hover)").matches) formNovo.elements.nome.focus();
}

function atualizarQuandoNovo() {
  const data = $("#novoData").value;
  const horario = $("#novoHorario").value;
  $("#novoQuando").textContent = data
    ? capitalizar(formatarData(data, { weekday: "long", day: "numeric", month: "long" })) + (horario ? ` · ${horario}` : "")
    : "";
}

// Tem que ser já no "input": ele chega ao formulário (que redesenha os horários) antes do "change".
for (const tipo of ["input", "change"]) $("#novoHorario").addEventListener(tipo, () => { horarioDesejado = null; });
formNovo.addEventListener("input", atualizarHorariosNovo);
formNovo.addEventListener("change", atualizarHorariosNovo);

formNovo.addEventListener("submit", evento => {
  evento.preventDefault();
  enviando(formNovo, async () => {
    const valores = new FormData(formNovo);
    const dados = lerFormNovo();
    const pedido = criarAgendamento({
      ...dados,
      nome: valores.get("nome"),
      telefone: valores.get("telefone"),
      inicio: valores.get("horario"),
      origem: "painel",
      // Só manda o que o barbeiro mexeu; o resto o servidor soma pelos serviços.
      duracao: ajusteNovo.duracao ? Number(valores.get("duracao")) : null,
      preco: ajusteNovo.preco && podeMudarValor(dados.profissionalId) ? lerPreco(valores.get("preco")) : null
    });
    if (!(await resultado(pedido, comPuladas("Horário marcado."), $("#novoErro")))) return;

    $("#janelaNovo").close();
    irPara(dados.data);
  });
});

/* Aviso antes de mudanças que atingem quem já tem horário */

function limparImpacto(form) {
  const caixa = form.querySelector(".impacto");
  const botao = form.querySelector('[type="submit"]');
  caixa.hidden = true;
  delete form.dataset.confirmado;
  if (botao.dataset.rotulo) botao.textContent = botao.dataset.rotulo;
  delete botao.dataset.rotulo;
}

// Pede ao servidor para simular a mudança (nada é gravado) e, se ela deixar alguém marcado fora do
// horário de atendimento, mostra a lista e pede um segundo envio para confirmar. true = pode salvar.
async function podeSalvar(form, simular,
  depois = "Se salvar, esses horários continuam na agenda com um alerta, para você avisar o cliente e remarcar ou cancelar.") {
  if (form.dataset.confirmado) return true;
  const previa = await simular();
  // Se a simulação falhar, o envio de verdade mostra o erro.
  if (!previa.ok || !previa.conflitos.length) return true;

  // Um cliente fixo aparece uma vez só, com a primeira data atingida e quantas vêm depois.
  const porCliente = new Map();
  for (const item of previa.conflitos) {
    const grupo = porCliente.get(item.id) ?? { ...item, datas: 0 };
    grupo.datas++;
    porCliente.set(item.id, grupo);
  }
  const grupos = [...porCliente.values()];

  const caixa = form.querySelector(".impacto");
  const botao = form.querySelector('[type="submit"]');
  caixa.replaceChildren(
    el("p", { class: "impacto__titulo" }, icone("alerta"),
      `Isso atinge ${grupos.length} ${grupos.length === 1 ? "cliente já marcado" : "clientes já marcados"}:`),
    el("ul", { class: "impacto__lista numeros" }, grupos.slice(0, 5).map(({ cliente, profissionalId, data, inicio, datas }) => el("li", {},
      `${cliente} (${nomeProfissional(profissionalId)}) · ` +
      `${formatarData(data, { weekday: "short", day: "2-digit", month: "2-digit" })} às ${inicio}` +
      (datas > 1 ? ` e mais ${datas - 1} ${datas === 2 ? "data" : "datas"}` : "")))),
    grupos.length > 5 ? el("p", {}, `e mais ${grupos.length - 5} clientes.`) : "",
    el("p", {}, depois),
    el("button", { type: "button", class: "botao botao--contorno botao--pequeno", onclick: () => limparImpacto(form) }, "Revisar"));
  caixa.hidden = false;
  form.dataset.confirmado = "true";
  botao.dataset.rotulo = botao.textContent;
  botao.textContent = "Salvar mesmo assim";
  caixa.scrollIntoView({ block: "nearest" });
  return false;
}

for (const form of document.querySelectorAll("#formExpediente, #formAusencia, #formBloqueio, #formServico")) {
  form.addEventListener("input", () => limparImpacto(form));
  form.addEventListener("change", () => limparImpacto(form));
}

/* Expediente */

function desenharExpediente() {
  $("#profExpediente").replaceChildren(...config.profissionais.map(pessoa => el("button", {
    type: "button",
    class: "chip",
    "aria-pressed": String(pessoa.id === visao.profissionalExpediente),
    onclick: () => {
      visao.profissionalExpediente = pessoa.id;
      desenharExpediente();
    }
  }, pessoa.nome)));

  const expediente = estado.expedientes[visao.profissionalExpediente];
  $("#semana").replaceChildren(...ORDEM_DA_SEMANA.map(dia => {
    const atual = expediente[dia];
    const hora = (nome, rotulo, valor) => el("label", { class: "campo" },
      el("span", { class: "campo__rotulo" }, rotulo),
      el("input", { class: "entrada numeros", type: "time", name: `${nome}-${dia}`, value: valor || "" }));
    const horas = el("div", { class: "semana__horas", hidden: !atual },
      hora("inicio", "Começa", atual?.inicio ?? "09:00"),
      hora("fim", "Termina", atual?.fim ?? "18:00"),
      hora("pausaInicio", "Pausa das", atual?.pausaInicio),
      hora("pausaFim", "até", atual?.pausaFim),
      hora("filaInicio", "Sequencial das", atual?.filaInicio),
      hora("filaFim", "até", atual?.filaFim));
    const estadoDia = el("small", { class: "semana__estado" }, atual ? "" : "folga");
    const ativo = el("input", { type: "checkbox", role: "switch", name: `ativo-${dia}`, checked: Boolean(atual) });
    ativo.addEventListener("change", () => {
      horas.hidden = !ativo.checked;
      estadoDia.textContent = ativo.checked ? "" : "folga";
    });

    return el("div", { class: "semana__dia" },
      el("label", { class: "alternador" }, el("span", {}, DIAS_DA_SEMANA[dia], estadoDia), ativo),
      horas);
  }));
  limparImpacto($("#formExpediente"));
  $("#salvarExpediente").textContent = `Salvar expediente de ${nomeProfissional(visao.profissionalExpediente)}`;
  $("#expedienteErro").textContent = "";
}

$("#formExpediente").addEventListener("submit", evento => {
  evento.preventDefault();
  const valores = new FormData(evento.currentTarget);
  const dias = {};
  for (let dia = 0; dia < 7; dia++) {
    dias[dia] = valores.get(`ativo-${dia}`) ? {
      inicio: valores.get(`inicio-${dia}`),
      fim: valores.get(`fim-${dia}`),
      pausaInicio: valores.get(`pausaInicio-${dia}`),
      pausaFim: valores.get(`pausaFim-${dia}`),
      filaInicio: valores.get(`filaInicio-${dia}`),
      filaFim: valores.get(`filaFim-${dia}`)
    } : null;
  }
  const id = visao.profissionalExpediente;
  const form = evento.currentTarget;
  enviando(form, async () => {
    if (!(await podeSalvar(form, () => salvarExpediente(id, dias, { simular: true })))) return;
    if (await resultado(salvarExpediente(id, dias), `Expediente de ${nomeProfissional(id)} salvo.`, $("#expedienteErro"))) {
      desenharExpediente();
      desenharAgenda();
    }
  });
});

/* Ausências e bloqueios */

const horasTexto = item => (item.horaInicio ? `${item.horaInicio}–${item.horaFim}` : "dia inteiro");

function registro(texto, detalhe, aoRemover) {
  const remover = el("button", { type: "button", class: "botao botao--perigo botao--pequeno" }, "Remover");
  confirmarNoBotao(remover, "Confirmar", aoRemover);
  return el("li", { class: "registro" },
    el("div", { class: "registro__texto" }, el("strong", {}, texto), el("span", { class: "numeros" }, detalhe)),
    remover);
}

function desenharAusencias() {
  const futuras = estado.ausencias.filter(item => item.fim >= hoje()).sort((a, b) => a.inicio.localeCompare(b.inicio));
  $("#listaAusencias").replaceChildren(...futuras.map(item => registro(
    nomeProfissional(item.profissionalId),
    `${item.inicio === item.fim ? formatarData(item.inicio) : `${formatarData(item.inicio)} a ${formatarData(item.fim)}`} · ${horasTexto(item)}`,
    async () => (await resultado(removerAusencia(item.id), "Ausência removida.")) && atualizarTudo())));
}

function desenharBloqueios() {
  const futuros = estado.bloqueios.filter(item => item.data >= hoje()).sort((a, b) => a.data.localeCompare(b.data));
  $("#listaBloqueios").replaceChildren(...futuros.map(item => registro(
    item.motivo,
    `${formatarData(item.data, { weekday: "short", day: "2-digit", month: "2-digit" })} · ${horasTexto(item)}`,
    async () => (await resultado(removerBloqueio(item.id), "Bloqueio removido.")) && atualizarTudo())));
}

function ligarFormulario(seletor, salvar, mensagem) {
  const form = $(seletor);
  form.addEventListener("submit", evento => {
    evento.preventDefault();
    const valores = Object.fromEntries(new FormData(form));
    enviando(form, async () => {
      if (!(await podeSalvar(form, () => salvar(valores, { simular: true })))) return;
      if (await resultado(salvar(valores), mensagem, form.querySelector(".campo__erro"))) {
        form.reset();
        limparImpacto(form);
        atualizarTudo();
      }
    });
  });
}

ligarFormulario("#formAusencia", criarAusencia, "Ausência registrada.");
ligarFormulario("#formBloqueio", criarBloqueio, "Bloqueio adicionado.");

/* Serviços */

const formServico = $("#formServico");
let servicoEditado = null;

// "45 min", "1h (60 min)", "1h15 (75 min)".
function rotuloDaDuracao(minutos) {
  if (minutos < 60) return `${minutos} min`;
  const resto = minutos % 60;
  return `${Math.floor(minutos / 60)}h${resto ? String(resto).padStart(2, "0") : ""} (${minutos} min)`;
}

// De 5 em 5 min até o máximo (os limites do servidor), mais o valor atual se ele estiver fora da lista.
function opcoesDeDuracao(atual) {
  const { passoDuracaoMinutos: passo, duracaoMaximaMinutos: maxima } = config.agenda;
  const opcoes = Array.from({ length: maxima / passo }, (_, indice) => (indice + 1) * passo);
  if (atual && !opcoes.includes(atual)) opcoes.push(atual);
  return opcoes.sort((a, b) => a - b).map(valor =>
    el("option", { value: valor, selected: valor === atual }, rotuloDaDuracao(valor)));
}

function preencherDuracoes(atual = 30) {
  $("#servicoDuracao").replaceChildren(...opcoesDeDuracao(atual));
}

function desenharIconesDeServico() {
  $("#servicoIcones").replaceChildren(...Object.entries(ICONES_DE_SERVICO).map(([nome, rotulo], indice) =>
    el("label", { class: "chip" }, el("input", { type: "radio", name: "icone", value: nome, checked: indice === 0 }), iconeDeServico(nome), rotulo)));
}

// "Programar edição": só na edição de um serviço que já existe. O dia começa amanhã.
function mostrarProgramar(editando) {
  $("#programarServico").hidden = !editando;
  formServico.elements.programar.checked = false;
  formServico.elements.aPartirDe.min = somarDias(hoje(), 1);
  formServico.elements.aPartirDe.value = "";
  $("#campoAPartirDe").hidden = true;
}

formServico.elements.programar.addEventListener("change", () => {
  const programar = formServico.elements.programar.checked;
  $("#campoAPartirDe").hidden = !programar;
  $("#salvarServico").textContent = programar ? "Programar edição" : "Salvar alterações";
  if (programar) formServico.elements.aPartirDe.focus();
});

function sairDaEdicaoServico() {
  servicoEditado = null;
  formServico.reset();
  limparImpacto(formServico);
  mostrarProgramar(false);
  formServico.querySelector(".campo__erro").textContent = "";
  preencherDuracoes();
  $("#servicoTitulo").textContent = "Novo serviço";
  $("#salvarServico").textContent = "Adicionar serviço";
  $("#cancelarEdicaoServico").hidden = true;
  desenharServicos();
}

function editarServico(servico) {
  servicoEditado = servico.id;
  formServico.querySelector(".campo__erro").textContent = "";
  formServico.elements.nome.value = servico.nome;
  formServico.elements.preco.value = servico.preco.toFixed(2).replace(".", ",");
  preencherDuracoes(servico.duracao);
  formServico.querySelector(`input[name="icone"][value="${servico.icone}"]`).checked = true;
  formServico.elements.complementar.checked = Boolean(servico.complementar);
  $("#servicoTitulo").textContent = "Editar serviço";
  limparImpacto(formServico);
  mostrarProgramar(true);
  $("#salvarServico").textContent = "Salvar alterações";
  $("#cancelarEdicaoServico").hidden = false;
  desenharServicos();
  formServico.scrollIntoView({ block: "start" });
  formServico.elements.preco.focus({ preventScroll: true });
}

$("#cancelarEdicaoServico").addEventListener("click", sairDaEdicaoServico);

formServico.addEventListener("submit", evento => {
  evento.preventDefault();
  const valores = new FormData(formServico);
  const dados = {
    nome: valores.get("nome"),
    preco: String(valores.get("preco")).replace(/\./g, "").replace(",", "."),
    duracao: valores.get("duracao"),
    icone: valores.get("icone"),
    complementar: valores.has("complementar"),
    aPartirDe: servicoEditado && valores.has("programar") ? valores.get("aPartirDe") : null
  };
  const erro = formServico.querySelector(".campo__erro");
  if (servicoEditado && valores.has("programar") && !dados.aPartirDe) {
    erro.textContent = "Escolha o dia em que os valores novos começam.";
    formServico.elements.aPartirDe.focus();
    return;
  }
  enviando(formServico, async () => {
    if (servicoEditado && !(await podeSalvar(formServico, () => atualizarServico(servicoEditado, dados, { simular: true }),
      "Se salvar, esses horários continuam na agenda com o tempo novo, para você avisar o cliente e remarcar se precisar."))) return;
    const pedido = servicoEditado ? atualizarServico(servicoEditado, dados) : criarServico(dados);
    const mensagem = !servicoEditado ? "Serviço adicionado."
      : dados.aPartirDe ? `Edição programada para ${formatarData(dados.aPartirDe)}.` : "Serviço atualizado.";
    if (!(await resultado(pedido, mensagem, erro))) return;
    sairDaEdicaoServico();
    desenharServicosNovo();
    atualizarHorariosNovo();
    desenharAgenda();
  });
});

// Desistir da edição programada: as datas dos clientes fixos voltam aos valores de antes.
function programadaBotao(servico) {
  const botao = el("button", { type: "button", class: "botao botao--contorno botao--pequeno", "aria-label": `Cancelar a edição programada de ${servico.nome}` },
    "Cancelar programação");
  confirmarNoBotao(botao, "Confirmar", async () => {
    if (!(await resultado(cancelarProgramada(servico.id), "Programação cancelada."))) return;
    desenharServicos();
    desenharServicosNovo();
    atualizarHorariosNovo();
    desenharAgenda();
  });
  return botao;
}

function desenharServicos() {
  $("#listaServicos").replaceChildren(...servicosAtivos(estado).map(servico => {
    const detalhe = `${servico.duracao} min · ${formatarMoeda(servico.preco)}${servico.complementar ? " · complementar" : ""}`;
    const { programada } = servico;
    const item = registro(servico.nome, detalhe, async () => {
      if (!(await resultado(removerServico(servico.id), "Serviço removido."))) return;
      if (servicoEditado === servico.id) sairDaEdicaoServico();
      else desenharServicos();
      desenharServicosNovo();
      atualizarHorariosNovo();
      desenharAgenda();
    });
    item.classList.toggle("registro--editando", servicoEditado === servico.id);
    item.prepend(el("span", { class: `registro__icone icone-servico--${servico.icone}` }, iconeDeServico(servico.icone)));
    item.querySelector(".botao--perigo").before(el("button", {
      type: "button",
      class: "botao botao--contorno botao--pequeno",
      "aria-label": `Editar ${servico.nome}`,
      onclick: () => editarServico(servico)
    }, "Editar"));
    if (programada) item.append(el("div", { class: "registro__programada" },
      el("span", { class: "numeros" },
        `A partir de ${formatarData(programada.aPartirDe)}: ${programada.duracao} min · ${formatarMoeda(programada.preco)}`),
      programadaBotao(servico)));
    return item;
  }));
}

/* Produtos */

// Reduz a foto antes de guardar, para caber no armazenamento do navegador.
const TIPOS_DE_FOTO = ["image/jpeg", "image/png", "image/webp"];

// quadrada: corta no centro (retrato dos profissionais, que aparece redondo no /agendar).
function reduzirFoto(arquivo, lado = 900, { quadrada = false } = {}) {
  return new Promise((resolver, rejeitar) => {
    const imagem = new Image();
    const endereco = URL.createObjectURL(arquivo);
    imagem.onload = () => {
      const corte = Math.min(imagem.width, imagem.height);
      const [x, y, largura, altura] = quadrada
        ? [(imagem.width - corte) / 2, (imagem.height - corte) / 2, corte, corte]
        : [0, 0, imagem.width, imagem.height];
      const escala = Math.min(1, lado / Math.max(largura, altura));
      const tela = el("canvas", { width: Math.round(largura * escala), height: Math.round(altura * escala) });
      tela.getContext("2d").drawImage(imagem, x, y, largura, altura, 0, 0, tela.width, tela.height);
      URL.revokeObjectURL(endereco);
      resolver(tela.toDataURL("image/jpeg", .82));
    };
    imagem.onerror = () => {
      URL.revokeObjectURL(endereco);
      rejeitar(new Error("Não deu para abrir essa imagem."));
    };
    imagem.src = endereco;
  });
}

const formProduto = $("#formProduto");
// Na edição: id do produto e a foto que ele terá (undefined = continua a mesma).
const edicao = { id: null, foto: undefined };

function mostrarPrevia(endereco) {
  const previa = $("#produtoPrevia");
  if (previa.src.startsWith("blob:")) URL.revokeObjectURL(previa.src);
  previa.hidden = !endereco;
  if (endereco) previa.src = endereco;
  else previa.removeAttribute("src");
  $("#produtoFotoTexto").textContent = endereco ? "Trocar foto" : "Adicionar foto";
  $("#removerFoto").hidden = !endereco;
}

function sairDaEdicao() {
  edicao.id = null;
  edicao.foto = undefined;
  formProduto.reset();
  formProduto.querySelector(".campo__erro").textContent = "";
  mostrarPrevia(null);
  $("#produtoTitulo").textContent = "Novo produto";
  $("#salvarProduto").textContent = "Adicionar à loja";
  $("#cancelarEdicao").hidden = true;
  desenharProdutos();
}

function editarProduto(produto) {
  edicao.id = produto.id;
  edicao.foto = undefined;
  formProduto.reset();
  formProduto.querySelector(".campo__erro").textContent = "";
  formProduto.elements.nome.value = produto.nome;
  formProduto.elements.preco.value = produto.preco.toFixed(2).replace(".", ",");
  formProduto.elements.descricao.value = produto.descricao || "";
  mostrarPrevia(produto.foto);
  $("#produtoTitulo").textContent = "Editar produto";
  $("#salvarProduto").textContent = "Salvar alterações";
  $("#cancelarEdicao").hidden = false;
  desenharProdutos();
  formProduto.scrollIntoView({ block: "start" });
  formProduto.elements.preco.focus({ preventScroll: true });
}

$("#cancelarEdicao").addEventListener("click", sairDaEdicao);

$("#removerFoto").addEventListener("click", () => {
  $("#produtoFoto").value = "";
  if (edicao.id) edicao.foto = null;
  mostrarPrevia(null);
});

$("#produtoFoto").addEventListener("change", evento => {
  const arquivo = evento.target.files[0];
  if (arquivo) mostrarPrevia(URL.createObjectURL(arquivo));
});

formProduto.addEventListener("submit", evento => {
  evento.preventDefault();
  enviando(evento.currentTarget, salvarProduto);
});

async function salvarProduto() {
  const form = formProduto;
  const erro = form.querySelector(".campo__erro");
  const valores = new FormData(form);
  const arquivo = valores.get("foto");

  let foto = edicao.id ? edicao.foto : null;
  if (arquivo instanceof File && arquivo.size) {
    if (!TIPOS_DE_FOTO.includes(arquivo.type)) {
      erro.textContent = "Use uma foto JPG, PNG ou WebP.";
      return;
    }
    try {
      foto = await reduzirFoto(arquivo);
    } catch (falha) {
      erro.textContent = falha.message;
      return;
    }
  }

  const dados = {
    nome: valores.get("nome"),
    preco: String(valores.get("preco")).replace(/\./g, "").replace(",", "."),
    descricao: valores.get("descricao"),
    foto
  };
  const pedido = edicao.id ? atualizarProduto(edicao.id, dados) : criarProduto(dados);
  if (await resultado(pedido, edicao.id ? "Produto atualizado na loja." : "Produto adicionado à loja.", erro)) {
    sairDaEdicao();
  }
}

function desenharProdutos() {
  const lista = $("#listaProdutos");
  if (!estado.produtos.length) {
    lista.replaceChildren(el("li", { class: "vazio" }, icone("sacola"),
      el("strong", {}, "Nenhum produto na loja"), el("p", {}, "Os produtos que você adicionar aparecem aqui e na loja.")));
    return;
  }
  lista.replaceChildren(...estado.produtos.map(produto => {
    const item = registro(produto.nome, formatarMoeda(produto.preco), async () => {
      if (!(await resultado(removerProduto(produto.id), "Produto removido da loja."))) return;
      if (edicao.id === produto.id) sairDaEdicao();
      else desenharProdutos();
    });
    item.classList.toggle("registro--editando", edicao.id === produto.id);
    item.querySelector(".botao--perigo").before(el("button", {
      type: "button",
      class: "botao botao--contorno botao--pequeno",
      "aria-label": `Editar ${produto.nome}`,
      onclick: () => editarProduto(produto)
    }, "Editar"));
    item.prepend(produto.foto
      ? el("img", { class: "registro__foto", src: produto.foto, alt: "" })
      : el("span", { class: "registro__foto registro__foto--vazia", "aria-hidden": "true" }, produto.nome[0]));
    return item;
  }));
}

/* Perfil dos profissionais no /agendar */

const formPerfil = $("#formPerfil");
// Foto do profissional em edição: undefined = continua a mesma, null = tirar.
let fotoDoPerfil;

function mostrarPreviaPerfil(endereco, enviada) {
  const previa = $("#perfilPrevia");
  if (previa.src.startsWith("blob:")) URL.revokeObjectURL(previa.src);
  previa.hidden = !endereco;
  if (endereco) previa.src = endereco;
  else previa.removeAttribute("src");
  $("#perfilFotoTexto").textContent = enviada ? "Trocar foto" : "Adicionar foto";
  $("#removerFotoPerfil").hidden = !enviada;
}

function desenharPerfil() {
  const id = visao.profissionalPerfil;
  $("#profPerfil").replaceChildren(...config.profissionais.map(pessoa => el("button", {
    type: "button",
    class: "chip",
    "aria-pressed": String(pessoa.id === id),
    onclick: () => {
      visao.profissionalPerfil = pessoa.id;
      desenharPerfil();
    }
  }, pessoa.nome)));

  // estado.profissionais tem a foto enviada (ou vazio); config.profissionais já cai na provisória.
  const doServidor = estado.profissionais.find(pessoa => pessoa.id === id);
  formPerfil.reset();
  formPerfil.elements.nome.value = doServidor.nome;
  formPerfil.elements.descricao.value = doServidor.descricao;
  formPerfil.querySelector(".campo__erro").textContent = "";
  fotoDoPerfil = undefined;
  mostrarPreviaPerfil(profissionalPorId(id)?.foto, Boolean(doServidor.foto));
}

$("#perfilFoto").addEventListener("change", evento => {
  const arquivo = evento.target.files[0];
  if (arquivo) mostrarPreviaPerfil(URL.createObjectURL(arquivo), true);
});

$("#removerFotoPerfil").addEventListener("click", () => {
  $("#perfilFoto").value = "";
  fotoDoPerfil = null;
  mostrarPreviaPerfil(null, false);
});

formPerfil.addEventListener("submit", evento => {
  evento.preventDefault();
  enviando(formPerfil, async () => {
    const erro = formPerfil.querySelector(".campo__erro");
    const arquivo = formPerfil.elements.foto.files[0];
    let foto = fotoDoPerfil;
    if (arquivo) {
      if (!TIPOS_DE_FOTO.includes(arquivo.type)) {
        erro.textContent = "Use uma foto JPG, PNG ou WebP.";
        return;
      }
      try {
        foto = await reduzirFoto(arquivo, 400, { quadrada: true });
      } catch (falha) {
        erro.textContent = falha.message;
        return;
      }
    }
    const dados = { nome: formPerfil.elements.nome.value, descricao: formPerfil.elements.descricao.value };
    if (foto !== undefined) dados.foto = foto;
    const nome = dados.nome.trim() || "profissional";
    if (await resultado(atualizarProfissional(visao.profissionalPerfil, dados), `Perfil de ${nome} salvo.`, erro)) atualizarTudo();
  });
});

/* Sessão e dados de teste */

$("#sessaoNome").textContent = estado.eu.nome;
$("#sair").addEventListener("click", async () => {
  await sair();
  location.reload();
});

$("#ferramentasDeTeste").hidden = !estado.ferramentasDeTeste;

confirmarNoBotao($("#apagarTudo"), "Toque de novo: apaga atendimentos, ausências e bloqueios", async () => {
  if (await resultado(apagarDadosDeTeste(), "Dados de teste apagados.")) atualizarTudo();
});

confirmarNoBotao($("#gerarExemplo"), "Toque de novo: troca os atendimentos atuais", async () => {
  const mensagem = retorno => `${retorno.total} atendimentos de exemplo gerados (agosto a outubro e a semana atual lotada).`;
  if (!(await resultado(carregarExemplo(gerarExemplo(estado)), mensagem))) return;
  irPara(hoje());
  atualizarTudo();
});

/* Início */

function atualizarTudo() {
  desenharAgenda();
  desenharExpediente();
  desenharPerfil();
  desenharAusencias();
  desenharBloqueios();
  desenharServicos();
  desenharServicosNovo();
  desenharProdutos();
  atualizarHorariosNovo();
  atualizarRelatorios();
}

preencherMarca();
aplicarIcones();
mascararTelefone(formNovo.elements.telefone);
desenharFormNovo();
preencherDuracoes();
desenharIconesDeServico();
montarFiltro();
iniciarRelatorios(() => estado);
$("#ausenciaProfissional").replaceChildren(...opcoesProfissionais());
atualizarTudo();
abrirAba(location.hash.slice(1));

// Um cliente marcou pelo site, ou outro barbeiro mexeu no painel: a agenda se atualiza sozinha.
aoMudar(carregar, novo => {
  estado = novo;
  desenharAgenda();
  desenharServicos();
  desenharServicosNovo();
  desenharProdutos();
  atualizarRelatorios();
  if ($("#janelaNovo").open) atualizarHorariosNovo();
});
