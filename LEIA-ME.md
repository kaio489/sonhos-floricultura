# Sonhos Floricultura

O pacote contém o HTML da loja, o painel, a API e os scripts do banco. A loja abre em `/` e o painel em `/painel`. Os endereços `/pedidos` e `/admin` também abrem o painel. Entre com o usuário e a senha já usados no editor da Sonhos.

## Corrigir a publicação que exibe zero produtos

O repositório da publicação original recebeu apenas o `index.html` na raiz. Esta versão do HTML consegue carregar os produtos públicos do Supabase nesse cenário e encaminha o carrinho para o WhatsApp. Para que esses pedidos também apareçam no painel, siga a instalação completa abaixo.

No GitHub, confira se aparecem as pastas `api`, `server`, `public`, `supabase` e o arquivo `vercel.json` na raiz de `kaio489/sonhos-floricultura`. Envie o conteúdo extraído mantendo os caminhos. A Vercel recebe o projeto pelo vínculo já existente com a branch `main`. Para conferir a instalação após a compilação, abra `/painel` no endereço da loja e entre com o login do editor. Se precisar diagnosticar a vitrine, abra `/api/shop?action=catalog` no mesmo domínio. Essa rota retorna dados quando a API e o banco estão conectados.

## Como colocar no ar

1. No Supabase **da Sonhos**, abra **SQL Editor**. Execute primeiro `supabase/pedidos.sql` e depois `supabase/painel.sql`. Ambos podem ser reaplicados e preservam os registros existentes.
2. Extraia o ZIP. Envie os arquivos e pastas para a raiz do repositório GitHub, incluindo `.gitignore`. Use a raiz que contém `package.json`, `vercel.json`, `api/` e `public/` ao importar na Vercel. Se o repositório já está conectado à Vercel, mantenha esse vínculo. Preserve as imagens e demais arquivos existentes em `public/`, inclusive o JPEG de prévia já referenciado pelo HTML.
3. Na Vercel, use o preset **Other** e preencha as variáveis de ambiente mostradas em `.env.example`. Em uma atualização do projeto existente, reaproveite as variáveis atuais. Se criar um projeto novo, copie-as pelo painel da Vercel.
   - `SUPABASE_DB_URL`: string Postgres do Supabase da Sonhos, disponível em **Connect**, com senha e SSL. Use o *pooler* de transações.
   - `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY`: endereço e chave pública do mesmo projeto. O modelo já inclui os dados públicos do catálogo da Sonhos.
   - `ADMIN_SESSION_SECRET` e `MP_SETTINGS_KEY`: chaves privadas, diferentes entre si, com pelo menos 32 caracteres. Preserve a chave de criptografia atual para acessar credenciais do Mercado Pago que já foram salvas.
   - `SITE_URL`: endereço HTTPS da loja publicada. Mantenha o `MP_MODE` do ambiente existente. Use `test` para validar uma implantação nova e `live` apenas para operação real. Cada ambiente mantém seus próprios pedidos e configurações de pagamento.
4. Depois da publicação, abra `/painel` ou clique em **Painel de gerenciamento** no rodapé. Se o arquivo HTML for aberto diretamente, a loja funciona como prévia e a página administrativa mostra a tela de acesso. Para gravar dados, use o endereço publicado com a API.

## Operação

- **Produtos** permite cadastrar com foto, ajustar preço e disponibilidade, ocultar e arquivar. Para restaurar um produto, use o filtro **Arquivados**. A vitrine e o checkout consultam o catálogo central do Supabase. A vitrine consulta alterações a cada 15 segundos enquanto a aba está visível.
- **Pedidos** recebe os pedidos do checkout e permite lançar pedidos manuais com produtos do catálogo. Quando um pedido é finalizado pela opção de WhatsApp no site, ele entra no painel antes da confirmação da conversa. Confirme manualmente o pagamento recebido por fora quando a operação tiver sido realizada. Pedidos online mantêm o status informado pelo Mercado Pago.
- Em **Detalhes** é possível corrigir dados do cliente e da entrega, mudar a data e o período, copiar o cartão e atualizar a etapa do pedido. Depois de concluir ou cancelar um pedido, use **Arquivar pedido** para tirá-lo da lista principal. O histórico e a opção de restaurar ficam em **Visualização → Arquivados**.
- **Loja** atualiza contato, endereço de retirada e aviso no rodapé. **Taxas de entrega** atualiza os bairros usados no checkout. Cada alteração é gravada no servidor e fica disponível a outros dispositivos. Pedidos e dados de clientes exigem login da equipe. O cliente acompanha o próprio pedido pelo link que recebeu.

## Mercado Pago

Se a loja já cobra online, preserve o mesmo ambiente e as mesmas credenciais. Para uma configuração nova, abra **Mercado Pago**, informe a Public Key e o Access Token do ambiente, salve e use **Testar conexão**. Na aplicação **Checkout Transparente**, cadastre a URL exibida no painel para o evento **Pagamentos** e salve a assinatura do webhook. Para começar a receber pedidos pagos pelo site, ative o checkout, cadastre os bairros e valide cartão, Pix e webhooks com pedidos de teste. Guarde chaves privadas na Vercel ou nos campos protegidos do painel.

## Conferência após a publicação

Abra a loja e o painel em dois dispositivos. Cadastre um produto de teste, edite e arquive, conferindo cada mudança na vitrine. Lance um pedido de teste, corrija os dados em um dispositivo e atualize o outro. Confira também o endereço e o aviso da loja. No painel, o botão **Atualizar** refaz a consulta na aba aberta.
