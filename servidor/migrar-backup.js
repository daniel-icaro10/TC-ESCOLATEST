'use strict';
/* Migração dos dados do sistema escolar anterior (backup .sql do Postgres, gerado pelo pg_dump) para este portal.

   Uso (na pasta do projeto):
     node servidor/migrar-backup.js backup_entidadeXXXX.sql              -> só simula e mostra o relatório
     node servidor/migrar-backup.js backup_entidadeXXXX.sql --aplicar    -> grava no banco

   O banco é o mesmo do servidor: Postgres se existir a variável DATABASE_URL, senão servidor/dados/escola.db
   (ou outro arquivo com --banco caminho.db). Só roda num banco sem alunos e sem turmas, para não misturar cadastros.
   Se o banco tiver só os dados fictícios da demonstração online, --apagar-demo apaga tudo antes de importar.
   No SQLite, antes de gravar, é feita uma cópia do banco em servidor/dados/backups.

   Postgres do Render, a partir do computador onde está o backup (use a "External Database URL" do painel):
     DATABASE_URL="postgresql://...render.com/escola" node servidor/migrar-backup.js backup.sql --aplicar

   O que vem: turmas (todos os anos), alunos, responsáveis, matrículas por ano, disciplinas das turmas,
   notas e faltas por bimestre e o histórico de anos cursados antes (outras escolas ou anos sem diário no sistema). */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { abrir } = require('./db');
const { cpfValido } = require('./escola');

const args = process.argv.slice(2);
const ARQ = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--banco');
const APLICAR = args.includes('--aplicar');
const APAGAR_DEMO = args.includes('--apagar-demo');
const DETALHES = args.includes('--detalhes');
const BANCO = args.includes('--banco') ? path.resolve(args[args.indexOf('--banco') + 1]) : path.join(__dirname, 'dados', 'escola.db');
if (!ARQ || !fs.existsSync(ARQ)) { console.error('Informe o arquivo do backup: node servidor/migrar-backup.js backup.sql [--aplicar]'); process.exit(1); }

/* ---------- leitura do dump (blocos COPY ... FROM stdin) ---------- */
const TABELAS = {
  pessoas: ['id', 'nome', 'data_nascimento', 'cadastro_nacional', 'mae', 'pai', 'sexo', 'local_nascimento', 'estado_id', 'observacao_cadastro', 'email_comunicacao',
    'celular_comunicacao', 'mae_cpf', 'pai_cpf', 'mae_telefone', 'pai_telefone', 'mae_email', 'pai_email', 'created_at', 'deleted_at'],
  alunos: ['id', 'pessoa_id', 'responsavel_financeiro_id', 'codigo_inep'],
  responsaveis_alunos: ['pessoa_responsavel_id', 'aluno_id'],
  contatos: ['id', 'pessoa_id', 'contato_tipo_id', 'nome', 'contato_padrao'],
  enderecos: ['id', 'pessoa_id', 'cep', 'nome', 'numero', 'complemento', 'bairro', 'cidade_id', 'estado_id', 'cidade', 'estado', 'endereco_padrao'],
  cidades: ['id', 'nome', 'estado_id'],
  estados: ['id', 'sigla'],
  dados_medicos: ['pessoa_id', 'deficiencia_id', 'plano_saude', 'observacao_medica', 'alergia', 'alergia_alimentar', 'medicamento'],
  deficiencias: ['id', 'nome'],
  exercicios: ['id', 'nome'],
  cursos: ['id', 'nome'],
  etapas: ['id', 'curso_id', 'ordem', 'criterio_avaliativo_id'],
  turnos: ['id', 'nome'],
  criterios_avaliativos: ['id', 'nome'],
  turmas: ['id', 'nome', 'etapa_id', 'exercicio_id', 'turno_id', 'criterio_avaliativo_id', 'finalizada', 'deleted_at'],
  situacoes: ['id', 'nome'],
  matriculas: ['id', 'pessoa_id', 'turma_id', 'data_matricula', 'situacao_atual_id', 'created_at', 'deleted_at'],
  disciplinas_tipos: ['id', 'nome'],
  disciplinas: ['id', 'turma_id', 'disciplina_tipo_id', 'ordem', 'carga_horaria', 'cancelado'],
  diarios: ['id', 'disciplina_id', 'periodo_letivo', 'periodo_regular', 'cancelado'],
  notas: ['id', 'matricula_id', 'diario_id', 'nota', 'falta', 'cancelado'],
  criterios_avaliacoes: ['id', 'sigla', 'criterio_avaliativo_id'],
  avaliacoes: ['id', 'criterio_avaliacao_id', 'cancelado'],
  notas_avaliacoes: ['nota_id', 'avaliacao_id', 'avaliacao', 'cancelado'],
  unidades: ['id', 'nome'],
  estabelecimentos: ['id', 'nome'],
  historicos: ['id', 'pessoa_id'],
  historicos_estabelecimentos: ['historico_id', 'estabelecimento_id', 'etapa_id', 'ano', 'situacao_id'],
  historicos_disciplinas: ['id', 'historico_id', 'disciplina_tipo_id', 'ordem'],
  historicos_notas: ['historico_disciplina_id', 'etapa_id', 'resultado', 'carga_horaria', 'falta']
};

function lerDump(arquivo) {
  const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' };
  const valor = s => s === '\\N' ? null : s.replace(/\\(.)/g, (m, c) => ESC[c] ?? c);
  const dados = Object.fromEntries(Object.keys(TABELAS).map(t => [t, []]));
  let atual = null, idx = null;
  return new Promise((ok, erro) => {
    const rl = readline.createInterface({ input: fs.createReadStream(arquivo, { encoding: 'utf8' }), crlfDelay: Infinity });
    rl.on('line', l => {
      if (atual) {
        if (l === '\\.') { atual = null; return; }
        const v = l.split('\t'); const o = {};
        idx.forEach(([c, i]) => { o[c] = i < 0 ? null : valor(v[i]); });
        dados[atual].push(o);
        return;
      }
      const m = /^COPY [^.]+\.("?)([^"(]+)\1 \(([^)]*)\) FROM stdin;$/.exec(l);
      if (m && TABELAS[m[2].trim()]) {
        atual = m[2].trim();
        const cols = m[3].split(', ').map(c => c.replace(/"/g, ''));
        idx = TABELAS[atual].map(c => [c, cols.indexOf(c)]);
      }
    });
    rl.on('close', () => ok(dados));
    rl.on('error', erro);
  });
}

/* ---------- utilidades ---------- */
const limpa = s => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const semAcento = s => limpa(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const sim = v => v === 't';
const num = v => { if (v == null || v === '') return null; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
const porId = lista => new Map(lista.map(x => [x.id, x]));
const agrupar = (lista, chave) => { const m = new Map(); lista.forEach(x => { const k = x[chave]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return m; };
// datas do backup estão no horário de Brasília; o portal grava em UTC (CURRENT_TIMESTAMP), no formato AAAA-MM-DD HH:MM:SS
const utc = v => {
  const s = limpa(v); if (!s) return null;
  const d = new Date((/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s.replace(' ', 'T').slice(0, 19)) + '-03:00');
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
};
const trunc1 = n => Math.floor(n * 10 + 1e-9) / 10;
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'em', 'na', 'no']);
const titulo = s => limpa(s).toLocaleLowerCase('pt-BR').split(' ')
  .map((p, i) => i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)).join(' ');
const telValido = t => { const d = limpa(t).replace(/\D/g, ''); return d.length >= 10 && d.length <= 13 ? limpa(t).slice(0, 30) : null; };
const emailValido = e => { const s = limpa(e).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s : null; };
const cpfOk = c => { const d = limpa(c).replace(/\D/g, ''); return cpfValido(d) ? d : null; };
const NOMES_VAZIOS = new Set(['', 'MAE', 'PAI', 'NAO CONSTA', 'NAO DECLARADO', 'DESCONHECIDO', 'NAO INFORMADO', 'IGNORADO', '-', '.']);

function situacaoDe(nome) {
  const s = semAcento(nome);
  if (/CURSANDO|ATIVO/.test(s)) return 'cursando';
  if (/NAO APROVADO|RETIDO/.test(s)) return 'reprovado';
  if (/APROVADO|CLASSIFICADO/.test(s)) return 'aprovado';
  if (/TRANSFERIDO/.test(s)) return 'transferido';
  if (/REMANEJADO/.test(s)) return 'remanejado';
  return 'cancelado';   // abandonou, cancelou, trancou, desistente
}
function turnoDe(nome) {
  const s = semAcento(nome);
  if (s.includes('MANHA')) return 'Manhã';
  if (s.includes('TARDE')) return 'Tarde';
  if (s.includes('NOITE')) return 'Noite';
  if (s.includes('INTEGRAL')) return 'Integral';
  return null;
}
function criterioDe(nome) {
  const s = semAcento(nome);
  if (s.includes('INFANTIL')) return 'Critério Avaliativo Infantil';
  if (/1. ANO PORTUGUES/.test(s)) return 'Critério Fundamental 1º Ano Português';
  if (/1. ANO/.test(s)) return 'Critério Fundamental 1º Ano demais matérias';
  if (/2. AO 9/.test(s)) return 'Critério Fundamental 2º ao 9º Ano';
  return s ? titulo(nome) : null;
}

/* ---------- monta tudo em memória ---------- */
function montar(d) {
  const aviso = [];
  const P = porId(d.pessoas.filter(p => !p.deleted_at)), EST = porId(d.estados), CID = porId(d.cidades);
  const EX = porId(d.exercicios), ETAPA = porId(d.etapas), CURSO = porId(d.cursos), TURNO = porId(d.turnos), CRIT = porId(d.criterios_avaliativos);
  const SIT = porId(d.situacoes), DTIPO = porId(d.disciplinas_tipos);
  const nomeEscola = limpa(d.unidades[0]?.nome);

  // nível e ano/série a partir da etapa (no portal: Fundamental 1-9, Médio 10-12; na Educação Infantil, Pré I/II/III = 1/2/3)
  const nivelSerie = etapaId => {
    const e = ETAPA.get(etapaId); if (!e) return null;
    const curso = semAcento(CURSO.get(e.curso_id)?.nome), ordem = Number(e.ordem);
    if (curso.includes('INFANTIL')) return { nivel: 'Educação Infantil', serie: ({ 12: 1, 11: 2, 10: 3 })[ordem] || null };
    if (curso.includes('MEDIO')) return { nivel: 'Ensino Médio', serie: ordem >= 1 && ordem <= 3 ? 9 + ordem : null };
    return { nivel: 'Ensino Fundamental', serie: ordem >= 1 && ordem <= 9 ? ordem : null };
  };

  /* turmas */
  const turmas = new Map();
  d.turmas.filter(t => !t.deleted_at).forEach(t => {
    const ano = Number(EX.get(t.exercicio_id)?.nome), ns = nivelSerie(t.etapa_id);
    if (!ano || !ns || !ns.serie) { aviso.push(`Turma ignorada (sem ano ou série reconhecível): ${limpa(t.nome)}`); return; }
    let turno = turnoDe(TURNO.get(t.turno_id)?.nome);
    if (!turno) { turno = ns.serie <= 5 || ns.nivel === 'Educação Infantil' ? 'Tarde' : 'Manhã'; aviso.push(`Turma ${limpa(t.nome)} (${ano}) sem turno no backup: ficou ${turno}.`); }
    const crit = CRIT.get(t.criterio_avaliativo_id || ETAPA.get(t.etapa_id)?.criterio_avaliativo_id)?.nome;
    turmas.set(t.id, { origem: t.id, ano, serie: ns.serie, nivel: ns.nivel, nome: limpa(t.nome), turno, criterio: criterioDe(crit), finalizada: sim(t.finalizada) ? 1 : 0 });
  });

  /* disciplinas (no portal o cadastro é único; no backup cada turma tem as suas) */
  const nomeDisc = tipoId => titulo(limpa(DTIPO.get(tipoId)?.nome).replace(/\s+\d+$/, ''));
  const discsOrigem = d.disciplinas.filter(x => !sim(x.cancelado) && turmas.has(x.turma_id) && DTIPO.has(x.disciplina_tipo_id));
  const discPorId = new Map(discsOrigem.map(x => [x.id, { ...x, nome: nomeDisc(x.disciplina_tipo_id) }]));

  /* matrículas: uma por aluno e ano (o "remanejado" fica de fora, vale a turma para onde o aluno foi) */
  const matsPorPessoa = agrupar(d.matriculas.filter(m => !m.deleted_at && turmas.has(m.turma_id)), 'pessoa_id');
  const pessoasAlunos = new Set(d.alunos.map(a => a.pessoa_id));
  const alunos = [], semMatricula = [];
  const ALUNO_POR_PESSOA = new Map();
  d.alunos.forEach(a => {
    const p = P.get(a.pessoa_id); if (!p) return;
    const porAno = new Map();
    (matsPorPessoa.get(a.pessoa_id) || []).forEach(m => {
      const t = turmas.get(m.turma_id), sit = situacaoDe(SIT.get(m.situacao_atual_id)?.nome);
      if (!porAno.has(t.ano)) porAno.set(t.ano, []);
      porAno.get(t.ano).push({ ...m, t, sit });
    });
    const matriculas = [...porAno.entries()].sort((x, y) => x[0] - y[0]).map(([ano, ms]) => {
      ms.sort((x, y) => (x.sit === 'remanejado') - (y.sit === 'remanejado') || String(y.data_matricula || y.created_at).localeCompare(String(x.data_matricula || x.created_at)) || Number(y.id) - Number(x.id));
      const m = ms[0];
      return { ano, turma: m.t, situacao: m.sit === 'remanejado' ? 'transferido' : m.sit, criadoEm: utc(m.data_matricula || m.created_at), origens: ms.map(x => x.id) };
    });
    const ultima = matriculas[matriculas.length - 1];
    // cadastro sem nenhuma matrícula (nunca estudou na escola, ou cadastro de teste): fica de fora
    if (!ultima) { semMatricula.push(limpa(p.nome)); return; }
    const aluno = { pessoa: p, alunoOrigem: a, outros: [], matriculas, turma: ultima.turma, situacao: ultima.situacao };
    alunos.push(aluno);
    ALUNO_POR_PESSOA.set(a.pessoa_id, aluno);
  });

  // a mesma criança cadastrada duas vezes (mesmo nome e nascimento, em anos diferentes): vira um aluno só,
  // com os dados pessoais do cadastro mais recente. Se os anos se sobrepõem, podem ser pessoas diferentes: ficam separados.
  const duplicados = [];
  [...agrupar(alunos.map(a => ({ a, k: semAcento(a.pessoa.nome) + '|' + a.pessoa.data_nascimento })), 'k').values()].forEach(grupo => {
    if (grupo.length < 2) return;
    const anos = grupo.flatMap(g => g.a.matriculas.map(m => m.ano));
    if (new Set(anos).size !== anos.length) { aviso.push(`Mesmo nome e nascimento com matrículas no mesmo ano (ficaram separados): ${limpa(grupo[0].a.pessoa.nome)}`); return; }
    const lista = grupo.map(g => g.a).sort((x, y) => x.matriculas[x.matriculas.length - 1].ano - y.matriculas[y.matriculas.length - 1].ano);
    const principal = lista.pop();
    lista.forEach(o => {
      principal.matriculas.push(...o.matriculas);
      principal.outros.push(o, ...o.outros);
      ALUNO_POR_PESSOA.set(o.pessoa.id, principal);
      alunos.splice(alunos.indexOf(o), 1);
    });
    principal.matriculas.sort((x, y) => x.ano - y.ano);
    duplicados.push(limpa(principal.pessoa.nome));
  });

  // quem não tem matrícula no ano atual já saiu da escola. No portal "aprovado", "reprovado" e "cursando" contam como aluno ativo
  // (aparece nas turmas, passa na catraca, entra na rematrícula), então a situação do aluno vira "concluido" (terminou o
  // 9º ano ou o Médio aprovado) ou "transferido". O resultado de cada ano continua igual nas matrículas (histórico).
  const anoAtual = Math.max(...alunos.flatMap(a => a.matriculas.map(m => m.ano)));
  let ex = 0;
  alunos.forEach(a => {
    const ultima = a.matriculas[a.matriculas.length - 1];
    a.turma = ultima.turma; a.situacao = ultima.situacao;
    if (ultima.ano < anoAtual && ['cursando', 'aprovado', 'reprovado'].includes(a.situacao)) {
      a.situacao = a.situacao === 'aprovado' && [9, 12].includes(ultima.turma.serie) ? 'concluido' : 'transferido'; ex++;
    }
  });
  // turmas de anos anteriores ficam com os lançamentos bloqueados (são histórico); a secretaria pode desbloquear
  turmas.forEach(t => { t.bloqueada = t.ano < anoAtual ? 1 : 0; });

  // número de matrícula: ano da primeira matrícula + sequência (ex.: 2020001), em ordem alfabética dentro do ano
  const anoEntrada = a => a.matriculas[0]?.ano || Number(String(a.pessoa.created_at).slice(0, 4));
  alunos.sort((x, y) => anoEntrada(x) - anoEntrada(y) || semAcento(x.pessoa.nome).localeCompare(semAcento(y.pessoa.nome)));
  const seq = {};
  alunos.forEach(a => { const ano = anoEntrada(a); seq[ano] = (seq[ano] || 0) + 1; a.matricula = Number(`${ano}${String(seq[ano]).padStart(3, '0')}`); });

  /* dados pessoais */
  const CONT = agrupar(d.contatos, 'pessoa_id'), END = agrupar(d.enderecos, 'pessoa_id'), MED = agrupar(d.dados_medicos, 'pessoa_id'), DEF = porId(d.deficiencias);
  const contato = (pessoaId, tipos) => {
    const cs = (CONT.get(pessoaId) || []).filter(c => tipos.includes(c.contato_tipo_id) && limpa(c.nome)).sort((x, y) => sim(y.contato_padrao) - sim(x.contato_padrao));
    return cs.map(c => c.nome);
  };
  const telDe = pessoaId => contato(pessoaId, ['1', '2']).map(telValido).find(Boolean) || telValido(P.get(pessoaId)?.celular_comunicacao) || null;
  const emailDe = pessoaId => contato(pessoaId, ['3']).map(emailValido).find(Boolean) || emailValido(P.get(pessoaId)?.email_comunicacao) || null;
  const enderecoDe = pessoaId => {
    const e = (END.get(pessoaId) || []).filter(x => limpa(x.nome)).sort((x, y) => sim(y.endereco_padrao) - sim(x.endereco_padrao))[0];
    if (!e) return null;
    const cid = CID.get(e.cidade_id), uf = EST.get(e.estado_id || cid?.estado_id)?.sigla || limpa(e.estado);
    const cidade = limpa(cid?.nome || e.cidade);
    const partes = [[limpa(e.nome), limpa(e.numero)].filter(Boolean).join(', '), limpa(e.complemento), limpa(e.bairro), [cidade, uf].filter(Boolean).join('/'), limpa(e.cep) && `CEP ${limpa(e.cep)}`];
    return partes.filter(Boolean).join(' - ') || null;
  };

  const RESP = agrupar(d.responsaveis_alunos, 'aluno_id');
  let cpfsInvalidos = 0;
  alunos.forEach(a => {
    const p = a.pessoa;
    a.nome = limpa(p.nome);
    a.nascimento = p.data_nascimento || null;
    a.sexo = ['M', 'F'].includes(p.sexo) ? p.sexo : null;
    a.cpf = cpfOk(p.cadastro_nacional);
    if (limpa(p.cadastro_nacional) && !a.cpf) cpfsInvalidos++;
    const uf = EST.get(p.estado_id)?.sigla;
    a.naturalidade = limpa(p.local_nascimento) ? [limpa(p.local_nascimento), uf].filter(Boolean).join('/') : null;
    a.criadoEm = utc(p.created_at);

    // responsáveis: os cadastrados como responsáveis, o financeiro, e a mãe e o pai do cadastro do aluno
    const mae = semAcento(p.mae), pai = semAcento(p.pai);
    const parentesco = nome => { const n = semAcento(nome); return n === mae ? 'Mãe' : n === pai ? 'Pai' : 'Responsável legal'; };
    const lista = [], vistos = new Set();
    const add = r => { const k = semAcento(r.nome); if (NOMES_VAZIOS.has(k) || k.split(' ').length < 2 || vistos.has(k)) return; vistos.add(k); lista.push(r); };
    const proprios = new Set([p.id, ...a.outros.map(o => o.pessoa.id)]);
    const daPessoa = id => { const r = P.get(id); if (!r || proprios.has(id)) return; add({ nome: limpa(r.nome), parentesco: parentesco(r.nome), tel: telDe(id), email: emailDe(id), cpf: cpfOk(r.cadastro_nacional), pessoaId: id }); };
    // o cadastro principal primeiro; depois os cadastros antigos da mesma criança, se ela tinha mais de um
    [a, ...a.outros].forEach(c => {
      const cp = c.pessoa;
      (RESP.get(cp.id) || []).forEach(r => daPessoa(r.pessoa_responsavel_id));
      if (c.alunoOrigem.responsavel_financeiro_id) daPessoa(c.alunoOrigem.responsavel_financeiro_id);
      add({ nome: limpa(cp.mae), parentesco: 'Mãe', tel: telValido(cp.mae_telefone), email: emailValido(cp.mae_email), cpf: cpfOk(cp.mae_cpf) });
      add({ nome: limpa(cp.pai), parentesco: 'Pai', tel: telValido(cp.pai_telefone), email: emailValido(cp.pai_email), cpf: cpfOk(cp.pai_cpf) });
    });
    // quem não tem telefone no cadastro do responsável usa o do cadastro do aluno, se houver
    const telAluno = [p.id, ...a.outros.map(o => o.pessoa.id)].map(telDe).find(Boolean);
    if (telAluno && lista.length && !lista.some(r => r.tel)) lista[0].tel = telAluno;
    a.responsaveis = lista;
    if (!a.cpf) a.cpf = a.outros.map(o => cpfOk(o.pessoa.cadastro_nacional)).find(Boolean) || null;

    a.endereco = [p.id, ...a.outros.map(o => o.pessoa.id)].map(enderecoDe).find(Boolean) || lista.map(r => r.pessoaId && enderecoDe(r.pessoaId)).find(Boolean) || null;

    const obs = [];
    if (limpa(p.observacao_cadastro)) obs.push(String(p.observacao_cadastro).trim());
    (MED.get(p.id) || []).forEach(m => {
      if (m.deficiencia_id && DEF.get(m.deficiencia_id)) obs.push(`Deficiência: ${limpa(DEF.get(m.deficiencia_id).nome)}`);
      if (limpa(m.alergia)) obs.push(`Alergia: ${limpa(m.alergia)}`);
      if (limpa(m.alergia_alimentar)) obs.push(`Alergia alimentar: ${limpa(m.alergia_alimentar)}`);
      if (limpa(m.medicamento)) obs.push(`Medicamento: ${limpa(m.medicamento)}`);
      if (limpa(m.plano_saude)) obs.push(`Plano de saúde: ${limpa(m.plano_saude)}`);
      if (limpa(m.observacao_medica)) obs.push(`Saúde: ${String(m.observacao_medica).trim()}`);
    });
    if (limpa(a.alunoOrigem.codigo_inep)) obs.push(`Código INEP: ${limpa(a.alunoOrigem.codigo_inep)}`);
    a.observacoes = obs.join('\n') || null;
  });

  /* notas e faltas por bimestre */
  const CRITAV = porId(d.criterios_avaliacoes), AVAL = porId(d.avaliacoes.filter(x => !sim(x.cancelado)));
  const COMP = { AT: 'at', TBL: 'tbl', TESTE: 'te', PRO: 'pr', RP: 'rp' };
  const compsPorNota = new Map();
  d.notas_avaliacoes.forEach(na => {
    if (sim(na.cancelado)) return;
    const av = AVAL.get(na.avaliacao_id); if (!av) return;
    const ca = CRITAV.get(av.criterio_avaliacao_id);
    // só o critério do 2º ao 9º ano tem as mesmas colunas do portal (AT, TBL, TESTE, PROVA, RP)
    if (!ca || !/2. AO 9/.test(semAcento(CRIT.get(ca.criterio_avaliativo_id)?.nome))) return;
    const col = COMP[limpa(ca.sigla)]; if (!col) return;
    if (!compsPorNota.has(na.nota_id)) compsPorNota.set(na.nota_id, {});
    compsPorNota.get(na.nota_id)[col] = num(na.avaliacao);
  });
  const mediaBim = n => {
    const v = [n.at, n.tbl, n.te, n.pr];
    if (v.every(x => x == null)) return n.rp ?? null;
    let m = Math.min(10, trunc1(v.reduce((s, x) => s + (x || 0), 0) / 3));
    if (n.rp != null && n.rp > m) m = trunc1((m + n.rp) / 2);
    return m;
  };
  const DIARIO = porId(d.diarios.filter(x => !sim(x.cancelado) && sim(x.periodo_regular) && Number(x.periodo_letivo) >= 1 && Number(x.periodo_letivo) <= 4));
  const notasPorMat = agrupar(d.notas.filter(n => !sim(n.cancelado)), 'matricula_id');
  const est = { notasComponentes: 0, notasSoMedia: 0, divergentes: 0, foraDoLimite: 0, exemplosDivergentes: [] };
  alunos.forEach(a => a.matriculas.forEach(m => {
    m.notas = new Map(); m.faltas = new Map();
    m.origens.forEach(origem => (notasPorMat.get(origem) || []).forEach(n => {
      const di = DIARIO.get(n.diario_id); if (!di) return;
      const disc = discPorId.get(di.disciplina_id); if (!disc) return;
      const k = `${disc.nome}|${di.periodo_letivo}`;
      const nota = num(n.nota), falta = num(n.falta);
      if (falta && !m.faltas.has(k)) m.faltas.set(k, Math.round(falta));
      if (m.notas.has(k)) return;
      const c = compsPorNota.get(n.id);
      if (c && Object.values(c).some(v => v != null)) {
        const r = { at: c.at ?? null, tbl: c.tbl ?? null, te: c.te ?? null, pr: c.pr ?? null, rp: c.rp ?? null };
        // o portal só aceita de 0 a 10 em cada coluna (ex.: uma PROVA digitada como 35 travaria o salvamento da turma)
        const foraDoLimite = Object.keys(r).filter(col => r[col] != null && (r[col] < 0 || r[col] > 10));
        if (foraDoLimite.length) {
          est.foraDoLimite++;
          if (nota != null) { m.notas.set(k, { at: null, tbl: null, te: null, pr: null, rp: nota }); return; }
          foraDoLimite.forEach(col => { r[col] = null; });
        }
        const calc = mediaBim(r);
        if (nota != null && calc != null && Math.abs(calc - nota) > 0.15) {
          // as notas por atividade não fecham com a média do backup: vale a média do backup
          est.divergentes++;
          if (est.exemplosDivergentes.length < 5) est.exemplosDivergentes.push(`${m.ano} ${disc.nome} ${di.periodo_letivo}º bim: atividades dão ${calc}, backup diz ${nota}`);
          m.notas.set(k, { at: null, tbl: null, te: null, pr: null, rp: nota });
        } else { m.notas.set(k, r); est.notasComponentes++; }
      } else if (nota != null) { m.notas.set(k, { at: null, tbl: null, te: null, pr: null, rp: nota }); est.notasSoMedia++; }
    }));
  }));

  /* histórico de anos que não estão nos diários (outras escolas ou anos anteriores ao sistema) */
  const HIST = porId(d.historicos), ESTAB = porId(d.estabelecimentos);
  const hdPorHist = agrupar(d.historicos_disciplinas, 'historico_id'), hnPorHd = agrupar(d.historicos_notas, 'historico_disciplina_id');
  const historico = []; let histIgnorado = 0;
  d.historicos_estabelecimentos.forEach(he => {
    const h = HIST.get(he.historico_id), a = h && ALUNO_POR_PESSOA.get(h.pessoa_id);
    const ano = /^\d{4}$/.test(limpa(he.ano)) ? Number(he.ano) : null, ns = nivelSerie(he.etapa_id);
    if (!a || !ano || !ns || !ns.serie || ns.nivel === 'Educação Infantil') { if (a && limpa(he.ano)) histIgnorado++; return; }
    if (a.matriculas.some(m => m.ano === ano)) return;   // esse ano já vem completo das matrículas e diários
    const escola = limpa(ESTAB.get(he.estabelecimento_id)?.nome) || nomeEscola;
    const sit = he.situacao_id ? situacaoDe(SIT.get(he.situacao_id)?.nome) : null;
    const resultado = sit === 'aprovado' ? 'Aprovado' : sit === 'reprovado' ? 'Reprovado' : sit === 'transferido' ? 'Transferido' : null;
    (hdPorHist.get(he.historico_id) || []).forEach(hd => (hnPorHd.get(hd.id) || []).filter(hn => hn.etapa_id === he.etapa_id).forEach(hn => {
      const media = num(hn.resultado), texto = limpa(hn.resultado);
      if (media == null && !texto) return;
      historico.push({ aluno: a, ano, serie: ns.serie, escola, disciplina: nomeDisc(hd.disciplina_tipo_id), media,
        carga: num(hn.carga_horaria) != null ? Math.round(num(hn.carga_horaria)) : null, faltas: num(hn.falta) != null ? Math.round(num(hn.falta)) : null,
        resultado: media == null ? texto.slice(0, 40) : resultado });
    }));
  });
  // a mesma disciplina no mesmo ano aparece em mais de um histórico às vezes: fica uma só
  const histUnico = new Map(); historico.forEach(x => { const k = `${x.aluno.matricula}|${x.ano}|${semAcento(x.disciplina)}`; if (!histUnico.has(k)) histUnico.set(k, x); });

  return { turmas, discPorId, discsOrigem, alunos, semMatricula, duplicados, ex, anoAtual, historico: [...histUnico.values()], est, aviso, cpfsInvalidos, histIgnorado, nomeEscola };
}

/* ---------- grava ---------- */
// INSERT de várias linhas por comando: no Postgres do Render, acessado de fora, cada comando é uma ida e volta pela internet
function inserirLote(db, tabela, colunas, linhas, tamanho = 500) {
  const marcas = `(${colunas.map(() => '?').join(', ')})`;
  for (let i = 0; i < linhas.length; i += tamanho) {
    const lote = linhas.slice(i, i + tamanho);
    db.rodar(`INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES ${lote.map(() => marcas).join(', ')}`, ...lote.flat());
    if (linhas.length > tamanho) process.stdout.write(`\r  ${tabela}: ${Math.min(i + tamanho, linhas.length)}/${linhas.length}   `);
  }
  if (linhas.length > tamanho) process.stdout.write('\n');
  return linhas.length;
}

// tudo o que a demonstração (dadosExemplo) cria; a ordem respeita as chaves estrangeiras
const TABELAS_DADOS = ['sessoes', 'usuario_alunos', 'mensagens', 'comunicados', 'simulado_resultados', 'simulado_disciplinas', 'simulado_turmas', 'simulados',
  'habilidades', 'planos', 'ocorrencias', 'horario_tempos', 'horarios', 'pre_matriculas', 'cobrancas', 'financeiro_alunos', 'historico_externo', 'faltas', 'notas',
  'matriculas', 'responsaveis', 'catraca_status', 'turma_disciplinas', 'alunos', 'turmas', 'usuarios', 'professores', 'disciplinas', 'auditoria', 'config'];

function gravar(db, M, { apagarDemo = false } = {}) {
  const r = { turmas: 0, disciplinasNovas: [], turmaDisciplinas: 0, alunos: 0, responsaveis: 0, matriculas: 0, notas: 0, faltas: 0, historico: 0 };
  db.transacao(() => {
    // apagar a demonstração fica na mesma transação da importação: se algo der errado, nada muda no banco
    if (apagarDemo) {
      TABELAS_DADOS.forEach(t => db.exec(`DELETE FROM ${t}`));
      // as disciplinas padrão voltam como numa instalação nova (semente.basico), para o resultado ser o mesmo de um banco vazio
      require('./semente').DISCIPLINAS.forEach((nome, i) => db.rodar('INSERT INTO disciplinas (nome, ordem, carga_horaria) VALUES (?, ?, 100)', nome, i));
      db.salvarConfig('escola', { nome: titulo(M.nomeEscola) || 'Escola', anoLetivo: M.anoAtual, cidade: '', telefone: '', email: '' });
    }
    // disciplinas: aproveita as que já existem (comparando sem acento e sem maiúsculas)
    const discId = new Map(db.todos('SELECT id, nome FROM disciplinas').map(x => [semAcento(x.nome), x.id]));
    let ordem = (db.um('SELECT MAX(ordem) m FROM disciplinas').m ?? -1) + 1;
    const cargas = agrupar(M.discsOrigem.map(x => ({ ...M.discPorId.get(x.id) })), 'nome');
    const nomesTodos = [...new Set([...M.discPorId.values()].map(x => x.nome).concat(M.historico.map(h => h.disciplina)))];
    nomesTodos.sort((x, y) => (Number(cargas.get(x)?.[0]?.ordem) || 99) - (Number(cargas.get(y)?.[0]?.ordem) || 99));
    nomesTodos.forEach(nome => {
      if (discId.has(semAcento(nome))) return;
      const ch = (cargas.get(nome) || []).map(x => num(x.carga_horaria)).filter(x => x >= 20);   // valores pequenos são carga semanal
      const moda = ch.length ? Number(Object.entries(ch.reduce((o, v) => (o[v] = (o[v] || 0) + 1, o), {})).sort((a, b) => b[1] - a[1])[0][0]) : 80;
      discId.set(semAcento(nome), db.rodar('INSERT INTO disciplinas (nome, ordem, carga_horaria) VALUES (?, ?, ?)', nome, ordem++, Math.round(moda)).id);
      r.disciplinasNovas.push(nome);
    });
    const did = nome => discId.get(semAcento(nome));

    const turmaId = new Map();
    [...M.turmas.values()].sort((a, b) => a.ano - b.ano || a.serie - b.serie).forEach(t => {
      turmaId.set(t.origem, db.rodar('INSERT INTO turmas (ano_letivo, serie, nome, turno, nivel, criterio, finalizada, bloqueada) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        t.ano, t.serie, t.nome, t.turno, t.nivel, t.criterio, t.finalizada, t.bloqueada).id);
      r.turmas++;
    });
    const td = new Map();
    M.discsOrigem.forEach(x => {
      const tid = turmaId.get(x.turma_id), d = did(M.discPorId.get(x.id).nome);
      td.set(`${tid}|${d}`, [tid, d]);
    });
    r.turmaDisciplinas = inserirLote(db, 'turma_disciplinas', ['turma_id', 'disciplina_id'], [...td.values()]);

    // alunos em lote; depois busca os ids pelo número de matrícula (que é único)
    r.alunos = inserirLote(db, 'alunos', ['matricula', 'nome', 'nascimento', 'turma_id', 'situacao', 'sexo', 'cpf', 'naturalidade', 'endereco', 'observacoes', 'consentimento_biometria', 'criado_em'],
      M.alunos.map(a => [a.matricula, a.nome, a.nascimento, turmaId.get(a.turma.origem), a.situacao, a.sexo, a.cpf, a.naturalidade, a.endereco, a.observacoes, 0, a.criadoEm]));
    const idPorMatricula = new Map(db.todos('SELECT id, matricula FROM alunos').map(x => [Number(x.matricula), Number(x.id)]));
    M.alunos.forEach(a => { a.id = idPorMatricula.get(a.matricula); });

    const resp = [], mats = [], notas = [], faltas = [];
    M.alunos.forEach(a => {
      a.responsaveis.forEach(x => resp.push([a.id, x.nome, x.parentesco, x.tel, x.email, x.cpf]));
      a.matriculas.forEach(m => {
        mats.push([a.id, m.ano, turmaId.get(m.turma.origem), m.turma.nome, m.turma.serie, m.situacao, m.criadoEm]);
        m.notas.forEach((n, k) => { const [nome, bim] = k.split('|'); notas.push([a.id, did(nome), m.ano, Number(bim), n.at, n.tbl, n.te, n.pr, n.rp]); });
        m.faltas.forEach((qtd, k) => { const [nome, bim] = k.split('|'); faltas.push([a.id, did(nome), m.ano, Number(bim), qtd]); });
      });
    });
    r.responsaveis = inserirLote(db, 'responsaveis', ['aluno_id', 'nome', 'parentesco', 'tel', 'email', 'cpf'], resp);
    r.matriculas = inserirLote(db, 'matriculas', ['aluno_id', 'ano_letivo', 'turma_id', 'turma_nome', 'serie', 'situacao', 'criado_em'], mats);
    r.notas = inserirLote(db, 'notas', ['aluno_id', 'disciplina_id', 'ano_letivo', 'bimestre', 'at', 'tbl', 'te', 'pr', 'rp'], notas);
    r.faltas = inserirLote(db, 'faltas', ['aluno_id', 'disciplina_id', 'ano_letivo', 'bimestre', 'qtd'], faltas);
    r.historico = inserirLote(db, 'historico_externo', ['aluno_id', 'ano_letivo', 'serie', 'escola', 'disciplina', 'media', 'carga_horaria', 'faltas', 'resultado'],
      M.historico.map(h => [h.aluno.id, h.ano, h.serie, h.escola, h.disciplina, h.media, h.carga, h.faltas, h.resultado]));
    db.rodar('INSERT INTO auditoria (usuario, acao, detalhe) VALUES (?, ?, ?)', 'migração', 'importou o backup do sistema anterior',
      `${path.basename(ARQ)}: ${r.alunos} alunos, ${r.turmas} turmas, ${r.matriculas} matrículas, ${r.notas} notas`);
  });
  return r;
}

/* ---------- principal ---------- */
(async () => {
  console.log(`Lendo ${ARQ} ...`);
  const dados = await lerDump(ARQ);
  if (!dados.alunos.length) { console.error('Não achei a tabela de alunos no backup.'); process.exit(1); }
  const M = montar(dados);

  const porAno = {}; M.alunos.forEach(a => a.matriculas.forEach(m => { porAno[m.ano] = (porAno[m.ano] || 0) + 1; }));
  const situacoes = {}; M.alunos.forEach(a => { situacoes[a.situacao] = (situacoes[a.situacao] || 0) + 1; });
  const anoMax = Math.max(...Object.keys(porAno).map(Number));
  console.log(`\nEscola no backup: ${M.nomeEscola}`);
  console.log(`Turmas: ${M.turmas.size}   Alunos: ${M.alunos.length}   Matrículas por ano:`, porAno);
  console.log(`Alunos com matrícula em ${anoMax}: ${M.alunos.filter(a => a.matriculas.some(m => m.ano === anoMax)).length}   Situação atual dos alunos:`, situacoes);
  console.log(`Responsáveis: ${M.alunos.reduce((s, a) => s + a.responsaveis.length, 0)}   Alunos sem nenhum responsável: ${M.alunos.filter(a => !a.responsaveis.length).length}   sem telefone de responsável: ${M.alunos.filter(a => !a.responsaveis.some(r => r.tel)).length}`);
  console.log(`Notas por bimestre: ${M.est.notasComponentes} com AT/TBL/TESTE/PROVA/RP + ${M.est.notasSoMedia} só com a média (1º ano, Infantil, Médio)   Divergentes (ficou a média do backup): ${M.est.divergentes}`);
  M.est.exemplosDivergentes.forEach(x => console.log('   ex.:', x));
  console.log(`Faltas lançadas: ${M.alunos.reduce((s, a) => s + a.matriculas.reduce((t, m) => t + m.faltas.size, 0), 0)}   Histórico de anos anteriores/outras escolas: ${M.historico.length} disciplinas`);
  console.log(`Ano atual (último com matrículas): ${M.anoAtual}   Ex-alunos (sem matrícula em ${M.anoAtual}) que ficaram como concluído/transferido: ${M.ex}`);
  // nomes só com --detalhes: o relatório costuma ser copiado e colado, e são dados pessoais
  if (M.semMatricula.length) console.log(`Cadastros sem nenhuma matrícula, que ficaram de fora: ${M.semMatricula.length}${DETALHES ? ': ' + M.semMatricula.join(', ') : ' (nomes com --detalhes)'}`);
  if (M.duplicados.length) console.log(`Mesma criança com dois cadastros no backup, juntados num aluno só: ${M.duplicados.length}`);
  if (M.est.foraDoLimite) console.log(`Notas de atividade fora de 0 a 10 no backup (ficou a média do bimestre): ${M.est.foraDoLimite}`);
  if (M.cpfsInvalidos) console.log(`CPFs de aluno inválidos (ficaram em branco): ${M.cpfsInvalidos}`);
  if (M.histIgnorado) console.log(`Linhas de histórico ignoradas (ano inválido ou Educação Infantil): ${M.histIgnorado}`);
  if (M.aviso.length) { console.log(`Avisos (${M.aviso.length}):`); M.aviso.slice(0, 30).forEach(x => console.log('  -', x)); }

  if (!APLICAR) { console.log('\nSimulação: nada foi gravado. Para gravar, rode de novo com --aplicar'); return; }

  const URL_PG = process.env.DATABASE_URL || '';
  const db = URL_PG ? require('./db-postgres').abrirPostgres(URL_PG) : abrir(BANCO);
  console.log(`\nBanco: ${URL_PG ? 'Postgres (DATABASE_URL: ' + URL_PG.replace(/^[^@]*@/, '').replace(/\?.*$/, '') + ')' : BANCO}`);
  const sair = msg => { console.error(msg); db.fechar(); process.exit(1); };
  const conta = t => Number(db.um(`SELECT COUNT(*) n FROM ${t}`).n);
  const usuariosDemo = conta("usuarios WHERE login LIKE '%.demo'"), usuariosReais = conta("usuarios WHERE login NOT LIKE '%.demo'");
  if (usuariosDemo) {
    // banco que já rodou a demonstração online: tem alunos fictícios e usuários com a senha pública demo1234
    if (!APAGAR_DEMO) sair(`O banco tem os dados fictícios da demonstração (${usuariosDemo} usuários de teste com a senha demo1234). Rode de novo com --apagar-demo para apagá-los antes de importar.`);
    if (usuariosReais) sair(`O banco tem ${usuariosReais} usuários que não são da demonstração; por segurança não apago nada. Use um banco vazio.`);
    console.log('Os dados fictícios da demonstração (alunos, turmas, usuários de teste e o resto) serão apagados antes de importar.');
  } else {
    const jaTem = conta('alunos'), turmasJa = conta('turmas');
    if (jaTem || turmasJa) sair(`O banco já tem ${jaTem} alunos e ${turmasJa} turmas. A migração só roda num banco sem alunos e sem turmas (para não duplicar cadastros).`);
  }
  if (!URL_PG) {
    const pasta = path.join(path.dirname(BANCO), 'backups'); fs.mkdirSync(pasta, { recursive: true });
    const copia = path.join(pasta, `${path.basename(BANCO, '.db')}-antes-da-migracao-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.exec(`VACUUM INTO '${copia.replace(/'/g, "''")}'`);
    console.log(`Cópia do banco antes da migração: ${copia}`);
  }
  const ini = Date.now();
  const r = gravar(db, M, { apagarDemo: usuariosDemo > 0 });
  db.fechar();
  console.log(`Gravado em ${((Date.now() - ini) / 1000).toFixed(1)}s:`, { ...r, disciplinasNovas: r.disciplinasNovas.join(', ') });
})().catch(e => { console.error('Erro na migração:', e); process.exit(1); });
