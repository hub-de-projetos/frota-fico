import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Clock, Download, History, Wrench, XCircle } from 'lucide-react'
import { Badge, Botao, CaixaErro, Campo, Esqueleto, Vazio, cx, type Tom } from '../ui'
import {
  NOMES_STATUS_OS,
  NOMES_STATUS_RESERVA,
  NOMES_STATUS_VEICULO,
  NOMES_TIPO_OS,
  type Entidade,
  type Evento,
  type StatusOS,
  type StatusReserva,
  type StatusVeiculo,
  type TipoCadastro,
} from '../../lib/esquemas'
import type { StatusSla } from '../../lib/regras/sla'
import type { StatusPreventiva } from '../../lib/regras/preventiva'
import type { StatusTroca } from '../../lib/regras/troca'
import { formatarCentavos, formatarData, formatarDataHora, formatarKm, tempoRelativo } from '../../lib/regras/formatos'
import { useSessao } from '../../estado/sessao'
import { useDerivados } from '../../estado/derivados'
import { avisar } from '../../estado/notificacoes'
import { gerarXlsx, type PlanilhaSaida } from '../../lib/importacao/xlsx'
import { mensagemDeErro } from '../../lib/dados/base'
import { PASTA_RELATORIOS } from '../../lib/dados/caminhos'
import { hojeBrasilia } from '../../lib/regras/datas'

/* ------------------------------------------------------------------ marca */

export function LogoSistema({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--primary)" />
      <g fill="none" stroke="var(--on-primary)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 34l3-10a4 4 0 0 1 4-3h14a4 4 0 0 1 4 3l3 10" />
        <rect x="15" y="34" width="34" height="10" rx="3" />
        <path d="M24 50l-6 8M40 50l6 8M22 54h20" />
      </g>
      <rect x="27" y="37" width="10" height="3" rx="1.5" fill="#D93A2B" />
    </svg>
  )
}

/* ------------------------------------------------------------------ placa */

export function PlacaChip({ placa, link = true }: { placa: string; link?: boolean }) {
  const chip = (
    <span className="inline-flex flex-col overflow-hidden rounded-[4px] border border-borda-forte bg-white text-[#141925] shadow-sm">
      <span className="h-[3px] bg-[#2E4FA8]" aria-hidden />
      <span className="px-1.5 py-px font-mono text-[12px] font-medium tracking-wider">{placa}</span>
    </span>
  )
  if (!link) return chip
  return (
    <Link to={`/veiculos/${placa}`} onClick={(e) => e.stopPropagation()} className="rounded-[4px]" aria-label={`Veículo ${placa}`}>
      {chip}
    </Link>
  )
}

/* ------------------------------------------------------------------ badges de status */

const TOM_VEICULO: Record<StatusVeiculo, Tom> = {
  ativo: 'ok',
  ativo_coletivo: 'ok',
  em_manutencao: 'alerta',
  reserva: 'info',
  em_desmobilizacao: 'neutro',
  desmobilizado: 'neutro',
}
export function BadgeVeiculo({ status }: { status: StatusVeiculo }) {
  return (
    <Badge tom={TOM_VEICULO[status]} icone={status === 'em_manutencao' ? <Wrench className="size-3" aria-hidden /> : undefined}>
      {NOMES_STATUS_VEICULO[status]}
    </Badge>
  )
}

export function BadgeSla({ sla }: { sla: StatusSla }) {
  if (sla === 'sem_sla') return <Badge tom="neutro">Sem SLA</Badge>
  if (sla === 'vencido')
    return (
      <Badge tom="perigo" icone={<XCircle className="size-3" aria-hidden />}>
        Vencido
      </Badge>
    )
  if (sla === 'atencao')
    return (
      <Badge tom="alerta" icone={<AlertTriangle className="size-3" aria-hidden />}>
        Atenção
      </Badge>
    )
  return (
    <Badge tom="ok" icone={<CheckCircle2 className="size-3" aria-hidden />}>
      No prazo
    </Badge>
  )
}

export function BadgePreventiva({ status }: { status: StatusPreventiva }) {
  const mapa: Record<StatusPreventiva, [Tom, string]> = {
    vencida: ['perigo', 'Vencida'],
    atencao: ['alerta', 'Atenção'],
    no_prazo: ['ok', 'No prazo'],
    sem_referencia: ['neutro', 'Sem referência'],
  }
  const [tom, texto] = mapa[status]
  return (
    <Badge tom={tom} icone={status === 'vencida' ? <XCircle className="size-3" aria-hidden /> : status === 'atencao' ? <AlertTriangle className="size-3" aria-hidden /> : undefined}>
      {texto}
    </Badge>
  )
}

export function BadgeTroca({ status }: { status: StatusTroca }) {
  const mapa: Record<StatusTroca, [Tom, string]> = {
    necessaria: ['perigo', 'Substituição necessária'],
    proximo: ['alerta', 'Próximo da substituição'],
    dentro: ['ok', 'Dentro do prazo'],
    sem_data: ['neutro', 'Sem data'],
  }
  const [tom, texto] = mapa[status]
  return <Badge tom={tom}>{texto}</Badge>
}

const TOM_OS: Record<StatusOS, Tom> = { agendada: 'neutro', em_andamento: 'info', aguardando_peca: 'alerta', concluida: 'ok', cancelada: 'neutro' }
export function BadgeOS({ status }: { status: StatusOS }) {
  return <Badge tom={TOM_OS[status]}>{NOMES_STATUS_OS[status]}</Badge>
}

const TOM_RESERVA: Record<StatusReserva, Tom> = { aguardando: 'alerta', ativa: 'info', encerrada: 'ok', cancelada: 'neutro' }
export function BadgeReserva({ status }: { status: StatusReserva }) {
  return <Badge tom={TOM_RESERVA[status]}>{NOMES_STATUS_RESERVA[status]}</Badge>
}

/* ------------------------------------------------------------------ KPI */

export function CartaoKpi({
  titulo,
  valor,
  detalhe,
  tom,
  link,
  icone,
}: {
  titulo: string
  valor: number | string
  detalhe?: ReactNode
  tom?: 'perigo' | 'alerta'
  link?: string
  icone?: ReactNode
}) {
  const conteudo = (
    <>
      <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-texto-2">
        <span>{titulo}</span>
        <span aria-hidden className={cx(tom === 'perigo' ? 'text-perigo' : tom === 'alerta' ? 'text-alerta' : 'text-primaria')}>
          {icone}
        </span>
      </div>
      <div className={cx('num mt-2 text-[34px] font-semibold leading-none tracking-tight', tom === 'perigo' && 'text-perigo')}>{valor}</div>
      {detalhe && <div className="mt-2 text-xs text-texto-2">{detalhe}</div>}
    </>
  )
  const classe = cx(
    'block rounded-cartao border bg-superficie p-4 shadow-sm transition-colors',
    tom === 'perigo' ? 'border-[var(--danger-fg)]' : 'border-borda',
    link && 'hover:border-primaria',
  )
  return link ? (
    <Link to={link} className={classe}>
      {conteudo}
    </Link>
  ) : (
    <div className={classe}>{conteudo}</div>
  )
}

/* ------------------------------------------------------------------ histórico */

const ROTULOS_CAMPOS: Record<string, string> = {
  status: 'Status',
  projeto_id: 'Projeto',
  locadora_id: 'Locadora',
  gerencia_id: 'Gerência',
  gerente_geral_id: 'Gerente geral',
  gerente_direto_id: 'Gerente direto',
  responsavel_direto_id: 'Responsável direto',
  fiscal_usuario_id: 'Fiscal',
  categoria_id: 'Categoria',
  combustivel_id: 'Combustível',
  modelo_id: 'Modelo',
  tipo_cartao_id: 'Tipo de cartão',
  regional_id: 'Regional',
  atende_todas_regionais: 'Atende todas as regionais',
  pacote_ids: 'Pacotes',
  pacote_id: 'Pacote',
  base_id: 'Base',
  data_mobilizacao: 'Mobilização',
  data_desmobilizacao: 'Desmobilização',
  km_ultima_preventiva: 'KM da última preventiva',
  data_ultima_preventiva: 'Data da última preventiva',
  km_correcao_valor: 'KM corrigido manualmente',
  km_correcao_data: 'Data da correção de KM',
  km_ajuste_rastreador: 'Ajuste do rastreador (km)',
  km_ajuste_desde: 'Ajuste do rastreador desde',
  contrato_locadora_numero: 'Contrato',
  valor_mensal_centavos: 'Valor mensal',
  reserva_situacao: 'Situação de reserva',
  observacoes: 'Observações',
  tipo: 'Tipo',
  descricao: 'Descrição',
  oficina_id: 'Oficina',
  data_agendada: 'Data agendada',
  data_entrada: 'Entrada',
  km_entrada: 'KM de entrada',
  data_saida: 'Saída',
  responsavel_acao: 'Responsável pela ação',
  custo_reembolsavel_centavos: 'Custo reembolsável',
  status_veiculo_anterior: 'Status anterior do veículo',
  anexos: 'Anexos',
  veiculo_reserva_placa: 'Veículo reserva',
  placa_externa: 'Placa externa',
  modelo: 'Modelo',
  data_entrega: 'Entrega',
  data_devolucao: 'Devolução',
  os_numero: 'OS',
}

const CADASTRO_DO_CAMPO: Record<string, TipoCadastro> = {
  projeto_id: 'projetos',
  locadora_id: 'locadoras',
  gerencia_id: 'gerencias',
  gerente_geral_id: 'pessoas',
  gerente_direto_id: 'pessoas',
  responsavel_direto_id: 'pessoas',
  categoria_id: 'categorias',
  combustivel_id: 'combustiveis',
  modelo_id: 'modelos',
  tipo_cartao_id: 'tipos-cartao',
  regional_id: 'regionais',
  base_id: 'bases',
  oficina_id: 'oficinas',
  pacote_id: 'pacotes',
}

export const NOMES_ACAO: Record<string, string> = {
  criado: 'Cadastrado',
  criada: 'Criada',
  alterado: 'Alterado',
  alterada: 'Alterada',
  status_alterado: 'Status alterado',
  fiscal_alterado: 'Fiscal alterado',
  preventiva_registrada: 'Preventiva registrada',
  km_corrigido: 'KM corrigido manualmente',
  km_correcao_removida: 'Correção de KM removida',
  km_ajuste_rastreador: 'Ajuste do rastreador definido',
  km_ajuste_removido: 'Ajuste do rastreador removido',
  desmobilizado: 'Desmobilizado',
  reativado: 'Reativado',
  importado: 'Importado da planilha',
  importada: 'Importada da planilha',
  comentario: 'Comentário',
  anexo_adicionado: 'Anexo adicionado',
  anexo_removido: 'Anexo removido',
  reserva_vinculada: 'Reserva vinculada',
  reserva_encerrada: 'Reserva encerrada',
  cancelada: 'Cancelada',
  entregue: 'Reserva entregue',
  devolvida: 'Reserva devolvida',
  resolucao_conflito: 'Conflito resolvido',
  mesclado: 'Itens mesclados',
  desativado: 'Desativado',
  carga_em_lote: 'Carga em lote',
}

function useFormatarValor() {
  const { ctx } = useDerivados()
  return useCallback(
    (campo: string, valor: unknown): string => {
      if (valor === null || valor === undefined || valor === '') return '—'
      const cadastro = CADASTRO_DO_CAMPO[campo]
      if (cadastro && typeof valor === 'string') return ctx.nome(cadastro, valor)
      if (campo === 'fiscal_usuario_id' && typeof valor === 'string') return ctx.nomeUsuario(valor)
      if (campo === 'pacote_ids' && Array.isArray(valor)) return valor.map((v) => ctx.nome('pacotes', String(v))).join(', ') || '—'
      if (campo === 'status' && typeof valor === 'string')
        return (NOMES_STATUS_VEICULO as Record<string, string>)[valor] ?? (NOMES_STATUS_OS as Record<string, string>)[valor] ?? (NOMES_STATUS_RESERVA as Record<string, string>)[valor] ?? valor
      if (campo === 'status_veiculo_anterior' && typeof valor === 'string') return (NOMES_STATUS_VEICULO as Record<string, string>)[valor] ?? valor
      if (campo === 'tipo' && typeof valor === 'string') return (NOMES_TIPO_OS as Record<string, string>)[valor] ?? valor
      if (campo.endsWith('_centavos') && typeof valor === 'number') return formatarCentavos(valor)
      if (campo.startsWith('km') && typeof valor === 'number') return formatarKm(valor)
      if (campo === 'anexos' && Array.isArray(valor)) return `${valor.length} arquivo(s)`
      if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não'
      if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(valor)) return formatarDataHora(valor)
      if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return formatarData(valor)
      if (typeof valor === 'object') return JSON.stringify(valor)
      return String(valor)
    },
    [ctx],
  )
}

export function DiffEvento({ evento }: { evento: Evento }) {
  const formatar = useFormatarValor()
  if (evento.antes === null && evento.depois) {
    return <p className="text-xs text-texto-2">Registro completo criado com {Object.keys(evento.depois).length} campos.</p>
  }
  const campos = Object.keys(evento.depois ?? {})
  if (campos.length === 0) return null
  return (
    <dl className="mt-1 space-y-1">
      {campos.map((campo) => (
        <div key={campo} className="grid gap-x-2 text-xs sm:grid-cols-[180px_1fr]">
          <dt className="text-texto-2">{ROTULOS_CAMPOS[campo] ?? campo}</dt>
          <dd className="break-words">
            <span className="text-texto-2 line-through decoration-1">{formatar(campo, evento.antes?.[campo])}</span>
            <span aria-hidden> → </span>
            <span className="sr-only"> mudou para </span>
            <span className="font-medium">{formatar(campo, evento.depois?.[campo])}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Aba "Histórico" de qualquer item: quem, quando, o que mudou (antes → depois) e motivo. */
export function HistoricoItem({ entidade, id }: { entidade: Entidade; id: string }) {
  const base = useSessao((s) => s.base)
  const versao = useSessao((s) => s.versao)
  const [eventos, setEventos] = useState<Evento[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')
  const [dataConsulta, setDataConsulta] = useState('')
  const [estado, setEstado] = useState<Record<string, unknown> | null | undefined>(undefined)
  const formatar = useFormatarValor()

  const carregar = useCallback(() => {
    if (!base) return
    setErro(null)
    base
      .lerHistorico(entidade, id)
      .then(setEventos)
      .catch((e) => setErro(mensagemDeErro(e)))
  }, [base, entidade, id])

  useEffect(() => {
    carregar()
  }, [carregar, versao])

  if (erro) return <CaixaErro texto={erro} aoTentar={carregar} />
  if (!eventos) return <Esqueleto />
  if (eventos.length === 0) return <Vazio titulo="Sem histórico" texto="Nenhum evento registrado para este item." icone={<History className="size-8" />} />

  const acoes = [...new Set(eventos.map((e) => e.acao))]
  const filtrados = filtro ? eventos.filter((e) => e.acao === filtro) : eventos

  const exportar = () => {
    const xlsx = gerarXlsx(
      [
        {
          nome: 'Histórico',
          cabecalho: ['Data e hora', 'Quem', 'Ação', 'Campo', 'Antes', 'Depois', 'Motivo'],
          linhas: eventos.flatMap((e) => {
            const campos = e.antes === null ? [] : Object.keys(e.depois ?? {})
            if (campos.length === 0) return [[formatarDataHora(e.em), e.por.nome, NOMES_ACAO[e.acao] ?? e.acao, '', '', '', e.motivo]]
            return campos.map((c) => [formatarDataHora(e.em), e.por.nome, NOMES_ACAO[e.acao] ?? e.acao, ROTULOS_CAMPOS[c] ?? c, formatar(c, e.antes?.[c]), formatar(c, e.depois?.[c]), e.motivo])
          }),
        },
      ],
      `Histórico de ${id}`,
    )
    baixarArquivo(xlsx, `historico-${id}.xlsx`)
  }

  const verEstado = async () => {
    if (!base || !dataConsulta) return
    const ate = new Date(`${dataConsulta}T23:59:59-03:00`).toISOString()
    setEstado(await base.estadoEmData(entidade, id, ate))
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="mb-1 block text-[13px] font-medium">Tipo de ação</span>
          <select className="h-10 rounded-campo border border-borda-forte bg-superficie px-3" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="">Todas ({eventos.length})</option>
            {acoes.map((a) => (
              <option key={a} value={a}>
                {NOMES_ACAO[a] ?? a}
              </option>
            ))}
          </select>
        </label>
        <Botao onClick={exportar} icone={<Download className="size-4" aria-hidden />}>
          Exportar histórico
        </Botao>
        <div className="ml-auto flex items-end gap-2">
          <Campo rotulo="Ver estado em uma data" type="date" value={dataConsulta} onChange={(e) => setDataConsulta(e.target.value)} />
          <Botao onClick={verEstado} disabled={!dataConsulta}>
            Ver
          </Botao>
        </div>
      </div>
      {estado !== undefined && (
        <div className="rounded-cartao border border-borda bg-superficie-2 p-3">
          <p className="mb-2 text-sm font-medium">Estado em {formatarData(dataConsulta)}</p>
          {estado === null ? (
            <p className="text-sm text-texto-2">O item ainda não existia nessa data.</p>
          ) : (
            <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
              {Object.entries(estado)
                .filter(([c]) => ROTULOS_CAMPOS[c])
                .map(([c, v]) => (
                  <div key={c} className="flex gap-2">
                    <dt className="text-texto-2">{ROTULOS_CAMPOS[c]}:</dt>
                    <dd className="font-medium">{formatar(c, v)}</dd>
                  </div>
                ))}
            </dl>
          )}
        </div>
      )}
      <ol className="relative space-y-4 border-l border-borda pl-5">
        {filtrados.map((e) => (
          <li key={e.id} className="relative">
            <span className="absolute -left-[26px] top-1 size-3 rounded-full border-2 border-superficie bg-primaria" aria-hidden />
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{NOMES_ACAO[e.acao] ?? e.acao}</span>
              <span className="text-xs text-texto-2">
                por {e.por.nome} · <time dateTime={e.em}>{formatarDataHora(e.em)}</time>
              </span>
            </div>
            {e.motivo && <p className="text-sm text-texto-2">{e.motivo}</p>}
            <DiffEvento evento={e} />
          </li>
        ))}
      </ol>
    </div>
  )
}

/* ------------------------------------------------------------------ exportação */

export function baixarArquivo(bytes: Uint8Array, nome: string, tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: tipo })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function BotaoExportar({ planilhas, nome, titulo, rotulo = 'Exportar XLSX' }: { planilhas: () => PlanilhaSaida[]; nome: string; titulo: string; rotulo?: string }) {
  const base = useSessao((s) => s.base)
  const [ocupado, setOcupado] = useState(false)
  return (
    <Botao
      carregando={ocupado}
      icone={<Download className="size-4" aria-hidden />}
      onClick={async () => {
        setOcupado(true)
        try {
          const bytes = gerarXlsx(planilhas(), `${titulo} — gerado em ${formatarDataHora(new Date().toISOString())}`)
          const arquivo = `${nome}-${hojeBrasilia()}.xlsx`
          baixarArquivo(bytes, arquivo)
          if (base && !base.somenteLeitura) await base.adapter.gravarBytes(`${PASTA_RELATORIOS}/${arquivo}`, bytes).catch(() => undefined)
        } catch (e) {
          avisar.erro(`Não foi possível exportar: ${mensagemDeErro(e)}`)
        } finally {
          setOcupado(false)
        }
      }}
    >
      {rotulo}
    </Botao>
  )
}

/* ------------------------------------------------------------------ diversos */

export function Relogio({ iso }: { iso: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-texto-2" title={formatarDataHora(iso)}>
      <Clock className="size-3" aria-hidden />
      {tempoRelativo(iso)}
    </span>
  )
}
