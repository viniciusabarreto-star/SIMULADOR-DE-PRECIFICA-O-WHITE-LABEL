// ============================================================
// CamposSimulador.js — Cadastro dos campos configuráveis do bloco "Dados
// Gerais" dos dois simuladores (Pontual e Recorrente). Permite ao admin
// renomear o rótulo de qualquer campo (inclusive os estruturalmente fixos,
// que alimentam o cálculo de preço/margem) e ocultar ou criar campos
// puramente informativos — nunca lidos por nenhuma função de cálculo.
//
// Uma linha por campo por simulador. Campos "existentes" (EhCampoCustom=NAO)
// mapeiam para HTML/JS hardcoded em tela_simulador.html/tela_simulador_
// recorrente.html — só o Rótulo e (se não-Fixo) a visibilidade (Ativo) e
// Obrigatório podem mudar; Tipo/Chave nunca. Campos "custom" (EhCampoCustom=
// SIM), criados via Cadastro, aceitam edição completa na criação e podem
// ser excluídos de verdade — não têm nenhum HTML/JS dependendo deles.
// ============================================================

const COL_CS = {
  CHAVE: 1, SIMULADOR: 2, ROTULO: 3, TIPO: 4, OPCOES: 5,
  OBRIGATORIO: 6, ORDEM: 7, FIXO: 8, ATIVO: 9, EH_CAMPO_CUSTOM: 10
};

/**
 * Retorna a aba TB_CAMPOS_SIMULADOR, criando-a sob demanda se ainda não
 * existir (mesmo padrão de _getSheetClientesOuCriar em Clientes.js).
 */
function _getSheetCamposSimuladorOuCriar() {
  const ss = getSS();
  let sheet = ss.getSheetByName(SHEETS.CAMPOS_SIMULADOR);
  if (!sheet) {
    criarAbaCamposSimulador();
    sheet = ss.getSheetByName(SHEETS.CAMPOS_SIMULADOR);
  }
  return sheet;
}

function _linhaParaCampoSimulador(row, idx) {
  var opcoes = [];
  try { opcoes = row[COL_CS.OPCOES - 1] ? JSON.parse(row[COL_CS.OPCOES - 1]) : []; } catch (e) { opcoes = []; }
  return {
    idx: idx,
    chave: String(row[COL_CS.CHAVE - 1] || '').trim(),
    simulador: String(row[COL_CS.SIMULADOR - 1] || '').trim(),
    rotulo: String(row[COL_CS.ROTULO - 1] || '').trim(),
    tipo: String(row[COL_CS.TIPO - 1] || 'Texto').trim(),
    opcoes: opcoes,
    obrigatorio: !!row[COL_CS.OBRIGATORIO - 1],
    ordem: parseFloat(row[COL_CS.ORDEM - 1]) || 0,
    fixo: !!row[COL_CS.FIXO - 1],
    ativo: !!row[COL_CS.ATIVO - 1],
    ehCampoCustom: !!row[COL_CS.EH_CAMPO_CUSTOM - 1]
  };
}

/**
 * Lista os campos de um simulador ('Pontual' | 'Recorrente'), ordenados por
 * Ordem. Cacheado (5 min) — o formulário do simulador chama isso a cada
 * carregamento de tela.
 * @returns {{ok: boolean, dados: Array}}
 */
function getCamposSimulador(simulador) {
  try {
    var chaveCache = 'camposSimulador_' + simulador;
    var dados = _getComCacheDados(chaveCache, function () {
      var sheet = _getSheetCamposSimuladorOuCriar();
      var last = sheet.getLastRow();
      if (last < 2) return [];
      var vals = sheet.getRange(2, 1, last - 1, 10).getValues();
      var campos = [];
      vals.forEach(function (r, i) {
        if (String(r[COL_CS.SIMULADOR - 1] || '').trim() !== simulador) return;
        if (!String(r[COL_CS.CHAVE - 1] || '').trim()) return;
        campos.push(_linhaParaCampoSimulador(r, i + 2));
      });
      campos.sort(function (a, b) { return a.ordem - b.ordem; });
      return campos;
    });
    return { ok: true, dados: dados };
  } catch (e) {
    logErro('getCamposSimulador', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

/**
 * Cria ou atualiza um campo. Para campos EXISTENTES (ehCampoCustom=false),
 * só Rótulo, Ativo (se não-Fixo) e Obrigatório (se não-Fixo) são aceitos —
 * qualquer tentativa de mudar Tipo/Chave/Simulador/Fixo é ignorada.
 * Sem `dados.idx`: cria um campo CUSTOM novo (chave gerada, ehCampoCustom=
 * true, fixo=false).
 * @param {{idx:(number|undefined), simulador:string, rotulo:string, tipo:string, opcoes:(Array|undefined), obrigatorio:boolean, ativo:boolean}} dados
 * @returns {{ok: boolean, mensagem: string}}
 */
function salvarCampoSimulador(dados) {
  try {
    var simulador = String((dados && dados.simulador) || '').trim();
    var rotulo = String((dados && dados.rotulo) || '').trim();
    if (!simulador || (simulador !== 'Pontual' && simulador !== 'Recorrente')) {
      return { ok: false, mensagem: 'Simulador inválido — use "Pontual" ou "Recorrente".' };
    }
    if (!rotulo) {
      return { ok: false, mensagem: 'O rótulo do campo é obrigatório.' };
    }

    var sheet = _getSheetCamposSimuladorOuCriar();

    if (dados.idx) {
      var idx = parseInt(dados.idx, 10);
      var existente = sheet.getRange(idx, 1, 1, 10).getValues()[0];
      var campo = _linhaParaCampoSimulador(existente, idx);

      var novoAtivo = campo.fixo ? true : (dados.ativo !== undefined ? !!dados.ativo : campo.ativo);
      var novoObrigatorio = campo.fixo ? campo.obrigatorio : (dados.obrigatorio !== undefined ? !!dados.obrigatorio : campo.obrigatorio);
      var novasOpcoes = campo.ehCampoCustom && campo.tipo === 'Lista' && dados.opcoes !== undefined
        ? JSON.stringify(dados.opcoes)
        : (existente[COL_CS.OPCOES - 1] || '');

      sheet.getRange(idx, COL_CS.ROTULO).setValue(rotulo);
      sheet.getRange(idx, COL_CS.OPCOES).setValue(novasOpcoes);
      sheet.getRange(idx, COL_CS.OBRIGATORIO).setValue(novoObrigatorio);
      sheet.getRange(idx, COL_CS.ATIVO).setValue(novoAtivo);
      _invalidarCacheDados('camposSimulador_' + campo.simulador);
      return { ok: true, mensagem: campo.fixo ? 'Rótulo atualizado.' : 'Campo atualizado.' };
    }

    // Sem idx: sempre cria um campo CUSTOM novo.
    var tipo = String(dados.tipo || 'Texto').trim();
    var tiposValidos = ['Texto', 'Numero', 'Data', 'Lista', 'Caixa'];
    if (tiposValidos.indexOf(tipo) === -1) tipo = 'Texto';
    if (tipo === 'Lista' && (!dados.opcoes || !dados.opcoes.length)) {
      return { ok: false, mensagem: 'Informe pelo menos uma opção para um campo do tipo Lista.' };
    }

    var atuais = getCamposSimulador(simulador).dados || [];
    var maiorOrdem = atuais.reduce(function (m, c) { return Math.max(m, c.ordem); }, 0);
    var chave = 'custom_' + Date.now();

    sheet.appendRow([
      chave, simulador, rotulo, tipo,
      tipo === 'Lista' ? JSON.stringify(dados.opcoes) : '',
      !!dados.obrigatorio, maiorOrdem + 10, false, true, true
    ]);
    _invalidarCacheDados('camposSimulador_' + simulador);
    return { ok: true, mensagem: 'Campo criado.' };
  } catch (e) {
    logErro('salvarCampoSimulador', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Exclui definitivamente um campo — só permitido para campos CUSTOM
 * (ehCampoCustom=true). Campos existentes (fixos ou não) só podem ser
 * ocultados via salvarCampoSimulador({idx, ativo:false}) — "Ocultar", não
 * "Excluir", porque HTML/JS hardcoded ainda referencia esses campos.
 * @param {number} idx
 * @returns {{ok: boolean, mensagem: string}}
 */
function excluirCampoSimulador(idx) {
  try {
    var sheet = _getSheetCamposSimuladorOuCriar();
    var linha = parseInt(idx, 10);
    var row = sheet.getRange(linha, 1, 1, 10).getValues()[0];
    var campo = _linhaParaCampoSimulador(row, linha);

    if (campo.fixo || !campo.ehCampoCustom) {
      return { ok: false, mensagem: 'Campos existentes não podem ser excluídos — use "Ocultar" para removê-los do formulário sem perder o histórico.' };
    }

    sheet.deleteRow(linha);
    _invalidarCacheDados('camposSimulador_' + campo.simulador);
    return { ok: true, mensagem: 'Campo excluído.' };
  } catch (e) {
    logErro('excluirCampoSimulador', e);
    return { ok: false, mensagem: e.message };
  }
}
