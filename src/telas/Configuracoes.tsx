import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, FolderOpen, Plus, ShieldCheck, Upload, Wrench } from 'lucide-react'
import { Abas, Aviso, Badge, Botao, Caixa, Campo, Cartao, Modal, Pagina, Selecao, Vazio } from '../componentes/ui'
import { Tabela } from '../componentes/ui/tabela'
import { baixarArquivo } from '../componentes/dominio'
import { useSessao } from '../estado/sessao'
import { usePermissoes } from '../estado/derivados'
import { avisar } from '../estado/notificacoes'
import { mensagemDeErro } from '../lib/dados/base'
import { gerarBackupZip, restaurarBackup } from '../lib/dados/backup'
import { NOMES_PERFIL, PERFIS, type Configuracoes as Cfg, type Perfil, type Usuario } from '../lib/esquemas'
import { hojeBrasilia } from '../lib/regras/datas'
import { slug } from '../lib/regras/texto'

type Aba = 'parametros' | 'usuarios' | 'integridade' | 'backup' | 'privacidade' | 'pasta'

export default function Configuracoes() {
  const [params, setParams] = useSearchParams()
  const permissoes = usePermissoes()
  const aba = (params.get('aba') as Aba) || (permissoes.configuracoes ? 'parametros' : 'pasta')
  const abas: { id: Aba; rotulo: string }[] = [
    ...(permissoes.configuracoes
      ? ([
          { id: 'parametros', rotulo: 'Parâmetros' },
          { id: 'usuarios', rotulo: 'Usuários' },
          { id: 'integridade', rotulo: 'Integridade dos dados' },
          { id: 'backup', rotulo: 'Backup' },
        ] as const)
      : []),
    { id: 'pasta', rotulo: 'Pasta e acesso' },
    { id: 'privacidade', rotulo: 'Privacidade' },
  ]
  return (
    <Pagina titulo="Configurações">
      <Abas<Aba> ativa={aba} aoMudar={(a) => setParams({ aba: a }, { replace: true })} abas={abas} />
      {aba === 'parametros' && permissoes.configuracoes && <Parametros />}
      {aba === 'usuarios' && permissoes.configuracoes && <Usuarios />}
      {aba === 'integridade' && permissoes.configuracoes && <Integridade />}
      {aba === 'backup' && permissoes.configuracoes && <Backup />}
      {aba === 'pasta' && <Pasta />}
      {aba === 'privacidade' && <Privacidade />}
    </Pagina>
  )
}

function Parametros() {
  const base = useSessao((s) => s.base)
  const [f, setF] = useState<Cfg | null>(base?.config ?? null)
  const [ocupado, setOcupado] = useState(false)
  if (!base || !f) return null
  const num = (k: keyof Cfg, rotulo: string, ajuda: string) => (
    <Campo rotulo={rotulo} ajuda={ajuda} type="number" min={1} value={f[k] as number} onChange={(e) => setF({ ...f, [k]: Math.max(0, Math.round(Number(e.target.value))) })} />
  )
  return (
    <Cartao titulo="Regras do sistema">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {num('sla_horas_atencao', 'SLA: atenção a partir de (horas)', 'Planilha: 72h')}
        {num('sla_horas_vencido', 'SLA: vencido acima de (horas)', 'Planilha: 96h')}
        <Selecao
          rotulo="Contagem do SLA"
          value={f.sla_modo}
          onChange={(e) => setF({ ...f, sla_modo: e.target.value as Cfg['sla_modo'] })}
          opcoes={[
            { valor: 'corridas', rotulo: 'Horas corridas (como na planilha)' },
            { valor: 'uteis', rotulo: 'Só dias úteis (seg–sex)' },
          ]}
        />
        {num('preventiva_margem_atencao_km', 'Preventiva: avisar quantos km antes', 'Planilha: 1.000 km')}
        {num('troca_dias_proximo', 'Troca: "próximo" a partir de (dias)', 'Planilha: 600')}
        {num('troca_dias_necessaria', 'Troca: "necessária" a partir de (dias)', 'Planilha: 730')}
        {num('telemetria_dias_sem_report_alerta', 'Alerta de rastreador sem sinal (dias)', 'Padrão: 3')}
        {num('reserva_horas_sem_reserva_alerta', 'Alerta de OS sem reserva (horas)', 'Padrão: 24')}
        {num('km_limite_divergencia', 'KM: alertar diferença acima de (km)', 'Correção manual × Sitrack e queda do odômetro. Padrão: 500')}
      </div>
      <p className="mt-3 text-xs text-texto-2">O intervalo de preventiva de cada modelo fica em Cadastros → Modelos.</p>
      <div className="mt-4 flex justify-end">
        <Botao
          variante="primario"
          carregando={ocupado}
          onClick={async () => {
            if (f.sla_horas_atencao >= f.sla_horas_vencido) return avisar.erro('A atenção precisa ser menor que o vencido')
            if (f.troca_dias_proximo >= f.troca_dias_necessaria) return avisar.erro('"Próximo" precisa ser menor que "necessária"')
            setOcupado(true)
            try {
              await base.salvarConfiguracoes(f)
              avisar.sucesso('Parâmetros salvos')
            } catch (e) {
              avisar.erro(mensagemDeErro(e))
            } finally {
              setOcupado(false)
            }
          }}
        >
          Salvar
        </Botao>
      </div>
    </Cartao>
  )
}

function Usuarios() {
  const base = useSessao((s) => s.base)
  useSessao((s) => s.versao)
  const [editando, setEditando] = useState<Usuario | null>(null)
  if (!base) return null
  const carteira = (id: string) => [...base.veiculos.values()].filter((v) => v.dados.fiscal_usuario_id === id && v.dados.status !== 'desmobilizado').length
  return (
    <Cartao
      titulo="Usuários do sistema"
      acoes={
        <Botao variante="primario" icone={<Plus className="size-4" aria-hidden />} onClick={() => setEditando({ id: '', nome: '', perfil: 'fiscal', gerencia_ids: [], ativo: true })}>
          Novo usuário
        </Botao>
      }
    >
      <Aviso>O perfil controla só o que aparece na tela e identifica o autor no histórico. Quem realmente pode alterar os dados é definido pela permissão da pasta no OneDrive/SharePoint.</Aviso>
      <div className="mt-4">
        <Tabela
          legenda="Usuários"
          linhas={base.usuarios}
          chave={(u) => u.id}
          aoClicar={setEditando}
          ordemInicial={{ coluna: 'nome', direcao: 'asc' }}
          colunas={[
            { id: 'nome', titulo: 'Nome', valor: (u) => u.nome, noCartao: true },
            { id: 'perfil', titulo: 'Perfil', valor: (u) => NOMES_PERFIL[u.perfil], noCartao: true },
            { id: 'carteira', titulo: 'Veículos como fiscal', valor: (u) => carteira(u.id), alinhar: 'direita' },
            { id: 'ger', titulo: 'Gerências', valor: (u) => u.gerencia_ids.map((g) => base.cadastros.gerencias.itens.find((x) => x.id === g)?.nome ?? g).join(', ') || null },
            { id: 'ativo', titulo: 'Situação', valor: (u) => (u.ativo ? 1 : 0), render: (u) => (u.ativo ? <Badge tom="ok">Ativo</Badge> : <Badge>Inativo</Badge>) },
          ]}
        />
      </div>
      {editando && <ModalUsuario usuario={editando} aoFechar={() => setEditando(null)} />}
    </Cartao>
  )
}

function ModalUsuario({ usuario, aoFechar }: { usuario: Usuario; aoFechar: () => void }) {
  const base = useSessao((s) => s.base)
  const eu = useSessao((s) => s.usuario)
  const [f, setF] = useState(usuario)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  if (!base) return null
  const salvar = async () => {
    const nome = f.nome.trim()
    if (nome.length < 2) return setErro('Informe o nome')
    if (usuario.id === eu?.id && (f.perfil !== 'admin' || !f.ativo) && base.usuarios.filter((u) => u.perfil === 'admin' && u.ativo).length <= 1) {
      return setErro('Deve existir pelo menos um administrador ativo')
    }
    let id = f.id
    if (!id) {
      id = `u-${slug(nome)}`.slice(0, 60)
      let n = 2
      while (base.usuarios.some((u) => u.id === id)) id = `u-${slug(nome)}-${n++}`.slice(0, 64)
    }
    const lista = f.id ? base.usuarios.map((u) => (u.id === f.id ? { ...f, nome } : u)) : [...base.usuarios, { ...f, id, nome }]
    setOcupado(true)
    try {
      await base.salvarUsuarios(lista, f.id ? `Usuário alterado: ${nome}` : `Usuário criado: ${nome}`)
      avisar.sucesso('Usuário salvo')
      aoFechar()
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      setOcupado(false)
    }
  }
  return (
    <Modal
      aberto
      aoFechar={aoFechar}
      titulo={usuario.id ? `Editar ${usuario.nome}` : 'Novo usuário'}
      largura="sm"
      rodape={
        <>
          <Botao onClick={aoFechar}>Cancelar</Botao>
          <Botao variante="primario" carregando={ocupado} onClick={() => void salvar()}>
            Salvar
          </Botao>
        </>
      }
    >
      <div className="space-y-3">
        {erro && <Aviso tom="perigo">{erro}</Aviso>}
        <Campo rotulo="Nome" obrigatorio value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus />
        <Selecao rotulo="Perfil" value={f.perfil} onChange={(e) => setF({ ...f, perfil: e.target.value as Perfil })} opcoes={PERFIS.map((p) => ({ valor: p, rotulo: NOMES_PERFIL[p] }))} />
        {f.perfil === 'gerente' && (
          <fieldset>
            <legend className="mb-1 text-[13px] font-medium">Gerências que pode ver</legend>
            {base.cadastros.gerencias.itens.map((g) => (
              <Caixa key={g.id} rotulo={g.nome} checked={f.gerencia_ids.includes(g.id)} onChange={(e) => setF({ ...f, gerencia_ids: e.target.checked ? [...f.gerencia_ids, g.id] : f.gerencia_ids.filter((x) => x !== g.id) })} />
            ))}
          </fieldset>
        )}
        <Caixa rotulo="Ativo" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} />
      </div>
    </Modal>
  )
}

function Integridade() {
  const base = useSessao((s) => s.base)
  useSessao((s) => s.versao)
  const [progresso, setProgresso] = useState<string | null>(null)
  if (!base) return null
  const rodar = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      avisar.erro(mensagemDeErro(e))
    } finally {
      setProgresso(null)
    }
  }
  const NOMES: Record<string, string> = {
    arquivo_invalido: 'Arquivo inválido',
    copia_conflito: 'Cópia de conflito (OneDrive)',
    divergencia: 'Divergência corrigida',
    trava_vencida: 'Trava de edição vencida',
    numero_duplicado: 'Número duplicado',
    sem_atual: 'Item sem atual.json',
  }
  return (
    <div className="space-y-4">
      <Cartao
        titulo="Problemas encontrados"
        acoes={
          <>
            <Botao onClick={() => void rodar(async () => { await base.verificarIntegridadeCompleta((f, t, e) => setProgresso(`${e} ${f}/${t}`)); avisar.info(`Verificação concluída: ${base.problemas.length} problema(s)`) })}>
              Verificar toda a pasta
            </Botao>
            <Botao onClick={() => void rodar(async () => { const n = await base.removerTravasVencidas(); avisar.sucesso(`${n} trava(s) removida(s)`) })}>Limpar travas vencidas</Botao>
            <Botao
              variante="primario"
              icone={<Wrench className="size-4" aria-hidden />}
              onClick={() =>
                void rodar(async () => {
                  const r = await base.reconstruirTudo((f, t, e) => setProgresso(`${e} ${f}/${t}`))
                  avisar.sucesso(`Índices reconstruídos: ${r.itens} itens, ${r.divergencias.length} divergência(s) corrigida(s)`)
                })
              }
            >
              Reconstruir índices
            </Botao>
          </>
        }
      >
        {progresso && <p className="mb-3 text-sm" role="status">{progresso}</p>}
        <p className="mb-3 text-sm text-texto-2">“Reconstruir índices” refaz o estado de cada item somando os arquivos do histórico. Use se algo parecer errado ou depois de restaurar arquivos manualmente.</p>
        {base.problemas.length === 0 ? (
          <Vazio titulo="Nenhum problema encontrado" icone={<ShieldCheck className="size-8" />} />
        ) : (
          <Tabela
            legenda="Problemas de integridade"
            linhas={base.problemas}
            chave={(p) => `${p.tipo}|${p.caminho}`}
            colunas={[
              { id: 'tipo', titulo: 'Tipo', valor: (p) => NOMES[p.tipo] ?? p.tipo, noCartao: true },
              { quebrar: true, id: 'caminho', titulo: 'Arquivo', valor: (p) => p.caminho, render: (p) => <code className="break-all text-xs">{p.caminho}</code>, noCartao: true },
              { quebrar: true, id: 'detalhe', titulo: 'Detalhe', valor: (p) => p.detalhe, noCartao: true },
            ]}
          />
        )}
      </Cartao>
    </div>
  )
}

function Backup() {
  const base = useSessao((s) => s.base)
  const entrada = useRef<HTMLInputElement>(null)
  const [ocupado, setOcupado] = useState(false)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [confirmacao, setConfirmacao] = useState('')
  if (!base) return null
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Cartao titulo="Exportar backup">
        <p className="mb-3 text-sm text-texto-2">Um backup é feito automaticamente na primeira abertura de cada dia em <code>backups/</code> (os 30 mais recentes ficam guardados). Anexos não entram no ZIP.</p>
        <Botao
          variante="primario"
          icone={<Download className="size-4" aria-hidden />}
          carregando={ocupado}
          onClick={async () => {
            setOcupado(true)
            try {
              baixarArquivo(await gerarBackupZip(base.adapter), `frota-fico-backup-${hojeBrasilia()}.zip`, 'application/zip')
            } catch (e) {
              avisar.erro(mensagemDeErro(e))
            } finally {
              setOcupado(false)
            }
          }}
        >
          Baixar backup completo (.zip)
        </Botao>
      </Cartao>
      <Cartao titulo="Restaurar backup">
        <Aviso tom="alerta">Sobrescreve os arquivos atuais com os do backup. Antes, um backup do estado atual é salvo em <code>backups/</code>. Itens criados depois do backup não são apagados.</Aviso>
        <div className="mt-3 space-y-3">
          <Botao icone={<Upload className="size-4" aria-hidden />} onClick={() => entrada.current?.click()}>
            {arquivo ? arquivo.name : 'Escolher arquivo .zip'}
          </Botao>
          <input ref={entrada} type="file" accept=".zip" className="hidden" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
          {arquivo && (
            <>
              <Campo rotulo='Digite RESTAURAR para confirmar' value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
              <Botao
                variante="perigo"
                disabled={confirmacao !== 'RESTAURAR'}
                carregando={ocupado}
                onClick={async () => {
                  setOcupado(true)
                  try {
                    const r = await restaurarBackup(base.adapter, new Uint8Array(await arquivo.arrayBuffer()))
                    await base.reconstruirTudo()
                    await base.publicarCargaEmLote(`Backup restaurado: ${arquivo.name}`)
                    avisar.sucesso(`${r.arquivos} arquivo(s) restaurado(s). Backup anterior: ${r.backupAnterior}`)
                    setArquivo(null)
                    setConfirmacao('')
                  } catch (e) {
                    avisar.erro(mensagemDeErro(e))
                  } finally {
                    setOcupado(false)
                  }
                }}
              >
                Restaurar
              </Botao>
            </>
          )}
        </div>
      </Cartao>
    </div>
  )
}

function Pasta() {
  const nome = useSessao((s) => s.nomePasta)
  const modo = useSessao((s) => s.modo)
  const base = useSessao((s) => s.base)
  const sair = useSessao((s) => s.sairDaPasta)
  return (
    <Cartao titulo="Pasta de dados e controle de acesso">
      <dl className="mb-4 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-texto-2">Pasta</dt>
          <dd className="font-medium">{nome}</dd>
        </div>
        <div>
          <dt className="text-xs text-texto-2">Modo</dt>
          <dd className="font-medium">{modo === 'pasta' ? (base?.somenteLeitura ? 'Somente leitura' : 'Leitura e gravação') : modo === 'demonstracao' ? 'Demonstração' : 'Consulta de backup'}</dd>
        </div>
        <div>
          <dt className="text-xs text-texto-2">Base</dt>
          <dd className="font-medium">{base?.manifesto?.nome}</dd>
        </div>
      </dl>
      <div className="space-y-2 text-sm">
        <p><strong>Como funciona o acesso:</strong> o sistema não tem login com senha porque não tem servidor. Quem abre a pasta pelo OneDrive/SharePoint consegue usar o sistema.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Quem só deve consultar: dê permissão de <strong>leitura</strong> na pasta. O sistema detecta e entra em modo consulta.</li>
          <li>Quem edita: dê permissão de <strong>edição</strong> na pasta.</li>
          <li>Guarde a pasta no OneDrive/SharePoint da empresa, nunca em pendrive, e-mail ou drive pessoal.</li>
        </ul>
      </div>
      <Botao className="mt-4" icone={<FolderOpen className="size-4" aria-hidden />} onClick={() => void sair()}>
        Desconectar e escolher outra pasta
      </Botao>
    </Cartao>
  )
}

function Privacidade() {
  return (
    <Cartao titulo="Privacidade (LGPD)">
      <div className="space-y-2 text-sm">
        <p><strong>Finalidade:</strong> controlar a frota alugada (inventário, manutenção, reservas e quilometragem) da Implantação FICO.</p>
        <p><strong>Dados pessoais tratados:</strong> apenas o nome dos gestores, fiscais e responsáveis pelos veículos e, opcionalmente, o e-mail corporativo. Não são coletados CPF, telefone pessoal ou endereço.</p>
        <p><strong>Onde ficam:</strong> só na pasta de dados da empresa. O site no GitHub contém apenas o programa e não recebe nenhum dado.</p>
        <p><strong>Senhas de cartão:</strong> não são armazenadas. A coluna de senha da planilha antiga é descartada na importação.</p>
        <p><strong>Remoção:</strong> para retirar uma pessoa, um administrador renomeia o cadastro em Cadastros → Pessoas para “Pessoa removida” e desativa. O histórico registra a alteração.</p>
      </div>
    </Cartao>
  )
}
