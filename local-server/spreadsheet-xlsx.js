'use strict';
// =====================================================================
// spreadsheet-xlsx.js
// Emula o suficiente de SpreadsheetApp/Sheet/Range para o sistema anterior
// rodar localmente, usando um arquivo .xlsx OFFLINE (dados-teste.xlsx)
// como armazenamento - sem nenhuma credencial do Google.
// =====================================================================
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');

function loadWorkbookData(filePath) {
  if (!fs.existsSync(filePath)) return {};
  var wb = XLSX.readFile(filePath, { cellDates: true });
  var data = {};
  wb.SheetNames.forEach(function (name) {
    var ws = wb.Sheets[name];
    data[name] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
  });
  return data;
}

function persistWorkbookData(filePath, data, order) {
  var wb = XLSX.utils.book_new();
  order.forEach(function (name) {
    if (!data.hasOwnProperty(name)) return;
    var rows = data[name].length ? data[name] : [['']];
    // Linhas 100% vazias ([]) nao geram nenhuma celula no XLSX -> aoa_to_sheet
    // calcula o range a partir da 1a linha COM conteudo, e a linha em branco
    // (ex.: 'Faturamento Acm'/'Apontamento Acm', que tem cabecalho a partir da
    // linha 2/3 de propósito) some no arquivo salvo. Preenche com 1 celula
    // vazia para forcar a linha em branco a manter a posicao certa.
    var safeRows = rows.map(function (r) { return (r && r.length) ? r : ['']; });
    var ws = XLSX.utils.aoa_to_sheet(safeRows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  });
  XLSX.writeFile(wb, filePath);
}

/**
 * createSpreadsheet(filePath, opts)
 * opts.autoSave (default true): grava no disco a cada escrita.
 */
function createSpreadsheet(filePath, opts) {
  opts = opts || {};
  var autoSave = opts.autoSave !== false;
  var data = loadWorkbookData(filePath);
  var sheetOrder = Object.keys(data);
  var hiddenSheets = {};

  function persist() {
    if (!autoSave) return;
    persistWorkbookData(filePath, data, sheetOrder);
  }

  function lastRow(name) {
    var rows = data[name] || [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (r && r.some(function (v) { return v !== '' && v !== null && v !== undefined; })) return i + 1;
    }
    return 0;
  }
  function lastCol(name) {
    var rows = data[name] || [];
    var max = 0;
    rows.forEach(function (r) {
      if (!r) return;
      for (var i = r.length - 1; i >= 0; i--) {
        if (r[i] !== '' && r[i] !== null && r[i] !== undefined) { if (i + 1 > max) max = i + 1; break; }
      }
    });
    return max;
  }

  function makeRange(name, row, col, numRows, numCols) {
    numRows = numRows || 1; numCols = numCols || 1;
    var range = {
      getValues: function () {
        var out = [];
        for (var r = 0; r < numRows; r++) {
          var line = data[name][row - 1 + r] || [];
          var rowOut = [];
          for (var c = 0; c < numCols; c++) { rowOut.push(line[col - 1 + c] !== undefined ? line[col - 1 + c] : ''); }
          out.push(rowOut);
        }
        return out;
      },
      getValue: function () {
        var line = data[name][row - 1] || [];
        var v = line[col - 1];
        return v !== undefined ? v : '';
      },
      setValues: function (values) {
        for (var r = 0; r < values.length; r++) {
          var idx = row - 1 + r;
          while (data[name].length <= idx) data[name].push([]);
          var line = data[name][idx];
          for (var c = 0; c < values[r].length; c++) { line[col - 1 + c] = values[r][c]; }
        }
        persist();
        return range;
      },
      setValue: function (v) {
        var idx = row - 1;
        while (data[name].length <= idx) data[name].push([]);
        data[name][idx][col - 1] = v;
        persist();
        return range;
      },
      clearContent: function () {
        for (var r = 0; r < numRows; r++) {
          var line = data[name][row - 1 + r];
          if (!line) continue;
          for (var c = 0; c < numCols; c++) { line[col - 1 + c] = ''; }
        }
        persist();
        return range;
      },
      // Formatacao cosmetica - aceita a chamada e ignora (xlsx nao precisa disso p/ teste).
      setFontWeight: function () { return range; },
      setBackground: function () { return range; },
      setFontColor: function () { return range; },
      setNumberFormat: function () { return range; },
      // TextFinder minimo: so o suficiente pra _acharLinhaSimulacao (Simulador.js)
      // - matchEntireCell + findNext, buscando so dentro deste range (1 coluna).
      createTextFinder: function (texto) {
        var matchEntireCell = false;
        var finder = {
          matchEntireCell: function (b) { matchEntireCell = !!b; return finder; },
          matchCase: function () { return finder; },
          findNext: function () {
            for (var r = 0; r < numRows; r++) {
              var line = data[name][row - 1 + r] || [];
              for (var c = 0; c < numCols; c++) {
                var v = line[col - 1 + c];
                var vStr = (v === undefined || v === null) ? '' : String(v);
                var bate = matchEntireCell ? (vStr === texto) : (vStr.indexOf(texto) !== -1);
                if (bate) {
                  var rowAbs = row + r, colAbs = col + c;
                  return { getRow: function () { return rowAbs; }, getColumn: function () { return colAbs; } };
                }
              }
            }
            return null;
          }
        };
        return finder;
      }
    };
    return range;
  }

  function makeSheet(name) {
    return {
      getName: function () { return name; },
      getRange: function (row, col, numRows, numCols) { return makeRange(name, row, col, numRows, numCols); },
      getDataRange: function () { return makeRange(name, 1, 1, Math.max(lastRow(name), 1), Math.max(lastCol(name), 1)); },
      getLastRow: function () { return lastRow(name); },
      getLastColumn: function () { return lastCol(name); },
      getMaxColumns: function () { return Math.max(lastCol(name), (data[name][0] || []).length); },
      appendRow: function (values) {
        data[name].push(values.slice());
        persist();
        return this;
      },
      deleteRow: function (rowPosition) {
        var idx = rowPosition - 1;
        if (idx >= 0 && idx < data[name].length) data[name].splice(idx, 1);
        persist();
        return this;
      },
      deleteRows: function (rowPosition, howMany) {
        var idx = rowPosition - 1;
        data[name].splice(idx, howMany);
        persist();
        return this;
      },
      insertColumnsAfter: function (afterCol, howMany) {
        data[name].forEach(function (line) { for (var i = 0; i < howMany; i++) line.splice(afterCol + i, 0, ''); });
        persist();
      },
      hideSheet: function () { hiddenSheets[name] = true; return this; },
      showSheet: function () { hiddenSheets[name] = false; return this; },
      setFrozenRows: function () { return this; },
      getProtections: function () { return []; },
      protect: function () {
        var p = {
          setDescription: function () { return p; },
          removeEditors: function () { return p; },
          getEditors: function () { return []; },
          addEditor: function () { return p; },
          setWarningOnly: function () { return p; }
        };
        return p;
      }
    };
  }

  return {
    getId: function () { return 'LOCAL_FAKE_SPREADSHEET'; },
    getName: function () { return path.basename(filePath); },
    getSheetByName: function (name) { return data.hasOwnProperty(name) ? makeSheet(name) : null; },
    insertSheet: function (name) {
      if (!data.hasOwnProperty(name)) { data[name] = []; sheetOrder.push(name); persist(); }
      return makeSheet(name);
    },
    deleteSheet: function (sheet) {
      var name = sheet.getName();
      delete data[name];
      sheetOrder = sheetOrder.filter(function (n) { return n !== name; });
      persist();
    },
    getSheets: function () { return sheetOrder.map(makeSheet); },
    getActiveSheet: function () { return makeSheet(sheetOrder[0]); },
    /** Forca gravacao imediata (usado pelo seed, que roda com autoSave:false por performance). */
    flush: function () { persistWorkbookData(filePath, data, sheetOrder); }
  };
}

module.exports = { createSpreadsheet: createSpreadsheet };
