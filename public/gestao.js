(() => {
  'use strict';
  const icons = {
    overview: '<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"/>',
    sales: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 4h8m-8 4h4"/>',
    history: '<path d="M3 12a9 9 0 1 1 2 6m-2-2v-4h4m5-5v6l4 2"/>',
    production: '<path d="M12 21v-8m0 4c-5 0-7-3-7-5 3 0 5 1 7 4m0 1c5 0 7-3 7-5-3 0-5 1-7 4m0-3c-5-2-7-5-4-7 2-1 3 0 4 2 1-2 2-3 4-2 3 2 1 5-4 7z"/>',
    delivery: '<path d="M2 5h13v13H2zm13 4h4l3 4v5h-7M7 18v2m11-2v2M4 20h6m6 0h4"/>',
    stock: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10M7 5l9 4"/>',
    financial: '<path d="M3 20h18M5 16v-5m5 5V5m5 11V8m4 8V3"/>',
    expenses: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-14 5h4"/>',
    catalog: '<path d="M5 7h14l2 14H3zM8 8V5a4 4 0 0 1 8 0v3"/>',
    staff: '<circle cx="9" cy="7" r="3"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m1-16a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3"/>'
  };
  const groups = [
    ['Operação', [['overview','Painel'],['sales','Vendas'],['history','Histórico de pedidos'],['production','Produção'],['delivery','Entregas']]],
    ['Gestão', [['stock','Estoque'],['financial','Financeiro'],['expenses','Despesas'],['catalog','Catálogo'],['staff','Usuários e senhas']]]
  ];
  const titles = {
    overview: ['Painel','Resumo da operação da Sonhos.'],
    sales: ['Vendas','Pedidos em aberto, atendimento e pagamentos.'],
    history: ['Histórico de pedidos','Pedidos concluídos, cancelados e arquivados.'],
    production: ['Produção','Fila de preparo ordenada pela data de atendimento.'],
    delivery: ['Entregas','Acompanhe as entregas e retiradas que estão prontas.'],
    stock: ['Estoque','Controle de flores e insumos com registro de movimentações.'],
    financial: ['Financeiro','Totais por data do pedido, sem conciliação bancária.'],
    expenses: ['Despesas','Registre e consulte os custos da loja.'],
    catalog: ['Catálogo','Produtos exibidos no site.'],
    staff: ['Usuários e senhas','Gerencie os acessos da equipe.'],
    alerts: ['Notificações','Atualizações dos pedidos da Sonhos.'],
    'store-admin': ['Dados da loja','Contatos e endereço exibidos no site.'],
    shipping: ['Taxas de entrega','Bairros e valores da entrega.'],
    payments: ['Mercado Pago','Configuração de pagamentos no site.']
  };
  const scopes = {
    owner: Object.keys(titles),
    sales: ['sales','history','alerts','stock'],
    production:['production','stock'],
    delivery:['delivery'],
    viewer:['overview','sales','history','production','delivery','stock','alerts']
  };
  const roleLabels = {sales:'Vendas',production:'Produção',delivery:'Entregas',viewer:'Visualizador'};
  const orderViews = ['sales','history','production','delivery'];
  const quantity = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3});
  const displayDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'});
  const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  const sectionButton = ([key,label]) => `<button type="button" class="gestao-tab" data-gestao-tab="${key}" aria-current="false">${svg(key)}<span>${label}</span></button>`;
  const field = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
  const reports = () => `<form class="gestao-period" data-report><label>Período<select name="preset"><option value="month">Este mês</option><option value="today">Hoje</option><option value="week">Esta semana</option><option value="range">Personalizado</option></select></label>
    ${field('De','from','type="date" required')}${field('Até','to','type="date" required')}<button class="shop-button alt">Aplicar</button></form>`;
  const escRoles = Object.entries(roleLabels).map(([key,label])=>`<option value="${key}">${label}</option>`).join('');
  const formSpec = {
    expense: [`${field('Descrição','description','required maxlength="140"')}${field('Categoria','category','required maxlength="60"')}
      ${field('Data','date','type="date" required')}${field('Valor em R$','amount','type="number" min=".01" max="1000000" step=".01" required')}`,'Salvar despesa'],
    stock: [`${field('Item','name','required maxlength="110"')}${field('Categoria','category','maxlength="60"')}
      ${field('Unidade (un., pacote, m)','unit','required maxlength="25"')}${field('Estoque mínimo','minimum','type="number" min="0" max="1000000" step=".001" required')}
      ${field('Saldo inicial','initial','type="number" min="0" max="1000000" step=".001"')}`,'Salvar item'],
    movement: [`<label>Movimentação<select name="direction"><option value="1">Entrada</option><option value="-1">Saída</option></select></label>
      ${field('Quantidade','quantity','type="number" min=".001" max="1000000" step=".001" required')}${field('Motivo','note','maxlength="150"')}`,'Registrar movimento'],
    staff: [`${field('Nome','name','maxlength="85" required')}${field('Usuário','username','maxlength="40" required autocomplete="off"')}
      <label>Função<select name="role">${escRoles}</select></label>${field('Senha','password','type="password" minlength="10" maxlength="100" autocomplete="new-password"')}
      <label class="admin-inline"><input type="checkbox" name="enabled" checked> Acesso ativo</label>`,'Salvar acesso']
  };

  window.SonhosManagement = ({ $, s, panel, filters, handle, feedback, refresh, loadProductList, loadStoreForm, loadZones, loadPayments, resetOffset }) => {
    const esc = s.escape;
    const legacySections = ['list','catalog-admin','store-admin','alerts','payments','shipping'];
    const targetOf = { catalog:'catalog-admin' };
    let role = '', active = 'overview', counters = {}, finance, expenseRows = [], stockItems = [], staffRows = [];
    let expenseOffset = 0, epoch = 0, editing;
    let report = { preset:'month', ...getPeriod('month') };
    const header = panel.querySelector('.shop-spread');
    header.className = 'gestao-header';
    header.innerHTML = `<div><h2 id="gestao-title"></h2><p id="gestao-subtitle"></p></div>
      <div class="gestao-header-actions"><button type="button" class="shop-button alt" data-gestao-tab="alerts">Notificações <span id="alert-count"></span></button>
      <details class="gestao-settings"><summary>${svg('settings')} Configurações</summary><div>
      <button type="button" data-gestao-tab="store-admin">Dados da loja</button><button type="button" data-gestao-tab="shipping">Taxas de entrega</button><button type="button" data-gestao-tab="payments">Mercado Pago</button></div></details>
      <button type="button" class="shop-button alt" id="reload">Atualizar</button></div>`;
    $('list').querySelector('.admin-section-head').classList.add('gestao-order-actions');
    $('list').querySelector('.admin-section-head > div').hidden = true;
    $('list').querySelector('.shop-stats').hidden = true;
    filters.elements.payment.add(new Option('Pagamento pendente (todos)','pending-group'));
    const archive = filters.elements.archived;
    archive.replaceChildren(new Option('Todos',''),new Option('Somente arquivados','yes'),new Option('Sem arquivados','no'));
    const sidebar = document.createElement('nav');
    sidebar.className = 'gestao-sidebar';
    sidebar.setAttribute('aria-label','Menu do painel');
    sidebar.innerHTML = `<button type="button" class="gestao-menu-toggle" aria-controls="gestao-menu-links" aria-expanded="false">
      ${svg('overview')} <span>Menu do painel</span><strong></strong></button><div class="gestao-menu-links" id="gestao-menu-links">
      ${groups.map(([label, tabs]) => `<div class="gestao-menu"><p>${label}</p>${tabs.map(sectionButton).join('')}</div>`).join('')}</div>`;
    const menuToggle = sidebar.querySelector('.gestao-menu-toggle');
    function toggleMenu(open) {
      sidebar.classList.toggle('menu-open', open);
      menuToggle.setAttribute('aria-expanded', String(open));
    }
    menuToggle.addEventListener('click', () => toggleMenu(menuToggle.getAttribute('aria-expanded') !== 'true'));
    sidebar.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
        toggleMenu(false);
        menuToggle.focus();
      }
    });
    panel.prepend(sidebar);
    $('reload').onclick = reload;
    const section = document.createElement('section');
    section.id = 'gestao-work';
    section.className = 'shop-flow';
    panel.append(section);
    const modal = document.createElement('dialog');
    modal.className = 'shop-box admin-dialog gestao-dialog';
    modal.setAttribute('aria-labelledby','gestao-dialog-title');
    panel.append(modal);

    function getPeriod(preset) {
      const today = displayDate.format(new Date());
      if (preset === 'today') return {from:today,to:today};
      if (preset === 'week') {
        const monday = new Date(today + 'T12:00:00Z');
        monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
        return {from:monday.toISOString().slice(0,10),to:today};
      }
      return {from:today.slice(0,7)+'-01',to:today};
    }
    function metrics(values) {
      return `<div class="gestao-metrics">${values.map(([label,value,icon,tone])=>`<div class="gestao-metric ${tone || ''}">
        ${svg(icon)}<span>${label}</span><strong>${value}</strong></div>`).join('')}</div>`;
    }
    function table(headers, rows, empty) {
      if (!rows.length) return `<p class="shop-box shop-muted">${empty}</p>`;
      return `<div class="gestao-table"><table role="table"><thead role="rowgroup"><tr role="row">${headers.map(h=>`<th role="columnheader" scope="col">${h}</th>`).join('')}</tr></thead>
        <tbody role="rowgroup">${rows.map(cells=>`<tr role="row">${cells.map((value,i)=>`<td role="cell"><span aria-hidden="true" class="gestao-cell-label">${headers[i]}</span><div>${value}</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    const actionButton = (command,id,label) => `<button type="button" class="shop-button alt" data-gestao-action="${command}" data-id="${esc(id)}">${label}</button>`;
    const newButton = (command,label) => `<button type="button" class="shop-button" data-gestao-action="${command}">${label}</button>`;
    function overview() {
      const {waiting=0,production=0,delivery=0,done=0,overdue=0} = counters;
      return metrics([['Aguardando pagamento',waiting,'sales','tone-rose'],['Na produção',production,'production','tone-gold'],
        ['Entregas e retiradas',delivery,'delivery','tone-green'],['Concluídos',done,'history','tone-blue']]) +
        `<div class="gestao-overview"><section class="shop-box"><h3>Filas de atendimento</h3>
          <button type="button" data-gestao-tab="sales" data-pending="true">Aguardando pagamento <strong>${waiting}</strong></button>
          <button type="button" data-gestao-tab="production">Aguardando produção <strong>${production}</strong></button>
          <button type="button" data-gestao-tab="delivery">Saída ou retirada <strong>${delivery}</strong></button></section>
          <section class="shop-box gestao-attention"><h3>Atenção hoje</h3><strong>${overdue}</strong><p>${overdue === 1 ? 'pedido vencido em andamento' : 'pedidos vencidos em andamento'}</p></section></div>`;
    }
    function financialView() {
      if (!finance) return reports();
      const received = Number(finance.received), expenses = Number(finance.expenses), pending = Number(finance.pending);
      return reports() + metrics([['Pagamentos confirmados',s.currency(received),'financial','tone-green'],
        ['A receber',s.currency(pending),'sales','tone-gold'],['Despesas lançadas',s.currency(expenses),'expenses','tone-rose'],
        ['Saldo após despesas',s.currency(received-expenses),'financial','tone-blue']]) +
        `<section class="shop-box gestao-summary"><strong>${finance.orders}</strong> pedidos no período · <strong>${finance.paid}</strong> com pagamento confirmado · Ticket médio dos pagos <strong>${s.currency(finance.paid ? Math.round(received/finance.paid) : 0)}</strong></section>`;
    }
    function expenseView(result) {
      expenseRows = result.rows;
      return `<div class="gestao-tools">${reports()}${newButton('new-expense','Lançar despesa')}</div>` +
        table(['Data','Descrição','Categoria','Valor','Ações'],expenseRows.map(row=>[s.date(row.expense_date),esc(row.description),
          esc(row.category),s.currency(row.amount_cents),actionButton('edit-expense',row.id,'Editar')+' '+actionButton('void-expense',row.id,'Estornar')]),
          'Nenhuma despesa neste período.') +
        `<div class="shop-row"><button type="button" class="shop-button alt" data-gestao-action="expense-prev" ${expenseOffset ? '' : 'disabled'}>Anterior</button>
          <span>Página ${expenseOffset/40+1}</span><button type="button" class="shop-button alt" data-gestao-action="expense-next" ${result.more ? '' : 'disabled'}>Próxima</button></div>`;
    }
    function stockView(result) {
      stockItems = result.items;
      const low = stockItems.filter(item=>Number(item.quantity)<=Number(item.minimum)).length;
      return metrics([['Itens ativos',stockItems.length,'stock','tone-blue'],['No mínimo ou abaixo',low,'stock','tone-gold']]) +
        (isOwner()?`<div class="gestao-tools">${newButton('new-stock','Cadastrar item')}</div>`:'') +
        table(['Item','Categoria','Saldo','Mínimo','Ações'],stockItems.map(row=>[
          `<strong>${esc(row.name)}</strong>${Number(row.quantity)<=Number(row.minimum)?'<span class="gestao-low">Estoque baixo</span>':''}`,
          esc(row.category || '—'),quantity.format(row.quantity)+' '+esc(row.unit),quantity.format(row.minimum),
          (isOwner()||role==='production'?actionButton('move-stock',row.id,'Movimentar'):'')+
          (isOwner()?' '+actionButton('edit-stock',row.id,'Editar'):'')]),'Nenhum insumo cadastrado.') +
        '<h3>Movimentações recentes</h3>' +
        table(['Data e hora','Item','Variação','Motivo','Responsável'],result.moves.map(row=>[s.time(row.created_at),esc(row.name),
          (Number(row.movement)>0?'+':'')+quantity.format(row.movement)+' '+esc(row.unit),esc(row.note || '—'),esc(row.operator)]),'Nenhuma movimentação registrada.');
    }
    function staffView(result) {
      staffRows = result;
      return `<div class="gestao-tools">${newButton('new-staff','Novo usuário')}</div>` +
        table(['Nome','Usuário','Função','Situação','Ações'],result.map(row=>[esc(row.display_name),esc(row.username),
          esc(roleLabels[row.role]),row.enabled?'Ativo':'Desativado',actionButton('edit-staff',row.id,'Editar')]),'Nenhum acesso adicional. O acesso principal da loja continua disponível.');
    }
    function isOwner() { return role === 'owner'; }
    function canSell() { return isOwner() || role === 'sales'; }
    function canTransition(status) {
      return Boolean(status && (isOwner() || {sales:['cancelled','preparing'],production:['preparing','ready'],delivery:['out','done']}[role]?.includes(status)));
    }
    function applyRole() {
      const allowed = scopes[role] || [];
      sidebar.querySelectorAll('[data-gestao-tab]').forEach(button => button.hidden = !allowed.includes(button.dataset.gestaoTab));
      sidebar.querySelectorAll('.gestao-menu').forEach(group => group.hidden = !group.querySelector('button:not([hidden])'));
      header.querySelector('[data-gestao-tab=alerts]').hidden = !allowed.includes('alerts');
      header.querySelector('details').hidden = !isOwner();
      $('mark-read').hidden = !canSell();
    }
    function showStructure() {
      $('gestao-title').textContent = titles[active][0];
      menuToggle.querySelector('strong').textContent = titles[active][0];
      $('gestao-subtitle').textContent = titles[active][1];
      const orderView = orderViews.includes(active);
      const sectionId = orderView ? 'list' : targetOf[active] || active;
      legacySections.forEach(id=>$(id).hidden = sectionId !== id);
      section.hidden = legacySections.includes(sectionId);
      $('new-order').hidden = !canSell() || active !== 'sales';
      archive.closest('label').hidden = active !== 'history';
      filters.elements.fulfillment.closest('label').hidden = false;
      sidebar.querySelectorAll('[data-gestao-tab]').forEach(button=>button.setAttribute('aria-current',button.dataset.gestaoTab===active?'page':'false'));
      if (active === 'overview') section.innerHTML = overview();
    }
    function populateReport() {
      const form = section.querySelector('[data-report]');
      if (form) for (const [key,value] of Object.entries(report)) form.elements[key].value = value;
    }
    async function reload() {
      const view = active, ticket = ++epoch;
      try {
        if (view === 'overview' || view === 'alerts' || orderViews.includes(view)) { await refresh(); return; }
        if (view === 'catalog') return await loadProductList();
        if (view === 'store-admin') return await loadStoreForm();
        if (view === 'shipping') return await loadZones();
        if (view === 'payments') return await loadPayments();
        const args = view === 'expenses' || view === 'financial' ? {...report,offset:expenseOffset} : {};
        const result = await s.request(view, args);
        if (ticket !== epoch || view !== active) return;
        if (view === 'financial') finance = result;
        section.innerHTML = {financial:financialView,expenses:expenseView,stock:stockView,staff:staffView}[view](result);
        populateReport();
      } catch (error) { if (ticket === epoch) handle(error); }
    }
    function update(data) {
      const first = role !== (data.role || 'owner');
      role = data.role || 'owner';
      counters = data.counters;
      if (first) {
        if (!scopes[role].includes(active)) active = scopes[role][0];
        applyRole();
        showStructure();
      }
      if (active === 'overview') section.innerHTML = overview();
    }
    function reset() {
      role = '';
      active = 'overview';
      toggleMenu(false);
      epoch++;
      finance = null;
      stockItems = [];
      expenseRows = [];
      staffRows = [];
      expenseOffset = 0;
      if (modal.open) modal.close();
      section.replaceChildren();
      filters.reset();
      resetOffset();
    }
    function openTab(tab, pending = false) {
      if (!scopes[role]?.includes(tab)) return;
      if (tab === active) return;
      active = tab;
      resetOffset();
      filters.reset();
      if (pending) filters.elements.payment.value = 'pending-group';
      if (tab === 'expenses') expenseOffset = 0;
      section.innerHTML = '<p class="shop-muted" role="status">Carregando…</p>';
      feedback();
      showStructure();
      reload();
    }

    function editForm(type, item) {
      const [fields, submit] = formSpec[type];
      const title = {stock:item?'Editar insumo':'Novo insumo',movement:'Movimentar estoque',
        staff:item?'Editar usuário':'Novo usuário',expense:item?'Editar despesa':'Lançar despesa'}[type];
      editing = { type, item };
      modal.innerHTML = `<div class="shop-row shop-spread"><h3 id="gestao-dialog-title">${title}</h3>
        <form method="dialog"><button class="shop-button alt">Fechar</button></form></div>
        <form class="shop-flow" data-gestao-form><div class="admin-fields">${fields}</div><p class="shop-error" role="status" hidden></p>
        <div>${newButton('save-form',submit).replace('type="button"','type="submit"')}</div></form>`;
      const form = modal.querySelector('[data-gestao-form]'), f = form.elements;
      if (type === 'expense') {
        f.date.value = item?.expense_date || displayDate.format(new Date());
        if (item) { f.description.value=item.description; f.category.value=item.category; f.amount.value=(item.amount_cents/100).toFixed(2); }
      }
      if (type === 'stock') {
        f.minimum.value = item?.minimum ?? 0;
        if (item) {
          f.name.value=item.name; f.category.value=item.category; f.unit.value=item.unit;
          f.initial.closest('label').hidden=true;
        }
      }
      if (type === 'staff') {
        f.password.required = !item;
        if (item) {
          f.password.placeholder='Preencha para trocar a senha';
          f.name.value=item.display_name; f.username.value=item.username; f.role.value=item.role; f.enabled.checked=item.enabled;
        }
      }
      modal.showModal();
    }

    panel.addEventListener('click', async event => {
      const nav = event.target.closest('[data-gestao-tab]');
      if (nav) {
        const closeMobileMenu = sidebar.contains(nav) && menuToggle.getAttribute('aria-expanded') === 'true';
        openTab(nav.dataset.gestaoTab, nav.dataset.pending === 'true');
        if (closeMobileMenu) {
          toggleMenu(false);
          menuToggle.focus({ preventScroll: true });
        }
        header.querySelector('details').open = false;
        return;
      }
      const b = event.target.closest('[data-gestao-action]');
      if (!b || b.disabled) return;
      const {gestaoAction:cmd,id} = b.dataset;
      const expense = expenseRows.find(x=>x.id===id), stock = stockItems.find(x=>x.id===id), user = staffRows.find(x=>x.id===id);
      if (cmd === 'new-expense' || cmd === 'edit-expense' && expense) editForm('expense', expense);
      if (cmd === 'new-stock' || cmd === 'edit-stock' && stock) editForm('stock', stock);
      if (cmd === 'move-stock' && stock) editForm('movement', stock);
      if (cmd === 'new-staff' || cmd === 'edit-staff' && user) editForm('staff', user);
      if (cmd === 'expense-next' || cmd === 'expense-prev') {
        expenseOffset = Math.max(0,expenseOffset + (cmd === 'expense-next' ? 40 : -40));
        return reload();
      }
      if (cmd === 'void-expense' && expense && confirm('Estornar esta despesa? Ela será retirada dos totais.')) {
        b.disabled = true;
        try {
          await s.request('void-expense',{id,version:expense.updated_at});
          expenseOffset = 0;
          await reload();
          feedback('Despesa estornada.');
        } catch (error) { handle(error); }
        finally { b.disabled = false; }
      }
    });
    panel.addEventListener('change', event => {
      const input = event.target;
      if (!input.closest('[data-report]')) return;
      if (input.name === 'from' || input.name === 'to') { input.form.elements.preset.value='range'; return; }
      if (input.name !== 'preset' || input.value === 'range') return;
      const dates = getPeriod(input.value);
      input.form.elements.from.value = dates.from;
      input.form.elements.to.value = dates.to;
    });
    panel.addEventListener('submit', async event => {
      const form = event.target;
      if (form.matches('[data-report]')) {
        event.preventDefault();
        report = Object.fromEntries(new FormData(form));
        expenseOffset = 0;
        return reload();
      }
      if (!form.matches('[data-gestao-form]')) return;
      event.preventDefault();
      const {type,item} = editing;
      const values = Object.fromEntries(new FormData(form));
      const b = form.querySelector('button[type=submit]'), status = form.querySelector('[role=status]');
      b.disabled = true;
      const action = {stock:'save-stock',movement:'move-stock',expense:'save-expense',staff:'save-staff'}[type];
      const payload = {...values,id:item?.id,version:item?.updated_at};
      if (type === 'stock') {
        payload.minimum = Math.round(Number(values.minimum)*1000);
        payload.initial = Math.round(Number(values.initial)*1000);
      }
      if (type === 'movement') payload.movement=Math.round(Number(values.quantity)*1000)*Number(values.direction);
      if (type === 'expense') payload.amount=Math.round(Number(values.amount)*100);
      if (type === 'staff') payload.enabled=Boolean(values.enabled);
      try {
        await s.request(action,payload);
        if (type === 'expense') {
          expenseOffset=0;
          if (values.date < report.from || values.date > report.to) report = {preset:'range',from:values.date,to:values.date};
        }
        form.reset();
        modal.close();
        await reload();
        feedback(type === 'movement' ? 'Movimentação registrada.' : 'Alterações salvas.');
      } catch (error) {
        if (error.status === 401) handle(error);
        else { status.hidden=false; status.textContent=error.message; }
      } finally { b.disabled=false; }
    });

    return {
      update, reset, reload, isOwner, canSell, canTransition,
      queue: () => orderViews.includes(active) ? active : '',
      archived: () => active === 'history' ? archive.value : ''
    };
  };
})();
