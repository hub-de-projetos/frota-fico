import { pastaAnexos } from '../dados/caminhos'
import { ErroValidacao, type BaseDados, type Registro } from '../dados/base'
import {
  STATUS_OS_ABERTA,
  type Anexo,
  type OrdemServico,
  type Reserva,
  type StatusOS,
  type Veiculo,
} from '../esquemas'
import { hojeBrasilia } from '../regras/datas'

/* ================================================================== veículos */

export function veiculoVazio(placa: string): Veiculo {
  return {
    placa,
    status: 'ativo',
    projeto_id: null,
    locadora_id: null,
    gerencia_id: null,
    gerente_geral_id: null,
    gerente_direto_id: null,
    responsavel_direto_id: null,
    fiscal_usuario_id: null,
    categoria_id: null,
    combustivel_id: null,
    modelo_id: null,
    tipo_cartao_id: null,
    regional_id: null,
    atende_todas_regionais: false,
    pacote_ids: [],
    base_id: null,
    data_mobilizacao: null,
    data_desmobilizacao: null,
    km_ultima_preventiva: null,
    data_ultima_preventiva: null,
    contrato_locadora_numero: null,
    valor_mensal_centavos: null,
    reserva_situacao: null,
    observacoes: '',
  }
}

export async function criarVeiculo(base: BaseDados, veiculo: Veiculo): Promise<Registro<Veiculo>> {
  if (base.veiculos.has(veiculo.placa)) throw new ErroValidacao(`A placa ${veiculo.placa} já está cadastrada.`, { placa: 'Placa já cadastrada' })
  return base.registrar('inventario', veiculo.placa, 'criado', veiculo, { esperadoEventoId: null, motivo: 'Cadastro de veículo' })
}

export async function atualizarVeiculo(
  base: BaseDados,
  veiculo: Veiculo,
  esperadoEventoId: string,
  motivo = '',
  forcar = false,
): Promise<Registro<Veiculo>> {
  const atual = base.veiculos.get(veiculo.placa)
  if (!atual) throw new Error(`Veículo ${veiculo.placa} não encontrado`)
  if (atual.dados.status === 'desmobilizado' && veiculo.status === 'desmobilizado') {
    throw new Error('Veículo desmobilizado é somente leitura. Reative-o antes de editar.')
  }
  let acao = 'alterado'
  if (atual.dados.fiscal_usuario_id !== veiculo.fiscal_usuario_id) acao = 'fiscal_alterado'
  if (atual.dados.status !== veiculo.status) acao = 'status_alterado'
  return base.registrar('inventario', veiculo.placa, acao, veiculo, { esperadoEventoId, motivo, forcar })
}

export function osAbertasDoVeiculo(base: BaseDados, placa: string, exceto?: string): Registro<OrdemServico>[] {
  return [...base.ordens.values()].filter(
    (o) => o.dados.veiculo_placa === placa && STATUS_OS_ABERTA.includes(o.dados.status) && o.dados.numero !== exceto,
  )
}

export function reservasAtivasDaOS(base: BaseDados, osNumero: string): Registro<Reserva>[] {
  return [...base.reservas.values()].filter((r) => r.dados.os_numero === osNumero && r.dados.status === 'ativa')
}

/** Regra R10. */
export async function desmobilizarVeiculo(base: BaseDados, placa: string, data: string, motivo: string): Promise<void> {
  const registro = base.veiculos.get(placa)
  if (!registro) throw new Error('Veículo não encontrado')
  if (osAbertasDoVeiculo(base, placa).length > 0) throw new Error('Feche as OS abertas deste veículo antes de desmobilizar.')
  const reservaEmUso = [...base.reservas.values()].some((r) => r.dados.status === 'ativa' && r.dados.veiculo_reserva_placa === placa)
  if (reservaEmUso) throw new Error('Este veículo está emprestado como reserva. Registre a devolução antes.')
  await base.registrar(
    'inventario',
    placa,
    'desmobilizado',
    { ...registro.dados, status: 'desmobilizado', data_desmobilizacao: data, fiscal_usuario_id: registro.dados.fiscal_usuario_id },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo },
  )
}

export async function reativarVeiculo(base: BaseDados, placa: string, motivo: string): Promise<void> {
  const registro = base.veiculos.get(placa)
  if (!registro) throw new Error('Veículo não encontrado')
  await base.registrar(
    'inventario',
    placa,
    'reativado',
    { ...registro.dados, status: 'ativo', data_desmobilizacao: null },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo },
  )
}

/* ================================================================== KM: correção manual e ajuste do rastreador */

export type ModoCorrecaoKm = 'pontual' | 'calibracao'

const KM_MAXIMO = 2_000_000

/** Última leitura válida do rastreador para a placa (odômetro > 0), sem ajuste. */
export function ultimaLeituraRastreador(base: BaseDados, placa: string): { data: string; km: number } | null {
  let ultima: { data: string; km: number } | null = null
  for (const linhas of base.telemetria.values()) {
    for (const l of linhas) {
      if (l.placa !== placa || l.odometro_final === null || l.odometro_final <= 0) continue
      if (!ultima || l.data > ultima.data) ultima = { data: l.data, km: l.odometro_final }
    }
  }
  return ultima
}

function registroParaKm(base: BaseDados, placa: string): Registro<Veiculo> {
  const registro = base.veiculos.get(placa)
  if (!registro) throw new Error('Veículo não encontrado')
  if (registro.dados.status === 'desmobilizado') throw new Error('Veículo desmobilizado é somente leitura. Reative-o antes de corrigir o KM.')
  return registro
}

function validarMotivo(motivo: string): string {
  const m = motivo.trim()
  if (m.length < 3) throw new ErroValidacao('Informe o motivo', { motivo: 'Informe o motivo (mínimo 3 caracteres)' })
  return m
}

/**
 * Corrige o KM atual na mão.
 * - pontual: vale até o rastreador mandar uma leitura com data MAIS NOVA que `data`.
 * - calibracao: rastreador descalibrado. Guarda a diferença (km − última leitura do rastreador)
 *   e soma em todas as leituras, inclusive nas próximas importações, até alguém remover.
 */
export async function corrigirKm(
  base: BaseDados,
  placa: string,
  entrada: { km: number; data: string; modo: ModoCorrecaoKm; motivo: string },
): Promise<void> {
  const registro = registroParaKm(base, placa)
  const motivo = validarMotivo(entrada.motivo)
  if (!Number.isInteger(entrada.km) || entrada.km < 0 || entrada.km > KM_MAXIMO) {
    throw new ErroValidacao('KM inválido', { km: `Informe um número inteiro entre 0 e ${KM_MAXIMO.toLocaleString('pt-BR')}` })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entrada.data) || Number.isNaN(Date.parse(`${entrada.data}T12:00:00Z`))) {
    throw new ErroValidacao('Data inválida', { data: 'Informe a data da leitura' })
  }
  if (entrada.data > hojeBrasilia(base.agora())) throw new ErroValidacao('Data no futuro', { data: 'A data não pode ser no futuro' })

  if (entrada.modo === 'pontual') {
    await base.registrar(
      'inventario',
      placa,
      'km_corrigido',
      { ...registro.dados, km_correcao_valor: entrada.km, km_correcao_data: entrada.data },
      { esperadoEventoId: registro.meta.ultimo_evento_id, motivo },
    )
    return
  }

  const leitura = ultimaLeituraRastreador(base, placa)
  if (!leitura) throw new Error('Sem leitura do rastreador para comparar. Use "Corrigir só agora".')
  await base.registrar(
    'inventario',
    placa,
    'km_ajuste_rastreador',
    {
      ...registro.dados,
      km_ajuste_rastreador: entrada.km - leitura.km,
      km_ajuste_desde: entrada.data,
      // o ajuste substitui uma correção pontual anterior
      km_correcao_valor: null,
      km_correcao_data: null,
    },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo: `${motivo} (painel ${entrada.km.toLocaleString('pt-BR')} km × rastreador ${leitura.km.toLocaleString('pt-BR')} km em ${leitura.data})` },
  )
}

/** Remove a correção pontual: volta a valer a última leitura do rastreador. */
export async function removerCorrecaoKm(base: BaseDados, placa: string, motivo: string): Promise<void> {
  const registro = registroParaKm(base, placa)
  if ((registro.dados.km_correcao_valor ?? null) === null) return
  await base.registrar(
    'inventario',
    placa,
    'km_correcao_removida',
    { ...registro.dados, km_correcao_valor: null, km_correcao_data: null },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo: validarMotivo(motivo) },
  )
}

/** Remove o ajuste do rastreador: as leituras voltam a valer como vêm. */
export async function removerAjusteRastreador(base: BaseDados, placa: string, motivo: string): Promise<void> {
  const registro = registroParaKm(base, placa)
  if ((registro.dados.km_ajuste_rastreador ?? null) === null) return
  await base.registrar(
    'inventario',
    placa,
    'km_ajuste_removido',
    { ...registro.dados, km_ajuste_rastreador: null, km_ajuste_desde: null },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo: validarMotivo(motivo) },
  )
}

/* ================================================================== ordens de serviço */

export interface NovaOS {
  veiculo_placa: string
  tipo: OrdemServico['tipo']
  descricao: string
  oficina_id: string | null
  pacote_id: string | null
  status: Extract<StatusOS, 'agendada' | 'em_andamento' | 'aguardando_peca'>
  data_agendada: string | null
  data_entrada: string | null
  km_entrada: number | null
  responsavel_acao: OrdemServico['responsavel_acao']
  observacoes: string
}

export async function abrirOS(base: BaseDados, nova: NovaOS): Promise<string> {
  const veiculo = base.veiculos.get(nova.veiculo_placa)
  if (!veiculo) throw new ErroValidacao('Placa não cadastrada no inventário', { veiculo_placa: 'Placa não cadastrada' })
  if (veiculo.dados.status === 'desmobilizado') {
    throw new ErroValidacao('Veículo desmobilizado não recebe OS', { veiculo_placa: 'Veículo desmobilizado' })
  }
  const numero = await base.proximoNumero('MAN')
  const os: OrdemServico = {
    numero,
    veiculo_placa: nova.veiculo_placa,
    tipo: nova.tipo,
    descricao: nova.descricao,
    pacote_id: nova.pacote_id ?? veiculo.dados.pacote_ids[0] ?? null,
    oficina_id: nova.oficina_id,
    status: nova.status,
    data_agendada: nova.data_agendada,
    data_entrada: nova.status === 'agendada' ? null : nova.data_entrada,
    km_entrada: nova.km_entrada,
    data_saida: null,
    responsavel_acao: nova.responsavel_acao,
    custo_reembolsavel_centavos: null,
    observacoes: nova.observacoes,
    fiscal_usuario_id: veiculo.dados.fiscal_usuario_id,
    locadora_id: veiculo.dados.locadora_id,
    status_veiculo_anterior: null,
    anexos: [],
  }
  if (STATUS_OS_ABERTA.includes(os.status)) {
    os.status_veiculo_anterior = veiculo.dados.status === 'em_manutencao' ? 'ativo' : veiculo.dados.status
  }
  await base.registrar('manutencao', numero, 'criada', os, { esperadoEventoId: null, motivo: 'OS aberta' })
  if (STATUS_OS_ABERTA.includes(os.status)) await marcarVeiculoEmManutencao(base, os.veiculo_placa, numero)
  return numero
}

async function marcarVeiculoEmManutencao(base: BaseDados, placa: string, numero: string): Promise<void> {
  const v = base.veiculos.get(placa)
  if (!v || v.dados.status === 'em_manutencao') return
  await base.registrar('inventario', placa, 'status_alterado', { ...v.dados, status: 'em_manutencao' }, {
    esperadoEventoId: v.meta.ultimo_evento_id,
    motivo: `Entrou na oficina pela ${numero}`,
  })
}

export interface DadosMudancaStatus {
  data_entrada?: string | null
  data_saida?: string | null
  km_entrada?: number | null
  registrarPreventiva?: boolean
}

/**
 * Regra R2: muda o status da OS e mantém o veículo sincronizado.
 * Cada efeito gera um evento no histórico do item afetado.
 */
export async function aplicarMudancaStatusOS(
  base: BaseDados,
  numero: string,
  novoStatus: StatusOS,
  extras: DadosMudancaStatus,
  motivo: string,
  esperadoEventoId: string,
): Promise<void> {
  const registro = base.ordens.get(numero)
  if (!registro) throw new Error(`OS ${numero} não encontrada`)
  const os = registro.dados
  if (os.status === novoStatus) return
  if (os.status === 'concluida' || os.status === 'cancelada') {
    throw new Error('OS encerrada não pode mudar de status. Abra uma nova OS se o problema voltou.')
  }
  const veiculo = base.veiculos.get(os.veiculo_placa)
  const estavaAberta = STATUS_OS_ABERTA.includes(os.status)
  const ficaAberta = STATUS_OS_ABERTA.includes(novoStatus)

  const nova: OrdemServico = { ...os, status: novoStatus }
  if (extras.data_entrada !== undefined) nova.data_entrada = extras.data_entrada
  if (extras.data_saida !== undefined) nova.data_saida = extras.data_saida
  if (extras.km_entrada !== undefined) nova.km_entrada = extras.km_entrada
  if (ficaAberta && !nova.data_entrada) nova.data_entrada = base.agora().toISOString()
  if (novoStatus === 'concluida' && !nova.data_saida) {
    throw new ErroValidacao('Informe a data de saída para concluir', { data_saida: 'Obrigatório para concluir' })
  }
  if (!estavaAberta && ficaAberta && veiculo) {
    nova.status_veiculo_anterior = veiculo.dados.status === 'em_manutencao' ? 'ativo' : veiculo.dados.status
  }
  const acao = novoStatus === 'cancelada' ? 'cancelada' : 'status_alterado'
  await base.registrar('manutencao', numero, acao, nova, { esperadoEventoId, motivo })

  if (!veiculo) return
  if (!estavaAberta && ficaAberta) {
    await marcarVeiculoEmManutencao(base, os.veiculo_placa, numero)
    return
  }
  const encerrou = novoStatus === 'concluida' || novoStatus === 'cancelada'
  if (estavaAberta && encerrou) {
    const atualVeiculo = base.veiculos.get(os.veiculo_placa)
    if (!atualVeiculo) return
    const outras = osAbertasDoVeiculo(base, os.veiculo_placa, numero)
    const dadosVeiculo: Veiculo = { ...atualVeiculo.dados }
    let acaoVeiculo = 'status_alterado'
    const partes: string[] = []
    if (outras.length === 0 && dadosVeiculo.status === 'em_manutencao') {
      dadosVeiculo.status = nova.status_veiculo_anterior ?? 'ativo'
      partes.push(`Saiu da oficina (${numero})`)
    }
    const ehPreventiva = nova.tipo === 'preventiva' || nova.tipo === 'preventiva_corretiva'
    if (novoStatus === 'concluida' && ehPreventiva && extras.registrarPreventiva !== false && nova.km_entrada !== null) {
      dadosVeiculo.km_ultima_preventiva = nova.km_entrada
      dadosVeiculo.data_ultima_preventiva = nova.data_saida ? hojeBrasilia(new Date(nova.data_saida)) : hojeBrasilia(base.agora())
      acaoVeiculo = partes.length > 0 ? 'status_alterado' : 'preventiva_registrada'
      partes.push(`Preventiva registrada com ${nova.km_entrada.toLocaleString('pt-BR')} km`)
    }
    if (partes.length > 0) {
      await base.registrar('inventario', os.veiculo_placa, acaoVeiculo, dadosVeiculo, {
        esperadoEventoId: atualVeiculo.meta.ultimo_evento_id,
        motivo: partes.join(' · '),
      })
    }
  }
}

export async function atualizarOS(base: BaseDados, os: OrdemServico, esperadoEventoId: string, motivo = '', forcar = false): Promise<void> {
  const atual = base.ordens.get(os.numero)
  if (!atual) throw new Error('OS não encontrada')
  if (atual.dados.status !== os.status) throw new Error('Use a mudança de status para alterar o status da OS.')
  await base.registrar('manutencao', os.numero, 'alterada', os, { esperadoEventoId, motivo, forcar })
}

export async function comentarOS(base: BaseDados, numero: string, texto: string): Promise<void> {
  const limpo = texto.trim()
  if (limpo.length < 2) throw new ErroValidacao('Escreva o comentário', { comentario: 'Obrigatório' })
  if (limpo.length > 1000) throw new ErroValidacao('Comentário muito longo (máx. 1000)', { comentario: 'Muito longo' })
  await base.registrarNota('manutencao', numero, 'comentario', limpo)
}

/* ================================================================== anexos */

const ASSINATURAS: { tipo: Anexo['tipo']; ext: string; confere: (b: Uint8Array) => boolean }[] = [
  { tipo: 'application/pdf', ext: 'pdf', confere: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  { tipo: 'image/jpeg', ext: 'jpg', confere: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { tipo: 'image/png', ext: 'png', confere: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  {
    tipo: 'image/webp',
    ext: 'webp',
    confere: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  },
]

export function detectarTipoArquivo(bytes: Uint8Array): (typeof ASSINATURAS)[number] | null {
  return ASSINATURAS.find((a) => a.confere(bytes)) ?? null
}

export async function adicionarAnexo(base: BaseDados, numero: string, nomeOriginal: string, bytes: Uint8Array): Promise<void> {
  const registro = base.ordens.get(numero)
  if (!registro) throw new Error('OS não encontrada')
  if (bytes.length === 0) throw new Error('Arquivo vazio')
  if (bytes.length > 10 * 1024 * 1024) throw new Error('O arquivo passa de 10 MB')
  const tipo = detectarTipoArquivo(bytes)
  if (!tipo) throw new Error('Tipo de arquivo não permitido. Envie PDF, JPG, PNG ou WEBP.')
  const em = base.agora().toISOString()
  const arquivo = `${em.slice(0, 10)}__${crypto.randomUUID().slice(0, 8)}.${tipo.ext}`
  await base.adapter.gravarBytes(`${pastaAnexos(numero)}/${arquivo}`, bytes)
  const anexo: Anexo = {
    arquivo,
    nome_original: nomeOriginal.slice(0, 200),
    tipo: tipo.tipo,
    tamanho: bytes.length,
    enviado_em: em,
    enviado_por: base.obterAutor(),
  }
  await base.registrar('manutencao', numero, 'anexo_adicionado', { ...registro.dados, anexos: [...registro.dados.anexos, anexo] }, {
    esperadoEventoId: registro.meta.ultimo_evento_id,
    motivo: `Anexo: ${anexo.nome_original}`,
  })
}

export async function removerAnexo(base: BaseDados, numero: string, arquivo: string): Promise<void> {
  const registro = base.ordens.get(numero)
  if (!registro) throw new Error('OS não encontrada')
  const anexo = registro.dados.anexos.find((a) => a.arquivo === arquivo)
  if (!anexo) throw new Error('Anexo não encontrado')
  // não apaga: move para _removidos
  const origem = `${pastaAnexos(numero)}/${arquivo}`
  const bytes = await base.adapter.lerBytes(origem)
  if (bytes) {
    await base.adapter.gravarBytes(`${pastaAnexos(numero)}/_removidos/${arquivo}`, bytes)
    await base.adapter.remover(origem)
  }
  await base.registrar(
    'manutencao',
    numero,
    'anexo_removido',
    { ...registro.dados, anexos: registro.dados.anexos.filter((a) => a.arquivo !== arquivo) },
    { esperadoEventoId: registro.meta.ultimo_evento_id, motivo: `Anexo removido: ${anexo.nome_original}` },
  )
}

export async function lerAnexo(base: BaseDados, numero: string, arquivo: string): Promise<Uint8Array | null> {
  return base.adapter.lerBytes(`${pastaAnexos(numero)}/${arquivo}`)
}

/* ================================================================== reservas */

export interface NovaReserva {
  os_numero: string
  veiculo_reserva_placa: string | null
  placa_externa: string | null
  modelo: string
  status: 'aguardando' | 'ativa'
  data_entrega: string | null
}

function verificarReservaLivre(base: BaseDados, placa: string | null, exceto?: string): void {
  if (!placa) return
  const emUso = [...base.reservas.values()].find(
    (r) => r.dados.status === 'ativa' && r.dados.veiculo_reserva_placa === placa && r.dados.numero !== exceto,
  )
  if (emUso) throw new ErroValidacao(`${placa} já está emprestado na ${emUso.dados.numero}`, { veiculo_reserva_placa: 'Veículo já em uso como reserva' })
}

export async function criarReserva(base: BaseDados, nova: NovaReserva): Promise<string> {
  const os = base.ordens.get(nova.os_numero)
  if (!os) throw new Error('OS não encontrada')
  if (nova.veiculo_reserva_placa === os.dados.veiculo_placa) {
    throw new ErroValidacao('O veículo reserva não pode ser o próprio veículo em manutenção', { veiculo_reserva_placa: 'Escolha outro veículo' })
  }
  if (nova.status === 'ativa') verificarReservaLivre(base, nova.veiculo_reserva_placa)
  const numero = await base.proximoNumero('RES')
  const modeloDaFrota = nova.veiculo_reserva_placa ? nomeModelo(base, nova.veiculo_reserva_placa) : ''
  const reserva: Reserva = {
    numero,
    os_numero: nova.os_numero,
    veiculo_reserva_placa: nova.veiculo_reserva_placa,
    placa_externa: nova.placa_externa,
    modelo: modeloDaFrota || nova.modelo,
    status: nova.status,
    data_entrega: nova.status === 'ativa' ? nova.data_entrega : null,
    data_devolucao: null,
    pacote_id: os.dados.pacote_id,
  }
  await base.registrar('reservas', numero, 'criada', reserva, { esperadoEventoId: null, motivo: `Reserva para ${nova.os_numero}` })
  const osAtual = base.ordens.get(nova.os_numero)
  if (osAtual) await base.registrarNota('manutencao', nova.os_numero, 'reserva_vinculada', `Reserva ${numero} vinculada`)
  return numero
}

function nomeModelo(base: BaseDados, placa: string): string {
  const v = base.veiculos.get(placa)
  if (!v?.dados.modelo_id) return ''
  return base.cadastros.modelos.itens.find((m) => m.id === v.dados.modelo_id)?.nome ?? ''
}

export async function entregarReserva(
  base: BaseDados,
  numero: string,
  dados: { veiculo_reserva_placa: string | null; placa_externa: string | null; modelo: string; data_entrega: string },
): Promise<void> {
  const r = base.reservas.get(numero)
  if (!r) throw new Error('Reserva não encontrada')
  verificarReservaLivre(base, dados.veiculo_reserva_placa, numero)
  const modelo = dados.veiculo_reserva_placa ? nomeModelo(base, dados.veiculo_reserva_placa) || dados.modelo : dados.modelo
  await base.registrar('reservas', numero, 'entregue', { ...r.dados, ...dados, modelo, status: 'ativa' }, {
    esperadoEventoId: r.meta.ultimo_evento_id,
    motivo: 'Reserva entregue',
  })
}

export async function devolverReserva(base: BaseDados, numero: string, dataDevolucao: string): Promise<void> {
  const r = base.reservas.get(numero)
  if (!r) throw new Error('Reserva não encontrada')
  if (r.dados.status !== 'ativa') throw new Error('Só reservas ativas podem ser devolvidas')
  await base.registrar('reservas', numero, 'devolvida', { ...r.dados, status: 'encerrada', data_devolucao: dataDevolucao }, {
    esperadoEventoId: r.meta.ultimo_evento_id,
    motivo: 'Reserva devolvida',
  })
  if (base.ordens.has(r.dados.os_numero)) {
    await base.registrarNota('manutencao', r.dados.os_numero, 'reserva_encerrada', `Reserva ${numero} devolvida`)
  }
}

export async function cancelarReserva(base: BaseDados, numero: string, motivo: string): Promise<void> {
  const r = base.reservas.get(numero)
  if (!r) throw new Error('Reserva não encontrada')
  if (r.dados.status === 'encerrada') throw new Error('Reserva encerrada não pode ser cancelada')
  await base.registrar('reservas', numero, 'cancelada', { ...r.dados, status: 'cancelada' }, { esperadoEventoId: r.meta.ultimo_evento_id, motivo })
}
