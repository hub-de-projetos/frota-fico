import type { BaseDados, Registro } from '../dados/base'
import {
  STATUS_OS_ABERTA,
  type Configuracoes,
  type ItemCadastro,
  type LinhaTelemetria,
  type OrdemServico,
  type Reserva,
  type TipoCadastro,
  type Usuario,
  type Veiculo,
} from '../esquemas'
import { hojeBrasilia } from '../regras/datas'
import { avaliarPreventiva, INTERVALO_PADRAO_KM, previsaoPreventiva, type ResultadoPreventiva } from '../regras/preventiva'
import { horasEmAberto, prazoSla, statusSla, type StatusSla } from '../regras/sla'
import { diasEntre, statusTroca, type StatusTroca } from '../regras/troca'
import { filtrarPicos, normalizarLeituras, resolverKm, type DivergenciaKm, type LeituraKm, type OrigemKm, type QuedaKm } from '../regras/km'

/* ------------------------------------------------------------------ telemetria */

export interface ResumoTelemetria {
  /** último odômetro válido pela data (sem ajuste nem correção manual) */
  kmAtual: number | null
  ultimoReport: string | null
  mediaKmDia30: number | null
  linhas: LinhaTelemetria[]
  /** leituras válidas (odômetro > 0), ordenadas por data */
  leituras: LeituraKm[]
}

export function resumirTelemetria(telemetria: Map<string, LinhaTelemetria[]>, hoje: Date): Map<string, ResumoTelemetria> {
  const porPlaca = new Map<string, ResumoTelemetria>()
  const limite30 = new Date(hoje.getTime() - 30 * 86_400_000).toISOString().slice(0, 10)
  const km30 = new Map<string, number>()
  for (const linhas of telemetria.values()) {
    for (const l of linhas) {
      const r = porPlaca.get(l.placa) ?? { kmAtual: null, ultimoReport: null, mediaKmDia30: null, linhas: [], leituras: [] }
      r.linhas.push(l)
      if (l.odometro_final !== null && l.odometro_final > 0) {
        r.leituras.push({ data: l.data, inicial: l.odometro_inicial, final: l.odometro_final })
        if (r.ultimoReport === null || l.data > r.ultimoReport) {
          r.ultimoReport = l.data
          r.kmAtual = l.odometro_final
        }
      }
      if (l.data >= limite30) km30.set(l.placa, (km30.get(l.placa) ?? 0) + l.km_percorridos)
      porPlaca.set(l.placa, r)
    }
  }
  for (const [placa, r] of porPlaca) {
    r.linhas.sort((a, b) => a.data.localeCompare(b.data))
    r.leituras.sort((a, b) => a.data.localeCompare(b.data))
    const total = km30.get(placa)
    r.mediaKmDia30 = total !== undefined && total > 0 ? total / 30 : null
  }
  return porPlaca
}

function formatarDataCurta(data: string): string {
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`
}

/* ------------------------------------------------------------------ contexto */

export interface Contexto {
  agora: Date
  config: Configuracoes
  veiculos: Registro<Veiculo>[]
  ordens: Registro<OrdemServico>[]
  reservas: Registro<Reserva>[]
  telemetria: Map<string, ResumoTelemetria>
  cadastros: Record<TipoCadastro, ItemCadastro[]>
  usuarios: Usuario[]
  nome: (tipo: TipoCadastro, id: string | null | undefined) => string
  nomeUsuario: (id: string | null | undefined) => string
}

export function criarContexto(base: BaseDados, agora: Date = base.agora()): Contexto {
  const cadastros = {} as Record<TipoCadastro, ItemCadastro[]>
  const indices = new Map<string, string>()
  for (const [tipo, arq] of Object.entries(base.cadastros) as [TipoCadastro, { itens: ItemCadastro[] }][]) {
    cadastros[tipo] = arq.itens
    for (const item of arq.itens) indices.set(`${tipo}|${item.id}`, item.nome)
  }
  const usuarios = new Map(base.usuarios.map((u) => [u.id, u.nome]))
  return {
    agora,
    config: base.config,
    veiculos: [...base.veiculos.values()],
    ordens: [...base.ordens.values()],
    reservas: [...base.reservas.values()],
    telemetria: resumirTelemetria(base.telemetria, agora),
    cadastros,
    usuarios: base.usuarios,
    nome: (tipo, id) => (id ? (indices.get(`${tipo}|${id}`) ?? '—') : '—'),
    nomeUsuario: (id) => (id ? (usuarios.get(id) ?? '—') : '—'),
  }
}

/* ------------------------------------------------------------------ derivados por item */

export interface OSDerivada {
  registro: Registro<OrdemServico>
  horas: number | null
  sla: StatusSla
  prazo: Date | null
  aberta: boolean
}

export function derivarOS(registro: Registro<OrdemServico>, ctx: Pick<Contexto, 'agora' | 'config'>): OSDerivada {
  return {
    registro,
    horas: horasEmAberto(registro.dados, ctx.agora, ctx.config.sla_modo),
    sla: statusSla(registro.dados, ctx.agora, ctx.config),
    prazo: prazoSla(registro.dados.data_entrada, ctx.config.sla_horas_vencido),
    aberta: STATUS_OS_ABERTA.includes(registro.dados.status),
  }
}

export interface VeiculoDerivado {
  registro: Registro<Veiculo>
  kmAtual: number | null
  ultimoReport: string | null
  diasAtivo: number | null
  troca: StatusTroca
  preventiva: ResultadoPreventiva
  previsaoPreventiva: Date | null
  osAberta: OSDerivada | null
  reservaAtiva: Registro<Reserva> | null
  diasSemCarro: number | null
  semSinal: boolean
  diasSemReport: number | null
  /** de onde veio o KM atual */
  kmOrigem: OrigemKm | 'os'
  /** data a que o KM atual se refere */
  kmDataReferencia: string | null
  /** última leitura do rastreador (com ajuste) e sem ajuste */
  kmRastreador: number | null
  kmRastreadorBruto: number | null
  kmDivergencia: DivergenciaKm | null
  kmQueda: QuedaKm | null
}

export function derivarVeiculos(ctx: Contexto): VeiculoDerivado[] {
  const osPorPlaca = new Map<string, OSDerivada>()
  const kmPorOs = new Map<string, number>()
  for (const o of ctx.ordens) {
    if (o.dados.km_entrada !== null) {
      const atual = kmPorOs.get(o.dados.veiculo_placa) ?? 0
      if (o.dados.km_entrada > atual) kmPorOs.set(o.dados.veiculo_placa, o.dados.km_entrada)
    }
    if (!STATUS_OS_ABERTA.includes(o.dados.status)) continue
    const d = derivarOS(o, ctx)
    const existente = osPorPlaca.get(o.dados.veiculo_placa)
    if (!existente || (o.dados.data_entrada ?? '') < (existente.registro.dados.data_entrada ?? '')) osPorPlaca.set(o.dados.veiculo_placa, d)
  }
  const reservaPorOs = new Map<string, Registro<Reserva>>()
  for (const r of ctx.reservas) if (r.dados.status === 'ativa') reservaPorOs.set(r.dados.os_numero, r)
  const modelos = new Map(ctx.cadastros.modelos.map((m) => [m.id, m]))
  const hoje = ctx.agora

  return ctx.veiculos.map((registro) => {
    const v = registro.dados
    const tel = ctx.telemetria.get(v.placa)
    const km = resolverKm({
      leituras: tel?.leituras ?? [],
      correcao: v.km_correcao_valor !== null && v.km_correcao_valor !== undefined && v.km_correcao_data ? { km: v.km_correcao_valor, data: v.km_correcao_data } : null,
      ajuste: v.km_ajuste_rastreador !== null && v.km_ajuste_rastreador !== undefined && v.km_ajuste_desde ? { valor: v.km_ajuste_rastreador, desde: v.km_ajuste_desde } : null,
      limite: ctx.config.km_limite_divergencia,
    })
    const kmOs = kmPorOs.get(v.placa) ?? null
    const kmAtual = km.km ?? kmOs
    const diasAtivo = v.data_mobilizacao ? diasEntre(v.data_mobilizacao, new Date(hoje.getTime() - 3 * 3_600_000)) : null
    const intervalo = (v.modelo_id ? modelos.get(v.modelo_id)?.intervalo_preventiva_km : undefined) ?? INTERVALO_PADRAO_KM
    const preventiva = avaliarPreventiva(kmAtual, v.km_ultima_preventiva, intervalo, ctx.config.preventiva_margem_atencao_km)
    const osAberta = osPorPlaca.get(v.placa) ?? null
    const reservaAtiva = osAberta ? (reservaPorOs.get(osAberta.registro.dados.numero) ?? null) : null
    let diasSemCarro: number | null = null
    if (osAberta && !reservaAtiva && osAberta.registro.dados.data_entrada) {
      diasSemCarro = diasEntre(hojeBrasilia(new Date(osAberta.registro.dados.data_entrada)), new Date(hoje.getTime() - 3 * 3_600_000))
    }
    const ultimoReport = tel?.ultimoReport ?? null
    const diasSemReport = ultimoReport ? diasEntre(ultimoReport, new Date(hoje.getTime() - 3 * 3_600_000)) : null
    const ativoNaFrota = v.status === 'ativo' || v.status === 'ativo_coletivo'
    const semSinal = ativoNaFrota && tel !== undefined && diasSemReport !== null && diasSemReport > ctx.config.telemetria_dias_sem_report_alerta
    return {
      registro,
      kmAtual,
      ultimoReport,
      diasAtivo,
      troca: statusTroca(diasAtivo, ctx.config.troca_dias_proximo, ctx.config.troca_dias_necessaria),
      preventiva,
      previsaoPreventiva: previsaoPreventiva(preventiva.kmFaltando, tel?.mediaKmDia30 ?? null, hoje),
      osAberta,
      reservaAtiva,
      diasSemCarro,
      semSinal,
      diasSemReport,
      kmOrigem: km.km !== null ? km.origem : kmOs !== null ? 'os' : 'nenhuma',
      kmDataReferencia: km.km !== null ? km.dataReferencia : null,
      kmRastreador: km.kmRastreador,
      kmRastreadorBruto: km.kmRastreadorBruto,
      kmDivergencia: km.divergencia,
      kmQueda: km.queda,
    }
  })
}

/* ------------------------------------------------------------------ filtros do dashboard */

export interface FiltrosPainel {
  ano: number | null
  mes: number | null // 1..12
  fiscal: string | null
  gerencia: string | null
  locadora: string | null
  base: string | null
}

export const FILTROS_VAZIOS: FiltrosPainel = { ano: null, mes: null, fiscal: null, gerencia: null, locadora: null, base: null }

function veiculoPassaFiltro(v: Veiculo, f: FiltrosPainel): boolean {
  if (f.fiscal && v.fiscal_usuario_id !== f.fiscal) return false
  if (f.gerencia && v.gerencia_id !== f.gerencia) return false
  if (f.locadora && v.locadora_id !== f.locadora) return false
  if (f.base && v.base_id !== f.base) return false
  return true
}

/** Regra R7: com ano/mês, considera OS com data de entrada no período (horário de Brasília). */
export function osNoPeriodo(o: OrdemServico, f: FiltrosPainel): boolean {
  if (!f.ano) return true
  if (!o.data_entrada) return false
  const local = hojeBrasilia(new Date(o.data_entrada))
  const ano = Number(local.slice(0, 4))
  const mes = Number(local.slice(5, 7))
  if (ano !== f.ano) return false
  if (f.mes && mes !== f.mes) return false
  return true
}

/* ------------------------------------------------------------------ dashboard */

export interface LinhaQuebra {
  id: string
  nome: string
  frota: number
  emManutencao: number
  slaVencido: number
  reservas: number
  percentual: number | null
}

export interface Painel {
  frotaTotal: number
  frotaPorLocadora: { nome: string; total: number }[]
  emManutencao: number
  slaVencido: number
  reservasAtivas: number
  osSemReserva: number
  paraTroca: number
  preventivasVencidas: number
  semCarro: number
  porFiscal: LinhaQuebra[]
  porGerente: LinhaQuebra[]
  top10: { placa: string; preventiva: number; corretiva: number; total: number }[]
  mensal: { mes: string; abertas: number; concluidas: number }[]
  oficinas: { nome: string; horasMedias: number; quantidade: number }[]
  statusFrota: { status: string; total: number }[]
  slaPorLocadora: { nome: string; percentual: number; concluidas: number }[]
}

export function calcularPainel(ctx: Contexto, veiculosDerivados: VeiculoDerivado[], f: FiltrosPainel): Painel {
  const naoDesmob = veiculosDerivados.filter((d) => d.registro.dados.status !== 'desmobilizado' && veiculoPassaFiltro(d.registro.dados, f))
  const placas = new Set(naoDesmob.map((d) => d.registro.dados.placa))
  const veiculoPorPlaca = new Map(ctx.veiculos.map((v) => [v.dados.placa, v.dados]))
  const osFiltradas = ctx.ordens
    .filter((o) => {
      const v = veiculoPorPlaca.get(o.dados.veiculo_placa)
      return v ? veiculoPassaFiltro(v, f) : !f.fiscal && !f.gerencia && !f.locadora && !f.base
    })
    .map((o) => derivarOS(o, ctx))
  const abertasPeriodo = osFiltradas.filter((o) => o.aberta && osNoPeriodo(o.registro.dados, f))
  const reservasAtivas = ctx.reservas.filter((r) => {
    if (r.dados.status !== 'ativa') return false
    const os = ctx.ordens.find((o) => o.dados.numero === r.dados.os_numero)
    if (!os) return false
    const v = veiculoPorPlaca.get(os.dados.veiculo_placa)
    if (v && !veiculoPassaFiltro(v, f)) return false
    return osNoPeriodo(os.dados, f)
  })
  const osComReserva = new Set(reservasAtivas.map((r) => r.dados.os_numero))

  const contarLocadora = new Map<string, number>()
  for (const d of naoDesmob) {
    const nome = ctx.nome('locadoras', d.registro.dados.locadora_id)
    contarLocadora.set(nome, (contarLocadora.get(nome) ?? 0) + 1)
  }

  const quebra = (chave: (v: Veiculo) => string | null, nome: (id: string) => string): LinhaQuebra[] => {
    const linhas = new Map<string, LinhaQuebra>()
    const pegar = (id: string): LinhaQuebra => {
      const existente = linhas.get(id)
      if (existente) return existente
      const nova = { id, nome: id === '__sem__' ? 'Sem definição' : nome(id), frota: 0, emManutencao: 0, slaVencido: 0, reservas: 0, percentual: null }
      linhas.set(id, nova)
      return nova
    }
    for (const d of naoDesmob) pegar(chave(d.registro.dados) ?? '__sem__').frota += 1
    for (const o of abertasPeriodo) {
      const v = veiculoPorPlaca.get(o.registro.dados.veiculo_placa)
      if (!v) continue
      const linha = pegar(chave(v) ?? '__sem__')
      linha.emManutencao += 1
      if (o.sla === 'vencido') linha.slaVencido += 1
    }
    for (const r of reservasAtivas) {
      const os = ctx.ordens.find((o) => o.dados.numero === r.dados.os_numero)
      const v = os ? veiculoPorPlaca.get(os.dados.veiculo_placa) : undefined
      if (v) pegar(chave(v) ?? '__sem__').reservas += 1
    }
    for (const l of linhas.values()) l.percentual = l.frota > 0 ? l.emManutencao / l.frota : null
    return [...linhas.values()].sort((a, b) => b.frota - a.frota || a.nome.localeCompare(b.nome))
  }

  // Top 10 do ano (ou do ano atual sem filtro)
  const anoTop = f.ano ?? Number(hojeBrasilia(ctx.agora).slice(0, 4))
  const contagem = new Map<string, { placa: string; preventiva: number; corretiva: number; total: number }>()
  for (const o of osFiltradas) {
    const d = o.registro.dados
    if (d.status === 'cancelada' || !osNoPeriodo(d, { ...f, ano: anoTop, mes: f.ano ? f.mes : null })) continue
    const c = contagem.get(d.veiculo_placa) ?? { placa: d.veiculo_placa, preventiva: 0, corretiva: 0, total: 0 }
    if (d.tipo === 'corretiva') c.corretiva += 1
    else c.preventiva += 1
    c.total += 1
    contagem.set(d.veiculo_placa, c)
  }
  const top10 = [...contagem.values()].sort((a, b) => b.total - a.total || a.placa.localeCompare(b.placa)).slice(0, 10)

  // 12 meses
  const mensal: Painel['mensal'] = []
  const ref = new Date(ctx.agora.getTime() - 3 * 3_600_000)
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i, 1))
    const chave = d.toISOString().slice(0, 7)
    mensal.push({ mes: chave, abertas: 0, concluidas: 0 })
  }
  const indiceMes = new Map(mensal.map((m, i) => [m.mes, i]))
  for (const o of osFiltradas) {
    const d = o.registro.dados
    if (d.data_entrada) {
      const i = indiceMes.get(hojeBrasilia(new Date(d.data_entrada)).slice(0, 7))
      if (i !== undefined) mensal[i]!.abertas += 1
    }
    if (d.data_saida && d.status === 'concluida') {
      const i = indiceMes.get(hojeBrasilia(new Date(d.data_saida)).slice(0, 7))
      if (i !== undefined) mensal[i]!.concluidas += 1
    }
  }

  // Oficinas: tempo médio de reparo das OS concluídas no período
  const oficinas = new Map<string, { soma: number; n: number }>()
  const slaLocadora = new Map<string, { noPrazo: number; n: number }>()
  for (const o of osFiltradas) {
    const d = o.registro.dados
    if (d.status !== 'concluida' || o.horas === null || !osNoPeriodo(d, f)) continue
    const nomeOficina = ctx.nome('oficinas', d.oficina_id)
    const of = oficinas.get(nomeOficina) ?? { soma: 0, n: 0 }
    of.soma += o.horas
    of.n += 1
    oficinas.set(nomeOficina, of)
    const nomeLoc = ctx.nome('locadoras', d.locadora_id)
    const sl = slaLocadora.get(nomeLoc) ?? { noPrazo: 0, n: 0 }
    sl.n += 1
    if (o.sla !== 'vencido') sl.noPrazo += 1
    slaLocadora.set(nomeLoc, sl)
  }

  const status = new Map<string, number>()
  for (const d of veiculosDerivados) {
    if (!veiculoPassaFiltro(d.registro.dados, f)) continue
    status.set(d.registro.dados.status, (status.get(d.registro.dados.status) ?? 0) + 1)
  }

  return {
    frotaTotal: naoDesmob.length,
    frotaPorLocadora: [...contarLocadora.entries()].map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total),
    emManutencao: abertasPeriodo.length,
    slaVencido: abertasPeriodo.filter((o) => o.sla === 'vencido').length,
    reservasAtivas: reservasAtivas.length,
    osSemReserva: abertasPeriodo.filter((o) => !osComReserva.has(o.registro.dados.numero)).length,
    paraTroca: naoDesmob.filter((d) => d.troca === 'necessaria').length,
    preventivasVencidas: naoDesmob.filter((d) => d.preventiva.status === 'vencida').length,
    semCarro: naoDesmob.filter((d) => d.diasSemCarro !== null && placas.has(d.registro.dados.placa)).length,
    porFiscal: quebra((v) => v.fiscal_usuario_id, (id) => ctx.nomeUsuario(id)),
    porGerente: quebra((v) => v.gerente_direto_id, (id) => ctx.nome('pessoas', id)),
    top10,
    mensal,
    oficinas: [...oficinas.entries()]
      .map(([nome, v]) => ({ nome, horasMedias: v.soma / v.n, quantidade: v.n }))
      .filter((o) => o.quantidade >= 1)
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 12),
    statusFrota: [...status.entries()].map(([s, total]) => ({ status: s, total })),
    slaPorLocadora: [...slaLocadora.entries()].map(([nome, v]) => ({ nome, percentual: v.noPrazo / v.n, concluidas: v.n })),
  }
}

/* ------------------------------------------------------------------ alertas */

export interface Alerta {
  id: string
  nivel: 'critico' | 'atencao' | 'info'
  titulo: string
  detalhe: string
  link: string
  placa?: string
  fiscal?: string | null
  gerencia?: string | null
}

export function calcularAlertas(ctx: Contexto, derivados: VeiculoDerivado[], problemasArquivos: number): Alerta[] {
  const alertas: Alerta[] = []
  for (const d of derivados) {
    const v = d.registro.dados
    if (v.status === 'desmobilizado') continue
    const base = { placa: v.placa, fiscal: v.fiscal_usuario_id, gerencia: v.gerencia_id }
    const os = d.osAberta
    if (os && os.sla !== 'no_prazo' && os.sla !== 'sem_sla') {
      alertas.push({
        ...base,
        id: `sla-${os.registro.dados.numero}-${os.sla}`,
        nivel: os.sla === 'vencido' ? 'critico' : 'atencao',
        titulo: os.sla === 'vencido' ? `SLA vencido · ${os.registro.dados.numero}` : `SLA em atenção · ${os.registro.dados.numero}`,
        detalhe: `${v.placa} na oficina há ${Math.floor(os.horas ?? 0)}h`,
        link: `/manutencoes/${os.registro.dados.numero}`,
      })
    }
    if (os && !d.reservaAtiva && (os.horas ?? 0) > ctx.config.reserva_horas_sem_reserva_alerta) {
      alertas.push({
        ...base,
        id: `semres-${os.registro.dados.numero}`,
        nivel: 'atencao',
        titulo: `Sem veículo reserva · ${v.placa}`,
        detalhe: `Usuário sem carro há ${d.diasSemCarro ?? 0} dia(s)`,
        link: `/manutencoes/${os.registro.dados.numero}`,
      })
    }
    if (d.preventiva.status === 'vencida' || d.preventiva.status === 'atencao') {
      alertas.push({
        ...base,
        id: `prev-${v.placa}-${d.preventiva.status}`,
        nivel: d.preventiva.status === 'vencida' ? 'critico' : 'atencao',
        titulo: d.preventiva.status === 'vencida' ? `Preventiva vencida · ${v.placa}` : `Preventiva próxima · ${v.placa}`,
        detalhe:
          d.preventiva.kmFaltando !== null && d.preventiva.kmFaltando < 0
            ? `Passou ${Math.abs(d.preventiva.kmFaltando).toLocaleString('pt-BR')} km do limite`
            : `Faltam ${(d.preventiva.kmFaltando ?? 0).toLocaleString('pt-BR')} km`,
        link: `/veiculos/${v.placa}`,
      })
    }
    if (d.troca === 'necessaria' || d.troca === 'proximo') {
      alertas.push({
        ...base,
        id: `troca-${v.placa}-${d.troca}`,
        nivel: d.troca === 'necessaria' ? 'atencao' : 'info',
        titulo: d.troca === 'necessaria' ? `Substituição necessária · ${v.placa}` : `Próximo da substituição · ${v.placa}`,
        detalhe: `${d.diasAtivo ?? 0} dias desde a mobilização`,
        link: `/veiculos/${v.placa}`,
      })
    }
    if (d.kmDivergencia) {
      alertas.push({
        ...base,
        id: `kmdiv-${v.placa}-${d.kmDivergencia.dataRastreador}`,
        nivel: 'atencao',
        titulo: `KM do rastreador difere da correção manual · ${v.placa}`,
        detalhe: `Correção de ${formatarDataCurta(d.kmDivergencia.dataCorrecao)}: ${d.kmDivergencia.correcao.toLocaleString('pt-BR')} km · rastreador: ${d.kmDivergencia.rastreador.toLocaleString('pt-BR')} km`,
        link: `/veiculos/${v.placa}`,
      })
    }
    if (d.kmQueda) {
      alertas.push({
        ...base,
        id: `kmqueda-${v.placa}-${d.kmQueda.data}`,
        nivel: 'atencao',
        titulo: `Odômetro caiu · ${v.placa}`,
        detalhe: `De ${d.kmQueda.de.toLocaleString('pt-BR')} km (${formatarDataCurta(d.kmQueda.dataAnterior)}) para ${d.kmQueda.para.toLocaleString('pt-BR')} km (${formatarDataCurta(d.kmQueda.data)})`,
        link: `/veiculos/${v.placa}`,
      })
    }
    if (d.semSinal) {
      alertas.push({
        ...base,
        id: `sinal-${v.placa}`,
        nivel: 'info',
        titulo: `Sem sinal do rastreador · ${v.placa}`,
        detalhe: `Último report há ${d.diasSemReport} dias`,
        link: `/veiculos/${v.placa}`,
      })
    }
  }
  if (problemasArquivos > 0) {
    alertas.push({
      id: 'integridade',
      nivel: 'atencao',
      titulo: 'Arquivos com problema na pasta de dados',
      detalhe: `${problemasArquivos} item(ns) em Configurações → Integridade`,
      link: '/configuracoes?aba=integridade',
    })
  }
  const peso = { critico: 0, atencao: 1, info: 2 }
  return alertas.sort((a, b) => peso[a.nivel] - peso[b.nivel])
}

/* ------------------------------------------------------------------ histórico trimestral (R11) */

export interface LinhaHistoricoTrimestral {
  placa: string
  modelo: string
  fiscal: string
  gerente: string
  trimestres: [number, number, number, number]
  total: number
  diasParado: number
}

export function historicoTrimestral(ctx: Contexto, ano: number, tipo: 'todos' | OrdemServico['tipo']): LinhaHistoricoTrimestral[] {
  const veiculos = new Map(ctx.veiculos.map((v) => [v.dados.placa, v.dados]))
  const linhas = new Map<string, LinhaHistoricoTrimestral>()
  for (const o of ctx.ordens) {
    const d = o.dados
    if (d.status === 'cancelada' || !d.data_entrada) continue
    if (tipo !== 'todos' && d.tipo !== tipo) continue
    const local = hojeBrasilia(new Date(d.data_entrada))
    if (Number(local.slice(0, 4)) !== ano) continue
    const tri = Math.floor((Number(local.slice(5, 7)) - 1) / 3)
    const v = veiculos.get(d.veiculo_placa)
    const linha =
      linhas.get(d.veiculo_placa) ??
      ({
        placa: d.veiculo_placa,
        modelo: ctx.nome('modelos', v?.modelo_id),
        fiscal: ctx.nomeUsuario(v?.fiscal_usuario_id),
        gerente: ctx.nome('pessoas', v?.gerente_direto_id),
        trimestres: [0, 0, 0, 0],
        total: 0,
        diasParado: 0,
      } satisfies LinhaHistoricoTrimestral)
    linha.trimestres[tri] = (linha.trimestres[tri] ?? 0) + 1
    linha.total += 1
    const fim = d.data_saida ? new Date(d.data_saida) : ctx.agora
    linha.diasParado += Math.max(0, (fim.getTime() - new Date(d.data_entrada).getTime()) / 86_400_000)
    linhas.set(d.veiculo_placa, linha)
  }
  return [...linhas.values()].sort((a, b) => b.total - a.total)
}

/** KM mensal por placa (substitui a aba ACUMUL KM-MÊS). */
export function kmMensal(
  telemetria: Map<string, LinhaTelemetria[]>,
  limite = 500,
): { placa: string; mes: string; km: number; inicio: number | null; fim: number | null; ociosoSeg: number }[] {
  const mapa = new Map<string, { placa: string; mes: string; km: number; inicio: number | null; fim: number | null; ociosoSeg: number; leituras: LeituraKm[] }>()
  for (const [mes, linhas] of telemetria) {
    for (const l of linhas) {
      const chave = `${l.placa}|${mes}`
      const r = mapa.get(chave) ?? { placa: l.placa, mes, km: 0, inicio: null, fim: null, ociosoSeg: 0, leituras: [] }
      r.km += l.km_percorridos
      if (l.odometro_final !== null && l.odometro_final > 0) r.leituras.push({ data: l.data, inicial: l.odometro_inicial, final: l.odometro_final })
      r.ociosoSeg += l.segundos_parado_motor_ligado ?? 0
      mapa.set(chave, r)
    }
  }
  // odômetro de início e fim do mês: primeira e última leitura válida pela data, sem picos isolados do rastreador
  return [...mapa.values()]
    .map(({ leituras, ...r }) => {
      const { validas } = filtrarPicos(normalizarLeituras(leituras), limite)
      const primeira = validas[0]
      const ultima = validas.at(-1)
      return { ...r, inicio: primeira ? (primeira.inicial ?? primeira.final) : null, fim: ultima?.final ?? null }
    })
    .sort((a, b) => (a.mes === b.mes ? a.placa.localeCompare(b.placa) : b.mes.localeCompare(a.mes)))
}
