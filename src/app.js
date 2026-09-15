/* ============================ CONFIG ============================ */
if(window.pdfjsLib){ try{ var _wc=document.getElementById('pdfWorkerCode').textContent; var _wb=new Blob([_wc],{type:'application/javascript'}); pdfjsLib.GlobalWorkerOptions.workerSrc=URL.createObjectURL(_wb); }catch(e){ pdfjsLib.GlobalWorkerOptions.workerSrc=''; } }
const MESES=['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
const MESES_ABR=['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
const CUSTOS=[['compras','COMPRAS'],['fopag','FOPAG'],['fgts','FGTS'],['proLabore','PRÓ-LABORE'],['inssProLabore','INSS PRÓ-LABORE'],['irrfProLabore','IRRF PRÓ-LABORE'],['simples','SIMPLES'],['aluguel','ALUGUEL'],['outrasDespesas','OUTRAS DESPESAS'],['distribuicaoLucros','DISTRIBUIÇÃO DE LUCROS']];
const COMPOSICAO=[['valorDeclarado','VALOR DECLARADO'],['receitasCartao','RECEITAS DE CARTÃO'],['receitasNotasSaida','RECEITAS DE NOTAS SAÍDA'],['receitaPix','RECEITA COM PIX'],['comprasForaEstado','COMPRAS FORA DO ESTADO'],['difalPago','DIFAL PAGO'],['rbt12','RBT 12'],['rbt12Proporcional','RBT 12 PROPORCIONAL'],['plataformaVenda','PLATAFORMA DE VENDA']];
const CC=['#4472C4','#ED7D31','#A5A5A5','#FFC000','#5B9BD5','#70AD47','#264478','#9E480E'];

let db={empresas:[]};
let state={nav:'cad-empresas', empId:null, view:'painel', ano:new Date().getFullYear(), mes:new Date().getMonth(), comp:'m'+new Date().getMonth(), gAno:new Date().getFullYear(), gMes:new Date().getMonth(), filtro:{nome:'',codigo:'',resp:'',status:'',ativo:''}, aud:{empresaId:'',de:'',ate:''}, diagBusca:'', navOpen:{'Cadastros':true,'Diagnósticos':true,'Gestão':true}};
const TRIMESTRES={t1:[0,1,2],t2:[3,4,5],t3:[6,7,8],t4:[9,10,11]};
const TRI_LABEL={t1:'1º TRIMESTRE',t2:'2º TRIMESTRE',t3:'3º TRIMESTRE',t4:'4º TRIMESTRE'};
function compIsTri(c){ return typeof c==='string' && c[0]==='t'; }
function compMonths(c){ return compIsTri(c) ? TRIMESTRES[c] : [ (typeof c==='string'?+c.slice(1):c) ]; }
function compLabel(c){ return compIsTri(c) ? TRI_LABEL[c] : MESES[compMonths(c)[0]]; }
function compFechado(e,ano,c){ return compMonths(c).every(m=>{ const l=getLancRO(e,ano,m); return l.fechamento && l.fechamento.fechado; }); }

/* ============================ PERSIST ============================ */
/* --------- 5.10: a fonte da verdade passou a ser o servidor ---------
 * `load()` lia `localStorage` e `save()` reescrevia a base inteira a cada
 * gravação. Agora `db` é um CACHE EM MEMÓRIA hidratado da Supabase no
 * login, e cada gravação é uma chamada explícita ao repo, de UMA linha.
 *
 * O `localStorage` não guarda mais dado de negócio. O que sobrou dele no
 * app é conveniência de interface (o ponto de retorno do backup, na fase
 * 02) — e isso mora em src/security/backup.js, não aqui. */
async function hidratarBase(){
  const base = await carregarBase();
  db = { empresas: base.empresas, config: { impostos: base.config.impostos } };
  migrarDB();
  return db;
}
function migrarDB(){ (db.empresas||[]).forEach(e=>{ if(e.codigo===undefined)e.codigo=''; if(e.responsavel===undefined)e.responsavel=''; if(e.ativo===undefined)e.ativo=true; if(!e.lancamentos)e.lancamentos={}; }); if(!db.config)db.config={};
  // 5.7 (A1): a tabela de alíquotas NÃO tem mais semente local. Ela é entrada
  // de cálculo e vem de `config_tributos`; um default no navegador faria a
  // mesma empresa gerar DRE diferente em máquinas diferentes — que é
  // exatamente o achado. Sem alíquota carregada, a lista fica vazia e o
  // cálculo por carga tributária mostra zero em vez de mentir.
  if(!db.config.impostos)db.config.impostos=[];
  // Migração ICMS: dados antigos gravavam creditoICMS (total das entradas). Passa a ser creditoICMSmes (operacional = total − rem/devol) e recalcula a apuração.
  (db.empresas||[]).forEach(e=>{ const dem=e.regimeFiscal&&e.regimeFiscal!=='Simples Nacional'&&e.regimeFiscal!=='MEI'; Object.values(e.lancamentos||{}).forEach(l=>{ if(l.creditoICMSmes==null && l.creditoICMS!=null){ l.creditoICMSmes=Math.max(0,(Number(l.creditoICMS)||0)-(Number(l.creditoIcmsRemDevol)||0)); delete l.creditoICMS; } }); if(dem){ anosDeLancamento(e).forEach(a=>recalcSaldoICMS(e,a)); } }); }
function anosDeLancamento(e){ const s=new Set(); Object.keys(e.lancamentos||{}).forEach(k=>{ const c=compDeChave(k); if(c)s.add(c.ano); }); return [...s].sort((a,b)=>a-b); }
// Cálculo de impostos por CARGA TRIBUTÁRIA (aba "Calculo débitos"): valor = base × alíquota, base = (receita×%carga) / Σalíquotas
function impostosCalc(receita, cargaPct, impostos){
  impostos=impostos||(db.config&&db.config.impostos)||[];
  const somaAliq=impostos.reduce((a,b)=>a+(Number(b.aliquota)||0),0);
  const totalCarga=(Number(receita)||0)*(Number(cargaPct)||0);
  const base= somaAliq>0 ? totalCarga/somaAliq : 0;
  const linhas=impostos.map(imp=>({nome:imp.nome, aliquota:Number(imp.aliquota)||0, valor: base*(Number(imp.aliquota)||0)}));
  return {totalCarga, base, somaAliq, linhas, total: linhas.reduce((a,b)=>a+b.valor,0)};
}
/* --------- 2.4 (A7) + 5.10: gravação não pode falhar em silêncio ---------
 * O princípio da fase 02 continua valendo, agora contra o servidor: o
 * carimbo de "salvo" só muda DEPOIS de a gravação ter sucesso, e toda falha
 * vira um aviso que nomeia o problema. Foi o `catch{console.error}` da
 * variante que deixou o C3 — todo upsert falhando — passar despercebido
 * enquanto o usuário lia "Salvo local".
 *
 * `gravarComAviso` é o único caminho de escrita do app. Ele distingue três
 * desfechos: sucesso, CONFLITO (outra pessoa gravou antes — A6) e erro. */
async function gravarComAviso(tarefa, oQue){
  try{
    const r = await tarefa();
    stamp();
    return r === undefined ? true : r;
  }catch(err){
    if(err && err.name==='ErroConflito') { avisarConflito(err); return false; }
    console.error('falha ao gravar no servidor', err);
    stamp('NÃO SALVO — '+(oQue||'erro ao gravar'));
    confirmModal('Não foi possível salvar',
      ((err&&err.message)||String(err))+'\n\nAs alterações desta tela NÃO foram gravadas no servidor. Corrija o problema e clique em Salvar de novo.',
      ()=>{});
    $('#mMsg').style.whiteSpace='pre-wrap';
    toast('Falha ao salvar — veja o aviso','err');
    return false;
  }
}
/* --------- 5.6 (A6): edição concorrente avisa, não perde ---------
 * O modelo antigo era last-write-wins silencioso. Com 10-15 pessoas e
 * edição simultânea rara, avisar é suficiente E é honesto — merge
 * automático de lançamento contábil seria pior do que o problema. */
function avisarConflito(err){
  stamp('NÃO SALVO — alterado por outro usuário');
  confirmModal('Alterado por outro usuário',
    ((err&&err.message)||'Outro usuário alterou este registro enquanto você editava.')+
    '\n\nRecarregar os dados do servidor?\n\nO que você digitou nesta tela e ainda não foi gravado será perdido — anote antes de confirmar.',
    ()=>{ recarregarDoServidor(); });
  $('#mMsg').style.whiteSpace='pre-wrap';
  toast('Conflito de edição — veja o aviso','err');
}
async function recarregarDoServidor(){
  try{
    await hidratarBase();
    dirty=false; rascunhoLanc=null;
    renderSideNav(); renderTop(); render(); stamp();
    toast('Dados recarregados do servidor ✓','ok');
  }catch(err){
    console.error('recarregar base', err);
    confirmModal('Não foi possível recarregar', (err&&err.message)||String(err), ()=>{});
    $('#mMsg').style.whiteSpace='pre-wrap';
  }
}
function stamp(aviso){
  const el=document.getElementById('stamp');
  if(el){ el.textContent = aviso || ('Sincronizado · '+db.empresas.length+' empresa(s)'); el.style.color = aviso ? '#dc2626' : ''; }
  // 5.10: o botão "Desfazer restauração" da fase 02 saiu junto com a
  // restauração pela tela — ele desfazia no `localStorage`, que não é mais
  // a fonte da verdade. Desfazer no servidor é operação da fase 07.
}
/* --------- 5.4 (C3): identificador válido ---------
 * `'e'+base36` NUNCA foi aceito por uma coluna `uuid`: todo upsert da
 * variante falhava e o erro morria num catch. Agora o id nasce no formato
 * que o banco exige. Ids legados são convertidos na MIGRAÇÃO (fase 07),
 * nunca em runtime — converter em runtime quebraria a referência dos
 * lançamentos que já apontam para o id antigo. */
function uid(){ return novoId(); }

/* --------- 5.3: gravação por ENTIDADE, não varredura da base ---------
 * O `save()` antigo serializava e reescrevia tudo. Com 200 empresas × 12
 * meses isso eram ~2400 round-trips por gravação na variante com Supabase.
 * Aqui salvar um lançamento é UM request, salvar um cadastro é UM request.
 *
 * As três funções abaixo são a única ponte entre as telas e o repo. Todas
 * devolvem `true`/`false` — quem chama só continua o fluxo se gravou. */
async function persistirEmpresa(e){
  return gravarComAviso(async ()=>{
    const salva = await salvarEmpresa(e);
    /* O carimbo NOVO precisa voltar para o objeto em memória. Sem isto a
       segunda gravação seguida acusaria conflito da tela consigo mesma. */
    e._versao = salva._versao;
    return true;
  }, 'cadastro da empresa');
}
async function persistirLancamento(e, ano, mes){
  return gravarComAviso(async ()=>{
    await gravarUmaCompetencia(e, ano, mes);
    return true;
  }, 'lançamento de '+MESES[mes]+'/'+ano);
}
/* Vários meses de uma vez (importação em lote de PDF). Sequencial de
   propósito: em paralelo, um conflito no meio deixaria metade gravada sem
   ninguém saber qual metade. */
async function persistirCompetencias(e, comps){
  return gravarComAviso(async ()=>{
    for(const [ano,mes] of comps) await gravarUmaCompetencia(e, ano, mes);
    return true;
  }, 'lançamentos importados');
}
async function gravarUmaCompetencia(e, ano, mes){
  const l = (e.lancamentos||{})[keyMes(ano,mes)];
  const salvo = await salvarLancamento(e, ano, mes, l);
  if(salvo && l){ l._id = salvo._id; l._versao = salvo._versao; }
}

/* ============================ HELPERS ============================ */
const $=s=>document.querySelector(s);
function fmtBRL(n){ n=Number(n)||0; return n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}); }
function fmtNum(n){ n=Number(n)||0; return n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}); }
function fmtPct(n){ n=Number(n)||0; return (n*100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%'; }
function fmtK(n){ n=Number(n)||0; const a=Math.abs(n); if(a>=1e6)return (n/1e6).toLocaleString('pt-BR',{maximumFractionDigits:1})+'M'; if(a>=1000)return (n/1000).toLocaleString('pt-BR',{maximumFractionDigits:0})+'k'; return n.toLocaleString('pt-BR',{maximumFractionDigits:0}); }
function parseNum(v){ if(typeof v==='number')return v; if(!v)return 0; return Number(String(v).replace(/[R$\s.]/g,'').replace(',','.'))||0; }
function toast(msg,type){ const t=$('#toast'); t.textContent=msg; t.className='toast show '+(type||''); setTimeout(()=>t.className='toast',2800); }
/* 15 — "refresh" visual depois de gravar filial ou documento: uma camada rápida sobre a tela, sem
   recarregar o navegador (não perde o que está digitado). `atualizarTela` também redesenha. */
let refreshTimer=null;
function piscarAtualizacao(){ const o=$('#refreshFlash'); if(!o)return; o.hidden=false; clearTimeout(refreshTimer); refreshTimer=setTimeout(()=>{ o.hidden=true; },500); }
function atualizarTela(){ render(); piscarAtualizacao(); }
function getEmp(){ return db.empresas.find(e=>e.id===state.empId); }
/* --------- 2.5: state.empId órfão não pode deixar a tela em branco ---------
 * getEmp() devolve undefined quando state.empId aponta para empresa que não
 * existe mais. Acontece pelos caminhos de deduplicação da consulta de CNPJ,
 * que removem a empresa corrente, e por backup restaurado com id órfão.
 * render() só testava se empId era truthy, e quatro telas desreferenciavam
 * direto: TypeError e tela em branco. */
function empresaAtualValida(){
  if(!state.empId) return true;            // sem empresa selecionada é estado legítimo
  if(getEmp()) return true;
  state.empId=null; state.view='painel';
  return false;
}
function keyMes(a,m){ return compChave(a,m); }   // 5.2: a conversão de mês vive só no mapper
function emptyLanc(){ const o={obs:'',estadoCompra:'',aliquotaSimplesInf:'',quantFuncionarios:0,funcionarios:0,socios:0,bancos:[]}; CUSTOS.forEach(([k])=>o[k]=0); COMPOSICAO.forEach(([k])=>o[k]=0); o.receitas=0; return o; }
function getLanc(emp,a,m){ if(!emp.lancamentos)emp.lancamentos={}; const k=keyMes(a,m); if(!emp.lancamentos[k])emp.lancamentos[k]=emptyLanc(); return emp.lancamentos[k]; }
function getLancRO(e,a,m){ return (e.lancamentos||{})[keyMes(a,m)]||emptyLanc(); }
/* esc() e escAttr() vivem em src/security/escape.js desde a fase 02. */

/* ======================= DELEGAÇÃO DE CLIQUE (fase 02, C4) =======================
 * Antes, o id da empresa era interpolado CRU dentro do atributo de clique:
 *   <tr [handler inline]="abrirCadastro('${e.id}')">
 * Um id vindo de backup restaurado saía da string pela aspa simples e do
 * atributo pela aspa dupla, virando código executado ao clicar na linha.
 *
 * A correção não é escapar — é tirar o dado de dentro da string de código. O id
 * vira `data-id`, e um listener único no <body> despacha pelo `data-act`.
 *
 * Consequência que precisa ficar explícita: os dois handlers inline de
 * `event.stopPropagation()` das células de ação FORAM REMOVIDOS. Com
 * delegação no body, eles impediriam o clique de chegar ao listener e matariam
 * os botões. O papel deles — botão ter precedência sobre a linha — agora é do
 * `closest()`, que encontra o `[data-act]` mais próximo do alvo.
 */
const ACOES_CLIQUE = {
  abrirCadastro: (el)=> abrirCadastro(el.dataset.id),
  abrirDiag:     (el)=> abrirDiag(el.dataset.id),
  abrirDRE:      (el)=> abrirDRE(el.dataset.id),
  // A tela de Gestão lia state.gAno/state.gMes dentro do próprio onclick.
  // Continua lendo do state no momento do clique — comportamento idêntico.
  abrirDREGestao:(el)=> abrirDRE(el.dataset.id, state.gAno, 'm'+state.gMes),
  irParaDiag:    (el)=> irParaDiag(el.dataset.id, el.dataset.ano, el.dataset.comp),
  incluirFilial: ()=> incluirFilialDaTela(),                       // 14 — filial à mão no Cadastro
  removerFilial: (el)=> removerFilialDaTela(el.dataset.cnpj),
  editarFilial:  (el)=> editarFilialDaTela(el.dataset.cnpj),       // 15 — editar CNPJ e nome da filial
  cancelarEdicaoFilial: ()=> cancelarEdicaoFilial(),
  salvarEdicaoFilial:   (el)=> salvarEdicaoFilialDaTela(el.dataset.cnpj),
  escolherDocFilial:    ()=> { const i=$('#docFilialFile'); if(i) i.click(); },   // 15 — documento da filial
  // FASE 04 — telas de autenticação e administração de usuários. Entram na
  // MESMA tabela dos demais cliques de propósito: a variante de referência
  // resolvia isso com onclick interpolado, que foi o que a fase 02 eliminou.
  doLogin:           ()=> doLogin(),
  doEsqueci:         ()=> doEsqueci(),
  doNovaSenha:       ()=> doNovaSenha(),
  doTrocarSenha:     ()=> doTrocarSenha(),
  showLogin:         ()=> showLogin(),
  showEsqueci:       ()=> showEsqueci(),
  trocarSenha:       ()=> abrirTrocarSenha(),
  sair:              ()=> logout(),
  novoUsuario:       ()=> novoUsuario(),
  salvarNovoUsuario: ()=> salvarNovoUsuario(),
  mudarPapel:    (el)=> mudarPapel(el.dataset.id),
  mudarAtivo:    (el)=> mudarAtivo(el.dataset.id),
  // FASE 06 — fechamento e auditoria. Mesma tabela, mesmo motivo: nada de
  // handler inline em markup montado por string.
  fecharPopup:          ()=> closePopup(),
  confirmarReabertura:(el)=> confirmarReabertura(+el.dataset.ano, +el.dataset.mes),
  verLogFechamento:     ()=> verLogFechamento(),
  verLogFechamentoComp: ()=> verLogFechamento(compMonths(state.comp)[0]),
  auditoriaFiltrar:     ()=> carregarAuditoria(),
  auditoriaIrPara:   (el)=> irParaDiag(el.dataset.id, el.dataset.ano, 'm'+el.dataset.mes),
  // FASE 07 — migração. O botão de importar de verdade só é IMPRESSO depois
  // do ensaio (ver src/admin/importar.js); a tabela aqui não é o guarda.
  impEnsaiar:           ()=> ensaiarImportacao(),
  impConfirmar:         ()=> confirmarImportacao(),
  impRecomecar:         ()=> { limparImportacao(); render(); },
  // Gaveta do celular. O ✕ dentro dela e o fundo escurecido apontam para a
  // mesma ação; quem fecha de verdade é `fecharNav`.
  alternarNav:          ()=> alternarNav(),
  fecharNav:            ()=> fecharNav(),
};
function despachar(ev){
  const el = ev.target.closest && ev.target.closest('[data-act]');
  if(!el) return;
  const acao = ACOES_CLIQUE[el.dataset.act];
  if(!acao) return;
  // Segunda camada: mesmo sem poder virar código, um id fora do formato não
  // corresponde a empresa nenhuma. Ignorar o clique é melhor que seguir com lixo.
  if(el.dataset.id!==undefined && !idValido(el.dataset.id)){ console.warn('clique ignorado: id inválido'); return; }
  acao(el);
}
// `data-enter` roda a ação ao apertar Enter num campo; `data-forca` repinta o
// medidor de senha. Delegados pelo mesmo motivo dos cliques: nenhum handler
// inline volta ao markup gerado por string.
function despacharEnter(ev){
  if(ev.key!=='Enter') return;
  const el = ev.target.closest && ev.target.closest('[data-enter]');
  if(!el) return;
  const acao = ACOES_CLIQUE[el.dataset.enter];
  if(acao){ ev.preventDefault(); acao(el); }
}
function despacharForca(ev){
  const el = ev.target;
  if(el && el.dataset && el.dataset.forca) pintarForca(el);
}
/* 15 — máscara na digitação (src/data/mascaras.js). Escuta na CAPTURA do document: roda antes do
   oninput do próprio campo (drRecalc, markDirty), que então já lê o valor mascarado. */
function aplicarMascara(ev){
  const el=ev.target; if(!el||el.tagName!=='INPUT'||!el.dataset) return;
  const tipo=(el.dataset.money||el.dataset.mask==='moeda')?'moeda':el.dataset.mask; if(!tipo) return;
  const v=el.value;
  const novo=tipo==='moeda'?(ev.inputType==='insertFromPaste'?(moedaDeTextoColado(v)||mascaraMoeda(v)):mascaraMoeda(v)):tipo==='data'?mascaraData(v):tipo==='comp'?mascaraCompetencia(v):v;
  if(novo!==v){ el.value=novo; try{ el.setSelectionRange(novo.length,novo.length); }catch{ /* tipo de campo sem seleção */ } }
}
function instalarDelegacao(){
  document.body.addEventListener('click', despachar);
  document.body.addEventListener('keydown', despacharEnter);
  document.body.addEventListener('input', despacharForca);
  document.addEventListener('input', aplicarMascara, true);   // 15 — captura: antes do oninput do campo
  document.addEventListener('keydown', (ev)=>{ if(ev.key==='Escape') fecharNav(); });
}

/* ============================ CÁLCULOS ============================ */
function calc(l, meta){
  meta=(meta==null?0.5:meta);
  const receitas=Number(l.receitas)||0;
  let totalDesp=0; CUSTOS.forEach(([k])=>totalDesp+=Number(l[k])||0);
  const lucro=receitas-totalDesp;
  const aliquota= receitas>0 ? (Number(l.simples)||0)/receitas : 0;
  const pctCompras= receitas>0 ? (Number(l.compras)||0)/receitas : 0;
  const difPct= meta - pctCompras;
  const difRs= receitas*meta - (Number(l.compras)||0);
  const recomendacao= difRs>0 ? 'COMPRAR' : 'VENDER';
  const analise= lucro>0 ? 'LUCRO FISCAL' : 'PREJUÍZO FISCAL';
  const aliquotaSuspeita = (Number(l.simples)||0)>0 && receitas>0 && aliquota>0.33; // teto real do Simples ~33%
  return {receitas,totalDesp,lucro,aliquota,pctCompras,difPct,difRs,recomendacao,analise,aliquotaSuspeita};
}
function yearRows(e,ano){ const a=[]; for(let m=0;m<12;m++)a.push(calc(getLancRO(e,ano,m),e.metaComprasPct)); return a; }
function sum(arr){ return arr.reduce((a,b)=>a+(Number(b)||0),0); }

/* ============================ SVG CHARTS ============================ */
function niceMax(v){ if(v<=0)return 1; const p=Math.pow(10,Math.floor(Math.log10(v))); const n=v/p; let m; if(n<=1)m=1;else if(n<=2)m=2;else if(n<=2.5)m=2.5;else if(n<=5)m=5;else m=10; return m*p; }
function svgBarChart(labels, series, fmt){
  // series: [{name,data,color}] ; grouped vertical bars (supports negatives)
  const W=520,H=290,padL=52,padR=14,padT=16,padB=52;
  const pw=W-padL-padR, ph=H-padT-padB;
  const all=series.flatMap(s=>s.data.map(Number));
  let maxV=Math.max(0,...all), minV=Math.min(0,...all);
  maxV=niceMax(maxV||1); minV=minV<0?-niceMax(-minV):0;
  const range=(maxV-minV)||1;
  const Y=v=>padT+ph*(1-(v-minV)/range);
  const n=labels.length, gw=pw/n, gap=gw*0.16, iw=gw-gap*2, bw=iw/series.length;
  let g='';
  for(let t=0;t<=4;t++){ const val=minV+range*t/4; const y=Y(val); g+=`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="#e8edf3"/><text x="${padL-6}" y="${y+3}" text-anchor="end" font-size="9" fill="#8a97a8">${fmt==='pct'?(val*100).toFixed(0)+'%':fmtK(val)}</text>`; }
  const y0=Y(0);
  labels.forEach((lb,i)=>{
    const gx=padL+i*gw+gap;
    series.forEach((s,si)=>{
      const v=Number(s.data[i])||0; const yv=Y(v); const x=gx+si*bw;
      const top=Math.min(yv,y0), hh=Math.abs(yv-y0);
      g+=`<rect x="${x+1}" y="${top}" width="${bw-2}" height="${Math.max(0,hh)}" fill="${s.color}" rx="1.5"><title>${esc(lb)} · ${esc(s.name)}: ${fmt==='pct'?fmtPct(v):fmtBRL(v)}</title></rect>`;
    });
    g+=`<text x="${padL+i*gw+gw/2}" y="${H-padB+15}" text-anchor="middle" font-size="9" fill="#6b7a8d">${esc(lb)}</text>`;
  });
  g+=`<line x1="${padL}" y1="${y0}" x2="${W-padR}" y2="${y0}" stroke="#b9c4d1"/>`;
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${g}</svg></div>`+legend(series);
}
function svgLineChart(labels, data, color, fmt){
  const W=520,H=290,padL=52,padR=14,padT=16,padB=52;
  const pw=W-padL-padR, ph=H-padT-padB;
  const dd=data.map(Number);
  let maxV=Math.max(0,...dd), minV=Math.min(0,...dd);
  maxV=niceMax(maxV||1); minV=minV<0?-niceMax(-minV):0;
  const range=(maxV-minV)||1;
  const Y=v=>padT+ph*(1-(v-minV)/range);
  const n=labels.length, step=pw/Math.max(1,n-1);
  let g='';
  for(let t=0;t<=4;t++){ const val=minV+range*t/4; const y=Y(val); g+=`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="#e8edf3"/><text x="${padL-6}" y="${y+3}" text-anchor="end" font-size="9" fill="#8a97a8">${fmt==='pct'?(val*100).toFixed(0)+'%':fmtK(val)}</text>`; }
  const pts=dd.map((v,i)=>[padL+i*step,Y(v)]);
  g+=`<polyline fill="none" stroke="${color}" stroke-width="2.5" points="${pts.map(p=>p.join(',')).join(' ')}"/>`;
  pts.forEach((p,i)=>{ g+=`<circle cx="${p[0]}" cy="${p[1]}" r="3.2" fill="#fff" stroke="${color}" stroke-width="2"><title>${esc(labels[i])}: ${fmt==='pct'?fmtPct(dd[i]):fmtBRL(dd[i])}</title></circle>`; g+=`<text x="${p[0]}" y="${H-padB+15}" text-anchor="middle" font-size="9" fill="#6b7a8d">${esc(labels[i])}</text>`; });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${g}</svg></div>`;
}
function svgPieChart(items, fmt){
  // items: [{label,value}]
  const W=520,H=280, cx=150,cy=140,r=104;
  const tot=items.reduce((a,b)=>a+Math.abs(Number(b.value)||0),0)||1;
  let ang=-Math.PI/2, g='';
  g+=`<ellipse cx="${cx}" cy="${cy+r*0.16}" rx="${r}" ry="${r*0.5}" fill="#000" opacity="0.06"/>`;
  items.forEach((it,i)=>{
    const val=Math.abs(Number(it.value)||0); const frac=val/tot; const a2=ang+frac*2*Math.PI; const col=CC[i%CC.length];
    if(frac>=0.9999){ g+=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" stroke="#fff" stroke-width="2"/>`; }
    else if(frac>0){ const x1=cx+r*Math.cos(ang),y1=cy+r*Math.sin(ang),x2=cx+r*Math.cos(a2),y2=cy+r*Math.sin(a2),large=frac>0.5?1:0;
      g+=`<path d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 ${large} 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${col}" stroke="#fff" stroke-width="2"><title>${esc(it.label)}: ${fmt==='pct'?fmtPct(it.value):fmtBRL(it.value)}</title></path>`;
      if(frac>0.05){ const mid=(ang+a2)/2, lx=cx+r*0.62*Math.cos(mid), ly=cy+r*0.62*Math.sin(mid); g+=`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${(frac*100).toFixed(0)}%</text>`; } }
    ang=a2;
  });
  // legend at right
  let ly=54; items.forEach((it,i)=>{ const col=CC[i%CC.length]; const v=fmt==='pct'?fmtPct(it.value):fmtBRL(it.value); g+=`<rect x="300" y="${ly}" width="12" height="12" rx="2" fill="${col}"/><text x="318" y="${ly+10}" font-size="11" fill="#33475b" font-weight="600">${esc(it.label)}</text><text x="318" y="${ly+24}" font-size="10.5" fill="#6b7a8d">${v}</text>`; ly+=42; });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${g}</svg></div>`;
}
function legend(series){ return `<div class="legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`; }
function chartCard(title, svg){ return `<div class="card"><div class="body"><div class="chartttl">${title}</div>${svg}</div></div>`; }

/* ============================ EMP LIST ============================ */
function renderEmpList(){ renderSideNav(); }
/* ---------- NAV / ROTEAMENTO ---------- */
const TABS=[{v:'painel',lab:'Painel do mês'},{v:'anual',lab:'Painel anual'},{v:'lancamento',lab:'Lançamento'},{v:'historico',lab:'Histórico'},{v:'pdf',lab:'Importar PDF'},{v:'cadastro',lab:'Cadastro'}];
const NAVDEF=[
  {t:'Cadastros', items:[{n:'cad-empresas',ic:'🏢',lab:'Empresas'}]},
  {t:'Diagnósticos', items:[{n:'diag-real',ic:'🏛️',lab:'Lucro Real'},{n:'diag-presumido',ic:'📈',lab:'Lucro Presumido'},{n:'diag-simples',ic:'📊',lab:'Simples Nacional'}]},
  {t:'Gestão', items:[{n:'gestao',ic:'✅',lab:'Gestão de Fechamento'},{n:'auditoria',ic:'🧾',lab:'Auditoria de Fechamento'}]},
];
function toggleNavGroup(t){ state.navOpen[t]=!state.navOpen[t]; renderSideNav(); }
/* ---------- GAVETA DO CELULAR ----------
   Estado de tela, não de aplicação: vive numa classe no <body>, não entra em
   `state` e não vai para backup nenhum. Acima de 820px a classe fica sem
   efeito — todas as regras que a leem estão dentro do @media, então não há
   o que limpar quando o aparelho gira ou a janela cresce. */
function abrirNav(){
  document.body.classList.add('navopen');
  const b=$('#navToggle'); if(b) b.setAttribute('aria-expanded','true');
}
function fecharNav(){
  document.body.classList.remove('navopen');
  const b=$('#navToggle'); if(b) b.setAttribute('aria-expanded','false');
}
function alternarNav(){ document.body.classList.contains('navopen') ? fecharNav() : abrirNav(); }
// FASE 04 — o grupo Administração é acrescentado à definição, não injetado por
// override. `navPermitido` filtra item a item; hoje só 'usuarios' é restrito.
function navGrupos(){
  const grupos=NAVDEF.map(g=>({t:g.t, items:g.items.filter(it=>navPermitido(it.n))})).filter(g=>g.items.length);
  // FASE 07 — a migração é ato de admin e roda uma vez. Fica em Administração,
  // ao lado de Usuários, e some da barra para quem não é admin.
  if(navPermitido('usuarios'))
    grupos.push({t:'Administração', items:[
      {n:'usuarios',ic:'👥',lab:'Usuários'},
      {n:'importar',ic:'📥',lab:'Importar backup'},
    ]});
  return grupos;
}
function renderSideNav(){ const el=$('#navmenu'); if(!el)return; el.innerHTML=navGrupos().map(g=>{ const open=state.navOpen[g.t]!==false; return `<div class="navgroup"><div class="navtitle" onclick="toggleNavGroup('${g.t}')"><span class="caret">${open?'▾':'▸'}</span> ${g.t}</div>${open?g.items.map(it=>`<button class="navitem ${state.nav===it.n?'active':''}" onclick="goNav('${it.n}')"><span class="ic">${it.ic}</span>${it.lab}</button>`).join(''):''}</div>`; }).join(''); }
function goNav(n){ comAvisoDeSaida(()=>{ fecharNav(); state.nav=n; state.empId=null; state.diagBusca=''; renderSideNav(); renderTop(); render(); }); }
async function pdfText(f){ const buf=await f.arrayBuffer(); const pdf=await pdfjsLib.getDocument({data:buf}).promise; let t=''; for(let p=1;p<=pdf.numPages;p++){ const pg=await pdf.getPage(p); const c=await pg.getTextContent(); t+=c.items.map(i=>i.str).join(' ')+'\n'; } return t; }
function regimeDaNav(){ return regimeDaNavId(state.nav); }   // 13.A: 'simples' | 'presumido' | 'real'
function abrirDiag(id){ comAvisoDeSaida(()=>{ state.empId=id; state.view='painel'; descartarRascunho(); renderTop(); render(); }); }
function abrirCadastro(id){ comAvisoDeSaida(()=>{ state.empId=id; descartarRascunho(); renderTop(); render(); }); }
function voltarLista(){ comAvisoDeSaida(()=>{ state.empId=null; descartarRascunho(); renderTop(); render(); }); }
function setView(v){ comAvisoDeSaida(()=>{ state.view=v; renderTop(); render(); }); }
function setTop(e){ renderTop(); }
function renderTop(){
  const tabs=$('#tabs'), e=getEmp();
  if(state.nav&&state.nav.indexOf('diag')===0 && e){
    $('#tbTitle').textContent=e.razaoSocial||'(sem nome)';
    $('#tbSub').textContent=(e.codigo?('Cód. '+e.codigo+' · '):'')+(e.cnpj||'sem CNPJ')+(e.regimeFiscal?' · '+e.regimeFiscal:'');
    tabs.style.display='flex';
    const dem=regimeDaNav()!=='simples';
    if(dem && state.view==='historico') state.view='anual'; // Lucro Presumido/Real não têm aba Histórico (era igual ao Dashboard anual)
    const tabsView=dem?TABS.filter(t=>t.v!=='historico'):TABS;
    tabs.innerHTML=tabsView.map(t=>`<button class="tab ${state.view===t.v?'active':''}" onclick="setView('${t.v}')">${t.lab}</button>`).join('')+`<button class="tab" style="color:var(--muted)" onclick="voltarLista()">✕ Trocar empresa</button>`;
  }else{
    tabs.style.display='none';
    const map={'cad-empresas':['Cadastros › Empresas','Gerencie o cadastro das empresas'],'diag-simples':['Diagnósticos › Simples Nacional','Escolha uma empresa para analisar'],'diag-presumido':['Diagnósticos › Lucro Presumido','Escolha uma empresa para analisar'],'diag-real':['Diagnósticos › Lucro Real','Escolha uma empresa para analisar'],'gestao':['Gestão de Fechamento','Status de fechamento por empresa e competência'],'auditoria':['Gestão › Auditoria de Fechamento','Quem fechou, quando, e por que reabriu'],'usuarios':['Administração › Usuários','Quem tem acesso ao sistema'],'importar':['Administração › Importar backup','Traz o histórico da versão local para o servidor']};
    const m=map[state.nav]||['Diagnóstico Conceito',''];
    $('#tbTitle').textContent=m[0]; $('#tbSub').textContent=m[1];
  }
}
function render(){
  const c=$('#content');
  // FASE 04 — antes de qualquer coisa. Forçar state.nav='usuarios' pelo console
  // sem ser admin cai no `if(!can('usuarios'))` e não renderiza a tela.
  if(state.nav==='usuarios'){
    if(!can('usuarios')){ state.nav='cad-empresas'; renderSideNav(); renderTop(); }
    else { c.innerHTML=viewUsuarios(); return; }
  }
  // FASE 07 — mesma trava da tela de usuários: forçar state.nav='importar'
  // pelo console sem ser admin não renderiza nada. Quem decide de verdade é
  // a verificação de papel dentro de `importar_backup()`.
  if(state.nav==='importar'){
    if(!can('usuarios')){ state.nav='cad-empresas'; renderSideNav(); renderTop(); }
    else { c.innerHTML=viewImportacao(); initImportacao(); return; }
  }
  // 2.5: empId órfão volta para a lista com aviso, em vez de estourar TypeError
  // dentro de viewPainel/viewAnual/viewCadastro e deixar a tela em branco.
  if(!empresaAtualValida()){ renderTop(); toast('A empresa selecionada não existe mais — voltando à lista.','err'); c.innerHTML=viewEmpresas(); return; }
  if(state.nav==='cad-empresas'){ c.innerHTML = state.empId ? viewCadastro() : viewEmpresas(); if(state.empId)initCadPdf(); return; }
  if(state.nav==='gestao'){ c.innerHTML=viewGestao(); return; }
  // 6.4 — a tela desenha o esqueleto e a trilha chega depois: a consulta é
  // ao servidor, e render() é síncrono desde sempre.
  if(state.nav==='auditoria'){ c.innerHTML=viewAuditoria(); carregarAuditoria(); return; }
  if(state.nav&&state.nav.indexOf('diag')===0){
    if(!state.empId){ c.innerHTML=viewDiagHome(); return; }
    const mapS={painel:viewPainel,anual:viewAnual,lancamento:viewLancamento,historico:viewHistorico,pdf:viewPDF,cadastro:viewCadastro};
    const mapD={painel:viewDemaisPainel,anual:viewDemaisHistorico,lancamento:viewDemaisLancamento,historico:viewDemaisHistorico,pdf:viewPDF,cadastro:viewCadastro};
    const map=(regimeDaNav()!=='simples')?mapD:mapS;
    const fn=map[state.view]||map.painel;
    c.innerHTML=fn(); if(state.view==='pdf')initDrop(); if(state.view==='cadastro')initCadPdf(); return;
  }
  c.innerHTML=viewEmpresas();
}
// FASE 04 · 4.6 — `setUsuario` foi REMOVIDA. O nome de quem fecha o mês deixou
// de ser um <input> livre e passou a ser a identidade autenticada.

/* ---------- CADASTROS › EMPRESAS ---------- */
function empresasFiltradas(){
  const f=state.filtro;
  return db.empresas.filter(e=>{
    if(f.nome && !((e.razaoSocial||'').toLowerCase().includes(f.nome.toLowerCase())||(e.cnpj||'').includes(f.nome)))return false;
    if(f.codigo && !String(e.codigo||'').toLowerCase().includes(f.codigo.toLowerCase()))return false;
    if(f.resp && (e.responsavel||'')!==f.resp)return false;
    if(f.ativo==='1' && e.ativo===false)return false;
    if(f.ativo==='0' && e.ativo!==false)return false;
    return true;
  }).sort((a,b)=>String(a.codigo||'zzz').localeCompare(String(b.codigo||'zzz'),'pt',{numeric:true}));
}
function responsaveis(){ return [...new Set(db.empresas.map(e=>e.responsavel).filter(Boolean))].sort(); }
function setFiltro(k,v){
  // render() recria a tela inteira, e o campo de busca junto: sem devolver o foco e o cursor, cada letra digitada tirava o usuário do campo
  const a=document.activeElement, digitando=!!(a&&a.dataset&&a.dataset.filtro===k), pos=digitando?a.selectionStart:null;
  state.filtro[k]=v; render();
  if(digitando){ const i=document.querySelector('[data-filtro="'+k+'"]'); if(i){ i.focus(); try{ i.setSelectionRange(pos,pos); }catch{ /* tipo de campo sem seleção */ } } }
}
function viewEmpresas(){
  const list=empresasFiltradas(); const resps=responsaveis(); const f=state.filtro;
  const base=db.empresas.filter(e=>{
    if(f.nome && !((e.razaoSocial||'').toLowerCase().includes(f.nome.toLowerCase())||(e.cnpj||'').includes(f.nome)))return false;
    if(f.codigo && !String(e.codigo||'').toLowerCase().includes(f.codigo.toLowerCase()))return false;
    if(f.resp && (e.responsavel||'')!==f.resp)return false;
    return true;
  });
  const nAtiv=base.filter(e=>e.ativo!==false).length, nInat=base.filter(e=>e.ativo===false).length, nTot=base.length;
  return `<div class="toolbar">
    <div class="field grow"><label>Buscar (nome ou CNPJ)</label><div class="search-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg><input value="${esc(state.filtro.nome)}" data-filtro="nome" oninput="setFiltro('nome',this.value)" placeholder="Buscar empresa..."></div></div>
    <div class="field"><label>Código</label><input value="${esc(state.filtro.codigo)}" data-filtro="codigo" oninput="setFiltro('codigo',this.value)" placeholder="Cód." style="width:110px"></div>
    <div class="field"><label>Responsável</label><select onchange="setFiltro('resp',this.value)"><option value="">Todos</option>${resps.map(r=>`<option ${state.filtro.resp===r?'selected':''}>${esc(r)}</option>`).join('')}</select></div>
    <div class="acts"><button class="btn" onclick="newEmpresa()">+ Nova</button><button class="btn out" onclick="newEmpresaPDF()">📄 Via PDF</button><button class="btn out" onclick="newEmpresaCNPJ()">🔎 Por CNPJ</button></div>
  </div>
  <div class="chips">
    <div class="chip ${!f.ativo?'active':''}" onclick="setFiltro('ativo','')">Todas <span class="n">${nTot}</span></div>
    <div class="chip c-green ${f.ativo==='1'?'active':''}" onclick="setFiltro('ativo','1')">Ativas <span class="n">${nAtiv}</span></div>
    <div class="chip c-gray ${f.ativo==='0'?'active':''}" onclick="setFiltro('ativo','0')">Inativas <span class="n">${nInat}</span></div>
  </div>
  <div class="scroll"><table class="tbl"><thead><tr><th>Código</th><th>Empresa</th><th>CNPJ</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.length?list.map(e=>{ const at=e.ativo!==false; return `<tr class="clik" data-act="abrirCadastro" data-id="${esc(e.id)}">
      <td style="font-weight:700">${esc(e.codigo||'—')}</td>
      <td style="text-align:left"><div style="font-weight:600">${esc(e.razaoSocial||'(sem nome)')}</div><div style="font-size:11px;color:var(--muted)">${esc(e.regimeFiscal||'')}${e.responsavel?(' · '+esc(e.responsavel)):''}</div></td>
      <td>${esc(e.cnpj||'—')}</td>
      <td><span class="statusbadge ${at?'st-fechado':'st-vazio'}">${at?'Ativo':'Inativo'}</span></td>
      <td style="text-align:center"><button class="btn out sm" data-act="abrirCadastro" data-id="${esc(e.id)}">✎ Ver cadastro</button> <button class="btn sm" data-act="irParaDiag" data-id="${esc(e.id)}">📊 Diagnóstico</button></td>
    </tr>`;}).join(''):`<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:24px">Nenhuma empresa. Clique em <b>+ Nova</b>, <b>Via PDF</b> ou <b>Por CNPJ</b>.</td></tr>`}
  </tbody></table></div>`;
}

/* ---------- DIAGNÓSTICOS › HOME (seletor de empresa) ---------- */
function setDiagBusca(v){ state.diagBusca=v; const box=document.getElementById('diagList'); if(box)box.innerHTML=diagListHTML(); }
function diagListHTML(){
  const reg=regimeDaNav(); const q=(state.diagBusca||'').toLowerCase();
  const list=db.empresas.filter(e=> regimeDaEmpresa(e)===reg ).filter(e=>e.razaoSocial)
    .filter(e=>!q || (e.razaoSocial||'').toLowerCase().includes(q) || (e.cnpj||'').includes(q) || String(e.codigo||'').toLowerCase().includes(q))
    .sort((a,b)=>String(a.codigo||'zzz').localeCompare(String(b.codigo||'zzz'),'pt',{numeric:true}));
  if(!list.length)return `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:24px">${db.empresas.length?'Nenhuma empresa encontrada para "'+esc(state.diagBusca)+'".':('Nenhuma empresa no '+REGIME_NOME[reg]+'. Cadastre em Cadastros › Empresas.')}</td></tr>`;
  return list.map(e=>`<tr class="clik" data-act="abrirDiag" data-id="${esc(e.id)}">
    <td style="font-weight:700">${esc(e.codigo||'—')}</td>
    <td style="text-align:left">${esc(e.razaoSocial)}</td>
    <td>${esc(e.cnpj||'—')}</td>
    <td style="text-align:left">${esc(e.responsavel||'—')}</td>
  </tr>`).join('');
}
function viewDiagHome(){
  const reg=regimeDaNav();
  return `<div class="card"><div class="head"><h3>${REGIME_NOME[reg]} — selecione a empresa</h3></div><div class="body">
    <div class="field" style="max-width:420px;margin-bottom:14px"><label>Filtrar empresa (nome, CNPJ ou código)</label><div class="search-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg><input value="${esc(state.diagBusca)}" oninput="setDiagBusca(this.value)" placeholder="Buscar empresa..." autofocus></div></div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Código</th><th>Empresa</th><th>CNPJ</th><th>Responsável</th></tr></thead><tbody id="diagList">${diagListHTML()}</tbody></table></div>
  </div></div>`;
}

/* ============================ DEMAIS REGIMES (Lucro Presumido/Real) ============================ */
const DR_CUSTOS=[['compras','COMPRAS'],['iss','ISS'],['icms','ICMS'],['ipi','IPI'],['cofins','COFINS'],['pis','PIS'],['csll','CSLL'],['irpj','IRPJ'],['fopag','FOPAG'],['fgts','FGTS'],['proLabore','PRÓ-LABORE'],['inssPatronal','INSS PATRONAL'],['aluguel','ALUGUEL'],['distribuicaoLucros','DISTRIBUIÇÃO DE LUCROS'],['outrasDespesas2','OUTRAS DESPESAS 2'],['outrasDespesas3','OUTRAS DESPESAS 3']];
const DR_IMP_KEYS={'PIS':'pis','COFINS':'cofins','IRPJ':'irpj','IR':'irpj','CSLL':'csll','IPI':'ipi','ICMS':'icms','ISS':'iss'};
function drGetLanc(e,a,m){ if(!e.lancamentos)e.lancamentos={}; const k=keyMes(a,m); if(!e.lancamentos[k])e.lancamentos[k]={}; return e.lancamentos[k]; }
// 5.8 (R2): a apuração de ICMS deixou de morar aqui. A REGRA está inteira em
// src/data/icms.js, como função pura, com teste de regressão contra esta
// versão em test/unit/icms.test.js — as quatro condições (propaga só de mês
// fechado, projeta uma competência à frente, implantação semeia a primeira,
// atravessa o ano) são as mesmas, número por número.
//
// O que mudou é o EFEITO: escrever os derivados em memória para a tela ler é
// uma operação nomeada, e o mapper os descarta na gravação. Antes, renderizar
// gravava — `drCalcComp`, `viewDemaisHistorico` e `viewDemaisLancamento`
// chamavam isto durante o render, e o "Salvar" era decorativo.
function recalcSaldoICMS(e, ano){ aplicarApuracaoICMSEmMemoria(e, ano); }
/* --------- 6.1: competência fechada usa o snapshot, aberta usa a vigente ---------
 * Os 7 impostos de Demais Regimes NÃO são persistidos: `drCalc` os recalcula
 * a partir da carga tributária e da tabela de alíquotas. Enquanto essa tabela
 * era sempre "a que vale hoje", alterar uma alíquota mudava o DRE de todo mês
 * já fechado — sem trilha, sem aviso e sem como reproduzir o número antigo.
 *
 * `fechar_competencia()` congela as alíquotas vigentes em `tributos_snapshot`.
 * A partir daqui a origem do número é explícita.
 *
 * A REGRA está em src/data/fechamento.js, pura e testada. O que fica aqui é
 * só de onde vem a tabela vigente — que é `db`, e é justamente o que
 * impediria a regra de ser testada fora do navegador. */
function tributosDoLancamento(l){
  return aliquotasDoLancamento(l, (db.config&&db.config.impostos)||[]);
}
/* Fechado ANTES da fase 06: não há o que congelar retroativamente sem
 * inventar história. O número é recalculado pela tabela vigente e a tela
 * DIZ isso — ver docs/10-debitos-conhecidos.md, decisão pendente do contador. */
function semSnapshot(l){ return fechadoSemSnapshot(l); }
/* Uma frase dizendo de onde saiu cada número. É o que separa "o DRE mudou"
 * de "o DRE mudou e ninguém sabe por quê". */
function origemAliquotas(l){
  const f=l&&l.fechamento;
  if(f&&f.fechado&&Array.isArray(l._snapshot)&&l._snapshot.length)
    return 'Alíquotas <b>congeladas no fechamento</b> de '+esc(fmtDT(f.em))+' — alterar a tabela hoje não muda este mês.';
  if(semSnapshot(l))
    return '<b>⚠️ Sem snapshot:</b> mês fechado antes do registro de alíquotas. Os valores acima usam a tabela <b>vigente hoje</b> e podem não ser os do fechamento original.';
  return 'Alíquotas da <b>tabela vigente</b>. Elas serão congeladas quando a competência for fechada.';
}
function drCalc(e,l,ano,mes){
  const receita=Number(l.receita)||0;
  // Apuração de ICMS (painel, cadeia de saldo e DRE). No Presumido o ICMS do total vem do Resumo dos Impostos (14)
  const creditoICMSmes=Number(l.creditoICMSmes)||0, creditoIcmsRemDevol=Number(l.creditoIcmsRemDevol)||0;
  const icmsDebito=Number(l.icmsDebito)||0, icmsDebitoRemessas=Number(l.icmsDebitoRemessas)||0;
  const outrosCreditosICMS=Number(l.outrosCreditosICMS)||0, outrosDebitosICMS=Number(l.outrosDebitosICMS)||0;   // ajustes manuais (fora do acumulador)
  const creditoICMStotal=creditoICMSmes+creditoIcmsRemDevol+outrosCreditosICMS;    // crédito TOTAL de ICMS do mês
  const icmsDebitoTotal=icmsDebito+icmsDebitoRemessas+outrosDebitosICMS;           // débito TOTAL de ICMS do mês
  const icmsSaldoAnt=(l.icmsSaldoAnt!=null?Number(l.icmsSaldoAnt):Number(l.icmsSaldoInicial))||0;
  const saldoICMS=icmsSaldoAnt+creditoICMStotal-icmsDebitoTotal;     // saldo ant. + créditos − débitos
  const creditoICMS=saldoICMS>0?saldoICMS:0;                          // 13.B: ICMS a transportar nunca é negativo
  const icmsRecolher=saldoICMS<0?-saldoICMS:0;                         // 13.B: o que falta é ICMS a recolher do mês
  // 14 — Lucro Presumido: impostos do Resumo dos Impostos importado (src/data/resumo-impostos.js). Lucro Real: pela carga digitada, como sempre.
  const presumido=isPresumido(e);
  let carga=presumido?null:(Number(l.cargaTributaria)||0);
  const impCalc=presumido?{linhas:[],total:0,base:0,somaAliq:0}:impostosCalc(receita, carga, tributosDoLancamento(l));
  const impMap=presumido?valoresDoResumo(l):{}; impCalc.linhas.forEach(x=>{ const k=DR_IMP_KEYS[x.nome.toUpperCase()]; if(k)impMap[k]=x.valor; });
  const val=k=>{ const m=Number(l[k]); if(m)return m; return impMap[k]||0; };
  const iss=val('iss'),icms=val('icms'),ipi=val('ipi'),cofins=val('cofins'),pis=val('pis'),csll=val('csll'),irpj=val('irpj');
  const totalImpostos=iss+icms+ipi+cofins+pis+csll+irpj;
  const folha=(Number(l.fopag)||0)+(Number(l.fgts)||0)+(Number(l.proLabore)||0)+(Number(l.inssPatronal)||0);
  const outras=(Number(l.aluguel)||0)+(Number(l.distribuicaoLucros)||0)+(Number(l.outrasDespesas2)||0)+(Number(l.outrasDespesas3)||0);
  const compras=Number(l.compras)||0;
  const totalDespesas=compras+totalImpostos+folha+outras;
  const lucro=receita-totalDespesas;
  const aliqEfetiva= receita>0 ? totalImpostos/receita : 0;
  if(presumido) carga=aliqEfetiva;   // 13.D — no Presumido a carga é calculada (impostos ÷ faturamento), não digitada
  // 15 — PIS, COFINS e IPI ficam só na matriz, com as filiais já somadas pelo PDF (só o ICMS é por estabelecimento)
  const creditoPIS=Number(l.creditoPIS)||0, creditoCOFINS=Number(l.creditoCOFINS)||0, creditoIPI=Number(l.creditoIPI)||0;
  const cbs=creditoPIS+creditoCOFINS;
  const aluguel=Number(l.aluguel)||0, distribuicaoLucros=Number(l.distribuicaoLucros)||0, outrasDespesas2=Number(l.outrasDespesas2)||0, outrasDespesas3=Number(l.outrasDespesas3)||0;
  return {receita,vendas:receita,carga,impCalc,iss,icms,ipi,cofins,pis,csll,irpj,totalImpostos,folha,outras,aluguel,distribuicaoLucros,outrasDespesas2,outrasDespesas3,compras,totalDespesas,lucro,aliqEfetiva,creditoICMS,icmsRecolher,creditoICMSmes,creditoIcmsRemDevol,creditoICMStotal,outrosCreditosICMS,outrosDebitosICMS,icmsDebito,icmsDebitoRemessas,icmsDebitoTotal,icmsSaldoAnt,temApurICMS:!!l.temApurICMS,creditoPIS,creditoCOFINS,creditoIPI,cbs,base:impCalc.base};
}
// Agrega mês OU trimestre (soma dos 3 meses)
function drCalcComp(e,ano,comp){
  recalcSaldoICMS(e,ano);
  const months=compMonths(comp); const parts=months.map(m=>drCalc(e,drGetLanc(e,ano,m),ano,m));
  if(parts.length===1) return parts[0];
  const keys=['receita','vendas','iss','icms','ipi','cofins','pis','csll','irpj','totalImpostos','folha','outras','aluguel','distribuicaoLucros','outrasDespesas2','outrasDespesas3','compras','totalDespesas','lucro','creditoICMSmes','creditoIcmsRemDevol','creditoICMStotal','outrosCreditosICMS','outrosDebitosICMS','icmsDebito','icmsDebitoRemessas','icmsDebitoTotal','icmsRecolher','creditoPIS','creditoCOFINS','creditoIPI','cbs','base'];
  const agg={carga:null}; keys.forEach(k=>agg[k]=parts.reduce((a,p)=>a+(p[k]||0),0));
  agg.icmsSaldoAnt=parts[0].icmsSaldoAnt||0;                       // saldo anterior = do 1º mês do período
  agg.creditoICMS=parts[parts.length-1].creditoICMS;              // ICMS a transportar = saldo do último mês (saldo credor, não soma)
  agg.aliqEfetiva= agg.receita>0 ? agg.totalImpostos/agg.receita : 0;
  // 6.1 — a lista de linhas do trimestre segue a origem do 1º mês: se ele
  // está fechado, é o snapshot dele que nomeia e pondera os impostos.
  const imps=tributosDoLancamento(drGetLanc(e,ano,months[0])); const linMap={}; parts.forEach(p=>p.impCalc.linhas.forEach(x=>linMap[x.nome]=(linMap[x.nome]||0)+x.valor));
  agg.impCalc={ linhas: imps.map(im=>({nome:im.nome,aliquota:im.aliquota,valor:linMap[im.nome]||0})), total:agg.totalImpostos, base:agg.base, somaAliq:imps.reduce((a,b)=>a+(b.aliquota||0),0) };
  return agg;
}
const DR_IMPOSTOS7=[['iss','ISS'],['icms','ICMS'],['ipi','IPI'],['cofins','COFINS'],['pis','PIS'],['csll','CSLL'],['irpj','IRPJ']];
function dr7(r){ return DR_IMPOSTOS7.map(([k,lab])=>({nome:lab,valor:r[k]||0})); }
function drCompSelector(){
  const anos=[]; const y=new Date().getFullYear(); for(let a=y+1;a>=y-6;a--)anos.push(a);
  const opts=[]; for(let m=0;m<12;m++){ opts.push(['m'+m,MESES[m]]); if(m%3===2){ const t='t'+(m/3+1|0); opts.push([t,TRI_LABEL[t]]); } }
  return `<div class="rowsplit"><div class="field"><label>Ano</label><select onchange="setAno(this.value)">${anos.map(a=>`<option ${a===state.ano?'selected':''}>${a}</option>`).join('')}</select></div>
    <div class="field"><label>Competência</label><select onchange="setComp(this.value)">${opts.map(([v,lab])=>`<option value="${v}" ${state.comp===v?'selected':''} ${compIsTri(v)?'style="font-weight:700"':''}>${lab}</option>`).join('')}</select></div></div>`;
}
function drFechamentoBar(e){
  const comp=state.comp, tri=compIsTri(comp), fechado=compFechado(e,state.ano,comp);
  const st = fechado?'FECHADO':(tri?'AGUARDANDO OS 3 MESES':'ABERTO');
  const l=tri?null:drGetLanc(e,state.ano,compMonths(comp)[0]);
  // 6.1 — quem fecha precisa enxergar de onde vêm os 7 impostos daquele mês.
  const marca = isPresumido(e) ? '' : l&&semSnapshot(l)   // 13.D: o Presumido não usa a tabela de alíquotas
    ? `<span class="badge prej" title="Mês fechado antes do registro de alíquotas; os impostos usam a tabela vigente hoje">sem snapshot</span>`
    : (l&&l.fechamento&&l.fechamento.fechado
        ? `<span class="badge" title="Alíquotas congeladas no fechamento">alíquotas congeladas</span>` : '');
  return `<div class="card" style="border-left:4px solid ${fechado?'var(--green)':'var(--amber)'}"><div class="body" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
    ${!tri?botaoFechamento(fechado,'toggleFechamentoComp()'):''}
    <div><div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;letter-spacing:.3px">Fechamento · ${compLabel(comp)}/${state.ano}</div>
      <div style="font-weight:800;font-size:13px;color:${fechado?'var(--green)':'var(--amber)'}">${st} ${marca}</div></div>
    <div style="margin-left:auto;display:flex;gap:8px">
      ${l&&l._id?`<button class="btn out sm" data-act="verLogFechamentoComp">Histórico</button>`:''}
      <button class="btn sm ${fechado?'':'btn-off'}" ${fechado?'':'disabled'} data-act="abrirDRE" data-id="${esc(e.id)}" title="${fechado?'Gerar DRE':'Feche o período para liberar o DRE'}">📄 Gerar DRE</button>
    </div>
  </div></div>`;
}
function toggleFechamentoComp(){
  const e=getEmp(); if(!e||compIsTri(state.comp))return;
  alternarFechamento(e, state.ano, compMonths(state.comp)[0]);
}
/* --------- 14: Lucro Presumido — tabela do Resumo dos Impostos ---------
 * A mesma do relatório do Domínio, importado na aba Importar PDF (a regra de
 * leitura está em src/data/resumo-impostos.js). O que entra no total é o
 * "Imposto a recolher"; o ajuste manual sobrescreve, como em drCalc. */
function drResumoImpostosTabela(e,l,mes){
  const ri=l.resumoImpostos||{}, man=k=>!!Number(l[k]), cel=x=>x==null?'':fmtNum(x);
  const tabela=(titulo,impostos,cols,dados)=>{
    const rec=k=>man(k)?Number(l[k]):(Number((dados[k]||{}).impostoRecolher)||0);
    const tot=c=>impostos.reduce((s,[k])=>s+(c==='impostoRecolher'?rec(k):(Number((dados[k]||{})[c])||0)),0);
    return `<div class="sechead">${titulo}</div><div class="scroll"><table class="tbl"><thead><tr><th style="text-align:left">Imposto</th>${cols.map(([,lab])=>`<th>${lab}</th>`).join('')}</tr></thead><tbody>
      ${impostos.map(([k,nome])=>`<tr><td style="text-align:left">${nome}${man(k)?' <span class="badge prej">manual</span>':''}</td>${cols.map(([c])=>`<td>${c==='impostoRecolher'?fmtNum(rec(k)):cel((dados[k]||{})[c])}</td>`).join('')}</tr>`).join('')}
      <tr class="total"><td style="text-align:left">Total competência</td>${cols.map(([c])=>`<td>${['impostoRecolher','impostoDiferido','saldoCredor'].indexOf(c)>=0?fmtNum(tot(c)):''}</td>`).join('')}</tr>
    </tbody></table></div>`; };
  const v=valoresDoResumo(l), receita=Number(l.receita)||0;
  const totalGeral=[...RESUMO_LANCADOS,...RESUMO_CALCULADOS].reduce((s,[k])=>s+(man(k)?Number(l[k]):v[k]),0);
  const apur=apuracaoComRascunho(e,state.ano)[mes]; const icmsRel=((ri.lancados||{}).icms||{}).impostoRecolher;
  // 16 — o Resumo é consolidado: compara com o ICMS a recolher da matriz somado ao de cada filial
  const filR=regimeSeparaFiliais(e)?(e.filiais||[]):[], empR=filR.length?empresaComRascunho(e,state.ano):null;
  const icmsApp=(apur.icmsRecolher||0)+filR.reduce((s,f)=>s+(Number(apurarICMSFilialEmpresa(empR,state.ano,f.cnpj)[mes].recolher)||0),0);
  const diverge=icmsRel!=null && Math.abs((Number(icmsRel)||0)-icmsApp)>0.01;
  return (ri.lancados||ri.calculados?'':`<div class="hint" style="border-left-color:#d97706;color:#92400e;background:#fffbeb">⚠️ Nenhum <b>Resumo dos Impostos</b> importado para este mês. Importe o PDF do Domínio na aba <b>Importar PDF</b>; até lá os impostos ficam zerados (ou com o ajuste manual).</div>`)
    +tabela('Resumo dos impostos lançados',RESUMO_LANCADOS,COLUNAS_LANCADOS,ri.lancados||{})
    +tabela('Resumo dos impostos calculados',RESUMO_CALCULADOS,COLUNAS_CALCULADOS,ri.calculados||{})
    +`<table class="tbl" style="margin-top:8px"><tbody><tr class="total"><td style="text-align:left">TOTAL GERAL (IMPOSTO A RECOLHER) · CARGA</td><td>${fmtPct(receita>0?totalGeral/receita:0)}</td><td>${fmtBRL(totalGeral)}</td></tr></tbody></table>`
    +(diverge?`<div class="hint" style="margin-top:10px;border-left-color:#d97706;color:#92400e;background:#fffbeb">⚠️ O ICMS a recolher do relatório (<b>${fmtBRL(icmsRel)}</b>) é diferente da apuração do app${filR.length?' (matriz + filiais)':''} (<b>${fmtBRL(icmsApp)}</b>). O total usa o do relatório; confira os créditos e débitos de ICMS abaixo.</div>`:'');
}
function drImpostosTabela(e,l){
  const impCalc=impostosCalc(Number(l.receita)||0, Number(l.cargaTributaria)||0, tributosDoLancamento(l));
  const rows=impCalc.linhas.map(x=>{ const k=DR_IMP_KEYS[(x.nome||'').toUpperCase()]; const man=k&&Number(l[k])>0; return {nome:x.nome, aliquota:x.aliquota, valor: man?Number(l[k]):x.valor, manual:!!man}; });
  const total=rows.reduce((a,b)=>a+b.valor,0);
  return `<table class="tbl"><thead><tr><th style="text-align:left">Imposto</th><th>Alíquota</th><th>Valor</th></tr></thead><tbody>
    ${rows.map(x=>`<tr><td style="text-align:left">${esc(x.nome)}${x.manual?' <span class="badge prej">manual</span>':''}</td><td>${fmtPct(x.aliquota)}</td><td>${fmtBRL(x.valor)}</td></tr>`).join('')}
    <tr class="total"><td style="text-align:left">TOTAL DE IMPOSTOS</td><td>${fmtPct(impCalc.somaAliq)}</td><td>${fmtBRL(total)}</td></tr>
  </tbody></table>
  <div class="hint" style="margin-top:10px">Pela carga: base = (Receita × % carga) ÷ Σ alíquotas = <b>${fmtBRL(impCalc.base)}</b>. Valores marcados <b>manual</b> foram sobrescritos.<br>${origemAliquotas(l)}</div>`;
}
const DR_CRED=[['creditoICMS','CRÉDITO DE ICMS'],['creditoPIS','CRÉDITO DE PIS'],['creditoCOFINS','CRÉDITO DE COFINS'],['creditoIPI','CRÉDITO DE IPI']];
function viewDemaisLancamento(){
  const e=getEmp();
  if(compIsTri(state.comp)){ const r=drCalcComp(e,state.ano,state.comp);
    return drCompSelector()+drFechamentoBar(e)+`<div class="hint">O <b>${compLabel(state.comp)}</b> é a <b>soma dos 3 meses</b> — os lançamentos são feitos nos meses individuais. Veja o consolidado abaixo ou gere o DRE do trimestre.</div>`+drResumoCard(r);
  }
  const mesAtual=compMonths(state.comp)[0];
  const l=lancParaTela(e,state.ano,mesAtual);
  const apIpi=isReal(e)?apuracaoEstabComRascunho(e,state.ano,mesAtual,'ipi'):null;   // 13.C — IPI só da matriz (15)
  const fechado=compFechado(e,state.ano,state.comp); const ro=fechado?'disabled':''; const oninp=fechado?'':'oninput="drRecalc()"';
  const lp=isPresumido(e);
  const cnpjsFil=regimeSeparaFiliais(e)?(e.filiais||[]).map(f=>f.cnpj):[]; const apE=apuracaoEstabComRascunho(e,state.ano,mesAtual,'icms');   // 13.E/14
  /* 15 — PIS, COFINS e IPI: campo da matriz, que já soma as filiais. */
  const campoMatriz=(k,lab)=>`<div class="field"><label>${lab}</label><input value="${l[k]?fmtNum(l[k]):''}" data-k="${k}" data-money="1" ${oninp} ${ro}></div>`;
  /* 14 — campo do ICMS no CNPJ escolhido na linha dele. "Ver todas" mostra a soma SEM data-k: só leitura, nada é gravado. */
  const campoEstab=(imp,k,lab,ph)=>{ const est=estabAtivo(e,imp), v=valorEstab(l,est,k,cnpjsFil); return `<div class="field"><label>${lab}</label><input value="${v?fmtNum(v):''}" ${est===TODOS_ESTABS?'disabled title="Soma de todos os CNPJs — escolha um CNPJ para editar"':`data-k="${est?'fil:'+est+':'+k:k}" data-money="1" ${ph?`placeholder="${ph}"`:''} ${oninp} ${ro}`}></div>`; };
  const tituloGrupo=t=>`<div style="font-size:13px;font-weight:800;color:#0f172a;letter-spacing:.3px;display:flex;align-items:center;gap:8px">${t}</div>`;
  return drCompSelector()+drFechamentoBar(e)+
  (fechado?`<div class="card" style="border-left:4px solid var(--green)"><div class="body" style="color:#0f766e;font-weight:600">🔒 Competência <b>FECHADA</b> — somente leitura. Os valores não podem ser alterados. ${can('reabrir')?'Use <b>↺ Reabrir</b> acima para editar.':'Para editar, peça a reabertura a um <b>administrador</b>.'}</div></div>`
   :`<div class="hint">Regime: <b>${esc(e.regimeFiscal||'Lucro Real/Presumido')}</b>. ${lp?'Informe a Receita. Os impostos vêm do <b>Resumo dos Impostos</b> do Domínio, importado na aba Importar PDF. A <b>carga tributária é calculada</b> (total de impostos ÷ faturamento).':'Informe a Receita e o <b>% de carga tributária</b> — os impostos calculam sozinhos.'} Você pode sobrescrever qualquer imposto no ajuste manual.</div>`)+`
  <form id="drForm" onsubmit="return false">
  <div class="card"><div class="head"><h3>Faturamento & Carga Tributária</h3>${lp?'<span class="pill" style="margin-left:auto">Lucro Presumido — carga calculada</span>':`<button class="btn out sm" type="button" style="margin-left:auto" onclick="openImpostosCadastro()">${can('tributos')?'⚙ Cadastrar impostos / alíquotas':'⚙ Ver impostos / alíquotas'}</button>`}</div><div class="body">
    <div class="grid g4">
      <div class="field"><label>RECEITA (faturamento)</label><input value="${fmtNum(l.receita)}" data-k="receita" data-money="1" ${oninp} ${ro}></div>
      ${lp?`<div class="field"><label>% CARGA TRIBUTÁRIA (calculada)</label><input id="drCarga" value="${fmtPct(drCalc(e,l,state.ano,mesAtual).aliqEfetiva)}" readonly title="Total de impostos ÷ faturamento × 100"></div>`
      :`<div class="field"><label>% CARGA TRIBUTÁRIA</label><input value="${l.cargaTributaria!=null?(Number(l.cargaTributaria)*100).toLocaleString('pt-BR',{maximumFractionDigits:4}):''}" data-k="cargaTributaria" data-pct="1" placeholder="ex.: 0,33" ${oninp} ${ro}></div>`}
    </div>
  </div></div>
  <div class="card"><div class="head"><h3>${lp?'Impostos — Resumo dos Impostos (Domínio)':'Impostos (pela carga tributária)'}</h3></div><div class="body"><div id="drImpostos">${lp?drResumoImpostosTabela(e,l,mesAtual):drImpostosTabela(e,l)}</div>
    <div class="sechead">Ajuste manual (opcional — sobrescreve o cálculo)</div>
    <div class="grid g4">${DR_IMPOSTOS7.map(([k,lab])=>`<div class="field"><label>${lab}</label><input value="${l[k]?fmtNum(l[k]):''}" data-k="${k}" data-money="1" placeholder="auto" ${oninp} ${ro}></div>`).join('')}</div>
  </div></div>
  <div class="card"><div class="head"><h3>Créditos, Débitos & Apuração</h3></div><div class="body">
    ${tituloGrupo('IMPOSTOS FEDERAIS — PIS, COFINS E IPI')}
    ${cnpjsFil.length?'<div class="hint">PIS, COFINS e IPI ficam na <b>matriz</b>, somando as filiais. Só o ICMS é separado por CNPJ.</div>':''}
    <div class="grid g2">
      <div><div class="sechead">PIS</div>${campoMatriz('creditoPIS','CRÉDITO DE PIS')}</div>
      <div><div class="sechead">COFINS</div>${campoMatriz('creditoCOFINS','CRÉDITO DE COFINS')}</div>
    </div>
    <div class="hint" style="margin-top:10px">CBS a transportar = Crédito de PIS + Crédito de COFINS = <b id="drCbs">${fmtBRL((Number(l.creditoPIS)||0)+(Number(l.creditoCOFINS)||0))}</b>.</div>
    <div class="sechead">IPI</div>
    <div class="grid g4">
      ${campoMatriz('creditoIPI','CRÉDITO DE IPI')}${isReal(e)?campoMatriz('debitoIPI','DÉBITO DE IPI'):''}
    </div>
    ${apIpi?`<div class="sechead">Apuração de IPI — a recolher ou a transportar</div>
    <div class="grid g4">
      <div class="field"><label>SALDO IPI</label><input id="drIpiAnt" value="${fmtNum(apIpi.saldoAnt||0)}" readonly title="Vem do IPI a transportar do mês anterior fechado (ou da implantação no Cadastro)"></div>
      <div class="field"><label>(+) CRÉDITOS IPI DO MÊS</label><input id="drIpiCred" value="${fmtNum(apIpi.credito||0)}" readonly></div>
      <div class="field"><label>(−) DÉBITO IPI DO MÊS</label><input id="drIpiDeb" value="${fmtNum(apIpi.debito||0)}" readonly></div>
      <div class="field"><label>= IPI A TRANSPORTAR</label><input id="drIpiTransp" value="${fmtNum(apIpi.transportar||0)}" readonly style="font-weight:800;color:var(--brand)"></div>
      <div class="field"><label>= IPI A RECOLHER</label><input id="drIpiRecolher" value="${fmtNum(apIpi.recolher||0)}" readonly style="font-weight:800;color:var(--red)"></div>
    </div>`:''}
    <hr style="border:none;border-top:2px solid #cbd5e1;margin:22px 0 14px">
    ${tituloGrupo('IMPOSTO ESTADUAL — ICMS '+seletorEstab(e,'icms'))}
    <div class="sechead">Créditos e débitos de ICMS (importados do Resumo por Acumulador)</div>
    <div class="grid g4">
      ${[['creditoICMSmes','CRÉDITO ICMS DO MÊS'],['creditoIcmsRemDevol','CRÉDITO ICMS REM./DEVOL.'],['icmsDebito','DÉBITO ICMS (VENDAS)'],['icmsDebitoRemessas','DÉBITO ICMS REM./OUTRAS']].map(([k,lab])=>campoEstab('icms',k,lab)).join('')}
    </div>
    <div class="sechead">Ajustes manuais de ICMS (valores fora do Resumo por Acumulador)</div>
    <div class="grid g4">
      ${[['outrosCreditosICMS','OUTROS CRÉDITOS DE ICMS'],['outrosDebitosICMS','OUTROS DÉBITOS DE ICMS']].concat(estabAtivo(e,'icms')&&estabAtivo(e,'icms')!==TODOS_ESTABS?[['icmsSaldoInicial','SALDO CREDOR INICIAL DA FILIAL']]:[]).map(([k,lab])=>campoEstab('icms',k,lab,'digite se houver')).join('')}
    </div>
    <div class="sechead">Apuração de ICMS — a recolher ou a transportar</div>
    <div class="grid g4">
      <div class="field"><label>SALDO CREDOR MÊS ANTERIOR</label><input id="drIcmsAnt" value="${fmtNum(apE.saldoAnt||0)}" readonly title="Vem do ICMS a transportar apurado no mês anterior (ou da implantação no Cadastro)"></div>
      <div class="field"><label>(+) CRÉDITOS DE ICMS DO MÊS</label><input id="drIcmsCred" value="${fmtNum(apE.credito||0)}" readonly></div>
      <div class="field"><label>(−) DÉBITO DE ICMS DO MÊS</label><input id="drIcmsDeb" value="${fmtNum(apE.debito||0)}" readonly></div>
      <div class="field"><label>= ICMS A TRANSPORTAR</label><input id="drIcmsTransp" value="${fmtNum(apE.transportar||0)}" readonly style="font-weight:800;color:var(--brand)"></div>
      <div class="field"><label>= ICMS A RECOLHER DO MÊS</label><input id="drIcmsRecolher" value="${fmtNum(apE.recolher||0)}" readonly style="font-weight:800;color:var(--red)"></div>
    </div>
    <div class="hint" style="margin-top:10px">Resultado = <b>saldo credor do mês anterior + créditos de ICMS do mês − débito de ICMS do mês</b>. Positivo: <b>ICMS a transportar</b>. Negativo: <b>ICMS a recolher</b> — e o mês seguinte começa sem saldo. O saldo anterior é puxado automaticamente do mês anterior (ou da <b>implantação</b>, no Cadastro da empresa).</div>
  </div></div>
  <div class="card"><div class="head"><h3>Folha & Despesas</h3></div><div class="body"><div class="grid g4">
    ${[['fopag','FOPAG'],['fgts','FGTS'],['proLabore','PRÓ-LABORE'],['inssPatronal','INSS PATRONAL'],['aluguel','ALUGUEL'],['distribuicaoLucros','DISTRIBUIÇÃO/CUSTO DE VIDA'],['outrasDespesas2','OUTRAS DESPESAS 2'],['outrasDespesas3','OUTRAS DESPESAS 3']].map(([k,lab])=>`<div class="field"><label>${lab}</label><input value="${l[k]?fmtNum(l[k]):''}" data-k="${k}" data-money="1" ${ro}></div>`).join('')}
  </div></div></div>
  ${fechado?'':`<div style="display:flex;gap:10px;justify-content:flex-end;position:sticky;bottom:14px"><button class="btn success" type="button" onclick="drSalvar()">💾 Salvar ${compLabel(state.comp)}/${state.ano}</button></div>`}
  </form>`;
}
function drResumoCard(r){
  return `<div class="grid g2">
    ${chartCard('IMPOSTOS SOBRE VENDAS', svgPieChart(dr7(r).filter(x=>x.valor>0).map(x=>({label:x.nome,value:x.valor}))))}
    <div class="card"><div class="head"><h3>Impostos</h3></div><div class="body" style="padding:0"><div class="scroll" style="border:none;box-shadow:none"><table class="tbl"><tbody>${dr7(r).map(x=>`<tr><td style="text-align:left">${x.nome}</td><td>${fmtBRL(x.valor)}</td></tr>`).join('')}<tr class="total"><td style="text-align:left">TOTAL IMPOSTOS</td><td>${fmtBRL(r.totalImpostos)}</td></tr></tbody></table></div></div></div>
  </div>
  <div class="card"><div class="head"><h3>DRE resumida</h3></div><div class="body" style="padding:0"><div class="scroll" style="border:none;box-shadow:none"><table class="tbl"><tbody>
    <tr><td style="text-align:left">RECEITA</td><td>${fmtBRL(r.receita)}</td></tr>
    <tr><td style="text-align:left">(−) COMPRAS</td><td>${fmtBRL(r.compras)}</td></tr>
    <tr><td style="text-align:left">(−) IMPOSTOS</td><td>${fmtBRL(r.totalImpostos)}</td></tr>
    <tr><td style="text-align:left">(−) FOLHA</td><td>${fmtBRL(r.folha)}</td></tr>
    <tr><td style="text-align:left">(−) OUTRAS DESPESAS</td><td>${fmtBRL(r.outras)}</td></tr>
    <tr class="total"><td style="text-align:left">TOTAL DESPESAS</td><td>${fmtBRL(r.totalDespesas)}</td></tr>
    <tr class="total"><td style="text-align:left">LUCRO / PREJUÍZO</td><td class="${r.lucro>=0?'pos':'neg'}">${fmtBRL(r.lucro)}</td></tr>
  </tbody></table></div></div></div>`;
}
/* --------- 5.8 (R2): fronteira transacional — rascunho em memória ---------
 * `drRecalc` gravava CADA TECLA direto no objeto persistido. Com o servidor
 * como fonte da verdade isso é insustentável: renderizar e digitar não podem
 * escrever. O rascunho é uma cópia rasa da competência aberta; ele só vira
 * dado em `drCollect`, chamado por `drSalvar` — no comando do usuário. */
let rascunhoLanc=null;
function rascunhoDe(e,ano,mes){
  const chave=keyMes(ano,mes);
  if(!rascunhoLanc || rascunhoLanc.empId!==e.id || rascunhoLanc.chave!==chave)
    rascunhoLanc={empId:e.id, chave, ano, mes, dados:Object.assign({}, (e.lancamentos||{})[chave]||{})};
  return rascunhoLanc.dados;
}
/* O que a tela deve mostrar: o rascunho, se houver um para esta competência;
   senão o dado gravado. */
function lancParaTela(e,ano,mes){
  const chave=keyMes(ano,mes);
  if(rascunhoLanc && rascunhoLanc.empId===e.id && rascunhoLanc.chave===chave) return rascunhoLanc.dados;
  return drGetLanc(e,ano,mes);
}
/* Apuração de ICMS considerando o que está sendo digitado, sem tocar no
   dado gravado — a função de apuração é pura, então basta uma visão. */
/* 13.C: a mesma visão serve a qualquer apuração — ICMS, IPI e filiais. */
function empresaComRascunho(e,ano){
  if(!rascunhoLanc || rascunhoLanc.empId!==e.id || compDeChave(rascunhoLanc.chave).ano!==ano) return e;
  const lancs=Object.assign({}, e.lancamentos||{});
  lancs[rascunhoLanc.chave]=rascunhoLanc.dados;
  return Object.assign({}, e, {lancamentos:lancs});
}
function apuracaoComRascunho(e,ano){ return apurarICMSEmpresa(empresaComRascunho(e,ano), ano); }
function descartarRascunho(){ rascunhoLanc=null; }
/* --------- 13.E: filiais do Lucro Real no Lançamento --------- */
/* Estabelecimento cujo ICMS o Lançamento mostra ('' = matriz). */
/* 14/15: CNPJ escolhido na linha do ICMS, o único imposto por estabelecimento.
   '' = matriz, TODOS_ESTABS = soma de todos (só leitura). Outro imposto é sempre a matriz. */
function estabAtivo(e,imp){ if((imp||'icms')!=='icms') return ''; const c=((state.estabs||{}).icms)||''; if(!regimeSeparaFiliais(e)||!c||!(e.filiais||[]).length) return ''; return c===TODOS_ESTABS||e.filiais.some(f=>f.cnpj===c) ? c : ''; }
function setEstab(imp,v){ const e=getEmp(); if(e && dirty && document.getElementById('drForm') && !compFechado(e,state.ano,state.comp)) drRecalc(); /* guarda o digitado só se houver: trocar de estabelecimento não é alteração (drRecalc marca o formulário como sujo) */ state.estabs=Object.assign({},state.estabs,{[imp]:v||''}); render(); }
/* 14 — dropdown de CNPJ ao lado do título do ICMS (só com filial). */
function seletorEstab(e,imp){
  const fil=regimeSeparaFiliais(e)?(e.filiais||[]):[]; if(!fil.length) return '';
  const v=estabAtivo(e,imp);
  const ops=[['','Matriz'+(e.cnpj?' — '+esc(e.cnpj):'')]].concat(fil.map(f=>[f.cnpj,'Filial '+esc(fmtCnpj14(f.cnpj))+(f.apelido?' — '+esc(f.apelido):'')]),[[TODOS_ESTABS,'Ver todas (soma)']]);
  return `<select onchange="setEstab('${imp}',this.value)" style="font-size:12px;font-weight:600;text-transform:none;letter-spacing:0;padding:3px 6px;max-width:320px">${ops.map(([val,lab])=>`<option value="${val}" ${v===val?'selected':''}>${lab}</option>`).join('')}</select>${v===TODOS_ESTABS?'<span style="font-size:11px;font-weight:500;color:#64748b;text-transform:none;letter-spacing:0">soma de todos os CNPJs · só leitura</span>':''}`;
}
/* Apuração (ICMS ou IPI) do CNPJ escolhido, acompanhando a digitação. */
function apuracaoEstabComRascunho(e,ano,mes,imp){
  imp=imp||'icms'; const est=estabAtivo(e,imp), emp=empresaComRascunho(e,ano);
  const umEstab=c=>{
    if(imp==='ipi') return apurarIPIEmpresa(emp,ano)[mes];   // 15 — IPI só da matriz
    if(c) return apurarICMSFilialEmpresa(emp,ano,c)[mes];
    const a=apurarICMSEmpresa(emp,ano)[mes], l=(emp.lancamentos||{})[keyMes(ano,mes)]||{};
    return {saldoAnt:a.icmsSaldoAnt, credito:LEITOR_ICMS.credito(l), debito:LEITOR_ICMS.debito(l), transportar:a.icmsTransportar, recolher:a.icmsRecolher};
  };
  if(est!==TODOS_ESTABS) return umEstab(est);
  return somarApuracoes(['',...e.filiais.map(f=>f.cnpj)].map(c=>{ const arr=[]; arr[mes]=umEstab(c); return arr; }))[mes];
}
/* Campo do formulário → lançamento. 'fil:<cnpj>:<campo>' vai para o ICMS da
   filial COPIANDO o objeto aninhado: o rascunho é cópia rasa, e mutar o
   aninhado mexeria no dado gravado antes do Salvar. */
function drSetCampo(l,k,v){
  if(k.indexOf('fil:')!==0){ l[k]=v; return; }
  const [,cnpj,campo]=k.split(':');
  l.icmsFiliais=Object.assign({}, l.icmsFiliais);
  l.icmsFiliais[cnpj]=Object.assign({}, l.icmsFiliais[cnpj], {[campo]:v});
}
function drRecalc(){ const e=getEmp(); if(!e)return; const mes=compMonths(state.comp)[0]; const l=rascunhoDe(e,state.ano,mes); markDirty();
  document.querySelectorAll('#drForm [data-k]').forEach(el=>{ const k=el.dataset.k; if(el.dataset.pct)l[k]=(parseNum(el.value)||0)/100; else if(el.dataset.money)drSetCampo(l,k,parseNum(el.value)); });
  const box=$('#drImpostos'); if(box)box.innerHTML=isPresumido(e)?drResumoImpostosTabela(e,l,mes):drImpostosTabela(e,l);
  const cg=$('#drCarga'); if(cg)cg.value=fmtPct(drCalc(e,l,state.ano,mes).aliqEfetiva); const cbs=$('#drCbs'); if(cbs)cbs.textContent=fmtBRL((Number(l.creditoPIS)||0)+(Number(l.creditoCOFINS)||0));
  const apE=apuracaoEstabComRascunho(e,state.ano,mes,'icms');   // 13.E/14 — CNPJ escolhido na linha do ICMS
  [['#drIcmsAnt','saldoAnt'],['#drIcmsCred','credito'],['#drIcmsDeb','debito'],['#drIcmsTransp','transportar'],['#drIcmsRecolher','recolher']].forEach(([s,f])=>{ const x=$(s); if(x)x.value=fmtNum(apE[f]||0); });
  if(isReal(e)){ const ai=apuracaoEstabComRascunho(e,state.ano,mes,'ipi'); [['#drIpiAnt','saldoAnt'],['#drIpiCred','credito'],['#drIpiDeb','debito'],['#drIpiTransp','transportar'],['#drIpiRecolher','recolher']].forEach(([s,f])=>{ const x=$(s); if(x)x.value=fmtNum(ai[f]||0); }); } }
/* Único ponto em que o rascunho vira dado em memória. Continua sendo passo
   separado da GRAVAÇÃO: quem grava é `drSalvar`. */
function drCollect(){ const e=getEmp(); if(!e)return; const mes=compMonths(state.comp)[0]; const l=rascunhoDe(e,state.ano,mes);
  document.querySelectorAll('#drForm [data-k]').forEach(el=>{ const k=el.dataset.k; if(el.dataset.pct)l[k]=(parseNum(el.value)||0)/100; else if(el.dataset.money)drSetCampo(l,k,parseNum(el.value)); else l[k]=el.value; });
  const chave=keyMes(state.ano,mes);
  if(!e.lancamentos)e.lancamentos={};
  e.lancamentos[chave]=Object.assign(e.lancamentos[chave]||{}, l);
  recalcSaldoICMS(e,state.ano); }
async function drSalvar(){ const e=getEmp(); if(!e)return; if(compFechado(e,state.ano,state.comp)){ toast('Competência FECHADA — reabra para editar.','err'); return; }
  const m=compMonths(state.comp)[0];
  drCollect();                                  // 5.8: o rascunho vira dado só AQUI, no comando do usuário
  if(!await persistirLancamento(e,state.ano,m)) return;
  rascunhoLanc=null; dirty=false;
  toast('Lançamento salvo ✓','ok'); render(); }
function viewDemaisPainel(){
  const e=getEmp(), r=drCalcComp(e,state.ano,state.comp);
  return drCompSelector()+drFechamentoBar(e)+`
  <div class="kpis">
    <div class="kpi t-blue"><div class="lbl">Receita · ${compLabel(state.comp)}</div><div class="val">${fmtBRL(r.receita)}</div><div class="sub">${r.carga!=null?('Carga: '+fmtPct(r.carga)):'Consolidado'}</div></div>
    <div class="kpi t-amber"><div class="lbl">Total de impostos</div><div class="val">${fmtBRL(r.totalImpostos)}</div><div class="sub">Alíq. efetiva: ${fmtPct(r.aliqEfetiva)}</div></div>
    <div class="kpi ${r.lucro>=0?'t-green':'t-red'}"><div class="lbl">Lucro / Prejuízo</div><div class="val">${fmtBRL(r.lucro)}</div><div class="sub"><span class="badge ${r.lucro>=0?'lucro':'prej'}">${r.lucro>=0?'LUCRO':'PREJUÍZO'}</span></div></div>
    <div class="kpi t-purple"><div class="lbl">CBS a transportar</div><div class="val">${fmtBRL(r.cbs)}</div><div class="sub">Créd. PIS+COFINS</div></div>
  </div>
  ${drResumoCard(r)}`;
}
function viewDemaisHistorico(){
  const e=getEmp(); const anos=collectAnos(e);
  // 13.B — Lucro Real nomeia o bloco pela matriz (as filiais vêm logo abaixo, no bloco E)
  // 16 — o Presumido usa os mesmos títulos do Real (pedido de 15/09/2026)
  const tituloICMS='APURAÇÃO DE ICMS - MATRIZ'+(normCnpj(e.cnpj)?' - '+esc(fmtCnpj14(normCnpj(e.cnpj))):'');
  const rotuloRecolher='ICMS A RECOLHER DO MÊS';
  const apIPI=isReal(e)?apurarIPIEmpresa(e,state.ano):null;   // 13.C — calculado aqui, nunca escrito no lançamento
  const filiais=regimeSeparaFiliais(e)?(e.filiais||[]):[]; const apFil=filiais.map(f=>apurarICMSFilialEmpresa(e,state.ano,f.cnpj));   // 13.E  recalcSaldoICMS(e,state.ano);
  const rows=[...Array(12)].map((_,m)=>drCalc(e,drGetLanc(e,state.ano,m),state.ano,m));
  const GRP='__grp';
  const linhas=[
    ['receita','RECEITA'],['compras','COMPRAS'],
    ['iss','ISS'],['icms','ICMS'],['ipi','IPI'],['cofins','COFINS'],['pis','PIS'],['csll','CSLL'],['irpj','IRPJ'],
    ['totalImpostos','TOTAL IMPOSTOS'],
    ['folha','FOLHA'],['outrasDespesas2','OUTRAS DESPESAS 2'],['outrasDespesas3','OUTRAS DESPESAS 3'],
    ['totalDespesas','TOTAL DESPESAS'],['lucro','LUCRO/PREJUÍZO'],
    [GRP,'CRÉDITOS PIS / COFINS'],
    ['creditoPIS','CRÉDITO DE PIS'],['creditoCOFINS','CRÉDITO DE COFINS'],
    ['cbs','CBS A TRANSPORTAR'],
    ...(apIPI?[[GRP,'APURAÇÃO DE IPI' /* 15 — sem "MATRIZ - CNPJ": o IPI é da empresa, matriz e filiais somadas */],['ipi:saldoAnt','SALDO IPI'],['ipi:credito','CRÉDITOS IPI DO MÊS'],['ipi:debito','DÉBITO IPI DO MÊS'],['ipi:recolher','IPI A RECOLHER'],['ipi:transportar','IPI A TRANSPORTAR']]:[]),    [GRP,tituloICMS],
    ['icmsSaldoAnt','SALDO CREDOR MÊS ANTERIOR'],
    ['creditoICMSmes','CRÉDITO DE ICMS DO MÊS'],['creditoIcmsRemDevol','CRÉDITO DE ICMS REM./DEVOL.'],['outrosCreditosICMS','OUTROS CRÉDITOS DE ICMS'],['icmsDebitoTotal','(−) DÉBITO DE ICMS DO MÊS'],['icmsRecolher',rotuloRecolher],['creditoICMS','ICMS A TRANSPORTAR'],
    ...filiais.flatMap((f,i)=>{ const t='APURAÇÃO DE ICMS - FILIAL - '+esc(fmtCnpj14(f.cnpj))+(f.apelido?' ('+esc(f.apelido)+')':'');
      if(filialSemMovimento(apFil[i])) return [[GRP,t],['semmov:'+i,'Empresa sem movimento em '+state.ano]];
      return [[GRP,t],['fil:'+i+':saldoAnt','SALDO CREDOR MÊS ANTERIOR'],['fil:'+i+':creditoICMSmes','CRÉDITO DE ICMS DO MÊS'],['fil:'+i+':creditoIcmsRemDevol','CRÉDITO DE ICMS REM./DEVOL.'],['fil:'+i+':outrosCreditosICMS','OUTROS CRÉDITOS DE ICMS'],['fil:'+i+':debito','(−) DÉBITO DE ICMS DO MÊS'],['fil:'+i+':recolher','ICMS A RECOLHER DO MÊS'],['fil:'+i+':transportar','ICMS A TRANSPORTAR']]; }),
  ];
  const totais=new Set(['totalImpostos','totalDespesas','lucro']);
  const saldo=new Set(['creditoICMS','icmsSaldoAnt']);   // saldo credor corrente: TOTAL = dezembro (não soma)
  const icmsFil=(i,m,f)=>Number(((drGetLanc(e,state.ano,m).icmsFiliais||{})[filiais[i].cnpj]||{})[f])||0;   // 13.E
  const cell=(k,m)=>{ if(k.indexOf('fil:')===0){ const [,i,f]=k.split(':'); const r=apFil[i][m]; if((f==='recolher'||f==='transportar') && !r.temApur) return `<td style="color:#cbd5e1">—</td>`; const v=['saldoAnt','debito','recolher','transportar'].indexOf(f)>=0?r[f]:icmsFil(i,m,f); return `<td>${fmtNum(v||0)}</td>`; }
    if(k.indexOf('ipi:')===0){ const f=k.slice(4), r=apIPI[m]; if((f==='recolher'||f==='transportar') && !r.temApur) return `<td style="color:#cbd5e1">—</td>`; return `<td>${fmtNum(r[f]||0)}</td>`; }
    if((k==='creditoICMS'||k==='icmsRecolher') && !rows[m].temApurICMS) return `<td style="color:#cbd5e1">—</td>`; const v=rows[m][k]||0; const cls=(k==='lucro')?(v>=0?'pos':'neg'):''; return `<td class="${cls}">${fmtNum(v)}</td>`; };
  const tot=k=>{ if(k.indexOf('fil:')===0){ const [,i,f]=k.split(':'); const ap=apFil[i]; if(f==='saldoAnt')return fmtNum(ap[11].saldoAnt||0); if(f==='transportar')return ap[11].temApur?fmtNum(ap[11].transportar||0):'—'; let s=0; for(let m=0;m<12;m++)s+=(f==='debito'||f==='recolher')?(ap[m][f]||0):icmsFil(i,m,f); return fmtNum(s); }
    if(k.indexOf('ipi:')===0){ const f=k.slice(4), ap=apIPI; if(f==='saldoAnt')return fmtNum(ap[11].saldoAnt||0); if(f==='transportar')return ap[11].temApur?fmtNum(ap[11].transportar||0):'—'; let s=0; for(let m=0;m<12;m++)s+=ap[m][f]||0; return fmtNum(s); }
    if(k==='creditoICMS')return rows[11].temApurICMS?fmtNum(rows[11].creditoICMS||0):'—'; if(saldo.has(k))return fmtNum(rows[11][k]||0); let s=0; for(let m=0;m<12;m++)s+=rows[m][k]||0; return fmtNum(s); };
  return `<div class="rowsplit"><div class="field"><label>Ano</label><select onchange="setAno(this.value)">${anos.map(a=>`<option ${a===state.ano?'selected':''}>${a}</option>`).join('')}</select></div>
    <div style="margin-left:auto;align-self:center;color:#64748b;font-size:12px">Painel anual — ${state.ano}</div></div>
  <div class="scroll"><table class="tbl"><thead><tr><th>Conta / ${state.ano}</th>${MESES_ABR.map(m=>`<th>${m}</th>`).join('')}<th>TOTAL</th></tr></thead><tbody>
    ${linhas.map(([k,lab])=>{
       if(k===GRP) return `<tr class="grp"><td colspan="14">${lab}</td></tr>`;
       if(k.indexOf('semmov:')===0) return `<tr><td colspan="14" style="text-align:left;color:#64748b;font-style:italic">${lab}</td></tr>`;   // 13.E
       const t=totais.has(k);
       return `<tr class="${t?'total':''}"><td>${lab}</td>${[...Array(12)].map((_,m)=>cell(k,m)).join('')}<td style="font-weight:800">${tot(k)}</td></tr>`;
     }).join('')}
  </tbody></table></div>`;
}
function openImpostosCadastro(){
  const imps=(db.config&&db.config.impostos)||[];
  /* 5.7 (A1): a tabela deixou de ser deste navegador — é do escritório
     inteiro. Analista vê; quem altera é admin. */
  const podeEditar=can('tributos'); const ro=podeEditar?'':' readonly';
  const rows=imps.map((im,i)=>`<div class="grid g2" data-imp="${i}" style="margin-bottom:8px">
    <div class="field"><label>Imposto</label><input value="${esc(im.nome)}" data-ik="nome"${ro}></div>
    <div class="field"><label>Alíquota (%)</label><div style="display:flex;gap:6px"><input value="${(Number(im.aliquota)*100).toLocaleString('pt-BR',{maximumFractionDigits:4})}" data-ik="aliquota"${ro}>${podeEditar?`<button class="btn danger sm" onclick="rmImposto(${i})">✕</button>`:''}</div></div>
  </div>`).join('');
  openPopup('Cadastro de Impostos e Alíquotas', `<div class="hint">Alíquotas nominais de cada imposto (aba "Calculo débitos"). A carga tributária informada é distribuída entre os impostos proporcionalmente a estas alíquotas.<br><b>Valem para o escritório inteiro</b> — alterar uma alíquota muda o DRE de todas as empresas.</div>
    <div id="impList">${rows||'<div style="color:#64748b;font-size:12px;padding:10px">Nenhuma alíquota cadastrada.</div>'}</div>
    ${podeEditar
      ? `<button class="btn out sm" onclick="addImposto()">+ Adicionar imposto</button>
    <div style="margin-top:16px;text-align:right"><button class="btn success" onclick="salvarImpostos()">💾 Salvar impostos</button></div>`
      : `<div style="margin-top:14px;color:#64748b;font-size:12px">Somente leitura. Alterar a tabela de alíquotas é atribuição do administrador.</div>`}`);
}
function coletarImpostos(){ const arr=[]; document.querySelectorAll('#impList [data-imp]').forEach(row=>{ const nome=row.querySelector('[data-ik="nome"]').value.trim(); const aliq=(parseNum(row.querySelector('[data-ik="aliquota"]').value)||0)/100; if(nome)arr.push({nome,aliquota:aliq}); }); return arr; }
function addImposto(){ if(!exigir('tributos','Só o administrador altera a tabela de alíquotas.'))return; if(!db.config)db.config={}; db.config.impostos=coletarImpostos(); db.config.impostos.push({nome:'',aliquota:0}); openImpostosCadastro(); }
function rmImposto(i){ if(!exigir('tributos','Só o administrador altera a tabela de alíquotas.'))return; db.config.impostos=coletarImpostos(); db.config.impostos.splice(i,1); openImpostosCadastro(); }
/* 5.7 (A1): a tabela de alíquotas é ENTRADA DE CÁLCULO e agora mora no
   banco. Escrever é ação de admin — a RLS (`config_tributos_write`) é quem
   decide de verdade; o guard aqui só evita o usuário descobrir isso depois
   de digitar tudo. Alterar uma alíquota muda o DRE de TODAS as empresas. */
async function salvarImpostos(){
  if(!exigir('tributos','Só o administrador altera a tabela de alíquotas.')) return;
  const lista=coletarImpostos();
  const ok=await gravarComAviso(async ()=>{
    db.config.impostos = await salvarTributos(lista);
    return true;
  },'tabela de alíquotas');
  if(!ok) return;
  closePopup(); toast('Impostos atualizados ✓','ok'); render(); }

/* ---------- FECHAMENTO ---------- */
function fmtDT(iso){ if(!iso)return ''; const d=new Date(iso); return d.toLocaleDateString('pt-BR')+' '+d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}); }
// FASE 04 · 4.6 — vem da sessão, não de `db.config.usuario`. Antes qualquer um
// digitava qualquer nome no campo da barra lateral e "fechava" como outra pessoa.
function usuarioAtual(){ return (AUTH.nome&&String(AUTH.nome).trim())||''; }
/* O botão da barra de fechamento, que deixou de ser um `can()` só.
 *
 * Fechar continua sendo rotina de analista; REABRIR virou ato de admin
 * (guard.js). Como os dois estados compartilhavam o mesmo botão, a regra
 * nova precisa de um ponto único — senão a barra do Simples e a do
 * Lucro Real/Presumido divergem na primeira alteração.
 *
 * Para o analista num mês fechado não sobra botão: sobra a frase que diz
 * a quem pedir. Some sem explicação geraria chamado; desabilitado convida
 * o clique frustrado. */
function botaoFechamento(fechado, onclick){
  if(!can('fechar')) return `<span style="font-size:11px;color:var(--muted)">Somente leitura</span>`;
  if(fechado && !can('reabrir'))
    return `<span style="font-size:11px;color:var(--muted)">🔒 Reabertura é atribuição do administrador</span>`;
  return `<button class="btn ${fechado?'out':'success'} sm" onclick="${onclick}" title="${fechado?'Reabrir':'Marcar fechamento realizado'}">${fechado?'↺ Reabrir':'✓ Fechar'}</button>`;
}
function fechamentoBar(e){
  const l=getLancRO(e,state.ano,state.mes); const f=l.fechamento||{}; const fechado=!!f.fechado;
  return `<div class="card" style="border-left:4px solid ${fechado?'var(--green)':'var(--amber)'}"><div class="body" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
    ${botaoFechamento(fechado,'toggleFechamento()')}
    <div><div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;letter-spacing:.3px">Fechamento · ${MESES[state.mes]}/${state.ano}</div>
      <div style="font-weight:800;font-size:13px;color:${fechado?'var(--green)':'var(--amber)'}">${fechado?'FECHADO':'ABERTO'}${f.em?` <span style="font-weight:400;color:var(--muted);font-size:11px">· ${fmtDT(f.em)}${f.por?(' por '+esc(f.por)):''}</span>`:''}</div></div>
    <div style="margin-left:auto;display:flex;gap:8px">
      ${l._id?`<button class="btn out sm" data-act="verLogFechamento">Histórico</button>`:''}
      <button class="btn sm ${fechado?'':'btn-off'}" ${fechado?'':'disabled'} data-act="abrirDRE" data-id="${esc(e.id)}" title="${fechado?'Gerar DRE':'Feche o mês para liberar o DRE'}">📄 Gerar DRE</button>
    </div>
  </div></div>`;
}
function toggleFechamento(){
  const e=getEmp(); if(!e)return;
  alternarFechamento(e, state.ano, state.mes);
}

/* --------- 6.2: fechar e reabrir deixam de ser um flag no jsonb ---------
 * Antes, "fechar" era: mexer no objeto em memória, empurrar uma linha num
 * array dentro do PRÓPRIO dado auditado e mandar tudo num UPDATE. Quem
 * fechava vinha de `usuarioAtual() || e.responsavel || 'não informado'` — um
 * nome, não uma identidade, e com dois fallbacks que podiam gravar no log o
 * nome de outra pessoa.
 *
 * Agora cada transição é UMA chamada nomeada ao servidor, que muda o estado,
 * congela as alíquotas e grava a trilha na mesma transação, com
 * `por_id = auth.uid()`. O cliente não manda nome nenhum, e nenhum caminho
 * do app escreve `fechamento_log` — a trigger `lanc_protege_fechado` recusa
 * qualquer tentativa de mexer nisso por fora. */
function alternarFechamento(e, ano, mes){
  if(!exigir('fechar','Seu perfil não permite alterar o fechamento.')) return;
  const l=getLanc(e,ano,mes);
  if(l.fechamento&&l.fechamento.fechado){
    /* Esconder o botão não é a trava — `botaoFechamento` some para o
       analista, mas esta função continua alcançável pelo console. A trava
       de verdade é `reabrir_competencia()` (009), que devolve 42501. Aqui
       o guard existe para o analista receber a frase certa em vez de
       escrever a justificativa e só então tomar erro do servidor. */
    if(!exigir('reabrir','Reabrir a competência é atribuição do administrador.')) return;
    pedirReabertura(e,ano,mes);
  }
  else fecharDaTela(e,ano,mes);
}

async function fecharDaTela(e,ano,mes){
  const l=getLanc(e,ano,mes);
  /* Só existe fechamento de linha que existe. Um mês nunca gravado é gravado
     primeiro — e um mês REALMENTE vazio não vira linha (5.3), então não há
     o que fechar. */
  if(!l._id){
    const ok=await persistirLancamento(e,ano,mes);
    if(!ok) return;
    if(!l._id){ toast('Nada a fechar: preencha e salve o lançamento primeiro.','err'); return; }
  }
  const ok=await gravarComAviso(async ()=>{
    const r=await fecharCompetencia(l);
    l.fechamento={fechado:true, em:r.em, por:r.por,
                  logLegado:(l.fechamento||{}).logLegado};
    l._versao=r.versao; l._snapshot=r.snapshot;
    return true;
  }, 'fechamento de '+MESES[mes]+'/'+ano);
  if(!ok) return;
  render();
  toast('✓ Fechamento registrado ('+(l.fechamento.por||usuarioAtual())+')','ok');
}

/* --------- 6.3 + 6.6: reabrir pede motivo e avisa quem depende ---------
 * A justificativa é exigida nos dois lados; a do servidor é a que vale.
 * O aviso da cadeia de ICMS existe porque reabrir janeiro MUDA fevereiro: o
 * saldo credor só atravessa o mês quando o anterior está fechado. Com 10-15
 * pessoas, isso acontece enquanto outra pessoa trabalha em fevereiro. */
function pedirReabertura(e,ano,mes){
  const afetadas=competenciasAfetadas(e,ano,mes);
  openPopup('Reabrir '+MESES[mes]+'/'+ano,
    `<div style="font-size:13px;line-height:1.6">
      <p>Reabrir devolve a competência para edição e <b>fica registrado</b>: quem reabriu, quando e por quê.</p>
      ${afetadas.length?`<div class="card" style="border-left:4px solid var(--amber);margin:12px 0"><div class="body" style="font-size:12px">
        <b>⚠️ ${'A cadeia de saldo credor (ICMS'+(isReal(e)?' e IPI':'')+') será afetada'}.</b> O saldo credor só passa de um mês para o outro quando o anterior está fechado. Reabrir este mês muda o saldo anterior de:
        <div style="margin-top:6px;font-weight:700">${afetadas.map(x=>esc(x)).join(' · ')}</div>
        <div style="margin-top:6px;color:var(--muted)">Se outra pessoa estiver trabalhando nessas competências, avise antes.</div>
      </div></div>`:''}
      <div class="field" style="margin-top:12px"><label>Motivo da reabertura</label>
        <textarea id="motivoReabertura" rows="3" placeholder="Ex.: retificação da GIA de janeiro"></textarea></div>
      <div id="motivoMsg" style="font-size:12px;color:var(--red);min-height:16px"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px">
        <button class="btn out" data-act="fecharPopup">Cancelar</button>
        <button class="btn danger" data-act="confirmarReabertura" data-ano="${ano}" data-mes="${mes}">Reabrir competência</button>
      </div>
    </div>`);
  const t=document.getElementById('motivoReabertura'); if(t)t.focus();
}
async function confirmarReabertura(ano,mes){
  const e=getEmp(); if(!e)return;
  const campo=document.getElementById('motivoReabertura');
  const motivo=campo?String(campo.value||'').trim():'';
  if(motivo.length<5){
    const m=document.getElementById('motivoMsg');
    if(m)m.textContent='Escreva o motivo (pelo menos 5 caracteres).';
    return;
  }
  const l=getLanc(e,ano,mes);
  const ok=await gravarComAviso(async ()=>{
    const r=await reabrirCompetencia(l, motivo);
    /* O snapshot NÃO é apagado: fica para comparar o que mudou desde o
       fechamento. Quem apaga é o próximo fechamento, que carimba outro. */
    l.fechamento={fechado:false, em:undefined, por:undefined,
                  logLegado:(l.fechamento||{}).logLegado};
    l._versao=r.versao; l._snapshot=r.snapshot;
    return true;
  }, 'reabertura de '+MESES[mes]+'/'+ano);
  if(!ok) return;
  closePopup();
  /* 6.6 — a cadeia é recalculada na hora. Os derivados de ICMS vivem só em
     memória desde a 5.8, então não há o que persistir: o que o plano chamava
     de "persistir a cadeia" virou recalcular e mostrar. */
  if(isDemais(e)) anosDeLancamento(e).forEach(a=>recalcSaldoICMS(e,a));
  render();
  toast('Competência reaberta — motivo registrado no log','ok');
}
/* Competências posteriores que dependem do saldo credor deste mês. Lista o
 * que existe DE VERDADE, em ordem: um aviso genérico ("pode afetar meses
 * seguintes") ninguém lê. */
function competenciasAfetadas(e,ano,mes){
  if(!isDemais(e)) return [];
  const dep=competenciasDependentes(e.lancamentos, ano, mes);
  // 13.C — no Lucro Real o IPI tem cadeia própria, apurada pelo motor
  if(isReal(e)){ const porAno={}; anosComLancamento(e.lancamentos).filter(a=>a>=ano).forEach(a=>{ porAno[a]=apurarIPIEmpresa(e,a); }); dep.push(...dependentesDeSaldo(porAno, ano, mes)); }
  if(regimeSeparaFiliais(e)){   // 16 — Real e Presumido
    (e.filiais||[]).forEach(f=>{ const pa={}; anosComLancamento(e.lancamentos).filter(a=>a>=ano).forEach(a=>{ pa[a]=apurarICMSFilialEmpresa(e,a,f.cnpj); }); dep.push(...dependentesDeSaldo(pa, ano, mes)); });   // 13.E — cadeia de ICMS de cada filial (15: só o ICMS é por filial)
  }
  const vistos=new Set();
  return dep.filter(c=>{ const k=c.ano*12+c.mes; if(vistos.has(k))return false; vistos.add(k); return true; })
    .sort((a,b)=>a.ano-b.ano||a.mes-b.mes).slice(0,12)
    .map(c=>MESES_ABR[c.mes]+'/'+c.ano);
}

/* --------- 6.2 / 6.4: o histórico passa a vir da TABELA ---------
 * `verLogFechamento` lia um array em memória — o mesmo que era zerado a cada
 * carregamento. Agora consulta `fechamento_log`, que é escrito só pelo
 * servidor e que ninguém do escritório consegue alterar. */
async function verLogFechamento(mes){
  const e=getEmp(); if(!e)return;
  const m=(mes==null?state.mes:+mes);
  const l=getLancRO(e,state.ano,m);
  openPopup('Histórico de fechamento · '+MESES[m]+'/'+state.ano,
    '<div style="color:#94a3b8;font-size:13px">Carregando…</div>');
  let eventos=[];
  try{
    eventos=(await listarAuditoria({empresaId:e.id, limite:200}))
      .filter(x=>x.ano===state.ano && x.mes===m);
  }catch(err){
    console.error('histórico de fechamento', err);
    $('#popBody').innerHTML='<div style="color:var(--red);font-size:13px">'+esc((err&&err.message)||String(err))+'</div>';
    return;
  }
  const legado=(l.fechamento&&l.fechamento.logLegado)||[];
  $('#popBody').innerHTML=tabelaEventos(eventos)+
    (legado.length?`<div class="hint" style="margin-top:12px"><b>Registros anteriores à trilha no servidor</b> (guardados junto do lançamento):<br>${legado.slice().reverse().map(x=>esc(x.acao+' · '+fmtDT(x.em)+' · '+(x.por||'—'))).join('<br>')}</div>`:'');
}
function tabelaEventos(eventos){
  return `<table class="tbl"><thead><tr><th style="text-align:left">Ação</th><th style="text-align:left">Quando</th><th style="text-align:left">Quem</th><th style="text-align:left">Motivo</th></tr></thead><tbody>${
    eventos.map(x=>`<tr><td style="text-align:left"><span class="statusbadge ${x.acao==='fechado'?'st-fechado':'st-aberto'}">${esc(x.acao)}</span></td><td style="text-align:left">${esc(fmtDT(x.em))}</td><td style="text-align:left">${esc(x.por||'—')}</td><td style="text-align:left">${esc(x.motivo||'—')}</td></tr>`).join('')
    ||'<tr><td colspan=4 style="color:#94a3b8">Sem registros.</td></tr>'}</tbody></table>`;
}

/* ---------- 6.4: AUDITORIA DE FECHAMENTO ----------
 * Substitui o `verLogFechamento` que lia array em memória. Aqui a trilha é
 * a do servidor: os últimos eventos de todas as empresas, com filtro por
 * empresa e por período. Visível para admin e analista — neste cliente os
 * dois têm o mesmo escopo, e auditoria que só o chefe enxerga não ajuda
 * quem precisa explicar o próprio fechamento. */
function viewAuditoria(){
  const a=state.aud;
  const empresas=db.empresas.filter(e=>e.razaoSocial).sort((x,y)=>String(x.razaoSocial).localeCompare(String(y.razaoSocial)));
  return `<div class="card"><div class="body">
    <div class="rowsplit">
      <div class="field"><label>Empresa</label>
        <select id="audEmpresa"><option value="">Todas</option>${empresas.map(e=>`<option value="${escAttr(e.id)}" ${a.empresaId===e.id?'selected':''}>${esc(e.razaoSocial)}</option>`).join('')}</select></div>
      <div class="field"><label>De</label><input id="audDe" value="${escAttr(isoParaData(a.de))}" data-mask="data" placeholder="dd/mm/aaaa" maxlength="10" inputmode="numeric"></div>
      <div class="field"><label>Até</label><input id="audAte" value="${escAttr(isoParaData(a.ate))}" data-mask="data" placeholder="dd/mm/aaaa" maxlength="10" inputmode="numeric"></div>
      <div class="field" style="display:flex;align-items:flex-end"><button class="btn" data-act="auditoriaFiltrar">Filtrar</button></div>
    </div>
    <div class="hint" style="margin-top:8px">Últimos 100 eventos, do mais recente para o mais antigo. A trilha é gravada pelo servidor e <b>não pode ser alterada pelo sistema</b> — nem por administrador.</div>
  </div></div>
  <div class="card" style="margin-top:14px"><div class="body" id="audBody">
    <div style="color:#94a3b8;font-size:13px">Carregando…</div>
  </div></div>`;
}
async function carregarAuditoria(){
  const alvo=document.getElementById('audBody'); if(!alvo)return;
  const sel=document.getElementById('audEmpresa'), de=document.getElementById('audDe'), ate=document.getElementById('audAte');
  if(sel) state.aud.empresaId=sel.value||'';
  // 15 — o campo mostra dd/mm/aaaa; a consulta continua em AAAA-MM-DD
  const deISO=de?dataParaISO(de.value):'', ateISO=ate?dataParaISO(ate.value):'';
  if(deISO===null||ateISO===null){ alvo.innerHTML='<div style="color:#dc2626;font-size:13px">Data inválida no filtro — use dd/mm/aaaa.</div>'; return; }
  if(de)  state.aud.de=deISO;
  if(ate) state.aud.ate=ateISO;
  alvo.innerHTML='<div style="color:#94a3b8;font-size:13px">Carregando…</div>';
  let linhas=[];
  try{
    linhas=await listarAuditoria({
      empresaId: state.aud.empresaId||null,
      /* O filtro do formulário é DATA e a coluna é timestamptz: sem o fim do
         dia, "até 05/09" descartaria tudo que aconteceu no dia 5. */
      de:  state.aud.de  ? state.aud.de+'T00:00:00' : null,
      ate: state.aud.ate ? state.aud.ate+'T23:59:59.999' : null,
      limite: 100,
    });
  }catch(err){
    console.error('auditoria', err);
    alvo.innerHTML='<div style="color:var(--red);font-size:13px">'+esc((err&&err.message)||String(err))+'</div>';
    return;
  }
  const nome=new Map(db.empresas.map(e=>[e.id, e.razaoSocial||'(sem nome)']));
  alvo.innerHTML=linhas.length?`<table class="tbl"><thead><tr>
      <th style="text-align:left">Empresa</th><th>Competência</th><th>Ação</th>
      <th style="text-align:left">Quem</th><th style="text-align:left">Quando</th><th style="text-align:left">Motivo</th></tr></thead><tbody>
    ${linhas.map(x=>`<tr>
      <td style="text-align:left">${x.empresa_id&&nome.has(x.empresa_id)
        ? `<button class="btn out sm" data-act="auditoriaIrPara" data-id="${escAttr(x.empresa_id)}" data-ano="${escAttr(String(x.ano))}" data-mes="${escAttr(String(x.mes))}">${esc(nome.get(x.empresa_id))}</button>`
        : `<span style="color:var(--muted)">${esc(x.empresa_id?'empresa excluída':'—')}</span>`}</td>
      <td>${x.mes!=null?MESES_ABR[x.mes]:'—'}/${esc(String(x.ano==null?'—':x.ano))}</td>
      <td><span class="statusbadge ${x.acao==='fechado'?'st-fechado':'st-aberto'}">${esc(x.acao)}</span></td>
      <td style="text-align:left">${esc(x.por||'—')}</td>
      <td style="text-align:left;font-size:11px">${esc(fmtDT(x.em))}</td>
      <td style="text-align:left;font-size:11px">${esc(x.motivo||'—')}</td></tr>`).join('')}
  </tbody></table>`
  :'<div style="color:#94a3b8;font-size:13px">Nenhum fechamento registrado no período.</div>';
}

/* ---------- GESTÃO DE FECHAMENTO ---------- */
function setG(k,v){ if(k==='gAno'||k==='gMes')state[k]=+v; else state.filtro[k]=v; render(); }
function viewGestao(){
  const anos=[]; const y=new Date().getFullYear(); for(let a=y+1;a>=y-6;a--)anos.push(a);
  const resps=responsaveis();
  let base=db.empresas.filter(e=>e.razaoSocial).map(e=>{ const l=getLancRO(e,state.gAno,state.gMes); const f=l.fechamento||{}; const dem=isDemais(e); const r= dem?drCalcComp(e,state.gAno,'m'+state.gMes):calc(l,e.metaComprasPct); const receita=dem?r.receita:r.receitas; const totDesp=dem?r.totalDespesas:r.totalDesp; const temDados=receita>0||totDesp>0; return {e,f,dem,receita,lucro:r.lucro,temDados,st:f.fechado?'fechado':(temDados?'aberto':'vazio')}; });
  if(state.filtro.resp) base=base.filter(x=>x.e.responsavel===state.filtro.resp);
  const nFech=base.filter(x=>x.st==='fechado').length, nAb=base.filter(x=>x.st==='aberto').length, nVaz=base.filter(x=>x.st==='vazio').length, nTot=base.length;
  let list=state.filtro.status? base.filter(x=>x.st===state.filtro.status): base.slice();
  list.sort((a,b)=>String(a.e.codigo||'zzz').localeCompare(String(b.e.codigo||'zzz'),'pt',{numeric:true}));
  return `<div class="toolbar">
    <div class="field"><label>Ano</label><select onchange="setG('gAno',this.value)">${anos.map(a=>`<option ${a===state.gAno?'selected':''}>${a}</option>`).join('')}</select></div>
    <div class="field"><label>Mês</label><select onchange="setG('gMes',this.value)">${MESES.map((m,i)=>`<option value="${i}" ${i===state.gMes?'selected':''}>${m}</option>`).join('')}</select></div>
    <div class="field"><label>Responsável</label><select onchange="setG('resp',this.value)"><option value="">Todos</option>${resps.map(r=>`<option ${state.filtro.resp===r?'selected':''}>${esc(r)}</option>`).join('')}</select></div>
  </div>
  <div class="chips">
    <div class="chip ${!state.filtro.status?'active':''}" onclick="setG('status','')">Todas <span class="n">${nTot}</span></div>
    <div class="chip c-green ${state.filtro.status==='fechado'?'active':''}" onclick="setG('status','fechado')">Fechado <span class="n">${nFech}</span></div>
    <div class="chip c-amber ${state.filtro.status==='aberto'?'active':''}" onclick="setG('status','aberto')">Aberto <span class="n">${nAb}</span></div>
    <div class="chip c-gray ${state.filtro.status==='vazio'?'active':''}" onclick="setG('status','vazio')">Sem dados <span class="n">${nVaz}</span></div>
  </div>
  <div class="scroll"><table class="tbl"><thead><tr><th>Código</th><th>Empresa</th><th>Responsável</th><th>Status</th><th>Receita</th><th>Resultado</th><th>Fechado em</th><th></th></tr></thead><tbody>
    ${list.length?list.map(x=>`<tr class="clik" data-act="abrirDREGestao" data-id="${esc(x.e.id)}">
      <td style="font-weight:700">${esc(x.e.codigo||'—')}</td>
      <td style="text-align:left">${esc(x.e.razaoSocial)}</td>
      <td style="text-align:left">${esc(x.e.responsavel||'—')}</td>
      <td><span class="statusbadge ${x.st==='fechado'?'st-fechado':x.st==='aberto'?'st-aberto':'st-vazio'}">${x.st==='fechado'?'Fechado':x.st==='aberto'?'Aberto':'Sem dados'}</span></td>
      <td>${fmtNum(x.receita)}</td>
      <td class="${x.lucro>=0?'pos':'neg'}">${fmtNum(x.lucro)}</td>
      <td style="font-size:11px">${x.f.fechado?fmtDT(x.f.em):'—'}</td>
      <td style="text-align:center"><button class="btn out sm" data-act="abrirDREGestao" data-id="${esc(x.e.id)}">Ver DRE</button></td>
    </tr>`).join(''):`<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px">Nenhuma empresa neste filtro.</td></tr>`}
  </tbody></table></div>`;
}
function isDemais(e){ return regimeDaEmpresa(e)!=='simples'; }   // 13.A: Lucro Presumido OU Lucro Real — mesma regra de sempre, agora num lugar só
function isPresumido(e){ return regimeDaEmpresa(e)==='presumido'; }
function isReal(e){ return regimeDaEmpresa(e)==='real'; }
function dreLinha(lab,val,cls,bold){ return `<tr class="${cls||''}"><td class="lbl ${bold?'b':''}">${lab}</td><td class="val ${cls||bold?'b':''}">${val}</td></tr>`; }
function dreWM(){ // marca d'água: logo com gradiente azul VIVO (uniforme, sem clip) — logo inteira + nome visíveis
  const P="M44,10 L10,58 L44,106 L44,86 L30,58 L44,30 Z M44,10 L110,10 L123,30 L44,30 Z M46,46 L134,46 L142,58 L134,70 L46,70 Z M44,86 L123,86 L110,106 L44,106 Z";
  return `<div class="dre-wm"><svg viewBox="0 0 156 116" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="wmG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#37B6EC"/><stop offset="1" stop-color="#1663B0"/></linearGradient></defs><path d="${P}" fill="url(#wmG)"/></svg><div class="dre-wm-name">CONCEITO</div></div>`; }
function dreSimplesHTML(e,ano,mes){
  const l=getLancRO(e,ano,mes); const r=calc(l,e.metaComprasPct);
  const SIC={compras:'box',fopag:'users',fgts:'dollar',proLabore:'briefcase',inssProLabore:'shield',irrfProLabore:'file',simples:'receipt',aluguel:'home',outrasDespesas:'dots',distribuicaoLucros:'pie'};
  const desp=CUSTOS.map(([k,lab])=>`<div class="dre2-row"><span class="ric">${dreIc(SIC[k]||'dots')}</span><span class="rlab">${lab}</span><span class="rval">${fmtBRL(l[k]||0)}</span></div>`).join('');
  return `<div class="dre2">
    <div class="dre2-hd"><h2>DRE MENSAL</h2><div class="dre2-div"><i></i><b></b><i></i></div><div class="dre2-razao">${esc(e.razaoSocial||'')}${e.cnpj?(' · '+esc(e.cnpj)):''}</div></div>
    <div class="dre2-ym"><div class="yy">${dreIc('cal')} ${ano}</div><div class="mm">${dreIc('cal')} ${MESES[mes]}</div></div>
    <div class="dre2-card">
      <div class="dre2-sec"><span class="ic">${dreIc('chart')}</span><h3>DEMONSTRATIVO</h3></div>
      ${dreWM2()}
      <div class="dre2-row rec"><span class="ric">${dreIc('trend')}</span><span class="rlab">RECEITAS</span><span class="rval">${fmtBRL(r.receitas)}</span></div>
      ${desp}
      <div class="dre2-total"><div class="t1">TOTAL DESPESAS</div><div class="t2">${fmtBRL(r.totalDesp)}</div></div>
    </div>
    <div class="dre2-card dre2-va">
      <div class="cell"><span class="cir">${dreIc('pct')}</span><div><div class="k">ALÍQUOTA DO SIMPLES</div><div class="v">${fmtPct(r.aliquota)}${r.aliquotaSuspeita?' ⚠️':''}</div></div></div>
      <div class="cell"><span class="cir">${dreIc('scales')}</span><div><div class="k">RECOMENDAÇÃO</div><div class="v"><span class="badge ${r.recomendacao==='COMPRAR'?'buy':'sell'}">${r.recomendacao}</span></div></div></div>
    </div>
    <div class="dre2-cbs"><span class="cir">${dreIc('chart')}</span><div class="txt"><div class="t">LUCRO DO MÊS</div><div class="v" ${r.lucro>=0?'':'style="color:#ff8a8a"'}>${fmtBRL(r.lucro)}</div><div class="s">${r.analise}${r.aliquotaSuspeita?' · ⚠️ ALÍQUOTA IMPLAUSÍVEL':''}</div></div></div>
  </div>`;
}
const DRE_IC={
  cal:'<path d="M3 4h18v18H3z"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  bank:'<path d="M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10"/><path d="M12 3l9 5H3z"/>',
  scales:'<path d="M12 3v18M7 21h10M5 7h14"/><path d="M5 7l-3 6a3 3 0 006 0zM19 7l-3 6a3 3 0 006 0z"/>',
  truck:'<path d="M1 5h13v11H1zM14 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="1.6"/><circle cx="17.5" cy="18.5" r="1.6"/>',
  box:'<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
  pie:'<circle cx="12" cy="12" r="9"/><path d="M12 12V3M12 12l7.8 4.5"/>',
  users:'<path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13A4 4 0 0116 11"/>',
  file:'<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  briefcase:'<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16"/>',
  trend:'<path d="M23 6l-9.5 9.5-5-5L1 18"/><path d="M17 6h6v6"/>',
  pct:'<path d="M19 5L5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  card:'<rect x="1" y="4" width="22" height="16" rx="3"/><path d="M1 10h22"/>',
  recycle:'<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0114.8-3.4L23 10M1 14l4.7 4.4A9 9 0 0020.5 15"/>',
  helmet:'<path d="M2 18a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1z"/><path d="M10 15V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v10"/><path d="M4 15v-3a6 6 0 0 1 6-6"/><path d="M14 6a6 6 0 0 1 6 6v3"/>',
  chart:'<path d="M3 3v18h18"/><path d="M7 15l3-4 3 2 4-6"/>',
  dollar:'<path d="M12 1v22"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/>',
  shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  receipt:'<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  home:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  dots:'<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'
};
function dreIc(name){ return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${DRE_IC[name]||''}</svg>`; }
function dreWM2(){ // marca d'água clara atrás do card de impostos (layout v3)
  const P="M44,10 L10,58 L44,106 L44,86 L30,58 L44,30 Z M44,10 L110,10 L123,30 L44,30 Z M46,46 L134,46 L142,58 L134,70 L46,70 Z M44,86 L123,86 L110,106 L44,106 Z";
  return `<div class="dre2-wm"><svg viewBox="0 0 156 116" xmlns="http://www.w3.org/2000/svg"><path d="${P}" fill="#0e2246"/></svg><div class="dre2-wm-name">CONCEITO</div></div>`; }
function dreDemaisHTML(e,ano,comp){
  const r=drCalcComp(e,ano,comp); const per=compLabel(comp);
  const rf=e.regimeFiscal||''; const reg=/real/i.test(rf)?'LUCRO REAL':(/presumid/i.test(rf)?'LUCRO PRESUMIDO':(rf?rf.toUpperCase():'LUCRO REAL'));
  const imp=[['users','PIS',r.pis],['pie','COFINS',r.cofins],['briefcase','IRPJ',r.irpj],['file','CSLL',r.csll],['truck','ICMS',r.icms],['box','IPI',r.ipi],['helmet','ISS',r.iss]];
  // 15 — um DRE só: PIS, COFINS e IPI são da empresa (filiais somadas); o crédito de ICMS aparece da matriz (MTZ) e de cada filial
  const pisM=drCampoComp(e,ano,comp,'creditoPIS'), cofinsM=drCampoComp(e,ano,comp,'creditoCOFINS');
  const fil=regimeSeparaFiliais(e)?(e.filiais||[]):[]; const ultimo=compMonths(comp).slice(-1)[0];
  const credIcms=[['recycle',fil.length?'CRÉDITO DE ICMS - MTZ':'CRÉDITO DE ICMS',r.creditoICMS]]
    .concat(fil.map(f=>['recycle','CRÉDITO DE ICMS - '+esc(String(f.apelido||fmtCnpj14(f.cnpj)).toUpperCase()),apurarICMSFilialEmpresa(e,ano,f.cnpj)[ultimo].transportar]));
  const cred=credIcms.concat([['users','CRÉDITO DE PIS',pisM],['box','CRÉDITO DE COFINS',cofinsM],['card','CRÉDITO DE IPI',drCampoComp(e,ano,comp,'creditoIPI')]]);
  const rowsHTML=(arr,cls)=>arr.map(([ic,lab,val])=>`<div class="dre2-row ${cls||''}"><span class="ric">${dreIc(ic)}</span><span class="rlab">${lab}</span><span class="rval">${fmtBRL(val||0)}</span></div>`).join('');
  return `<div class="dre2">
    <div class="dre2-hd"><h2>FECHAMENTO FISCAL · ${esc(reg)}</h2><div class="dre2-div"><i></i><b></b><i></i></div><div class="dre2-razao">${esc(e.razaoSocial||'')}</div></div>
    <div class="dre2-ym"><div class="yy">${dreIc('cal')} ${ano}</div><div class="mm">${dreIc('cal')} ${esc(per)}</div></div>
    <div class="dre2-card">
      <div class="dre2-sec"><span class="ic">${dreIc('bank')}</span><h3>IMPOSTOS</h3></div>
      ${dreWM2()}
      ${rowsHTML(imp)}
      <div class="dre2-total"><div class="t1">TOTAL IMPOSTOS</div><div class="t2">${fmtBRL(r.totalImpostos)}</div></div>
    </div>
    <div class="dre2-card dre2-va">
      <div class="cell"><span class="cir">${dreIc('trend')}</span><div><div class="k">VENDAS</div><div class="v">${fmtBRL(r.vendas)}</div></div></div>
      <div class="cell"><span class="cir">${dreIc('pct')}</span><div><div class="k">${isPresumido(e)?'CARGA TRIBUTÁRIA':'ALÍQUOTA'}</div><div class="v">${fmtPct(r.aliqEfetiva)}</div></div></div>
    </div>
    <div class="dre2-card">
      <div class="dre2-sec"><span class="ic">${dreIc('card')}</span><h3>CRÉDITOS</h3></div>
      ${rowsHTML(cred,'cred')}
    </div>
    <div class="dre2-cbs"><span class="cir">${dreIc('truck')}</span><div class="txt"><div class="t">CBS A TRANSPORTAR PARA ${ano+1}</div><div class="v">${fmtBRL(pisM+cofinsM)}</div></div></div>
  </div>`;
}
function drCampoComp(e,ano,comp,k){ return compMonths(comp).reduce((a,m)=>a+(Number(drGetLanc(e,ano,m)[k])||0),0); }
function drOutraOp(e,ano,comp){ return drCampoComp(e,ano,comp,'outrasDespesas2')+drCampoComp(e,ano,comp,'outrasDespesas3'); }
function abrirDRE(id, ano, comp){
  const e=db.empresas.find(x=>x.id===id); if(!e)return;
  // O Simples guarda o mês em state.mes; state.comp é do seletor do Lucro Presumido/Real e nasce no mês corrente.
  if(ano==null){ ano=state.ano; comp=isDemais(e)?state.comp:'m'+state.mes; }
  if(comp==null) comp='m'+(state.gMes!=null?state.gMes:state.mes);
  const dem=isDemais(e);
  const fechado = dem ? compFechado(e,ano,comp) : (function(){const l=getLancRO(e,ano,compMonths(comp)[0]); return l.fechamento&&l.fechamento.fechado;})();
  // 15 — Lucro Real com filial: DRE único, a matriz absorve as filiais (créditos de ICMS por estabelecimento)
  const html = dem ? dreDemaisHTML(e,ano,comp) : dreSimplesHTML(e,ano,compMonths(comp)[0]);
  const body=`<div id="dreCanvas">${html}</div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px">
      <span class="statusbadge ${fechado?'st-fechado':'st-aberto'}">${fechado?'FECHADO':'ABERTO'}</span>
      <span style="font-size:12px;color:var(--muted)">${compLabel(comp)}/${ano}</span>
      <div style="margin-left:auto;display:flex;gap:8px">
        <button class="btn out sm" onclick="copiarDRE()">📋 Copiar imagem</button>
        <button class="btn out sm" onclick="imprimirDRE()">🖨 Imprimir</button>
        <button class="btn sm" data-act="irParaDiag" data-id="${esc(e.id)}" data-ano="${esc(ano)}" data-comp="${esc(comp)}">Abrir no diagnóstico →</button>
      </div>
    </div>`;
  openPopup('', body);
}
function imprimirDRE(){ const el=document.getElementById('dreCanvas'); if(!el)return; const styles=document.querySelector('style').innerHTML; const logo=document.querySelector('svg[aria-hidden]').outerHTML; const w=window.open('','_blank','width=780,height=920'); if(!w){toast('Permita pop-ups para imprimir.','err');return;} w.document.write('<html><head><meta charset="utf-8"><title>DRE</title><style>'+styles+'</style></head><body style="padding:18px;background:#fff">'+logo+el.innerHTML+'<scr'+'ipt>setTimeout(function(){window.print();},350);</scr'+'ipt></body></html>'); w.document.close(); }
async function copiarDRE(){
  const el=document.getElementById('dreCanvas'); if(!el){ return; }
  if(typeof html2canvas==='undefined'){ toast('Biblioteca de imagem não carregou — use Imprimir.','err'); return; }
  toast('Gerando imagem do DRE...');
  try{
    const cv=await html2canvas(el, {scale:2, backgroundColor:'#ffffff', logging:false, useCORS:true});
    cv.toBlob(async b=>{
      try{ await navigator.clipboard.write([new ClipboardItem({'image/png':b})]); toast('DRE copiado como imagem ✓ — cole onde quiser (WhatsApp, e-mail...)','ok'); }
      catch(err){ const a=document.createElement('a'); a.href=URL.createObjectURL(b); a.download='DRE.png'; a.click(); toast('Imagem baixada (a cópia direta não é permitida neste navegador)','ok'); }
    },'image/png');
  }catch(err){ console.error(err); toast('Não consegui gerar a imagem — use Imprimir.','err'); }
}

/* ---------- POPUP ---------- */
function openPopup(title,html){ $('#popTitle').textContent=title; $('#popBody').innerHTML=html; $('#popup').classList.add('show'); }
function closePopup(){ $('#popup').classList.remove('show'); }

/* ============================ PERÍODO ============================ */
function periodSelector(){
  const anos=[]; const y=new Date().getFullYear(); for(let a=y+1;a>=y-6;a--)anos.push(a);
  return `<div class="rowsplit"><div class="field"><label>Ano</label><select onchange="setAno(this.value)">${anos.map(a=>`<option ${a===state.ano?'selected':''}>${a}</option>`).join('')}</select></div><div class="field"><label>Mês</label><select onchange="setMes(this.value)">${MESES.map((m,i)=>`<option value="${i}" ${i===state.mes?'selected':''}>${m}</option>`).join('')}</select></div></div>`;
}

/* ============================ PAINEL DO MÊS (DASHMENSAL) ============================ */
function accumulate(e,ano,ateMes){ const acc={receitas:0,totalDesp:0,lucro:0,difRs:0}; for(let m=0;m<=ateMes;m++){ const r=calc(getLancRO(e,ano,m),e.metaComprasPct); acc.receitas+=r.receitas;acc.totalDesp+=r.totalDesp;acc.lucro+=r.lucro;acc.difRs+=r.difRs; } return acc; }
function viewPainel(){
  if(!getEmp()) return viewEmpresas();   // 2.5: guard defensivo
  const e=getEmp(), l=getLanc(e,state.ano,state.mes), r=calc(l,e.metaComprasPct);
  const meta=(e.metaComprasPct==null?0.5:e.metaComprasPct);
  const acc=accumulate(e,state.ano,state.mes);
  const barW=Math.min(100,Math.max(0,r.pctCompras/meta*100));
  const bancos=(l.bancos||[]).filter(b=>Number(b.valor)>0);
  return periodSelector()+fechamentoBar(e)+(r.aliquotaSuspeita?`<div class="card" style="border-left:4px solid var(--red)"><div class="body" style="display:flex;gap:12px;align-items:center;color:#991b1b"><span style="font-size:22px">⚠️</span><div><b>Alíquota do Simples implausível (${fmtPct(r.aliquota)}).</b> O máximo real fica em torno de 33%. Isso indica dado errado neste mês: confira se a <b>Receita</b> (${fmtBRL(r.receitas)}) e o <b>Simples/DAS</b> (${fmtBRL(l.simples)}) foram importados corretamente — reimporte o PDF ou ajuste na aba <b>Lançamento</b>.</div></div></div>`:'')+`
  <div class="kpis">
    <div class="kpi t-blue"><div class="lbl">Receita do mês</div><div class="val">${fmtBRL(r.receitas)}</div><div class="sub">Acum. ${state.ano}: ${fmtBRL(acc.receitas)}</div></div>
    <div class="kpi ${r.lucro>=0?'t-green':'t-red'}"><div class="lbl">Lucro / Prejuízo</div><div class="val">${fmtBRL(r.lucro)}</div><div class="sub"><span class="badge ${r.analise==='LUCRO FISCAL'?'lucro':'prej'}">${r.analise}</span></div></div>
    <div class="kpi ${r.aliquotaSuspeita?'t-red':'t-amber'}"><div class="lbl">Alíquota do Simples</div><div class="val">${fmtPct(r.aliquota)}${r.aliquotaSuspeita?' ⚠️':''}</div><div class="sub">Simples: ${fmtBRL(l.simples)}</div></div>
    <div class="kpi t-purple"><div class="lbl">Recomendação</div><div class="val"><span class="badge ${r.recomendacao==='COMPRAR'?'buy':'sell'}">${r.recomendacao}</span></div><div class="sub">Índice: ${fmtBRL(r.difRs)}</div></div>
  </div>
  <div class="grid g2">
    ${chartCard('RECEITAS X DESPESAS ('+MESES[state.mes]+')', svgPieChart([{label:'RECEITAS',value:r.receitas},{label:'T= DESPESAS',value:r.totalDesp}]))}
    ${chartCard('RECEITAS x DESPESAS x L/P', svgPieChart([{label:'RECEITAS',value:r.receitas},{label:'T= DESPESAS',value:r.totalDesp},{label:'L/P',value:Math.max(0,r.lucro)}]))}
  </div>
  <div class="grid g2">
    <div class="card"><div class="head"><h3>DRE do mês — ${MESES[state.mes]}/${state.ano}</h3></div><div class="body" style="padding:0"><div class="scroll" style="border:none;box-shadow:none;border-radius:0">
      <table class="tbl"><tbody>
        <tr><td>RECEITAS</td><td>${fmtBRL(r.receitas)}</td></tr>
        ${CUSTOS.map(([k,lab])=>`<tr><td>${lab}</td><td>${fmtBRL(l[k])}</td></tr>`).join('')}
        <tr class="total"><td>T= DESPESAS</td><td>${fmtBRL(r.totalDesp)}</td></tr>
        <tr class="total"><td>LUCRO / PREJUÍZO</td><td class="${r.lucro>=0?'pos':'neg'}">${fmtBRL(r.lucro)}</td></tr>
      </tbody></table>
    </div></div></div>
    <div class="card"><div class="head"><h3>Indicadores & Recomendação</h3></div><div class="body">
      <div class="field" style="margin-bottom:14px"><label>% Compras sobre a receita (meta ${fmtPct(meta)})</label><div style="font-size:20px;font-weight:800">${fmtPct(r.pctCompras)}</div><div class="minibar"><i style="width:${barW}%;background:${r.pctCompras>meta?'var(--red)':'var(--green)'}"></i></div></div>
      <div class="grid g2">
        <div class="field"><label>Diferença (%)</label><div style="font-weight:700;color:${r.difPct>=0?'var(--green)':'var(--red)'}">${fmtPct(r.difPct)}</div></div>
        <div class="field"><label>Diferença / Índice (R$)</label><div style="font-weight:700;color:${r.difRs>=0?'var(--green)':'var(--red)'}">${fmtBRL(r.difRs)}</div></div>
        <div class="field"><label>Recomendação</label><div><span class="badge ${r.recomendacao==='COMPRAR'?'buy':'sell'}">${r.recomendacao}</span></div></div>
        <div class="field"><label>Análise</label><div><span class="badge ${r.analise==='LUCRO FISCAL'?'lucro':'prej'}">${r.analise}</span></div></div>
      </div>
      <div class="hint" style="margin:16px 0 0">${r.recomendacao==='COMPRAR'?'Comprando <b>abaixo</b> da meta. Recomendação: <b>COMPRAR</b>.':'Compras <b>acima</b> da meta. Recomendação: <b>VENDER</b> / segurar compras.'}</div>
    </div></div>
  </div>
  ${bancos.length?chartCard('BANCOS — '+MESES[state.mes], svgBarChart(bancos.map(b=>b.nome||'Banco'),[{name:'Saldo',data:bancos.map(b=>Number(b.valor)),color:CC[0]}])):''}
  <div class="card"><div class="head"><h3>Composição da operação</h3><span class="pill">${MESES[state.mes]}/${state.ano}</span></div><div class="body">
    <div class="grid g4">${COMPOSICAO.map(([k,lab])=>`<div class="field"><label>${lab}</label><div style="font-weight:700">${fmtBRL(l[k])}</div></div>`).join('')}
      <div class="field"><label>Estado de compra</label><div style="font-weight:700">${esc(l.estadoCompra)||'—'}</div></div>
      <div class="field"><label>Funcionários</label><div style="font-weight:700">${l.funcionarios||0}</div></div>
      <div class="field"><label>Sócios</label><div style="font-weight:700">${l.socios||0}</div></div></div>
    <div style="margin-top:16px;display:flex;gap:10px"><button class="btn out sm" onclick="setView('lancamento')">✎ Editar lançamento</button><button class="btn out sm" onclick="setView('pdf')">⭱ Importar de PDF</button></div>
  </div></div>`;
}

/* ============================ DASHBOARD ANUAL (DASHANUAL) ============================ */
function viewAnual(){
  if(!getEmp()) return viewEmpresas();   // 2.5: guard defensivo
  const e=getEmp(); const rows=yearRows(e,state.ano);
  const receitas=rows.map(r=>r.receitas), despesas=rows.map(r=>r.totalDesp), lp=rows.map(r=>r.lucro);
  const simples=[...Array(12)].map((_,m)=>Number(getLancRO(e,state.ano,m).simples)||0);
  const aliq=rows.map(r=>r.aliquota), pctc=rows.map(r=>r.pctCompras);
  const compras=[...Array(12)].map((_,m)=>Number(getLancRO(e,state.ano,m).compras)||0);
  const funcs=[...Array(12)].map((_,m)=>Number(getLancRO(e,state.ano,m).funcionarios)||0);
  const socs=[...Array(12)].map((_,m)=>Number(getLancRO(e,state.ano,m).socios)||0);
  const totRec=sum(receitas), totDesp=sum(despesas), totLP=sum(lp), totCompras=sum(compras);
  const anos=collectAnos(e);
  return `<div class="rowsplit"><div class="field"><label>Ano</label><select onchange="setAno(this.value)">${(anos.length?anos:[state.ano]).map(a=>`<option ${a===state.ano?'selected':''}>${a}</option>`).join('')}</select></div>
    <div style="margin-left:auto;align-self:center;color:#64748b;font-size:12px">Réplica da aba <b>DASHANUAL</b> — ${state.ano}</div></div>
  <div class="kpis">
    <div class="kpi"><div class="lbl">Receita anual</div><div class="val">${fmtBRL(totRec)}</div></div>
    <div class="kpi"><div class="lbl">Despesa anual</div><div class="val">${fmtBRL(totDesp)}</div></div>
    <div class="kpi ${totLP>=0?'good':'bad'}"><div class="lbl">Resultado L/P anual</div><div class="val">${fmtBRL(totLP)}</div></div>
    <div class="kpi"><div class="lbl">Simples pago no ano</div><div class="val">${fmtBRL(sum(simples))}</div></div>
  </div>
  ${chartCard('RECEITAS X DESPESAS ( MENSAL )', svgBarChart(MESES_ABR,[{name:'RECEITAS',data:receitas,color:CC[0]},{name:'DESPESAS',data:despesas,color:CC[1]}]))}
  <div class="grid g2">
    ${chartCard('SIMPLES PAGO EM REAL ( R$ )', svgBarChart(MESES_ABR,[{name:'SIMPLES',data:simples,color:CC[0]}]))}
    ${chartCard('RESULTADO L/P ( MENSAL )', svgBarChart(MESES_ABR,[{name:'L/P',data:lp,color:CC[0]}]))}
    ${chartCard('ALIQUOTA DO SIMPLES %', svgBarChart(MESES_ABR,[{name:'Alíquota',data:aliq,color:CC[4]}],'pct'))}
    ${chartCard('% COMPRAS S/ RECEITA', svgLineChart(MESES_ABR,pctc,CC[1],'pct'))}
  </div>
  <div class="grid g3">
    ${chartCard('ESTOQUE FISCAL ( ANUAL )', svgPieChart([{label:'RECEITA',value:totRec},{label:'COMPRAS',value:totCompras}]))}
    ${chartCard('RESULTADO L/P ( ANUAL )', svgPieChart([{label:'RECEITA',value:totRec},{label:'DESPESAS',value:totDesp},{label:'L/P',value:Math.max(0,totLP)}]))}
    ${chartCard('TOTAL RECEITAS X DESPESAS ( ANUAL )', svgPieChart([{label:'RECEITA',value:totRec},{label:'DESPESAS',value:totDesp}]))}
  </div>
  ${sum(funcs)+sum(socs)>0?chartCard('EVOLUÇÃO NR. ( FUNCIONÁRIOS x SÓCIOS )', svgBarChart(MESES_ABR,[{name:'FUNCIONÁRIOS',data:funcs,color:CC[0]},{name:'SÓCIOS',data:socs,color:CC[1]}])):''}`;
}

/* ============================ LANÇAMENTO ============================ */
function inp(l,k,lab,money){ const v=l[k]; return `<div class="field"><label>${lab}</label><input value="${money?fmtNum(v):esc(v)}" data-k="${k}" ${money?'data-money="1"':''} oninput="markDirty()"></div>`; }
function viewLancamento(){
  const e=getEmp(), l=getLanc(e,state.ano,state.mes);
  const fechado=(l.fechamento&&l.fechamento.fechado);
  return periodSelector()+fechamentoBar(e)+
  (fechado?`<div class="card" style="border-left:4px solid var(--green)"><div class="body" style="color:#0f766e;font-weight:600">🔒 Mês <b>FECHADO</b> — somente leitura. Os valores não podem ser alterados. ${can('reabrir')?'Use <b>↺ Reabrir</b> acima para editar.':'Para editar, peça a reabertura a um <b>administrador</b>.'}</div></div>`
   :`<div class="hint">Preencha os valores extraídos dos PDFs. Os campos calculados aparecem automaticamente no <b>Painel</b>, <b>Painel anual</b> e <b>Histórico</b>.</div>`)+`
  <form id="lancForm" onsubmit="return false"><fieldset ${fechado?'disabled':''} style="border:0;padding:0;margin:0;min-width:0">
  <div class="card"><div class="head"><h3>Receita e despesas — DRE</h3></div><div class="body">
    <div class="sechead">Receita</div><div class="grid g4">${inp(l,'receitas','RECEITAS',1)}</div>
    <div class="sechead">Despesas / custos</div><div class="grid g4">${CUSTOS.map(([k,lab])=>inp(l,k,lab,1)).join('')}</div>
  </div></div>
  <div class="card"><div class="head"><h3>Composição da operação</h3></div><div class="body"><div class="grid g4">${COMPOSICAO.map(([k,lab])=>inp(l,k,lab,1)).join('')}<div class="field"><label>ESTADO DE COMPRA</label><input value="${esc(l.estadoCompra)}" data-k="estadoCompra" oninput="markDirty()" placeholder="SP"></div></div></div></div>
  <div class="card"><div class="head"><h3>Quadro de pessoal & Bancos</h3></div><div class="body">
    <div class="grid g4"><div class="field"><label>FUNCIONÁRIOS</label><input value="${l.funcionarios||0}" data-k="funcionarios" data-int="1" oninput="markDirty()"></div><div class="field"><label>SÓCIOS</label><input value="${l.socios||0}" data-k="socios" data-int="1" oninput="markDirty()"></div></div>
    <div class="sechead">Bancos</div><div id="bancos">${(l.bancos||[]).map((b,i)=>bancoRow(b,i)).join('')}</div>
    <button class="btn out sm" type="button" onclick="addBanco()">+ Adicionar banco</button>
  </div></div>
  <div class="card"><div class="head"><h3>Observações</h3></div><div class="body"><div class="field"><textarea rows="3" data-k="obs" oninput="markDirty()" placeholder="Anotações do mês...">${esc(l.obs)}</textarea></div></div></div>
  ${fechado?'':`<div style="display:flex;gap:10px;justify-content:flex-end;position:sticky;bottom:14px"><button class="btn success" type="button" onclick="saveLanc()">💾 Salvar lançamento de ${MESES[state.mes]}/${state.ano}</button></div>`}
  </fieldset></form>`;
}
function bancoRow(b,i){ return `<div class="grid g2" style="margin-bottom:8px" data-banco="${i}"><div class="field"><label>Banco</label><input value="${esc(b.nome)}" data-bk="nome" oninput="markDirty()"></div><div class="field"><label>Valor</label><div style="display:flex;gap:6px"><input value="${fmtNum(b.valor)}" data-bk="valor" data-money="1" oninput="markDirty()"><button class="btn danger sm" type="button" onclick="rmBanco(${i})">✕</button></div></div></div>`; }
/* --------- 5.9 (R4): `dirty` deixa de gravar no mês errado ---------
 * `dirty` era marcado no formulário de lançamento e só era limpo em
 * `saveLanc`. Editar janeiro, navegar para março e fechar a aba fazia o
 * `beforeunload` gravar EM MARÇO os campos que o DOM tinha na hora — sem
 * aviso e sem chance de desfazer.
 *
 * Agora a marcação carrega O CONTEXTO da edição. Trocar de competência, de
 * empresa ou de aba pede confirmação e descarta; o flush automático só
 * acontece se o contexto ainda for o mesmo. */
let dirty=false, dirtyCtx=null;
function contextoEdicao(){ return [state.empId,state.view,state.nav,state.ano,state.mes,state.comp].join('|'); }
function markDirty(){ dirty=true; dirtyCtx=contextoEdicao(); }
function limparDirty(){ dirty=false; dirtyCtx=null; descartarRascunho(); }
/* Envolve toda navegação que pode abandonar edição não salva. */
function comAvisoDeSaida(acao){
  if(!dirty){ acao(); return; }
  confirmModal('Alterações não salvas',
    'Você alterou esta tela e ainda não clicou em Salvar.\n\nSair mesmo assim? As alterações serão descartadas.',
    ()=>{ limparDirty(); acao(); });
  $('#mMsg').style.whiteSpace='pre-wrap';
}
function setAno(v){ comAvisoDeSaida(()=>{ state.ano=+v; render(); }); }
function setMes(v){ comAvisoDeSaida(()=>{ state.mes=+v; render(); }); }
function setComp(v){ comAvisoDeSaida(()=>{ state.comp=v; render(); }); }
/* `visibilitychange` é mais confiável que `beforeunload`: em celular e em
 * troca de aba o `beforeunload` simplesmente não dispara. */
function flushPendente(){
  if(!dirty) return;
  /* Contexto diferente do que foi marcado = o DOM na tela NÃO é o do mês
     editado. Gravar aqui seria o bug R4 de volta. */
  if(dirtyCtx!==contextoEdicao()){ limparDirty(); return; }
  if(document.querySelector('#lancForm')){ const e=getEmp(); if(!e)return; collectLancInto(); persistirLancamento(e,state.ano,state.mes).then(ok=>{ if(ok)limparDirty(); }); }
}
function addBanco(){ markDirty(); collectLancInto(); const e=getEmp(),l=getLanc(e,state.ano,state.mes); if(!l.bancos)l.bancos=[]; l.bancos.push({nome:'',valor:0}); render(); }
function rmBanco(i){ markDirty(); collectLancInto(); const e=getEmp(),l=getLanc(e,state.ano,state.mes); l.bancos.splice(i,1); render(); }
function collectLancInto(){ const e=getEmp(); if(!e)return; const l=getLanc(e,state.ano,state.mes);
  document.querySelectorAll('#lancForm [data-k]').forEach(el=>{ const k=el.dataset.k; if(el.dataset.money)l[k]=parseNum(el.value); else if(el.dataset.int)l[k]=parseInt(el.value)||0; else l[k]=el.value; });
  if(document.querySelector('#bancos')){ const bancos=[]; document.querySelectorAll('#bancos [data-banco]').forEach(row=>{ bancos.push({nome:row.querySelector('[data-bk="nome"]').value,valor:parseNum(row.querySelector('[data-bk="valor"]').value)}); }); l.bancos=bancos; } }
async function saveLanc(){ const e=getEmp(); const l=getLancRO(e,state.ano,state.mes); if(l.fechamento&&l.fechamento.fechado){ toast('Mês FECHADO — reabra para editar.','err'); return; }
  collectLancInto();
  if(!await persistirLancamento(e,state.ano,state.mes)) return;   // 5.9: `dirty` só cai quando o servidor confirmou
  dirty=false; toast('Lançamento salvo ✓','ok'); }

/* ============================ HISTÓRICO ============================ */
function collectAnos(e){ const s=new Set([state.ano]); Object.keys(e.lancamentos||{}).forEach(k=>s.add(+k.slice(0,4))); return [...s].sort((a,b)=>b-a); }
function viewHistorico(){
  const e=getEmp(); const anos=collectAnos(e); const rows12=yearRows(e,state.ano);
  const linhas=[['receitas','RECEITA','money'],...CUSTOS.map(([k,lab])=>[k,lab,'money']),['__totalDesp','T= DESPESAS','moneyC'],['__lucro','L / P','moneyC'],['__pctCompras','% COMPRAS S/ RECEITA','pct'],['__difPct','DIFERENÇA (%)','pct'],['__difRs','DIFERENÇA (R$)','moneyC'],['__aliquota','ALÍQUOTA SIMPLES (%)','pct'],['__recomendacao','RECOMENDAÇÃO','txt'],['__analise','ANÁLISE','txt']];
  function val(li,m){ const [k]=li; const l=getLancRO(e,state.ano,m); const r=rows12[m]; if(k==='receitas')return r.receitas; if(k.startsWith('__'))return r[k.slice(2)]; return Number(l[k])||0; }
  function cell(li,m){ const [,,type]=li; const v=val(li,m);
    if(type==='txt')return `<td style="text-align:center">${v?`<span class="badge ${v==='COMPRAR'?'buy':v==='VENDER'?'sell':v==='LUCRO FISCAL'?'lucro':'prej'}">${v}</span>`:'—'}</td>`;
    if(type==='pct')return `<td class="${v>=0?'pos':'neg'}">${fmtPct(v)}</td>`;
    return `<td class="${type==='moneyC'?(v>=0?'pos':'neg'):''}">${fmtNum(v)}</td>`; }
  function totCell(li){ const [,,type]=li; if(type==='txt'||type==='pct')return '<td>—</td>'; let s=0; for(let m=0;m<12;m++)s+=val(li,m); return `<td class="${type==='moneyC'?(s>=0?'pos':'neg'):''}" style="font-weight:800">${fmtNum(s)}</td>`; }
  return `<div class="rowsplit"><div class="field"><label>Ano</label><select onchange="setAno(this.value)">${anos.map(a=>`<option ${a===state.ano?'selected':''}>${a}</option>`).join('')}</select></div><button class="btn out sm" style="margin-left:auto" onclick="exportCSV()">⭳ Exportar CSV do ano</button></div>
  <div class="scroll"><table class="tbl"><thead><tr><th>CONTROLE CONTÁBIL / ${state.ano}</th>${MESES_ABR.map(m=>`<th>${m}</th>`).join('')}<th>TOTAL</th></tr></thead><tbody>
    ${linhas.map(li=>{const t=li[0]==='__totalDesp'||li[0]==='__lucro'; return `<tr class="${t?'total':''}"><td>${li[1]}</td>${[...Array(12)].map((_,m)=>cell(li,m)).join('')}${totCell(li)}</tr>`;}).join('')}
  </tbody></table></div>
  <div class="card" style="margin-top:20px"><div class="head"><h3>Composição da operação — ${state.ano}</h3></div><div class="body" style="padding:0"><div class="scroll" style="border:none;box-shadow:none">
    <table class="tbl"><thead><tr><th>ITEM</th>${MESES_ABR.map(m=>`<th>${m}</th>`).join('')}<th>TOTAL</th></tr></thead><tbody>
    ${COMPOSICAO.map(([k,lab])=>{let tot=0; return `<tr><td>${lab}</td>${[...Array(12)].map((_,m)=>{const v=Number(getLancRO(e,state.ano,m)[k])||0;tot+=v;return `<td>${fmtNum(v)}</td>`;}).join('')}<td style="font-weight:800">${fmtNum(tot)}</td></tr>`;}).join('')}
    </tbody></table></div></div></div>`;
}

/* ============================ CADASTRO ============================ */
function cfield(e,k,lab,ph,w,attrs){ return `<div class="field" ${w?`style="grid-column:span ${w}"`:''}><label>${lab}</label><input value="${esc(e[k])}" data-c="${k}" placeholder="${ph||''}" ${attrs||''}></div>`; }   // 15 — attrs: máscara
function viewCadastro(){
  if(state.empId && !getEmp()) return viewEmpresas();   // 2.5: guard defensivo
  const e=getEmp(); const meta=(e.metaComprasPct==null?0.5:e.metaComprasPct);
  const back=state.nav==='cad-empresas'?`<div style="margin-bottom:14px"><button class="btn out sm" type="button" onclick="voltarLista()">← Voltar à lista de empresas</button></div>`:'';
  return `${back}<form id="cadForm" onsubmit="return false">
  <div class="card"><div class="head"><h3>Identificação</h3><span class="pill">Código = mesmo código do seu sistema contábil</span></div><div class="body">
    <div class="grid g4">
      ${cfield(e,'codigo','Código (sistema contábil)','ex.: 585')}
      <div class="field"><label>Regime fiscal</label><select data-c="regimeFiscal">${['Simples Nacional','MEI','Lucro Presumido','Lucro Real'].map(o=>`<option ${e.regimeFiscal===o?'selected':''}>${o}</option>`).join('')}</select></div>
      ${cfield(e,'responsavel','Responsável','Nome do responsável')}
      <div class="field"><label>Status</label><select data-c="ativo" data-bool="1"><option value="1" ${e.ativo!==false?'selected':''}>Ativo</option><option value="0" ${e.ativo===false?'selected':''}>Inativo</option></select></div>
      <div class="field"><label>Meta % compras s/ receita</label><input value="${(meta*100).toString().replace('.',',')}" data-c="metaComprasPct" data-pct="1" placeholder="50"></div>
    </div>
    <div class="sechead">CNPJ & atualização pela Receita Federal</div>
    <div class="cnpjrow" style="max-width:560px">
      <input id="cnpjLookup" data-c="cnpj" value="${esc(e.cnpj)}" placeholder="00.000.000/0000-00" onkeydown="if(event.key==='Enter'){event.preventDefault();doBuscarCNPJ();}">
      <button class="btn" type="button" id="cnpjBtn" onclick="doBuscarCNPJ()">🔎 Atualizar pela Receita</button>
    </div>
    <div id="cnpjStatus" style="margin-top:8px;font-size:12px;color:#64748b">Consulta a <b>BrasilAPI</b> (base da Receita) e preenche razão social, CNAE, natureza jurídica, abertura, <b>endereço completo</b>, capital social e sócios. <b>O número consultado sai do escritório</b> — é um serviço gratuito de terceiro, com limite de consultas por minuto. Nada é gravado sem você clicar em Salvar.</div>
  </div></div>
  ${isReal(e)?`<div class="card"><div class="head"><h3>Implantação — Saldo credor de IPI</h3><span class="pill">Só na 1ª apuração</span></div><div class="body">
    <div class="hint">Informe o <b>saldo credor de IPI acumulado</b> que a empresa trazia ao começar a usar o app, e a <b>competência</b> a partir da qual o app faz a apuração. Esse saldo entra como "saldo anterior" da 1ª competência; dos meses seguintes em diante ele é calculado automaticamente.</div>
    <div class="grid g4">
      <div class="field"><label>SALDO CREDOR DE IPI (implantação)</label><input value="${e.ipiImplantValor?fmtNum(e.ipiImplantValor):''}" data-c="ipiImplantValor" data-money="1" placeholder="0,00"></div>
      <div class="field"><label>COMPETÊNCIA INICIAL</label><input value="${esc(chaveParaCompetencia(e.ipiImplantComp))}" data-c="ipiImplantComp" data-mask="comp" placeholder="mm/aaaa" maxlength="7" inputmode="numeric"></div>
    </div>
  </div></div>`:''}
  ${isDemais(e)?cardImplantacaoIcms(e):''}
  ${regimeSeparaFiliais(e)?cardFiliais(e):''}
  <div class="card"><div class="head"><h3>📄 Preencher a partir de PDF</h3><span class="pill">PGDAS-D · Domínio · Acumulador · PIS/COFINS · Cartão CNPJ</span></div><div class="body">
    <div class="drop" id="cadDrop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16"/></svg><div><b>Arraste um ou vários PDFs</b> ou clique para escolher</div><div style="font-size:11px;margin-top:4px">Aceita <b>PGDAS-D</b>, <b>Relatório Domínio</b>, <b>Comparativo</b>, <b>Resumo por Acumulador</b> (matriz ou filial), <b>Demonstrativo PIS/COFINS</b> ou <b>Cartão CNPJ</b>. O 1º preenche o cadastro; vários lançam os meses de uma vez.</div></div>
    <div id="cadPdfStatus" style="margin-top:10px;font-size:12px;color:#64748b"></div>
  </div></div>
  <div class="card"><div class="head"><h3>Dados complementares</h3></div><div class="body"><div class="grid g4">
      ${cfield(e,'razaoSocial','Razão social','',2)}${cfield(e,'ie','Inscrição estadual')}${cfield(e,'im','Inscrição municipal')}
      ${cfield(e,'cnae','CNAE principal','',2)}${cfield(e,'ramo','Ramo de atividade','',2)}
      ${cfield(e,'endereco','Endereço','',4)}
      ${cfield(e,'dataAbertura','Data de abertura','dd/mm/aaaa',0,'data-mask="data" maxlength="10" inputmode="numeric"')}${cfield(e,'tipoJuridico','Tipo jurídico / Natureza','LTDA / SLU / EI')}${cfield(e,'capitalSocial','Capital social','0,00',0,'data-mask="moeda" inputmode="numeric"')}
  </div></div></div>
  <div class="card"><div class="head"><h3>Sócios</h3><button class="btn out sm" type="button" style="margin-left:auto" onclick="addSocio()">+ Sócio</button></div><div class="body"><div id="socios">${(e.socios||[]).map((s,i)=>socioBlock(s,i)).join('')||'<div style="color:#64748b;font-size:12px">Nenhum sócio cadastrado.</div>'}</div></div></div>
  <div style="display:flex;gap:10px;justify-content:space-between;position:sticky;bottom:14px"><button class="btn danger" type="button" onclick="delEmpresa()">🗑 Excluir empresa</button><button class="btn success" type="button" onclick="saveCad()">💾 Salvar cadastro</button></div>
  </form>`;
}
function socioBlock(s,i){ return `<div class="socio" data-socio="${i}"><button class="btn danger sm rm" type="button" onclick="rmSocio(${i})">✕</button><div class="grid g4">
    <div class="field" style="grid-column:span 2"><label>Nome do sócio ${i+1}</label><input value="${esc(s.nome)}" data-sk="nome"></div>
    <div class="field"><label>CPF</label><input value="${esc(s.cpf)}" data-sk="cpf"></div><div class="field"><label>Nascimento</label><input value="${esc(s.nascimento)}" data-sk="nascimento" placeholder="dd/mm/aaaa" data-mask="data" maxlength="10" inputmode="numeric"></div>
    <div class="field"><label>Cotas (R$)</label><input value="${esc(s.cotasValor)}" data-sk="cotasValor" data-mask="moeda" inputmode="numeric" placeholder="0,00"></div><div class="field"><label>Cotas (%)</label><input value="${esc(s.cotasPct)}" data-sk="cotasPct"></div>
    <div class="field" style="grid-column:span 2"><label>Qualificação / Endereço</label><input value="${esc(s.endereco)}" data-sk="endereco"></div></div></div>`; }
function collectCadInto(){ const e=getEmp(); if(!e)return; document.querySelectorAll('#cadForm [data-c]').forEach(el=>{ const k=el.dataset.c; if(el.dataset.pct)e[k]=(parseNum(el.value)||0)/100; else if(el.dataset.bool)e[k]=(el.value==='1'); else if(el.dataset.money)e[k]=parseNum(el.value); else if(el.dataset.mask==='comp'){ const c=competenciaParaChave(el.value); if(c!==null)e[k]=c; /* 15 — incompleta não sobrescreve; saveCad avisa */ } else e[k]=el.value; }); const socios=[]; document.querySelectorAll('#socios [data-socio]').forEach(b=>{ const o={}; b.querySelectorAll('[data-sk]').forEach(el=>o[el.dataset.sk]=el.value); socios.push(o); }); e.socios=socios;
  // 15 — implantação de ICMS da filial escolhida; CNPJ e nome da filial são editados pelo botão Editar, que grava na hora
  document.querySelectorAll('#cadForm [data-filimp]').forEach(el=>{ const i=(e.filiais||[]).findIndex(f=>f.cnpj===el.dataset.filimp); if(i<0)return; let v=el.dataset.money?parseNum(el.value):String(el.value||''); if(el.dataset.mask==='comp'){ v=competenciaParaChave(el.value); if(v===null)return; } e.filiais=e.filiais.slice(); e.filiais[i]=Object.assign({},e.filiais[i],{[el.dataset.fk]:v}); }); }
/* 15 — implantação do saldo credor de ICMS: da matriz e, no Lucro Real com filial, de cada filial (seletor). */
function cardImplantacaoIcms(e){
  const fil=regimeSeparaFiliais(e)?(e.filiais||[]):[]; const est=fil.some(f=>f.cnpj===state.cadEstabIcms)?state.cadEstabIcms:''; const f=est?fil.find(x=>x.cnpj===est):null;
  const seletor=fil.length?`<div class="field" style="max-width:420px;margin-bottom:10px"><label>ESTABELECIMENTO</label><select onchange="trocarEstabImplantacao(this.value)">${[['','Matriz'+(e.cnpj?' — '+esc(e.cnpj):'')]].concat(fil.map(x=>[x.cnpj,'Filial '+esc(fmtCnpj14(x.cnpj))+(x.apelido?' — '+esc(x.apelido):'')])).map(([v,lab])=>`<option value="${v}" ${est===v?'selected':''}>${lab}</option>`).join('')}</select></div>`:'';
  const campos=f
    ?`<div class="field"><label>SALDO CREDOR DE ICMS DA FILIAL (implantação)</label><input value="${f.icmsImplantValor?fmtNum(f.icmsImplantValor):''}" data-filimp="${esc(f.cnpj)}" data-fk="icmsImplantValor" data-money="1" placeholder="0,00"></div>
      <div class="field"><label>COMPETÊNCIA INICIAL</label><input value="${esc(chaveParaCompetencia(f.icmsImplantComp))}" data-filimp="${esc(f.cnpj)}" data-fk="icmsImplantComp" data-mask="comp" placeholder="mm/aaaa" maxlength="7" inputmode="numeric"></div>`
    :`<div class="field"><label>SALDO CREDOR DE ICMS (implantação)</label><input value="${e.icmsImplantValor?fmtNum(e.icmsImplantValor):''}" data-c="icmsImplantValor" data-money="1" placeholder="0,00"></div>
      <div class="field"><label>COMPETÊNCIA INICIAL</label><input value="${esc(chaveParaCompetencia(e.icmsImplantComp))}" data-c="icmsImplantComp" data-mask="comp" placeholder="mm/aaaa" maxlength="7" inputmode="numeric"></div>`;
  return `<div class="card"><div class="head"><h3>Implantação — Saldo credor de ICMS</h3><span class="pill">Só na 1ª apuração</span></div><div class="body">
    <div class="hint">Informe o <b>saldo credor de ICMS acumulado</b> que a empresa trazia ao começar a usar o app, e a <b>competência</b> a partir da qual o app faz a apuração. Esse saldo entra como "saldo anterior" da 1ª competência; dos meses seguintes em diante ele é calculado automaticamente.${fil.length?' Escolha o <b>estabelecimento</b>: cada filial tem o seu saldo. Se o Lançamento da filial tiver um saldo credor inicial digitado nesse mesmo mês, vale o do Lançamento.':''}</div>
    ${seletor}<div class="grid g4">${campos}</div>
  </div></div>`;
}
function trocarEstabImplantacao(v){ collectCadInto(); state.cadEstabIcms=v||''; render(); }
/* 15 — lista de filiais com editar (CNPJ e nome) e remover; os dois gravam na hora. */
function cardFiliais(e){
  const fil=e.filiais||[]; const lin='display:flex;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid #e2e8f0;';
  const linha=f=>state.editFilial===f.cnpj
    ?`<div style="${lin}align-items:flex-end">
        <div class="field" style="margin:0"><label>CNPJ da filial</label><input id="editFilCnpj" value="${esc(fmtCnpj14(f.cnpj))}" maxlength="18"></div>
        <div class="field" style="margin:0;flex:1;min-width:180px"><label>Nome da filial</label><input id="editFilApelido" value="${esc(f.apelido||'')}" maxlength="200" placeholder="ex.: Loja Centro"></div>
        <button class="btn success sm" type="button" data-act="salvarEdicaoFilial" data-cnpj="${esc(f.cnpj)}">Salvar filial</button>
        <button class="btn out sm" type="button" data-act="cancelarEdicaoFilial">Cancelar</button></div>`
    :`<div style="${lin}align-items:center">
        <span style="font-weight:700;min-width:160px">${esc(fmtCnpj14(f.cnpj))}</span>
        <span style="flex:1;min-width:120px;color:${f.apelido?'#0f172a':'#94a3b8'}">${f.apelido?esc(f.apelido):'sem nome'}</span>
        <button class="btn out sm" type="button" data-act="editarFilial" data-cnpj="${esc(f.cnpj)}" title="Editar CNPJ e nome">✏️ Editar</button>
        <button class="btn danger sm" type="button" data-act="removerFilial" data-cnpj="${esc(f.cnpj)}" title="Remover filial">✕ Remover</button></div>`;
  return `<div class="card"><div class="head"><h3>Filiais</h3><span class="pill">ICMS por filial</span></div><div class="body">
    <div class="hint">Filiais são cadastradas <b>automaticamente</b> quando chega um Resumo por Acumulador de CNPJ da mesma raiz, pelo documento da filial ou à mão, aqui embaixo. Só o <b>ICMS</b> é lançado por filial; faturamento, compras, PIS, COFINS e IPI continuam somados na matriz. Editar e remover gravam na hora.</div>
    ${fil.length?fil.map(linha).join(''):'<div style="color:#64748b;font-size:12px">Nenhuma filial cadastrada ainda.</div>'}
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px"><button class="btn out sm" type="button" data-act="escolherDocFilial">📄 Cadastrar filial por documento</button><input type="file" id="docFilialFile" accept="application/pdf" style="display:none"><span id="docFilialStatus" style="font-size:12px;color:#64748b">Envie o <b>Resumo por Acumulador da filial</b>: o app lê o CNPJ, cadastra a filial e importa o ICMS do mês.</span></div>
    <div class="rowsplit" style="margin-top:10px"><div class="field"><label>Incluir filial à mão (CNPJ)</label><input id="novaFilialCnpj" placeholder="00.000.000/0000-00" maxlength="18"></div><button class="btn out sm" type="button" data-act="incluirFilial" style="align-self:flex-end">+ Incluir filial</button></div>
  </div></div>`;
}
/* 14 — filial incluída à mão grava na hora, junto com os meses ABERTOS em que
   a parte dela precisou sair da matriz (Acumulador/EFD importados quando o
   CNPJ ainda não era filial). Mês fechado não muda. */
async function incluirFilialDaTela(){
  const e=getEmp(); if(!e)return; const campo=$('#novaFilialCnpj'); const cnpj=normCnpj(campo&&campo.value);
  const erro=validarFilialManual(e.cnpj, e.filiais, cnpj); if(erro){ toast(erro,'err'); return; }
  collectCadInto();
  e.filiais=garantirFilial(e.filiais,cnpj).filiais;
  const comps=separarFilialNosMesesAbertos(e.lancamentos, cnpj, e.filiais.map(f=>f.cnpj)).map(k=>{ const c=compDeChave(k); return [c.ano,c.mes]; });
  if(!await persistirEmpresa(e)) return;
  if(comps.length){ [...new Set(comps.map(c=>c[0]))].forEach(a=>recalcSaldoICMS(e,a)); if(!await persistirCompetencias(e,comps)) return; }
  toast('Filial '+fmtCnpj14(cnpj)+' incluída ✓'+(comps.length?' — '+comps.length+' mês(es) aberto(s) separado(s) da matriz':''),'ok'); atualizarTela();
}
/* 15 — remover filial com ou sem valores: apaga o ICMS e os PDFs dela nos
   meses abertos e refaz as somas da matriz. Mês fechado com valor dela trava. */
async function removerFilialDaTela(cnpj){
  const e=getEmp(); if(!e)return;
  const fechados=mesesFechadosDaFilial(e.lancamentos,cnpj);
  if(fechados.length){ toast('A filial tem valores em mês fechado ('+rotuloMesesFilial(fechados)+'). Reabra o mês para remover.','err'); return; }
  const f=(e.filiais||[]).find(x=>x.cnpj===cnpj)||{cnpj};
  collectCadInto();
  confirmModal('Remover filial', 'Remover a filial '+fmtCnpj14(cnpj)+(f.apelido?' ('+f.apelido+')':'')+'?'+(filialTemValor(e.lancamentos,cnpj)?' O ICMS dela e os PDFs importados dela nos meses abertos serão apagados, e faturamento e compras da matriz serão refeitos sem ela.':'')+' Não dá para desfazer.', async ()=>{
    const r=removerFilial(e.filiais, e.lancamentos, cnpj); if(r.erro){ toast(r.erro,'err'); return; }
    e.filiais=r.filiais; if(state.cadEstabIcms===cnpj) state.cadEstabIcms=''; if(state.editFilial===cnpj) state.editFilial=null;
    if(!await persistirEmpresa(e)) return;
    const comps=r.alteradas.map(k=>{ const c=compDeChave(k); return [c.ano,c.mes]; });
    if(comps.length){ [...new Set(comps.map(c=>c[0]))].forEach(a=>recalcSaldoICMS(e,a)); if(!await persistirCompetencias(e,comps)) return; }
    toast('Filial '+fmtCnpj14(cnpj)+' removida ✓'+(comps.length?' — '+comps.length+' mês(es) aberto(s) refeito(s)':''),'ok'); atualizarTela();
  });
}
/* 15 — editar filial: nome sempre; CNPJ só sem PDF importado e sem valor em mês fechado. */
function editarFilialDaTela(cnpj){ collectCadInto(); state.editFilial=cnpj; render(); const c=$('#editFilApelido'); if(c)c.focus(); }
function cancelarEdicaoFilial(){ state.editFilial=null; render(); }
async function salvarEdicaoFilialDaTela(cnpjAtual){
  const e=getEmp(); if(!e)return; const cc=$('#editFilCnpj'), cn=$('#editFilApelido');
  const novo={cnpj:cc?cc.value:cnpjAtual, apelido:cn?cn.value:''};
  collectCadInto();
  const r=editarFilial(e.cnpj, e.filiais, e.lancamentos, cnpjAtual, novo); if(r.erro){ toast(r.erro,'err'); return; }
  const cnpjNovo=normCnpj(novo.cnpj); e.filiais=r.filiais; if(state.cadEstabIcms===cnpjAtual) state.cadEstabIcms=cnpjNovo;
  if(!await persistirEmpresa(e)) return;
  if(r.alteradas.length && !await persistirCompetencias(e, r.alteradas.map(k=>{ const c=compDeChave(k); return [c.ano,c.mes]; }))) return;
  state.editFilial=null; toast('Filial '+fmtCnpj14(cnpjNovo)+' atualizada ✓','ok'); atualizarTela();
}
function addSocio(){ markDirty(); collectCadInto(); const e=getEmp(); if(!e.socios)e.socios=[]; e.socios.push({}); render(); }
function rmSocio(i){ markDirty(); collectCadInto(); const e=getEmp(); e.socios.splice(i,1); render(); }
async function saveCad(){ const e=getEmp(); if(!e){ toast('Nenhuma empresa selecionada.','err'); return; }
  const compRuim=[...document.querySelectorAll('#cadForm [data-mask="comp"]')].find(el=>competenciaParaChave(el.value)===null);   // 15
  if(compRuim){ toast('⚠ Competência inválida — use mm/aaaa (ex.: 08/2026).','err'); compRuim.focus(); compRuim.style.borderColor='#dc2626'; return; }
  collectCadInto(); if(!e.razaoSocial || !e.razaoSocial.trim()){ toast('⚠ Informe a Razão social para salvar.','err'); const inp=document.querySelector('#cadForm [data-c="razaoSocial"]'); if(inp){ inp.focus(); inp.style.borderColor='#dc2626'; } return; }
  if(!await persistirEmpresa(e)) return;
  dirty=false; setTop(e); renderEmpList(); toast('Cadastro salvo ✓','ok'); }

/* ============================ CONSULTA CNPJ ============================
   A consulta em si mudou de casa: src/data/cnpj.js. Ela virou regra pura
   (validação, timeout, cache, mensagem por código de erro) e ganhou teste —
   test/unit/cnpj.test.js. O que fica aqui é só a costura com a tela.

   O "fallback" para a ReceitaWS foi REMOVIDO, não esquecido: medido em
   09/09/2026, ela não devolve `access-control-allow-origin` para a origem
   do app, então o navegador nunca leu resposta dela. O `catch {}` vazio
   escondia isso e transformava um 429 da BrasilAPI na frase "sem internet
   ou rede do escritório bloqueando" — que mandava abrir chamado com o TI.
   ====================================================================== */
/* Débito 2.1 — o que a Receita responde não entra inteiro no cadastro.
   `src/data/cnpj.js` já cortou tamanho e conferiu o CNPJ; aqui fica a
   última regra, que é de NEGÓCIO: campo vazio não sobrescreve (o contador
   pode ter preenchido à mão o que a Receita não sabe, como Lucro Real ×
   Presumido), e `ativo` só muda quando a situação cadastral é uma das que
   a Receita realmente usa — `null` quer dizer "não mexa". */
function applyCNPJData(e,o){
  ['razaoSocial','cnpj','cnae','ramo','tipoJuridico','dataAbertura','endereco','capitalSocial','regimeFiscal']
    .forEach(k=>{ if(o[k])e[k]=o[k]; });
  if(o.socios&&o.socios.length)e.socios=o.socios;
  if(o.ativo===true||o.ativo===false)e.ativo=o.ativo;
}
async function doBuscarCNPJ(){
  const e0=getEmp(); if(!e0){ toast('Nenhuma empresa selecionada.','err'); return; }
  const inp=document.querySelector('#cnpjLookup'); const raw=inp?inp.value:''; const st=document.querySelector('#cnpjStatus');
  /* O botão trava enquanto a consulta roda. Sem isto, quem acha que travou
     clica de novo — e cada clique gasta da cota que o débito 2.2 mede em
     poucas consultas por minuto para o escritório inteiro. */
  const btn=document.querySelector('#cnpjBtn'); if(btn)btn.disabled=true;
  if(st){ st.innerHTML='⏳ Consultando a base da Receita...'; }
  collectCadInto();
  try{
    const o=await buscarCNPJ(raw);
    // dedup por CNPJ
    const dig=normCnpj(o.cnpj); let e=e0;
    const existente=db.empresas.find(x=>x.id!==e0.id && normCnpj(x.cnpj)===dig);
    if(existente){ const ehBranco=!e0.razaoSocial && semLancamentoReal(e0); if(ehBranco)await descartarEmpresaEmBranco(e0); state.empId=existente.id; e=existente; }
    applyCNPJData(e,o);
    /* NÃO grava: os dados da Receita entram no formulário e quem confirma é
       o usuário, no botão Salvar. O toast já dizia isso; antes ele mentia. */
    markDirty(); setTop(e); renderEmpList(); render();
    toast('Dados da Receita preenchidos ✓ — confira e clique em Salvar','ok');
  }catch(err){ const s=document.querySelector('#cnpjStatus'); if(s)s.innerHTML='<span style="color:#dc2626">✕ '+esc(err.message)+'</span>'; toast('Falha na consulta do CNPJ.','err'); }
  finally{ const b=document.querySelector('#cnpjBtn'); if(b)b.disabled=false; }
}
/* A dedup por CNPJ descarta a empresa em branco que o "Nova empresa" acabou
   de criar. Ela JÁ EXISTE no servidor — tirar só do array local a faria
   voltar no próximo carregamento. É o A5 em miniatura. */
function semLancamentoReal(e){
  return Object.values((e&&e.lancamentos)||{}).every(l=>
    Object.keys(l||{}).every(k=>
      k==='icmsSaldoAnt'||k==='icmsTransportar'||k==='icmsRecolher'||k==='temApurICMS'||k==='_id'||k==='_versao'||
      l[k]===0||l[k]===''||l[k]==null||(Array.isArray(l[k])&&!l[k].length)));
}
async function descartarEmpresaEmBranco(e){
  if(!e) return;
  await gravarComAviso(()=>excluirEmpresa(e.id, e._versao),'descarte da empresa em branco');
  db.empresas=db.empresas.filter(x=>x.id!==e.id);
}
function novaEmpresaObj(){ return {id:uid(),codigo:'',razaoSocial:'',cnpj:'',responsavel:'',regimeFiscal:'Simples Nacional',metaComprasPct:0.5,socios:[],lancamentos:{}}; }
function irParaEditar(id){ const e=novaEmpresaObj(); if(id)return; } // placeholder (não usado)
async function abrirNovaCadastro(prep){
  const e=novaEmpresaObj();
  /* A empresa nasce NO SERVIDOR. Empurrá-la para a lista antes de gravar era
     o que fazia o usuário preencher um cadastro inteiro para descobrir no
     fim que nada tinha sido aceito. */
  if(!await persistirEmpresa(e)) return;
  db.empresas.push(e);
  state.nav='cad-empresas'; state.empId=e.id; renderSideNav(); renderTop(); render(); if(prep)setTimeout(prep,160); }
function newEmpresa(){ abrirNovaCadastro(); toast('Nova empresa — preencha o cadastro (código e responsável inclusos).'); }
function newEmpresaPDF(){ abrirNovaCadastro(()=>{ const i=$('#cadPdfFile'); if(i)i.click(); }); toast('Selecione o PDF (PGDAS-D, Relatório Domínio ou Cartão CNPJ).'); }
function newEmpresaCNPJ(){ abrirNovaCadastro(()=>{ const i=document.querySelector('#cnpjLookup'); if(i)i.focus(); }); toast('Digite o CNPJ e clique em Atualizar pela Receita.'); }
function irParaDiag(id, ano, mes){ const e=db.empresas.find(x=>x.id===id); if(!e)return; closePopup(); if(ano!=null)state.ano=+ano; if(mes!=null)state.mes=+mes; state.nav=navDoRegime(regimeDaEmpresa(e)); renderSideNav(); abrirDiag(id); }
/* 5.5 (A5): excluir passou a ser uma marcação no servidor, não um filtro no
   array local. Era o filtro local que fazia a empresa RESSUSCITAR no
   próximo carregamento — o sync era upsert-only e nunca soube da exclusão.
   Como agora é `excluido_em`, o histórico contábil fica preservado e um
   administrador consegue desfazer. */
function delEmpresa(){ const e=getEmp(); if(!e)return;
  confirmModal('Excluir empresa',`Excluir "${e.razaoSocial||'(sem nome)'}" e todos os lançamentos?\n\nO registro é marcado como excluído e some do sistema. O histórico é preservado no servidor — só um administrador consegue restaurar.`,async ()=>{
    const ok=await gravarComAviso(()=>excluirEmpresa(e.id, e._versao),'exclusão da empresa');
    if(!ok) return;
    db.empresas=db.empresas.filter(x=>x.id!==e.id);
    state.empId=null; state.nav='cad-empresas'; descartarRascunho(); dirty=false;
    renderSideNav(); renderTop(); render(); toast('Empresa excluída.'); });
  $('#mMsg').style.whiteSpace='pre-wrap'; }
function initCadPdf(){ const df=$('#docFilialFile'); if(df) df.onchange=ev=>{ if(ev.target.files.length)cadastrarFilialPorDocumento(ev.target.files[0]); ev.target.value=''; };   // 15
  const drop=$('#cadDrop'); const file=$('#cadPdfFile'); if(!drop)return;
  drop.onclick=()=>file.click();
  file.onchange=ev=>{ if(ev.target.files.length)readCadPDFs(ev.target.files); ev.target.value=''; };
  ['dragover','dragenter'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('drag');}));
  ['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('drag');}));
  drop.addEventListener('drop',e=>{ const fs=[...e.dataTransfer.files].filter(f=>f.type==='application/pdf'); if(fs.length)readCadPDFs(fs); else toast('Solte um ou mais PDFs.','err'); }); }
/* 15 — reconhece o documento como a aba Importar PDF: Resumo dos Impostos, Resumo por Acumulador e
   Demonstrativo PIS/COFINS pela leitura posicional; os demais pelo texto (parseDoc). Antes, o Cadastro
   só usava parseDoc: o Acumulador caía no leitor de Cartão CNPJ e o da filial trocava o CNPJ da empresa. */
async function lerDocumentoPDF(f){
  const text=await pdfText(f);
  if(/RESUMO\s+DOS\s+IMPOSTOS\s+(LAN[ÇC]ADOS|CALCULADOS)/i.test(text)) return {text, o:parseResumoImpostos(await pdfPositions(f))};
  if(/RESUMO POR ACUMULADOR/i.test(text)) return {text, o:parseAcumulador(await pdfPositions(f))};
  if(/Cr[ée]dito para o Per[íi]odo Seguinte|DEMONSTRATIVO DA APURA[ÇC][ÃA]O DO (PIS|COFINS)/i.test(text)){ const pages=await pdfPositions(f); return {text, o:parseEFDPisCofins(pages.map(p=>reconstructRows(p).join(' ')).join(' '))}; }
  return {text, o:parseDoc(text, f.name)};
}
/* 15 — Filiais › documento da filial: o Resumo por Acumulador dela cadastra a filial e importa o ICMS do
   mês (faturamento e compras somam na matriz, como na aba Importar PDF). Mês fechado: só cadastra. */
async function cadastrarFilialPorDocumento(f){
  const e=getEmp(); if(!e)return; const st=$('#docFilialStatus');
  const falha=msg=>{ const s=$('#docFilialStatus'); if(s)s.innerHTML='<span style="color:#dc2626;font-weight:600">⛔ '+esc(msg)+'</span>'; toast('⛔ '+msg,'err'); };
  if(!window.pdfjsLib) return falha('Leitor de PDF não carregou (sem internet).');
  if(st) st.textContent='Lendo "'+f.name+'"...';
  let o=null; try{ o=(await lerDocumentoPDF(f)).o; }catch(err){ console.error(err); }
  if(!o || o.tipo!=='acumulador') return falha('Envie o Resumo por Acumulador da filial (Domínio).');
  const c=classificarCnpjDoc(e.cnpj,o.cnpj);
  if(c==='sem-cnpj-empresa') return falha('Cadastre o CNPJ da empresa antes de incluir filial.');
  if(c==='sem-cnpj-doc') return falha('Não encontrei o CNPJ no documento.');
  if(c==='raiz-diferente') return falha('O CNPJ do documento ('+o.cnpj+') é de outra raiz. A filial precisa ter a mesma raiz da empresa.');
  if(c==='matriz') return falha('Este é o Resumo por Acumulador da própria empresa (matriz). Use "Preencher a partir de PDF" ou a aba Importar PDF.');
  if(o.mes==null) return falha('Não identifiquei o período no documento.');
  collectCadInto();
  const cnpj=normCnpj(o.cnpj); const nova=!(e.filiais||[]).some(x=>x.cnpj===cnpj);
  const l=(e.lancamentos||{})[keyMes(o.ano,o.mes)]; const fechado=!!(l&&l.fechamento&&l.fechamento.fechado);
  if(nova) e.filiais=garantirFilial(e.filiais,cnpj).filiais;
  const r=fechado?null:applyDocMes(e,o); const importou=!fechado&&!(r&&r.bloqueado);
  if(!await persistirEmpresa(e)) return;
  if(importou && !await persistirLancamento(e,o.ano,o.mes)) return;
  const per=MESES[o.mes]+'/'+o.ano;
  const msg='Filial '+fmtCnpj14(cnpj)+(nova?' cadastrada':' já estava cadastrada')+(importou?' — ICMS de '+per+' importado ✓':' — '+per+' está FECHADO, o ICMS não foi importado');
  toast(msg, importou?'ok':'err'); atualizarTela();
  const s2=$('#docFilialStatus'); if(s2) s2.innerHTML='<span style="color:'+(importou?'#0f766e':'#b45309')+';font-weight:600">'+esc(msg)+'</span>';
}
async function readCadPDFs(files){ files=[...files]; await readCadPDF(files[0]); if(files.length<2)return;
  const e=getEmp(); let extra=0; const comps=[]; const nFil=(e.filiais||[]).length;
  for(let i=1;i<files.length;i++){ try{ const {o}=await lerDocumentoPDF(files[i]);
      /* 15 — Acumulador, EFD e Resumo dos Impostos aceitam matriz e filial da mesma raiz (applyDocMes separa o ICMS da filial);
         Folha e Comparativo seguem só do mesmo CNPJ, porque sobrescrevem o mês da matriz. Mês bloqueado não conta. */
      const doGrupo=o&&(o.tipo==='acumulador'||o.tipo==='efdpiscofins'||o.tipo==='resumoimpostos');
      if(o && o.mes!=null && (!o.cnpj || !normCnpj(e.cnpj) || normCnpj(e.cnpj)===normCnpj(o.cnpj) || (doGrupo && cnpjRaiz(e.cnpj)===cnpjRaiz(o.cnpj)))){ const r=applyDocMes(e,o); if(!(r&&r.bloqueado)){ (o.tipo==='resumoimpostos'?o.competencias.map(c=>[c.ano,c.mes]):[[o.ano,o.mes]]).forEach(c=>comps.push(c)); extra++; } }
    }catch(err){ console.error('PDF em lote', err); } }
  if((e.filiais||[]).length!==nFil && !await persistirEmpresa(e)) return;   // filial nova antes dos meses
  if(extra){ if(!await persistirCompetencias(e,comps)) return; atualizarTela(); const s=$('#cadPdfStatus'); if(s)s.innerHTML+=`<div style="color:#0f766e;margin-top:6px">✓ +${extra} documento(s) importado(s) dos demais PDFs.</div>`; toast('+'+extra+' documento(s) importado(s) ✓','ok'); } }
async function readCadPDF(f){
  const st=$('#cadPdfStatus'); if(!window.pdfjsLib){ st.innerHTML='<span style="color:#dc2626">Leitor de PDF não carregou (sem internet). Preencha manualmente.</span>'; return; }
  st.textContent='Lendo "'+f.name+'"...';
  try{ const lido=await lerDocumentoPDF(f); const text=lido.text;
    collectCadInto();
    const pg=lido.o;
    if(pg){  // ---- documento reconhecido (PGDAS-D / Domínio / Comparativo / Acumulador / PIS-COFINS / Resumo dos Impostos) ----
      const existente=db.empresas.find(x=>x.id!==state.empId && pg.cnpj && normCnpj(x.cnpj)===normCnpj(pg.cnpj));
      let alvo=getEmp();
      const ehBranco = alvo && !alvo.razaoSocial && semLancamentoReal(alvo);
      if(existente){ if(ehBranco){ await descartarEmpresaEmBranco(getEmp()); } state.empId=existente.id; alvo=existente; }
      const nFil=(alvo.filiais||[]).length;
      const daFilial=pg.tipo==='acumulador'&&regimeSeparaFiliais(alvo)&&classificarCnpjDoc(alvo.cnpj,pg.cnpj)==='filial';   // 15 — o Acumulador da filial separa o ICMS e não mexe no CNPJ da empresa
      applyDocCadastro(alvo,pg);
      const bloq=applyDocMes(alvo,pg); const bloqueado=!!(bloq&&bloq.bloqueado);   // mês bloqueado (fechado, outra raiz de CNPJ): o cadastro grava, o mês não
      const compsDoc=pg.tipo==='resumoimpostos'?(pg.competencias||[]).map(c=>[c.ano,c.mes]):(pg.mes!=null?[[pg.ano,pg.mes]]:[]);
      if(pg.mes!=null && !bloqueado){ state.ano=pg.ano; state.mes=pg.mes; }
      if(!await persistirEmpresa(alvo)) return;
      if(compsDoc.length && !bloqueado && !await persistirCompetencias(alvo,compsDoc)) return;
      renderEmpList(); setTop(alvo); atualizarTela();
      const st2=$('#cadPdfStatus');
      if(bloqueado){ const motivo=bloq.motivo==='fechado'?(MESES[pg.mes]+'/'+pg.ano+' está FECHADO — reabra para atualizar'):bloq.motivo==='cnpj'?('o CNPJ '+pg.cnpj+' é de raiz diferente da empresa'):bloq.motivo==='regime'?'o Resumo dos Impostos só vale para empresas do Lucro Presumido':bloq.motivo==='resumo-filial'?'este Resumo dos Impostos é da filial; importe o Resumo consolidado da matriz':'cadastre o CNPJ da empresa antes de importar';
        if(st2)st2.innerHTML=`<div style="color:#dc2626;font-weight:600">⛔ ${esc(pg.tipoNome)} reconhecido, mas o mês não foi importado: ${esc(motivo)}.</div>`;
        toast('⛔ Mês não importado: '+esc(motivo),'err'); return; }
      const filialTxt=daFilial?`<div class="hint" style="border-left-color:#2563eb;color:#1e3a8a;background:#eff6ff">🏢 <b>Filial ${esc(fmtCnpj14(normCnpj(pg.cnpj)))}</b>${(alvo.filiais||[]).length!==nFil?' <b>cadastrada</b>':''}: ICMS separado na filial; faturamento e compras somados à matriz.</div>`:'';
      const acoes=(pg.mes!=null)?`<div style="margin-top:10px;display:flex;gap:8px"><button class="btn success sm" onclick="setView('painel')">Ver painel de ${MESES[pg.mes]}/${pg.ano}</button><button class="btn out sm" onclick="setView('lancamento')">Conferir lançamento</button></div>`:'';
      if(st2)st2.innerHTML=`<div style="color:#0f766e;font-weight:600;margin-bottom:8px">✓ ${esc(pg.tipoNome)} reconhecido${existente?' — empresa já existia, dados atualizados':''}.</div>`+filialTxt+docResumo(pg)+acoes;
      toast('Importado: '+pg.tipoNome+(daFilial?' (filial)':'')+(pg.mes!=null?' · '+MESES[pg.mes]+'/'+pg.ano:'')+' ✓','ok');
      return;
    }
    // ---- fallback: Cartão CNPJ / Contrato Social ----
    const d=extractCadastro(text); const e=getEmp(); let n=0;
    Object.keys(d).forEach(k=>{ if(d[k]){ e[k]=d[k]; n++; } });
    /* Só preenche a tela — a mensagem manda clicar em Salvar, e agora é
       verdade. Antes gravava por baixo e pedia para salvar de novo. */
    if(n)markDirty();
    render(); const st2=$('#cadPdfStatus'); if(st2)st2.innerHTML=n?`✓ <b>${n}</b> campo(s) preenchido(s) a partir de <b>${esc(f.name)}</b>. Confira e clique em <b>Salvar cadastro</b>.`:`Li o PDF mas não reconheci os campos padrão. Preencha manualmente.`;
    if(n)toast(n+' campo(s) preenchido(s) do PDF ✓','ok');
  }catch(err){ console.error(err); const s=$('#cadPdfStatus'); if(s)s.innerHTML='<span style="color:#dc2626">Não consegui ler este PDF (pode ser imagem/digitalizado). Preencha manualmente.</span>'; }
}
function clean(s){ return (s||'').replace(/\s+/g,' ').trim(); }
function extractCadastro(text){
  const t=text.replace(/ /g,' ').replace(/\s+/g,' ');
  const out={};
  const cnpj=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(cnpj)out.cnpj=cnpj[0];
  let m;
  m=t.match(/NOME EMPRESARIAL\s*:?\s*(.+?)\s*(?:T[IÍ]TULO DO ESTABELECIMENTO|NOME DE FANTASIA|PORTE|DATA DE ABERTURA|C[ÓO]DIGO E DESCRI)/i); if(m)out.razaoSocial=clean(m[1]);
  if(!out.razaoSocial){ m=t.match(/(?:RAZ[ÃA]O SOCIAL|DENOMINA[ÇC][ÃA]O)\s*:?\s*(.+?)\s*(?:CNPJ|NIRE|COM SEDE|,)/i); if(m)out.razaoSocial=clean(m[1]); }
  m=t.match(/ATIVIDADE ECON[ÔO]MICA PRINCIPAL\s*:?\s*([\d\.\-\/]{7,}\s*-\s*.+?)\s*(?:C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DAS ATIVIDADES|C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DA NATUREZA|LOGRADOURO)/i); if(m){ out.cnae=clean(m[1]); out.ramo=clean(m[1].replace(/^[\d\.\-\/]+\s*-\s*/,'')); }
  m=t.match(/NATUREZA JUR[ÍI]DICA\s*:?\s*(.+?)\s*(?:LOGRADOURO|ENTE FEDERATIVO|DATA|N[ÚU]MERO)/i); if(m)out.tipoJuridico=clean(m[1]);
  m=t.match(/DATA DE ABERTURA\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i); if(m)out.dataAbertura=m[1];
  const log=t.match(/LOGRADOURO\s*:?\s*(.+?)\s*N[ÚU]MERO\s*:?\s*(.+?)\s*(?:COMPLEMENTO\s*:?\s*(.*?)\s*)?CEP\s*:?\s*([\d\.\-]+)\s*BAIRRO(?:\/DISTRITO)?\s*:?\s*(.+?)\s*MUNIC[ÍI]PIO\s*:?\s*(.+?)\s*UF\s*:?\s*([A-Z]{2})/i);
  if(log){ const compl=clean(log[3])&&clean(log[3])!=='****'?', '+clean(log[3]):''; out.endereco=`${clean(log[1])}, ${clean(log[2])}${compl} - ${clean(log[5])}, ${clean(log[6])}/${log[7]} - CEP ${log[4]}`; }
  m=t.match(/INSCRI[ÇC][ÃA]O ESTADUAL\s*:?\s*([\d\.\-\/]{6,})/i); if(m)out.ie=clean(m[1]);
  m=t.match(/INSCRI[ÇC][ÃA]O MUNICIPAL\s*:?\s*([\d\.\-\/]{4,})/i); if(m)out.im=clean(m[1]);
  m=t.match(/CAPITAL SOCIAL\s*(?:R\$)?\s*:?\s*(?:de\s*)?(?:R\$)?\s*([\d\.]+,\d{2})/i); if(m)out.capitalSocial='R$ '+m[1];
  return out;
}
function showRawCad(txt){ confirmModal('Texto extraído do PDF', txt.slice(0,1500)+'…', ()=>{}); $('#mMsg').style.whiteSpace='pre-wrap'; $('#mMsg').style.fontFamily='ui-monospace,monospace'; $('#mMsg').style.fontSize='11px'; $('#mMsg').style.maxHeight='300px'; $('#mMsg').style.overflow='auto'; }

/* ============================ PARSERS DE PDF (PGDAS-D · Domínio Simples · Comparativo) ============================ */
function normCnpj(s){ return String(s||'').replace(/\D/g,''); }
function cnpjRaiz(s){ return normCnpj(s).slice(0,8); }            // 8 primeiros dígitos = matriz+filiais do mesmo grupo
function cnpjFilial(s){ const d=normCnpj(s); return d.length>=12?d.slice(8,12):''; }   // sufixo 0001/0002...
const ACUM_FIELDS=['receita','compras','outrasDespesas2','outrasDespesas3','creditoICMSmes','vendasReceita','icmsDebito','icmsDebitoRemessas','creditoIcmsRemDevol','devolucao'];
// Acumula por CNPJ da mesma raiz (matriz + filiais): guarda snapshot por filial e recalcula o campo = SOMA de todas as filiais
function aplicarGrupo(l,o,campos){
  l.grupo=l.grupo||{}; const g=(l.grupo[o.tipo]=l.grupo[o.tipo]||{});
  const key=normCnpj(o.cnpj)||'unico';
  const snap={}; campos.forEach(k=>{ if(o[k]!=null)snap[k]=Number(o[k])||0; }); g[key]=snap;   // reimportar a mesma filial substitui a dela
  campos.forEach(k=>{ let s=0; Object.keys(g).forEach(kk=>{ s+=Number(g[kk][k])||0; }); l[k]=s; }); // total do grupo
}
function parseDoc(raw, filename){
  const t=raw.replace(/\s+/g,' ').trim();
  if(/Comparativo de Entradas e Sa[íi]das/i.test(t)) return parseComparativo(t, filename);
  if(/Cr[ée]dito para o Per[íi]odo Seguinte|DEMONSTRATIVO DA APURA[ÇC][ÃA]O DO (PIS|COFINS)/i.test(t)) return parseEFDPisCofins(t);
  if(/EXTRATO MENSAL|Total Geral Proventos|Folha de Pagamento|Folha de Pr[óo]-?\s?Labore|N[úu]mero de empregados|Total de S[óo]cios/i.test(t)) return parseFolha(t, filename);
  if(/Extrato do Simples Nacional|PGDAS-?D|Programa Gerador do Documento de Arrecada[çc][ãa]o do Simples Nacional|Per[íi]odo de Apura[çc][ãa]o \(PA\)|Receita Bruta Informada/i.test(t)) return parsePGDASD(t, filename);
  if(/Simples Nacional a recolher|Receita Tributada Total/i.test(t)) return parseDominio(t, filename);
  return null;
}
/* ===== LUCRO REAL: Resumo por Acumulador (extração POSICIONAL) + EFD PIS/COFINS ===== */
async function pdfPositions(f){ const buf=await f.arrayBuffer(); const pdf=await pdfjsLib.getDocument({data:buf}).promise; const pages=[]; for(let p=1;p<=pdf.numPages;p++){ const pg=await pdf.getPage(p); const c=await pg.getTextContent(); pages.push(c.items.filter(it=>it.str&&it.str.trim()).map(it=>({s:it.str,x:it.transform[4],y:it.transform[5],w:it.width}))); } return pages; }
function reconstructRows(items){ const rows=[]; items.slice().sort((a,b)=>b.y-a.y).forEach(it=>{ let row=rows.find(r=>Math.abs(r.y-it.y)<=2.5); if(!row){row={y:it.y,items:[]};rows.push(row);} row.items.push(it); }); rows.forEach(r=>r.items.sort((a,b)=>a.x-b.x)); return rows.map(r=>r.items.map(t=>t.s).join(' ')); }
function classAcum(cfop, desc){
  const u=(desc||'').toUpperCase();
  if(/\d{1,2}\.\d{2}\/\d+/.test(cfop))return 'SERVTOMADO';                 // serviço tomado (LC N.NN/xxxx)
  if(/^[123]35[1-6]$/.test(cfop)||/AQUIS\s*SERV\s*TRANSP/.test(u))return 'TRANSPORTE';    // aquis. serv. transporte: 1351-1356 (estado), 2351-2356 (interestadual), 3351-3356 (exterior)
  if(/^[12]2\d\d$/.test(cfop))return 'DEVOLVENDA';                          // 1202/2202 devolução de venda (entradas)
  if(/^[56]2\d\d$/.test(cfop))return 'DEVOLCOMPRA';                         // 5202/6202 devolução de compra (saídas)
  if(/^[56]1\d\d$/.test(cfop))return 'VENDA';                              // 51xx/61xx vendas
  if(/COMPRA/.test(u)||/^[12]10\d$/.test(cfop))return 'COMPRA';            // 1102/2102 compra
  return 'OUTRA';                                                          // remessas/retornos/outras
}
function parseAcumulador(pages){
  const lines=[]; pages.forEach(items=>reconstructRows(items).forEach(l=>lines.push(l)));
  const full=lines.join(' ');
  const o={tipo:'acumulador',tipoNome:'Resumo por Acumulador (Lucro Real)',itens:[]};
  const cnpj=full.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(cnpj)o.cnpj=cnpj[0];
  const per=full.match(/Per[íi]odo:\s*\d{2}\/(\d{2})\/(\d{4})/i); if(per){o.mes=+per[1]-1;o.ano=+per[2];}
  const moneyG=/\d{1,3}(?:\.\d{3})*,\d{2}/g;
  let sec=null; const cats={}; let icmsEnt=0,icmsSai=0,icmsRemDevEnt=0;
  const add=(cat,secc,c,i)=>{ const k=secc+':'+cat; (cats[k]=cats[k]||{c:0,i:0}); cats[k].c+=c; cats[k].i+=i; };
  lines.forEach(line=>{
    const u=line.toUpperCase().trim();
    if(u==='ENTRADAS'){sec='E';return;}
    if(/^SA[ÍI]DAS$/.test(u)){sec='S';return;}
    if(!sec)return;
    const cfopM=line.match(/([12567]\d{3}|\d{1,2}\.\d{2}\/\d+)\s+-\s+/);   // exige "CFOP - " (linha de acumulador)
    if(!cfopM)return;                                                     // sem CFOP = cabeçalho/total → ignora
    const cfop=cfopM[1];
    const monies=(line.match(moneyG)||[]).map(parseNum);
    if(monies.length<6)return;
    const contabil=monies[0], icms=monies[2]; const cat=classAcum(cfop, line);
    add(cat,sec,contabil,icms);
    o.itens.push({sec,cat,cfop,contabil,icms});
    if(sec==='E'){ icmsEnt+=icms; if(cat==='DEVOLVENDA'||cat==='OUTRA')icmsRemDevEnt+=icms; }
    if(sec==='S')icmsSai+=icms;
  });
  const g=k=>(cats[k]||{c:0,i:0});
  const vendas=g('S:VENDA').c, vendasICMS=g('S:VENDA').i, devolVenda=g('E:DEVOLVENDA').c, compras=g('E:COMPRA').c, devolCompra=g('S:DEVOLCOMPRA').c;
  o.receita=Math.max(0,vendas-devolVenda);
  o.compras=Math.max(0,compras-devolCompra);
  o.vendasReceita=vendas;
  o.outrasDespesas2=g('E:TRANSPORTE').c;
  o.outrasDespesas3=g('E:SERVTOMADO').c;
  o.icmsDebito=vendasICMS;
  o.icmsDebitoRemessas=Math.max(0,icmsSai-vendasICMS);
  o.creditoICMSmes=Math.max(0,icmsEnt-icmsRemDevEnt);   // crédito ICMS operacional do mês (entradas − remessas/devolução)
  o.creditoIcmsRemDevol=icmsRemDevEnt;                   // crédito ICMS de remessas/retornos + devolução de venda
  o.devolucao=devolVenda;
  return o;
}
function parseEFDPisCofins(t){
  t=t.replace(/\s+/g,' ');
  const o={tipo:'efdpiscofins',tipoNome:'Demonstrativo EFD PIS/COFINS (créditos)'};
  const cnpj=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(cnpj)o.cnpj=cnpj[0];
  const per=t.match(/Compet[êe]ncia:\s*(\d{2})\/(\d{4})/i); if(per){o.mes=+per[1]-1;o.ano=+per[2];}
  const cofinsIdx=t.search(/APURA[ÇC][ÃA]O DO COFINS/i);
  let m; const re=/Total do Cr[ée]dito para o Per[íi]odo Seguinte\s*([\d.]+,\d{2})/gi;
  while((m=re.exec(t))){ const v=parseNum(m[1]); if(cofinsIdx>=0 && m.index>cofinsIdx)o.creditoCOFINS=v; else o.creditoPIS=v; }
  return o;
}
// RBT12 = maior valor numa janela ao redor do rótulo "(RBT12)" (ordem varia entre documentos)
function rbt12Janela(t){ const i=t.indexOf('(RBT12)'); if(i<0)return null; const win=t.slice(Math.max(0,i-46), i+48); const vals=(win.match(/[\d.]+,\d{2}/g)||[]).map(parseNum).filter(v=>v>0); return vals.length?Math.max.apply(null,vals):null; }
// DAS/Simples = valor do débito; nunca a receita. Ordem do pdf.js varia, então testamos vários pontos e descartamos o que for igual à receita.
function dasSimples(t, receita){
  const cand=[];
  let m=t.match(/Valor Total do D[ée]bito Declarado \(R\$\)\s*([\d.]+,\d{2})\s*([\d.]+,\d{2})/i); if(m){ cand.push(parseNum(m[1])); cand.push(parseNum(m[2])); }
  m=t.match(/([\d.]+,\d{2})\s*Parcela\s*1\b/i); if(m)cand.push(parseNum(m[1]));           // extrato/declaratório: total do débito vem antes de "Parcela 1"
  m=t.match(/Discrimina[çc][ãa]o dos Valores Calculados no DAS Gerado[^\d]*([\d.]+,\d{2})/i); if(m)cand.push(parseNum(m[1]));
  m=t.match(/Valor Total do D[ée]bito Declarado \(R\$\)\s*([\d.]+,\d{2})/i); if(m)cand.push(parseNum(m[1]));
  const ok=cand.filter(v=>v>0 && (receita==null||Math.abs(v-receita)>0.01));
  return ok.length?ok[0]:null;
}
function parsePGDASD(t, filename){
  const o={tipo:'pgdasd', tipoNome:'Extrato/Declaração do Simples (PGDAS-D)'}; let m;
  m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(m)o.cnpj=m[0];
  // Razão social + data de abertura — layout inline (Extrato) OU empilhado (Declaratório: rótulos juntos, valores depois)
  m=t.match(/Nome [Ee]mpresarial:\s*([^:]+?)\s*Data de [Aa]bertura[^:]*:\s*(\d{2}\/\d{2}\/\d{4})/i);
  if(m){ o.razaoSocial=clean(m[1]); o.dataAbertura=m[2]; }
  else { m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\s+([A-ZÀ-Ú0-9][A-ZÀ-Ú0-9 &.,'\/-]+?)\s+(\d{2}\/\d{2}\/\d{4})/);
    if(m){ o.razaoSocial=clean(m[1]); o.dataAbertura=m[2]; }
    else { m=t.match(/Nome [Ee]mpresarial:\s*([A-ZÀ-Ú0-9][^:]+?)\s*(?:T[íi]tulo|Data|Optante|Regime|Porte)/i); if(m)o.razaoSocial=clean(m[1]); } }
  if(!o.dataAbertura){ m=t.match(/Data de [Aa]bertura[^:]*:\s*(\d{2}\/\d{2}\/\d{4})/i); if(m)o.dataAbertura=m[1]; }
  m=t.match(/Munic[íi]pio:\s*(.+?)\s*(?:UF|Sublimite)/i); if(m)o.municipio=clean(m[1]);
  m=t.match(/\bUF:\s*([A-Z]{2})\b/); if(m)o.uf=m[1];
  // Período: formato "(PA): MM/AAAA"  OU  faixa "DD/MM/AAAA a DD/MM/AAAA"
  m=t.match(/Per[íi]odo de Apura[çc][ãa]o \(PA\):\s*(\d{2})\/(\d{4})/i);
  if(m){ o.mes=+m[1]-1; o.ano=+m[2]; }
  else { m=t.match(/Per[íi]odo de Apura[çc][ãa]o:\s*\d{2}\/(\d{2})\/(\d{4})/i); if(m){ o.mes=+m[1]-1; o.ano=+m[2]; } }
  if(o.mes==null && filename){ const fm=filename.match(/(\d{2})(20\d{2})(?=\D*$)/); if(fm){ o.mes=+fm[1]-1; o.ano=+fm[2]; } }
  // RECEITA = total do PA. "Receita Bruta Informada" é POR ATIVIDADE (parcial em empresas com várias atividades) → NÃO usar como primária.
  m=t.match(/\(RPA\)\s*-?\s*Compet[êe]ncia\s*([\d.]+,\d{2})/i); if(m)o.receita=parseNum(m[1]);                                   // RPA total (mais confiável)
  if(o.receita==null){ m=t.match(/Valor Total do D[ée]bito Declarado \(R\$\)\s*([\d.]+,\d{2})/i); if(m)o.receita=parseNum(m[1]); } // Resumo: 1º valor = Receita Bruta Auferida
  if(o.receita==null){ m=t.match(/Receita Bruta Informada:\s*R?\$?\s*([\d.]+,\d{2})/i); if(m)o.receita=parseNum(m[1]); }          // último recurso (atividade única)
  o.simples=dasSimples(t, o.receita);
  o.rbt12=rbt12Janela(t); o.rbt12p=o.rbt12;
  m=t.match(/N[úu]mero:\s*(\d{10,})/i); if(m)o.dasNumero=m[1];
  m=t.match(/Data de Vencimento:\s*(\d{2}\/\d{2}\/\d{4})/i); if(m)o.vencimento=m[1];
  return o;
}
function parseDominio(t, filename){
  const o={tipo:'dominio', tipoNome:'Relatório Simples Nacional (Domínio)'}; let m;
  m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(m)o.cnpj=m[0];
  m=t.match(/Per[íi]odo:\s*([A-ZÀ-Ú][^\d]+?)\s*\d{2}\.\d{3}\.\d{3}\/\d{4}/); if(m)o.razaoSocial=clean(m[1]);
  if(!o.razaoSocial){ m=t.match(/\d{2}\/\d{2}\/\d{4}\s+([A-ZÀ-Ú][A-ZÀ-Ú0-9 &.,'\/-]+?)\s*CNPJ:/); if(m)o.razaoSocial=clean(m[1]); }
  m=t.match(/In[íi]cio das atividades:\s*(\d{2}\/\d{2}\/\d{4})/i); if(m)o.dataAbertura=m[1];
  if(!o.dataAbertura){ m=t.match(/\/\d{4}-\d{2}\s*(\d{2}\/\d{2}\/\d{4})/); if(m)o.dataAbertura=m[1]; }
  m=t.match(/(\d{2})\/(20\d{2})\s*SIMPLES NACIONAL/i); if(m){ o.mes=+m[1]-1; o.ano=+m[2]; }
  if(o.mes==null && filename){ const fm=filename.match(/(\d{2})(20\d{2})\D*$/); if(fm){ o.mes=+fm[1]-1; o.ano=+fm[2]; } }
  m=t.match(/Receita Tributada Total:\s*([\d.]+,\d{2})/i); if(m)o.receita=parseNum(m[1]);
  m=t.match(/Receita Tributada Total:\s*[\d.]+,\d{2}\s*Al[íi]quota:\s*(\d{1,2},\d+)/i); if(m)o.aliquotaPct=parseFloat(m[1].replace(',','.'))/100;
  m=t.match(/([\d.]+,\d{2})\s*Simples Nacional a recolher/i); if(m)o.simples=parseNum(m[1]);
  if(o.simples==null){ m=t.match(/([\d.]+,\d{2})\s*Simples Nacional Total/i); if(m)o.simples=parseNum(m[1]); }
  if(o.simples==null){ m=t.match(/Simples Nacional Total:\s*([\d.]+,\d{2})/i); if(m)o.simples=parseNum(m[1]); }
  o.rbt12=rbt12Janela(t); o.rbt12p=o.rbt12;
  return o;
}
function cfopExcluir(cfop){ // devoluções (x-2xx) e remessas/retornos
  const fim=(cfop.split('-')[1]||'');
  if(/^2/.test(fim))return true;
  if(['151','152','551','552','553','554','555','556','657','658'].includes(fim))return true;
  if(/^9(0[1-9]|1[0-9]|2[0-9])$/.test(fim))return true;
  return false;
}
function somaSecao(allvals, cfops, total){
  if(!cfops.length||total==null) return {valor:null,itens:cfops.map(c=>({cfop:c,valor:null,excluir:cfopExcluir(c)}))};
  const n=cfops.length; let win=null;
  for(let i=0;i+n<=allvals.length;i++){ const w=allvals.slice(i,i+n); if(Math.abs(w.reduce((a,b)=>a+b,0)-total)<0.02){ win=w; break; } }
  if(!win) return {valor:null,itens:cfops.map(c=>({cfop:c,valor:null,excluir:cfopExcluir(c)}))};
  const itens=cfops.map((c,i)=>({cfop:c,valor:win[i],excluir:cfopExcluir(c)}));
  return {valor:itens.filter(x=>!x.excluir).reduce((a,b)=>a+(b.valor||0),0), itens};
}
function parseComparativo(t){
  const o={tipo:'comparativo', tipoNome:'Comparativo de Entradas e Saídas'}; let m;
  m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(m)o.cnpj=m[0];
  m=t.match(/^\s*([A-ZÀ-Ú][A-ZÀ-Ú0-9 &.,'\/-]+?)\s*CNPJ/i); if(m)o.razaoSocial=clean(m[1]);
  m=t.match(/\d{2}\/(\d{2})\/(\d{4})\s*at[ée]/i); if(m){ o.mes=+m[1]-1; o.ano=+m[2]; }
  const totEntM=t.match(/Total de Entradas:\s*([\d.]+,\d{2})/i); const totSaiM=t.match(/Total de Sa[íi]das:\s*([\d.]+,\d{2})/i);
  o.totalEntradas=totEntM?parseNum(totEntM[1]):null; o.totalSaidas=totSaiM?parseNum(totSaiM[1]):null;
  const idxTE=t.indexOf('Total de Entradas'); const idxTS=t.indexOf('Total de Sa');
  const entCfops=(t.slice(0, idxTE>=0?idxTE:t.length).match(/\b[12]-\d{3}\b/g))||[];
  const saiCfops=(t.slice(0, idxTS>=0?idxTS:t.length).match(/\b[567]-\d{3}\b/g))||[];
  const allv=(t.match(/\d{1,3}(?:\.\d{3})*,\d{2}/g)||[]).map(parseNum);
  o.compras=somaSecao(allv, entCfops, o.totalEntradas);
  o.vendas=somaSecao(allv, saiCfops, o.totalSaidas);
  return o;
}
function parseFolha(t, filename){
  const o={tipo:'folha'}; let m;
  m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); if(m)o.cnpj=m[0];
  // período: EXTRATO MENSAL MM/AAAA  OU  "Período de: DD/MM/AAAA a ..."
  m=t.match(/EXTRATO MENSAL\s*(\d{2})\/(20\d{2})/i); if(m){ o.mes=+m[1]-1; o.ano=+m[2]; }
  if(o.mes==null){ m=t.match(/Per[íi]odo de:\s*\d{2}\/(\d{2})\/(\d{4})/i); if(m){ o.mes=+m[1]-1; o.ano=+m[2]; } }
  if(o.mes==null && filename){ const fm=filename.match(/(\d{2})(20\d{2})(?=\D*$)/); if(fm){ o.mes=+fm[1]-1; o.ano=+fm[2]; } }
  const ehProLabore=/Pr[óo]-?\s?Labore/i.test(t);
  const ehDominio=/EXTRATO MENSAL|Total Geral Proventos/i.test(t);
  o.tipoNome = ehDominio ? 'Folha de Pagamento (Domínio)' : (ehProLabore ? 'Folha de Pró-Labore (Contimatic)' : 'Folha de Pagamento (Contimatic)');
  if(ehDominio){
    m=t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\s+(\d+)\s*-\s*([A-ZÀ-Ú][A-ZÀ-Ú0-9 &.,'\/-]+?)\s*CNPJ:/i); if(m){ o.codigo=m[1]; o.razaoSocial=clean(m[2]); }
    m=t.match(/Total Geral Proventos:\s*Total Geral Descontos:\s*([\d.]+,\d{2})/i); if(m)o.fopag=parseNum(m[1]);
    m=t.match(/Valor do FGTS:\s*([\d.]+,\d{2})/i); if(m)o.fgts=parseNum(m[1]);
    m=t.match(/Total INSS:\D*?\d+\s+([\d.]+,\d{2})/i); if(m)o.inssEmpregados=parseNum(m[1]);
    m=t.match(/Valor Total do IRRF:\s*([\d.]+,\d{2}|\d+)/i); if(m)o.irrfEmpregados=parseNum(m[1]);
    m=t.match(/N[úu]mero de empregados:\s*(\d+)/i); if(m)o.funcionarios=+m[1];
    m=t.match(/N[úu]mero de contribuintes:\s*(\d+)/i); if(m)o.socios=+m[1];
    return o;
  }
  if(ehProLabore){
    m=t.match(/Folha de Pr[óo]-?Labore\s+([A-ZÀ-Ú0-9][A-ZÀ-Ú0-9 &.,'\/-]+?)\s*CNPJ/i); if(m)o.razaoSocial=clean(m[1]);
    m=t.match(/Proventos:\s*([\d.]+,\d{2})/i); if(m)o.proLabore=parseNum(m[1]);
    if(o.proLabore==null){ m=t.match(/Pro-?Labore\s+[\d.,]+\s+([\d.]+,\d{2})/i); if(m)o.proLabore=parseNum(m[1]); }
    m=t.match(/INSS (?:Contribuinte Individual|Sobre Pr[óo]|Sócio)[^\d]*[\d.,]+\s+([\d.]+,\d{2})/i); if(m)o.inssProLabore=parseNum(m[1]);
    m=t.match(/Total de S[óo]cios:\s*(\d+)/i); if(m)o.socios=+m[1];
    o.irrfProLabore=0; o.fgts=0;
    return o;
  }
  // Contimatic folha de pagamento (empregados) — usa o RESUMO da última página
  m=t.match(/Folha de Pagamento\s+([A-ZÀ-Ú0-9][A-ZÀ-Ú0-9 &.,'\/-]+?)\s*CNPJ/i); if(m)o.razaoSocial=clean(m[1]);
  m=t.match(/Total de Funcion[áa]rios:\s*(\d+)/i); if(m)o.funcionarios=+m[1];
  m=t.match(/Total (?:Geral )?Proventos?:\s*([\d.]+,\d{2})/i); if(m)o.fopag=parseNum(m[1]);
  m=t.match(/Total (?:Geral )?F\.?\s?G\.?\s?T\.?\s?S\.?:?\s*([\d.]+,\d{2})/i); if(m)o.fgts=parseNum(m[1]);
  return o;
}
function applyDocCadastro(e,o){
  if(o.razaoSocial && !e.razaoSocial)e.razaoSocial=o.razaoSocial;
  if(o.cnpj && !e.cnpj)e.cnpj=o.cnpj;
  if(o.codigo && !e.codigo)e.codigo=o.codigo;
  if(o.dataAbertura && !e.dataAbertura)e.dataAbertura=o.dataAbertura;
  // 13.A: só documento EXCLUSIVO do Simples define o regime. Antes, qualquer
  // tipo fora comparativo/folha — inclusive o EFD PIS/COFINS, que é de Lucro
  // Real/Presumido — trocava a empresa para Simples e ela sumia da própria aba.
  if(o.tipo==='pgdasd' || o.tipo==='dominio')e.regimeFiscal='Simples Nacional';
  if(!e.endereco && (o.municipio||o.uf))e.endereco=[o.municipio,o.uf].filter(Boolean).join(' / ');
}
function applyDocMes(e,o){
  if(o.mes==null||o.ano==null)return null;
  // Bloqueia importação de CNPJ de RAIZ diferente (só matriz/filiais do mesmo grupo são aceitas)
  if(o.cnpj && normCnpj(e.cnpj) && cnpjRaiz(e.cnpj)!==cnpjRaiz(o.cnpj)) return {bloqueado:true,motivo:'cnpj',cnpj:o.cnpj};
  // 13.E — no Lucro Real (e no Presumido, fase 16) o ICMS do Acumulador é por estabelecimento: sem o CNPJ da empresa não há como saber se o PDF é da matriz ou de filial.
  // Só o Acumulador depende disso; Folha, EFD e os demais documentos importam como antes.
  if(o.tipo==='acumulador' && regimeSeparaFiliais(e) && !normCnpj(e.cnpj)) return {bloqueado:true,motivo:'sem-cnpj-empresa'};
  if(o.tipo==='resumoimpostos'){   // 14 — só o Presumido usa; um arquivo pode trazer vários meses, e nenhum pode estar fechado
    if(!isPresumido(e)) return {bloqueado:true,motivo:'regime'};
    if(classificarCnpjDoc(e.cnpj,o.cnpj)==='filial') return {bloqueado:true,motivo:'resumo-filial'};   // 16 — o Resumo é consolidado: só o da matriz entra
    if(o.competencias.some(c=>{ const x=(e.lancamentos||{})[keyMes(c.ano,c.mes)]; return x&&x.fechamento&&x.fechamento.fechado; })) return {bloqueado:true,motivo:'fechado'};
    o.competencias.forEach(c=>aplicarResumoImpostos(getLanc(e,c.ano,c.mes),c));
    return getLanc(e,o.ano,o.mes);
  }
  const l=getLanc(e,o.ano,o.mes);
  if(l.fechamento&&l.fechamento.fechado)return {bloqueado:true,motivo:'fechado'};
  if(o.tipo==='folha'){
    if(o.fopag!=null)l.fopag=o.fopag;
    if(o.fgts!=null)l.fgts=o.fgts;
    if(o.proLabore!=null)l.proLabore=o.proLabore;
    if(o.inssProLabore!=null)l.inssProLabore=o.inssProLabore;
    if(o.irrfProLabore!=null)l.irrfProLabore=o.irrfProLabore;
    if(o.funcionarios!=null)l.funcionarios=o.funcionarios;
    if(o.socios!=null)l.socios=o.socios;
    return l;
  }
  if(o.tipo==='acumulador'){
    aplicarGrupo(l,o,ACUM_FIELDS);
    if(regimeSeparaFiliais(e)){   // 13.E/16 — só o ICMS é por estabelecimento; faturamento, compras e o resto seguem somados na matriz
      if(classificarCnpjDoc(e.cnpj,o.cnpj)==='filial'){ const g=garantirFilial(e.filiais,o.cnpj); if(g.criada)e.filiais=g.filiais; registrarIcmsFilial(l,o.cnpj,o); }
      Object.assign(l, somarIcmsDaMatriz(l.grupo.acumulador, (e.filiais||[]).map(f=>f.cnpj)));
    }
    recalcSaldoICMS(e,o.ano); return l;
  }
  if(o.tipo==='efdpiscofins'){
    aplicarGrupo(l,o,['creditoPIS','creditoCOFINS']);   // 15 — PIS/COFINS de filial soma na matriz: só o ICMS é por estabelecimento
    return l;
  }
  if(o.receita!=null){ l.receitas=o.receita; if(!Number(l.valorDeclarado))l.valorDeclarado=o.receita; }
  if(o.simples!=null)l.simples=o.simples;
  if(o.rbt12!=null)l.rbt12=o.rbt12;
  if(o.rbt12p!=null)l.rbt12Proporcional=o.rbt12p;
  if(o.aliquotaPct!=null && !l.aliquotaSimplesInf)l.aliquotaSimplesInf=(o.aliquotaPct*100).toLocaleString('pt-BR',{maximumFractionDigits:4})+'%';
  if(o.compras&&o.compras.valor!=null)l.compras=o.compras.valor;
  if(o.vendas&&o.vendas.valor!=null)l.receitasNotasSaida=o.vendas.valor;
  if(o.uf && !l.estadoCompra)l.estadoCompra=o.uf;
  return l;
}
function docResumo(o){
  const per=(o.mes!=null)?(MESES[o.mes]+'/'+o.ano):'—';
  const row=(k,v)=>v?`<tr><td style="text-align:left">${k}</td><td style="text-align:right;font-weight:700">${v}</td></tr>`:'';
  let extra='';
  if(o.tipo==='acumulador'){
    extra=row('Receita (vendas − devol.)', o.receita!=null?fmtBRL(o.receita):'')
      +row('Compras (− devol. compra)', o.compras!=null?fmtBRL(o.compras):'')
      +row('Vendas Receita', o.vendasReceita!=null?fmtBRL(o.vendasReceita):'')
      +row('Outras Despesas 2 (transporte)', o.outrasDespesas2!=null?fmtBRL(o.outrasDespesas2):'')
      +row('Outras Despesas 3 (serv. tomados)', o.outrasDespesas3!=null?fmtBRL(o.outrasDespesas3):'')
      +row('ICMS Débito', o.icmsDebito!=null?fmtBRL(o.icmsDebito):'')
      +row('ICMS Débito Remessas', o.icmsDebitoRemessas!=null?fmtBRL(o.icmsDebitoRemessas):'')
      +row('Crédito de ICMS do mês', o.creditoICMSmes!=null?fmtBRL(o.creditoICMSmes):'')
      +row('Crédito ICMS Rem./Devol.', o.creditoIcmsRemDevol!=null?fmtBRL(o.creditoIcmsRemDevol):'')
      +row('Devolução (de vendas)', o.devolucao!=null?fmtBRL(o.devolucao):'');
  } else if(o.tipo==='resumoimpostos'){
    extra=(o.competencias||[]).map(c=>{ const v=valoresDoResumo({resumoImpostos:c});
      return row('Competência', MESES[c.mes]+'/'+c.ano)+[...RESUMO_LANCADOS,...RESUMO_CALCULADOS].map(([k,nome])=>row(nome+' a recolher', fmtBRL(v[k]))).join('')+row('Total geral', fmtBRL(Object.values(v).reduce((a,b)=>a+b,0))); }).join('');
  } else if(o.tipo==='efdpiscofins'){
    extra=row('Crédito de PIS (p/ período seguinte)', o.creditoPIS!=null?fmtBRL(o.creditoPIS):'')
      +row('Crédito de COFINS (p/ período seguinte)', o.creditoCOFINS!=null?fmtBRL(o.creditoCOFINS):'')
      +row('CBS (PIS+COFINS)', (o.creditoPIS!=null&&o.creditoCOFINS!=null)?fmtBRL((o.creditoPIS||0)+(o.creditoCOFINS||0)):'');
  } else if(o.tipo==='folha'){
    extra=row('Funcionários', o.funcionarios!=null?String(o.funcionarios):'')
      +row('Folha de pagamento (FOPAG)', o.fopag!=null?fmtBRL(o.fopag):'')
      +row('FGTS', o.fgts!=null?fmtBRL(o.fgts):'')
      +row('Pró-labore', o.proLabore!=null?fmtBRL(o.proLabore):'')
      +row('INSS pró-labore', o.inssProLabore!=null?fmtBRL(o.inssProLabore):'')
      +row('IRRF pró-labore', o.irrfProLabore!=null?fmtBRL(o.irrfProLabore):'')
      +row('Sócios', o.socios!=null?String(o.socios):'')
      +(o.inssEmpregados!=null?row('INSS empregados (dentro da folha)', fmtBRL(o.inssEmpregados)):'')
      +(o.irrfEmpregados!=null?row('IRRF empregados (dentro da folha)', fmtBRL(o.irrfEmpregados)):'');
  } else if(o.tipo==='comparativo'){
    extra=row('Total de entradas', o.totalEntradas!=null?fmtBRL(o.totalEntradas):'')
      +row('→ Compras (s/ devol./remessa)', o.compras&&o.compras.valor!=null?fmtBRL(o.compras.valor):'não identificado')
      +row('Total de saídas', o.totalSaidas!=null?fmtBRL(o.totalSaidas):'')
      +row('→ Notas de saída (s/ remessa)', o.vendas&&o.vendas.valor!=null?fmtBRL(o.vendas.valor):'não identificado');
  } else {
    extra=row('Receita do mês', o.receita!=null?fmtBRL(o.receita):'')
      +row('Simples / DAS', o.simples!=null?fmtBRL(o.simples):'')
      +row('Alíquota', o.aliquotaPct!=null?fmtPct(o.aliquotaPct):((o.receita>0&&o.simples!=null)?fmtPct(o.simples/o.receita):''))
      +row('RBT 12', o.rbt12!=null?fmtBRL(o.rbt12):'')
      +(o.vencimento?row('Vencimento do DAS',esc(o.vencimento)):'');
  }
  let brk='';
  if(o.tipo==='comparativo' && o.compras && o.compras.itens.length){
    brk='<div class="sechead" style="margin-top:14px">Detalhe das entradas por CFOP</div><div class="scroll" style="max-height:220px"><table class="tbl" style="font-size:11.5px"><thead><tr><th style="text-align:left">CFOP</th><th>Valor</th><th>Situação</th></tr></thead><tbody>'
      +o.compras.itens.map(x=>`<tr><td style="text-align:left">${x.cfop}</td><td>${x.valor!=null?fmtNum(x.valor):'—'}</td><td style="text-align:center">${x.excluir?'<span class="badge prej">excluído</span>':'<span class="badge lucro">compra</span>'}</td></tr>`).join('')+'</tbody></table></div>';
  }
  return `<table class="tbl" style="font-size:12px">${row('Documento',o.tipoNome)}${row('Empresa',esc(o.razaoSocial||'—'))}${row('CNPJ',esc(o.cnpj||'—'))}${row('Período',per)}${extra}</table>${brk}`;
}

/* ============================ MODAL / BACKUP ============================ */
function confirmModal(title,msg,onOk){ $('#mTitle').textContent=title; $('#mMsg').textContent=msg; $('#mMsg').style.whiteSpace=''; $('#modal').classList.add('show'); const b=$('#mOk'); const nb=b.cloneNode(true); b.parentNode.replaceChild(nb,b); nb.onclick=()=>{closeModal();onOk();}; }
function closeModal(){ $('#modal').classList.remove('show'); }
function exportBackup(){ const blob=new Blob([JSON.stringify(db,null,2)],{type:'application/json'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='diagnostico-simples-backup-'+new Date().toISOString().slice(0,10)+'.json'; a.click(); toast('Backup exportado ✓','ok'); }
/* --------- 2.2 (C4): restaurar backup deixa de ser um ato de fé ---------
 * Antes: a única checagem era `if(!d.empresas) throw 0`, e logo em seguida
 * `db = d` trocava a base inteira. O id vinha do arquivo e ia parar dentro de
 * um handler inline — restaurar executava código. E não havia desfazer.
 *
 * Agora: limite de tamanho antes do parse, validação estrutural que diz QUAL
 * campo reprovou, e snapshot desfazível antes de substituir. */
function camposNumericosDoLancamento(){
  return [...CUSTOS.map(([k])=>k), ...COMPOSICAO.map(([k])=>k), 'receitas'];
}
function importBackup(ev){
  const f=ev.target.files[0]; if(!f)return;
  const limpar=()=>{ ev.target.value=''; };
  if(!tamanhoAceitavel(f.size)){
    confirmModal('Arquivo grande demais', `O arquivo tem ${(f.size/1048576).toFixed(1)} MB. O limite é ${(LIMITE_BACKUP_BYTES/1048576).toFixed(0)} MB.\n\nUm backup gerado por este app não passa disso — confira se o arquivo é mesmo um backup do Diagnóstico.`, ()=>{});
    $('#mMsg').style.whiteSpace='pre-wrap';
    limpar(); return;
  }
  const rd=new FileReader();
  rd.onload=()=>{
    let d;
    try{ d=JSON.parse(rd.result); }
    catch(err){ confirmModal('Arquivo ilegível','O arquivo não é um JSON válido.\n\n'+((err&&err.message)||''),()=>{}); $('#mMsg').style.whiteSpace='pre-wrap'; limpar(); return; }

    const v=validarBackup(d,{camposNumericos:camposNumericosDoLancamento()});
    if(!v.ok){
      confirmModal('Backup recusado', `O arquivo não foi aceito e os dados atuais continuam intactos.\n\nCampo: ${v.campo}\nMotivo: ${v.motivo}`, ()=>{});
      $('#mMsg').style.whiteSpace='pre-wrap';
      toast('Backup recusado — veja o campo apontado','err');
      limpar(); return;
    }

    /* --------- 5.10: restaurar backup deixou de ser operação de tela ---------
     * Enquanto a base vivia no navegador de UMA pessoa, "substituir os dados
     * atuais" afetava só ela. Agora a base é compartilhada por 10-15
     * pessoas: restaurar um arquivo de ontem apagaria o trabalho de todo o
     * escritório, sem trilha e sem desfazer — o ponto de retorno em
     * `localStorage` não alcança o servidor.
     *
     * A importação de uma base inteira é a FASE 07, que tem dry-run,
     * relatório de paridade e conversão dos ids legados (C3). Recusar aqui é
     * mais honesto do que oferecer um botão que ninguém deveria apertar.
     *
     * O que continua funcionando é o EXPORTAR: tirar cópia dos dados é
     * seguro e é o que o escritório usa no dia a dia. */
    const legado=(d.empresas||[]).filter(x=>!ehUUID(x.id)).length;
    confirmModal('Restauração não é feita por aqui',
      `O arquivo tem ${d.empresas.length} empresa(s) e foi lido sem erro`+
      (legado?` — ${legado} com identificador do formato antigo.`:'.')+
      `\n\nA base agora é compartilhada pelo escritório inteiro. Substituí-la a partir de um arquivo apagaria o trabalho de todos, sem trilha e sem desfazer.\n\nImportar uma base completa é feito pela ferramenta de migração, que confere os dados antes de gravar. Fale com o responsável técnico.\n\nExportar backup continua disponível e é o que você deve usar para guardar cópia.`,
      ()=>{});
    $('#mMsg').style.whiteSpace='pre-wrap';
    toast('Restauração pela tela foi desativada — veja o aviso','err');
    limpar();
  };
  rd.readAsText(f);
}
/* 5.10 — `aplicarBackup` e `desfazerBackup` foram removidas junto com a
   restauração pela tela. O ponto de retorno que elas usavam vivia no
   `localStorage` e não tinha como desfazer nada no servidor; mantê-las seria
   manter um botão "Desfazer" que não desfaz. O snapshot herdado da fase 02 é
   descartado no boot — ver `descartarSnapshot()` em bootApp. */
function exportCSV(){ const e=getEmp(); if(!e){ toast('Selecione uma empresa antes de exportar.','err'); return; } const lines=[['Conta',...MESES_ABR,'TOTAL'].join(';')]; const rows=[['RECEITA','receitas'],...CUSTOS.map(([k,l])=>[l,k])]; rows.forEach(([lab,k])=>{ let tot=0; const cols=[...Array(12)].map((_,m)=>{const v=Number(getLancRO(e,state.ano,m)[k])||0;tot+=v;return fmtNum(v);}); lines.push([lab,...cols,fmtNum(tot)].join(';')); }); const blob=new Blob(['﻿'+lines.join('\n')],{type:'text/csv'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`historico-${(e.razaoSocial||'empresa').replace(/\W+/g,'_')}-${state.ano}.csv`; a.click(); toast('CSV exportado ✓','ok'); }

/* ============================ IMPORTAR PDF (dados mensais) ============================ */
let pdfCandidates=[]; let lastRaw='';
const PDF_TARGETS=[['','— ignorar —'],['receitas','Receita do mês'],...CUSTOS,...COMPOSICAO,['aliquotaSimplesInf','Alíquota informada (%)'],['estadoCompra','Estado de compra']];
function viewPDF(){
  return `<div class="hint">Arraste um PDF (apuração do Simples/DAS, faturamento ou compras). A aplicação extrai o texto, detecta valores em R$ e sugere onde encaixar. O PDF é lido no navegador — o arquivo não é enviado a lugar nenhum. (A consulta por CNPJ, no cadastro, é a exceção: lá o número sai para um serviço de terceiro.)</div>
  <div class="rowsplit"><div class="field"><label>Ano</label><select onchange="state.ano=+this.value">${[...Array(8)].map((_,i)=>{const a=new Date().getFullYear()+1-i;return `<option ${a===state.ano?'selected':''}>${a}</option>`;}).join('')}</select></div><div class="field"><label>Mês destino</label><select onchange="state.mes=+this.value">${MESES.map((m,i)=>`<option value="${i}" ${i===state.mes?'selected':''}>${m}</option>`).join('')}</select></div></div>
  <div class="grid g2"><div>
    <div class="drop" id="drop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16"/></svg><div><b>Arraste um ou vários PDFs</b> ou clique para escolher</div><div style="font-size:11px;margin-top:4px">Vários arquivos = importação em lote (cada um vai para o seu mês).</div></div>
    <input type="file" id="pdfFile" accept="application/pdf" multiple style="display:none"><div id="pdfStatus" style="margin-top:12px;font-size:12px;color:#64748b"></div>
  </div>
  <div class="card" style="margin:0"><div class="head"><h3>Valores detectados</h3><span class="pill" id="candCount"></span></div><div class="body" style="padding:12px"><div id="candBox"><div style="color:#64748b;font-size:12px;padding:10px">Nenhum PDF processado ainda.</div></div><div id="candActions" style="margin-top:12px;display:none;gap:8px"><button class="btn success sm" onclick="applyCandidates()">✓ Aplicar ao mês</button><button class="btn out sm" onclick="toggleRaw()">Ver texto extraído</button></div></div></div></div>
  <div class="card" id="rawCard" style="display:none;margin-top:16px"><div class="head"><h3>Texto extraído do PDF</h3></div><div class="body"><div class="rawtext" id="rawText"></div></div></div>`;
}
function initDrop(){ const drop=$('#drop'),file=$('#pdfFile'); if(!drop)return; drop.onclick=()=>file.click(); file.onchange=e=>{ if(e.target.files.length)handlePDFs(e.target.files); e.target.value=''; };
  ['dragover','dragenter'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('drag');}));
  ['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('drag');}));
  drop.addEventListener('drop',e=>{ const fs=[...e.dataTransfer.files].filter(f=>f.type==='application/pdf'); if(fs.length)handlePDFs(fs); else toast('Solte um ou mais PDFs.','err'); }); }
function handlePDFs(files){ files=[...files]; if(files.length===1)return handlePDF(files[0]); return handlePDFLote(files); }
async function handlePDFLote(files){
  const st=$('#pdfStatus'); if(!window.pdfjsLib){ st.innerHTML='<span style="color:#dc2626">Leitor de PDF não carregou.</span>'; return; }
  const e=getEmp(); st.innerHTML='Lendo <b>'+files.length+'</b> PDFs...'; const res=[]; const comps=[]; const nFil=(e.filiais||[]).length;
  for(const f of files){
    try{ const text=await pdfText(f); let o=null;
      if(/RESUMO POR ACUMULADOR/i.test(text)){ const pages=await pdfPositions(f); o=parseAcumulador(pages); }
      else if(/RESUMO\s+DOS\s+IMPOSTOS\s+(LAN[ÇC]ADOS|CALCULADOS)/i.test(text)){ const pages=await pdfPositions(f); o=parseResumoImpostos(pages); }   // 14
      else if(/Cr[ée]dito para o Per[íi]odo Seguinte|DEMONSTRATIVO DA APURA[ÇC][ÃA]O DO (PIS|COFINS)/i.test(text)){ const pages=await pdfPositions(f); const rec=pages.map(p=>reconstructRows(p).join(' ')).join(' '); o=parseEFDPisCofins(rec); }
      else o=parseDoc(text, f.name);
      if(o && o.mes!=null){
        const r2=applyDocMes(e,o);
        if(r2&&r2.bloqueado){ res.push(esc(f.name)+' — '+(r2.motivo==='regime'?'<span style="color:#dc2626">⛔ Resumo dos Impostos só vale para o Lucro Presumido</span>':r2.motivo==='resumo-filial'?'<span style="color:#dc2626">⛔ Resumo dos Impostos da filial: importe o consolidado da matriz</span>':r2.motivo==='cnpj'?'<span style="color:#dc2626">⛔ CNPJ de raiz diferente, bloqueado</span>':r2.motivo==='sem-cnpj-empresa'?'<span style="color:#dc2626">⛔ cadastre o CNPJ da empresa</span>':'<span style="color:#dc2626">🔒 mês fechado</span>')); continue; }
        const grup=(o.tipo==='acumulador'||o.tipo==='efdpiscofins'); const fil=grup&&o.cnpj&&normCnpj(e.cnpj)&&cnpjRaiz(e.cnpj)===cnpjRaiz(o.cnpj)&&normCnpj(e.cnpj)!==normCnpj(o.cnpj);
        if(o.tipo==='resumoimpostos') o.competencias.forEach(c=>comps.push([c.ano,c.mes])); else comps.push([o.ano,o.mes]);
        res.push(esc(f.name)+' — <span style="color:#0f766e">✓ '+esc(o.tipoNome)+' → '+MESES[o.mes]+'/'+o.ano+'</span>'+(fil?' <span style="color:#2563eb">(filial '+cnpjFilial(o.cnpj)+(regimeSeparaFiliais(e)&&o.tipo==='acumulador'?': ICMS separado, demais valores somados':', somado')+')</span>':''));
      } else if(o){ res.push(esc(f.name)+' — reconhecido, mas sem período'); }
      else res.push(esc(f.name)+' — <span style="color:#dc2626">não reconhecido</span> (importe individualmente)');
    }catch(err){ res.push(esc(f.name)+' — <span style="color:#dc2626">erro ao ler</span>'); }
  }
  if((e.filiais||[]).length!==nFil && !await persistirEmpresa(e)) return;   // 13.E
  if(!await persistirCompetencias(e,comps)) return;
  $('#candBox').innerHTML='<div style="color:#0f766e;font-weight:600">Importação em lote concluída</div>'; $('#candActions').style.display='none';
  st.innerHTML='<b>'+files.length+' arquivo(s):</b><br>'+res.join('<br>')+'<div style="margin-top:8px"><button class="btn success sm" onclick="setView(\'painel\')">Ver painel</button> <button class="btn out sm" onclick="setView(\'anual\')">Ver painel anual</button></div>';
  toast('Lote importado ✓','ok'); piscarAtualizacao();
}
async function handlePDF(f){ const st=$('#pdfStatus'); if(!window.pdfjsLib){ st.innerHTML='<span style="color:#dc2626">Leitor de PDF não carregou (sem internet?). Use a aba Lançamento.</span>'; return; }
  st.textContent='Lendo "'+f.name+'"...';
  try{ const buf=await f.arrayBuffer(); const pdf=await pdfjsLib.getDocument({data:buf}).promise; let text=''; for(let p=1;p<=pdf.numPages;p++){ const pg=await pdf.getPage(p); const c=await pg.getTextContent(); text+=c.items.map(i=>i.str).join(' ')+'\n'; } lastRaw=text; st.innerHTML='✓ Lido: <b>'+esc(f.name)+'</b> — '+pdf.numPages+' página(s).';
    if(/RESUMO\s+DOS\s+IMPOSTOS\s+(LAN[ÇC]ADOS|CALCULADOS)/i.test(text)){ st.innerHTML='Lendo Resumo dos Impostos (posicional)...'; const pages=await pdfPositions(f); showDocPanel(parseResumoImpostos(pages)); return; }   // 14
    if(/RESUMO POR ACUMULADOR/i.test(text)){ st.innerHTML='Lendo tabela de acumuladores (posicional)...'; const pages=await pdfPositions(f); const ac=parseAcumulador(pages); showDocPanel(ac); return; }
    if(/Cr[ée]dito para o Per[íi]odo Seguinte|DEMONSTRATIVO DA APURA[ÇC][ÃA]O DO (PIS|COFINS)/i.test(text)){ st.innerHTML='Lendo demonstrativo PIS/COFINS...'; const pages=await pdfPositions(f); const rec=pages.map(p=>reconstructRows(p).join(' ')).join(' '); showDocPanel(parseEFDPisCofins(rec)); return; }
    const pg=parseDoc(text, f.name);
    if(pg){ showDocPanel(pg); return; }
    extractCandidates(text); }
  catch(e){ console.error(e); st.innerHTML='<span style="color:#dc2626">Não consegui ler este PDF (imagem/digitalizado). Use a aba Lançamento.</span>'; } }
let pgPending=null;
function showDocPanel(pg){
  pgPending=pg; if(pg.mes!=null){ state.ano=pg.ano; state.mes=pg.mes; }
  const e=getEmp();
  const raizE=cnpjRaiz(e.cnpj), raizP=cnpjRaiz(pg.cnpj), temCnpj=!!(pg.cnpj&&raizE);
  const raizDif=temCnpj&&raizE!==raizP;
  const regimeErrado=pg.tipo==='resumoimpostos'&&!isPresumido(e);   // 14
  const semCnpjLR=pg.tipo==='acumulador'&&regimeSeparaFiliais(e)&&!normCnpj(e.cnpj);   // 13.E — só o Acumulador depende do CNPJ (ICMS por estabelecimento)
  const resumoFilial=pg.tipo==='resumoimpostos'&&isPresumido(e)&&classificarCnpjDoc(e.cnpj,pg.cnpj)==='filial';   // 16 — o Resumo é consolidado: só o da matriz entra
  const filialNova=regimeSeparaFiliais(e)&&pg.tipo==='acumulador'&&classificarCnpjDoc(e.cnpj,pg.cnpj)==='filial'&&!(e.filiais||[]).some(f=>f.cnpj===normCnpj(pg.cnpj));
  const filial=temCnpj&&raizE===raizP&&normCnpj(e.cnpj)!==normCnpj(pg.cnpj);
  const grupavel=pg.tipo==='acumulador'||pg.tipo==='efdpiscofins';
  $('#candCount').textContent=pg.tipoNome;
  let aviso='';
  if(regimeErrado) aviso=`<div class="hint" style="border-left-color:#dc2626;color:#991b1b;background:#fef2f2">⛔ <b>O Resumo dos Impostos só vale para empresas do Lucro Presumido.</b> No Lucro Real os impostos saem da carga tributária.</div>`;
  else if(resumoFilial) aviso=`<div class="hint" style="border-left-color:#dc2626;color:#991b1b;background:#fef2f2">⛔ <b>Este Resumo dos Impostos é da filial ${cnpjFilial(pg.cnpj)}.</b> O Lucro Presumido usa o Resumo <b>consolidado</b> da empresa: importe o da matriz.</div>`;
  else if(semCnpjLR) aviso=`<div class="hint" style="border-left-color:#dc2626;color:#991b1b;background:#fef2f2">⛔ <b>Cadastre o CNPJ da empresa antes de importar.</b> O ICMS é apurado por estabelecimento, e sem o CNPJ não dá para saber se o PDF é da matriz ou de uma filial.</div>`;
  else if(raizDif) aviso=`<div class="hint" style="border-left-color:#dc2626;color:#991b1b;background:#fef2f2">⛔ <b>CNPJ de raiz diferente — importação bloqueada.</b> O documento é do CNPJ <b>${esc(pg.cnpj)}</b> (raiz ${raizP}), mas a empresa cadastrada é <b>${esc(e.cnpj||'sem CNPJ')}</b> (raiz ${raizE}). Só é permitido importar CNPJs da mesma raiz (matriz e filiais).</div>`;
  else if(filial&&regimeSeparaFiliais(e)&&pg.tipo==='acumulador') aviso=`<div class="hint" style="border-left-color:#2563eb;color:#1e3a8a;background:#eff6ff">🏢 <b>Filial ${cnpjFilial(pg.cnpj)}</b> (mesma raiz ${raizP}). O <b>ICMS</b> vai para a apuração própria da filial; faturamento, compras e os demais valores são <b>somados</b> à matriz. Reimportar a mesma filial substitui só a parte dela.${filialNova?' <b>A filial será cadastrada automaticamente.</b>':''}</div>`;  else if(filial&&grupavel) aviso=`<div class="hint" style="border-left-color:#2563eb;color:#1e3a8a;background:#eff6ff">🏢 <b>Filial ${cnpjFilial(pg.cnpj)} do grupo</b> (mesma raiz ${raizP}). Os valores serão <b>somados</b> aos das demais empresas do grupo já importadas neste mês. Reimportar a mesma filial substitui só a parte dela.</div>`;
  else if(filial) aviso=`<div class="hint" style="border-left-color:#d97706;color:#92400e;background:#fffbeb">⚠ Filial ${cnpjFilial(pg.cnpj)} (mesma raiz). Este tipo de documento <b>substitui</b> o valor do mês (não soma).</div>`;
  $('#candBox').innerHTML=`<div style="color:#0f766e;font-weight:600;margin-bottom:8px">✓ ${esc(pg.tipoNome)} reconhecido</div>`+aviso+docResumo(pg);
  const act=$('#candActions'); act.style.display='flex'; const b=act.querySelector('button');
  if(regimeErrado){ b.textContent='⛔ Bloqueado — empresa não é do Lucro Presumido'; b.classList.add('btn-off'); b.disabled=true; b.setAttribute('onclick',''); }
  else if(resumoFilial){ b.textContent='⛔ Bloqueado — importe o Resumo da matriz'; b.classList.add('btn-off'); b.disabled=true; b.setAttribute('onclick',''); }
  else if(semCnpjLR){ b.textContent='⛔ Bloqueado — cadastre o CNPJ da empresa'; b.classList.add('btn-off'); b.disabled=true; b.setAttribute('onclick',''); }
  else if(raizDif){ b.textContent='⛔ Bloqueado — CNPJ de raiz diferente'; b.classList.add('btn-off'); b.disabled=true; b.setAttribute('onclick',''); }
  else{ b.disabled=false; b.classList.remove('btn-off'); b.textContent=(filial&&grupavel&&!regimeSeparaFiliais(e)?'➕ Somar ao grupo — ':'✓ Aplicar a ')+((pg.competencias||[]).length>1?pg.competencias.length+' meses':(pg.mes!=null?MESES[pg.mes]+'/'+pg.ano:'este mês')); b.setAttribute('onclick','applyDoc()'); }
}
async function applyDoc(){ const e=getEmp(); if(!pgPending)return; if(pgPending.mes==null){ toast('Não identifiquei o período no documento.','err'); return; }
  const nFil=(e.filiais||[]).length; const res=applyDocMes(e,pgPending);
  if(res&&res.bloqueado){
    if(res.motivo==='regime') toast('⛔ O Resumo dos Impostos só vale para empresas do Lucro Presumido.','err');
    else if(res.motivo==='resumo-filial') toast('⛔ Este Resumo dos Impostos é da filial. Importe o Resumo consolidado da matriz.','err');   // 16
    else if(res.motivo==='sem-cnpj-empresa') toast('⛔ Cadastre o CNPJ da empresa antes de importar: o ICMS é apurado por estabelecimento.','err');
    else if(res.motivo==='cnpj') toast('⛔ CNPJ de raiz diferente ('+esc(res.cnpj)+') da empresa ('+esc(e.cnpj||'sem CNPJ')+'). Importação bloqueada.','err');
    else toast('🔒 '+MESES[pgPending.mes]+'/'+pgPending.ano+' está FECHADO — reabra para atualizar.','err');
    return;
  }
  const somou=(pgPending.tipo==='acumulador'||pgPending.tipo==='efdpiscofins')&&pgPending.cnpj&&normCnpj(e.cnpj)&&cnpjRaiz(e.cnpj)===cnpjRaiz(pgPending.cnpj)&&normCnpj(e.cnpj)!==normCnpj(pgPending.cnpj);
  if((e.filiais||[]).length!==nFil && !await persistirEmpresa(e)) return;   // 13.E — a filial nova nasce no cadastro antes do lançamento
  if(pgPending.tipo==='resumoimpostos'){ if(!await persistirCompetencias(e,pgPending.competencias.map(c=>[c.ano,c.mes]))) return; }   // 14 — pode ser mais de um mês
  else if(!await persistirLancamento(e,pgPending.ano,pgPending.mes)) return;
  toast((somou?'➕ Filial '+cnpjFilial(pgPending.cnpj)+(regimeSeparaFiliais(e)?' aplicada a ':' somada a '):'Aplicado a ')+MESES[pgPending.mes]+'/'+pgPending.ano+' ✓','ok'); pgPending=null; setView('painel'); piscarAtualizacao(); }
function extractCandidates(text){ const norm=text.replace(/\s+/g,' '); const re=/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/g; const seen=new Map(); let m; while((m=re.exec(norm))){ const raw=m[1],val=parseNum(raw); if(val<=0)continue; const ctx=norm.slice(Math.max(0,m.index-45),m.index).replace(/R\$/g,'').trim(); if(!seen.has(raw))seen.set(raw,{val,raw,ctx,guess:guessTarget(ctx)}); } pdfCandidates=[...seen.values()].sort((a,b)=>b.val-a.val).slice(0,40); renderCandidates(); }
function guessTarget(ctx){ const c=ctx.toLowerCase();
  if(/al[ií]quota/.test(c))return 'aliquotaSimplesInf'; if(/rbt\s*12|receita bruta.*12|acumulad/.test(c))return 'rbt12';
  if(/das|valor.*simples|valor a recolher|total.*documento/.test(c))return 'simples'; if(/pix/.test(c))return 'receitaPix';
  if(/cart[ãa]o/.test(c))return 'receitasCartao'; if(/nota.*sa[íi]da|sa[íi]da/.test(c))return 'receitasNotasSaida';
  if(/compra|entrada/.test(c))return 'compras'; if(/receita bruta.*per[íi]odo|receita do per[íi]odo|faturamento|receita bruta/.test(c))return 'receitas';
  if(/declarad/.test(c))return 'valorDeclarado'; if(/fgts/.test(c))return 'fgts'; if(/aluguel/.test(c))return 'aluguel'; return ''; }
function renderCandidates(){ const box=$('#candBox'); $('#candCount').textContent=pdfCandidates.length+' valor(es)'; if(!pdfCandidates.length){ box.innerHTML='<div style="color:#64748b;font-size:12px;padding:10px">Nenhum valor monetário reconhecido.</div>'; $('#candActions').style.display='none'; return; }
  box.innerHTML='<div class="candlist">'+pdfCandidates.map((c,i)=>`<div class="cand"><span class="cv">${c.raw}</span><span class="ck" title="${esc(c.ctx)}">${esc(c.ctx||'—')}</span><select data-ci="${i}">${PDF_TARGETS.map(([k,lab])=>`<option value="${k}" ${k===c.guess?'selected':''}>${lab}</option>`).join('')}</select></div>`).join('')+'</div>';
  const act=$('#candActions'); act.style.display='flex'; const b=act.querySelector('button'); b.textContent='✓ Aplicar ao mês '+MESES[state.mes]+'/'+state.ano; b.setAttribute('onclick','applyCandidates()'); }
async function applyCandidates(){ const e=getEmp(),l=getLanc(e,state.ano,state.mes); let n=0; document.querySelectorAll('#candBox select[data-ci]').forEach(sel=>{ const k=sel.value; if(!k)return; const c=pdfCandidates[+sel.dataset.ci]; if(k==='aliquotaSimplesInf')l[k]=c.raw; else l[k]=c.val; n++; }); if(!n){ toast('Nenhum campo mapeado.','err'); return; }
  if(!await persistirLancamento(e,state.ano,state.mes)) return;
  toast(n+' valor(es) aplicado(s) a '+MESES[state.mes]+'/'+state.ano+' ✓','ok'); setView('lancamento'); }
function toggleRaw(){ const c=$('#rawCard'); const show=c.style.display==='none'; c.style.display=show?'block':'none'; if(show)$('#rawText').textContent=lastRaw; }

/* ============================ INIT ============================ */
// FASE 04 — nada é renderizado antes de authInit decidir se há sessão. Não
// existe caminho que chegue à tela do app sem passar por aqui.
// FASE 05 — `load()` saiu daqui: não há mais base local para carregar antes
// do login. Quem hidrata é `bootApp`, DEPOIS de a sessão ser válida —
// buscar dado antes disso só produziria 401.
instalarDelegacao(); authInit();
// 5.9: flush na saída. `visibilitychange` cobre fechar aba, trocar de aba,
// minimizar e bloquear a tela do celular — casos em que `beforeunload` não
// dispara. O `beforeunload` fica só para o aviso do navegador.
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden') flushPendente(); });
window.addEventListener('beforeunload',(ev)=>{
  flushPendente();
  if(dirty){ ev.preventDefault(); ev.returnValue=''; }
});
