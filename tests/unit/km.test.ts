import { beforeEach, describe, expect, it } from 'vitest'
import { MemoriaAdapter } from '../../src/lib/armazenamento/memoria-adapter'
import { BaseDados, ErroValidacao } from '../../src/lib/dados/base'
import { filtrarPicos, resolverKm, normalizarLeituras, type LeituraKm } from '../../src/lib/regras/km'
import { corrigirKm, criarVeiculo, removerAjusteRastreador, removerCorrecaoKm, ultimaLeituraRastreador, veiculoVazio, desmobilizarVeiculo } from '../../src/lib/servicos/operacoes'
import { calcularAlertas, criarContexto, derivarVeiculos, kmMensal } from '../../src/lib/calculos'
import { escolherAbaTelemetria, lerTelemetria, COLUNAS_SITRACK } from '../../src/lib/importacao/telemetria'
import { gerarXlsx, lerXlsx, type Aba } from '../../src/lib/importacao/xlsx'
import type { LinhaTelemetria } from '../../src/lib/esquemas'

const L = (data: string, final: number, inicial: number | null = null): LeituraKm => ({ data, inicial, final })

describe('resolverKm', () => {
  it('usa a última leitura válida pela data, não o maior valor', () => {
    const r = resolverKm({ leituras: [L('2026-11-01', 50_000), L('2026-11-03', 10_200), L('2026-11-02', 10_100)], correcao: null, ajuste: null, limite: 500 })
    expect(r.km).toBe(10_200)
    expect(r.origem).toBe('rastreador')
    expect(r.dataReferencia).toBe('2026-11-03')
  })

  it('ignora leituras zeradas e repetidas no mesmo dia', () => {
    expect(normalizarLeituras([L('2026-11-01', 100), L('2026-11-02', 0), L('2026-11-01', 120)])).toEqual([L('2026-11-01', 120)])
    expect(resolverKm({ leituras: [L('2026-11-02', 0)], correcao: null, ajuste: null, limite: 500 }).km).toBeNull()
  })

  it('correção manual vale até chegar leitura mais nova; leitura do mesmo dia ou mais antiga não sobrescreve', () => {
    const correcao = { km: 20_000, data: '2026-11-10' }
    const antigas = [L('2026-11-01', 19_000), L('2026-11-10', 19_500)]
    const r = resolverKm({ leituras: antigas, correcao, ajuste: null, limite: 500 })
    expect(r).toMatchObject({ km: 20_000, origem: 'manual', dataReferencia: '2026-11-10', kmRastreador: 19_500 })

    const nova = resolverKm({ leituras: [...antigas, L('2026-11-11', 20_080, 20_010)], correcao, ajuste: null, limite: 500 })
    expect(nova).toMatchObject({ km: 20_080, origem: 'rastreador', divergencia: null })
  })

  it('avisa quando o rastreador passa por cima da correção com diferença acima do limite', () => {
    const r = resolverKm({ leituras: [L('2026-11-11', 19_100, 19_050), L('2026-11-12', 19_200)], correcao: { km: 20_000, data: '2026-11-10' }, ajuste: null, limite: 500 })
    expect(r.km).toBe(19_200)
    expect(r.divergencia).toEqual({ correcao: 20_000, rastreador: 19_050, dataCorrecao: '2026-11-10', dataRastreador: '2026-11-11' })
  })

  it('ajuste do rastreador soma em todas as leituras, inclusive futuras', () => {
    const ajuste = { valor: 1_123, desde: '2026-11-05' }
    const r = resolverKm({ leituras: [L('2026-11-04', 108_877), L('2026-11-20', 109_500)], correcao: null, ajuste, limite: 500 })
    expect(r).toMatchObject({ km: 110_623, origem: 'rastreador_ajustado', kmRastreador: 110_623, kmRastreadorBruto: 109_500 })
    expect(resolverKm({ leituras: [L('2026-11-04', 100)], correcao: null, ajuste: { valor: -500, desde: '2026-11-04' }, limite: 500 }).km).toBe(0)
  })

  it('detecta queda do odômetro e ignora o que veio antes da última correção', () => {
    const leituras = [L('2026-11-01', 50_000), L('2026-11-02', 50_100), L('2026-11-03', 12_000)]
    const r = resolverKm({ leituras, correcao: null, ajuste: null, limite: 500 })
    expect(r.queda).toEqual({ de: 50_100, dataAnterior: '2026-11-02', para: 12_000, data: '2026-11-03' })
    // pequena oscilação não alerta
    expect(resolverKm({ leituras: [L('2026-11-01', 50_000), L('2026-11-02', 49_900)], correcao: null, ajuste: null, limite: 500 }).queda).toBeNull()
    // usuário confirmou o valor novo (correção na data da leitura) → a próxima leitura não alerta mais
    const depois = resolverKm({ leituras: [...leituras, L('2026-11-04', 12_050)], correcao: { km: 12_000, data: '2026-11-03' }, ajuste: null, limite: 500 })
    expect(depois).toMatchObject({ km: 12_050, queda: null, divergencia: null })
  })
})

describe('picos isolados do rastreador', () => {
  // caso real (placa trocada): 17.681 → 131.070 → 17.963, um único dia fora da curva
  const comPico = [L('2026-10-28', 17_681, 17_620), L('2026-10-29', 131_070, 17_681), L('2026-10-30', 17_963), L('2026-11-23', 20_917, 20_672)]

  it('ignora o pico: KM atual certo e sem alerta falso de queda', () => {
    expect(filtrarPicos(comPico, 500).picos.map((p) => p.data)).toEqual(['2026-10-29'])
    const r = resolverKm({ leituras: comPico, correcao: null, ajuste: null, limite: 500 })
    expect(r).toMatchObject({ km: 20_917, queda: null })
  })

  it('também ignora mergulho isolado, mas não descarta a última leitura nem uma troca real', () => {
    expect(filtrarPicos([L('2026-11-01', 50_000), L('2026-11-02', 3), L('2026-11-03', 50_100)], 500).picos).toHaveLength(1)
    expect(filtrarPicos([L('2026-11-01', 50_000), L('2026-11-02', 131_000)], 500).picos).toHaveLength(0)
    // rastreador trocado: caiu e continuou baixo → não é pico, é queda (gera alerta)
    const troca = [L('2026-11-01', 50_000), L('2026-11-02', 1_000), L('2026-11-03', 1_100)]
    expect(filtrarPicos(troca, 500).picos).toHaveLength(0)
    expect(resolverKm({ leituras: troca, correcao: null, ajuste: null, limite: 500 }).queda).not.toBeNull()
  })

  it('KM mensal usa primeira e última leitura do mês pela data, sem o pico', () => {
    const tel = new Map<string, LinhaTelemetria[]>([
      ['2026-10', comPico.slice(0, 3).map((l) => ({ placa: 'BBB2B22', data: l.data, km_percorridos: 10, odometro_inicial: l.inicial, odometro_final: l.final, segundos_conducao: null, segundos_parado: null, segundos_parado_motor_ligado: null, importacao_id: 'x' }))],
    ])
    expect(kmMensal(tel)[0]).toMatchObject({ inicio: 17_620, fim: 17_963, km: 30 })
  })
})

describe('leitura do arquivo do rastreador', () => {
  const abaSitrack = (linhas: (string | number | null)[][], nome = 'KM Atual'): Aba => {
    const bytes = gerarXlsx([{ nome, cabecalho: [...COLUNAS_SITRACK], linhas }])
    return lerXlsx(bytes)[0]!
  }

  it('trata "-" e 0 no odômetro como sem report', () => {
    const aba = abaSitrack([
      ['AAA1A11', 'X', 'Automóvel', '2026-11-01', 0, 0, 0, '-', '-', '-'],
      ['AAA1A11', 'X', 'Automóvel', '2026-11-02', 10, 1_000, 1_010, '-', '-', '-'],
      ['AAA1A11', 'X', 'Automóvel', '2026-11-03', '-', '-', '-', '-', '-', '-'],
    ])
    const r = lerTelemetria(aba, 'teste')
    expect(r.linhas.map((l) => l.odometro_final)).toEqual([null, 1_010, null])
  })

  it('escolhe a aba KM Atual e não uma aba parecida (ACUMUL KM-MÊS)', () => {
    const bytes = gerarXlsx([
      { nome: 'ACUMUL KM-MÊS', cabecalho: ['MÊS', 'KM'], linhas: [['2026-11', 10]] },
      { nome: 'Instruções', cabecalho: ['Passo', 'O que fazer'], linhas: [[1, 'cole aqui']] },
      { nome: 'KM Atual', cabecalho: [...COLUNAS_SITRACK], linhas: [['AAA1A11', '', '', '2026-11-02', 10, 1_000, 1_010, '', '', '']] },
    ])
    expect(escolherAbaTelemetria(lerXlsx(bytes))?.nome).toBe('KM Atual')
    // sem aba com nome conhecido: qualquer uma com PLACA + ODOMETRO
    const outra = gerarXlsx([{ nome: 'Plan1', cabecalho: ['x'], linhas: [] }, { nome: 'Relatorio', cabecalho: [...COLUNAS_SITRACK], linhas: [] }])
    expect(escolherAbaTelemetria(lerXlsx(outra))?.nome).toBe('Relatorio')
    expect(escolherAbaTelemetria(lerXlsx(gerarXlsx([{ nome: 'Plan1', cabecalho: ['x'], linhas: [] }])))).toBeNull()
  })
})

/* ------------------------------------------------------------------ operações na base */

let relogio = new Date('2026-11-29T15:00:00Z')
const agora = () => relogio

async function novaBase(): Promise<BaseDados> {
  const base = await BaseDados.criarNova(new MemoriaAdapter(), 'Teste', agora)
  base.definirAutor({ id: 'u-teste', nome: 'Pessoa Teste' })
  await criarVeiculo(base, { ...veiculoVazio('AAA1A11'), status: 'ativo', km_ultima_preventiva: 100_000 })
  return base
}
const linha = (data: string, final: number | null, inicial: number | null = null): LinhaTelemetria => ({
  placa: 'AAA1A11',
  data,
  km_percorridos: 0,
  odometro_inicial: inicial,
  odometro_final: final,
  segundos_conducao: null,
  segundos_parado: null,
  segundos_parado_motor_ligado: null,
  importacao_id: 'teste',
})
const derivado = (base: BaseDados) => derivarVeiculos(criarContexto(base)).find((d) => d.registro.dados.placa === 'AAA1A11')!

beforeEach(() => {
  relogio = new Date('2026-11-29T15:00:00Z')
})

describe('correção manual do KM na base', () => {
  it('pontual: vale até a importação trazer leitura mais nova; reimportar o mesmo período não apaga', async () => {
    const base = await novaBase()
    await base.salvarTelemetria([linha('2026-11-20', 108_877), linha('2026-11-21', null)], 'imp1')
    expect(derivado(base)).toMatchObject({ kmAtual: 108_877, kmOrigem: 'rastreador', kmDataReferencia: '2026-11-20' })

    await corrigirKm(base, 'AAA1A11', { km: 110_000, data: '2026-11-25', modo: 'pontual', motivo: 'Sitrack errado, conferido no painel' })
    expect(derivado(base)).toMatchObject({ kmAtual: 110_000, kmOrigem: 'manual' })

    // importa de novo 30 dias para trás (até 25/11): a correção continua
    await base.salvarTelemetria([linha('2026-11-20', 108_877), linha('2026-11-25', 108_900)], 'imp2')
    expect(derivado(base).kmAtual).toBe(110_000)

    // chega leitura mais nova e coerente: o rastreador volta a valer, sem alerta
    await base.salvarTelemetria([linha('2026-11-26', 110_050, 110_010)], 'imp3')
    const d = derivado(base)
    expect(d).toMatchObject({ kmAtual: 110_050, kmOrigem: 'rastreador', kmDivergencia: null })

    const eventos = await base.lerHistorico('inventario', 'AAA1A11')
    expect(eventos.some((e) => e.acao === 'km_corrigido' && e.motivo.includes('painel'))).toBe(true)
  })

  it('pontual: leitura mais nova e muito diferente gera alerta; remover a correção limpa', async () => {
    const base = await novaBase()
    await corrigirKm(base, 'AAA1A11', { km: 110_000, data: '2026-11-25', modo: 'pontual', motivo: 'conferido' })
    await base.salvarTelemetria([linha('2026-11-26', 108_950, 108_900)], 'imp')
    const d = derivado(base)
    expect(d.kmAtual).toBe(108_950)
    expect(d.kmDivergencia).toMatchObject({ correcao: 110_000, rastreador: 108_900 })
    const alertas = calcularAlertas(criarContexto(base), derivarVeiculos(criarContexto(base)), 0)
    expect(alertas.some((a) => a.id.startsWith('kmdiv-AAA1A11'))).toBe(true)

    await removerCorrecaoKm(base, 'AAA1A11', 'Sitrack está certo')
    expect(derivado(base).kmDivergencia).toBeNull()
    expect(base.veiculos.get('AAA1A11')!.dados.km_correcao_valor).toBeNull()
  })

  it('calibração: guarda a diferença e aplica nas próximas importações; remover volta ao bruto', async () => {
    const base = await novaBase()
    await base.salvarTelemetria([linha('2026-11-20', 108_877)], 'imp1')
    expect(ultimaLeituraRastreador(base, 'AAA1A11')).toEqual({ data: '2026-11-20', km: 108_877 })

    await corrigirKm(base, 'AAA1A11', { km: 110_000, data: '2026-11-21', modo: 'calibracao', motivo: 'rastreador trocado' })
    const v = base.veiculos.get('AAA1A11')!.dados
    expect(v).toMatchObject({ km_ajuste_rastreador: 1_123, km_ajuste_desde: '2026-11-21', km_correcao_valor: null })
    expect(derivado(base)).toMatchObject({ kmAtual: 110_000, kmOrigem: 'rastreador_ajustado' })

    await base.salvarTelemetria([linha('2026-11-27', 109_000)], 'imp2')
    expect(derivado(base)).toMatchObject({ kmAtual: 110_123, kmRastreadorBruto: 109_000 })
    // a preventiva usa o KM ajustado
    expect(derivado(base).preventiva.kmFaltando).toBe(100_000 + 10_000 - 110_123)

    await removerAjusteRastreador(base, 'AAA1A11', 'rastreador recalibrado')
    expect(derivado(base)).toMatchObject({ kmAtual: 109_000, kmOrigem: 'rastreador' })
  })

  it('valida entradas e bloqueia veículo desmobilizado', async () => {
    const base = await novaBase()
    await expect(corrigirKm(base, 'AAA1A11', { km: 1, data: '2026-11-20', modo: 'pontual', motivo: '' })).rejects.toBeInstanceOf(ErroValidacao)
    await expect(corrigirKm(base, 'AAA1A11', { km: -5, data: '2026-11-20', modo: 'pontual', motivo: 'ok ok' })).rejects.toBeInstanceOf(ErroValidacao)
    await expect(corrigirKm(base, 'AAA1A11', { km: 1.5, data: '2026-11-20', modo: 'pontual', motivo: 'ok ok' })).rejects.toBeInstanceOf(ErroValidacao)
    await expect(corrigirKm(base, 'AAA1A11', { km: 1, data: '2026-12-25', modo: 'pontual', motivo: 'ok ok' })).rejects.toThrow('futuro')
    await expect(corrigirKm(base, 'AAA1A11', { km: 1, data: '2026-11-20', modo: 'calibracao', motivo: 'ok ok' })).rejects.toThrow('Sem leitura do rastreador')
    await desmobilizarVeiculo(base, 'AAA1A11', '2026-11-28', 'fim do contrato')
    await expect(corrigirKm(base, 'AAA1A11', { km: 1, data: '2026-11-20', modo: 'pontual', motivo: 'ok ok' })).rejects.toThrow('desmobilizado')
  })

  it('configuração antiga sem o limite de KM continua carregando (padrão 500)', async () => {
    const adapter = new MemoriaAdapter()
    const base = await BaseDados.criarNova(adapter, 'Teste', agora)
    const cfg = JSON.parse((await adapter.lerTexto('_sistema/configuracoes.json')) ?? '{}') as { valores: Record<string, unknown> }
    delete cfg.valores.km_limite_divergencia
    await adapter.gravarTexto('_sistema/configuracoes.json', JSON.stringify(cfg))
    await base.carregar()
    expect(base.config.km_limite_divergencia).toBe(500)
    expect(base.problemas).toHaveLength(0)
  })
})
