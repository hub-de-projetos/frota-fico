import { useEffect, useRef, useState } from 'react'
import { FolderOpen, FileArchive, PlayCircle, ShieldCheck, UserRound } from 'lucide-react'
import { suportaPasta, useSessao } from '../estado/sessao'
import { Aviso, Botao, Campo, CaixaErro, cx } from '../componentes/ui'
import { LogoSistema } from '../componentes/dominio'
import { NOMES_PERFIL, type Usuario } from '../lib/esquemas'
import { mensagemDeErro } from '../lib/dados/base'
import { slug } from '../lib/regras/texto'
import { NOME_PASTA_DADOS } from '../lib/dados/pasta-oficial'

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative grid min-h-full place-items-center overflow-hidden bg-[var(--fico-blue-950)] px-4 py-10">
      {/* trilhos decorativos */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.07]" aria-hidden>
        <defs>
          <pattern id="trilhos" width="80" height="80" patternUnits="userSpaceOnUse" patternTransform="rotate(-20)">
            <path d="M0 30h80M0 50h80" stroke="#fff" strokeWidth="2" />
            <path d="M10 22v36M50 22v36" stroke="#fff" strokeWidth="6" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#trilhos)" />
      </svg>
      <div className="relative w-full max-w-lg overflow-hidden rounded-modal bg-superficie shadow-2xl">
        <div className="h-1 bg-[#D93A2B]" aria-hidden />
        <div className="p-6 sm:p-8">{children}</div>
      </div>
    </div>
  )
}

export function TelaConectar() {
  const { conectarPasta, reconectarPastaSalva, abrirDemonstracao, abrirBackupConsulta, retomarSessao, confirmarPreparo, cancelarPreparo, pastaParaPreparar, carregando, progresso, erro } = useSessao()
  const [tentouSalva, setTentouSalva] = useState(false)
  const [retomando, setRetomando] = useState(true)

  useEffect(() => {
    let vivo = true
    void retomarSessao().finally(() => vivo && setRetomando(false))
    return () => {
      vivo = false
    }
    // só ao abrir a página
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const arquivoRef = useRef<HTMLInputElement>(null)
  const podeEditar = suportaPasta()

  useEffect(() => {
    document.title = 'Conectar · Gestão de Frota FICO'
  }, [])

  return (
    <Moldura>
      <div className="mb-6 flex items-center gap-3">
        <LogoSistema className="size-12" />
        <div>
          <h1 className="text-xl font-semibold">Gestão de Frota</h1>
          <p className="text-sm text-texto-2">Implantação FICO · Inventário, manutenção e reservas</p>
        </div>
      </div>
      <img src={`${import.meta.env.BASE_URL}logo-fico.png`} alt="Implantação FICO — Ferrovia de Integração Centro-Oeste" className="mb-6 h-14 w-auto dark:rounded dark:bg-white dark:p-1" />

      <div className="mb-5 space-y-1 text-sm text-texto-2">
        <p>Os dados ficam numa pasta da empresa (OneDrive ou SharePoint), não neste site.</p>
        <p>Cada alteração gera um arquivo de histórico com quem fez, quando e o que mudou.</p>
      </div>

      {!podeEditar && (
        <div className="mb-4">
          <Aviso tom="alerta">Para editar use <strong>Chrome ou Edge no computador</strong>. Neste navegador você pode abrir um backup só para consulta.</Aviso>
        </div>
      )}
      {erro && (
        <div className="mb-4">
          <CaixaErro texto={erro} />
        </div>
      )}
      {carregando || retomando ? (
        <div className="flex items-center gap-3 rounded-cartao bg-superficie-2 p-4 text-sm" role="status">
          <span className="size-4 animate-spin rounded-full border-2 border-primaria border-t-transparent" aria-hidden />
          {progresso || 'Carregando…'}
        </div>
      ) : pastaParaPreparar ? (
        <div className="space-y-3" role="alertdialog" aria-labelledby="preparar-titulo" aria-describedby="preparar-texto">
          <h2 id="preparar-titulo" className="text-base font-semibold">Preparar a pasta {NOME_PASTA_DADOS}?</h2>
          <div id="preparar-texto" className="space-y-2 text-sm text-texto-2">
            <p>A pasta está vazia. O sistema vai criar nela a estrutura de dados (inventário, manutenções, reservas, histórico e backups).</p>
            <p>
              Isso é feito <strong className="text-texto">uma única vez</strong>. Confira se é a pasta sincronizada do SharePoint da gerência, e não uma cópia no seu computador.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Botao variante="primario" onClick={() => void confirmarPreparo()}>
              Preparar pasta
            </Botao>
            <Botao onClick={cancelarPreparo}>Cancelar</Botao>
          </div>
        </div>
      ) : (
        <div className="grid gap-2">
          {podeEditar && (
            <>
              <Botao
                variante="primario"
                icone={<FolderOpen className="size-4" aria-hidden />}
                onClick={async () => {
                  if (!tentouSalva) {
                    setTentouSalva(true)
                    if (await reconectarPastaSalva()) return
                  }
                  await conectarPasta()
                }}
              >
                Conectar à pasta {NOME_PASTA_DADOS}
              </Botao>
              <p className="mb-2 text-xs text-texto-2">
                Pasta do SharePoint da gerência, sincronizada no seu computador (no SharePoint: <strong>Sincronizar</strong>). Outras pastas não são aceitas.
              </p>
            </>
          )}
          <Botao icone={<FileArchive className="size-4" aria-hidden />} onClick={() => arquivoRef.current?.click()}>
            Abrir backup para consulta (.zip)
          </Botao>
          <input
            ref={arquivoRef}
            type="file"
            accept=".zip"
            className="hidden"
            aria-label="Arquivo de backup (.zip)"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void abrirBackupConsulta(f)
              e.target.value = ''
            }}
          />
          {podeEditar || 'storage' in navigator ? (
            <Botao variante="fantasma" icone={<PlayCircle className="size-4" aria-hidden />} onClick={abrirDemonstracao}>
              Modo demonstração (dados fictícios)
            </Botao>
          ) : null}
        </div>
      )}
      <p className="mt-6 flex items-start gap-2 text-xs text-texto-2">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        Quem pode ver ou alterar os dados é definido pela permissão da pasta no OneDrive/SharePoint.
      </p>
    </Moldura>
  )
}

export function TelaQuemEVoce() {
  const base = useSessao((s) => s.base)
  const escolher = useSessao((s) => s.escolherUsuario)
  const sair = useSessao((s) => s.sairDaPasta)
  const [nome, setNome] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  if (!base) return null
  const ativos = base.usuarios.filter((u) => u.ativo).sort((a, b) => a.nome.localeCompare(b.nome))
  const primeiro = ativos.length === 0

  const criarPrimeiro = async () => {
    const limpo = nome.trim()
    if (limpo.length < 2) {
      setErro('Informe seu nome')
      return
    }
    setSalvando(true)
    try {
      const usuario: Usuario = { id: `u-${slug(limpo)}`.slice(0, 64), nome: limpo, perfil: 'admin', gerencia_ids: [], ativo: true }
      base.definirAutor({ id: usuario.id, nome: usuario.nome })
      await base.salvarUsuarios([usuario], 'Primeiro administrador')
      escolher(usuario)
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Moldura>
      <h1 className="mb-1 text-xl font-semibold">Quem é você?</h1>
      <p className="mb-5 text-sm text-texto-2">
        Seu nome aparece no histórico de cada alteração. Pasta: <strong>{base.manifesto?.nome}</strong>
      </p>
      {primeiro ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void criarPrimeiro()
          }}
          className="space-y-3"
        >
          <Aviso>Base nova: você será o primeiro administrador.</Aviso>
          <Campo rotulo="Seu nome" value={nome} onChange={(e) => setNome(e.target.value)} erro={erro} obrigatorio autoFocus autoComplete="name" />
          <Botao type="submit" variante="primario" carregando={salvando} className="w-full">
            Continuar
          </Botao>
        </form>
      ) : (
        <ul className="grid gap-2" aria-label="Usuários">
          {ativos.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => escolher(u)}
                className={cx('flex min-h-12 w-full items-center gap-3 rounded-cartao border border-borda px-3 text-left hover:border-primaria hover:bg-primaria-suave')}
              >
                <span className="grid size-8 place-items-center rounded-full bg-primaria-suave text-primaria">
                  <UserRound className="size-4" aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-medium">{u.nome}</span>
                  <span className="block text-xs text-texto-2">{NOMES_PERFIL[u.perfil]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-texto-2">Seu nome não está na lista? Peça a um administrador para cadastrá-lo em Configurações → Usuários.</p>
      <Botao variante="fantasma" tamanho="sm" className="mt-3" onClick={() => void sair()}>
        Trocar de pasta
      </Botao>
    </Moldura>
  )
}
