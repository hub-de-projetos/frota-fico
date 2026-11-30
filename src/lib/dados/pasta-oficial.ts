import type { StorageAdapter } from '../armazenamento/adapter'
import { BaseDados } from './base'

/** Única pasta de dados aceita pelo sistema (fica no SharePoint da gerência, sincronizada pelo OneDrive). */
export const NOME_PASTA_DADOS = 'FROTA-FICO-DADOS'

/** Arquivos que o Windows/OneDrive/macOS criam sozinhos e não contam como conteúdo. */
const ARQUIVOS_DE_SISTEMA = new Set(['desktop.ini', 'thumbs.db', '.ds_store'])

export function nomeDaPastaConfere(nome: string): boolean {
  return nome.trim().toUpperCase() === NOME_PASTA_DADOS
}

export function erroPastaErrada(nome: string): string {
  return `A pasta escolhida é “${nome}”. Escolha a pasta ${NOME_PASTA_DADOS}, sincronizada do SharePoint da gerência.`
}

export type SituacaoPasta = 'abrir' | 'preparar'

/**
 * Decide o que fazer com a pasta escolhida:
 * - nome diferente de FROTA-FICO-DADOS → erro;
 * - já tem a base do sistema → 'abrir';
 * - vazia → 'preparar' (cria a base uma única vez, após confirmação);
 * - tem outros arquivos → erro (não mistura a base com documentos).
 */
export async function avaliarPasta(adapter: StorageAdapter, nome: string): Promise<SituacaoPasta> {
  if (!nomeDaPastaConfere(nome)) throw new Error(erroPastaErrada(nome))
  if (await BaseDados.eBaseValida(adapter)) return 'abrir'
  const conteudo = await adapter.listar('')
  const relevantes = conteudo.filter((e) => !e.nome.startsWith('.') && !e.nome.startsWith('~$') && !ARQUIVOS_DE_SISTEMA.has(e.nome.toLowerCase()))
  if (relevantes.length > 0) {
    throw new Error(
      `A pasta ${NOME_PASTA_DADOS} tem arquivos que não são do sistema (${relevantes
        .slice(0, 3)
        .map((e) => e.nome)
        .join(', ')}${relevantes.length > 3 ? '…' : ''}). Ela precisa estar vazia na primeira vez ou conter a base do sistema.`,
    )
  }
  return 'preparar'
}
