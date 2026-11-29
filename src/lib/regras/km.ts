/**
 * Regra do KM atual de um veículo.
 *
 * Fontes, em ordem:
 *  1. Correção manual pontual — vale enquanto não chegar leitura do rastreador MAIS NOVA que a data da correção.
 *  2. Última leitura válida do rastreador (Sitrack), pela data — somada ao ajuste do rastreador, se houver.
 *  3. (fora daqui) KM de entrada da OS mais alto, quando não há telemetria.
 *
 * Leitura válida = odômetro final presente e maior que zero ("-" e 0 do Sitrack significam "sem report").
 */

export interface LeituraKm {
  /** AAAA-MM-DD */
  data: string
  inicial: number | null
  final: number
}

export interface CorrecaoKm {
  km: number
  /** data da leitura no painel (AAAA-MM-DD) */
  data: string
}

export interface AjusteRastreador {
  /** diferença painel − rastreador, pode ser negativa */
  valor: number
  /** AAAA-MM-DD */
  desde: string
}

export type OrigemKm = 'rastreador' | 'rastreador_ajustado' | 'manual' | 'nenhuma'

export interface DivergenciaKm {
  correcao: number
  rastreador: number
  /** data da correção manual */
  dataCorrecao: string
  /** data da primeira leitura do rastreador depois da correção */
  dataRastreador: string
}

export interface QuedaKm {
  de: number
  dataAnterior: string
  para: number
  data: string
}

export interface ResultadoKm {
  km: number | null
  origem: OrigemKm
  /** data a que o KM se refere (report do rastreador ou data da correção) */
  dataReferencia: string | null
  /** última leitura do rastreador, já com o ajuste aplicado */
  kmRastreador: number | null
  /** última leitura do rastreador, sem ajuste */
  kmRastreadorBruto: number | null
  dataRastreador: string | null
  divergencia: DivergenciaKm | null
  queda: QuedaKm | null
}

/** Mantém só leituras válidas, uma por data (a última informada vence), ordenadas por data. */
export function normalizarLeituras(leituras: readonly LeituraKm[]): LeituraKm[] {
  const porData = new Map<string, LeituraKm>()
  for (const l of leituras) {
    if (!Number.isFinite(l.final) || l.final <= 0) continue
    porData.set(l.data, { data: l.data, inicial: l.inicial !== null && l.inicial > 0 ? l.inicial : null, final: l.final })
  }
  return [...porData.values()].sort((a, b) => a.data.localeCompare(b.data))
}

/**
 * Remove picos isolados do rastreador: um dia que foge mais que `limite` do anterior E do seguinte,
 * enquanto anterior e seguinte batem entre si. Ex.: 17.681 → 131.070 → 17.963 (o 131.070 sai).
 * A última leitura nunca é descartada (ainda não há a seguinte para comparar).
 */
export function filtrarPicos(leituras: readonly LeituraKm[], limite: number): { validas: LeituraKm[]; picos: LeituraKm[] } {
  const validas: LeituraKm[] = []
  const picos: LeituraKm[] = []
  for (let i = 0; i < leituras.length; i++) {
    const atual = leituras[i]!
    const anterior = validas.at(-1)
    const seguinte = leituras[i + 1]
    if (anterior && seguinte && seguinte.final >= anterior.final - limite) {
      const sobe = atual.final - anterior.final > limite && atual.final - seguinte.final > limite
      const desce = anterior.final - atual.final > limite && seguinte.final - atual.final > limite
      if (sobe || desce) {
        picos.push(atual)
        continue
      }
    }
    validas.push(atual)
  }
  return { validas, picos }
}

export function resolverKm(entrada: {
  leituras: readonly LeituraKm[]
  correcao: CorrecaoKm | null
  ajuste: AjusteRastreador | null
  /** diferença (km) a partir da qual divergência e queda viram alerta */
  limite: number
}): ResultadoKm {
  const { correcao, ajuste, limite } = entrada
  const leituras = filtrarPicos(normalizarLeituras(entrada.leituras), limite).validas
  const somar = (km: number) => Math.max(0, km + (ajuste?.valor ?? 0))
  const ultima = leituras.at(-1) ?? null
  const kmRastreador = ultima ? somar(ultima.final) : null

  const resultado: ResultadoKm = {
    km: null,
    origem: 'nenhuma',
    dataReferencia: null,
    kmRastreador,
    kmRastreadorBruto: ultima?.final ?? null,
    dataRastreador: ultima?.data ?? null,
    divergencia: null,
    queda: null,
  }

  // 1. correção manual ainda vigente: nenhuma leitura mais nova que ela
  if (correcao && (!ultima || ultima.data <= correcao.data)) {
    return { ...resultado, km: correcao.km, origem: 'manual', dataReferencia: correcao.data }
  }
  if (!ultima || kmRastreador === null) return resultado

  resultado.km = kmRastreador
  resultado.origem = ajuste && ajuste.valor !== 0 ? 'rastreador_ajustado' : 'rastreador'
  resultado.dataReferencia = ultima.data

  // 2. o rastreador passou por cima de uma correção manual: confere se bate com ela
  if (correcao) {
    const primeira = leituras.find((l) => l.data > correcao.data)
    if (primeira) {
      const inicioDoDia = somar(primeira.inicial ?? primeira.final)
      if (Math.abs(inicioDoDia - correcao.km) > limite) {
        resultado.divergencia = { correcao: correcao.km, rastreador: inicioDoDia, dataCorrecao: correcao.data, dataRastreador: primeira.data }
      }
    }
  }

  // 3. odômetro caiu? Só olha leituras depois da última correção/ajuste (o que veio antes já foi tratado pelo usuário)
  const corte = [correcao?.data, ajuste?.desde].filter((d): d is string => !!d).sort().at(-1) ?? ''
  const janela = leituras.filter((l) => l.data > corte && l.data < ultima.data)
  let maior: LeituraKm | null = null
  for (const l of janela) if (!maior || l.final > maior.final) maior = l
  if (maior && somar(maior.final) - kmRastreador > limite) {
    resultado.queda = { de: somar(maior.final), dataAnterior: maior.data, para: kmRastreador, data: ultima.data }
  }
  return resultado
}
