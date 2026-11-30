# Gestão de Frota · Implantação FICO

Sistema web para controlar a frota alugada: inventário, ordens de serviço com SLA de 96h, veículos reserva, preventivas por KM, idade dos contratos, telemetria do rastreador, relatórios e **histórico completo de cada item**.

- **Sem servidor e sem banco de dados.** O site (GitHub Pages) contém só o programa.
- **Os dados ficam numa pasta da empresa** (OneDrive/SharePoint), lida e gravada direto pelo navegador.
- **Cada veículo, OS e reserva tem sua própria pasta**, com o estado atual e um arquivo para cada alteração (quem, quando, antes → depois, motivo).

---

## 1. Como usar (equipe)

### Navegador
Use **Chrome ou Edge no computador**. Em Firefox, Safari ou celular o sistema abre só para **consulta** de um backup (.zip).

### Primeira vez (administrador)
1. No SharePoint da gerência, use a pasta **vazia** `FROTA-FICO-DADOS` e clique em **Sincronizar** para ela aparecer no seu computador.
2. Abra o site → **Conectar à pasta FROTA-FICO-DADOS** → escolha essa pasta → confirme **Preparar pasta** (só acontece uma vez, com a pasta vazia).
3. Informe seu nome: você vira o primeiro administrador.
4. Vá em **Importar planilha**, escolha a `Inventário_Manutenção_Reservas_Rev_06.xlsm`, confira a padronização de nomes e clique em **Gravar**.
5. Em **Configurações → Usuários**, cadastre os fiscais, gestores e gerentes.

### Demais usuários
1. Sincronize a mesma pasta `FROTA-FICO-DADOS` no computador.
2. Abra o site → **Conectar à pasta FROTA-FICO-DADOS** → escolha a pasta → escolha seu nome.
   O sistema só aceita uma pasta com esse nome; qualquer outra é recusada.
3. Nas próximas vezes o sistema reabre sozinho (o Chrome pode pedir para confirmar o acesso).

### Quem pode ver e alterar
Sem servidor não existe login de verdade. **Quem controla o acesso é a permissão da pasta no SharePoint/OneDrive:**
- quem só consulta → permissão de **leitura** (o sistema entra em modo consulta sozinho);
- quem edita → permissão de **edição**.

O perfil escolhido no sistema (administrador, gestor, fiscal, gerente, leitura) controla só o que aparece na tela e identifica o autor no histórico.

### Vários usuários ao mesmo tempo
- A cada 60 s (e ao voltar para a aba) o sistema busca alterações dos outros.
- Ao abrir a edição de um item, os outros veem “Fulano está editando”.
- Se dois salvarem o mesmo item, o segundo vê as diferenças e escolhe qual versão manter. Tudo fica no histórico.

### Backup
- Automático: um ZIP por dia em `backups/` (guarda os 30 mais recentes). Anexos não entram no ZIP.
- Manual: **Configurações → Backup**.
- Restaurar: **Configurações → Backup → Restaurar** (antes, o estado atual é salvo).

---

## 2. Onde ficam os dados

```
FROTA-FICO-DADOS/
├── _sistema/        manifesto, configurações, usuários, travas de edição, diário de alterações
├── cadastros/       locadoras, oficinas, gerências, pessoas, bases, modelos... + histórico
├── inventario/<PLACA>/        atual.json + historico/ (um arquivo por alteração)
├── manutencao/<MAN-000001>/   atual.json + historico/ + anexos/
├── reservas/<RES-000001>/     atual.json + historico/
├── telemetria/<ano>/<ano-mês>.json
├── importacoes/     relatório de cada importação
├── indices/         caches (podem ser apagados; “Reconstruir índices” refaz)
├── relatorios/      cópias dos XLSX exportados
└── backups/
```

O histórico é a fonte da verdade: o `atual.json` pode ser refeito a qualquer momento somando os eventos (**Configurações → Integridade → Reconstruir índices**).

---

## 3. Publicar no GitHub Pages

1. Crie um repositório no GitHub (ex.: `frota-fico`) e envie este projeto:
   ```bash
   git init && git add -A && git commit -m "Sistema de gestão de frota"
   git branch -M main
   git remote add origin https://github.com/<seu-usuario>/frota-fico.git
   git push -u origin main
   ```
2. No repositório: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. A cada push na `main`, o **CI** roda (verificação de dados, tipos, lint, testes unitários, auditoria de dependências, build e testes no navegador). Se passar, o **Publicar no GitHub Pages** publica em `https://<seu-usuario>.github.io/frota-fico/`.

> **Nunca coloque a planilha, backups ou a pasta de dados no repositório.** O `.gitignore` bloqueia `.xlsx/.xlsm/.csv/.zip`, e o CI falha se encontrar dados (`npm run check:sem-dados`). No plano gratuito o repositório do Pages é público.

---

## 4. Desenvolvimento

Requisitos: Node 22.

```bash
npm ci
npm run dev              # http://localhost:5173
npm run typecheck
npm run lint
npm run test             # unitários + cobertura
npm run build:pages      # build com o caminho do GitHub Pages
npx playwright install chromium
npm run test:e2e         # navegador real: fluxos, conflito, importação, acessibilidade (axe), F5 em todas as rotas
npm run check:sem-dados
```

Teste opcional com a planilha real (fica só no seu computador):
```bash
PLANILHA_REAL=/caminho/Inventario_Rev_06.xlsm npx vitest run tests/unit/planilha-real.test.ts
```

### Estrutura do código
```
src/lib/armazenamento/  acesso à pasta (File System Access API, OPFS, memória)
src/lib/dados/          base em memória, histórico por item, diário, índices, backup
src/lib/regras/         SLA, preventiva, troca, placa, datas (funções puras, testadas)
src/lib/servicos/       operações (abrir/concluir OS, reservas, desmobilizar, mesclar cadastros)
src/lib/importacao/     leitor/gravador XLSX próprio, planilha Rev 06, telemetria, normalização
src/lib/calculos/       painel, alertas, relatórios
src/telas/              telas
tests/                  unitários, ponta a ponta e planilha FICTÍCIA de teste
```

### Regras de negócio (da planilha)
| Regra | Valor |
|---|---|
| SLA | atenção a partir de 72h, vencido acima de 96h (configurável; horas corridas ou úteis) |
| Preventiva | a cada 10.000 km (Renegade 12.000 km, configurável por modelo), aviso 1.000 km antes |
| Troca do veículo | “próximo” a partir de 600 dias, “necessária” a partir de 730 dias |
| Veículo × OS | abrir OS põe o veículo “Em manutenção”; fechar a última OS volta ao status anterior; concluir preventiva grava o KM |
| KM atual | último odômetro válido do rastreador pela data (“-” e 0 = sem report; picos isolados de um dia são ignorados). Sem telemetria: maior KM informado em OS |
| Correção manual de KM | **Corrigir só agora**: vale até chegar leitura do Sitrack com data mais nova que a correção (reimportar dias antigos não apaga). **Rastreador descalibrado**: guarda a diferença painel − Sitrack e soma em todas as leituras até alguém remover. Motivo obrigatório, tudo no histórico do veículo |
| Alertas de KM | Sitrack diferente da correção manual, ou odômetro caindo, acima do limite (padrão 500 km, em Configurações) |
| Importar KM | Telemetria / KM → Importar KM (Sitrack): arquivo do Sitrack direto ou a planilha modelo (botão “Baixar planilha modelo”). Mesmo dia reimportado substitui, não duplica; a tela mostra de qual data exportar |

### Segurança e LGPD
- Nenhum dado, segredo ou token no código. Nada é enviado à internet.
- Política de segurança (CSP) restritiva; sem scripts externos.
- Todo arquivo lido da pasta é validado (Zod). Caminhos nunca são montados com texto digitado.
- Anexos: tipo conferido pelos bytes (PDF, JPG, PNG, WEBP), até 10 MB.
- A coluna **Senha Cartão Veloe** da planilha é descartada e nunca é gravada.
- Dados pessoais: só nome (e e-mail corporativo opcional).

### Limitações conhecidas
- Edição só em Chrome/Edge de computador (exigência da API de pastas do navegador).
- A sincronização entre usuários depende do OneDrive/SharePoint (alguns segundos a minutos).
- Não há login com senha: o controle de acesso é a permissão da pasta.
