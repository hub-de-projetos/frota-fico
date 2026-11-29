import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowLeft, Edit3, Gauge, PowerOff, RotateCcw, Wrench } from 'lucide-react'
import { Abas, AreaTexto, Aviso, Botao, Campo, Cartao, Modal, Pagina, Rotulado, Vazio } from '../componentes/ui'
import { Tabela } from '../componentes/ui/tabela'
import { BadgeOS, BadgePreventiva, BadgeReserva, BadgeSla, BadgeTroca, BadgeVeiculo, HistoricoItem, PlacaChip } from '../componentes/dominio'
import { useDerivados, usePermissoes } from '../estado/derivados'
import { useSessao } from '../estado/sessao'
import { avisar } from '../estado/notificacoes'
import { FormVeiculo } from './VeiculoForm'
import { derivarOS, type VeiculoDerivado } from '../lib/calculos'
import { NOMES_TIPO_OS } from '../lib/esquemas'
import { formatarCentavos, formatarData, formatarDataHora, formatarHoras, formatarKm, formatarNumero } from '../lib/regras/formatos'
import { formatarDuracao } from '../lib/regras/duracao'
import { hojeBrasilia } from '../lib/regras/datas'
import { mensagemDeErro } from '../lib/dados/base'
import { atualizarVeiculo, corrigirKm, desmobilizarVeiculo, reativarVeiculo, removerAjusteRastreador, removerCorrecaoKm, type ModoCorrecaoKm } from '../lib/servicos/operacoes'

type Aba = 'resumo' | 'manutencoes' | 'km' | 'reservas' | 'historico'
const ESTILO_TOOLTIP = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 }

export default function VeiculoDetalhe() {
  const { placa = '' } = useParams()
  const { ctx, porPlaca } = useDerivados()
  const permissoes = usePermissoes()
  const navegar = useNavigate()
  const [aba, setAba] = useState<Aba>('resumo')
  const [editar, setEditar] = useState(false)
  const [desmob, setDesmob] = useState(false)
  const [corrigir, setCorrigir] = useState<ModoCorrecaoKm | null>(null)
  const d = porPlaca.get(placa)

  const ordens = useMemo(
    () => ctx.ordens.filter((o) => o.dados.veiculo_placa === placa).map((o) => derivarOS(o, ctx)).sort((a, b) => (b.registro.dados.data_entrada ?? '').localeCompare(a.registro.dados.data_entrada ?? '')),
    [ctx, placa],
  )
  const reservas = useMemo(() => {
    const osDoVeiculo = new Set(ordens.map((o) => o.registro.dados.numero))
    return ctx.reservas.filter((r) => osDoVeiculo.has(r.dados.os_numero) || r.dados.veiculo_reserva_placa === placa)
  }, [ctx.reservas, ordens, placa])

  if (!d) {
    return (
      <Pagina titulo="Veículo não encontrado">
        <Cartao>
          <Vazio titulo={`A placa ${placa} não está cadastrada.`} acao={<Link to="/veiculos" className="text-primaria hover:underline">Voltar para veículos</Link>} />
        </Cartao>
      </Pagina>
    )
  }
  const v = d.registro.dados
  const tel = ctx.telemetria.get(placa)
  const diasParado = ordens.reduce((s, o) => s + (o.horas ?? 0) / 24, 0)
  const custo = ordens.reduce((s, o) => s + (o.registro.dados.custo_reembolsavel_centavos ?? 0), 0)
  const podeEditar = permissoes.editarVeiculos && v.status !== 'desmobilizado'

  return (
    <Pagina
      titulo={`Veículo ${placa}`}
      subtitulo={
        <span className="flex flex-wrap items-center gap-2">
          <PlacaChip placa={placa} link={false} />
          <span>{ctx.nome('modelos', v.modelo_id)}</span>
          <BadgeVeiculo status={v.status} />
          <span>· {ctx.nome('locadoras', v.locadora_id)}</span>
          <BadgePreventiva status={d.preventiva.status} />
          <BadgeTroca status={d.troca} />
        </span>
      }
      acoes={
        <>
          <Botao variante="fantasma" icone={<ArrowLeft className="size-4" aria-hidden />} onClick={() => navegar(-1)}>
            Voltar
          </Botao>
          {permissoes.editarOS(v.fiscal_usuario_id) && v.status !== 'desmobilizado' && (
            <Botao icone={<Wrench className="size-4" aria-hidden />} onClick={() => navegar(`/manutencoes?nova=1&placa=${placa}`)}>
              Abrir OS
            </Botao>
          )}
          {podeEditar && (
            <Botao icone={<PowerOff className="size-4" aria-hidden />} onClick={() => setDesmob(true)}>
              Desmobilizar
            </Botao>
          )}
          {permissoes.editarVeiculos && v.status === 'desmobilizado' && <BotaoReativar placa={placa} />}
          {podeEditar && (
            <Botao variante="primario" icone={<Edit3 className="size-4" aria-hidden />} onClick={() => setEditar(true)}>
              Editar
            </Botao>
          )}
        </>
      }
    >
      {d.osAberta && (
        <div className="mb-4">
          <Aviso tom={d.osAberta.sla === 'vencido' ? 'perigo' : d.osAberta.sla === 'atencao' ? 'alerta' : 'info'}>
            Na oficina pela <Link className="font-semibold underline" to={`/manutencoes/${d.osAberta.registro.dados.numero}`}>{d.osAberta.registro.dados.numero}</Link> há{' '}
            {formatarHoras(d.osAberta.horas)}.{' '}
            {d.reservaAtiva ? `Reserva ativa: ${d.reservaAtiva.dados.veiculo_reserva_placa ?? d.reservaAtiva.dados.placa_externa}.` : `Sem veículo reserva${d.diasSemCarro !== null ? ` há ${d.diasSemCarro} dia(s)` : ''}.`}
          </Aviso>
        </div>
      )}
      <AvisosKm d={d} podeEditar={podeEditar} aoCorrigir={setCorrigir} />
      <Abas<Aba>
        ativa={aba}
        aoMudar={setAba}
        abas={[
          { id: 'resumo', rotulo: 'Resumo' },
          { id: 'manutencoes', rotulo: 'Manutenções', contador: ordens.length },
          { id: 'km', rotulo: 'KM' },
          { id: 'reservas', rotulo: 'Reservas', contador: reservas.length },
          { id: 'historico', rotulo: 'Histórico' },
        ]}
      />

      {aba === 'resumo' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Cartao titulo="Contrato">
            <dl className="grid grid-cols-2 gap-3">
              <Rotulado rotulo="Projeto">{ctx.nome('projetos', v.projeto_id)}</Rotulado>
              <Rotulado rotulo="Locadora">{ctx.nome('locadoras', v.locadora_id)}</Rotulado>
              <Rotulado rotulo="Contrato">{v.contrato_locadora_numero ?? '—'}</Rotulado>
              <Rotulado rotulo="Valor mensal">{formatarCentavos(v.valor_mensal_centavos)}</Rotulado>
              <Rotulado rotulo="Mobilização">{formatarData(v.data_mobilizacao)}</Rotulado>
              <Rotulado rotulo="Desmobilização">{formatarData(v.data_desmobilizacao)}</Rotulado>
              <Rotulado rotulo="Dias ativo">{formatarNumero(d.diasAtivo)}</Rotulado>
              <Rotulado rotulo="Troca">
                <BadgeTroca status={d.troca} />
              </Rotulado>
            </dl>
          </Cartao>
          <Cartao titulo="Lotação">
            <dl className="grid grid-cols-2 gap-3">
              <Rotulado rotulo="Gerência">{ctx.nome('gerencias', v.gerencia_id)}</Rotulado>
              <Rotulado rotulo="Gerente geral">{ctx.nome('pessoas', v.gerente_geral_id)}</Rotulado>
              <Rotulado rotulo="Gerente direto">{ctx.nome('pessoas', v.gerente_direto_id)}</Rotulado>
              <Rotulado rotulo="Responsável direto">{ctx.nome('pessoas', v.responsavel_direto_id)}</Rotulado>
              <Rotulado rotulo="Fiscal">{ctx.nomeUsuario(v.fiscal_usuario_id)}</Rotulado>
              <Rotulado rotulo="Base">{ctx.nome('bases', v.base_id)}</Rotulado>
              <Rotulado rotulo="Regional">{v.atende_todas_regionais ? 'Todas' : ctx.nome('regionais', v.regional_id)}</Rotulado>
              <Rotulado rotulo="Pacotes">{v.pacote_ids.map((p) => ctx.nome('pacotes', p)).join(', ') || '—'}</Rotulado>
            </dl>
          </Cartao>
          <Cartao titulo="Veículo e manutenção">
            <dl className="grid grid-cols-2 gap-3">
              <Rotulado rotulo="Categoria">{ctx.nome('categorias', v.categoria_id)}</Rotulado>
              <Rotulado rotulo="Combustível">{ctx.nome('combustiveis', v.combustivel_id)}</Rotulado>
              <Rotulado rotulo="Tipo de cartão">{ctx.nome('tipos-cartao', v.tipo_cartao_id)}</Rotulado>
              <Rotulado rotulo="KM atual">
                <span className="num">{formatarKm(d.kmAtual)}</span>
                <span className="block text-xs text-texto-2">{origemKm(d)}</span>
                {podeEditar && (
                  <button type="button" className="mt-1 inline-flex min-h-6 items-center gap-1 rounded text-xs font-medium text-primaria hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaria" onClick={() => setCorrigir('pontual')}>
                    <Gauge className="size-3.5" aria-hidden /> Corrigir KM
                  </button>
                )}
              </Rotulado>
              <Rotulado rotulo="Última preventiva">
                {formatarKm(v.km_ultima_preventiva)} {v.data_ultima_preventiva && <span className="text-texto-2">em {formatarData(v.data_ultima_preventiva)}</span>}
              </Rotulado>
              <Rotulado rotulo="Próxima preventiva">
                {d.preventiva.kmFaltando !== null ? (d.preventiva.kmFaltando >= 0 ? `faltam ${formatarKm(d.preventiva.kmFaltando)}` : `passou ${formatarKm(-d.preventiva.kmFaltando)}`) : '—'}
                {d.previsaoPreventiva && <span className="block text-xs text-texto-2">previsão {formatarData(d.previsaoPreventiva)}</span>}
              </Rotulado>
              <Rotulado rotulo="Último report">{formatarData(d.ultimoReport)}</Rotulado>
              <Rotulado rotulo="Dias parado (total)">{formatarNumero(Math.round(diasParado))}</Rotulado>
            </dl>
          </Cartao>
          <ObservacoesVeiculo placa={placa} />
        </div>
      )}

      {aba === 'manutencoes' && (
        <Cartao titulo={`${ordens.length} ordem(ns) de serviço · ${Math.round(diasParado)} dia(s) parado · custo ${formatarCentavos(custo)}`}>
          <Tabela
            legenda="Ordens de serviço do veículo"
            linhas={ordens}
            chave={(o) => o.registro.dados.numero}
            aoClicar={(o) => navegar(`/manutencoes/${o.registro.dados.numero}`)}
            vazio={<Vazio titulo="Nenhuma OS para este veículo" />}
            colunas={[
              { id: 'n', titulo: 'OS', valor: (o) => o.registro.dados.numero, render: (o) => <span className="font-mono">{o.registro.dados.numero}</span>, noCartao: true },
              { id: 'tipo', titulo: 'Tipo', valor: (o) => NOMES_TIPO_OS[o.registro.dados.tipo], noCartao: true },
              { quebrar: true, id: 'desc', titulo: 'Descrição', valor: (o) => o.registro.dados.descricao, render: (o) => <span className="line-clamp-2 max-w-md">{o.registro.dados.descricao}</span> },
              { id: 'oficina', titulo: 'Oficina', valor: (o) => ctx.nome('oficinas', o.registro.dados.oficina_id) },
              { id: 'entrada', titulo: 'Entrada', valor: (o) => o.registro.dados.data_entrada, render: (o) => formatarData(o.registro.dados.data_entrada), noCartao: true },
              { id: 'saida', titulo: 'Saída', valor: (o) => o.registro.dados.data_saida, render: (o) => formatarData(o.registro.dados.data_saida) },
              { id: 'tempo', titulo: 'Tempo', valor: (o) => o.horas, render: (o) => formatarHoras(o.horas), alinhar: 'direita' },
              { id: 'status', titulo: 'Status', valor: (o) => o.registro.dados.status, render: (o) => <BadgeOS status={o.registro.dados.status} />, noCartao: true },
              { id: 'sla', titulo: 'SLA', valor: (o) => o.sla, render: (o) => <BadgeSla sla={o.sla} /> },
            ]}
          />
        </Cartao>
      )}

      {aba === 'km' && <AbaKm linhas={tel?.linhas ?? []} />}

      {aba === 'reservas' && (
        <Cartao titulo="Reservas recebidas e cedidas">
          <Tabela
            legenda="Reservas do veículo"
            linhas={reservas}
            chave={(r) => r.dados.numero}
            vazio={<Vazio titulo="Nenhuma reserva" />}
            colunas={[
              { id: 'n', titulo: 'Reserva', valor: (r) => r.dados.numero, noCartao: true },
              { id: 'papel', titulo: 'Papel', valor: (r) => (r.dados.veiculo_reserva_placa === placa ? 'Cedido como reserva' : 'Recebeu reserva'), noCartao: true },
              { id: 'os', titulo: 'OS', valor: (r) => r.dados.os_numero, render: (r) => <Link className="font-mono text-primaria hover:underline" to={`/manutencoes/${r.dados.os_numero}`}>{r.dados.os_numero}</Link> },
              { id: 'placa', titulo: 'Veículo reserva', valor: (r) => r.dados.veiculo_reserva_placa ?? r.dados.placa_externa },
              { id: 'entrega', titulo: 'Entrega', valor: (r) => r.dados.data_entrega, render: (r) => formatarDataHora(r.dados.data_entrega) },
              { id: 'dev', titulo: 'Devolução', valor: (r) => r.dados.data_devolucao, render: (r) => formatarDataHora(r.dados.data_devolucao) },
              { id: 'status', titulo: 'Status', valor: (r) => r.dados.status, render: (r) => <BadgeReserva status={r.dados.status} />, noCartao: true },
            ]}
          />
        </Cartao>
      )}

      {aba === 'historico' && (
        <Cartao titulo="Histórico do veículo">
          <HistoricoItem entidade="inventario" id={placa} />
        </Cartao>
      )}

      <FormVeiculo placa={placa} aberto={editar} aoFechar={() => setEditar(false)} />
      <ModalDesmobilizar placa={placa} aberto={desmob} aoFechar={() => setDesmob(false)} />
      {corrigir && <ModalCorrigirKm d={d} modoInicial={corrigir} aoFechar={() => setCorrigir(null)} />}
    </Pagina>
  )
}

function ObservacoesVeiculo({ placa }: { placa: string }) {
  const base = useSessao((s) => s.base)
  const permissoes = usePermissoes()
  const registro = base?.veiculos.get(placa)
  const [texto, setTexto] = useState(registro?.dados.observacoes ?? '')
  const [editando, setEditando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  if (!registro || !base) return null
  const pode = permissoes.observacoesVeiculo(registro.dados.fiscal_usuario_id) && registro.dados.status !== 'desmobilizado'
  return (
    <Cartao
      titulo="Observações"
      className="lg:col-span-3"
      acoes={
        pode && !editando ? (
          <Botao
            tamanho="sm"
            onClick={() => {
              setTexto(registro.dados.observacoes)
              setEditando(true)
            }}
          >
            Editar observações
          </Botao>
        ) : undefined
      }
    >
      {editando ? (
        <div className="space-y-2">
          <AreaTexto rotulo="Observações" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={5000} />
          <div className="flex justify-end gap-2">
            <Botao onClick={() => setEditando(false)}>Cancelar</Botao>
            <Botao
              variante="primario"
              carregando={salvando}
              onClick={async () => {
                setSalvando(true)
                try {
                  await atualizarVeiculo(base, { ...registro.dados, observacoes: texto }, registro.meta.ultimo_evento_id, 'Observações atualizadas')
                  setEditando(false)
                  avisar.sucesso('Observações salvas')
                } catch (e) {
                  avisar.erro(mensagemDeErro(e))
                } finally {
                  setSalvando(false)
                }
              }}
            >
              Salvar
            </Botao>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap text-sm">{registro.dados.observacoes || <span className="text-texto-2">Sem observações.</span>}</p>
      )}
    </Cartao>
  )
}

function AbaKm({ linhas }: { linhas: { data: string; km_percorridos: number; segundos_conducao: number | null; segundos_parado_motor_ligado: number | null; odometro_final: number | null }[] }) {
  const [dias, setDias] = useState(30)
  if (linhas.length === 0) return <Cartao><Vazio titulo="Sem telemetria para este veículo" texto="Importe o arquivo do rastreador em Telemetria / KM." /></Cartao>
  const limite = hojeBrasilia(new Date(Date.now() - dias * 86_400_000))
  const recorte = linhas.filter((l) => l.data >= limite)
  const total = recorte.reduce((s, l) => s + l.km_percorridos, 0)
  const conducao = recorte.reduce((s, l) => s + (l.segundos_conducao ?? 0), 0)
  const ocioso = recorte.reduce((s, l) => s + (l.segundos_parado_motor_ligado ?? 0), 0)
  const meses = new Map<string, number>()
  for (const l of linhas) meses.set(l.data.slice(0, 7), (meses.get(l.data.slice(0, 7)) ?? 0) + l.km_percorridos)
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Cartao
        titulo="KM por dia"
        className="lg:col-span-2"
        acoes={
          <div className="flex gap-1" role="group" aria-label="Período">
            {[30, 90].map((n) => (
              <Botao key={n} tamanho="sm" variante={dias === n ? 'primario' : 'secundario'} onClick={() => setDias(n)} aria-pressed={dias === n}>
                {n} dias
              </Botao>
            ))}
          </div>
        }
      >
        <div className="h-72" role="img" aria-label={`Gráfico de km por dia nos últimos ${dias} dias`}>
          <ResponsiveContainer>
            <BarChart data={recorte.map((l) => ({ dia: formatarData(l.data).slice(0, 5), km: l.km_percorridos }))}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="dia" stroke="var(--text-muted)" fontSize={11} />
              <YAxis stroke="var(--text-muted)" fontSize={11} />
              <Tooltip contentStyle={ESTILO_TOOLTIP} cursor={{ fill: 'var(--surface-2)' }} />
              <Bar isAnimationActive={false} dataKey="km" name="KM" fill="var(--chart-1)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Cartao>
      <Cartao titulo={`Resumo (${dias} dias)`}>
        <dl className="grid gap-3">
          <Rotulado rotulo="KM rodados">{formatarKm(total)}</Rotulado>
          <Rotulado rotulo="Média por dia">{formatarKm(Math.round(total / dias))}</Rotulado>
          <Rotulado rotulo="Tempo em condução">{formatarDuracao(conducao)}</Rotulado>
          <Rotulado rotulo="Parado com motor ligado">
            {formatarDuracao(ocioso)} {conducao > 0 && <span className="text-xs text-texto-2">({Math.round((ocioso / (conducao + ocioso)) * 100)}% do tempo ligado)</span>}
          </Rotulado>
        </dl>
        <h3 className="mb-2 mt-4 text-sm font-semibold">KM por mês</h3>
        <ul className="space-y-1 text-sm">
          {[...meses.entries()]
            .sort((a, b) => b[0].localeCompare(a[0]))
            .slice(0, 6)
            .map(([m, km]) => (
              <li key={m} className="flex justify-between">
                <span>{m.slice(5, 7)}/{m.slice(0, 4)}</span>
                <span className="num">{formatarKm(km)}</span>
              </li>
            ))}
        </ul>
      </Cartao>
    </div>
  )
}

function ModalDesmobilizar({ placa, aberto, aoFechar }: { placa: string; aberto: boolean; aoFechar: () => void }) {
  const base = useSessao((s) => s.base)
  const [data, setData] = useState(hojeBrasilia())
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  return (
    <Modal
      aberto={aberto}
      aoFechar={aoFechar}
      titulo={`Desmobilizar ${placa}`}
      largura="sm"
      rodape={
        <>
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao
            variante="perigo"
            carregando={ocupado}
            onClick={async () => {
              if (!base) return
              if (motivo.trim().length < 3) {
                setErro('Informe o motivo')
                return
              }
              setOcupado(true)
              try {
                await desmobilizarVeiculo(base, placa, data, motivo.trim())
                avisar.sucesso(`${placa} desmobilizado`)
                aoFechar()
              } catch (e) {
                setErro(mensagemDeErro(e))
              } finally {
                setOcupado(false)
              }
            }}
          >
            Desmobilizar
          </Botao>
        </>
      }
    >
      <div className="space-y-3">
        <Aviso tom="alerta">O veículo sai dos indicadores e fica somente leitura. Pode ser reativado depois por um gestor.</Aviso>
        <Campo rotulo="Data de desmobilização" type="date" value={data} onChange={(e) => setData(e.target.value)} obrigatorio />
        <AreaTexto rotulo="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} erro={erro} obrigatorio />
      </div>
    </Modal>
  )
}

function BotaoReativar({ placa }: { placa: string }) {
  const base = useSessao((s) => s.base)
  const [ocupado, setOcupado] = useState(false)
  return (
    <Botao
      icone={<RotateCcw className="size-4" aria-hidden />}
      carregando={ocupado}
      onClick={async () => {
        if (!base) return
        setOcupado(true)
        try {
          await reativarVeiculo(base, placa, 'Veículo reativado')
          avisar.sucesso(`${placa} reativado`)
        } catch (e) {
          avisar.erro(mensagemDeErro(e))
        } finally {
          setOcupado(false)
        }
      }}
    >
      Reativar
    </Botao>
  )
}

/* ------------------------------------------------------------------ KM: origem, avisos e correção manual */

function formatarDiferenca(km: number): string {
  return `${km > 0 ? '+' : km < 0 ? '−' : ''}${formatarKm(Math.abs(km))}`
}

function origemKm(d: VeiculoDerivado): string {
  const v = d.registro.dados
  const ha = d.diasSemReport !== null && d.diasSemReport > 1 ? ` (há ${d.diasSemReport} dias)` : ''
  switch (d.kmOrigem) {
    case 'manual':
      return `Correção manual de ${formatarData(d.kmDataReferencia)} · vale até chegar leitura mais nova do Sitrack`
    case 'rastreador_ajustado':
      return `Sitrack ${formatarDiferenca(v.km_ajuste_rastreador ?? 0)} de ajuste · report de ${formatarData(d.kmDataReferencia)}${ha}`
    case 'rastreador':
      return `Sitrack · report de ${formatarData(d.kmDataReferencia)}${ha}`
    case 'os':
      return 'KM de entrada da última OS (sem dados do rastreador)'
    default:
      return 'Sem KM informado'
  }
}

function AvisosKm({ d, podeEditar, aoCorrigir }: { d: VeiculoDerivado; podeEditar: boolean; aoCorrigir: (modo: ModoCorrecaoKm) => void }) {
  const base = useSessao((s) => s.base)
  const [ocupado, setOcupado] = useState(false)
  const placa = d.registro.dados.placa
  const executar = async (acao: () => Promise<void>, sucesso: string) => {
    setOcupado(true)
    try {
      await acao()
      avisar.sucesso(sucesso)
    } catch (e) {
      avisar.erro(mensagemDeErro(e))
    } finally {
      setOcupado(false)
    }
  }
  if (!d.kmDivergencia && !d.kmQueda) return null
  return (
    <div className="mb-4 space-y-2">
      {d.kmDivergencia && (
        <Aviso tom="alerta">
          <p>
            O Sitrack informou <strong className="num">{formatarKm(d.kmDivergencia.rastreador)}</strong> em {formatarData(d.kmDivergencia.dataRastreador)}, diferente da correção manual de{' '}
            <strong className="num">{formatarKm(d.kmDivergencia.correcao)}</strong> ({formatarData(d.kmDivergencia.dataCorrecao)}). O KM atual está usando o Sitrack.
          </p>
          {podeEditar && base && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Botao tamanho="sm" carregando={ocupado} onClick={() => void executar(() => removerCorrecaoKm(base, placa, 'KM do Sitrack aceito após divergência com a correção manual'), 'KM do Sitrack aceito')}>
                Aceitar KM do Sitrack
              </Botao>
              <Botao tamanho="sm" onClick={() => aoCorrigir('calibracao')}>Rastreador descalibrado…</Botao>
            </div>
          )}
        </Aviso>
      )}
      {d.kmQueda && (
        <Aviso tom="alerta">
          <p>
            O odômetro caiu de <strong className="num">{formatarKm(d.kmQueda.de)}</strong> ({formatarData(d.kmQueda.dataAnterior)}) para <strong className="num">{formatarKm(d.kmQueda.para)}</strong> ({formatarData(d.kmQueda.data)}). Pode ser troca de rastreador ou leitura errada.
          </p>
          {podeEditar && base && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Botao
                tamanho="sm"
                carregando={ocupado}
                onClick={() => {
                  const queda = d.kmQueda
                  if (!queda) return
                  void executar(() => corrigirKm(base, placa, { km: queda.para, data: queda.data, modo: 'pontual', motivo: 'Confirmado: o KM novo do Sitrack está certo' }), 'KM confirmado')
                }}
              >
                O valor novo está certo
              </Botao>
              <Botao tamanho="sm" onClick={() => aoCorrigir('pontual')}>Corrigir KM…</Botao>
            </div>
          )}
        </Aviso>
      )}
    </div>
  )
}

function ModalCorrigirKm({ d, modoInicial, aoFechar }: { d: VeiculoDerivado; modoInicial: ModoCorrecaoKm; aoFechar: () => void }) {
  const base = useSessao((s) => s.base)
  const v = d.registro.dados
  const hoje = hojeBrasilia()
  const [km, setKm] = useState(d.kmAtual !== null ? String(d.kmAtual) : '')
  const [data, setData] = useState(hoje)
  const [modo, setModo] = useState<ModoCorrecaoKm>(d.kmRastreadorBruto === null ? 'pontual' : modoInicial)
  const [motivo, setMotivo] = useState('')
  const [erros, setErros] = useState<Record<string, string>>({})
  const [ocupado, setOcupado] = useState(false)

  const kmNumero = /^\d+$/.test(km.trim()) ? Number(km.trim()) : null
  const diferenca = modo === 'calibracao' && kmNumero !== null && d.kmRastreadorBruto !== null ? kmNumero - d.kmRastreadorBruto : null
  const correcaoAtiva = v.km_correcao_valor !== null && v.km_correcao_valor !== undefined
  const ajusteAtivo = v.km_ajuste_rastreador !== null && v.km_ajuste_rastreador !== undefined

  const executar = async (acao: () => Promise<void>, sucesso: string) => {
    if (!base) return
    setErros({})
    setOcupado(true)
    try {
      await acao()
      avisar.sucesso(sucesso)
      aoFechar()
    } catch (e) {
      const campos = (e as { campos?: Record<string, string> }).campos
      if (campos) setErros(campos)
      else setErros({ geral: mensagemDeErro(e) })
    } finally {
      setOcupado(false)
    }
  }
  const exigirMotivo = (): boolean => {
    if (motivo.trim().length >= 3) return true
    setErros({ motivo: 'Informe o motivo (mínimo 3 caracteres)' })
    return false
  }

  return (
    <Modal
      aberto
      aoFechar={aoFechar}
      titulo={`Corrigir KM · ${v.placa}`}
      largura="md"
      rodape={
        <>
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao
            variante="primario"
            carregando={ocupado}
            onClick={() => {
              if (!base) return
              if (kmNumero === null) return setErros({ km: 'Informe o KM em números inteiros, sem pontos' })
              void executar(
                () => corrigirKm(base, v.placa, { km: kmNumero, data, modo, motivo }),
                modo === 'calibracao' ? 'Ajuste do rastreador salvo' : 'KM corrigido',
              )
            }}
          >
            Salvar correção
          </Botao>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-2 rounded-cartao bg-superficie-2 p-3 text-sm sm:grid-cols-2">
          <p>
            <span className="block text-xs text-texto-2">KM atual</span>
            <span className="num font-semibold">{formatarKm(d.kmAtual)}</span>
            <span className="block text-xs text-texto-2">{origemKm(d)}</span>
          </p>
          <p>
            <span className="block text-xs text-texto-2">Última leitura do Sitrack</span>
            {d.kmRastreadorBruto !== null ? (
              <>
                <span className="num font-semibold">{formatarKm(d.kmRastreadorBruto)}</span>
                <span className="block text-xs text-texto-2">em {formatarData(d.ultimoReport)}{ajusteAtivo ? ' · sem o ajuste' : ''}</span>
              </>
            ) : (
              <span className="text-texto-2">Nenhuma</span>
            )}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Campo
            rotulo="KM correto (painel do veículo)"
            inputMode="numeric"
            autoComplete="off"
            value={km}
            onChange={(e) => setKm(e.target.value.replace(/[^0-9]/g, ''))}
            erro={erros.km}
            obrigatorio
          />
          <Campo rotulo="Data da leitura no painel" type="date" max={hoje} value={data} onChange={(e) => setData(e.target.value)} erro={erros.data} obrigatorio />
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-[13px] font-medium text-texto">Como aplicar</legend>
          <label className="flex cursor-pointer gap-3 rounded-cartao border border-borda p-3 has-[:checked]:border-primaria has-[:checked]:bg-primaria-suave">
            <input type="radio" name="modo-km" className="mt-1 accent-[var(--primary)]" checked={modo === 'pontual'} onChange={() => setModo('pontual')} />
            <span>
              <span className="block text-sm font-medium">Corrigir só agora</span>
              <span className="block text-xs text-texto-2">Vale até o Sitrack mandar uma leitura com data mais nova que a desta correção. Reimportar dias antigos não apaga.</span>
            </span>
          </label>
          <label className={`flex gap-3 rounded-cartao border border-borda p-3 has-[:checked]:border-primaria has-[:checked]:bg-primaria-suave ${d.kmRastreadorBruto === null ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <input type="radio" name="modo-km" className="mt-1 accent-[var(--primary)]" checked={modo === 'calibracao'} disabled={d.kmRastreadorBruto === null} onChange={() => setModo('calibracao')} />
            <span>
              <span className="block text-sm font-medium">O rastreador está descalibrado</span>
              <span className="block text-xs text-texto-2">
                {d.kmRastreadorBruto === null
                  ? 'Precisa de pelo menos uma leitura do Sitrack para calcular a diferença.'
                  : 'Guarda a diferença entre o painel e o Sitrack e soma em todas as próximas importações, até alguém remover.'}
              </span>
              {diferenca !== null && (
                <span className="mt-1 block text-xs font-semibold">Diferença que será aplicada: <span className="num">{formatarDiferenca(diferenca)}</span></span>
              )}
            </span>
          </label>
        </fieldset>

        <AreaTexto rotulo="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} erro={erros.motivo} ajuda="Fica registrado no histórico do veículo." obrigatorio />
        {erros.geral && <Aviso tom="perigo">{erros.geral}</Aviso>}

        {(correcaoAtiva || ajusteAtivo) && (
          <div className="space-y-2 border-t border-borda pt-3">
            {correcaoAtiva && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  Correção manual ativa: <strong className="num">{formatarKm(v.km_correcao_valor ?? null)}</strong> em {formatarData(v.km_correcao_data ?? null)}
                </span>
                <Botao tamanho="sm" variante="fantasma" carregando={ocupado} onClick={() => base && exigirMotivo() && void executar(() => removerCorrecaoKm(base, v.placa, motivo), 'Correção removida: vale o Sitrack')}>
                  Remover correção
                </Botao>
              </div>
            )}
            {ajusteAtivo && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  Ajuste do rastreador: <strong className="num">{formatarDiferenca(v.km_ajuste_rastreador ?? 0)}</strong> desde {formatarData(v.km_ajuste_desde ?? null)}
                </span>
                <Botao tamanho="sm" variante="fantasma" carregando={ocupado} onClick={() => base && exigirMotivo() && void executar(() => removerAjusteRastreador(base, v.placa, motivo), 'Ajuste removido')}>
                  Remover ajuste
                </Botao>
              </div>
            )}
            <p className="text-xs text-texto-2">Para remover, preencha o motivo acima.</p>
          </div>
        )}
      </div>
    </Modal>
  )
}

