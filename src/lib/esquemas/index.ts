import { z } from 'zod'

/* ---------------------------------------------------------------- básicos */

export const RE_PLACA = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/
export const RE_NUMERO_OS = /^MAN-\d{6}(-[A-Z])?$/
export const RE_NUMERO_RESERVA = /^RES-\d{6}(-[A-Z])?$/
export const RE_ID = /^[a-z0-9-]{3,64}$/

export const zPlaca = z.string().regex(RE_PLACA, 'Placa inválida (use ABC1D23)')
export const zId = z.string().regex(RE_ID, 'Identificador inválido')
export const zIsoDataHora = z.iso.datetime({ offset: true })
export const zData = z.iso.date()
export const zAutor = z.object({ id: z.string().min(1).max(64), nome: z.string().min(1).max(120) })
export type Autor = z.infer<typeof zAutor>

const zTextoCurto = z.string().trim().max(200)
const zTextoLongo = z.string().max(5000)
const zInteiroNaoNeg = z.number().int().min(0)

/* ---------------------------------------------------------------- cadastros */

export const TIPOS_CADASTRO = [
  'locadoras',
  'oficinas',
  'gerencias',
  'pessoas',
  'bases',
  'regionais',
  'pacotes',
  'projetos',
  'categorias',
  'combustiveis',
  'modelos',
  'tipos-cartao',
] as const
export type TipoCadastro = (typeof TIPOS_CADASTRO)[number]

export const NOMES_CADASTRO: Record<TipoCadastro, string> = {
  locadoras: 'Locadoras',
  oficinas: 'Oficinas',
  gerencias: 'Gerências',
  pessoas: 'Pessoas',
  bases: 'Bases',
  regionais: 'Regionais',
  pacotes: 'Pacotes',
  projetos: 'Projetos',
  categorias: 'Categorias',
  combustiveis: 'Combustíveis',
  modelos: 'Modelos',
  'tipos-cartao': 'Tipos de cartão',
}

export const zItemCadastro = z.object({
  id: zId,
  nome: z.string().trim().min(1, 'Informe o nome').max(120),
  ativo: z.boolean(),
  // campos extras (opcionais por tipo)
  cnpj: zTextoCurto.optional(),
  contato_nome: zTextoCurto.optional(),
  contato_email: z.union([z.email(), z.literal('')]).optional(),
  contato_telefone: zTextoCurto.optional(),
  cidade: zTextoCurto.optional(),
  telefone: zTextoCurto.optional(),
  email: z.union([z.email(), z.literal('')]).optional(),
  uf: z.string().max(2).optional(),
  codigo: zTextoCurto.optional(),
  intervalo_preventiva_km: z.number().int().min(1000).max(100000).optional(),
  cor_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  descricao: zTextoCurto.optional(),
})
export type ItemCadastro = z.infer<typeof zItemCadastro>

export const zArquivoCadastro = z.object({
  tipo: z.string(),
  versao: z.number().int().min(0),
  atualizado_em: zIsoDataHora.nullable(),
  itens: z.array(zItemCadastro),
})
export type ArquivoCadastro = z.infer<typeof zArquivoCadastro>

export const zAlias = z.object({ cadastro: z.string(), valor_original: z.string(), id_destino: zId })
export type Alias = z.infer<typeof zAlias>

/* ---------------------------------------------------------------- usuários */

export const PERFIS = ['admin', 'gestor_frota', 'fiscal', 'gerente', 'leitura'] as const
export type Perfil = (typeof PERFIS)[number]
export const NOMES_PERFIL: Record<Perfil, string> = {
  admin: 'Administrador',
  gestor_frota: 'Gestor de frota',
  fiscal: 'Fiscal',
  gerente: 'Gerente',
  leitura: 'Somente leitura',
}

export const zUsuario = z.object({
  id: zId,
  nome: z.string().trim().min(2).max(120),
  perfil: z.enum(PERFIS),
  gerencia_ids: z.array(zId),
  ativo: z.boolean(),
})
export type Usuario = z.infer<typeof zUsuario>

export const zArquivoUsuarios = z.object({
  versao: z.number().int().min(0),
  atualizado_em: zIsoDataHora.nullable(),
  itens: z.array(zUsuario),
})

/* ---------------------------------------------------------------- configurações */

export const zConfiguracoes = z.object({
  sla_horas_atencao: z.number().int().min(1).max(720),
  sla_horas_vencido: z.number().int().min(1).max(720),
  sla_modo: z.enum(['corridas', 'uteis']),
  preventiva_margem_atencao_km: z.number().int().min(0).max(10000),
  troca_dias_proximo: z.number().int().min(1).max(3650),
  troca_dias_necessaria: z.number().int().min(1).max(3650),
  telemetria_dias_sem_report_alerta: z.number().int().min(1).max(60),
  reserva_horas_sem_reserva_alerta: z.number().int().min(1).max(720),
  /** diferença de KM (correção manual × rastreador, ou queda do odômetro) que vira alerta */
  km_limite_divergencia: z.number().int().min(10).max(100000).default(500),
})
export type Configuracoes = z.infer<typeof zConfiguracoes>

export const CONFIGURACOES_PADRAO: Configuracoes = {
  sla_horas_atencao: 72,
  sla_horas_vencido: 96,
  sla_modo: 'corridas',
  preventiva_margem_atencao_km: 1000,
  troca_dias_proximo: 600,
  troca_dias_necessaria: 730,
  telemetria_dias_sem_report_alerta: 3,
  reserva_horas_sem_reserva_alerta: 24,
  km_limite_divergencia: 500,
}

/* ---------------------------------------------------------------- veículo */

export const STATUS_VEICULO = [
  'ativo',
  'ativo_coletivo',
  'em_manutencao',
  'reserva',
  'em_desmobilizacao',
  'desmobilizado',
] as const
export type StatusVeiculo = (typeof STATUS_VEICULO)[number]
export const NOMES_STATUS_VEICULO: Record<StatusVeiculo, string> = {
  ativo: 'Ativo',
  ativo_coletivo: 'Ativo coletivo',
  em_manutencao: 'Em manutenção',
  reserva: 'Reserva',
  em_desmobilizacao: 'Em desmobilização',
  desmobilizado: 'Desmobilizado',
}

export const zVeiculo = z
  .object({
    placa: zPlaca,
    status: z.enum(STATUS_VEICULO),
    projeto_id: zId.nullable(),
    locadora_id: zId.nullable(),
    gerencia_id: zId.nullable(),
    gerente_geral_id: zId.nullable(),
    gerente_direto_id: zId.nullable(),
    responsavel_direto_id: zId.nullable(),
    fiscal_usuario_id: zId.nullable(),
    categoria_id: zId.nullable(),
    combustivel_id: zId.nullable(),
    modelo_id: zId.nullable(),
    tipo_cartao_id: zId.nullable(),
    regional_id: zId.nullable(),
    atende_todas_regionais: z.boolean(),
    pacote_ids: z.array(zId),
    base_id: zId.nullable(),
    data_mobilizacao: zData.nullable(),
    data_desmobilizacao: zData.nullable(),
    km_ultima_preventiva: zInteiroNaoNeg.nullable(),
    data_ultima_preventiva: zData.nullable(),
    contrato_locadora_numero: zTextoCurto.nullable(),
    valor_mensal_centavos: zInteiroNaoNeg.nullable(),
    reserva_situacao: z.enum(['veiculo_temporario', 'reserva_indisponivel']).nullable(),
    observacoes: zTextoLongo,
    /** correção manual pontual do KM: vale até chegar leitura do rastreador mais nova que a data */
    km_correcao_valor: zInteiroNaoNeg.nullable().optional(),
    km_correcao_data: zData.nullable().optional(),
    /** rastreador descalibrado: diferença painel − rastreador somada a toda leitura (pode ser negativa) */
    km_ajuste_rastreador: z.number().int().min(-2_000_000).max(2_000_000).nullable().optional(),
    km_ajuste_desde: zData.nullable().optional(),
  })
  .refine((v) => (v.km_correcao_valor ?? null) === null || !!v.km_correcao_data, {
    message: 'A correção de KM precisa de data',
    path: ['km_correcao_data'],
  })
  .refine((v) => (v.km_ajuste_rastreador ?? null) === null || !!v.km_ajuste_desde, {
    message: 'O ajuste do rastreador precisa de data',
    path: ['km_ajuste_desde'],
  })
  .refine((v) => !v.data_desmobilizacao || !v.data_mobilizacao || v.data_desmobilizacao >= v.data_mobilizacao, {
    message: 'A desmobilização não pode ser antes da mobilização',
    path: ['data_desmobilizacao'],
  })
export type Veiculo = z.infer<typeof zVeiculo>

/* ---------------------------------------------------------------- ordem de serviço */

export const TIPOS_OS = ['preventiva', 'corretiva', 'preventiva_corretiva'] as const
export type TipoOS = (typeof TIPOS_OS)[number]
export const NOMES_TIPO_OS: Record<TipoOS, string> = {
  preventiva: 'Preventiva',
  corretiva: 'Corretiva',
  preventiva_corretiva: 'Preventiva e corretiva',
}

export const STATUS_OS = ['agendada', 'em_andamento', 'aguardando_peca', 'concluida', 'cancelada'] as const
export type StatusOS = (typeof STATUS_OS)[number]
export const NOMES_STATUS_OS: Record<StatusOS, string> = {
  agendada: 'Agendada',
  em_andamento: 'Em andamento',
  aguardando_peca: 'Aguardando peça',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}
export const STATUS_OS_ABERTA: readonly StatusOS[] = ['em_andamento', 'aguardando_peca']

export const zAnexo = z.object({
  arquivo: z.string().regex(/^[A-Za-z0-9_.-]+$/),
  nome_original: z.string().max(200),
  tipo: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  tamanho: z.number().int().min(1).max(10 * 1024 * 1024),
  enviado_em: zIsoDataHora,
  enviado_por: zAutor,
})
export type Anexo = z.infer<typeof zAnexo>

export const zOrdemServico = z
  .object({
    numero: z.string().regex(RE_NUMERO_OS),
    veiculo_placa: zPlaca,
    tipo: z.enum(TIPOS_OS),
    descricao: z.string().trim().min(5, 'Descreva o problema (mínimo 5 caracteres)').max(5000),
    pacote_id: zId.nullable(),
    oficina_id: zId.nullable(),
    status: z.enum(STATUS_OS),
    data_agendada: zIsoDataHora.nullable(),
    data_entrada: zIsoDataHora.nullable(),
    km_entrada: zInteiroNaoNeg.nullable(),
    data_saida: zIsoDataHora.nullable(),
    responsavel_acao: z.enum(['locadora', 'vale']).nullable(),
    custo_reembolsavel_centavos: zInteiroNaoNeg.nullable(),
    observacoes: zTextoLongo,
    fiscal_usuario_id: zId.nullable(),
    locadora_id: zId.nullable(),
    status_veiculo_anterior: z.enum(STATUS_VEICULO).nullable(),
    anexos: z.array(zAnexo),
    /** chave de origem quando veio da planilha (evita duplicar ao reimportar) */
    origem_importacao: z.string().max(200).nullable().optional(),
  })
  .refine((o) => o.status === 'agendada' || o.status === 'cancelada' || o.data_entrada !== null, {
    message: 'Informe a data de entrada na oficina',
    path: ['data_entrada'],
  })
  .refine((o) => o.status !== 'concluida' || o.data_saida !== null, {
    message: 'Informe a data de saída para concluir',
    path: ['data_saida'],
  })
  .refine((o) => !o.data_saida || !o.data_entrada || o.data_saida >= o.data_entrada, {
    message: 'A saída não pode ser antes da entrada',
    path: ['data_saida'],
  })
export type OrdemServico = z.infer<typeof zOrdemServico>

/* ---------------------------------------------------------------- reserva */

export const STATUS_RESERVA = ['aguardando', 'ativa', 'encerrada', 'cancelada'] as const
export type StatusReserva = (typeof STATUS_RESERVA)[number]
export const NOMES_STATUS_RESERVA: Record<StatusReserva, string> = {
  aguardando: 'Aguardando',
  ativa: 'Ativa',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
}

export const zReserva = z
  .object({
    numero: z.string().regex(RE_NUMERO_RESERVA),
    os_numero: z.string().regex(RE_NUMERO_OS),
    veiculo_reserva_placa: zPlaca.nullable(),
    placa_externa: zPlaca.nullable(),
    modelo: zTextoCurto,
    status: z.enum(STATUS_RESERVA),
    data_entrega: zIsoDataHora.nullable(),
    data_devolucao: zIsoDataHora.nullable(),
    pacote_id: zId.nullable(),
    origem_importacao: z.string().max(200).nullable().optional(),
  })
  .refine((r) => r.status === 'aguardando' || r.status === 'cancelada' || (r.veiculo_reserva_placa === null) !== (r.placa_externa === null), {
    message: 'Informe a placa do veículo reserva (da frota ou externa)',
    path: ['veiculo_reserva_placa'],
  })
  .refine((r) => r.status !== 'ativa' || r.data_entrega !== null, { message: 'Informe a data de entrega', path: ['data_entrega'] })
  .refine((r) => r.status !== 'encerrada' || r.data_devolucao !== null, {
    message: 'Informe a data de devolução',
    path: ['data_devolucao'],
  })
  .refine((r) => !r.data_devolucao || !r.data_entrega || r.data_devolucao >= r.data_entrega, {
    message: 'A devolução não pode ser antes da entrega',
    path: ['data_devolucao'],
  })
export type Reserva = z.infer<typeof zReserva>

/* ---------------------------------------------------------------- telemetria */

export const zLinhaTelemetria = z.object({
  placa: zPlaca,
  data: zData,
  km_percorridos: zInteiroNaoNeg,
  odometro_inicial: zInteiroNaoNeg.nullable(),
  odometro_final: zInteiroNaoNeg.nullable(),
  segundos_conducao: zInteiroNaoNeg.nullable(),
  segundos_parado: zInteiroNaoNeg.nullable(),
  segundos_parado_motor_ligado: zInteiroNaoNeg.nullable(),
  importacao_id: z.string().max(80),
})
export type LinhaTelemetria = z.infer<typeof zLinhaTelemetria>

export const zArquivoTelemetria = z.object({
  mes: z.string().regex(/^\d{4}-\d{2}$/),
  linhas: z.array(zLinhaTelemetria),
})

/* ---------------------------------------------------------------- histórico */

export const ENTIDADES = ['inventario', 'manutencao', 'reservas'] as const
export type Entidade = (typeof ENTIDADES)[number]

export const ACOES: Record<Entidade, readonly string[]> = {
  inventario: ['criado', 'alterado', 'status_alterado', 'fiscal_alterado', 'preventiva_registrada', 'km_corrigido', 'km_correcao_removida', 'km_ajuste_rastreador', 'km_ajuste_removido', 'desmobilizado', 'reativado', 'importado', 'resolucao_conflito'],
  manutencao: ['criada', 'alterada', 'status_alterado', 'comentario', 'anexo_adicionado', 'anexo_removido', 'reserva_vinculada', 'reserva_encerrada', 'cancelada', 'importada', 'resolucao_conflito'],
  reservas: ['criada', 'entregue', 'devolvida', 'alterada', 'cancelada', 'importada', 'resolucao_conflito'],
}

export const zEvento = z.object({
  id: z.uuid(),
  versao_schema: z.literal(1),
  entidade: z.string(),
  registro_id: z.string().min(1).max(64),
  acao: z.string().min(1).max(40),
  em: zIsoDataHora,
  por: zAutor,
  antes: z.record(z.string(), z.unknown()).nullable(),
  depois: z.record(z.string(), z.unknown()).nullable(),
  motivo: z.string().max(1000),
  app_versao: z.string().max(20),
})
export type Evento = z.infer<typeof zEvento>

export const zAtual = z.object({
  registro_id: z.string(),
  versao: z.number().int().min(0),
  ultimo_evento_id: z.string(),
  atualizado_em: zIsoDataHora,
  atualizado_por: zAutor,
  dados: z.record(z.string(), z.unknown()),
})
export type Atual = z.infer<typeof zAtual>

export const zPonteiroDiario = z.object({
  evento_id: z.string(),
  entidade: z.string(),
  registro_id: z.string(),
  em: zIsoDataHora,
})

export const zManifesto = z.object({
  id_base: z.string(),
  versao_schema: z.number().int().min(1),
  criada_em: zIsoDataHora,
  nome: z.string(),
})
export type Manifesto = z.infer<typeof zManifesto>
export const VERSAO_SCHEMA = 1
export const APP_VERSAO = '1.0.0'

export const zTrava = z.object({ por: zAutor, em: zIsoDataHora, expira_em: zIsoDataHora })
export type Trava = z.infer<typeof zTrava>
