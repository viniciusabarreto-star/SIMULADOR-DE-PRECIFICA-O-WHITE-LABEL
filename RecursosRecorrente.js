// ============================================================
// RecursosRecorrente.gs — Cadastro de Cargos do Simulador Recorrente
// Simulador de Precificação
//
// CRUD apartado do Recursos.js (TB_CARGOS): o Simulador de Serviços
// Recorrentes (Squads/Bodyshops/SLAs) usa seus próprios valores/hora por
// cargo, independentes dos cargos do Simulador de Precificação não
// recorrente. Unidades, Cidades e Clientes continuam compartilhados
// (Recursos.js/Clientes.js), só o cadastro de Cargos foi apartado.
// ============================================================

// ============================================================
// CRUD — CARGOS RECORRENTES (TB_CARGOS_RECORRENTE: Cargo | Unidade | Custo Hora)
// ============================================================

function getCargosRecorrente() {
  try {
    return _getComCacheDados('cargosRecorrente', function () {
      const sheet = getSheet(SHEETS.CARGOS_RECORRENTE);
      const last = sheet.getLastRow();
      if (last < 2) return { ok: true, dados: [] };
      const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
      const dados = vals
        .filter(r => r[0])
        .map((r, i) => ({ idx: i + 2, cargo: r[0], unidade: r[1], custoHora: r[2] }));
      return { ok: true, dados };
    });
  } catch (e) {
    logErro('getCargosRecorrente', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

function salvarCargoRecorrente(dados) {
  try {
    const sheet = getSheet(SHEETS.CARGOS_RECORRENTE);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS_RECORRENTE não encontrada.' };
    const cargo     = String(dados.cargo   || '').trim();
    const unidade   = String(dados.unidade || '').trim();
    const custoHora = parseFloat(dados.custoHora) || 0;
    if (!cargo || !unidade) return { ok: false, mensagem: 'Cargo e Unidade são obrigatórios.' };

    if (dados.idx) {
      const idx = parseInt(dados.idx);
      sheet.getRange(idx, 1, 1, 3).setValues([[cargo, unidade, custoHora]]);
      _invalidarCacheDados('cargosRecorrente');
      return { ok: true, mensagem: 'Cargo atualizado.' };
    } else {
      const last = sheet.getLastRow();
      if (last >= 2) {
        const vals = sheet.getRange(2, 1, last - 1, 2).getValues();
        const dup = vals.some(r => r[0] === cargo && r[1] === unidade);
        if (dup) return { ok: false, mensagem: 'Já existe um registro para este Cargo + Unidade.' };
      }
      sheet.appendRow([cargo, unidade, custoHora]);
      _invalidarCacheDados('cargosRecorrente');
      return { ok: true, mensagem: 'Cargo cadastrado.' };
    }
  } catch (e) {
    logErro('salvarCargoRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirCargoRecorrente(idx) {
  try {
    const sheet = getSheet(SHEETS.CARGOS_RECORRENTE);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS_RECORRENTE não encontrada.' };
    sheet.deleteRow(parseInt(idx));
    _invalidarCacheDados('cargosRecorrente');
    return { ok: true, mensagem: 'Cargo excluído.' };
  } catch (e) {
    logErro('excluirCargoRecorrente', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Exclui TODOS os cargos recorrentes cadastrados, de uma só vez.
 * Sem senha — a confirmação é feita no cliente (digitar EXCLUIR + diálogo de confirmação).
 */
function excluirTodosCargosRecorrentes() {
  try {
    const sheet = getSheet(SHEETS.CARGOS_RECORRENTE);
    if (!sheet) return { ok: false, mensagem: 'Aba TB_CARGOS_RECORRENTE não encontrada.' };

    const last = sheet.getLastRow();
    if (last < 2) return { ok: true, mensagem: 'Nenhum cargo cadastrado.', excluidos: 0 };

    const qtd = last - 1;
    sheet.deleteRows(2, qtd);
    _invalidarCacheDados('cargosRecorrente');

    return { ok: true, mensagem: qtd + ' cargo(s) excluído(s).', excluidos: qtd };
  } catch (e) {
    logErro('excluirTodosCargosRecorrentes', e);
    return { ok: false, mensagem: e.message };
  }
}
