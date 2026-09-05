/* ============================================================
   FASE 07 · 7.3 — A tela da migração

   É a tela que roda UMA vez na vida do sistema, com o histórico inteiro do
   escritório em jogo. O desenho dela segue disso:

   1. DUAS ETAPAS, NA ORDEM. O botão de importar não existe até o ensaio ter
      rodado e o relatório ter sido desenhado. Não é conselho na tela: é o
      estado do módulo — `IMP.relatorio` é null e o botão não é impresso.

   2. O RELATÓRIO É DO SERVIDOR. Os números que autorizam a importação vêm
      do ensaio, não do arquivo lido aqui. O que o navegador calcula é a
      metade "origem" da paridade — e ela existe para DISCORDAR do servidor
      quando algo se perder no caminho.

   3. A CONFIRMAÇÃO É DIGITADA. Um `confirm()` de "tem certeza?" é clicado
      no reflexo. Digitar IMPORTAR é o custo mínimo para um ato que traz
      cinco anos de lançamento para dentro da base de todo mundo.

   Este arquivo não fala com o banco: quem fala é `repo.js`. Aqui é DOM.
   ============================================================ */

/* Estado da tela. Vive no módulo e não no `state` global porque some ao
   sair da tela — e sair da tela no meio de uma importação tem de significar
   recomeçar do ensaio, nunca continuar de onde parou. */
const IMP = {
  arquivo: '',
  bytes: 0,
  base: null, //     backup normalizado
  origem: null, //   relatório calculado AQUI (metade "origem" da paridade)
  avisos: [],
  erro: '',
  relatorio: null, //  resposta do dry-run (servidor)
  resultado: null, //  resposta da importação
  paridade: null, //   divergências, ou [] quando bate
  ocupado: false,
};

function limparImportacao() {
  IMP.arquivo = '';
  IMP.bytes = 0;
  IMP.base = null;
  IMP.origem = null;
  IMP.avisos = [];
  IMP.erro = '';
  IMP.relatorio = null;
  IMP.resultado = null;
  IMP.paridade = null;
  IMP.ocupado = false;
}

const impMoeda = (centavos) =>
  (Number(centavos || 0) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function impLinhasPorAno(mapa, formata) {
  const anos = Object.keys(mapa || {}).sort();
  if (!anos.length) return '<tr><td colspan="2" style="color:#94a3b8">nenhum</td></tr>';
  return anos
    .map(
      (a) =>
        `<tr><td style="text-align:left">${esc(a)}</td><td>${esc(
          formata ? formata(mapa[a]) : String(mapa[a]),
        )}</td></tr>`,
    )
    .join('');
}

/* ---------- 7.1 · ler o arquivo ---------- */

/**
 * O arquivo do contador é lido, normalizado e conferido ANTES de qualquer
 * rede. Três motivos para reprovar aqui em vez de deixar o servidor
 * reprovar: o limite de tamanho (parsear 200 MB trava a aba antes de
 * qualquer validação — fase 02), a mensagem (o servidor diria "erro de
 * cast"; aqui a mensagem nomeia o campo), e o desperdício de subir 5 MB
 * para ouvir não.
 */
async function lerArquivoImportacao(file) {
  limparImportacao();
  IMP.arquivo = String((file && file.name) || '');
  IMP.bytes = (file && file.size) || 0;

  if (!tamanhoAceitavel(IMP.bytes)) {
    IMP.erro =
      'Arquivo grande demais para ser um backup deste sistema (' +
      Math.round(IMP.bytes / 1024 / 1024) +
      ' MB). Confira se é o arquivo certo.';
    render();
    return;
  }

  let bruto;
  try {
    bruto = JSON.parse(await file.text());
  } catch {
    IMP.erro = 'O arquivo não é um JSON válido. Use o arquivo gerado pelo botão Backup.';
    render();
    return;
  }

  const base = normalizarBackup(bruto);
  const v = validarParaImportar(base, { camposNumericos: camposNumericosDoLancamento().concat(['receita']) });
  if (!v.ok) {
    IMP.erro = 'Em ' + v.campo + ': ' + v.motivo;
    render();
    return;
  }

  IMP.base = base;
  IMP.origem = relatorioOrigem(base);
  IMP.avisos = avisosDaImportacao(base);
  render();
}

/* ---------- 7.3 · ensaio ---------- */

async function ensaiarImportacao() {
  if (!IMP.base || IMP.ocupado) return;
  IMP.ocupado = true;
  IMP.erro = '';
  render();
  try {
    IMP.relatorio = await importarBackup(montarPayloadImportacao(IMP.base), true, IMP.arquivo);
  } catch (err) {
    IMP.erro = (err && err.message) || String(err);
  }
  IMP.ocupado = false;
  render();
}

/* ---------- 7.4 · importar ---------- */

async function confirmarImportacao() {
  if (!IMP.base || !IMP.relatorio || IMP.ocupado) return;
  const campo = document.getElementById('impConfirma');
  if (!campo || campo.value.trim().toUpperCase() !== 'IMPORTAR') {
    toast('Digite IMPORTAR no campo de confirmação.', 'err');
    return;
  }
  IMP.ocupado = true;
  IMP.erro = '';
  render();
  try {
    IMP.resultado = await importarBackup(montarPayloadImportacao(IMP.base), false, IMP.arquivo);
    /* 7.5 — a paridade roda AQUI, com o relatório de origem que o navegador
       calculou antes de qualquer escrita, contra o de destino que o servidor
       leu das linhas gravadas. É a única etapa em que os dois números vêm de
       códigos diferentes; comparar o servidor com ele mesmo não provaria
       nada. */
    IMP.paridade = compararParidade(IMP.origem, IMP.resultado.destino);
    /* A base em memória ficou velha no instante do INSERT. Continuar
       navegando com ela mostraria a lista sem as empresas importadas — e
       alguém cadastraria de novo o que acabou de entrar. */
    if (!IMP.paridade.length) await recarregarDoServidor();
  } catch (err) {
    IMP.erro = (err && err.message) || String(err);
  }
  IMP.ocupado = false;
  render();
}

/* ---------- desenho ---------- */

function viewImportacao() {
  const partes = [];

  partes.push(`<div class="card"><div class="body">
    <div class="hint" style="margin-bottom:10px">
      Traz para o servidor o histórico que está no navegador do contador. O arquivo é o
      gerado pelo botão <b>Backup</b> da versão local.
      <b>Nada é gravado antes do ensaio</b>, e o ensaio pode ser repetido quantas vezes quiser.
    </div>
    <input id="impArquivo" type="file" accept="application/json,.json">
    ${IMP.arquivo ? `<div class="hint" style="margin-top:8px">Arquivo: <b>${esc(IMP.arquivo)}</b> · ${esc(String(Math.max(1, Math.round(IMP.bytes / 1024))))} KB</div>` : ''}
  </div></div>`);

  if (IMP.erro)
    partes.push(
      `<div class="card" style="margin-top:14px"><div class="body" style="color:var(--red)">${esc(IMP.erro)}</div></div>`,
    );

  if (IMP.origem) {
    const o = IMP.origem;
    partes.push(`<div class="card" style="margin-top:14px"><div class="body">
      <h3 style="margin:0 0 10px">O que o arquivo contém</h3>
      <div class="rowsplit">
        <div><table class="tbl"><thead><tr><th style="text-align:left">Item</th><th>Total</th></tr></thead><tbody>
          <tr><td style="text-align:left">Empresas</td><td>${o.empresas}</td></tr>
          <tr><td style="text-align:left">Lançamentos</td><td>${o.lancamentos}</td></tr>
          <tr><td style="text-align:left">Competências fechadas</td><td>${o.competenciasFechadas}</td></tr>
          ${o.competenciasIgnoradas ? `<tr><td style="text-align:left;color:var(--red)">Competências ilegíveis (não entram)</td><td style="color:var(--red)">${o.competenciasIgnoradas}</td></tr>` : ''}
        </tbody></table></div>
        <div><table class="tbl"><thead><tr><th style="text-align:left">Ano</th><th>Receita bruta</th></tr></thead><tbody>
          ${impLinhasPorAno(o.receitaPorAnoCentavos, impMoeda)}
        </tbody></table>
        <div class="hint" style="margin-top:6px">É este número que precisa bater no fim.</div></div>
      </div>
    </div></div>`);

    if (IMP.avisos.length)
      partes.push(`<div class="card" style="margin-top:14px"><div class="body">
        <h3 style="margin:0 0 6px">Avisos — leia antes de importar</h3>
        <div class="hint" style="margin-bottom:8px">Nenhum deles impede a importação. Todos ficam do jeito que estão se você seguir.</div>
        <table class="tbl"><thead><tr><th style="text-align:left">Empresa</th><th style="text-align:left">O quê</th></tr></thead><tbody>
        ${IMP.avisos
          .map(
            (a) =>
              `<tr><td style="text-align:left">${esc(a.empresa)}</td><td style="text-align:left">${esc(a.detalhe)}</td></tr>`,
          )
          .join('')}
        </tbody></table></div></div>`);

    if (!IMP.resultado)
      partes.push(`<div class="card" style="margin-top:14px"><div class="body">
        <button class="btn" data-act="impEnsaiar" ${IMP.ocupado ? 'disabled' : ''}>${IMP.ocupado ? 'Rodando…' : (IMP.relatorio ? 'Rodar o ensaio de novo' : '1 · Rodar ensaio (não grava nada)')}</button>
      </div></div>`);
  }

  if (IMP.relatorio && !IMP.resultado) {
    const p = IMP.relatorio.previsao || {};
    const conflitos = IMP.relatorio.conflitos || [];
    const jaEntrou = Number((IMP.relatorio.jaNoDestino || {}).empresas || 0);
    partes.push(`<div class="card" style="margin-top:14px"><div class="body">
      <h3 style="margin:0 0 10px">Ensaio — o que vai acontecer</h3>
      <div class="hint" style="margin-bottom:8px">Lido pelo servidor, do mesmo arquivo. Se estes números não forem os de cima, o arquivo não chegou inteiro.</div>
      <table class="tbl"><thead><tr><th style="text-align:left">Item</th><th>Arquivo</th><th>Servidor</th></tr></thead><tbody>
        <tr><td style="text-align:left">Empresas</td><td>${IMP.origem.empresas}</td><td>${esc(String(p.empresas))}</td></tr>
        <tr><td style="text-align:left">Lançamentos</td><td>${IMP.origem.lancamentos}</td><td>${esc(String(p.lancamentos))}</td></tr>
        <tr><td style="text-align:left">Competências fechadas</td><td>${IMP.origem.competenciasFechadas}</td><td>${esc(String(p.competenciasFechadas))}</td></tr>
      </tbody></table>
      ${jaEntrou ? `<div class="hint" style="margin-top:8px">${jaEntrou} empresa(s) deste arquivo <b>já estão no servidor</b>. Elas serão puladas — importar de novo não duplica e não sobrescreve.</div>` : ''}
      ${
        conflitos.length
          ? `<div style="margin-top:10px"><b>Conflitos encontrados</b><table class="tbl" style="margin-top:6px"><tbody>
            ${conflitos.map((c) => `<tr><td style="text-align:left">${esc(c.tipo)}</td><td style="text-align:left">${esc(c.razao_social || c.cnpj || c.id_legado || '')}</td></tr>`).join('')}
          </tbody></table></div>`
          : ''
      }
    </div></div>`);

    partes.push(`<div class="card" style="margin-top:14px"><div class="body">
      <h3 style="margin:0 0 6px">2 · Importar de verdade</h3>
      <div class="hint" style="margin-bottom:8px">
        Grava tudo de uma vez. Ou entra tudo, ou não entra nada — não existe base pela metade.
        Combine antes com quem usa a versão local: o que for digitado lá depois de gerar este arquivo <b>não vem</b>.
      </div>
      <div class="field" style="max-width:280px"><label>Digite IMPORTAR para confirmar</label>
        <input id="impConfirma" type="text" autocomplete="off" placeholder="IMPORTAR"></div>
      <button class="btn danger" style="margin-top:10px" data-act="impConfirmar" ${IMP.ocupado ? 'disabled' : ''}>${IMP.ocupado ? 'Importando…' : 'Importar agora'}</button>
    </div></div>`);
  }

  if (IMP.resultado) {
    const d = IMP.resultado.destino || {};
    const ok = IMP.paridade && !IMP.paridade.length;
    partes.push(`<div class="card" style="margin-top:14px"><div class="body">
      <h3 style="margin:0 0 10px">${ok ? '✓ Importado' : '⚠ Importado COM DIVERGÊNCIA'}</h3>
      <table class="tbl"><thead><tr><th style="text-align:left">Item</th><th>Arquivo</th><th>Gravado no banco</th></tr></thead><tbody>
        <tr><td style="text-align:left">Empresas</td><td>${IMP.origem.empresas}</td><td>${esc(String(d.empresas))}</td></tr>
        <tr><td style="text-align:left">Lançamentos</td><td>${IMP.origem.lancamentos}</td><td>${esc(String(d.lancamentos))}</td></tr>
        <tr><td style="text-align:left">Competências fechadas</td><td>${IMP.origem.competenciasFechadas}</td><td>${esc(String(d.competenciasFechadas))}</td></tr>
        ${Object.keys(IMP.origem.receitaPorAnoCentavos)
          .sort()
          .map(
            (a) =>
              `<tr><td style="text-align:left">Receita ${esc(a)}</td><td>${esc(impMoeda(IMP.origem.receitaPorAnoCentavos[a]))}</td><td>${esc(impMoeda((d.receitaPorAnoCentavos || {})[a]))}</td></tr>`,
          )
          .join('')}
      </tbody></table>
      <div class="hint" style="margin-top:8px">Inseridas agora: ${esc(String(IMP.resultado.empresasInseridas))} empresas e ${esc(String(IMP.resultado.lancamentosInseridos))} lançamentos. Já existentes: ${esc(String(IMP.resultado.empresasJaExistentes))} e ${esc(String(IMP.resultado.lancamentosJaExistentes))}.</div>
      ${
        ok
          ? `<div style="margin-top:10px;color:var(--green)"><b>Paridade confirmada.</b> As contagens e a receita de cada ano batem ao centavo.
             Falta a conferência humana: abra 3 empresas e confira campo a campo antes de liberar o acesso.</div>`
          : `<div style="margin-top:10px;color:var(--red)"><b>NÃO libere o acesso.</b> Estes números não bateram:
             <table class="tbl" style="margin-top:6px"><thead><tr><th style="text-align:left">Campo</th><th>Arquivo</th><th>Banco</th></tr></thead><tbody>
             ${(IMP.paridade || []).map((x) => `<tr><td style="text-align:left">${esc(x.campo + (x.chave ? ' ' + x.chave : ''))}</td><td>${esc(String(x.origem))}</td><td>${esc(String(x.destino))}</td></tr>`).join('')}
             </tbody></table></div>`
      }
      <button class="btn out" style="margin-top:12px" data-act="impRecomecar">Começar de novo</button>
    </div></div>`);
  }

  return partes.join('');
}

/* O `<input type=file>` é o único elemento desta tela que não pode ser
   delegado por `data-act`: o evento é `change`, não `click`. Mesmo caminho
   do `initDrop()` da importação de PDF. */
function initImportacao() {
  const el = document.getElementById('impArquivo');
  if (!el) return;
  el.onchange = (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (f) lerArquivoImportacao(f);
    ev.target.value = '';
  };
}
