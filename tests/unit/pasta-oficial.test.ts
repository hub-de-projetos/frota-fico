import { describe, expect, it } from 'vitest'
import { MemoriaAdapter } from '../../src/lib/armazenamento/memoria-adapter'
import { BaseDados } from '../../src/lib/dados/base'
import { avaliarPasta, nomeDaPastaConfere, NOME_PASTA_DADOS } from '../../src/lib/dados/pasta-oficial'
import type { EntradaPasta } from '../../src/lib/armazenamento/adapter'

/** Pasta real pode ter nomes que o sistema nunca grava (espaço, ~$): simula só a listagem. */
class PastaComArquivos extends MemoriaAdapter {
  constructor(private readonly nomes: string[]) {
    super()
  }
  override async listar(caminho: string): Promise<EntradaPasta[]> {
    return caminho === '' ? this.nomes.map((nome) => ({ nome, tipo: 'arquivo' }) as EntradaPasta) : super.listar(caminho)
  }
}

describe('pasta única de dados', () => {
  it('aceita só FROTA-FICO-DADOS (sem diferenciar maiúsculas e espaços nas pontas)', () => {
    expect(NOME_PASTA_DADOS).toBe('FROTA-FICO-DADOS')
    expect(nomeDaPastaConfere('FROTA-FICO-DADOS')).toBe(true)
    expect(nomeDaPastaConfere(' frota-fico-dados ')).toBe(true)
    expect(nomeDaPastaConfere('GFF')).toBe(false)
    expect(nomeDaPastaConfere('FROTA-FICO-DADOS (1)')).toBe(false)
  })

  it('recusa outra pasta com mensagem que diz qual escolher', async () => {
    await expect(avaliarPasta(new MemoriaAdapter(), 'GFF')).rejects.toThrow('Escolha a pasta FROTA-FICO-DADOS')
  })

  it('pasta vazia → preparar; ignora arquivos que o Windows/OneDrive criam sozinhos', async () => {
    expect(await avaliarPasta(new MemoriaAdapter(), NOME_PASTA_DADOS)).toBe('preparar')
    expect(await avaliarPasta(new PastaComArquivos(['desktop.ini', '.DS_Store', '~$temp.xlsx', 'Thumbs.db']), NOME_PASTA_DADOS)).toBe('preparar')
  })

  it('pasta com documentos que não são do sistema → erro (não mistura)', async () => {
    const adapter = new PastaComArquivos(['planilha antiga.xlsx', 'desktop.ini'])
    await expect(avaliarPasta(adapter, NOME_PASTA_DADOS)).rejects.toThrow('arquivos que não são do sistema (planilha antiga.xlsx)')
  })

  it('pasta já preparada → abrir', async () => {
    const adapter = new MemoriaAdapter()
    await BaseDados.criarNova(adapter, NOME_PASTA_DADOS)
    expect(await avaliarPasta(adapter, NOME_PASTA_DADOS)).toBe('abrir')
  })
})
