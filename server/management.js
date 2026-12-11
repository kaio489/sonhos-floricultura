import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const roles = new Set(['sales', 'production', 'delivery', 'viewer']);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
const reserved = new Set(['leka', 'admin', 'administrator', 'root']);
const reads = ['dashboard', 'history', 'logout'];
const sales = ['create-manual', 'edit-order', 'mark-paid', 'transition', 'seen', 'stock', 'manual-products'];
const production = ['transition', 'move-stock', 'stock'];
const allowed = {
  sales: new Set([...reads, ...sales]),
  production: new Set([...reads, ...production]),
  delivery: new Set([...reads, 'transition']),
  viewer: new Set([...reads, 'stock'])
};
export const managementActions = ['financial', 'expenses', 'save-expense', 'void-expense', 'stock', 'save-stock',
  'move-stock', 'staff', 'save-staff', 'manual-products'];

export function canUse(role, action, body) {
  if (role === 'owner') return true;
  if (!allowed[role]?.has(action)) return false;
  if (action !== 'transition') return true;
  return {
    sales: ['cancelled', 'preparing'],
    production: ['preparing', 'ready'],
    delivery: ['out', 'done']
  }[role]?.includes(body.status) === true;
}

export async function staffPassword(password, saved) {
  const [salt, prior] = saved?.split(':') ?? [randomBytes(24).toString('hex'), null];
  if (saved && (!/^[a-f0-9]{48}$/.test(salt) || !/^[a-f0-9]{128}$/.test(prior ?? ''))) return false;
  const derived = await scrypt(password, salt, 64);
  return prior ? timingSafeEqual(Buffer.from(prior, 'hex'), derived) : salt + ':' + derived.toString('hex');
}

function validDate(value) {
  if (!dateFormat.test(value ?? '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
function period(body, fail) {
  if (!validDate(body.from) || !validDate(body.to) || body.from > body.to ||
      (Date.parse(body.to) - Date.parse(body.from)) / 86400000 > 366) fail(400, 'Selecione um período de até um ano.');
  return [body.from, body.to];
}
function requiredText(value, max, fail) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, 'Confira os campos obrigatórios.');
  return value.trim();
}
function integer(value, min, max, fail) {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, 'Informe um valor válido.');
  return value;
}

export function management({ query, transaction, fail, mode, publishedCatalog }) {
  async function financial(body) {
    const dates = period(body, fail);
    const [orders, costs] = await Promise.all([
      query(`select count(*)::int as orders,
        coalesce(sum(total_cents) filter (where payment_status='approved'),0)::text as received,
        coalesce(sum(total_cents) filter (where payment_status in ('awaiting','processing','pending','in_process','authorized')),0)::text as pending,
        count(*) filter (where payment_status='approved')::int as paid
        from sonhos_shop.orders where provider_mode=$3 and fulfillment_status<>'cancelled'
          and created_at >= ($1::date::timestamp at time zone 'America/Sao_Paulo')
          and created_at < (($2::date+1)::timestamp at time zone 'America/Sao_Paulo')`, [...dates, mode]),
      query(`select coalesce(sum(amount_cents),0)::text as total from sonhos_shop.expenses
        where expense_date between $1 and $2 and voided_at is null`, dates)
    ]);
    return { ...orders.rows[0], expenses: costs.rows[0].total, mode };
  }
  async function expenses(body) {
    const [from, to] = period(body, fail);
    const offset = integer(body.offset ?? 0, 0, 100000, fail);
    const result = await query(`select id, description, category, expense_date, amount_cents, updated_at from sonhos_shop.expenses
      where expense_date between $1 and $2 and voided_at is null order by expense_date desc,id desc limit 41 offset $3`, [from, to, offset]);
    return { rows: result.rows.slice(0,40), more: result.rows.length > 40 };
  }
  async function saveExpense(body) {
    const description = requiredText(body.description, 140, fail);
    const category = requiredText(body.category, 60, fail);
    const amount = integer(body.amount, 1, 100000000, fail);
    if (!validDate(body.date)) fail(400, 'Informe a data da despesa.');
    const values = [description, category, body.date, amount];
    if (!body.id) {
      await query('insert into sonhos_shop.expenses (description,category,expense_date,amount_cents) values ($1,$2,$3,$4)', values);
    } else {
      if (!uuid.test(body.id) || !Number.isFinite(Date.parse(body.version))) fail(400, 'Despesa inválida.');
      const r = await query(`update sonhos_shop.expenses set description=$1,category=$2,expense_date=$3,amount_cents=$4,updated_at=date_trunc('millisecond',clock_timestamp())
        where id=$5 and voided_at is null and date_trunc('millisecond',updated_at)=$6::timestamptz`, [...values,body.id,body.version]);
      if (!r.rowCount) fail(409, 'A despesa mudou. Atualize a lista e confira antes de salvar.');
    }
    return { ok: true };
  }
  async function voidExpense(body) {
    if (!uuid.test(body.id) || !Number.isFinite(Date.parse(body.version))) fail(400, 'Despesa inválida.');
    const r = await query(`update sonhos_shop.expenses set voided_at=now() where id=$1 and voided_at is null
      and date_trunc('millisecond',updated_at)=$2::timestamptz`, [body.id,body.version]);
    if (!r.rowCount) fail(409, 'A despesa mudou. Atualize a lista.');
    return { ok: true };
  }
  async function stock() {
    const [items, moves] = await Promise.all([
      query('select * from sonhos_shop.stock_items where active order by lower(name),id'),
      query(`select m.id,m.item_id,m.movement,m.note,m.operator,m.created_at,i.name,i.unit
        from sonhos_shop.stock_moves m join sonhos_shop.stock_items i on i.id=m.item_id order by m.id desc limit 30`)
    ]);
    return { items: items.rows, moves: moves.rows };
  }
  async function saveStock(body, admin) {
    const name = requiredText(body.name, 110, fail);
    const category = typeof body.category === 'string' ? body.category.trim().slice(0, 60) : '';
    const unit = requiredText(body.unit, 25, fail);
    const minimum = integer(body.minimum, 0, 1000000000, fail) / 1000;
    if (body.id) {
      if (!uuid.test(body.id) || !Number.isFinite(Date.parse(body.version))) fail(400, 'Item inválido.');
      const r = await query(`update sonhos_shop.stock_items set name=$2,category=$3,unit=$4,minimum=$5,
        active=$6,updated_at=date_trunc('millisecond',clock_timestamp()) where id=$1 and active and date_trunc('millisecond',updated_at)=$7::timestamptz`,
        [body.id,name,category,unit,minimum,body.active !== false,body.version]);
      if (!r.rowCount) fail(409, 'O item mudou. Atualize o estoque.');
    } else {
      const initial = integer(body.initial ?? 0, 0, 1000000000, fail) / 1000;
      await transaction(async client => {
        const {rows:[item]} = await client.query(`insert into sonhos_shop.stock_items (name,category,unit,quantity,minimum)
          values ($1,$2,$3,$4,$5) returning id`, [name,category,unit,initial,minimum]);
        if (initial) await client.query('insert into sonhos_shop.stock_moves (item_id,movement,note,operator) values ($1,$2,$3,$4)',
          [item.id,initial,'Saldo inicial',admin.username]);
      });
    }
    return {ok:true};
  }
  async function moveStock(body, admin) {
    if (!uuid.test(body.id)) fail(400, 'Selecione um item.');
    const movement = integer(body.movement, -1000000000, 1000000000, fail)/1000;
    if (!movement) fail(400, 'A quantidade deve ser maior que zero.');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 150) : '';
    await transaction(async client => {
      const r = await client.query(`update sonhos_shop.stock_items set quantity=quantity+$2::numeric,
        updated_at=date_trunc('millisecond',clock_timestamp()) where id=$1 and active and quantity+$2::numeric>=0`, [body.id,movement]);
      if (!r.rowCount) fail(409, 'Item indisponível ou saldo insuficiente.');
      await client.query('insert into sonhos_shop.stock_moves (item_id,movement,note,operator) values ($1,$2,$3,$4)',[body.id,movement,note,admin.username]);
    });
    return {ok:true};
  }
  async function staff() {
    const r = await query('select id,username,display_name,role,enabled from sonhos_shop.staff_accounts order by display_name,id');
    return r.rows;
  }
  async function saveStaff(body, admin) {
    const username = requiredText(body.username, 40, fail).toLowerCase();
    const name = requiredText(body.name, 85, fail);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(username) || reserved.has(username) || username === admin.username.toLowerCase() ||
        !roles.has(body.role) || (body.id && !uuid.test(body.id))) fail(400, 'Confira o usuário e a função escolhida.');
    if ((!body.id || password) && (password.length < 10 || password.length > 100)) fail(400, 'Use uma senha entre 10 e 100 caracteres.');
    const encoded = password ? await staffPassword(password) : null;
    try {
      if (!body.id) {
        await query('insert into sonhos_shop.staff_accounts (username,display_name,password_hash,role,enabled) values ($1,$2,$3,$4,$5)',
          [username,name,encoded,body.role,body.enabled === true]);
      } else {
        await transaction(async client => {
          const r = await client.query(`update sonhos_shop.staff_accounts set username=$2,display_name=$3,password_hash=coalesce($4,password_hash),
            role=$5,enabled=$6 where id=$1`, [body.id,username,name,encoded,body.role,body.enabled === true]);
          if (!r.rowCount) fail(404, 'Usuário não encontrado.');
          await client.query('delete from sonhos_shop.admin_sessions where staff_id=$1', [body.id]);
        });
      }
    } catch (error) {
      if (error.code === '23505') fail(409, 'Esse nome de usuário já está em uso.');
      throw error;
    }
    return { ok: true };
  }
  return {
    financial, expenses, 'save-expense':saveExpense, 'void-expense':voidExpense, stock, 'save-stock':saveStock, 'move-stock':moveStock,
    staff, 'save-staff':saveStaff, 'manual-products':publishedCatalog
  };
}
