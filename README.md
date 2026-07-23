# Simulador de Precificação

Projeto Google Apps Script contendo somente o
Simulador de Precificação e o que é diretamente necessário para ele
funcionar: Cadastro de dados mestres, Painel de Simulações (com verificação
de autenticidade por OCR) e um Admin simples para o cadastro de analistas.

Este projeto **não** tem tela de login e **não** grava nada em `TB_Projetos`
— não existe etapa de aprovação neste projeto.

## Principais características

1. **Sem aprovação → sem `TB_Projetos`.** Salvar uma simulação não dispara
   mais nenhum fluxo de aprovação. No Painel de Simulações, o botão de
   aprovar/reprovar foi substituído por um botão de **OCR**: o analista PMO
   sobe o PDF que recebeu e o sistema aponta se a precificação foi
   adulterada, comparando o texto extraído com o que está gravado em
   `SIMULADOR_PRECIFICACAO`. Toda verificação fica registrada em
   `OCR_AUDITORIA` (ver `OcrFraudeService.js`).
2. **QR Code estático.** O QR do PDF não aponta mais para uma URL do
   servidor — ele carrega os dados-chave da precificação + um hash de
   integridade SHA-256, então pode ser lido offline por qualquer leitor de
   QR genérico (ver `_montarPayloadVerificacaoSim`/`_hashCamposSim` em
   `Simulador.js`).
3. **Sem tela de login.** Identificação por um seletor simples "Analista
   Responsável" (cadastro em `UsuarioSimplesService.js`, tela Admin), sem
   senha nem sessão.

## Estrutura

- `Codigo.js` — roteador do Web App (`doGet`) e utilitários globais
- `Setup.js` — criação das abas (rodar `executarSetupCompleto()` uma vez)
- `Simulador.js` — backend do Simulador de Precificação
- `Recursos.js` / `Clientes.js` — cadastro (Cargos, Unidades, Impostos,
  Cidades, Clientes) que alimenta os dropdowns do Simulador
- `Drive.js` — decodificação de base64 (usado pelo upload do OCR)
- `UsuarioSimplesService.js` — cadastro de analistas (identificação sem login)
- `OcrFraudeService.js` — verificação de autenticidade via OCR
- `webapp_simulador.html` — shell do Web App (4 abas: Simulador, Painel de
  Simulações, Cadastro, Admin)
- `tela_*.html` — telas de cada aba
- `pdf_simulador.html` — template do PDF gerado
- `local-server/` — harness Node que emula o runtime do Apps Script para
  testar tudo localmente, sem precisar publicar (ver abaixo)

## Cadastros reais (`BANCO DE DADOS SIMULADOR.xlsx`)

Na raiz do projeto tem um `BANCO DE DADOS SIMULADOR.xlsx` — um EXTRATO de
uma planilha real anterior, contendo só as
abas que se relacionam com o Simulador: `TB_UNIDADES`, `TB_CARGOS` (106
cargos reais com custo/hora), `TB_IMPOSTOS`, `TB_CIDADES`,
`ALIQUOTAS_FATURAMENTO`, `TB_PARAMETROS` e `TB_CLIENTES ` (essa veio vazia
no arquivo original — só o cabeçalho). As tabelas de outros módulos do sistema anterior
(Faturamento, Apontamentos, Projetos, Cotações etc.) ficaram de fora de
propósito.

**Não trouxe** `SIMULADOR_PRECIFICACAO`, `SIMULADOR_RECURSOS` nem
`PMO_APROVACOES` do arquivo original — o conteúdo dessas 3 abas lá é lixo de
teste (valores como `"hhhhhhhh"`, `"ggggg"`, CNPJ inválido, data no ano
3343), não precificações reais. Se você tiver dados reais de simulações que
queira preservar, me avise que eu trago separadamente.

Esse xlsx é só para o **cadastro local de desenvolvimento** — quando for
publicar em produção (ver seção abaixo), esses mesmos cargos/unidades/
cidades/alíquotas precisam ser cadastrados na planilha Google Sheets nova
(pode ser um import manual desse mesmo arquivo, aba por aba).

## Rodando localmente (antes de publicar)

```bash
cd local-server
npm install
npm run seed   # gera local-server/dados-teste.xlsx: abas do sistema + cadastros
               # reais importados de ../BANCO DE DADOS SIMULADOR.xlsx (se existir)
npm run dev    # sobe o servidor em http://localhost:3000/exec
```

Abra `http://localhost:3000/exec` — o Simulador, Cadastro, Painel de
Simulações e Admin funcionam com os cargos/unidades/cidades REAIS (importados
do xlsx acima) + 2 clientes fictícios de teste, incluindo geração de PDF
(via Puppeteer/Chrome local) com o QR Code estático.

**Limitação conhecida do ambiente local:** a extração de texto do OCR
(`OcrFraudeService.js`) depende do Serviço Avançado "Drive API" do Apps
Script real — não existe fora dele. Localmente, o botão de OCR mostra a
mensagem "OCR indisponível" em vez de rodar a extração de verdade. O
restante do fluxo (upload do arquivo, gravação em `OCR_AUDITORIA`, exibição
do histórico) pode ser validado normalmente; só a leitura do texto do PDF
exige um deploy real para ser testada de ponta a ponta.

## Publicando em produção (quando for a hora)

1. Criar um novo projeto Apps Script (`clasp create` ou
   [script.new](https://script.new)) vinculado a uma **nova planilha Google
   Sheets** (não reaproveitar a planilha anterior).
2. `clasp push` deste diretório (o `.claspignore` já exclui `local-server/`).
3. No editor do Apps Script: **Serviços > + > Drive API** (Serviço Avançado)
   — necessário para o OCR funcionar. Já declarado em `appsscript.json`.
4. Rodar `registrarIdPlanilha()` uma vez (Editor > Executar) para vincular a
   planilha nova.
5. Rodar `executarSetupCompleto()` uma vez para criar todas as abas.
6. Em `Simulador.js`, trocar `PDF_FOLDER_ID` (hoje `'LOCAL_PRECIFICACOES_FOLDER'`,
   um valor só de desenvolvimento) pelo ID real de uma pasta do Drive onde os
   PDFs devem ser salvos — ou deixar em branco para usar a raiz do Drive +
   pasta "Precificações" criada automaticamente.
7. Cadastrar os analistas (tela Admin) antes de liberar o link para uso.
8. **Revisar `appsscript.json` > `webapp.access`** antes de divulgar o link:
   está como `ANYONE_ANONYMOUS` (qualquer pessoa com o link, sem exigir
   conta Google) já que não há tela de login — troque para
   `ANYONE`/`DOMAIN` se quiser exigir uma conta Google autenticada.
9. Deploy > Nova implantação > Aplicativo da Web.
