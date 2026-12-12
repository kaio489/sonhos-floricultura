import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { canUse, management, managementActions, staffPassword } from './management.js';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

pg.types.setTypeParser(1082, value => value);
const schema = 'sonhos_shop';
const mode = process.env.MP_MODE === 'live' ? 'live' : 'test';
const live = mode === 'live';
const site = process.env.SITE_URL?.replace(/\/$/, '');
const hash = value => createHash('sha256').update(value).digest('hex');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const tokenFormat = /^[a-f0-9]{64}$/;
const digits = value => String(value ?? '').replace(/\D/g, '');
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const zoneKey = value => text(value, 100).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
const money = value => Math.round(Number(value) * 100);

let pool;
const db = () => {
  if (!process.env.SUPABASE_DB_URL) fail(503, 'Configure SUPABASE_DB_URL na Vercel para ativar o painel e os pedidos.', 'shop_setup');
  if (!pool) {
    const connection = new URL(process.env.SUPABASE_DB_URL);
    if (connection.hostname.endsWith('.pooler.supabase.com') &&
        connection.searchParams.get('sslmode') === 'verify-full' &&
        !connection.searchParams.has('sslrootcert')) {
      const certificate = fileURLToPath(new URL('./supabase-ca.crt', import.meta.url));
      connection.searchParams.set('sslrootcert', certificate);
    }
    pool = new pg.Pool({
      connectionString: connection.href, max: 2, connectionTimeoutMillis: 4500, idleTimeoutMillis: 9000
    });
    pool.on('error', error => console.error('Idle database connection interrupted', error.code || error.name));
  }
  return pool;
};
const query = (statement, values = []) => db().query(statement, values);
async function transaction(work) {
  const connection = await db().connect();
  try {
    await connection.query('begin');
    const result = await work(connection);
    await connection.query('commit');
    return result;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally {
    connection.release();
  }
}

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function fail(status, message, code) { throw new RequestError(status, message, code); }
function settingsKey() {
  const material = process.env.MP_SETTINGS_KEY;
  if (!material || material.length < 32) fail(503, 'Configure MP_SETTINGS_KEY no servidor para salvar as credenciais pelo painel.');
  return createHash('sha256').update('sonhos/mercado-pago/config/v1:' + material).digest();
}
function seal(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', settingsKey(), iv);
  cipher.setAAD(Buffer.from('sonhos-mercado-pago:' + mode));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
function unseal(encoded) {
  const data = Buffer.from(encoded, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', settingsKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from('sonhos-mercado-pago:' + mode));
  decipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8'));
}
async function paymentSettings() {
  const { rows: [saved] } = await query(`select encrypted, activate from ${schema}.payment_settings where provider_mode=$1`, [mode]);
  if (saved) return { ...unseal(saved.encrypted), activate: saved.activate, source: 'panel' };
  return {
    publicKey: process.env.MP_PUBLIC_KEY || '', accessToken: process.env.MP_ACCESS_TOKEN || '',
    webhookSecret: process.env.MP_WEBHOOK_SECRET || '', activate: true, source: 'environment'
  };
}
function enabled(settings) {
  return Boolean(settings.activate && settings.publicKey && settings.accessToken && settings.webhookSecret && site?.startsWith('https://'));
}
async function requireCheckout() {
  const settings = await paymentSettings();
  if (!enabled(settings)) fail(503, 'O pagamento on-line ainda não está disponível.');
  return settings;
}
function webhookUrl() { return site ? site + '/api/shop?action=webhook' : ''; }
function settingsSummary(settings) {
  return {
    mode, source: settings.source, publicKey: settings.publicKey, accessConfigured: Boolean(settings.accessToken),
    webhookConfigured: Boolean(settings.webhookSecret), activate: settings.source === 'panel' ? settings.activate : enabled(settings),
    enabled: enabled(settings), canSave: (process.env.MP_SETTINGS_KEY || '').length >= 32, webhookUrl: webhookUrl()
  };
}
async function saveSettings(body) {
  settingsKey();
  const current = await paymentSettings();
  const settings = {
    publicKey: text(body.publicKey, 200),
    accessToken: text(body.accessToken, 256) || current.accessToken,
    webhookSecret: text(body.webhookSecret, 256) || current.webhookSecret
  };
  if (!/^[A-Za-z0-9_-]{12,200}$/.test(settings.publicKey) ||
      settings.accessToken && !/^[A-Za-z0-9_-]{16,256}$/.test(settings.accessToken) ||
      settings.webhookSecret && !/^[A-Za-z0-9_-]{16,256}$/.test(settings.webhookSecret)) {
    fail(400, 'Confira o formato das credenciais do Mercado Pago.');
  }
  if (typeof body.activate !== 'boolean') fail(400, 'Escolha se o pagamento on-line fica ativo.');
  const next = { ...settings, activate: body.activate, source: 'panel' };
  if (next.activate && !enabled(next)) fail(400, 'Preencha o Access Token e a assinatura do webhook e configure SITE_URL no servidor.');
  if (next.activate && (!enabled(current) || current.accessToken !== next.accessToken || current.publicKey !== next.publicKey)) {
    await verifyAccess(next);
  }
  await query(`insert into ${schema}.payment_settings (provider_mode,encrypted,activate) values ($1,$2,$3)
    on conflict (provider_mode) do update set encrypted=excluded.encrypted,activate=excluded.activate,updated_at=now()`,
  [mode, seal(settings), next.activate]);
  return settingsSummary(next);
}
async function verifyAccess(settings) {
  if (!settings.accessToken) fail(400, 'Salve o Access Token para testar a conexão.');
  const result = await mercado(settings, '/v1/payment_methods');
  if (result.status === 401 || result.status === 403) fail(400, 'O Mercado Pago recusou o Access Token. Confira a aplicação e o ambiente.');
  if (!result.ok || !Array.isArray(result.data)) fail(503, 'O Mercado Pago não respondeu ao teste de conexão.');
  return { ok: true, mode };
}
function dateToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}
function validateDate(value) {
  const stamp = Date.parse(value + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(stamp) ||
      new Date(stamp).toISOString().slice(0, 10) !== value || value < dateToday()) {
    fail(400, 'Escolha uma data de atendimento válida.');
  }
}
async function supabase(action, body = {}) {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const url = process.env.SUPABASE_URL;
  if (!key || !url) fail(503, 'Configure SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY na Vercel.', 'shop_setup');
  const response = await fetch(url + '/rest/v1/rpc/sonhos_natal_' + action, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(6500)
  });
  if (!response.ok) fail(503, 'O catálogo ou o editor está temporariamente indisponível.');
  return response.json();
}
async function activeZones() {
  return (await query(`select label from ${schema}.delivery_zones where active order by label`)).rows.map(row => row.label);
}

async function quote(body, online = true, allowManual = false) {
  if (online) await requireCheckout();
  if (!['pickup', 'delivery'].includes(body.mode) || !Array.isArray(body.items) ||
      !body.items.length || body.items.length > 30) fail(400, 'Confira os itens e a forma de recebimento.');
  const lines = new Set();
  const catalog = await publishedCatalog();
  const byId = new Map(catalog.products.map(product => [String(product.id), product]));
  const items = body.items.map(item => {
    const id = text(item?.id, 200);
    const variantId = item?.variantId || '';
    const qty = item?.qty;
    const key = JSON.stringify([id, variantId]);
    if (!id || (variantId && (typeof variantId !== 'string' || !uuid.test(variantId))) ||
        lines.has(key) || !Number.isInteger(qty) || qty < 1 || qty > 20) fail(400, 'Confira o item e a quantidade.');
    lines.add(key);
    const product = byId.get(id);
    if (!product || product.active === false || product.available === false) {
      fail(409, 'Um item do carrinho não está mais disponível. Atualize o catálogo.');
    }
    const price = product.price == null || product.price === '' ? null : money(product.price);
    if (price !== null && (!Number.isSafeInteger(price) || price < 0)) fail(409, 'Um produto está com preço inválido.');
    if (online && !(price > 0)) fail(409, 'Este item precisa ser confirmado pela equipe.');
    const variant = product.variants.find(option => option.id === variantId);
    if ((product.variants.length || variantId) && !variant?.available) {
      fail(409, 'Escolha uma opção disponível para ' + product.name + '. Atualize o carrinho se necessário.');
    }
    return { id, qty, name: product.name, unitCents: price,
      ...(variant ? { variantId: variant.id, variantName: variant.name } : {}) };
  });
  const subtotal = items.reduce((sum, item) => sum + item.unitCents * item.qty, 0);
  if (subtotal > 9999999) fail(400, 'O valor do pedido excede o limite do checkout.');
  let delivery = 0;
  let neighborhood = '';
  let feePending = false;
  if (body.mode === 'delivery') {
    const { rows: [zone] } = await query(
      `select label, fee_cents from ${schema}.delivery_zones where zone_key = $1 and active`, [zoneKey(body.neighborhood)]
    );
    if (!zone && online) fail(400, 'Escolha um bairro atendido para calcular a entrega.');
    delivery = zone?.fee_cents ?? 0;
    neighborhood = zone?.label ?? text(body.neighborhood, 80);
    if (!neighborhood) fail(400, 'Informe o bairro da entrega.');
    feePending = !zone;
    if (allowManual && body.deliveryFee !== '' && body.deliveryFee != null) {
      if (!Number.isInteger(body.deliveryFee) || body.deliveryFee < 0 || body.deliveryFee > 100000) fail(400, 'Taxa de entrega inválida.');
      delivery = body.deliveryFee;
      feePending = false;
    }
  }
  return { items, subtotal, delivery, total: subtotal + delivery, neighborhood, feePending };
}

function orderAccess(body) {
  if (!uuid.test(body.id) || !tokenFormat.test(body.access)) fail(400, 'Identificação do pedido inválida.');
  return [body.id, hash(body.access)];
}
async function loadOrder(body) {
  const { rows: [order] } = await query(
    `select * from ${schema}.orders where id = $1 and access_hash = $2 and provider_mode = $3`, [...orderAccess(body), mode]
  );
  if (!order) fail(404, 'Pedido não encontrado.');
  return order;
}
function publicOrder(order) {
  return {
    id: order.id, subtotal: order.subtotal_cents, delivery: order.delivery_cents, total: order.total_cents,
    mode: order.mode, method: order.payment_method, payment: order.payment_status,
    fulfillment: order.fulfillment_status, date: String(order.due_date).slice(0, 10),
    period: order.period, channel: order.channel, feePending: order.customer.feePending === true,
    pricePending: order.items.some(item => item.unitCents == null),
    ...(order.channel === 'whatsapp' ? { items: order.items } : {}), pix: ['pending', 'in_process'].includes(order.payment_status) ? order.pix : null
  };
}
function customerFrom(body, neighborhood) {
  const form = body.customer || {};
  const customer = {
    name: text(form.name, 80), phone: digits(form.phone), note: text(form.note, 600),
    anonymous: form.anon === true
  };
  if (!customer.name || !/^\d{10,13}$/.test(customer.phone)) fail(400, 'Confira seu nome e telefone.');
  if (body.mode === 'delivery') {
    Object.assign(customer, {
      recipient: text(form.rn, 80), recipientPhone: digits(form.rt), street: text(form.ru, 100),
      number: text(form.nu, 14), neighborhood, complement: text(form.comp, 50), reference: text(form.ref, 90)
    });
    if (!customer.recipient || !/^\d{10,13}$/.test(customer.recipientPhone) || !customer.street || !customer.number) {
      fail(400, 'Confira o endereço e os dados de quem vai receber.');
    }
  }
  return customer;
}
async function createOrder(body, channel = 'online', admin = null) {
  const isOnline = channel === 'online';
  const [id, accessHash] = orderAccess(body);
  const existing = await query(`select * from ${schema}.orders where id=$1 and access_hash=$2 and provider_mode=$3`, [id, accessHash, mode]);
  if (existing.rows.length) return publicOrder(existing.rows[0]);

  validateDate(body.date);
  const methods = isOnline ? ['pix', 'card'] : ['cash', 'pix', 'card'];
  if (!['manha', 'tarde'].includes(body.period) || !methods.includes(body.method)) {
    fail(400, 'Confira o período e a forma de pagamento.');
  }
  const amounts = await quote(body, isOnline, channel === 'manual');
  if (isOnline && amounts.total !== body.expectedTotal) fail(409, 'O valor mudou. Volte aos dados e confira o novo total.');
  const customer = customerFrom(body, amounts.neighborhood);
  customer.feePending = amounts.feePending;
  const args = [id, accessHash, JSON.stringify(amounts.items), JSON.stringify(customer), body.mode, body.date,
    body.period, amounts.subtotal, amounts.delivery, body.method, mode, channel];
  return transaction(async connection => {
    const { rows: [order] } = await connection.query(
      `insert into ${schema}.orders (id,access_hash,items,customer,mode,due_date,period,subtotal_cents,delivery_cents,payment_method,provider_mode,channel)
       values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (id) do nothing returning *`, args);
    if (!order) {
      const { rows: [current] } = await connection.query(
        `select * from ${schema}.orders where id=$1 and access_hash=$2 and provider_mode=$3`, [id, accessHash, mode]);
      if (!current) fail(409, 'Identificação de pedido em uso.');
      return publicOrder(current);
    }
    const label = { online: 'Pedido iniciado no site', whatsapp: 'Pedido recebido pelo site · WhatsApp', manual: 'Pedido cadastrado · ' + admin?.username }[channel];
    await connection.query(`insert into ${schema}.events (order_id,label,seen) values ($1,$2,$3)`, [id, label, Boolean(admin)]);
    return publicOrder(order);
  });
}

async function mercado(settings, path, body, idempotencyKey) {
  const response = await fetch('https://api.mercadopago.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + settings.accessToken, 'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(9500)
  });
  return { ok: response.ok, status: response.status, data: await response.json() };
}

const paymentLabels = {
  awaiting: 'Aguardando pagamento', processing: 'Enviando cobrança', pending: 'Aguardando pagamento',
  in_process: 'Pagamento em análise', approved: 'Pagamento aprovado', rejected: 'Pagamento recusado',
  cancelled: 'Cobrança cancelada', refunded: 'Pagamento estornado', charged_back: 'Contestação recebida',
  in_mediation: 'Pagamento em contestação', authorized: 'Pagamento autorizado'
};
function pixFrom(payment) {
  const pix = payment.point_of_interaction?.transaction_data;
  if (payment.payment_method_id !== 'pix' || !pix?.qr_code || !/^[A-Za-z0-9+/=]+$/.test(pix.qr_code_base64 ?? '') ||
      pix.qr_code_base64.length > 100000 || pix.qr_code.length > 4000) return null;
  return { code: pix.qr_code, image: pix.qr_code_base64, expires: payment.date_of_expiration };
}
async function recordPayment(payment) {
  if (!uuid.test(payment.external_reference)) return null;
  return transaction(async connection => {
    const { rows: [before] } = await connection.query(
      `select * from ${schema}.orders where id=$1 and provider_mode=$2 for update`, [payment.external_reference, mode]
    );
    if (!before) return null;
    if (before.total_cents !== money(payment.transaction_amount) || payment.currency_id !== 'BRL' ||
        typeof payment.live_mode === 'boolean' && payment.live_mode !== live ||
        before.payment_method === 'pix' && payment.payment_method_id !== 'pix' ||
        before.payment_method === 'card' && payment.payment_type_id !== 'credit_card' ||
        !before.payment_hash || before.payment_id && before.payment_id !== String(payment.id)) {
      fail(409, 'O retorno do pagamento não corresponde ao pedido.');
    }
    const timestamp = new Date(payment.date_last_updated || payment.date_created);
    if (!Number.isFinite(timestamp.getTime())) fail(502, 'Resposta de pagamento incompleta.');
    if (before.payment_updated_at && timestamp <= before.payment_updated_at) return before;
    const status = Object.hasOwn(paymentLabels, payment.status) ? payment.status : 'in_process';
    const { rows: [after] } = await connection.query(
      `update ${schema}.orders set payment_id=$2, payment_status=$3, payment_updated_at=$4, pix=$5::jsonb,
       updated_at=now() where id=$1 returning *`,
      [before.id, String(payment.id), status, timestamp, JSON.stringify(pixFrom(payment))]
    );
    if (status !== before.payment_status) {
      await connection.query(`insert into ${schema}.events (order_id,label) values ($1,$2)`, [before.id, paymentLabels[status]]);
    }
    return after;
  });
}

function buildPayment(order, form) {
  const email = text(form.email, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Informe um e-mail válido para o pagamento.');
  const payment = {
    transaction_amount: order.total_cents / 100, description: 'Sonhos Floricultura - ' + order.id.slice(0, 8),
    external_reference: order.id, payer: { email },
    notification_url: site + '/api/shop?action=webhook&source_news=webhooks'
  };
  if (order.payment_method === 'pix') return { ...payment, payment_method_id: 'pix' };
  const token = text(form.token, 200);
  const method = text(form.methodId, 40);
  const installments = Number(form.installments);
  const issuer = digits(form.issuer);
  const document = digits(form.document);
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(token) || !/^[a-z0-9_]{2,40}$/.test(method) || method === 'pix' ||
      !Number.isInteger(installments) || installments < 1 || installments > 12) fail(400, 'Confira os dados do cartão.');
  if (document.length === 11 || document.length === 14) {
    payment.payer.identification = { type: document.length === 11 ? 'CPF' : 'CNPJ', number: document };
  }
  return { ...payment, payment_method_id: method, token, installments, ...(issuer ? { issuer_id: issuer } : {}) };
}
async function pay(body) {
  const settings = await requireCheckout();
  const order = await loadOrder(body);
  if (order.payment_method === 'cash') fail(409, 'O pagamento em dinheiro é confirmado pela equipe.');
  if (order.channel !== 'online' || order.archived_at) fail(409, 'Este pedido não recebe cobrança online.');
  if (order.payment_id || !['awaiting', 'processing'].includes(order.payment_status)) return publicOrder(order);
  const payment = buildPayment(order, body.form || {});
  const paymentHash = hash(JSON.stringify(payment));
  const { rowCount } = await query(
    `update ${schema}.orders set payment_hash=$2, payment_status='processing',
       payment_started_at=coalesce(payment_started_at,now()), updated_at=now()
     where id=$1 and payment_id is null and fulfillment_status <> 'cancelled' and
       ((payment_hash is null and payment_status='awaiting' and created_at > now()-interval '20 minutes') or
        (payment_hash=$2 and payment_status='processing' and payment_started_at > now()-interval '15 minutes'))`,
    [order.id, paymentHash]
  );
  if (!rowCount) {
    const latest = await loadOrder(body);
    if (latest.payment_id) return publicOrder(latest);
    fail(409, 'Esta cobrança expirou ou já está em processamento. Confira o status do pedido.');
  }
  const result = await mercado(settings, '/v1/payments', payment, order.id);
  if (!result.ok) {
    if ([400, 422].includes(result.status)) {
      await transaction(async connection => {
        const blocked = await connection.query(
          `update ${schema}.orders set payment_status='rejected', updated_at=now()
           where id=$1 and payment_id is null and payment_status='processing'`, [order.id]
        );
        if (blocked.rowCount) await connection.query(
          `insert into ${schema}.events (order_id,label) values ($1,$2)`, [order.id, paymentLabels.rejected]
        );
      });
      return publicOrder(await loadOrder(body));
    }
    fail(503, 'Não foi possível confirmar o envio. Consulte o status ou tente novamente com o mesmo pagamento.');
  }
  const saved = await recordPayment(result.data);
  if (!saved) fail(502, 'A cobrança ainda está sendo conferida.');
  return publicOrder(saved);
}

function validateWebhook(req, id, secret) {
  const requestId = req.headers['x-request-id'];
  const signature = req.headers['x-signature'];
  if (typeof requestId !== 'string' || typeof signature !== 'string' || !secret) return false;
  const pieces = Object.fromEntries(signature.split(',').map(part => part.trim().split('=', 2)));
  if (!/^\d{8,17}$/.test(pieces.ts) || !tokenFormat.test(pieces.v1)) return false;
  const manifest = 'id:' + id + ';request-id:' + requestId + ';ts:' + pieces.ts + ';';
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(pieces.v1, 'hex'));
}
async function webhook(req, url) {
  const id = url.searchParams.get('data.id') ?? '';
  const settings = await paymentSettings();
  if (!/^\d{1,24}$/.test(id) || !validateWebhook(req, id, settings.webhookSecret)) fail(401, 'Notificação inválida.');
  const result = await mercado(settings, '/v1/payments/' + id);
  if (!result.ok) fail(503, 'Pagamento ainda não consultado.');
  await recordPayment(result.data);
  return { received: true };
}

const cookieName = 'sonhos_orders_session';
function sessionHash(session) {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) fail(503, 'A sessão do painel precisa ser configurada.');
  return createHmac('sha256', secret).update(session).digest('hex');
}
function cookie(req) {
  return (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})(?:;|$)'))?.[1];
}
function setCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie', cookieName + '=' + value + '; Max-Age=' + maxAge + '; Path=/api/shop; Secure; HttpOnly; SameSite=Strict');
}
async function adminLogin(req, res, body) {
  const username = text(body.username, 100);
  const password = typeof body.password === 'string' && body.password.length <= 100 ? body.password : '';
  if (!username || !password) fail(400, 'Preencha usuário e senha.');
  db();
  sessionHash('');
  const ip = req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  const scope = hash(String(ip).split(',')[0]);
  const { rows: [limit] } = await query(
    `insert into ${schema}.admin_login_limits as limits (scope,attempts,resets_at)
     values ($1,1,now()+interval '15 minutes') on conflict (scope) do update set
     attempts=case when limits.resets_at < now() then 1 else least(limits.attempts+1,1000) end,
     resets_at=case when limits.resets_at < now() then excluded.resets_at else limits.resets_at end returning attempts`, [scope]
  );
  if (limit.attempts > 12) fail(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const { rows: [staff] } = await query(`select id,password_hash,enabled from ${schema}.staff_accounts where username=$1`,
    [username.toLowerCase()]);
  let editorToken = null;
  if (staff) {
    if (!staff.enabled || !await staffPassword(password, staff.password_hash)) fail(401, 'Usuário ou senha inválidos.');
  } else {
    const login = await supabase('editor', { p: { action: 'login', username, password } });
    if (login?.error || !login?.token) fail(401, 'Usuário ou senha inválidos.');
    editorToken = login.token;
  }
  const session = randomBytes(32).toString('hex');
  await transaction(async connection => {
    await connection.query(`delete from ${schema}.admin_sessions where expires_at < now()`);
    await connection.query(`delete from ${schema}.admin_login_limits where resets_at < now() or scope=$1`, [scope]);
    if (staff) {
      const found = await connection.query(`select id from ${schema}.staff_accounts
        where id=$1 and enabled and password_hash=$2 and username=$3 for update`, [staff.id,staff.password_hash,username.toLowerCase()]);
      if (!found.rowCount) fail(401, 'Usuário ou senha inválidos.');
    }
    await connection.query(
      `insert into ${schema}.admin_sessions (token_hash,username,expires_at,editor_token,staff_id) values ($1,$2,now()+interval '8 hours',$3,$4)`,
      [sessionHash(session), username, editorToken, staff?.id ?? null]
    );
  });
  setCookie(res, session, 28800);
  return { username };
}
async function requireAdmin(req) {
  const session = cookie(req);
  if (!session) fail(401, 'Entre no painel para continuar.');
  const { rows: [user] } = await query(
    `select a.username,a.editor_token, coalesce(u.role,'owner') as role from ${schema}.admin_sessions a
      left join ${schema}.staff_accounts u on u.id=a.staff_id where a.token_hash=$1 and a.expires_at > now()
      and (a.staff_id is null or u.enabled)`, [sessionHash(session)]
  );
  if (!user) fail(401, 'Sua sessão expirou. Entre novamente.');
  return user;
}

const fulfillmentLabels = {
  new: 'Novo pedido', preparing: 'Em preparo', ready: 'Pronto para entrega ou retirada',
  out: 'Saiu para entrega', done: 'Concluído', cancelled: 'Cancelado'
};
const operationalFields = `id, items, customer, mode, due_date, period, subtotal_cents, delivery_cents,
  total_cents, payment_method, payment_status, fulfillment_status, payment_id, created_at, updated_at, channel, archived_at, admin_revision`;

async function dashboard(body, admin) {
  const queue = admin.role === 'production' || admin.role === 'delivery' ? admin.role :
    ['sales', 'history', 'production', 'delivery'].includes(body.queue) ? body.queue : '';
  const payment = body.payment === 'pending-group' || Object.hasOwn(paymentLabels, body.payment) ? body.payment : '';
  const fulfillment = Object.hasOwn(fulfillmentLabels, body.fulfillment) ? body.fulfillment : '';
  const receiving = ['delivery', 'pickup'].includes(body.mode) ? body.mode : '';
  const search = text(body.search, 85);
  const offset = Math.max(0, Math.min(50000, Math.trunc(Number(body.offset) || 0)));
  const [list, events, unread, totals] = await Promise.all([
    query(`select ${operationalFields} from ${schema}.orders where provider_mode=$1 and
      ($2='' or payment_status=$2 or ($2='pending-group' and payment_status in ('awaiting','processing','pending','in_process','authorized')))
      and ($3='' or fulfillment_status=$3) and ($4='' or mode=$4) and
      (case $8::text
        when 'sales' then archived_at is null and fulfillment_status not in ('done','cancelled')
        when 'history' then fulfillment_status in ('done','cancelled')
        when 'production' then archived_at is null and payment_status='approved' and fulfillment_status in ('new','preparing')
        when 'delivery' then archived_at is null and fulfillment_status in ('ready','out')
        else true end)
      and ($7='' or (archived_at is not null)=($7='yes'))
      and ($5='' or id::text ilike $5||'%' or position(lower($5) in lower(customer->>'name'))>0 or
       position($5 in customer->>'phone')>0)
      order by case when $8 in ('production','delivery') then due_date end,
        case when $8 in ('production','delivery') then (period='tarde')::int end, created_at desc, id desc limit 31 offset $6`,
    [mode, payment, fulfillment, receiving, search, offset, body.archived === 'yes' ? 'yes' : queue === 'history' && body.archived !== 'no' ? '' : 'no', queue]),
    query(`select e.id, e.order_id, e.label, e.seen, e.created_at from ${schema}.events e
      join ${schema}.orders o on o.id=e.order_id where o.provider_mode=$1 order by e.id desc limit 30`, [mode]),
    query(`select count(*)::integer as amount from ${schema}.events e join ${schema}.orders o on o.id=e.order_id
      where o.provider_mode=$1 and not e.seen`, [mode]),
    query(`select count(*) filter (where payment_status='approved' and fulfillment_status='new')::integer as new,
      count(*) filter (where payment_status in ('awaiting','processing','pending','in_process','authorized')
        and fulfillment_status<>'cancelled')::integer as waiting,
      count(*) filter (where fulfillment_status in ('preparing','out','ready'))::integer as active,
      count(*) filter (where fulfillment_status='done')::integer as done
      ,count(*) filter (where payment_status='approved' and fulfillment_status in ('new','preparing'))::integer as production
      ,count(*) filter (where fulfillment_status in ('ready','out'))::integer as delivery
      ,count(*) filter (where due_date < (current_timestamp at time zone 'America/Sao_Paulo')::date
        and fulfillment_status not in ('done','cancelled'))::integer as overdue
      from ${schema}.orders where provider_mode=$1 and archived_at is null`, [mode])
  ]);
  return {
    orders: list.rows.slice(0, 30), more: list.rows.length > 30, events: events.rows,
    unread: unread.rows[0].amount, counters: totals.rows[0], mode, role:admin.role
  };
}

async function orderHistory(body) {
  if (!uuid.test(body.id)) fail(400, 'Pedido inválido.');
  const { rows } = await query(`select e.label,e.created_at from ${schema}.events e join ${schema}.orders o on o.id=e.order_id
    where o.id=$1 and o.provider_mode=$2 order by e.id desc limit 100`, [body.id, mode]);
  return rows;
}
function nextStatuses(order) {
  if (order.fulfillment_status === 'new' && ['awaiting', 'rejected', 'cancelled', 'refunded', 'charged_back'].includes(order.payment_status)) {
    return ['cancelled'];
  }
  if (order.payment_status !== 'approved') return [];
  const flow = {
    new: 'preparing', preparing: 'ready', ready: order.mode === 'delivery' ? 'out' : 'done', out: 'done'
  };
  const next = flow[order.fulfillment_status];
  return next ? [next] : [];
}
async function transition(body, admin) {
  if (!uuid.test(body.id) || !Object.hasOwn(fulfillmentLabels, body.status)) fail(400, 'Alteração inválida.');
  return transaction(async connection => {
    const { rows: [order] } = await connection.query(
      `select * from ${schema}.orders where id=$1 and provider_mode=$2 for update`, [body.id, mode]
    );
    if (!order || order.archived_at || !nextStatuses(order).includes(body.status)) fail(409, 'O status atual do pedido não permite essa alteração.');
    await connection.query(`update ${schema}.orders set fulfillment_status=$2, updated_at=now()
      where id=$1`, [body.id, body.status]);
    await connection.query(`insert into ${schema}.events (order_id,label,seen) values ($1,$2,true)`,
      [body.id, fulfillmentLabels[body.status] + ' · ' + admin.username]);
    return { ok: true };
  });
}

const operations = management({ query, transaction, fail, mode, publishedCatalog });
const writeActions = new Set(['save-variant', 'delete-variant', ...managementActions,'products', 'save-product', 'archive-product', 'save-info', 'start-whatsapp', 'create-manual', 'edit-order', 'archive-order', 'mark-paid', 'delete-zone', 'quote', 'start', 'pay', 'track', 'login', 'logout', 'dashboard', 'history', 'transition', 'seen', 'zones', 'save-zone', 'payment-settings', 'save-payment-settings', 'check-payment-settings', 'webhook']);
function readBody(req, max = 20000) {
  const size = Number(req.headers['content-length'] || 0);
  if (size > max) fail(413, 'Os dados enviados excedem o tamanho permitido.');
  let body = req.body || {};
  try {
    if (typeof body === 'string') body = JSON.parse(body || '{}');
  } catch {
    fail(400, 'Dados inválidos.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > max) fail(400, 'Dados inválidos.');
  return body;
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const url = new URL(req.url, 'http://local.invalid');
    const action = url.searchParams.get('action');
    if (action === 'variant-image' && req.method === 'GET') {
      const id = url.searchParams.get('id') || '';
      if (!uuid.test(id)) fail(404, 'Foto não encontrada.');
      const { rows: [variant] } = await query(`select photo,version from ${schema}.product_variants where id=$1`, [id]);
      if (!variant?.photo) fail(404, 'Foto não encontrada.');
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', url.searchParams.get('v') === String(variant.version) ? 'public, max-age=3600' : 'no-store');
      return res.status(200).end(Buffer.from(variant.photo.split(',')[1], 'base64'));
    }
    if (action === 'info' && req.method === 'GET') return res.status(200).json({ info: await storeInfo() });
    if (action === 'catalog' && req.method === 'GET') {
      db(); // The static storefront uses the public Supabase feed until shop setup is complete.
      const [catalog, info] = await Promise.all([publishedCatalog(), storeInfo()]);
      return res.status(200).json({ ...catalog, info });
    }
    if (action === 'config' && req.method === 'GET') {
      if (!process.env.SUPABASE_DB_URL) return res.status(200).json({ enabled: false, zones: [] });
      const settings = await paymentSettings();
      return res.status(200).json({ enabled: enabled(settings), mode, publicKey: enabled(settings) ? settings.publicKey : '', zones: await activeZones() });
    }
    if (req.method !== 'POST' || !writeActions.has(action)) fail(404, 'Ação não encontrada.');
    if (action === 'webhook') return res.status(200).json(await webhook(req, url));
    if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) {
      fail(403, 'Origem da solicitação inválida.');
    }
    if (action === 'save-product' || action === 'save-variant') {
      const admin = await requireAdmin(req);
      if (admin.role !== 'owner') fail(403, 'Sua função não permite editar o catálogo.');
      const data = readBody(req, 490000);
      const result = action === 'save-product' ? await saveProduct(data, admin) : await saveVariant(data);
      return res.status(200).json(result);
    }
    const body = readBody(req);
    switch (action) {
      case 'quote': return res.status(200).json(await quote(body));
      case 'start-whatsapp': return res.status(200).json(await createOrder(body, 'whatsapp'));
      case 'start': return res.status(200).json(await createOrder(body));
      case 'pay': return res.status(200).json(await pay(body));
      case 'track': return res.status(200).json(publicOrder(await loadOrder(body)));
      case 'login': return res.status(200).json(await adminLogin(req, res, body));
    }
    const admin = await requireAdmin(req);
    if (!canUse(admin.role, action, body)) fail(403, 'Sua função não permite esta ação.');
    if (Object.hasOwn(operations, action)) return res.status(200).json(await operations[action](body, admin));
    switch (action) {
      case 'logout':
        await query(`delete from ${schema}.admin_sessions where token_hash=$1`, [sessionHash(cookie(req))]);
        setCookie(res, '', 0);
        return res.status(200).json({ ok: true });
      case 'products': return res.status(200).json(await listProducts(admin));
      case 'delete-variant': return res.status(200).json(await deleteVariant(body));
      case 'archive-product': return res.status(200).json(await archiveProduct(body, admin));
      case 'save-info': return res.status(200).json(await saveInfo(body));
      case 'create-manual': return res.status(200).json(await createOrder(body, 'manual', admin));
      case 'edit-order':
      case 'archive-order':
      case 'mark-paid': return res.status(200).json(await manageOrder(action, body, admin));
      case 'delete-zone': {
        const result = await query(`delete from ${schema}.delivery_zones where zone_key=$1`, [zoneKey(body.label)]);
        if (!result.rowCount) fail(404, 'Bairro já removido.');
        return res.status(200).json({ ok: true });
      }
      case 'payment-settings': return res.status(200).json(settingsSummary(await paymentSettings()));
      case 'save-payment-settings': return res.status(200).json(await saveSettings(body));
      case 'check-payment-settings': return res.status(200).json(await verifyAccess(await paymentSettings()));
      case 'dashboard': return res.status(200).json(await dashboard(body, admin));
      case 'history': return res.status(200).json(await orderHistory(body));
      case 'transition': return res.status(200).json(await transition(body, admin));
      case 'seen':
        if (!/^\d{1,18}$/.test(body.through)) fail(400, 'Notificação inválida.');
        await query(`update ${schema}.events e set seen=true from ${schema}.orders o where o.id=e.order_id
          and o.provider_mode=$1 and not e.seen and e.id <= $2`, [mode, body.through]);
        return res.status(200).json({ ok: true });
      case 'zones': {
        const zones = await query(`select label,fee_cents,active from ${schema}.delivery_zones order by label`);
        return res.status(200).json(zones.rows);
      }
      case 'save-zone': {
        const label = text(body.label, 80);
        if (!label || !Number.isInteger(body.fee) || body.fee < 0 || body.fee > 100000 || typeof body.active !== 'boolean') {
          fail(400, 'Informe um bairro e um valor de entrega válido.');
        }
        await query(`insert into ${schema}.delivery_zones (zone_key,label,fee_cents,active) values ($1,$2,$3,$4)
          on conflict (zone_key) do update set label=excluded.label,fee_cents=excluded.fee_cents,
          active=excluded.active,updated_at=now()`, [zoneKey(label), label, body.fee, body.active]);
        return res.status(200).json({ ok: true });
      }
    }
    fail(404, 'Ação não encontrada.');
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 503;
    if (status >= 500 && !(error instanceof RequestError)) console.error('shop request failed', error.name, error.code || '');
    if (error.code === '42P01' || error.code === '42703') {
      return res.status(503).json({ code: 'shop_setup', error: 'Execute supabase/pedidos.sql e supabase/painel.sql no Supabase da Sonhos.' });
    }
    return res.status(status).json({
      error: error instanceof RequestError ? error.message : 'Serviço indisponível. Tente novamente em instantes.',
      code: error instanceof RequestError ? error.code : undefined
    });
  }
}

async function storeInfo() {
  const { rows: [row] } = await query(`select data,revision from ${schema}.store_info where id=true`);
  return {
    whatsapp: '5534999546419',
    instagram: 'https://www.instagram.com/sonhosfloriculturaedecoracao/',
    address: 'Rua Petúnia, 290, Flores, Serra do Salitre – MG',
    notice: '',
    ...row.data,
    revision: row.revision
  };
}

async function saveInfo(body) {
  const whatsapp = digits(body.whatsapp);
  const instagram = text(body.instagram, 200);
  const address = text(body.address, 200);
  const notice = text(body.notice, 300);
  if (!/^55\d{10,11}$/.test(whatsapp) || !address ||
      (instagram && !/^https:\/\/(?:www\.)?instagram\.com\/[a-z0-9_.]+\/?$/i.test(instagram))) {
    fail(400, 'Informe o WhatsApp com 55, o endereço e um link válido do Instagram.');
  }
  const { rowCount } = await query(`update ${schema}.store_info set data=$1,revision=revision+1 where id=true and revision=$2`,
    [JSON.stringify({ whatsapp, instagram, address, notice }), Number.isInteger(body.revision) ? body.revision : -1]);
  if (!rowCount) fail(409, 'As informações foram alteradas em outro dispositivo. Reabra a aba para atualizar.');
  return storeInfo();
}

async function archiveIds() {
  const { rows } = await query(`select product_id from ${schema}.archived_products`);
  return new Set(rows.map(row => row.product_id));
}

async function attachVariants(products) {
  if (!products.length) return [];
  const { rows } = await query(`select id,product_id,name,available,version,(photo is not null) as has_photo
    from ${schema}.product_variants where product_id=any($1::text[]) order by created_at,id`, [products.map(product => String(product.id))]);
  const variantsByProduct = new Map();
  for (const row of rows) {
    if (!variantsByProduct.has(row.product_id)) variantsByProduct.set(row.product_id, []);
    variantsByProduct.get(row.product_id).push(variantRecord(row));
  }
  return products.map(product => ({ ...product, variants: variantsByProduct.get(String(product.id)) || [] }));
}
function variantRecord(row) {
  return { id: row.id, name: row.name, available: row.available, version: row.version,
    image: row.has_photo ? '/api/shop?action=variant-image&id=' + row.id + '&v=' + row.version : '' };
}
async function publishedCatalog() {
  const [catalog, removed] = await Promise.all([supabase('catalogo'), archiveIds()]);
  if (!Array.isArray(catalog.products)) fail(503, 'Não foi possível carregar o catálogo.');
  const products = catalog.products.filter(
    product => product.loja === 'sonhos' && product.active !== false && !removed.has(String(product.id)));
  return { categories: catalog.categories, products: await attachVariants(products) };
}

async function editorRequest(admin, payload) {
  if (!admin.editor_token) fail(401, 'Entre novamente para acessar o catálogo.');
  const result = await supabase('editor', { p: { ...payload, token: admin.editor_token } });
  if (result?.error) {
    const status = Number(result.status);
    fail(status >= 400 && status < 500 ? status : 400, text(result.error, 280) || 'Não foi possível alterar o catálogo.');
  }
  return result;
}

async function listProducts(admin) {
  const [catalog, removed] = await Promise.all([editorRequest(admin, { action: 'list' }), archiveIds()]);
  if (!Array.isArray(catalog.products)) fail(503, 'Não foi possível carregar o catálogo.');
  const products = catalog.products.map(product => ({ ...product, archived: removed.has(String(product.id)) }));
  return { ...catalog, products: await attachVariants(products) };
}

async function catalogPhoto(value) {
  if (value === null) return null;
  const max = 480024;
  if (typeof value !== 'string' || value.length > max) fail(400, 'O tamanho da foto ultrapassou o limite.');
  const match = /^data:image\/(webp|jpeg);base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match) fail(400, 'Selecione uma foto válida para o produto.');
  if (match[1].toLowerCase() === 'webp') return value;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) fail(400, 'Selecione uma foto JPEG válida.');
  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(bytes, { limitInputPixels: 1_440_000 }).autoOrient();
    for (const side of [1200, 900, 640]) {
      for (const quality of [80, 65, 50]) {
        const converted = await image.clone().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
          .webp({ quality }).toBuffer();
        const encoded = 'data:image/webp;base64,' + converted.toString('base64');
        if (encoded.length <= max) return encoded;
      }
    }
  } catch {
    fail(400, 'Não foi possível abrir a foto JPEG. Selecione a foto novamente.');
  }
  fail(400, 'Não foi possível compactar a foto para o catálogo.');
}

async function saveProduct(body, admin) {
  const input = body.product || {};
  const product = {
    name: text(input.name, 180), category: text(input.category, 180), price: input.price,
    description: text(input.description, 1600), active: input.active === true, available: input.available === true
  };
  if (!product.name || !product.category || typeof input.price !== 'string' ||
      (input.price !== '' && (!/^\d{1,5}(?:\.\d{1,2})?$/.test(input.price) || Number(input.price) > 99999))) {
    fail(400, 'Confira o nome, a categoria e o preço do produto.');
  }
  const id = text(body.id, 200) || undefined;
  const photo = await catalogPhoto(body.photo ?? null);
  if (!id && !photo) fail(400, 'Selecione uma foto para o produto.');
  const archived = id ? (await archiveIds()).has(id) : false;
  const result = await editorRequest(admin, { action: 'save', id, version: body.version, photo, product });
  if (!result?.product?.id) fail(503, 'Não foi possível confirmar a gravação do produto.');
  const [productWithVariants] = await attachVariants([{ ...result.product, archived }]);
  return { product: productWithVariants };
}

async function saveVariant(body) {
  const productId = text(body.productId, 80);
  const name = text(body.name, 70);
  const variantId = body.id || '';
  if (!/^[a-z0-9-]{1,80}$/i.test(productId) || !name || typeof body.available !== 'boolean' ||
      (variantId && (!uuid.test(variantId) || !Number.isInteger(body.version)))) fail(400, 'Confira os dados da variação.');
  const photo = await catalogPhoto(body.photo ?? null);
  try {
    const saved = await transaction(async client => {
      if (variantId) {
        const { rows: [row] } = await client.query(`update ${schema}.product_variants
          set name=$3, photo=case when $6 then null else coalesce($4,photo) end, available=$5, version=version+1
          where id=$1 and product_id=$2 and version=$7 returning id,name,available,version,(photo is not null) as has_photo`,
          [variantId,productId,name,photo,body.available,body.removePhoto === true && !photo,body.version]);
        if (!row) fail(409, 'A opção foi alterada. Reabra o produto para atualizar.');
        return row;
      }
      await client.query('select pg_advisory_xact_lock(hashtext($1))', ['sonhos_variants:' + productId]);
      const { rows: [row] } = await client.query(`insert into ${schema}.product_variants (product_id,name,photo,available)
        select $1,$2,$3,$4 where (select count(*) from ${schema}.product_variants where product_id=$1)<20
        returning id,name,available,version,(photo is not null) as has_photo`, [productId,name,photo,body.available]);
      if (!row) fail(400, 'Use até 20 opções por produto.');
      return row;
    });
    return { variant: variantRecord(saved) };
  } catch (error) {
    if (error.code === '23505') fail(409, 'O produto já tem uma opção com esse nome.');
    throw error;
  }
}

async function deleteVariant(body) {
  if (!uuid.test(body.id) || !Number.isInteger(body.version)) fail(400, 'Opção inválida.');
  const result = await query(`delete from ${schema}.product_variants where id=$1 and version=$2`, [body.id,body.version]);
  if (!result.rowCount) fail(409, 'A opção foi alterada. Reabra o produto para atualizar.');
  return { ok: true };
}

async function archiveProduct(body, admin) {
  const id = text(body.id, 200);
  if (!id || typeof body.archive !== 'boolean') fail(400, 'Produto inválido.');
  const catalog = await listProducts(admin);
  if (!catalog.products.some(product => String(product.id) === id)) fail(404, 'Produto não encontrado.');
  if (body.archive) {
    await query(`insert into ${schema}.archived_products (product_id) values ($1) on conflict do nothing`, [id]);
  } else {
    await query(`delete from ${schema}.archived_products where product_id=$1`, [id]);
  }
  return { ok: true };
}

async function manageOrder(action, body, admin) {
  if (!uuid.test(body.id)) fail(400, 'Pedido inválido.');
  return transaction(async connection => {
    const { rows: [order] } = await connection.query(
      `select * from ${schema}.orders where id=$1 and provider_mode=$2 for update`, [body.id, mode]);
    if (!order) fail(404, 'Pedido não encontrado.');
    if (body.revision !== order.admin_revision || (order.archived_at && action !== 'archive-order')) {
      fail(409, 'O pedido mudou em outro dispositivo. Atualize a lista e abra o pedido novamente.');
    }
    let label;
    if (action === 'edit-order') {
      if (body.date !== order.due_date) validateDate(body.date);
      if (!['manha', 'tarde'].includes(body.period)) fail(400, 'Selecione um período válido.');
      const customer = {
        ...order.customer,
        ...customerFrom({ ...body, mode: order.mode }, text(body.customer?.ba, 80))
      };
      if (order.mode === 'delivery' && !customer.neighborhood) fail(400, 'Informe o bairro da entrega.');
      await connection.query(`update ${schema}.orders set customer=$2::jsonb,due_date=$3,period=$4,
        admin_revision=admin_revision+1,updated_at=now() where id=$1`, [order.id, JSON.stringify(customer), body.date, body.period]);
      label = 'Dados do pedido atualizados';
    } else if (action === 'archive-order') {
      if (typeof body.archive !== 'boolean') fail(400, 'Alteração inválida.');
      if (body.archive && !['done','cancelled'].includes(order.fulfillment_status)) {
        fail(409, 'Cancele ou conclua o pedido antes de arquivar.');
      }
      await connection.query(`update ${schema}.orders set archived_at=case when $2 then now() else null end,
        admin_revision=admin_revision+1,updated_at=now() where id=$1`, [order.id, body.archive]);
      label = body.archive ? 'Pedido arquivado' : 'Pedido restaurado';
    } else {
      if (order.channel === 'online' || order.fulfillment_status !== 'new' || order.payment_status !== 'awaiting') {
        fail(409, 'O pedido não permite confirmação manual de pagamento.');
      }
      await connection.query(`update ${schema}.orders set payment_status='approved',admin_revision=admin_revision+1,
        updated_at=now() where id=$1`, [order.id]);
      label = 'Pagamento externo confirmado pela equipe';
    }
    await connection.query(`insert into ${schema}.events (order_id,label,seen) values ($1,$2,true)`, [order.id, label + ' · ' + admin.username]);
    return { ok: true };
  });
}
