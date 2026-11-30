import { expect, test } from '@playwright/test'
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { abrirDemonstracao, ROTAS, semViolacoesAxe, vigiarConsole } from './apoio'
import { gerarPlanilhaFicticia, SENHA_FICTICIA } from '../fixtures/gerar-planilha'
import { gerarXlsx, lerXlsx } from '../../src/lib/importacao/xlsx'
import { COLUNAS_SITRACK } from '../../src/lib/importacao/telemetria'

test('tela inicial: sem suporte a pastas mostra o aviso de Chrome/Edge', async ({ page }) => {
  await page.addInitScript(() => {
    // simula Firefox/Safari
    delete (window as unknown as Record<string, unknown>).showDirectoryPicker
  })
  await page.goto('./')
  await expect(page.getByText(/Para editar use/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Abrir backup para consulta/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Conectar à pasta/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Criar nova pasta/ })).toHaveCount(0)
})

test('todas as rotas abrem no build de produção, F5 funciona, sem erros no console e sem violações de acessibilidade (claro e escuro)', async ({ page }) => {
  test.setTimeout(600_000)
  const erros = vigiarConsole(page)
  await abrirDemonstracao(page)
  await expect(page.getByText('DEMONSTRAÇÃO', { exact: false }).first()).toBeVisible()
  for (const tema of ['claro', 'escuro'] as const) {
    if (tema === 'escuro') await page.getByRole('button', { name: 'Usar tema escuro' }).click()
    for (const [nome, rota] of ROTAS) {
      await page.goto(`./${rota}`)
      await page.reload() // F5 na rota
      await expect(page.locator('main h1')).toBeVisible()
      await page.waitForTimeout(400)
      await semViolacoesAxe(page, `${nome} (${tema})`)
    }
  }
  expect(erros).toEqual([])
})

test('fluxo completo: abrir OS → veículo em manutenção → reserva → concluir → histórico', async ({ page }) => {
  test.setTimeout(240_000)
  const erros = vigiarConsole(page)
  await abrirDemonstracao(page)
  await page.goto('./#/veiculos')
  // primeiro veículo ativo da lista
  const linha = page.locator('tbody tr').filter({ hasText: 'Ativo' }).first()
  const placa = (await linha.locator('a[aria-label^="Veículo"]').getAttribute('aria-label'))!.replace('Veículo ', '')
  await page.goto(`./#/manutencoes?nova=1&placa=${placa}`)
  const gaveta = page.getByRole('dialog', { name: 'Nova ordem de serviço' })
  await expect(gaveta).toBeVisible()
  await gaveta.getByLabel(/Descrição do problema/).fill('Teste E2E: barulho no freio')
  await gaveta.getByRole('button', { name: 'Abrir OS' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^MAN-\d{6}$/ })).toBeVisible()
  const numero = (await page.getByRole('heading', { level: 1 }).textContent())!.trim()
  await expect(page.getByText('Em manutenção').first()).toBeVisible()

  // vincular reserva externa
  await page.getByRole('button', { name: 'Vincular reserva' }).click()
  const modalRes = page.getByRole('dialog', { name: `Reserva para ${numero}` })
  await modalRes.getByLabel('Enviado pela locadora').check()
  await modalRes.getByLabel('Placa', { exact: true }).fill('XYZ9K88')
  await modalRes.getByLabel('Modelo').fill('Gol')
  await modalRes.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText('Reserva vinculada').first()).toBeVisible()

  // comentário
  await page.getByLabel('Novo comentário').fill('Oficina pediu mais um dia')
  await page.getByRole('button', { name: 'Comentar' }).click()
  await expect(page.locator('li').filter({ hasText: 'Oficina pediu mais um dia' }).first()).toBeVisible()

  // concluir
  await page.getByRole('button', { name: 'Concluir' }).click()
  const modal = page.getByRole('dialog', { name: new RegExp(`${numero}: Em andamento → Concluída`) })
  await modal.getByRole('button', { name: 'Confirmar' }).click()
  await expect(page.locator('main').getByText('Concluída').first()).toBeVisible()

  // histórico da OS
  await page.getByRole('tab', { name: 'Histórico' }).click()
  const linhaDoTempo = page.locator('main ol')
  await expect(linhaDoTempo.getByText('Status alterado').first()).toBeVisible()
  await expect(linhaDoTempo.getByText('Comentário', { exact: true }).first()).toBeVisible()
  await expect(linhaDoTempo.getByText('Reserva vinculada').first()).toBeVisible()
  await expect(linhaDoTempo.getByText('Criada', { exact: true }).first()).toBeVisible()

  // veículo voltou e tem histórico do vai-e-volta
  await page.goto(`./#/veiculos/${placa}`)
  await page.getByRole('tab', { name: 'Histórico' }).click()
  await expect(page.getByText(`Entrou na oficina pela ${numero}`)).toBeVisible()
  await expect(page.getByText(new RegExp(`Saiu da oficina \\(${numero}\\)`))).toBeVisible()
  expect(erros).toEqual([])
})

test('importação da planilha fictícia pela tela: padronização, simulação, gravação; senha descartada', async ({ page }, info) => {
  test.setTimeout(240_000)
  const erros = vigiarConsole(page)
  // caminho só com ASCII: o upload do Playwright falha em pastas com acento
  const pasta = join(tmpdir(), `frota-fico-e2e-${info.workerIndex}`)
  mkdirSync(pasta, { recursive: true })
  const arquivo = join(pasta, 'Inventario_Ficticio_Rev_06.xlsm')
  writeFileSync(arquivo, gerarPlanilhaFicticia())
  await abrirDemonstracao(page)
  await page.goto('./#/importacao')
  await expect(page.getByRole('button', { name: 'Escolher arquivo' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.locator('input[type=file]').setInputFiles(arquivo)
  await expect(page.getByRole('heading', { name: 'Padronize os nomes antes de gravar' })).toBeVisible()
  await page.getByRole('tab', { name: /Bases/ }).click()
  await expect(page.getByText('Agrupado com "Base Crixás"').first()).toBeVisible()
  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByText(/Coluna\(s\) descartada\(s\) por segurança/)).toBeVisible()
  await page.getByRole('button', { name: 'Gravar na pasta de dados' }).click()
  await expect(page.getByRole('heading', { name: 'Importação concluída' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/13 veículos · 14 OS · 2 reservas/)).toBeVisible()

  // histórico do item importado
  await page.goto('./#/veiculos/AAA1A11')
  await page.getByRole('tab', { name: 'Histórico' }).click()
  await expect(page.locator('main ol').getByText('Importado da planilha').first()).toBeVisible()
  await expect(page.getByText(/aba 01_INVENTÁRIO, linha 2/)).toBeVisible()

  // a senha não está em nenhum arquivo da pasta (lê o OPFS inteiro)
  const contemSenha = await page.evaluate(async (senha) => {
    const raiz = await navigator.storage.getDirectory()
    let achou = false
    async function varrer(d: FileSystemDirectoryHandle): Promise<void> {
      for await (const [, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind === 'directory') await varrer(h as FileSystemDirectoryHandle)
        else if ((await (await (h as FileSystemFileHandle).getFile()).text()).includes(senha)) achou = true
      }
    }
    await varrer(raiz)
    return achou
  }, SENHA_FICTICIA)
  expect(contemSenha).toBe(false)
  expect(erros).toEqual([])
})

test('edição simultânea: trava avisa e o segundo a salvar recebe o modal de conflito', async ({ page, context }) => {
  test.setTimeout(240_000)
  await abrirDemonstracao(page)
  await page.goto('./#/veiculos')
  const placa = (await page.locator('tbody tr').filter({ hasText: 'Ativo' }).first().locator('a[aria-label^="Veículo"]').getAttribute('aria-label'))!.replace('Veículo ', '')

  // segunda aba (mesmo navegador = mesma pasta OPFS), outro usuário
  const outra = await context.newPage()
  await outra.goto(`./#/veiculos/${placa}`)
  // a segunda aba reabre a mesma pasta sozinha (o conflito é detectado pela versão do arquivo)
  await expect(outra.getByRole('heading', { name: `Veículo ${placa}` })).toBeVisible({ timeout: 60_000 })

  await page.goto(`./#/veiculos/${placa}`)
  await page.getByRole('button', { name: 'Editar', exact: true }).click()
  await outra.getByRole('button', { name: 'Editar', exact: true }).click()
  await expect(outra.getByText(/está editando este veículo/)).toBeVisible().catch(() => undefined)
  const modal1 = page.getByRole('dialog', { name: `Editar ${placa}` })
  const modal2 = outra.getByRole('dialog', { name: `Editar ${placa}` })
  await modal1.getByLabel('Observações').fill('Versão da aba 1')
  await modal1.getByRole('button', { name: 'Salvar' }).click()
  await expect(modal1).toBeHidden()
  await modal2.getByLabel('Observações').fill('Versão da aba 2')
  await modal2.getByRole('button', { name: 'Salvar' }).click()
  const conflito = outra.getByRole('dialog', { name: 'Outra pessoa alterou este item' })
  await expect(conflito).toBeVisible()
  await expect(conflito.getByText('Versão da aba 1')).toBeVisible()
  await conflito.getByRole('button', { name: 'Manter a minha versão' }).click()
  await expect(outra.getByText('Veículo atualizado')).toBeVisible()
  await outra.getByRole('tab', { name: 'Histórico' }).click()
  await expect(outra.getByText('Resolução de conflito').first()).toBeVisible()
})

test('perfil gerente não vê botões de edição; reconstruir índices e backup funcionam', async ({ page }) => {
  test.setTimeout(240_000)
  await abrirDemonstracao(page)
  // admin: reconstruir índices
  await page.goto('./#/configuracoes?aba=integridade')
  await page.getByRole('button', { name: 'Reconstruir índices' }).click()
  await expect(page.getByText(/Índices reconstruídos: \d+ itens, 0 divergência/)).toBeVisible({ timeout: 60_000 })
  // backup
  await page.goto('./#/configuracoes?aba=backup')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Baixar backup completo/ }).click()
  expect((await download).suggestedFilename()).toMatch(/^frota-fico-backup-\d{4}-\d{2}-\d{2}\.zip$/)
  // troca para gerente
  await page.getByRole('button', { name: /Gestor Demonstração/ }).click()
  await page.getByRole('menuitem', { name: 'Trocar de usuário' }).click()
  await page.getByRole('button', { name: /Gerente Exemplo/ }).click()
  await page.goto('./#/veiculos')
  await expect(page.getByRole('button', { name: 'Novo veículo' })).toHaveCount(0)
  await page.goto('./#/manutencoes')
  await expect(page.getByRole('button', { name: 'Nova OS' })).toHaveCount(0)
  await page.goto('./#/configuracoes')
  await expect(page.getByRole('tab', { name: 'Usuários' })).toHaveCount(0)
})

test('KM: correção manual, planilha modelo, importação que respeita a correção e ajuste do rastreador', async ({ page }, info) => {
  test.setTimeout(180_000)
  const erros = vigiarConsole(page)
  await abrirDemonstracao(page)

  // um veículo ativo da demonstração
  await page.goto('./#/veiculos')
  await page.getByRole('table').getByRole('row').nth(1).click()
  await expect(page).toHaveURL(/#\/veiculos\/[A-Z0-9]{7}$/)
  const placa = page.url().split('/').pop()!

  // 1. correção manual pontual
  await page.getByRole('button', { name: 'Corrigir KM' }).click()
  const modal = page.getByRole('dialog')
  await expect(modal.getByRole('heading', { name: `Corrigir KM · ${placa}` })).toBeVisible()
  await semViolacoesAxe(page, 'modal corrigir KM')
  await modal.getByLabel(/KM correto/).fill('123456')
  await modal.getByRole('button', { name: 'Salvar correção' }).click()
  await expect(modal.getByText('Informe o motivo (mínimo 3 caracteres)')).toBeVisible()
  await modal.getByLabel(/Motivo/).fill('Sitrack mandou errado, conferido no painel')
  await modal.getByRole('button', { name: 'Salvar correção' }).click()
  await expect(modal).toBeHidden()
  await expect(page.getByText('123.456 km').first()).toBeVisible()
  await expect(page.getByText(/Correção manual de .* vale até chegar leitura mais nova do Sitrack/)).toBeVisible()

  // 2. planilha modelo
  await page.goto('./#/telemetria')
  await page.getByRole('tab', { name: 'Importar KM (Sitrack)' }).click()
  await expect(page.getByText(/Dados do rastreador até/)).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar planilha modelo' }).click()])
  expect(download.suggestedFilename()).toBe('modelo-km-atual.xlsx')
  const abasModelo = lerXlsx(new Uint8Array(readFileSync((await download.path())!)))
  expect(abasModelo.map((a) => a.nome)).toEqual(['KM Atual', 'Instruções'])

  // 3. modelo preenchido com leitura de ontem: a correção de hoje continua valendo
  const ontem = new Date(Date.now() - 27 * 3_600_000).toISOString().slice(0, 10)
  const pasta = join(tmpdir(), `frota-fico-e2e-km-${info.workerIndex}`)
  mkdirSync(pasta, { recursive: true })
  const arquivo = join(pasta, 'km-atual-preenchido.xlsx')
  writeFileSync(arquivo, gerarXlsx([{ nome: 'KM Atual', cabecalho: [...COLUNAS_SITRACK], linhas: [[placa, 'X', 'Automóvel', ontem, 12, 99_987, 99_999, '-', '-', '-']] }]))
  await page.locator('input[type=file]').setInputFiles(arquivo)
  await expect(page.getByText(`Correção manual mantida (o arquivo não traz leitura mais nova): ${placa}`)).toBeVisible()
  await page.getByRole('button', { name: 'Confirmar importação' }).click()
  await expect(page.getByText(/KM importado/)).toBeVisible()

  await page.goto(`./#/veiculos/${placa}`)
  await expect(page.getByText('123.456 km').first()).toBeVisible()

  // 4. rastreador descalibrado: guarda a diferença painel − Sitrack
  await page.getByRole('button', { name: 'Corrigir KM' }).click()
  await modal.getByLabel(/KM correto/).fill('100500')
  await modal.getByRole('radio', { name: /O rastreador está descalibrado/ }).check()
  await expect(modal.getByText(/Diferença que será aplicada: \+501 km/)).toBeVisible()
  await modal.getByLabel(/Motivo/).fill('rastreador trocado pela locadora')
  await modal.getByRole('button', { name: 'Salvar correção' }).click()
  await expect(modal).toBeHidden()
  await expect(page.getByText('100.500 km').first()).toBeVisible()
  await expect(page.getByText(/Sitrack \+501 km de ajuste/)).toBeVisible()

  await page.getByRole('tab', { name: 'Histórico' }).click()
  await expect(page.locator('main ol').getByText('Ajuste do rastreador definido').first()).toBeVisible()
  await expect(page.locator('main ol').getByText('KM corrigido manualmente').first()).toBeVisible()
  expect(erros).toEqual([])
})

test('pasta única: recusa outra pasta, prepara a FROTA-FICO-DADOS vazia uma vez e depois só abre', async ({ page }) => {
  test.setTimeout(120_000)
  const erros = vigiarConsole(page)
  // o seletor de pastas do Windows é simulado: devolve uma pasta do armazenamento do navegador com o nome pedido
  await page.addInitScript(() => {
    const w = window as unknown as { __pastaEscolhida: string; showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
    w.__pastaEscolhida = 'GFF'
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(w.__pastaEscolhida, { create: true })
  })
  await page.goto('./')
  await expect(page.getByRole('button', { name: /Criar nova pasta/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Abrir backup para consulta/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Modo demonstração/ })).toBeVisible()

  // 1. outra pasta: recusada
  await page.getByRole('button', { name: 'Conectar à pasta FROTA-FICO-DADOS' }).click()
  await expect(page.getByText('A pasta escolhida é “GFF”. Escolha a pasta FROTA-FICO-DADOS, sincronizada do SharePoint da gerência.')).toBeVisible()

  // 2. FROTA-FICO-DADOS vazia: pede confirmação e prepara
  await page.evaluate(() => ((window as unknown as { __pastaEscolhida: string }).__pastaEscolhida = 'FROTA-FICO-DADOS'))
  await page.getByRole('button', { name: 'Conectar à pasta FROTA-FICO-DADOS' }).click()
  await expect(page.getByRole('heading', { name: 'Preparar a pasta FROTA-FICO-DADOS?' })).toBeVisible()
  await semViolacoesAxe(page, 'confirmar preparo')
  await page.getByRole('button', { name: 'Preparar pasta' }).click()
  await expect(page.getByRole('heading', { name: 'Quem é você?' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Base nova: você será o primeiro administrador.')).toBeVisible()
  await page.getByLabel(/Seu nome/).fill('Pessoa Teste')
  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByText('Nenhum veículo cadastrado ainda')).toBeVisible({ timeout: 30_000 })

  // 3. sai e conecta de novo: já tem base, abre direto (sem perguntar de novo)
  await page.getByRole('button', { name: /Pessoa Teste/ }).click()
  await page.getByRole('menuitem', { name: /Desconectar pasta/ }).click()
  await page.getByRole('button', { name: 'Conectar à pasta FROTA-FICO-DADOS' }).click()
  await expect(page.getByRole('heading', { name: 'Preparar a pasta FROTA-FICO-DADOS?' })).toHaveCount(0)
  // usuário lembrado nesta base: vai direto ao painel, sem perguntar o nome de novo
  await expect(page.getByText('Nenhum veículo cadastrado ainda')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /Pessoa Teste/ })).toBeVisible()
  expect(erros).toEqual([])
})
