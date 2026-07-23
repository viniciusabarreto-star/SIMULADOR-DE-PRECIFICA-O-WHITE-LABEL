'use strict';
// =====================================================================
// testar-segregacao-cargos.js
// Testa as invariantes de negocio de _calcularSegregacaoPorCargo /
// _resolverMargemLinha (../Simulador.js) — regra do metodo "Hora e
// Material": nao existe VH medio do projeto, e o CARGO (nao uma entidade
// de funcao/produto - este sistema nao tem cadastro nenhum disso) e a
// propria linha de faturamento. Sao funcoes puras (sem SpreadsheetApp/
// HtmlService/etc), entao basta carregar o arquivo fonte numa sandbox
// vazia (vm) e chamar os globais que ele declara - sem precisar do
// gas-runtime.js inteiro (esse simula planilha real, usado pelo
// server.js/npm run dev).
//
// Rodar com: node testar-segregacao-cargos.js  (ou "npm test")
// =====================================================================
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'Simulador.js'), 'utf8');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'Simulador.js' });

const _calcularSegregacaoPorCargo = sandbox._calcularSegregacaoPorCargo;
const _resolverMargemLinha = sandbox._resolverMargemLinha;

const TOL = 1e-6; // nada intermediario e arredondado (so horas e exibicao) - tolerancia so de ponto flutuante

function cargo(nome, custoHora) { return { cargo: nome, custoHora: custoHora }; }
function mapaPorChave(lista, campo) {
  var mapa = {};
  lista.forEach(function (item) { mapa[String(item[campo]).toLowerCase()] = item; });
  return mapa;
}

let passou = 0, falhou = 0;
function teste(nome, fn) {
  try {
    fn();
    passou++;
    console.log('OK     - ' + nome);
  } catch (e) {
    falhou++;
    console.error('FALHOU - ' + nome + ': ' + e.message);
  }
}

// ---- Cenario base: 2 cargos, custos diferentes ----
const cargos = mapaPorChave([
  cargo('Dev Pleno', 100),
  cargo('Gerente Senior', 300)
], 'cargo');

teste('_calcularSegregacaoPorCargo nao recebe nem consulta nenhum mapa de funcao/catalogo', function () {
  // Prova estrutural (nao so "esconder" a dependencia): a assinatura tem 3
  // parametros (recursos, cargosPorNome, markupGlobalPct) - nao ha um 4o
  // parametro de "despesasGerais" (removido - nao fazia sentido no metodo)
  // nem de "funcoesPorNome" ou equivalente.
  assert.strictEqual(_calcularSegregacaoPorCargo.length, 3);
  assert.strictEqual(sandbox._mapaFuncoesPorNome, undefined);
  assert.strictEqual(sandbox.getFuncoes, undefined);
});

teste('Projeto com N cargos distintos gera exatamente N linhas de faturamento, identificadas pelo proprio cargo', function () {
  const tresCargos = mapaPorChave([cargo('Dev Pleno', 100), cargo('Gerente Senior', 300), cargo('QA Junior', 60)], 'cargo');
  const recursos = [
    { cargo: 'Dev Pleno', horas: 40, margemLinha: 30 },
    { cargo: 'Gerente Senior', horas: 10, margemLinha: 30 },
    { cargo: 'QA Junior', horas: 20, margemLinha: 30 }
  ];
  const r = _calcularSegregacaoPorCargo(recursos, tresCargos, '');
  assert.strictEqual(r.porCargo.length, 3);
  // .join() em vez de deepStrictEqual num array: o array retornado foi
  // criado dentro da sandbox vm (outro realm), com um Array.prototype
  // diferente do array literal aqui - deepStrictEqual falharia so por isso,
  // mesmo com valores identicos. Strings primitivas nao tem esse problema.
  const nomes = r.porCargo.map(function (c) { return c.cargo; }).sort().join(',');
  assert.strictEqual(nomes, ['Dev Pleno', 'Gerente Senior', 'QA Junior'].join(','));
});

teste('Soma dos precos por cargo == soma dos precos das linhas (sem rateio nenhum)', function () {
  const recursos = [
    { cargo: 'Dev Pleno', horas: 100, margemLinha: 30 },
    { cargo: 'Gerente Senior', horas: 20, margemLinha: 30 }
  ];
  const r = _calcularSegregacaoPorCargo(recursos, cargos, '');
  const somaLinhas = r.linhas.reduce(function (s, l) { return s + l.precoLinha; }, 0);
  const somaCargos = r.porCargo.reduce(function (s, c) { return s + c.preco; }, 0);
  assert.ok(Math.abs(somaCargos - somaLinhas) < TOL,
    'esperado ' + somaLinhas + ', obtido ' + somaCargos);
});

teste('Cargo sem horas nao aparece e nao ha divisao por zero', function () {
  const recursos = [{ cargo: 'Dev Pleno', horas: 0, margemLinha: 30 }, { cargo: 'Gerente Senior', horas: 10, margemLinha: 30 }];
  const r = _calcularSegregacaoPorCargo(recursos, cargos, '');
  assert.strictEqual(r.porCargo.length, 1);
  assert.strictEqual(r.porCargo[0].cargo, 'Gerente Senior');
  r.porCargo.forEach(function (c) { assert.ok(isFinite(c.vhLiquido)); });
});

teste('Cargo nao cadastrado lanca erro claro', function () {
  assert.throws(function () {
    _calcularSegregacaoPorCargo([{ cargo: 'Cargo Fantasma', horas: 10, margemLinha: 30 }], cargos, '');
  }, /não cadastrado/);
});

teste('Linha de esforço sem Cargo preenchido lanca erro claro', function () {
  assert.throws(function () {
    _calcularSegregacaoPorCargo([{ cargo: '', horas: 10, margemLinha: 30 }], cargos, '');
  }, /sem Cargo preenchido/);
});

teste('Linha sem Margem Especifica lanca erro claro (sem fallback pro Markup Global do Projeto)', function () {
  assert.throws(function () {
    _calcularSegregacaoPorCargo([{ cargo: 'Dev Pleno', horas: 10 }], cargos, 30);
  }, /Nenhuma margem definida/);
});

teste('Margens iguais entre cargos de custos diferentes geram VH por cargo diferentes (sem diluicao pela media)', function () {
  const recursos = [
    { cargo: 'Dev Pleno', horas: 100, margemLinha: 30 },
    { cargo: 'Gerente Senior', horas: 100, margemLinha: 30 }
  ];
  const r = _calcularSegregacaoPorCargo(recursos, cargos, '');
  const vhDev = r.porCargo.filter(function (c) { return c.cargo === 'Dev Pleno'; })[0].vhLiquido;
  const vhGer = r.porCargo.filter(function (c) { return c.cargo === 'Gerente Senior'; })[0].vhLiquido;
  assert.notStrictEqual(vhDev, vhGer);
  // Mesma margem nos dois -> a razao entre os VH tem que ser igual a razao entre os custos/hora (300/100 = 3x)
  assert.ok(Math.abs(vhGer / vhDev - 3) < 1e-9);
});

teste('Protecao de margem: faturar pela taxa por cargo mantem a margem quando o mix realizado muda; pela media (formula antiga) degrada', function () {
  // Mix ESTIMADO usado para fixar as taxas por cargo (30% de margem nos dois)
  const estimado = [
    { cargo: 'Dev Pleno', horas: 100, margemLinha: 30 },    // custo 10.000
    { cargo: 'Gerente Senior', horas: 20, margemLinha: 30 } // custo 6.000
  ];
  const rEstimado = _calcularSegregacaoPorCargo(estimado, cargos, '');
  const vhPorCargo = {};
  rEstimado.porCargo.forEach(function (c) { vhPorCargo[c.cargo] = c.vhLiquido; });
  const totalPrecoEstimado = rEstimado.porCargo.reduce(function (s, c) { return s + c.preco; }, 0);
  const totalHorasEstimado = rEstimado.porCargo.reduce(function (s, c) { return s + c.horas; }, 0);
  const vhMedioEstimado = totalPrecoEstimado / totalHorasEstimado;

  // Mix REALIZADO: mais horas do recurso caro (Gerente) do que o previsto
  const realizado = [
    { cargo: 'Dev Pleno', horas: 60 },
    { cargo: 'Gerente Senior', horas: 60 }
  ];
  const custoRealizado = 60 * 100 + 60 * 300; // 24.000

  const faturamentoPorCargo = realizado.reduce(function (s, r) { return s + r.horas * vhPorCargo[r.cargo]; }, 0);
  const margemPorCargo = (faturamentoPorCargo - custoRealizado) / faturamentoPorCargo;

  const horasRealizadas = realizado.reduce(function (s, r) { return s + r.horas; }, 0);
  const faturamentoPorMedia = horasRealizadas * vhMedioEstimado;
  const margemPorMedia = (faturamentoPorMedia - custoRealizado) / faturamentoPorMedia;

  assert.ok(Math.abs(margemPorCargo - 0.30) < 1e-9, 'margem por cargo deveria ficar em 30%, ficou ' + margemPorCargo);
  assert.ok(margemPorMedia < margemPorCargo - 0.01, 'margem pela media deveria degradar em relacao a margem por cargo (' + margemPorMedia + ' vs ' + margemPorCargo + ')');
});

teste('Margem da linha e sempre a fonte - Markup Global do Projeto nao e mais usado como fallback', function () {
  assert.strictEqual(_resolverMargemLinha(20, 40), 0.20);
  assert.throws(function () { _resolverMargemLinha('', 40); }, /Nenhuma margem definida/);
  assert.throws(function () { _resolverMargemLinha('', ''); }, /Nenhuma margem definida/);
});

teste('Trocar de metodo nao perde os dados de esforço ja lancados (mesma lista de recursos serve pros dois calculos)', function () {
  const recursos = [{ cargo: 'Dev Pleno', horas: 40, margemLinha: 30 }];
  const r = _calcularSegregacaoPorCargo(recursos, cargos, '');
  // A mesma lista de recursos (cargo/horas), sem nenhuma mutacao, e o que o
  // Preco Fixo tambem consome (custo = horas x custoHora) - trocar de
  // metodo so muda qual calculo roda em cima dela, nunca os dados em si.
  assert.strictEqual(recursos.length, 1);
  assert.strictEqual(recursos[0].cargo, 'Dev Pleno');
  assert.strictEqual(recursos[0].horas, 40);
  assert.strictEqual(r.porCargo.length, 1);
});

console.log('\n' + passou + ' passaram, ' + falhou + ' falharam.');
if (falhou > 0) process.exit(1);
