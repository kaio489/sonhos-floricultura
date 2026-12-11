# Sonhos Floricultura

O projeto inclui a loja e o painel atualizado. No painel, Produtos aceita fotos JPG, PNG, WebP e AVIF de até 40 MB. O navegador reduz a resolução e converte a foto em WebP antes de salvar.

## Atualizar o repositório existente

1. Extraia o ZIP. Envie o conteúdo extraído para a raiz do repositório `kaio489/sonhos-floricultura`, mantendo `public/index.html`, `api/`, `server/` e `vercel.json` nos caminhos do pacote. Preserve as imagens já existentes no repositório.
2. Use a importação via GitHub já vinculada à Vercel. O HTML do pacote está compilado. Se houver uma configuração manual de build na Vercel, use o preset Other, deixe o comando de build em branco e mantenha o diretório de saída `public`.
3. A implantação usa as variáveis privadas já configuradas para a Sonhos. As tabelas de gestão já foram preparadas no Supabase da Sonhos. Em um ambiente novo, conserve as mesmas variáveis conforme `.env.example` e aplique as migrações `pedidos.sql`, `painel.sql` e `gestao.sql` nessa ordem. O script de gestão espera o papel de banco `sonhos_checkout_app` já provisionado.
4. Abra /painel, entre com seu acesso e, em Catálogo, escolha um produto e selecione a foto para salvar.

Para atualizar só a interface em um projeto que já tem a API desta versão, use o HTML em `public/index.html`. As abas de gestão precisam dos arquivos de servidor incluídos neste pacote.
