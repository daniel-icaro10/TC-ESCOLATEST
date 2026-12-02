# Portal Escolar

Sistema de gestão escolar com controle de acesso por catraca Control iD e portal para as famílias.

O sistema roda **num computador da escola** (o mesmo que fica na rede da catraca), e os outros computadores usam pelo navegador. Os dados ficam num banco SQLite dentro da escola, com backup automático todo dia.

Com SQLite não tem dependências nem etapa de build. Precisa só do **Node.js 22.13 ou mais novo** (a versão LTS do site oficial serve). Para usar Postgres, veja "Banco de dados: SQLite ou Postgres".

## O que o sistema faz

| Área | Telas |
|---|---|
| Secretaria | Alunos (ficha completa, situação, autorização de biometria), responsáveis, professores, importação por planilha, turmas, disciplinas, diários, boletins, histórico escolar, horários, simulados |
| Matrículas | Matrícula, rematrícula (virada de ano com cópia das turmas), pré-matrícula on-line com página pública para as famílias |
| Notas | Lançamento de notas e faltas por bimestre, entrega de diários pelo professor, bloqueio de lançamentos |
| Pedagógico | Planejamento de aulas (o professor envia, a coordenação aprova), ocorrências, acompanhamento de alunos em risco, habilidades da BNCC |
| Controle de acesso | Cadastro na catraca por rosto, cartão e senha; liberação manual; acessos do dia; presença por turma; conexão com a catraca |
| Financeiro | Mensalidades, bolsas, pagamentos, recibos, multa e juros, inadimplência com lembrete por WhatsApp |
| Comunicação | Comunicados por público, mensagens internas, tutoriais, suporte |
| Família | Login do responsável com boletim, entradas e saídas pela catraca, mensalidades e comunicados dos próprios filhos |
| Relatórios | Ata de resultados, ficha individual, relação de alunos, lista de assinatura, contatos dos responsáveis (todos imprimíveis) |
| Administração | Dados da escola, usuários e tipos de acesso, registro de atividades, backup |

## Testar (demonstração)

Dê dois cliques em `servidor/demo.bat`. Ele abre uma catraca simulada e o sistema com dados fictícios em `http://localhost:8787`. Entre com um dos usuários de teste, todos com a senha `demo1234`:

- `admin.demo`
- `secretaria.demo`
- `coordenacao.demo`
- `professor.demo`
- `portaria.demo`
- `financeiro.demo`
- `familia.demo`

Sem Windows: rode `node servidor/simulador.js` num terminal e, em outro, `CONFIG=config.demo.json node servidor/server.js`.

## Instalar na escola

1. Copie a pasta do projeto **inteira** para o computador da recepção, ligado na mesma rede da catraca (de preferência num caminho simples, como `C:\PortalEscolar`). As pastas `public` e `servidor` ficam lado a lado.
2. Dê dois cliques em `servidor/instalar.bat` e clique em **Sim** quando o Windows pedir permissão de administrador. Ele:
   - instala o **Node.js** LTS se faltar ou se a versão for antiga (pelo `winget` ou baixando de nodejs.org; precisa de internet só nessa hora);
   - libera a porta 8787 no firewall para a rede privada e desliga a suspensão na tomada;
   - faz o servidor abrir sozinho quando o Windows liga (e voltar sozinho se fechar por algum erro);
   - cria o atalho **Portal escolar** na área de trabalho, abre o sistema e mostra os endereços para os outros computadores.

   O que aconteceu fica em `servidor/dados/instalar.log`. Se a rede estiver marcada como **pública** no Windows, o instalador avisa: mude para **privada**, senão os outros computadores não conseguem entrar.
   - Sem internet no computador: instale o Node.js LTS (https://nodejs.org) com um instalador trazido de outro computador e rode o `instalar.bat` de novo.
   - Para usar só de vez em quando, sem início automático, use `servidor/iniciar.bat` e deixe a janela aberta.
3. No navegador que abriu (`http://localhost:8787`), como é o primeiro acesso, o sistema pede para criar o **administrador**.
4. Siga **Central de ajuda > Tutoriais > Primeiros passos**:
   - confira os dados da escola e o ano letivo;
   - crie os usuários;
   - importe os alunos por planilha;
   - configure a catraca em **Controle de acesso > Conexão com a catraca**.
5. Nos outros computadores da escola, abra um dos endereços que o instalador mostrou (ex.: `http://192.168.0.10:8787`).

Deixe o Windows desse computador entrando sozinho no usuário: o servidor só abre depois do login.

### Câmera nos outros computadores

O navegador só libera a webcam em `localhost` ou em endereço `https`. Por isso, a foto pela webcam funciona no computador do servidor. Nos outros computadores, use **Capturar na catraca** (o aluno olha para a câmera da própria catraca) ou **Enviar arquivo**.

### Acesso de fora da escola (famílias e pré-matrícula)

Dentro da rede da escola tudo funciona direto. Para as famílias entrarem de casa e para a pré-matrícula on-line, o servidor precisa estar publicado na internet com `https`.

O jeito mais simples e seguro é um túnel, como o [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), que não exige abrir portas no roteador. O endereço `https` do túnel também libera a webcam em qualquer computador.

Antes de publicar, confira se todos os usuários têm senhas fortes.

### Backup

O banco fica em `servidor/dados/escola.db`. Todo dia o servidor guarda uma cópia em `servidor/dados/backups` e mantém os últimos 30 dias.

Em **Configurações > Dados da escola > Baixar backup agora**, o administrador baixa uma cópia na hora. **Leve uma cópia para fora do computador toda semana** (pendrive ou nuvem). O arquivo tem dados pessoais: guarde em lugar seguro.

Para restaurar:

1. Feche o servidor.
2. Copie o backup escolhido por cima de `servidor/dados/escola.db`.
3. Apague os arquivos `escola.db-wal` e `escola.db-shm`, se existirem.
4. Abra o servidor de novo.

### Atualizar o sistema

1. Feche o servidor.
2. Substitua as pastas `public` e `servidor` pelas novas, **mantendo `servidor/dados`** (o banco e os backups) e `servidor/config.json`, se existir.
3. Abra o servidor de novo. As mudanças no banco são aplicadas sozinhas na primeira abertura.

## Usuários e permissões

| Tipo | O que pode fazer |
|---|---|
| Administrador | Tudo, inclusive usuários, configurações, catraca e backup |
| Secretaria | Cadastros, matrículas, notas, boletins, relatórios, cadastro na catraca e acessos das famílias; consulta o financeiro |
| Coordenação | Consulta tudo; notas, ocorrências, acompanhamento, aprovação de planejamentos e acessos da catraca |
| Professor | Só as próprias turmas: notas, faltas, entrega de diários, planejamento, horário, habilidades e ocorrências |
| Portaria | Liberação da catraca, acessos e presença por turma |
| Financeiro | Mensalidades, pagamentos e inadimplência; consulta os cadastros |
| Família | Só os próprios filhos: boletim, entradas e saídas, mensalidades, comunicados e mensagens para a escola |

As permissões são conferidas no servidor em toda operação.

- Senhas são guardadas com scrypt.
- A sessão vale 12 horas.
- O login bloqueia por 10 minutos depois de 5 tentativas erradas.
- Tudo o que é alterado fica no **Registro de atividades** (Configurações).

## LGPD

- **Biometria facial:** a foto do rosto é dado biométrico de menor. O sistema só cadastra o rosto na catraca se a ficha do aluno tiver a **autorização do responsável** marcada (guarde o termo assinado). Sem autorização, o aluno passa por cartão ou senha.
- **Saída da catraca:** retirar a autorização apaga a foto da catraca. Aluno transferido, cancelado ou excluído sai da catraca automaticamente.
- **Exclusão:** excluir o aluno apaga notas, faltas, responsáveis, ocorrências, cobranças e o cadastro na catraca.
- **Pré-matrícula:** o formulário pede o aceite do uso dos dados. Apague os pedidos que não viraram matrícula.
- **Quem vê o quê:** professores veem só os alunos das próprias turmas, a portaria vê só nome, matrícula e turma, e cada família vê só os próprios filhos.

## Catraca Control iD

O navegador não fala direto com a catraca, porque ela só tem HTTP na rede local e não libera CORS. Quem fala com ela é o servidor, usando a [API de acesso da Control iD](https://www.controlid.com.br/docs/access-api-pt/). O login da catraca fica no servidor e nunca vai para o navegador.

Cartão com número impresso no formato `área,código` (ex.: `123,45678`) é gravado como `área × 2³² + código`, como manda a documentação. Só dígitos são gravados como estão. Na dúvida, use **Ler na catraca** e o aluno aproxima o cartão do leitor.

## Render (sistema real com Postgres)

O `render.yaml` sobe o sistema (`servidor/server.js` com `config.render.json`: sem dados fictícios, atrás de proxy) e um **Postgres** do Render, ligado pela variável `DATABASE_URL`. O Render gera sozinho o `CODIGO_PRIMEIRO_ACESSO` (em **Environment**, no painel do serviço): a tela de primeiro acesso pede esse código para criar o administrador. No plano gratuito o serviço "dorme" depois de 15 minutos parado e leva cerca de 1 minuto para acordar.

> **O Postgres do plano free expira 30 dias depois de criado, e os dados vão junto.** Com dados reais de alunos, mude o banco para um plano pago (ex.: `basic-256mb`) antes desse prazo.

Para mostrar o sistema a alguém sem dados reais, use a demonstração local (`demo.bat` ou `npm run demo`). Nunca ligue o `demo-online.js` / `config.online.json` num banco com dados reais: ele cria usuários de teste com a senha pública `demo1234`.

Para ligar o banco num serviço que já existe no Render (sem Blueprint):

1. **New > Postgres**, plano Free, na mesma região do serviço web.
2. No banco criado, copie a **Internal Database URL**.
3. No serviço web: em **Environment**, crie `DATABASE_URL` com essa URL; em **Settings**, troque o Build Command para `npm ci --omit=dev`.
4. Ainda em **Environment**, crie `CONFIG` = `config.render.json` e `CODIGO_PRIMEIRO_ACESSO` com um código só seu; o Start Command é `node servidor/server.js`.
5. Faça um novo deploy. No log deve aparecer `Banco de dados: Postgres (...)`.

## Migração do sistema anterior

`servidor/migrar-backup.js` importa o backup do sistema anterior (arquivo `.sql` do `pg_dump`): turmas de todos os anos, alunos, responsáveis, matrículas por ano, disciplinas das turmas, notas e faltas por bimestre e o histórico de anos cursados antes. O `.sql` tem dados pessoais e fica fora do Git (`backup_*.sql` no `.gitignore`), por isso a migração roda no computador onde está o backup:

```
node servidor/migrar-backup.js backup_entidadeXXXX.sql                 só simula e mostra o relatório
node servidor/migrar-backup.js backup_entidadeXXXX.sql --aplicar       grava no SQLite local (servidor/dados/escola.db)
```

Para gravar no Postgres do Render, copie a **External Database URL** do banco no painel do Render e rode (no PowerShell):

```
$env:DATABASE_URL = "postgresql://escola:...@....render.com/escola"
node servidor/migrar-backup.js backup_entidadeXXXX.sql --aplicar
```

A migração só roda num banco sem alunos e sem turmas (não duplica nada) e grava tudo numa transação só: se der erro no meio, nada fica gravado. Se o banco tiver os dados fictícios da antiga demonstração online (usuários `*.demo`), acrescente `--apagar-demo`: eles são apagados na mesma transação da importação. O script se recusa a apagar se houver qualquer usuário que não seja da demonstração. A lista de nomes dos cadastros deixados de fora só aparece com `--detalhes`.

Alunos sem matrícula no último ano do backup já saíram da escola: ficam como **Concluído** (terminaram o 9º ano ou o Médio aprovados) ou **Transferido**, e o resultado de cada ano continua no histórico. As turmas dos anos anteriores entram com os lançamentos bloqueados.

Ordem no Render: 1) sincronize o Blueprint (o servidor real sobe e, se o banco veio da demonstração, desativa os usuários `*.demo`); 2) rode a migração do seu computador com a External Database URL (com `--apagar-demo` se o banco veio da demonstração); 3) abra o endereço e faça o primeiro acesso com o `CODIGO_PRIMEIRO_ACESSO`.

## Banco de dados: SQLite ou Postgres

Sem a variável `DATABASE_URL`, o sistema usa SQLite (`servidor/dados/escola.db`), sem instalar nada. Com `DATABASE_URL` (Render, VPS), usa Postgres: rode `npm install` na pasta do projeto para instalar o driver `pg`. As tabelas são criadas sozinhas na primeira vez.

Numa VPS com Postgres: crie o banco, defina `DATABASE_URL=postgres://usuario:senha@localhost:5432/escola` e `CONFIG=config.render.json` (sem dados fictícios, atrás de proxy) e, se o endereço for público, `CODIGO_PRIMEIRO_ACESSO` com um código só seu: a tela de primeiro acesso pede esse código para criar o administrador. No Postgres o botão "Baixar backup" gera um arquivo JSON com todas as tabelas; o backup completo fica a cargo do `pg_dump` ou do provedor.

O código continua escrevendo o SQL no formato do SQLite: `servidor/db-postgres.js` traduz para o Postgres e roda as consultas numa thread separada (`db-postgres-worker.js`), mantendo a mesma API síncrona do `db.js`. Ao mudar o banco, acrescente a migração nos dois arquivos (`MIGRACOES` e `MIGRACOES_PG`).

## Estrutura

```
public/                    portal (HTML, CSS e JavaScript, sem build)
  index.html               esqueleto da página
  pre-matricula.html       formulário público de pré-matrícula
  css/estilo.css           estilos
  js/                      telas: base, dados, secretaria, academico, matriculas, catraca,
                           config, comunicacao, pedagogico, financeiro, familia
servidor/
  server.js                servidor HTTP, portal, API e backup
  db.js                    banco SQLite e migrações (versão do banco em PRAGMA user_version)
  db-postgres.js           banco Postgres (DATABASE_URL): tradução do SQL e migrações
  db-postgres-worker.js    thread que conversa com o Postgres
  auth.js                  login, sessões, usuários e permissões
  escola.js                turmas, alunos, responsáveis, professores, notas
  academico.js             importação por planilha e histórico escolar
  matriculas.js            matrículas, rematrícula e pré-matrícula
  pedagogico.js            horários, ocorrências, planejamento, BNCC e simulados
  financeiro.js            mensalidades, pagamentos e inadimplência
  comunicacao.js           comunicados, mensagens e suporte
  familia.js               portal da família
  catraca.js               integração com a catraca Control iD
  simulador.js             catraca simulada para testes
  semente.js               dados iniciais e dados de demonstração
  *.bat                    iniciar, iniciar com o Windows, demonstração
```

> As imagens `referencia*.jpeg` estão no `.gitignore` porque mostram dados reais de alunos.
