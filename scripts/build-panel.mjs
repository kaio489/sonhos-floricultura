import { cpSync, readFileSync, writeFileSync } from 'node:fs';

const target = '.site-build';
cpSync('public', target, { recursive: true });
const path = target + '/index.html';
let html = readFileSync(path, 'utf8');
// An exported index.html already contains the styles and scripts assembled below.
if (html.includes('window.SonhosManagement =') && html.includes('id="variant-editor"')) process.exit(0);
function edit(original, next) {
  if (!html.includes(original)) throw new Error('Trecho do painel não encontrado: ' + original.slice(0, 80));
  html = html.replace(original, next);
}
edit('</head>', '<link rel="stylesheet" href="/gestao.css">\n</head>');
edit('<script>\nif (document.documentElement.dataset.screen === "pedidos") {',
  '<script src="/gestao.js"></script>\n<script>\nif (document.documentElement.dataset.screen === "pedidos") {');
edit("ready: 'Pronto para retirada', out:", "ready: 'Pronto', out:");
edit("Object.entries(data.counters).forEach(([key, value]) => { $('count-' + key).textContent = value; });",
  "Object.entries(data.counters).forEach(([key, value]) => { const count = $('count-' + key); if (count) count.textContent = value; });\n    workspace.update(data);");
edit("const result = await s.request('dashboard', { ...Object.fromEntries(new FormData(filters)), offset });",
  "const result = await s.request('dashboard', { ...Object.fromEntries(new FormData(filters)), queue: workspace.queue(), \n        archived: workspace.archived(), offset });");
edit("  function actionFor(order) {\n    if (order.archived_at) return [];",
  "  function actionFor(order) {\n    const action = suggestedAction(order);\n    return workspace.canTransition(action[0]) ? action : [];\n  }\n  function suggestedAction(order) {\n    if (order.archived_at) return [];");
edit("return order.mode === 'delivery' ? ['out', 'Saiu para entrega'] : ['ready', 'Pronto para retirada'];",
  "return ['ready', 'Pronto'];");
edit("    if (['ready', 'out'].includes(order.fulfillment_status)) return ['done', 'Concluir pedido'];",
  "    if (order.fulfillment_status === 'ready' && order.mode === 'delivery') return ['out', 'Saiu para entrega'];\n    if (['ready', 'out'].includes(order.fulfillment_status)) return ['done', order.mode === 'pickup' ? 'Confirmar retirada' : 'Confirmar entrega'];");
edit("${!order.archived_at ? '<button type=\"button\" class=\"shop-button alt\" data-admin-order=\"edit\">",
  "${workspace.canSell() && !order.archived_at ? '<button type=\"button\" class=\"shop-button alt\" data-admin-order=\"edit\">");
edit("${!order.archived_at && order.channel !== 'online'",
  "${workspace.canSell() && !order.archived_at && order.channel !== 'online'");
edit("${order.archived_at || ['done', 'cancelled'].includes(order.fulfillment_status) ?",
  "${workspace.isOwner() && (order.archived_at || ['done', 'cancelled'].includes(order.fulfillment_status)) ?");
edit("        await openOrder(updated);", "        if (orders.some(candidate => candidate.id === order.id)) await openOrder(updated);");
edit("      $('admin-products').replaceChildren();", "      $('admin-products').replaceChildren();\n      workspace.reset();");
edit("      await loadProductList();\n      if (loggedIn) editOrder(null);",
  "      if (workspace.isOwner()) await loadProductList();\n      else products = (await s.request('manual-products', {})).products;\n      if (loggedIn) editOrder(null);");
edit("  refresh(true);\n  setInterval(() => {\n    if (document.hidden || !loggedIn) return;",
  "  const workspace = window.SonhosManagement({ $, s, panel, filters, handle, feedback, refresh, loadProductList,\n    loadStoreForm, loadZones, loadPayments, resetOffset: () => { offset = 0; } });\n  refresh(true);\n  setInterval(() => {\n    if (document.hidden || !loggedIn) return;");
edit("    const active = panel.querySelector('[data-section][aria-pressed=\"true\"]').dataset.section;\n    const reload = { list: refresh, alerts: refresh, 'catalog-admin': loadProductList,\n      'store-admin': loadStoreForm, shipping: loadZones, payments: loadPayments }[active];\n    try { await reload(); } catch (error) { handle(error); }",
  "    await workspace.reload();");
edit("Foto principal<input name=\"photo\" type=\"file\" accept=\"image/jpeg,image/png,image/webp\">",
  "Foto principal<input name=\"photo\" type=\"file\" accept=\"image/*,.heic,.heif\" aria-describedby=\"photo-help\"><small id=\"photo-help\">Fotos de até 40 MB são compactadas ao salvar.</small>");
edit("    showFieldStatus('product-status', 'Salvando…');\n    try {\n      const file = fields.photo.files[0];\n      const photo = file ? await makeWebP(file) : null;",
  "    const file = fields.photo.files[0];\n    showFieldStatus('product-status', file ? 'Compactando a foto…' : 'Salvando…');\n    try {\n      if (file) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));\n      const photo = file ? await prepareProductPhoto(file) : null;\n      showFieldStatus('product-status', 'Salvando…');");
const first = html.indexOf('  async function makeWebP(file) {');
const last = html.indexOf("\n  productForm.addEventListener('submit'", first);
if (first < 0 || last < 0) throw new Error('Editor de fotos não encontrado.');
const encoder = readFileSync(new URL('./catalog-photo.js', import.meta.url), 'utf8');
html = html.slice(0, first) + encoder + html.slice(last);
edit("      <div class=\"shop-row\"><button class=\"shop-button\" type=\"submit\">Salvar produto</button>",
  "      <div class=\"shop-row gestao-product-actions\"><button class=\"shop-button\" type=\"submit\">Salvar produto</button>");
html = html.replaceAll('AbortSignal.timeout(', 'window.sonhosTimeoutSignal(');
edit('</head>', `<script>
window.sonhosTimeoutSignal = milliseconds => {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(milliseconds);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), milliseconds);
  return controller.signal;
};
</script>
</head>`);
edit('    selectedProduct = product;\n    productForm.reset();', '    selectedProduct = product;\n    releaseSelectedPhoto();\n    productForm.reset();');
writeFileSync(path, html);
