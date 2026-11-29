import { gerarXlsx, type Aba, type ValorCelula } from './xlsx'
import type { LinhaTelemetria } from '../esquemas'
import { chaveTexto } from '../regras/texto'
import { normalizarPlaca, placaValida } from '../regras/placa'
import { interpretarData } from '../regras/datas'
import { duracaoEmSegundos } from '../regras/duracao'

export interface ErroTelemetria {
  linha: number
  valor: string
  motivo: string
}

export interface ResultadoTelemetria {
  linhas: LinhaTelemetria[]
  erros: ErroTelemetria[]
  /** linhas aceitas com correção (ex.: odômetro inicial descartado) */
  avisos: ErroTelemetria[]
  placasEncontradas: string[]
  lidas: number
}

const CABECALHOS: Record<keyof Omit<LinhaTelemetria, 'importacao_id'>, RegExp> = {
  placa: /^placa/,
  data: /^data/,
  km_percorridos: /kms?\.? percorridos/,
  odometro_inicial: /primer|primeiro|inicial/,
  odometro_final: /ultimo odometro|final/,
  segundos_conducao: /conduc/,
  segundos_parado: /^hrs?\.? parado$/,
  segundos_parado_motor_ligado: /motor ligado/,
}

const LETRAS_PADRAO: Record<keyof typeof CABECALHOS, string> = {
  placa: 'A',
  data: 'D',
  km_percorridos: 'E',
  odometro_inicial: 'F',
  odometro_final: 'G',
  segundos_conducao: 'H',
  segundos_parado: 'I',
  segundos_parado_motor_ligado: 'J',
}

function numero(v: ValorCelula | undefined): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null
  const t = String(v).trim()
  if (!t || t === '-') return null
  const n = Number(t.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

function positivo(n: number | null): number | null {
  return n !== null && n > 0 ? n : null
}

/** Colunas do export diário do Sitrack, na ordem — usadas também na planilha modelo. */
export const COLUNAS_SITRACK = [
  'PLACA',
  'NOME',
  'TIPO',
  'DATA',
  'KMS. PERCORRIDOS',
  'PRIMER ODOMETRO',
  'ULTIMO ODOMETRO',
  'HRS. CONDUCCION',
  'HRS. PARADO',
  'HRS. PARADO COM MOTOR LIG',
] as const

function temCabecalhoTelemetria(aba: Aba): boolean {
  for (const linha of aba.linhas.values()) {
    const textos = [...linha.values()].map((v) => chaveTexto(String(v ?? '')))
    if (textos.some((t) => t === 'placa') && textos.some((t) => /odometro/.test(t))) return true
  }
  return false
}

/**
 * Escolhe a aba com os dados do rastreador: primeiro a chamada "KM Atual", depois qualquer aba
 * com cabeçalho PLACA + ODOMETRO. Evita pegar abas parecidas (ex.: "ACUMUL KM-MÊS" da planilha Rev 06).
 */
export function escolherAbaTelemetria(abas: readonly Aba[]): Aba | null {
  const comCabecalho = abas.filter(temCabecalhoTelemetria)
  return comCabecalho.find((a) => /^km atual$/i.test(a.nome.trim())) ?? comCabecalho[0] ?? null
}

/** Lê o export diário do rastreador (aba "KM Atual" da planilha ou arquivo XLSX/CSV). */
export function lerTelemetria(aba: Aba, importacaoId: string): ResultadoTelemetria {
  const numeros = [...aba.linhas.keys()].sort((a, b) => a - b)
  const linhaCab = numeros.find((n) => [...(aba.linhas.get(n)?.values() ?? [])].some((v) => /^placa$/i.test(String(v).trim()))) ?? 1
  const cab = aba.linhas.get(linhaCab) ?? new Map<string, ValorCelula>()
  const col = {} as Record<keyof typeof CABECALHOS, string>
  for (const campo of Object.keys(CABECALHOS) as (keyof typeof CABECALHOS)[]) {
    let achada = LETRAS_PADRAO[campo]
    for (const [letra, valor] of cab) {
      if (CABECALHOS[campo].test(chaveTexto(String(valor)))) {
        achada = letra
        break
      }
    }
    col[campo] = achada
  }

  const linhas = new Map<string, LinhaTelemetria>()
  const erros: ErroTelemetria[] = []
  const avisos: ErroTelemetria[] = []
  const placas = new Set<string>()
  let lidas = 0
  for (const n of numeros) {
    if (n <= linhaCab) continue
    const L = aba.linhas.get(n)!
    const placaBruta = L.get(col.placa)
    if (placaBruta === undefined || placaBruta === null || String(placaBruta).trim() === '') continue
    lidas += 1
    const placa = normalizarPlaca(String(placaBruta))
    if (!placaValida(placa)) {
      erros.push({ linha: n, valor: String(placaBruta), motivo: 'Placa inválida' })
      continue
    }
    const data = interpretarData(L.get(col.data))
    if (!data) {
      erros.push({ linha: n, valor: String(L.get(col.data) ?? ''), motivo: 'Data inválida' })
      continue
    }
    // 0 ou "-" no odômetro = rastreador sem report naquele dia
    let inicial = positivo(numero(L.get(col.odometro_inicial)))
    const final = positivo(numero(L.get(col.odometro_final)))
    if (inicial !== null && final !== null && final < inicial) {
      // ruído do rastreador: mantém o último odômetro (é o que define o KM atual) e descarta o inicial
      avisos.push({ linha: n, valor: `${inicial} → ${final}`, motivo: 'Odômetro final menor que o inicial — odômetro inicial descartado' })
      inicial = null
    }
    const km = numero(L.get(col.km_percorridos)) ?? (inicial !== null && final !== null ? final - inicial : 0)
    placas.add(placa)
    linhas.set(`${placa}|${data}`, {
      placa,
      data,
      km_percorridos: km,
      odometro_inicial: inicial,
      odometro_final: final,
      segundos_conducao: duracaoEmSegundos(L.get(col.segundos_conducao)),
      segundos_parado: duracaoEmSegundos(L.get(col.segundos_parado)),
      segundos_parado_motor_ligado: duracaoEmSegundos(L.get(col.segundos_parado_motor_ligado)),
      importacao_id: importacaoId,
    })
  }
  return { linhas: [...linhas.values()], erros, avisos, placasEncontradas: [...placas].sort(), lidas }
}

/** Planilha modelo: mesma estrutura do export do Sitrack (aba "KM Atual") + aba de instruções. */
export function gerarModeloKm(): Uint8Array {
  return gerarXlsx(
    [
      { nome: 'KM Atual', cabecalho: [...COLUNAS_SITRACK], linhas: [], larguras: [12, 18, 14, 12, 16, 16, 16, 16, 14, 22] },
      {
        nome: 'Instruções',
        cabecalho: ['Passo', 'O que fazer'],
        larguras: [8, 110],
        linhas: [
          [1, 'No Sitrack, exporte o relatório diário de KM. Na primeira vez, pegue pelo menos 30 dias para trás; depois, basta do último dia importado até ontem (o sistema mostra a data).'],
          [2, 'Copie as linhas do relatório (sem o cabeçalho) e cole a partir da linha 2 da aba "KM Atual", mantendo a ordem das colunas.'],
          [3, 'Salve e importe em Telemetria / KM → Importar KM (Sitrack). O arquivo exportado do Sitrack também pode ser importado direto, sem passar por este modelo.'],
          [4, 'O KM atual de cada veículo passa a ser o último odômetro válido (pela data). Dias sem report ("-" ou 0) são ignorados e o carro mantém o último KM conhecido.'],
          [5, 'Reimportar dias que já estão no sistema substitui esses dias; não duplica.'],
          [6, 'Uma correção manual de KM feita no sistema só é substituída por leitura do Sitrack com data mais nova que a correção.'],
        ],
      },
    ],
    'Modelo de KM (layout Sitrack)',
  )
}
