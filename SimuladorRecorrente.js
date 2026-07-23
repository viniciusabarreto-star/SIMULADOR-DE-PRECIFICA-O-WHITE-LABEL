// ============================================================
// SimuladorRecorrente.gs — Backend do Simulador de Serviços Recorrentes
// Simulador de Precificação
//
// Segundo simulador, em paralelo ao Simulador de Precificação (Simulador.js):
// precifica serviços contínuos (Squads, Bodyshops, SLAs — contratos de 6 a
// 12+ meses), onde cada recurso trabalha um mês fechado de HORAS_MENSAIS_
// PADRAO horas (8h x 22 dias), em vez de horas digitadas livremente por
// recurso como no Simulador de Precificação. Reaproveita o que é genérico
// do Simulador.js/Recursos.js/Codigo.js (getUnidades, getCidades,
// getAliquotas/getAliquotaPorEmpresa, usuarioEhAdministrador/getEmailUsuario,
// _podeAcessarSimulacao, withLock, _criarAbaHelper) sem duplicar nada disso
// aqui. Cargos são um cadastro APARTADO (RecursosRecorrente.js/TB_CARGOS_
// RECORRENTE) — valores/hora próprios, diferentes do Simulador de
// Precificação. V1: sem PDF/QR/OCR (ver README/plano — fase 2).
//
// PRO RATA POR RECURSO + PRAZO INDETERMINADO:
//  - O contrato tem sua própria Data Início + Duração (ou "Prazo
//    Indeterminado"), que definem a Data Fim (ou, no indeterminado, uma
//    janela de projeção anual de 12 meses) — isso rege a RECEITA (o cliente
//    paga um valor mensal combinado, independente de quando cada pessoa foi
//    alocada).
//  - Cada RECURSO (linha da equipe) tem sua PRÓPRIA Data Início (pode ser
//    igual ou posterior à do contrato, pra quando a pessoa entrou depois) —
//    isso rege o CUSTO daquela pessoa especificamente, prorateado no mês
//    dela até a mesma Data Fim/janela do contrato.
//  - Por isso a margem TOTAL do contrato (MARKUP) pode diferir da margem
//    MENSAL nominal (MARKUP_MENSAL) — a primeira reflete o blend real de
//    custos parciais por pessoa, a segunda é "se o mês fosse cheio com todo
//    mundo já alocado".
// ============================================================

var SHEETS_SIM_REC = {
  SIMULADOR: 'SIMULADOR_RECORRENTE',
  RECURSOS:  'SIMULADOR_RECORRENTE_RECURSOS'
};

// 8h/dia x 22 dias uteis = mes fechado padrao para servicos recorrentes.
var HORAS_MENSAIS_PADRAO = 176;

// Prazo indeterminado nao tem duracao real - usa uma janela de projecao
// anual (12 meses) so pra exibir "Total Anual" no lugar de "Total do Contrato".
var MESES_PROJECAO_INDETERMINADO = 12;

var COL_SIM_REC = {
  ID:1, CLIENTE:2, PROJETO:3,
  STAFF:4, HEAD:5, GPP:6,
  UNIDADE_DONA:7, UNIDADE_ENTREGA:8,
  TIPO_CONTRATO:9,
  DURACAO_MESES:10,
  COND_PAGAMENTO:11, EMPRESA_FAT:12,
  TRIBUTACAO:13, FATOR_TRIB:14, ALIQUOTA:15,
  VALOR_MENSAL_BRUTO:16, VALOR_MENSAL_LIQUIDO:17, CUSTO_MENSAL:18, MARKUP_MENSAL:19,
  VALOR_BRUTO:20, VALOR_LIQUIDO:21, CUSTO_TOTAL:22, LUCRO:23, MARKUP:24,
  DATA_INICIO:25, DATA_FIM:26,
  CRIADOR:27, DATA_CRIACAO:28, STATUS:29,
  NUM_CONTRATO:30, COD_PROJETO:31,
  CNPJ_CLIENTE:32, COD_CLIENTE:33, NOME_CLIENTE:34,
  VERSAO:35, ATIVO:36, PROTOCOLO:37, ID_BASE:38,
  OPORTUNIDADE:39, PROPOSTA:40,
  PRAZO_INDETERMINADO:41,
  LINK_PDF:42,
  // Valores dos campos CUSTOM criados pelo admin em Cadastro > Campos do
  // Simulador (ver CamposSimulador.js) - mesmo mecanismo do Simulador de
  // Precificacao (Simulador.js/COL_SIM.CAMPOS_EXTRAS).
  CAMPOS_EXTRAS:43
};
var COL_SIM_REC_TOTAL = 43;

var COL_RECURSOS_REC = { ID_SIM:1, CARGO:2, QUANTIDADE:3, HORAS_MENSAIS:4, VALOR_HORA:5, DATA_INICIO:6, CUSTO_MENSAL:7, CUSTO_TOTAL_CONTRATO:8, CONTA_HANNA:9 };

// Cliente com exigencia especial: quando o Cod. Cliente selecionado for este,
// o formulario pede (por recurso) o numero da Conta Hanna dessa pessoa.
var CLIENTE_EXIGE_CONTA_HANNA = 'D0003U';

/**
 * Pro rata do primeiro mes + Data Fim (ou fim da janela de projecao) de UMA
 * data de inicio + quantidade de meses - usado tanto pro contrato (receita)
 * quanto, com a Data Fim resultante como referencia compartilhada, pra cada
 * recurso (custo) via _multiplicadorRecursoAteData.
 *
 * O primeiro mes e cobrado proporcionalmente aos dias corridos a partir da
 * Data Inicio (INCLUSIVE o proprio dia), ate o fim daquele mes - ex.: inicio
 * dia 13/07 (julho tem 31 dias) => 31-13+1 = 19 dias cobrados no 1o mes.
 * Os meses seguintes sao meses CHEIOS de calendario. A Data Fim e o ULTIMO
 * DIA do mes que completa "meses" competencias a partir do mes de inicio
 * (contando o mes parcial como a 1a competencia) - ex.: inicio 13/07/2026 +
 * 12 meses => competencia final = 06/2027 => Data Fim = 30/06/2027 (NAO
 * 12/07/2027, que seria a soma ingenua de 12 meses corridos).
 */
function _calcularProRataContratoRecorrente(dataInicioStr, meses) {
  var partes = String(dataInicioStr || '').split('-');
  var ano = parseInt(partes[0], 10), mes = parseInt(partes[1], 10) - 1, dia = parseInt(partes[2], 10);
  meses = parseInt(meses, 10) || 0;
  if (!ano || isNaN(mes) || !dia || !meses) {
    return { multiplicadorMeses: meses, dataFim: null, fatorProRataPrimeiroMes: 1 };
  }
  var diasNoMesInicio = new Date(ano, mes + 1, 0).getDate();
  var diasCobrados = diasNoMesInicio - dia + 1;
  var fatorProRataPrimeiroMes = Math.max(0, Math.min(1, diasCobrados / diasNoMesInicio));
  var mesesCheios = Math.max(0, meses - 1);
  var multiplicadorMeses = mesesCheios + fatorProRataPrimeiroMes;
  var mesFinalOffset = mes + (meses - 1);
  var dataFim = new Date(ano, mesFinalOffset + 1, 0);
  return { multiplicadorMeses: multiplicadorMeses, dataFim: dataFim, fatorProRataPrimeiroMes: fatorProRataPrimeiroMes };
}

/**
 * Multiplicador de meses de UM RECURSO especifico, da Data Inicio DELE ate
 * uma Data Fim de referencia compartilhada (a do contrato, ou o fim da
 * janela de projecao anual no caso de prazo indeterminado). Se o recurso
 * comeca depois da Data Fim de referencia, retorna 0 (nao contribui).
 */
function _multiplicadorRecursoAteData(dataInicioStr, dataFimRef) {
  var partes = String(dataInicioStr || '').split('-');
  var ano = parseInt(partes[0], 10), mes = parseInt(partes[1], 10) - 1, dia = parseInt(partes[2], 10);
  if (!ano || isNaN(mes) || !dia || !dataFimRef) return 0;
  var diasNoMesInicio = new Date(ano, mes + 1, 0).getDate();
  var diasCobrados = diasNoMesInicio - dia + 1;
  var fatorProRataPrimeiroMes = Math.max(0, Math.min(1, diasCobrados / diasNoMesInicio));
  var mesesTotais = (dataFimRef.getFullYear() * 12 + dataFimRef.getMonth()) - (ano * 12 + mes) + 1;
  if (mesesTotais <= 0) return 0;
  var mesesCheios = Math.max(0, mesesTotais - 1);
  return mesesCheios + fatorProRataPrimeiroMes;
}

// --- SETUP ---
function criarAbasSimuladorRecorrente() {
  var ss = getSS();
  _criarAbaHelper(ss, SHEETS_SIM_REC.SIMULADOR, [
    'ID Simulacao','Cliente','Contrato','STAFF','HEAD','GPP','Unidade Dona','Unidade Entrega',
    'Tipo de Servico Recorrente','Duracao (Meses)','Cond. Pagamento','Empresa Faturamento',
    'Tributacao','Fator Tributario','Aliquota (%)',
    'Valor Mensal Bruto','Valor Mensal Liquido','Custo Mensal','Markup Mensal (%)',
    'Valor Bruto (Total)','Valor Liquido (Total)','Custo Total','Lucro (Total)','Markup Total (%)',
    'Data Inicio','Data Fim','Criador','Data Criacao','Status','Num Contrato','Cod Projeto',
    'CNPJ Cliente','Cod Cliente','Nome Cliente','Versao','Ativo','Protocolo','ID Base',
    'Oportunidade','Proposta','Prazo Indeterminado','Link PDF','Campos Extras'
  ]);
  _criarAbaHelper(ss, SHEETS_SIM_REC.RECURSOS, ['ID Simulacao','Cargo','Quantidade','Horas Mensais','Valor Hora','Data Inicio','Custo Mensal','Custo Total Contrato','Conta Hanna']);
  return { ok: true, mensagem: 'Abas do Simulador Recorrente criadas!' };
}

// --- LISTAS (Tipo de Servico Recorrente) ---
var LISTAS_SIMULADOR_RECORRENTE_PADRAO = { tipoContrato: ['SQUAD', 'BODYSHOP', 'SLA'] };

function getListasSimuladorRecorrente() {
  var salvo = getParametro('LISTAS_SIMULADOR_RECORRENTE');
  var listas = salvo ? JSON.parse(salvo) : {};
  Object.keys(LISTAS_SIMULADOR_RECORRENTE_PADRAO).forEach(function (k) {
    if (!Array.isArray(listas[k]) || !listas[k].length) listas[k] = LISTAS_SIMULADOR_RECORRENTE_PADRAO[k];
  });
  return listas;
}

// --- DADOS FORMULARIO ---
// Unidades/Cidades/Aliquotas SAO COMPARTILHADAS com o Simulador de
// Precificacao (getUnidades/getCidades/getAliquotas, ja globais). Cargos sao
// do cadastro APARTADO (getCargosRecorrente, RecursosRecorrente.js).
function getDadosSimuladorRecorrente() {
  try {
    var listas = getListasSimuladorRecorrente();
    var aliquotas = getAliquotas();
    var unidadesRes = getUnidades();
    var unidades = (unidadesRes && unidadesRes.ok) ? unidadesRes.dados.map(function(u){ return u.unidade || u.nome || String(u); }) : [];
    var cargosRes = getCargosRecorrente();
    var cargos = (cargosRes && cargosRes.ok) ? cargosRes.dados : [];
    var cidadesRes = getCidades();
    var cidades = (cidadesRes && cidadesRes.ok) ? cidadesRes.dados : [];
    var camposRes = getCamposSimulador('Recorrente');
    return {
      ok: true,
      listas: listas,
      aliquotas: aliquotas,
      unidades: Array.isArray(unidades) ? unidades : [],
      cargos: cargos,
      cidades: cidades,
      empresasFaturamento: cidades.map(function(c){ return c.cidade; }),
      horasMensaisPadrao: HORAS_MENSAIS_PADRAO,
      mesesProjecaoIndeterminado: MESES_PROJECAO_INDETERMINADO,
      clienteExigeContaHanna: CLIENTE_EXIGE_CONTA_HANNA,
      camposConfig: (camposRes && camposRes.ok) ? camposRes.dados : []
    };
  } catch (e) {
    logErro('getDadosSimuladorRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

// --- SALVAR SIMULACAO RECORRENTE ---
function salvarSimulacaoRecorrente(dados) {
  return withLock(function () { return _salvarSimulacaoRecorrenteImpl(dados); });
}

function _salvarSimulacaoRecorrenteImpl(dados) {
  try {
    _validarSimulacaoRecorrente(dados);
    var sheet = getSheet(SHEETS_SIM_REC.SIMULADOR);
    if (!sheet) { criarAbasSimuladorRecorrente(); sheet = getSheet(SHEETS_SIM_REC.SIMULADOR); }
    var _idInfo = _gerarIdSimulacaoRecorrente(dados);
    var idSim = _idInfo.idSim;
    var idBase = _idInfo.idBase;
    var versaoSim = _idInfo.versao;
    var protocoloSim = _idInfo.protocolo;
    var agora = new Date();
    var criador = dados.analista || getEmailUsuario();

    var prazoIndeterminado = !!dados.prazoIndeterminado;
    var duracaoMeses = prazoIndeterminado ? 0 : (parseInt(dados.duracaoMeses, 10) || 0);
    var mesesParaCalculo = prazoIndeterminado ? MESES_PROJECAO_INDETERMINADO : duracaoMeses;

    var aliq = getAliquotaPorEmpresa(dados.empresaFaturamento);
    var fatorEfetivo = (dados.fator !== undefined && dados.fator !== null && dados.fator !== '' && !isNaN(parseFloat(dados.fator))) ? parseFloat(dados.fator) : aliq.fator;

    // valorVenda aqui e o VALOR MENSAL (preco cotado por mes), nao o total do contrato.
    var valorDigitado = parseFloat(dados.valorVenda) || 0;
    var brutoMensal, liquidoMensal;
    if (dados.tributacao === "Bruto") {
      brutoMensal = valorDigitado;
      liquidoMensal = brutoMensal * fatorEfetivo;
    } else {
      liquidoMensal = valorDigitado;
      brutoMensal = fatorEfetivo > 0 ? liquidoMensal / fatorEfetivo : liquidoMensal;
    }

    // Pro rata do contrato (receita) + Data Fim/janela de referencia
    // (compartilhada com o pro rata de CADA recurso, abaixo).
    var pr = _calcularProRataContratoRecorrente(dados.dataInicio, mesesParaCalculo);
    var multiplicadorContrato = pr.multiplicadorMeses;
    var dataFimRef = pr.dataFim;

    // Custo: recalculado aqui (nao confia no que o cliente somou) - cada
    // recurso tem sua PROPRIA Data Inicio (pode ser depois da Data Inicio do
    // contrato), prorateada ate a MESMA dataFimRef do contrato.
    var custoMensal = 0;
    var custoTotalContrato = 0;
    var recursosPreparados = (dados.recursos || []).map(function (r) {
      var qtd = parseFloat(r.quantidade) || 1;
      var valorHora = parseFloat(r.valorHora) || 0;
      var cMensal = qtd * HORAS_MENSAIS_PADRAO * valorHora;
      var dataInicioRecurso = r.dataInicio || dados.dataInicio;
      var multiplicadorRecurso = _multiplicadorRecursoAteData(dataInicioRecurso, dataFimRef);
      var cTotalContrato = cMensal * multiplicadorRecurso;
      custoMensal += cMensal;
      custoTotalContrato += cTotalContrato;
      return { cargo: r.cargo || "", qtd: qtd, valorHora: valorHora, dataInicio: dataInicioRecurso || "", custoMensal: cMensal, custoTotalContrato: cTotalContrato, contaHanna: r.contaHanna || "" };
    });

    var lucroMensal = liquidoMensal - custoMensal;
    var markupMensal = liquidoMensal > 0 ? ((lucroMensal / liquidoMensal) * 100) : 0;

    var valorBrutoTotal = brutoMensal * multiplicadorContrato;
    var valorLiquidoTotal = liquidoMensal * multiplicadorContrato;
    var lucroTotal = valorLiquidoTotal - custoTotalContrato;
    var markupTotal = valorLiquidoTotal > 0 ? ((lucroTotal / valorLiquidoTotal) * 100) : 0;

    var linha = new Array(COL_SIM_REC_TOTAL).fill("");
    linha[COL_SIM_REC.ID-1] = idSim;
    linha[COL_SIM_REC.VERSAO-1] = versaoSim;
    linha[COL_SIM_REC.ATIVO-1] = true;
    linha[COL_SIM_REC.PROTOCOLO-1] = protocoloSim;
    linha[COL_SIM_REC.ID_BASE-1] = idBase;
    linha[COL_SIM_REC.CLIENTE-1] = dados.nomeCliente || "";
    linha[COL_SIM_REC.PROJETO-1] = dados.nomeProjeto || "";
    // STAFF/HEAD/GPP: campos mantidos na planilha por paridade com COL_SIM,
    // mas removidos do formulario do Simulador Recorrente (nao fazem sentido
    // pra contrato de servico continuo) - ficam sempre em branco.
    linha[COL_SIM_REC.STAFF-1] = dados.staff || "";
    linha[COL_SIM_REC.HEAD-1] = dados.head || "";
    linha[COL_SIM_REC.GPP-1] = dados.gpp || "";
    linha[COL_SIM_REC.UNIDADE_DONA-1] = dados.unidadeDona || "";
    linha[COL_SIM_REC.UNIDADE_ENTREGA-1] = dados.unidadeEntrega || "";
    linha[COL_SIM_REC.TIPO_CONTRATO-1] = dados.tipoContrato || "";
    linha[COL_SIM_REC.DURACAO_MESES-1] = duracaoMeses;
    linha[COL_SIM_REC.COND_PAGAMENTO-1] = dados.condicaoPagamento || "";
    linha[COL_SIM_REC.EMPRESA_FAT-1] = dados.empresaFaturamento || "";
    linha[COL_SIM_REC.TRIBUTACAO-1] = dados.tributacao || "";
    linha[COL_SIM_REC.FATOR_TRIB-1] = fatorEfetivo;
    linha[COL_SIM_REC.ALIQUOTA-1] = aliq.aliquota;
    linha[COL_SIM_REC.VALOR_MENSAL_BRUTO-1] = brutoMensal;
    linha[COL_SIM_REC.VALOR_MENSAL_LIQUIDO-1] = liquidoMensal;
    linha[COL_SIM_REC.CUSTO_MENSAL-1] = custoMensal;
    linha[COL_SIM_REC.MARKUP_MENSAL-1] = markupMensal;
    linha[COL_SIM_REC.VALOR_BRUTO-1] = valorBrutoTotal;
    linha[COL_SIM_REC.VALOR_LIQUIDO-1] = valorLiquidoTotal;
    linha[COL_SIM_REC.CUSTO_TOTAL-1] = custoTotalContrato;
    linha[COL_SIM_REC.LUCRO-1] = lucroTotal;
    linha[COL_SIM_REC.MARKUP-1] = markupTotal;
    linha[COL_SIM_REC.DATA_INICIO-1] = dados.dataInicio || "";
    linha[COL_SIM_REC.DATA_FIM-1] = prazoIndeterminado ? "" : (dataFimRef || "");
    linha[COL_SIM_REC.CRIADOR-1] = criador;
    linha[COL_SIM_REC.DATA_CRIACAO-1] = agora;
    linha[COL_SIM_REC.STATUS-1] = "ATIVO";
    linha[COL_SIM_REC.NUM_CONTRATO-1] = "";
    linha[COL_SIM_REC.COD_PROJETO-1] = "";
    linha[COL_SIM_REC.CNPJ_CLIENTE-1] = dados.cnpjCliente || "";
    linha[COL_SIM_REC.COD_CLIENTE-1] = dados.codCliente || "";
    linha[COL_SIM_REC.NOME_CLIENTE-1] = dados.nomeCliente || "";
    linha[COL_SIM_REC.OPORTUNIDADE-1] = dados.oportunidade || "";
    linha[COL_SIM_REC.PROPOSTA-1] = dados.proposta || "";
    linha[COL_SIM_REC.PRAZO_INDETERMINADO-1] = prazoIndeterminado ? 'SIM' : 'NAO';
    linha[COL_SIM_REC.CAMPOS_EXTRAS-1] = JSON.stringify(dados.camposExtras||{});

    // Inativar versoes anteriores da mesma precificacao (preserva historico) - mesmo padrao de Simulador.js.
    if (versaoSim > 1) {
      var _ult = sheet.getLastRow();
      if (_ult > 1) {
        var _vals = sheet.getRange(2, 1, _ult - 1, COL_SIM_REC.ID_BASE).getValues();
        for (var _i = 0; _i < _vals.length; _i++) {
          if ((_vals[_i][COL_SIM_REC.ID_BASE-1] || '').toString() === idBase && _vals[_i][COL_SIM_REC.ATIVO-1] === true) {
            sheet.getRange(_i + 2, COL_SIM_REC.ATIVO).setValue(false);
          }
        }
      }
    }
    sheet.appendRow(linha);
    if (recursosPreparados.length > 0) _salvarRecursosSimulacaoRecorrente(idSim, recursosPreparados);

    return {
      ok: true,
      idSim: idSim, idBase: idBase, versao: versaoSim, protocolo: protocoloSim,
      dataFim: prazoIndeterminado ? null : dataFimRef,
      // So a MENSAGEM exibe o protocolo trocado (REC- -> ID-, so cosmetico -
      // ver _exibirProtocoloRecorrente); idSim/protocolo acima continuam com
      // o prefixo real, usados pelo cliente para a proxima chamada (gerar PDF).
      mensagem: "Simulacao recorrente salva com sucesso! Protocolo: " + _exibirProtocoloRecorrente(idSim)
    };
  } catch (e) {
    logErro('salvarSimulacaoRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

function _salvarRecursosSimulacaoRecorrente(idSim, recursosPreparados) {
  var sheet = getSheet(SHEETS_SIM_REC.RECURSOS);
  if (!sheet) return;
  recursosPreparados.forEach(function (r) {
    sheet.appendRow([idSim, r.cargo, r.qtd, HORAS_MENSAIS_PADRAO, r.valorHora, r.dataInicio, r.custoMensal, r.custoTotalContrato, r.contaHanna || ""]);
  });
}

// ID versionado, prefixo REC- (contador INDEPENDENTE do Simulador de
// Precificacao — varre so a propria planilha SIMULADOR_RECORRENTE).
function _gerarIdSimulacaoRecorrente(dados) {
  var sheet = getSheet(SHEETS_SIM_REC.SIMULADOR);
  if (!sheet) { criarAbasSimuladorRecorrente(); sheet = getSheet(SHEETS_SIM_REC.SIMULADOR); }
  var ultima = sheet.getLastRow();
  var cli = (dados.nomeCliente || dados.cliente || '').toString().trim().toUpperCase();
  var proj = (dados.nomeProjeto || dados.projeto || '').toString().trim().toUpperCase();
  var idBase = null, maxSeq = 0;
  if (ultima > 1) {
    var rng = sheet.getRange(2, 1, ultima - 1, COL_SIM_REC.ID_BASE).getValues();
    for (var i = 0; i < rng.length; i++) {
      var r = rng[i];
      var rBase = (r[COL_SIM_REC.ID_BASE-1] || '').toString();
      var rCli = (r[COL_SIM_REC.NOME_CLIENTE-1] || r[COL_SIM_REC.CLIENTE-1] || '').toString().trim().toUpperCase();
      var rProj = (r[COL_SIM_REC.PROJETO-1] || '').toString().trim().toUpperCase();
      var mm = rBase.match(/REC-(\d+)/);
      if (mm) { var seq = parseInt(mm[1], 10); if (seq > maxSeq) maxSeq = seq; }
      if (rCli === cli && rProj === proj && rBase && !idBase) { idBase = rBase; }
    }
  }
  var versao;
  if (idBase) {
    var maxVer = 0;
    var rng2 = sheet.getRange(2, 1, Math.max(ultima - 1, 1), COL_SIM_REC.ID_BASE).getValues();
    for (var j = 0; j < rng2.length; j++) {
      if ((rng2[j][COL_SIM_REC.ID_BASE-1] || '').toString() === idBase) {
        var v = parseInt(rng2[j][COL_SIM_REC.VERSAO-1], 10) || 0; if (v > maxVer) maxVer = v;
      }
    }
    versao = maxVer + 1;
  } else {
    var nextSeq = maxSeq + 1;
    var pad = ('000000' + nextSeq).slice(-6);
    idBase = 'REC-' + pad;
    versao = 1;
  }
  var idSim = idBase + '-' + versao;
  return { idSim: idSim, idBase: idBase, versao: versao, protocolo: idSim };
}

function _validarSimulacaoRecorrente(dados) {
  var mapaCampos = _mapaCamposSimuladorPorChave('Recorrente');
  var obrig = [['nomeCliente','Cliente'],['oportunidade','Oportunidade'],['proposta','Proposta'],['nomeProjeto','Nome do Contrato'],['unidadeDona','Unidade Dona'],['tipoContrato','Tipo de Serviço Recorrente'],['empresaFaturamento','Empresa de Faturamento'],['valorVenda','Valor Mensal'],['dataInicio','Data Início']];
  obrig.forEach(function (p) {
    var campo = mapaCampos[p[0]];
    if (campo && campo.ativo === false) return; // campo oculto pelo admin - nao bloqueia o salvamento
    var rotulo = (campo && campo.rotulo) ? campo.rotulo : p[1];
    if (!dados[p[0]]) throw new Error("Campo obrigatorio: " + rotulo);
  });
  if (!dados.prazoIndeterminado && !(parseInt(dados.duracaoMeses, 10) > 0)) throw new Error("Informe a Duracao do Contrato (meses) ou marque Prazo Indeterminado.");
  if (!dados.recursos || dados.recursos.length === 0) throw new Error("Adicione pelo menos um recurso.");
  // Excecao Conta Hanna: cliente D0003U exige o numero da Conta Hanna de cada recurso.
  if (String(dados.codCliente || '').trim().toUpperCase() === CLIENTE_EXIGE_CONTA_HANNA) {
    var faltando = dados.recursos.some(function (r) { return !String(r.contaHanna || '').trim(); });
    if (faltando) throw new Error("Informe o Nº da Conta Hanna de todos os recursos (obrigatório para este cliente).");
  }
}

// --- LISTAR / DETALHE ---
function _acharLinhaSimulacaoRecorrente(sheet, idSim) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var colunaId = sheet.getRange(2, COL_SIM_REC.ID, last - 1, 1);
  var match = colunaId.createTextFinder(String(idSim)).matchEntireCell(true).findNext();
  return match ? match.getRow() : -1;
}

function listarSimulacoesRecorrentes(filtros) {
  try {
    filtros = filtros || {};
    var sheet = getSheet(SHEETS_SIM_REC.SIMULADOR);
    if (!sheet) return { ok: true, dados: [] };
    var d = sheet.getDataRange().getValues();
    var result = [];
    var _hdr = (d.length > 0 && String(d[0][COL_SIM_REC.ID-1]).indexOf('REC-') !== 0) ? 1 : 0;
    var _admin = usuarioEhAdministrador();
    var _meuEmail = String(getEmailUsuario() || '').toLowerCase();
    for (var i = _hdr; i < d.length; i++) {
      if (!d[i][COL_SIM_REC.ID-1]) continue;
      var item = _rowToSimulacaoRecorrente(d[i]);
      if (!_admin && String(item.criador || '').toLowerCase() !== _meuEmail) continue;
      if (filtros.status && filtros.status !== "TODOS" && item.status !== filtros.status) continue;
      if (filtros.busca) {
        var b = filtros.busca.toLowerCase();
        var _idTxt = String(item.protocolo || item.id || '').toLowerCase();
        if (!item.cliente.toLowerCase().includes(b) && !item.projeto.toLowerCase().includes(b) && !_idTxt.includes(b)) continue;
      }
      result.push(item);
    }
    result.reverse();
    return JSON.parse(JSON.stringify({ ok: true, dados: result }));
  } catch (e) {
    logErro('listarSimulacoesRecorrentes', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function getDetalheSimulacaoRecorrenteParaEdicao(idSim) {
  try {
    var det = getDetalheSimulacaoRecorrente(idSim);
    if (!det.ok) return det;
    if (!_podeAcessarSimulacao(det.simulacao)) {
      return { ok: false, mensagem: 'Você não tem permissão para editar esta precificação.' };
    }
    return JSON.parse(JSON.stringify(det));
  } catch (e) {
    logErro('getDetalheSimulacaoRecorrenteParaEdicao', e);
    return { ok: false, mensagem: e.message };
  }
}

function getDetalheSimulacaoRecorrente(idSim) {
  try {
    var sheet = getSheet(SHEETS_SIM_REC.SIMULADOR);
    if (!sheet) return { ok: false, mensagem: "Planilha nao encontrada." };
    var linha = _acharLinhaSimulacaoRecorrente(sheet, idSim);
    if (linha === -1) return { ok: false, mensagem: "Simulacao nao encontrada." };
    var row = sheet.getRange(linha, 1, 1, COL_SIM_REC_TOTAL).getValues()[0];
    var sim = _rowToSimulacaoRecorrente(row);
    sim.recursos = getRecursosSimulacaoRecorrente(idSim);
    return { ok: true, simulacao: sim };
  } catch (e) {
    logErro('getDetalheSimulacaoRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

function getRecursosSimulacaoRecorrente(idSim) {
  var sheet = getSheet(SHEETS_SIM_REC.RECURSOS);
  if (!sheet) return [];
  var d = sheet.getDataRange().getValues();
  var r = [];
  for (var i = 1; i < d.length; i++) {
    if (d[i][COL_RECURSOS_REC.ID_SIM-1] === idSim) {
      r.push({
        cargo: d[i][COL_RECURSOS_REC.CARGO-1],
        quantidade: d[i][COL_RECURSOS_REC.QUANTIDADE-1],
        horasMensais: d[i][COL_RECURSOS_REC.HORAS_MENSAIS-1],
        valorHora: d[i][COL_RECURSOS_REC.VALOR_HORA-1],
        dataInicio: d[i][COL_RECURSOS_REC.DATA_INICIO-1],
        custoMensal: d[i][COL_RECURSOS_REC.CUSTO_MENSAL-1],
        custoTotalContrato: d[i][COL_RECURSOS_REC.CUSTO_TOTAL_CONTRATO-1],
        contaHanna: d[i][COL_RECURSOS_REC.CONTA_HANNA-1] || ""
      });
    }
  }
  return r;
}

function _rowToSimulacaoRecorrente(row) {
  var _ativo = (row[COL_SIM_REC.ATIVO-1] === true || row[COL_SIM_REC.ATIVO-1] === 'true' || row[COL_SIM_REC.ATIVO-1] === 'TRUE');
  var _prazoIndeterminado = String(row[COL_SIM_REC.PRAZO_INDETERMINADO-1] || '').toUpperCase() === 'SIM';
  return {
    id: row[COL_SIM_REC.ID-1], cliente: row[COL_SIM_REC.CLIENTE-1], projeto: row[COL_SIM_REC.PROJETO-1],
    staff: row[COL_SIM_REC.STAFF-1], head: row[COL_SIM_REC.HEAD-1], gpp: row[COL_SIM_REC.GPP-1],
    unidadeDona: row[COL_SIM_REC.UNIDADE_DONA-1], unidadeEntrega: row[COL_SIM_REC.UNIDADE_ENTREGA-1],
    tipoContrato: row[COL_SIM_REC.TIPO_CONTRATO-1], duracaoMeses: parseFloat(row[COL_SIM_REC.DURACAO_MESES-1]) || 0,
    prazoIndeterminado: _prazoIndeterminado,
    condicaoPagamento: row[COL_SIM_REC.COND_PAGAMENTO-1], empresaFaturamento: row[COL_SIM_REC.EMPRESA_FAT-1],
    tributacao: row[COL_SIM_REC.TRIBUTACAO-1], fatorTrib: row[COL_SIM_REC.FATOR_TRIB-1], aliquota: row[COL_SIM_REC.ALIQUOTA-1],
    valorMensalBruto: row[COL_SIM_REC.VALOR_MENSAL_BRUTO-1], valorMensalLiquido: row[COL_SIM_REC.VALOR_MENSAL_LIQUIDO-1],
    custoMensal: row[COL_SIM_REC.CUSTO_MENSAL-1], markupMensal: row[COL_SIM_REC.MARKUP_MENSAL-1],
    valorBruto: row[COL_SIM_REC.VALOR_BRUTO-1], valorLiquido: row[COL_SIM_REC.VALOR_LIQUIDO-1],
    custoTotal: row[COL_SIM_REC.CUSTO_TOTAL-1], lucro: row[COL_SIM_REC.LUCRO-1], markup: row[COL_SIM_REC.MARKUP-1],
    dataInicio: row[COL_SIM_REC.DATA_INICIO-1], dataFim: row[COL_SIM_REC.DATA_FIM-1],
    criador: row[COL_SIM_REC.CRIADOR-1], dataCriacao: row[COL_SIM_REC.DATA_CRIACAO-1],
    status: row[COL_SIM_REC.STATUS-1],
    linkPdf: row[COL_SIM_REC.LINK_PDF-1] || '',
    cnpjCliente: row[COL_SIM_REC.CNPJ_CLIENTE-1], codCliente: row[COL_SIM_REC.COD_CLIENTE-1], nomeCliente: row[COL_SIM_REC.NOME_CLIENTE-1],
    versao: row[COL_SIM_REC.VERSAO-1], ativo: _ativo, protocolo: (row[COL_SIM_REC.PROTOCOLO-1] || row[COL_SIM_REC.ID-1]), idBase: row[COL_SIM_REC.ID_BASE-1],
    oportunidade: row[COL_SIM_REC.OPORTUNIDADE-1] || '', proposta: row[COL_SIM_REC.PROPOSTA-1] || '',
    camposExtras: _parseJsonSeguro(row[COL_SIM_REC.CAMPOS_EXTRAS-1]),
    workflow: _workflowFromStatus(row[COL_SIM_REC.STATUS-1], _ativo),
    tipo: 'recorrente'
  };
}

// ============================================================
// PDF / QR CODE (Fase 2) — mesmo padrao do Simulador de Precificacao
// (Simulador.js), reaproveitando tudo que ja e generico de la:
// _gerarQrCodeCacheadoSim, _urlWebAppCorrigidaSim, _montarUrlVerificacaoSim,
// _podeAcessarSimulacao, _getPastaSimuladores, _sanitizarNomeArquivoSim.
// Nenhuma dessas e duplicada aqui - so o template e o "montar HTML" que sao
// especificos do formato de dados do recorrente.
// ============================================================

// So para EXIBICAO (PDF, telas, painel) - o prefixo real "REC-" continua
// sendo o que o sistema usa por baixo dos panos (Codigo.js roteia o QR Code
// verificando indexOf('REC-'); os contadores de ID sao independentes por
// simulador, entao um "ID-000001-1" de projeto e um de recorrente
// coexistiriam sem distincao se o prefixo real mudasse). Trocar so a string
// mostrada evita as duas quebras sem exigir nenhuma outra mudanca.
function _exibirProtocoloRecorrente(id) {
  return String(id || '').replace(/^REC-/, 'ID-');
}

function _montarHtmlSimulacaoRecorrente(idSim, omitirQr) {
  var _det = getDetalheSimulacaoRecorrente(idSim);
  if (!_det || !_det.ok || !_det.simulacao) {
    return { ok: false, mensagem: 'Simulacao nao encontrada: ' + idSim };
  }
  var sim = _det.simulacao;
  var recursos = sim.recursos || [];
  var nomeContrato = (sim.projeto || '').toString().trim() || 'Contrato sem Nome';

  var camposConfig = (getCamposSimulador('Recorrente').dados) || [];
  var labels = {};
  camposConfig.forEach(function (c) { labels[c.chave] = c.rotulo; });

  var t = HtmlService.createTemplateFromFile('pdf_simulador_recorrente');
  t.sim = sim;
  t.recursos = recursos;
  t.formatarMoeda = formatarMoeda;
  t.labels = labels;
  t.definicoesCamposExtras = camposConfig.filter(function (c) { return c.ehCampoCustom && c.ativo; });
  // QR gerado ANTES da troca de exibicao abaixo - precisa do id REAL (REC-)
  // pra apontar pro link de verificacao certo.
  t.qrCodeSvg = omitirQr ? '' : _gerarQrCodeCacheadoSim(sim.id);
  // Coluna Conta Hanna so aparece no PDF pro cliente que exige (mesma
  // constante usada pra exibir/exigir o campo no formulario e na validacao).
  t.mostrarContaHanna = String(sim.codCliente || '').trim().toUpperCase() === CLIENTE_EXIGE_CONTA_HANNA;

  // Troca so o texto exibido no PDF (t.sim aponta pro mesmo objeto, entao
  // reflete aqui na hora do evaluate()) - id/protocolo internos ja foram
  // usados acima para o QR.
  sim.id = _exibirProtocoloRecorrente(sim.id);
  sim.protocolo = _exibirProtocoloRecorrente(sim.protocolo);

  return { ok: true, html: t.evaluate().getContent(), sim: sim, nomeProjeto: nomeContrato };
}

function renderizarVisualizacaoSimulacaoRecorrente(idSim) {
  try {
    var r = _montarHtmlSimulacaoRecorrente(idSim);
    if (!r.ok) return r;
    if (!_podeAcessarSimulacao(r.sim)) {
      return { ok: false, mensagem: 'Você não tem permissão para visualizar esta precificação.' };
    }
    return JSON.parse(JSON.stringify({ ok: true, html: r.html, simulacao: r.sim }));
  } catch (e) {
    logErro('renderizarVisualizacaoSimulacaoRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

// Pagina publica exibida ao escanear o QR do PDF (Codigo.js: doGet roteia
// ?verificar=REC-... pra ca, por prefixo). Sem checagem de acesso, de
// proposito - ver comentario equivalente em Simulador.js:_paginaVerificacaoSim.
function _paginaVerificacaoSimRecorrente(idSim) {
  var r = _montarHtmlSimulacaoRecorrente(idSim, true);
  if (!r.ok) {
    return HtmlService.createHtmlOutput('<div style="font-family:Arial,sans-serif;padding:40px;text-align:center;color:#666"><h2>Verificação não encontrada</h2><p>Nenhuma precificação recorrente foi encontrada para este código.</p></div>')
      .setTitle('Verificação não encontrada');
  }
  return HtmlService.createHtmlOutput(r.html)
    .setTitle('Verificação - ' + _exibirProtocoloRecorrente(idSim))
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function gerarPdfSimulacaoRecorrente(idSim) {
  try {
    var _r = _montarHtmlSimulacaoRecorrente(idSim);
    if (!_r.ok) return _r;
    if (!_podeAcessarSimulacao(_r.sim)) {
      return { ok: false, mensagem: 'Você não tem permissão para gerar o PDF desta precificação.' };
    }
    var html = _r.html;
    var titulo = 'Precificação recorrente - ' + _sanitizarNomeArquivoSim(_r.sim.cliente) +
      ' - ' + _sanitizarNomeArquivoSim(_r.nomeProjeto) +
      ' - ' + _sanitizarNomeArquivoSim(_r.sim.protocolo || _r.sim.id);

    var htmlBlob = Utilities.newBlob(html, 'text/html', titulo + '.html');
    var blobPdf = htmlBlob.getAs('application/pdf').setName(titulo + '.pdf');
    var pastaPdf = _getPastaSimuladores();
    var arquivoPdf = pastaPdf.createFile(blobPdf);
    var url = arquivoPdf.getUrl();

    var sheet = getSheet(SHEETS_SIM_REC.SIMULADOR);
    if (sheet) {
      var linhaPdf = _acharLinhaSimulacaoRecorrente(sheet, idSim);
      if (linhaPdf !== -1) sheet.getRange(linhaPdf, COL_SIM_REC.LINK_PDF).setValue(url);
    }

    return {
      ok: true, idSim: idSim, titulo: titulo, url: url, linkPdf: url, pdfId: arquivoPdf.getId(),
      nomeArquivo: titulo + '.pdf', pdfBase64: Utilities.base64Encode(blobPdf.getBytes())
    };
  } catch (e) {
    logErro('gerarPdfSimulacaoRecorrente', e);
    return { ok: false, mensagem: 'Erro ao gerar o PDF: ' + e };
  }
}

// --- PAINEL COMPARTILHADO ---
// Une as simulacoes do Simulador de Precificacao (listarSimulacoes,
// Simulador.js — INTOCADO) com as do Simulador Recorrente
// (listarSimulacoesRecorrentes, acima), ordenadas por data de criacao. Vive
// aqui (nao em Simulador.js) pra nao mexer no arquivo do simulador
// existente.
function listarSimulacoesPainel(filtros) {
  filtros = filtros || {};
  // Filtro por Tipo (Projeto/Recorrente): so busca na fonte pedida - evita
  // ler a planilha do outro simulador a toa quando o usuario ja escolheu um
  // tipo especifico. listarSimulacoes/listarSimulacoesRecorrentes nao
  // conhecem "tipo" (cada uma so tem o proprio tipo fixo), o filtro fica
  // aqui no painel compartilhado.
  var querProjeto = !filtros.tipo || filtros.tipo === "TODOS" || filtros.tipo === "projeto";
  var querRecorrente = !filtros.tipo || filtros.tipo === "TODOS" || filtros.tipo === "recorrente";
  var a = querProjeto ? listarSimulacoes(filtros) : { ok: true, dados: [] };
  var b = querRecorrente ? listarSimulacoesRecorrentes(filtros) : { ok: true, dados: [] };
  if (!a.ok && !b.ok) return { ok: false, mensagem: (a.mensagem || b.mensagem), dados: [] };
  var dados = [].concat(a.ok ? a.dados : [], b.ok ? b.dados : []);
  dados.sort(function (x, y) { return new Date(y.dataCriacao) - new Date(x.dataCriacao); });
  return { ok: true, dados: dados };
}
