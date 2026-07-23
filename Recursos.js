// ============================================================
// Recursos.gs — Cadastro (Cargos, Unidades, Impostos, Cidades)
// Simulador de Precificação
//
// Dados mestres que alimentam os dropdowns do Simulador de Precificação
// (tela "Cadastro" = tela_recursos.html). Diferente do sistema anterior, este
// arquivo NÃO contém a gestão de recursos alocados em projeto/contrato
// (TB_RECURSOS, custos realizados etc.) — isso é exclusivo desse fluxo e não
// existe aqui. Também não há checagem de permissão granular (exigirNivel):
// este projeto não tem RBAC nem tela de login.
// ============================================================

// ============================================================
// CRUD — CARGOS (TB_CARGOS: Cargo | Unidade | Custo Hora)
// ============================================================

function getCargos() {
  try {
    return _getComCacheDados('cargos', function () {
      const sheet = getSheet(SHEETS.CARGOS);
      const last = sheet.getLastRow();
      if (last < 2) return { ok: true, dados: [] };
      const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
      const dados = vals
        .filter(r => r[0])
        .map((r, i) => ({ idx: i + 2, cargo: r[0], unidade: r[1], custoHora: r[2] }));
      return { ok: true, dados };
    });
  } catch (e) {
    logErro('getCargos', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function salvarCargo(dados) {
  try {
    const sheet = getSheet(SHEETS.CARGOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS não encontrada.' };
    const cargo     = String(dados.cargo   || '').trim();
    const unidade   = String(dados.unidade || '').trim();
    const custoHora = parseFloat(dados.custoHora) || 0;
    if (!cargo || !unidade) return { ok: false, mensagem: 'Cargo e Unidade são obrigatórios.' };

    if (dados.idx) {
      const idx = parseInt(dados.idx);
      sheet.getRange(idx, 1, 1, 3).setValues([[cargo, unidade, custoHora]]);
      _invalidarCacheDados('cargos');
      return { ok: true, mensagem: 'Cargo atualizado.' };
    } else {
      const last = sheet.getLastRow();
      if (last >= 2) {
        const vals = sheet.getRange(2, 1, last - 1, 2).getValues();
        const dup = vals.some(r => r[0] === cargo && r[1] === unidade);
        if (dup) return { ok: false, mensagem: 'Já existe um registro para este Cargo + Unidade.' };
      }
      sheet.appendRow([cargo, unidade, custoHora]);
      _invalidarCacheDados('cargos');
      return { ok: true, mensagem: 'Cargo cadastrado.' };
    }
  } catch (e) {
    logErro('salvarCargo', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirCargo(idx) {
  try {
    const sheet = getSheet(SHEETS.CARGOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS não encontrada.' };
    sheet.deleteRow(parseInt(idx));
    _invalidarCacheDados('cargos');
    return { ok: true, mensagem: 'Cargo excluído.' };
  } catch (e) {
    logErro('excluirCargo', e);
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// CRUD — UNIDADES (TB_UNIDADES: Unidade | Ativa)
// ============================================================

function getUnidades() {
  try {
    return _getComCacheDados('unidades', function () {
      const sheet = getSheet(SHEETS.UNIDADES);
      const last = sheet.getLastRow();
      if (last < 2) return { ok: true, dados: [] };
      const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
      const dados = vals
        .filter(r => r[0])
        .map((r, i) => ({ idx: i + 2, unidade: r[0], ativa: r[1] || 'SIM', centroCusto: r[2] || '' }));
      return { ok: true, dados };
    });
  } catch (e) {
    logErro('getUnidades', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function salvarUnidade(dados) {
  try {
    const sheet = getSheet(SHEETS.UNIDADES);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_UNIDADES não encontrada.' };
    const unidade    = (dados.unidade    || '').trim();
    const ativa      = dados.ativa      || 'SIM';
    const centroCusto = (dados.centroCusto || '').trim();
    if (!unidade) return { ok: false, mensagem: 'Nome da Unidade é obrigatório.' };

    if (dados.idx) {
      const idx = parseInt(dados.idx);
      sheet.getRange(idx, 1, 1, 3).setValues([[unidade, ativa, centroCusto]]);
      _invalidarCacheDados('unidades');
      return { ok: true, mensagem: 'Unidade atualizada.' };
    } else {
      const last = sheet.getLastRow();
      if (last >= 2) {
        const existing = sheet.getRange(2, 1, last - 1, 1).getValues();
        const dup = existing.some(r => r[0].toString().toLowerCase() === unidade.toLowerCase());
        if (dup) return { ok: false, mensagem: 'Unidade já cadastrada.' };
      }
      sheet.appendRow([unidade, ativa, centroCusto]);
      _invalidarCacheDados('unidades');
      return { ok: true, mensagem: 'Unidade cadastrada.' };
    }
  } catch (e) {
    logErro('salvarUnidade', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirUnidade(idx) {
  try {
    const sheet = getSheet(SHEETS.UNIDADES);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_UNIDADES não encontrada.' };
    sheet.deleteRow(parseInt(idx));
    _invalidarCacheDados('unidades');
    return { ok: true, mensagem: 'Unidade excluída.' };
  } catch (e) {
    logErro('excluirUnidade', e);
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// CRUD — IMPOSTOS (TB_IMPOSTOS: Unidade | Alíquota%)
// ============================================================

function getImpostos() {
  try {
    return _getComCacheDados('impostos', function () {
      const sheet = getSheet(SHEETS.IMPOSTOS);
      const last = sheet.getLastRow();
      if (last < 2) return { ok: true, dados: [] };
      const vals = sheet.getRange(2, 1, last - 1, 2).getValues();
      const dados = vals
        .filter(r => r[0])
        .map((r, i) => ({ idx: i + 2, unidade: r[0], aliquota: r[1] || 0 }));
      return { ok: true, dados };
    });
  } catch (e) {
    logErro('getImpostos', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function salvarImposto(dados) {
  try {
    const sheet = getSheet(SHEETS.IMPOSTOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_IMPOSTOS não encontrada.' };
    const unidade  = (dados.unidade || '').trim();
    const aliquota = parseFloat(dados.aliquota) || 0;
    if (!unidade) return { ok: false, mensagem: 'Unidade é obrigatória.' };

    if (dados.idx) {
      const idx = parseInt(dados.idx);
      sheet.getRange(idx, 1, 1, 2).setValues([[unidade, aliquota]]);
      _invalidarCacheDados('impostos');
      return { ok: true, mensagem: 'Alíquota atualizada.' };
    } else {
      const last = sheet.getLastRow();
      if (last >= 2) {
        const existing = sheet.getRange(2, 1, last - 1, 1).getValues();
        const dup = existing.some(r => r[0].toString().toLowerCase() === unidade.toLowerCase());
        if (dup) return { ok: false, mensagem: 'Alíquota para esta unidade já cadastrada.' };
      }
      sheet.appendRow([unidade, aliquota]);
      _invalidarCacheDados('impostos');
      return { ok: true, mensagem: 'Alíquota cadastrada.' };
    }
  } catch (e) {
    logErro('salvarImposto', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirImposto(idx) {
  try {
    const sheet = getSheet(SHEETS.IMPOSTOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_IMPOSTOS não encontrada.' };
    sheet.deleteRow(parseInt(idx));
    _invalidarCacheDados('impostos');
    return { ok: true, mensagem: 'Alíquota excluída.' };
  } catch (e) {
    logErro('excluirImposto', e);
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// DISSÍDIO — Reajuste em lote dos custos de cargos
// ============================================================

/**
 * Aplica percentual de dissídio sobre os cargos de UMA unidade específica.
 * Protegido por senha armazenada no parâmetro SENHA_DISSIDIO em TB_PARAMETROS.
 */
function aplicarDissidio(dados) {
  try {
    const senha      = (dados.senha     || '').trim();
    const unidade    = (dados.unidade   || '').trim();
    const percentual = parseFloat(dados.percentual);
    if (!unidade) return { ok: false, mensagem: 'Selecione a unidade para aplicar o dissídio.' };
    if (isNaN(percentual) || percentual <= 0) {
      return { ok: false, mensagem: 'Percentual de dissídio inválido.' };
    }

    const senhaCorreta = getParametro('SENHA_DISSIDIO') || '';
    if (!senhaCorreta) return { ok: false, mensagem: 'Parâmetro SENHA_DISSIDIO não configurado no TB_PARAMETROS.' };
    if (senha !== senhaCorreta) return { ok: false, mensagem: 'Senha incorreta. Operação não autorizada.' };

    const sheet = getSheet(SHEETS.CARGOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS não encontrada.' };
    const last = sheet.getLastRow();
    if (last < 2) return { ok: false, mensagem: 'Nenhum cargo cadastrado.' };

    const range = sheet.getRange(2, 1, last - 1, 3);
    const vals  = range.getValues();
    const fator = 1 + (percentual / 100);
    const norm  = s => String(s == null ? '' : s).normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toUpperCase();
    const alvo  = norm(unidade);

    let afetados = 0;
    const novosVals = vals.map(r => {
      if (norm(r[1]) !== alvo) return r;
      afetados++;
      return [r[0], r[1], parseFloat((parseFloat(r[2]) * fator).toFixed(4))];
    });

    if (afetados === 0) return { ok: false, mensagem: 'Nenhum cargo encontrado para a unidade "' + unidade + '".' };

    range.setValues(novosVals);
    _invalidarCacheDados('cargos');

    return { ok: true, mensagem: 'Dissídio de ' + percentual + '% aplicado a ' + afetados + ' cargo(s) da unidade "' + unidade + '".' };
  } catch (e) {
    logErro('aplicarDissidio', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Exclui TODOS os cargos cadastrados, de TODAS as unidades, de uma só vez.
 * Sem senha — a confirmação é feita no cliente (digitar EXCLUIR + diálogo de confirmação).
 */
function excluirTodosCargos() {
  try {
    const sheet = getSheet(SHEETS.CARGOS);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS não encontrada.' };

    const last = sheet.getLastRow();
    if (last < 2) return { ok: true, mensagem: 'Nenhum cargo cadastrado.', excluidos: 0 };

    const qtd = last - 1;
    sheet.deleteRows(2, qtd);
    _invalidarCacheDados('cargos');

    return { ok: true, mensagem: qtd + ' cargo(s) excluído(s) de todas as unidades.', excluidos: qtd };
  } catch (e) {
    logErro('excluirTodosCargos', e);
    return { ok: false, mensagem: e.message };
  }
}

// Compatibilidade: getUnidadesAtivas agora lê TB_UNIDADES
function getUnidadesAtivas() {
  try {
    const res = getUnidades();
    return res.dados.filter(u => u.ativa !== 'NAO').map(u => u.unidade);
  } catch (e) {
    logErro('getUnidadesAtivas', e);
    return [];
  }
}

// Compatibilidade: getCargosPorUnidade agora lê TB_CARGOS
function getCargosPorUnidade(unidade) {
  try {
    const res = getCargos();
    if (!res.ok) return { ok: false, mensagem: res.mensagem, dados: [] };
    const dados = res.dados
      .filter(c => { var _n = function(s){return String(s==null?'':s).normalize('NFD').replace(/[0300-036f]/g,'').trim().toUpperCase();}; return !unidade || _n(c.unidade) === _n(unidade); })
      .map(c => ({ cargo: c.cargo, custoHora: c.custoHora }));
    return { ok: true, dados };
  } catch (e) {
    logErro('getCargosPorUnidade', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

// ── Cadastro de Cidades ───────────────────────────────────────
function getCidades() {
  try {
    return _getComCacheDados('cidades', function () {
      var sheet;
      try { sheet = getSheet(SHEETS.CIDADES); } catch (eNaoExiste) { sheet = null; }
      if (!sheet) {
        criarAbaCidades();
        sheet = getSheet(SHEETS.CIDADES);
      }
      const lr = sheet.getLastRow();
      if (lr < 2) return { ok: true, dados: [] };
      const dados = sheet.getRange(2, 1, lr - 1, 2).getValues()
        .map((r, i) => ({ idx: i + 2, cidade: String(r[0]).trim(), fatorTributacao: parseFloat(r[1]) || 0 }))
        .filter(r => r.cidade);
      return { ok: true, dados };
    });
  } catch(e) {
    logErro('getCidades', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function salvarCidade(dados) {
  try {
    if (!dados.cidade || String(dados.cidade).trim() === '') return { ok: false, mensagem: 'Nome da cidade é obrigatório.' };
    if (isNaN(dados.fatorTributacao) || dados.fatorTributacao <= 0) return { ok: false, mensagem: 'Fator de Tributação inválido.' };
    const sheet = getSheet(SHEETS.CIDADES);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CIDADES não encontrada.' };
    const cidade = String(dados.cidade).trim();
    const fator = parseFloat(dados.fatorTributacao);
    if (dados.idx) {
      sheet.getRange(dados.idx, 1, 1, 2).setValues([[cidade, fator]]);
      _invalidarCacheDados('cidades');
      return { ok: true, mensagem: 'Cidade atualizada com sucesso.' };
    } else {
      const lr = sheet.getLastRow();
      sheet.getRange(lr + 1, 1, 1, 2).setValues([[cidade, fator]]);
      _invalidarCacheDados('cidades');
      return { ok: true, mensagem: 'Cidade cadastrada com sucesso.' };
    }
  } catch(e) {
    logErro('salvarCidade', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirCidade(idx) {
  try {
    const sheet = getSheet(SHEETS.CIDADES);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CIDADES não encontrada.' };
    sheet.deleteRow(idx);
    _invalidarCacheDados('cidades');
    return { ok: true, mensagem: 'Cidade excluída com sucesso.' };
  } catch(e) {
    logErro('excluirCidade', e);
    return { ok: false, mensagem: e.message };
  }
}

function importarCargosLote(dados) {
  var sucesso = 0;
  var erros = [];
  try {
    var sheet = getSheet(SHEETS.CARGOS);
    if (!sheet) return { sucesso: 0, erros: ["Aba TB_CARGOS não encontrada."] };
    var last = sheet.getLastRow();
    var existentes = {};
    if (last >= 2) {
      var vals = sheet.getRange(2, 1, last - 1, 2).getValues();
      vals.forEach(function(r) {
        var chave = String(r[0]).trim().toUpperCase() + "|" + String(r[1]).trim().toUpperCase();
        existentes[chave] = true;
      });
    }
    dados.forEach(function(item, idx) {
      try {
        var cargo = String(item.cargo || "").trim();
        var unidade = String(item.unidade || "").trim();
        var custo = parseFloat(item.custo) || 0;
        if (!cargo) {
          erros.push("Linha " + (idx + 2) + ": cargo em branco ignorado.");
          return;
        }
        var chave = cargo.toUpperCase() + "|" + unidade.toUpperCase();
        if (existentes[chave]) {
          erros.push("Linha " + (idx + 2) + ": " + cargo + " / " + unidade + " já existe — ignorado.");
          return;
        }
        sheet.appendRow([cargo, unidade, custo]);
        existentes[chave] = true;
        sucesso++;
      } catch (eItem) {
        erros.push("Linha " + (idx + 2) + ": " + eItem.message);
      }
    });
    if (sucesso > 0) _invalidarCacheDados('cargos');
    return { sucesso: sucesso, erros: erros };
  } catch (e) {
    logErro("importarCargosLote", e);
    return { sucesso: sucesso, erros: [e.message] };
  }
}
