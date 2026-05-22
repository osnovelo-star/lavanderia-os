const STATUS_LABEL = {
  ABIERTO: "Abierto",
  LAVADO: "Lavado",
  SECO: "Seco",
  EN_PROCESO: "En proceso",
  LISTO: "Listo",
  ENTREGADO: "Entregado",
  CERRADO: "Cerrado",
};

/** Flujo de estados por línea según tipo de servicio. */
const LINE_FLOW_BY_TYPE = {
  LAVANDERIA: ["ABIERTO", "LAVADO", "SECO", "LISTO"],
  TINTORERIA: ["ABIERTO", "LAVADO", "LISTO"],
  PLANCHADO: ["ABIERTO", "LISTO"],
  OTRO: ["LISTO"],
};

function nextLineStatusForType(serviceType, current) {
  const flow = LINE_FLOW_BY_TYPE[serviceType] || LINE_FLOW_BY_TYPE.LAVANDERIA;
  const i = flow.indexOf(current);
  if (i < 0 || i >= flow.length - 1) return null;
  return flow[i + 1];
}

/** Líneas que impiden marcar la orden como Listo. */
function linesNotReadyForOrderListo(lines) {
  return (lines || []).filter((l) => (l.status || "ABIERTO") !== "LISTO");
}

function alertLinesNotReadyForListo(pendingLines) {
  const list = pendingLines
    .map((l) => `• ${l.serviceName} — ${STATUS_LABEL[l.status] || l.status}`)
    .join("\n");
  window.alert(
    `No se puede marcar la orden como Listo.\n\nLíneas que aún no están en Listo:\n${list}\n\nAvance cada línea hasta Listo e intente de nuevo.`
  );
}

const TYPE_LABEL = {
  LAVANDERIA: "Lavandería",
  TINTORERIA: "Tintorería",
  PLANCHADO: "Planchado",
  OTRO: "Otro",
};

const PAYMENT_METHOD_LABEL = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  GARANTIA: "Garantía",
  OTRO: "Otro",
};

function paymentMethodSelectOptions(selected = "EFECTIVO") {
  return Object.keys(PAYMENT_METHOD_LABEL)
    .map(
      (m) =>
        `<option value="${m}" ${m === selected ? "selected" : ""}>${PAYMENT_METHOD_LABEL[m]}</option>`
    )
    .join("");
}

function formatMoney(n) {
  return Number(n || 0).toFixed(2);
}

function cutSummaryGrid(cut, { closed = false } = {}) {
  const diff =
    closed && cut.cashEnd != null
      ? Math.round((cut.cashEnd - cut.expectedCashEnd) * 100) / 100
      : null;
  return `
    <div class="cut-summary-grid">
      <div class="cut-stat"><span>Efectivo inicio</span><strong>${formatMoney(cut.cashStart)}</strong></div>
      ${closed ? `<div class="cut-stat highlight"><span>Efectivo final</span><strong>${formatMoney(cut.cashEnd)}</strong></div>` : ""}
      <div class="cut-stat"><span>Ingresos efectivo</span><strong>${formatMoney(cut.totalEfectivo)}</strong></div>
      <div class="cut-stat"><span>Ingresos transferencia</span><strong>${formatMoney(cut.totalTransferencia)}</strong></div>
      <div class="cut-stat"><span>Ingresos tarjeta</span><strong>${formatMoney(cut.totalTarjeta)}</strong></div>
      <div class="cut-stat"><span>Ingresos garantía</span><strong>${formatMoney(cut.totalGarantia)}</strong></div>
      <div class="cut-stat"><span>Ingresos otro</span><strong>${formatMoney(cut.totalOtro)}</strong></div>
      <div class="cut-stat highlight"><span>Total ingresos</span><strong>${formatMoney(cut.totalIngresos)}</strong></div>
      <div class="cut-stat warn"><span>Gastos efectivo</span><strong class="amount-negative">-${formatMoney(cut.gastoEfectivo || 0)}</strong></div>
      <div class="cut-stat warn"><span>Gastos transferencia</span><strong class="amount-negative">-${formatMoney(cut.gastoTransferencia || 0)}</strong></div>
      <div class="cut-stat warn"><span>Gastos tarjeta</span><strong class="amount-negative">-${formatMoney(cut.gastoTarjeta || 0)}</strong></div>
      <div class="cut-stat warn"><span>Gastos garantía</span><strong class="amount-negative">-${formatMoney(cut.gastoGarantia || 0)}</strong></div>
      <div class="cut-stat warn"><span>Gastos otro</span><strong class="amount-negative">-${formatMoney(cut.gastoOtro || 0)}</strong></div>
      <div class="cut-stat warn"><span>Total gastos</span><strong class="amount-negative">-${formatMoney(cut.totalGastos || 0)}</strong></div>
      <div class="cut-stat highlight"><span>Total neto</span><strong>${formatMoney(cut.totalNeto ?? cut.totalIngresos)}</strong></div>
      ${!closed ? `<div class="cut-stat"><span>Efectivo esperado en caja</span><strong>${formatMoney(cut.expectedCashEnd)}</strong></div>` : ""}
      ${diff != null ? `<div class="cut-stat ${diff !== 0 ? "warn" : "highlight"}"><span>Diferencia caja</span><strong>${diff >= 0 ? "+" : ""}${formatMoney(diff)}</strong></div>` : ""}
    </div>
  `;
}

const DELIVERY_MODES = [
  "Si",
  "No",
  "UPAEP",
  "Cuartos Noria",
  "Cuartos Prados",
  "Cortesia",
];

function deliveryModeSelectOptions(selected) {
  const s = selected && DELIVERY_MODES.includes(String(selected)) ? String(selected) : "No";
  return DELIVERY_MODES.map(
    (v) => `<option value="${escapeHtml(v)}" ${v === s ? "selected" : ""}>${escapeHtml(v)}</option>`
  ).join("");
}

/** Datos del negocio en notas impresas */
const BUSINESS_INFO = {
  name: "Cleantap",
  address: "Prolongacion 11 Sur 5308 bis A Prados Agua Azul, Puebla",
  phone: "5539532872",
};

const workQueuePanelClickBound = new WeakMap();

const panels = {
  clients: document.getElementById("panel-clients"),
  services: document.getElementById("panel-services"),
  orders: document.getElementById("panel-orders"),
  newOrder: document.getElementById("panel-new-order"),
  orderDetail: document.getElementById("panel-order-detail"),
  cuts: document.getElementById("panel-cuts"),
  lavar: document.getElementById("panel-lavar"),
  secar: document.getElementById("panel-secar"),
};

let currentOrderId = null;

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...options.headers },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || res.statusText || "Error de red");
  }
  return data;
}

function setActiveTab(id) {
  document.querySelectorAll("nav.tabs button").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === id);
  });
  Object.values(panels).forEach((p) => p.classList.remove("active"));
  const map = {
    clients: panels.clients,
    services: panels.services,
    orders: panels.orders,
    newOrder: panels.newOrder,
    orderDetail: panels.orderDetail,
    cuts: panels.cuts,
    lavar: panels.lavar,
    secar: panels.secar,
  };
  (map[id] || panels.orders).classList.add("active");
}

function initTabs() {
  const nav = document.getElementById("tabs");
  const items = [
    { id: "orders", label: "Órdenes" },
    { id: "lavar", label: "Lavar" },
    { id: "secar", label: "Secar" },
    { id: "newOrder", label: "Nueva orden" },
    { id: "cuts", label: "Cortes / Caja" },
    { id: "clients", label: "Clientes" },
    { id: "services", label: "Servicios" },
  ];
  for (const { id, label } of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.tab = id;
    b.textContent = label;
    b.addEventListener("click", () => {
      setActiveTab(id);
      if (id === "orders") renderOrdersList();
      if (id === "lavar") renderLavarPanel();
      if (id === "secar") renderSecarPanel();
      if (id === "clients") renderClients();
      if (id === "services") renderServices();
      if (id === "newOrder") renderNewOrderForm();
      if (id === "cuts") renderCutsPanel();
    });
    nav.appendChild(b);
  }
}

function fillClientEditForm(client) {
  const form = panels.clients?.querySelector("#form-client-edit");
  if (!form || !client) return;
  form.querySelector('[name="id"]').value = String(client.id);
  form.querySelector('[name="name"]').value = client.name ?? "";
  form.querySelector('[name="phone"]').value = client.phone ?? "";
  form.querySelector('[name="address"]').value = client.address ?? "";
  form.querySelector('[name="notes"]').value = client.notes ?? "";
  form.querySelector('[name="active"]').checked = Boolean(client.active);
}

function showClientEditCard() {
  const card = panels.clients?.querySelector("#card-edit-client");
  if (card) {
    card.hidden = false;
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function hideClientEditCard() {
  const card = panels.clients?.querySelector("#card-edit-client");
  const form = panels.clients?.querySelector("#form-client-edit");
  if (card) card.hidden = true;
  if (form) form.reset();
}

function renderClients() {
  const el = panels.clients;
  el.innerHTML = `
    <div class="card">
      <h2>Nuevo cliente</h2>
      <form id="form-client">
        <div class="row">
          <label>Nombre<input name="name" required /></label>
          <label>Teléfono<input name="phone" /></label>
        </div>
        <label>Dirección<textarea name="address" rows="2" placeholder="Calle, número, colonia…"></textarea></label>
        <label>Notas<textarea name="notes"></textarea></label>
        <button type="submit" class="primary">Guardar cliente</button>
        <p class="msg" id="msg-client"></p>
      </form>
    </div>
    <div class="card" id="card-edit-client" hidden>
      <h2>Editar cliente</h2>
      <form id="form-client-edit">
        <input type="hidden" name="id" />
        <div class="row">
          <label>Nombre<input name="name" required /></label>
          <label>Teléfono<input name="phone" /></label>
        </div>
        <label>Dirección<textarea name="address" rows="2" placeholder="Calle, número, colonia…"></textarea></label>
        <label>Notas<textarea name="notes"></textarea></label>
        <label class="inline-check"><input type="checkbox" name="active" /> Cliente activo</label>
        <div class="row" style="margin-top:0.5rem;">
          <button type="submit" class="primary">Guardar cambios</button>
          <button type="button" class="ghost" id="btn-cancel-edit-client">Cancelar</button>
        </div>
        <p class="msg" id="msg-client-edit"></p>
      </form>
    </div>
    <div class="card">
      <h2>Clientes</h2>
      <p class="msg" id="msg-client-list"></p>
      <div id="table-clients"></div>
    </div>
  `;

  el.querySelector("#form-client").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const msg = el.querySelector("#msg-client");
    msg.textContent = "Guardando…";
    msg.classList.remove("error");
    try {
      await api("/api/clients", {
        method: "POST",
        body: JSON.stringify({
          name: fd.get("name"),
          phone: fd.get("phone") || "",
          address: fd.get("address") || "",
          notes: fd.get("notes") || "",
        }),
      });
      msg.textContent = "Cliente guardado.";
      e.target.reset();
      loadClientsTable();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("error");
    }
  });

  el.querySelector("#form-client-edit").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const id = Number(fd.get("id"));
    const msg = el.querySelector("#msg-client-edit");
    msg.textContent = "Guardando…";
    msg.classList.remove("error");
    try {
      await api(`/api/clients/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: fd.get("name"),
          phone: fd.get("phone") || "",
          address: fd.get("address") || "",
          notes: fd.get("notes") || "",
          active: fd.get("active") === "on",
        }),
      });
      msg.textContent = "Cambios guardados.";
      hideClientEditCard();
      loadClientsTable();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("error");
    }
  });

  el.querySelector("#btn-cancel-edit-client").addEventListener("click", () => {
    hideClientEditCard();
    el.querySelector("#msg-client-edit").textContent = "";
    el.querySelector("#msg-client-edit").classList.remove("error");
  });

  loadClientsTable();
}

async function loadClientsTable() {
  const host = panels.clients;
  if (!host) return;
  const tableHost = host.querySelector("#table-clients");
  const msg = host.querySelector("#msg-client-list");
  if (!tableHost) return;
  try {
    const { clients } = await api("/api/clients");
    if (!clients.length) {
      tableHost.innerHTML = "<p class=\"msg\">Sin clientes aún.</p>";
      return;
    }
    const rows = clients
      .map(
        (c) => `<tr data-id="${c.id}">
        <td>${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.phone)}</td>
        <td class="td-address">${escapeHtml(c.address || "") || "—"}</td>
        <td>${c.active ? "Sí" : "No"}</td>
        <td class="table-actions">
          <button type="button" class="ghost edit-client">Editar</button>
          <button type="button" class="ghost toggle-client" data-active="${c.active}">${c.active ? "Desactivar" : "Activar"}</button>
        </td>
      </tr>`
      )
      .join("");
    tableHost.innerHTML = `<table class="clients-table"><thead><tr><th>Nombre</th><th>Teléfono</th><th>Dirección</th><th>Activo</th><th>Acciones</th></tr></thead><tbody>${rows}</tbody></table>`;
    msg.textContent = "";
    tableHost.querySelectorAll(".edit-client").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tr = btn.closest("tr");
        const id = Number(tr.dataset.id);
        const row = clients.find((x) => x.id === id);
        if (!row) return;
        fillClientEditForm(row);
        showClientEditCard();
        const editMsg = host.querySelector("#msg-client-edit");
        if (editMsg) {
          editMsg.textContent = "";
          editMsg.classList.remove("error");
        }
      });
    });
    tableHost.querySelectorAll(".toggle-client").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tr = btn.closest("tr");
        const id = Number(tr.dataset.id);
        const row = clients.find((x) => x.id === id);
        if (!row) return;
        try {
          await api(`/api/clients/${id}`, {
            method: "PUT",
            body: JSON.stringify({ ...row, active: !row.active }),
          });
          loadClientsTable();
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    });
  } catch (e) {
    msg.textContent = e.message;
    msg.classList.add("error");
  }
}

const SERVICE_UNIT_LABEL = {
  pieza: "Pieza",
  kilogramo: "Kilogramo",
  servicio: "Servicio",
};

function isKilogramoUnit(unit) {
  const u = String(unit ?? "").trim().toLowerCase();
  return u === "kilogramo" || u === "kg" || u === "kilogramos";
}

async function lineHasGarmentCount(orderId, lineId) {
  const { counts } = await api(`/api/orders/${orderId}/lines/${lineId}/garment-counts`);
  return (counts?.length ?? 0) > 0;
}

async function openLavarCountPanel(orderId, lineId, serviceName, panelEl) {
  const countRow = panelEl?.querySelector(`.lavar-count-row[data-line-id="${lineId}"]`);
  if (countRow && !countRow.hidden) {
    countRow.hidden = true;
    return;
  }
  panelEl?.querySelectorAll(".lavar-count-row").forEach((r) => {
    r.hidden = true;
  });
  await openLavarGarmentCount(orderId, lineId, serviceName);
}

function serviceUnitSelectOptions(selected = "pieza") {
  const units = ["pieza", "kilogramo", "servicio"];
  const s = units.includes(selected) ? selected : "pieza";
  return units
    .map(
      (u) =>
        `<option value="${u}" ${u === s ? "selected" : ""}>${SERVICE_UNIT_LABEL[u] || u}</option>`
    )
    .join("");
}

function serviceTypeOptions(selected) {
  const types = [
    { v: "LAVANDERIA", l: "Lavandería" },
    { v: "TINTORERIA", l: "Tintorería" },
    { v: "PLANCHADO", l: "Planchado" },
    { v: "OTRO", l: "Otro" },
  ];
  return types
    .map((t) => `<option value="${t.v}" ${selected === t.v ? "selected" : ""}>${t.l}</option>`)
    .join("");
}

function fillServiceEditForm(service) {
  const form = panels.services?.querySelector("#form-service-edit");
  if (!form || !service) return;
  form.querySelector('[name="id"]').value = String(service.id);
  form.querySelector('[name="name"]').value = service.name ?? "";
  form.querySelector('[name="type"]').innerHTML = serviceTypeOptions(service.type);
  const unitEl = form.querySelector('[name="unit"]');
  if (unitEl) {
    const u = ["pieza", "kilogramo", "servicio"].includes(service.unit)
      ? service.unit
      : "pieza";
    unitEl.value = u;
  }
  form.querySelector('[name="price"]').value = String(service.price ?? 0);
  form.querySelector('[name="active"]').checked = Boolean(service.active);
}

function showServiceEditCard() {
  const card = panels.services?.querySelector("#card-edit-service");
  if (card) {
    card.hidden = false;
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function hideServiceEditCard() {
  const card = panels.services?.querySelector("#card-edit-service");
  const form = panels.services?.querySelector("#form-service-edit");
  if (card) card.hidden = true;
  if (form) form.reset();
}

function renderServices() {
  const el = panels.services;
  el.innerHTML = `
    <div class="card">
      <h2>Nuevo servicio</h2>
      <form id="form-service">
        <div class="row">
          <label>Nombre<input name="name" required /></label>
          <label>Tipo
            <select name="type" required>
              ${serviceTypeOptions("LAVANDERIA")}
            </select>
          </label>
          <label>Unidad
            <select name="unit" required>${serviceUnitSelectOptions("pieza")}</select>
          </label>
          <label>Precio<input name="price" type="number" step="0.01" min="0" value="0" /></label>
        </div>
        <button type="submit" class="primary">Guardar servicio</button>
        <p class="msg" id="msg-service"></p>
      </form>
    </div>
    <div class="card" id="card-edit-service" hidden>
      <h2>Editar servicio</h2>
      <form id="form-service-edit">
        <input type="hidden" name="id" />
        <div class="row">
          <label>Nombre<input name="name" required /></label>
          <label>Tipo
            <select name="type" required></select>
          </label>
          <label>Unidad
            <select name="unit" required>${serviceUnitSelectOptions("pieza")}</select>
          </label>
          <label>Precio<input name="price" type="number" step="0.01" min="0" /></label>
        </div>
        <label class="inline-check"><input type="checkbox" name="active" /> Servicio activo</label>
        <div class="row" style="margin-top:0.5rem;">
          <button type="submit" class="primary">Guardar cambios</button>
          <button type="button" class="ghost" id="btn-cancel-edit-service">Cancelar</button>
        </div>
        <p class="msg" id="msg-service-edit"></p>
      </form>
    </div>
    <div class="card">
      <h2>Catálogo</h2>
      <p class="msg" id="msg-service-list"></p>
      <div id="table-services"></div>
    </div>
  `;

  el.querySelector("#form-service").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const msg = el.querySelector("#msg-service");
    msg.textContent = "Guardando…";
    msg.classList.remove("error");
    try {
      await api("/api/services", {
        method: "POST",
        body: JSON.stringify({
          name: fd.get("name"),
          type: fd.get("type"),
          unit: fd.get("unit") || "pieza",
          price: fd.get("price"),
        }),
      });
      msg.textContent = "Servicio guardado.";
      e.target.reset();
      const unitSel = el.querySelector('#form-service select[name="unit"]');
      if (unitSel) unitSel.value = "pieza";
      el.querySelector('#form-service [name="price"]').value = "0";
      loadServicesTable();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("error");
    }
  });

  el.querySelector("#form-service-edit").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const id = Number(fd.get("id"));
    const msg = el.querySelector("#msg-service-edit");
    msg.textContent = "Guardando…";
    msg.classList.remove("error");
    try {
      await api(`/api/services/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: fd.get("name"),
          type: fd.get("type"),
          unit: fd.get("unit") || "pieza",
          price: fd.get("price"),
          active: fd.get("active") === "on",
        }),
      });
      msg.textContent = "Cambios guardados.";
      hideServiceEditCard();
      loadServicesTable();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("error");
    }
  });

  el.querySelector("#btn-cancel-edit-service").addEventListener("click", () => {
    hideServiceEditCard();
    el.querySelector("#msg-service-edit").textContent = "";
    el.querySelector("#msg-service-edit").classList.remove("error");
  });

  loadServicesTable();
}

async function loadServicesTable() {
  const host = panels.services;
  if (!host) return;
  const tableHost = host.querySelector("#table-services");
  const msg = host.querySelector("#msg-service-list");
  if (!tableHost) return;
  try {
    const { services } = await api("/api/services");
    if (!services.length) {
      tableHost.innerHTML = "<p class=\"msg\">Sin servicios aún.</p>";
      return;
    }
    const rows = services
      .map(
        (s) => `<tr data-id="${s.id}">
        <td>${escapeHtml(s.name)}</td>
        <td>${TYPE_LABEL[s.type] || s.type}</td>
        <td>${escapeHtml(SERVICE_UNIT_LABEL[s.unit] || s.unit)}</td>
        <td>${s.price.toFixed(2)}</td>
        <td>${s.active ? "Sí" : "No"}</td>
        <td class="table-actions">
          <button type="button" class="ghost edit-service">Editar</button>
          <button type="button" class="ghost toggle-svc" data-active="${s.active}">${s.active ? "Desactivar" : "Activar"}</button>
        </td>
      </tr>`
      )
      .join("");
    tableHost.innerHTML = `<table class="services-table"><thead><tr><th>Nombre</th><th>Tipo</th><th>Unidad</th><th>Precio</th><th>Activo</th><th>Acciones</th></tr></thead><tbody>${rows}</tbody></table>`;
    msg.textContent = "";
    tableHost.querySelectorAll(".edit-service").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tr = btn.closest("tr");
        const id = Number(tr.dataset.id);
        const row = services.find((x) => x.id === id);
        if (!row) return;
        fillServiceEditForm(row);
        showServiceEditCard();
        const editMsg = host.querySelector("#msg-service-edit");
        if (editMsg) {
          editMsg.textContent = "";
          editMsg.classList.remove("error");
        }
      });
    });
    tableHost.querySelectorAll(".toggle-svc").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tr = btn.closest("tr");
        const id = Number(tr.dataset.id);
        const row = services.find((x) => x.id === id);
        if (!row) return;
        try {
          await api(`/api/services/${id}`, {
            method: "PUT",
            body: JSON.stringify({ ...row, active: !row.active }),
          });
          loadServicesTable();
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    });
  } catch (e) {
    msg.textContent = e.message;
    msg.classList.add("error");
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function displayCell(s) {
  const t = String(s ?? "").trim();
  return t ? escapeHtml(t) : "—";
}

function selectedServiceUnitPrice(svcSelect) {
  const opt = svcSelect?.selectedOptions?.[0];
  if (!opt) return 0;
  const p = Number(opt.dataset.price);
  return Number.isFinite(p) ? p : 0;
}

function lineRowSubtotal(tr) {
  const qty = Number(tr.querySelector(".qty")?.value);
  const svc = tr.querySelector(".svc");
  const price = selectedServiceUnitPrice(svc);
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  return Math.round(qty * price * 100) / 100;
}

/** Actualiza importe por fila y subtotal acumulado (nueva orden / edición). */
function recalcOrderLinesSubtotal(tbody, subtotalEl) {
  if (!tbody) return;
  let sum = 0;
  for (const tr of tbody.querySelectorAll("tr.line-editor")) {
    const lineTotal = lineRowSubtotal(tr);
    sum += lineTotal;
    const cell = tr.querySelector(".line-importe");
    if (cell) cell.textContent = lineTotal.toFixed(2);
  }
  sum = Math.round(sum * 100) / 100;
  if (subtotalEl) subtotalEl.textContent = sum.toFixed(2);
}

/** Valor para input datetime-local en hora local del navegador */
function toDatetimeLocalValue(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const y = date.getFullYear();
  const mo = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${y}-${mo}-${d}T${h}:${min}`;
}

function flatpickrLib() {
  return typeof window !== "undefined" && typeof window.flatpickr === "function"
    ? window.flatpickr
    : null;
}

/** Evita instancias huérfanas al reemplazar el HTML del panel */
function destroyFlatpickrsIn(root) {
  if (!root?.querySelectorAll) return;
  for (const node of root.querySelectorAll("input")) {
    if (node._flatpickr) node._flatpickr.destroy();
  }
}

function fpLocale() {
  const fp = flatpickrLib();
  if (!fp?.l10ns?.es) return undefined;
  return fp.l10ns.es;
}

/**
 * Recepción: fecha y hora con calendario en pantalla (Flatpickr o respaldo nativo).
 * @param {HTMLInputElement|null} input
 * @param {Date|string|undefined} defaultDate
 */
function bindReceivedAtPicker(input, defaultDate) {
  if (!input) return;
  const fp = flatpickrLib();
  if (!fp) {
    input.type = "datetime-local";
    input.classList.add("fp-calendar");
    if (defaultDate instanceof Date) input.value = toDatetimeLocalValue(defaultDate);
    else if (typeof defaultDate === "string" && defaultDate.trim()) {
      const s = defaultDate.trim().replace(" ", "T");
      input.value = s.length >= 16 ? s.slice(0, 16) : toDatetimeLocalValue();
    } else input.value = toDatetimeLocalValue();
    return;
  }
  const loc = fpLocale();
  fp(input, {
    ...(loc ? { locale: loc } : {}),
    enableTime: true,
    time_24hr: true,
    dateFormat: "Y-m-d H:i",
    altInput: true,
    altFormat: "d/m/Y H:i",
    allowInput: true,
    disableMobile: true,
    clickOpens: true,
    defaultDate: defaultDate !== undefined ? defaultDate : new Date(),
  });
}

/**
 * Entrega: solo fecha con calendario (Flatpickr o respaldo nativo).
 * @param {HTMLInputElement|null} input
 * @param {string|null|undefined} defaultDate YYYY-MM-DD o vacío
 */
function bindPromiseDatePicker(input, defaultDate) {
  if (!input) return;
  const fp = flatpickrLib();
  const raw =
    defaultDate !== undefined && defaultDate !== null && String(defaultDate).trim()
      ? String(defaultDate).trim().slice(0, 10)
      : "";
  if (!fp) {
    input.type = "date";
    input.classList.add("fp-calendar");
    if (raw) input.value = raw;
    return;
  }
  const loc = fpLocale();
  const opts = {
    ...(loc ? { locale: loc } : {}),
    enableTime: false,
    dateFormat: "Y-m-d",
    altInput: true,
    altFormat: "d/m/Y",
    allowInput: true,
    disableMobile: true,
    clickOpens: true,
  };
  if (raw) opts.defaultDate = raw;
  fp(input, opts);
}

async function renderOrdersList() {
  const el = panels.orders;
  el.innerHTML = `
    <div class="card">
      <h2>Filtrar</h2>
      <div class="row">
        <label>Estado
          <select id="filter-status">
            <option value="">Todos</option>
            <option value="ABIERTO">Abierto</option>
            <option value="EN_PROCESO">En proceso</option>
            <option value="LISTO">Listo</option>
            <option value="ENTREGADO">Entregado</option>
            <option value="CERRADO">Cerrado</option>
          </select>
        </label>
        <label>Desde<input type="date" id="filter-from" /></label>
        <label>Hasta<input type="date" id="filter-to" /></label>
        <button type="button" class="primary" id="btn-filter-orders">Aplicar</button>
      </div>
      <p class="msg" id="msg-orders"></p>
      <div id="table-orders"></div>
    </div>
  `;

  const apply = async () => {
    const status = el.querySelector("#filter-status").value;
    const from = el.querySelector("#filter-from").value;
    const to = el.querySelector("#filter-to").value;
    const msg = el.querySelector("#msg-orders");
    const tableHost = el.querySelector("#table-orders");
    const qs = new URLSearchParams();
    if (status) qs.set("status", status);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    msg.textContent = "Cargando…";
    msg.classList.remove("error");
    try {
      const { orders } = await api(`/api/orders?${qs.toString()}`);
      if (!orders.length) {
        tableHost.innerHTML = "<p class=\"msg\">No hay órdenes con ese criterio.</p>";
        msg.textContent = "";
        return;
      }
      const rows = orders
        .map(
          (o) => `<tr data-id="${o.id}" class="order-row" style="cursor:pointer">
          <td><strong>${escapeHtml(o.folio)}</strong></td>
          <td>${escapeHtml(o.clientName)}</td>
          <td>${o.receivedAt}</td>
          <td>${escapeHtml(o.entregaDomicilio || "No")}</td>
          <td><span class="badge ${o.status}">${STATUS_LABEL[o.status] || o.status}</span></td>
          <td>${Number(o.subtotal).toFixed(2)}</td>
        </tr>`
        )
        .join("");
      tableHost.innerHTML = `<table><thead><tr><th>Folio</th><th>Cliente</th><th>Recepción</th><th>Entrega dom.</th><th>Estado</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>`;
      msg.textContent = `${orders.length} orden(es).`;
      tableHost.querySelectorAll(".order-row").forEach((row) => {
        row.addEventListener("click", () => {
          const id = Number(row.dataset.id);
          openOrderDetail(id);
        });
      });
    } catch (e) {
      msg.textContent = e.message;
      msg.classList.add("error");
    }
  };

  el.querySelector("#btn-filter-orders").addEventListener("click", apply);
  await apply();
}

let newOrderLineId = 0;

/** Añade una fila de línea en el tbody de una tabla compacta. */
function addLineRow(tbody, services, data = {}, subtotalEl) {
  const id = ++newOrderLineId;
  const opts = services
    .map(
      (s) =>
        `<option value="${s.id}" data-price="${Number(s.price)}" ${Number(data.serviceId) === s.id ? "selected" : ""}>${escapeHtml(s.name)} (${TYPE_LABEL[s.type]}) — ${s.price.toFixed(2)}</option>`
    )
    .join("");
  const tr = document.createElement("tr");
  tr.className = "line-editor";
  tr.dataset.lineId = String(id);
  tr.innerHTML = `
    <td><select class="svc">${opts}</select></td>
    <td class="td-qty"><input type="number" class="qty" min="0.01" step="0.01" value="${data.quantity ?? 1}" /></td>
    <td><input type="text" class="line-container" value="${escapeHtml(data.container || "")}" maxlength="500" placeholder="—" autocomplete="off" /></td>
    <td><input type="text" class="line-observations" value="${escapeHtml(data.observations || "")}" maxlength="1000" placeholder="—" autocomplete="off" /></td>
    <td class="col-num line-importe">0.00</td>
    <td class="td-actions"><button type="button" class="ghost danger rm-line rm-compact" title="Quitar línea">✕</button></td>
  `;
  tbody.appendChild(tr);
  const recalc = () => recalcOrderLinesSubtotal(tbody, subtotalEl);
  tr.querySelector(".svc").addEventListener("change", recalc);
  tr.querySelector(".qty").addEventListener("input", recalc);
  tr.querySelector(".rm-line").addEventListener("click", () => {
    tr.remove();
    recalcOrderLinesSubtotal(tbody, subtotalEl);
  });
  recalc();
}

async function renderNewOrderForm() {
  const el = panels.newOrder;
  destroyFlatpickrsIn(el);
  const [{ clients }, { services }] = await Promise.all([
    api("/api/clients?active=1"),
    api("/api/services?active=1"),
  ]);

  const clientOpts = clients
    .map(
      (c) =>
        `<option value="${c.id}" title="${escapeHtml((c.address || "").trim() || c.name)}">${escapeHtml(c.name)}</option>`
    )
    .join("");

  el.innerHTML = `
    <div class="card">
      <h2>Nueva orden</h2>
      <p class="msg hint">Solo clientes y servicios activos aparecen aquí.</p>
      <form id="form-new-order">
        <div class="row">
          <label>Cliente
            <select name="clientId" required>${clientOpts || '<option value="">Sin clientes</option>'}</select>
          </label>
          <label>Recepción<input name="receivedAt" type="text" class="fp-calendar" autocomplete="off" placeholder="Abrir calendario" /></label>
          <label>Entrega<input name="promiseDate" type="text" class="fp-calendar" autocomplete="off" placeholder="Abrir calendario" required /></label>
          <label>Entrega a Domicilio
            <select name="entregaDomicilio" required>${deliveryModeSelectOptions("No")}</select>
          </label>
        </div>
        <label>Notas orden<textarea name="notes"></textarea></label>
        <h2 style="margin-top:1rem;font-size:1rem;">Líneas de servicio</h2>
        <div id="new-lines-host"></div>
        <div class="row">
          <button type="button" class="ghost" id="btn-add-line">+ Línea</button>
        </div>
        <div class="row lines-actions-row">
          <button type="submit" class="primary">Crear orden</button>
          <p class="msg" id="msg-new-order"></p>
        </div>
      </form>
    </div>
  `;

  const linesHost = el.querySelector("#new-lines-host");
  const svcList = services.filter(Boolean);
  let linesTbody = null;
  let newSubtotalEl = null;
  if (!svcList.length) {
    linesHost.innerHTML =
      "<p class=\"msg error\">Agrega al menos un servicio activo antes de crear órdenes.</p>";
  } else {
    linesHost.innerHTML = `
      <div class="lines-table-scroll">
        <table class="lines-grid">
          <thead>
            <tr>
              <th>Servicio</th>
              <th class="th-qty">Cant.</th>
              <th>Contenedor</th>
              <th>Observaciones</th>
              <th class="col-num th-importe">Importe</th>
              <th class="th-actions"></th>
            </tr>
          </thead>
          <tbody id="new-lines"></tbody>
        </table>
      </div>
      <div class="lines-subtotal-bar" aria-live="polite">
        <span>Subtotal estimado</span>
        <strong id="new-order-subtotal">0.00</strong>
      </div>
    `;
    linesTbody = linesHost.querySelector("#new-lines");
    newSubtotalEl = linesHost.querySelector("#new-order-subtotal");
    addLineRow(linesTbody, svcList, {}, newSubtotalEl);
  }

  el.querySelector("#btn-add-line").addEventListener("click", () => {
    if (!svcList.length || !linesTbody) return;
    addLineRow(linesTbody, svcList, {}, newSubtotalEl);
  });

  bindReceivedAtPicker(el.querySelector('input[name="receivedAt"]'), new Date());
  bindPromiseDatePicker(el.querySelector('input[name="promiseDate"]'));

  el.querySelector("#form-new-order").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = el.querySelector("#msg-new-order");
    msg.classList.remove("error");
    const fd = new FormData(e.target);
    const clientId = fd.get("clientId");
    const lines = [];
    const tbody = el.querySelector("#new-lines");
    if (tbody) {
      for (const row of tbody.querySelectorAll("tr.line-editor")) {
        const serviceId = row.querySelector(".svc").value;
        const quantity = Number(row.querySelector(".qty").value);
        const container = row.querySelector(".line-container").value;
        const observations = row.querySelector(".line-observations").value;
        lines.push({ serviceId: Number(serviceId), quantity, container, observations });
      }
    }
    const promiseDate = String(fd.get("promiseDate") || "").trim();
    if (!promiseDate) {
      msg.textContent = "La fecha de entrega es obligatoria.";
      msg.classList.add("error");
      return;
    }
    try {
      const body = {
        clientId: Number(clientId),
        receivedAt: fd.get("receivedAt") || undefined,
        promiseDate,
        entregaDomicilio: fd.get("entregaDomicilio") || "No",
        notes: fd.get("notes") || "",
        lines,
      };
      const { order } = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify(body),
      });
      msg.textContent = `Orden ${order.folio} creada.`;
      openOrderDetail(order.id);
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("error");
    }
  });
}

const NEXT_STATUS_MAP = {
  ABIERTO: "EN_PROCESO",
  EN_PROCESO: "LISTO",
  LISTO: "ENTREGADO",
  ENTREGADO: "CERRADO",
};

/**
 * Abre ventana con nota imprimible (negocio, cliente, líneas y total).
 * @param {object} order Objeto order del API GET /api/orders/:id
 */
function printOrderNote(order) {
  const client = order.client || {};
  const clientName = escapeHtml(client.name || "—");
  const clientAddr = (client.address || "").trim();
  const linesHtml = (order.lines || [])
    .map((l) => {
      const cont = (l.container || "").trim();
      const obs = (l.observations || "").trim();
      const lineSub = Number(l.lineTotal || 0).toFixed(2);
      const qtyPart = `${l.quantity} ${escapeHtml(l.serviceUnit)} × ${Number(l.unitPrice).toFixed(2)}`;
      const extra =
        cont || obs
          ? `<div class="line-extra">${cont ? `<span><strong>Cont.:</strong> ${escapeHtml(cont)}</span> ` : ""}${obs ? `<span><strong>Obs.:</strong> ${escapeHtml(obs)}</span>` : ""}</div>`
          : "";
      return `<div class="ticket-line">
        <div class="svc-name">${escapeHtml(l.serviceName)}</div>
        <div class="line-st">Estado línea: ${escapeHtml(STATUS_LABEL[l.status] || l.status || "—")}</div>
        <div class="line-calc">
          <span class="qtytxt">${qtyPart}</span>
          <span class="amt"><span class="sub-lbl">Subt.</span> ${lineSub}</span>
        </div>
        ${extra}
      </div>`;
    })
    .join("");

  const linesBlock =
    linesHtml ||
    `<div class="ticket-line"><p class="empty">Sin líneas</p></div>`;

  const notesBlock = (order.notes || "").trim()
    ? `<section class="notes-block"><strong>Notas orden:</strong> ${escapeHtml(order.notes.trim())}</section>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(order.folio || "Orden")} — ${BUSINESS_INFO.name}</title>
  <style>
    * { box-sizing: border-box; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      font-family: "Segoe UI", system-ui, sans-serif;
      margin: 0 auto;
      padding: 4mm 3mm;
      color: #111;
      font-size: 9px;
      line-height: 1.3;
      max-width: 58mm;
      width: 58mm;
    }
    .biz { text-align: center; border-bottom: 1px solid #111; padding-bottom: 6px; margin-bottom: 8px; }
    .biz h1 { margin: 0 0 4px; font-size: 12px; letter-spacing: 0.02em; }
    .biz p { margin: 1px 0; font-size: 8px; word-wrap: break-word; }
    .meta { margin-bottom: 8px; font-size: 8px; }
    .meta p { margin: 2px 0; word-wrap: break-word; }
    .meta strong { font-weight: 600; }
    .cliente { border: 1px solid #ccc; padding: 6px 5px; margin-bottom: 8px; font-size: 8px; }
    .cliente h2 { margin: 0 0 4px; font-size: 9px; }
    .cliente p { margin: 2px 0; word-wrap: break-word; }
    .sec-title { font-size: 9px; font-weight: 700; margin: 0 0 4px; }
    .lines-wrap { border-top: 1px dashed #999; padding-top: 6px; margin-bottom: 6px; }
    .ticket-line { margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1px solid #ddd; }
    .ticket-line:last-child { border-bottom: none; }
    .svc-name { font-weight: 600; font-size: 9px; margin-bottom: 3px; word-wrap: break-word; overflow-wrap: anywhere; }
    .line-st { font-size: 7px; color: #444; margin-bottom: 2px; }
    .line-calc {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 4px;
      font-size: 8px;
      font-variant-numeric: tabular-nums;
    }
    .qtytxt { flex: 1; min-width: 0; word-wrap: break-word; overflow-wrap: anywhere; }
    .amt { flex-shrink: 0; font-weight: 700; white-space: nowrap; text-align: right; }
    .sub-lbl { font-weight: 600; margin-right: 2px; font-size: 7px; }
    .line-extra { margin-top: 3px; font-size: 7px; color: #333; word-wrap: break-word; overflow-wrap: anywhere; }
    .line-extra span { display: inline; }
    .empty { margin: 0; font-size: 8px; color: #666; }
    .notes-block { font-size: 7px; margin: 6px 0; word-wrap: break-word; overflow-wrap: anywhere; }
    .total { text-align: right; font-size: 11px; font-weight: 700; margin-top: 6px; padding-top: 6px; border-top: 2px solid #111; font-variant-numeric: tabular-nums; }
    .footer { margin-top: 8px; text-align: center; font-size: 7px; color: #555; }
    @page { size: 58mm auto; margin: 1mm; }
    @media print {
      body { padding: 2mm 1.5mm; max-width: 58mm; width: 58mm; }
    }
  </style>
</head>
<body>
  <header class="biz">
    <h1>${escapeHtml(BUSINESS_INFO.name)}</h1>
    <p>${escapeHtml(BUSINESS_INFO.address)}</p>
    <p>Tel. ${escapeHtml(BUSINESS_INFO.phone)}</p>
  </header>
  <section class="meta">
    <p><strong>Orden</strong> ${escapeHtml(order.folio || "")}</p>
    <p><strong>Recepción</strong> ${escapeHtml(String(order.receivedAt || "—"))}</p>
    <p><strong>Entrega</strong> ${order.promiseDate ? escapeHtml(String(order.promiseDate)) : "—"}</p>
    <p><strong>Entrega a Domicilio</strong> ${escapeHtml(order.entregaDomicilio || "No")}</p>
    <p><strong>Estado</strong> ${escapeHtml(STATUS_LABEL[order.status] || order.status || "—")}</p>
  </section>
  <section class="cliente">
    <h2>Cliente</h2>
    <p><strong>Nombre:</strong> ${clientName}</p>
    ${clientAddr ? `<p><strong>Dir.:</strong> ${escapeHtml(clientAddr)}</p>` : ""}
  </section>
  <p class="sec-title">Servicios</p>
  <div class="lines-wrap">${linesBlock}</div>
  ${notesBlock}
  <p class="total">Total: ${Number(order.subtotal || 0).toFixed(2)}</p>
  <p class="footer">Gracias por su preferencia.</p>
</body>
</html>`;

  const w = window.open("", "_blank");
  if (!w) {
    window.alert("Permite ventanas emergentes para imprimir la nota.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => {
    w.focus();
    w.print();
  }, 250);
}

async function openOrderDetail(id) {
  currentOrderId = id;
  setActiveTab("orderDetail");
  const el = panels.orderDetail;
  destroyFlatpickrsIn(el);
  el.innerHTML = "<p class=\"msg\">Cargando…</p>";
  try {
    const [{ order }, cutRes] = await Promise.all([
      api(`/api/orders/${id}`),
      api("/api/cuts/current").catch(() => ({ cut: null })),
    ]);
    const openCut = cutRes?.cut ?? null;
    const next = NEXT_STATUS_MAP[order.status];
    const advanceBtn =
      next && order.status !== "CERRADO"
        ? `<button type="button" class="primary" id="btn-advance" data-next="${next}">Avanzar a: ${STATUS_LABEL[next]}</button>`
        : "<span class=\"msg\">Orden cerrada — no hay más transiciones.</span>";

    const linesRows = (order.lines || [])
      .map((l) => {
        const st = l.status || "ABIERTO";
        const nextL = nextLineStatusForType(l.serviceType, st);
        const lineAdv = nextL
          ? `<button type="button" class="ghost line-advance" data-line-id="${l.id}" data-next="${nextL}" title="Avanzar esta línea">${escapeHtml(STATUS_LABEL[nextL])} →</button>`
          : "—";
        return `<tr data-line-id="${l.id}">
        <td>${escapeHtml(l.serviceName)}</td>
        <td>${TYPE_LABEL[l.serviceType] || l.serviceType}</td>
        <td>${l.quantity} ${escapeHtml(l.serviceUnit)}</td>
        <td>${l.unitPrice.toFixed(2)}</td>
        <td>${l.lineTotal.toFixed(2)}</td>
        <td>${displayCell(l.container)}</td>
        <td>${displayCell(l.observations)}</td>
        <td><span class="badge ${st}">${STATUS_LABEL[st] || st}</span></td>
        <td class="table-actions">${lineAdv}</td>
      </tr>`;
      })
      .join("");

    const logRows = order.statusLog
      .map(
        (e) =>
          `<tr><td>${e.changedAt}</td><td>${e.fromStatus ? STATUS_LABEL[e.fromStatus] || e.fromStatus : "—"}</td><td>${STATUS_LABEL[e.toStatus] || e.toStatus}</td><td>${escapeHtml(e.note || "")}</td></tr>`
      )
      .join("");

    el.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content: space-between; align-items: center;">
          <div>
            <h2 style="margin:0">${escapeHtml(order.folio)}</h2>
            <p class="msg" style="margin:0.35rem 0 0">${escapeHtml(order.client?.name || "")} · Recepción: ${order.receivedAt}</p>
            ${order.client?.address?.trim() ? `<p class="msg client-address">${escapeHtml(order.client.address.trim())}</p>` : ""}
          </div>
          <span class="badge ${order.status}">${STATUS_LABEL[order.status]}</span>
        </div>
        <p class="msg">Entrega: ${order.promiseDate || "—"} · Entrega a Domicilio: <strong>${escapeHtml(order.entregaDomicilio || "No")}</strong> · Subtotal: <strong>${formatMoney(order.subtotal)}</strong> · Pagado: <strong>${formatMoney(order.paidTotal)}</strong> · Saldo: <strong>${formatMoney(order.balanceDue)}</strong></p>
        <p>${escapeHtml(order.notes || "")}</p>
        <div class="row" style="margin-top: 1rem;">
          ${advanceBtn}
          <button type="button" class="ghost" id="btn-print-order">Imprimir nota</button>
          <button type="button" class="ghost" id="btn-back-orders">Volver al listado</button>
        </div>
        <p class="msg" id="msg-order-detail"></p>
      </div>
      <div class="card" id="order-lines-card">
        <h2>Líneas</h2>
        <table><thead><tr><th>Servicio</th><th>Tipo</th><th>Cant.</th><th>P.u.</th><th>Total</th><th>Contenedor</th><th>Observaciones</th><th>Estado línea</th><th>Acción</th></tr></thead><tbody>${linesRows}</tbody></table>
      </div>
      <div class="card" id="order-payments-card">
        <h2>Pagos</h2>
        ${paymentsTableHtml(order.payments)}
        ${
          openCut
            ? `<h3 style="margin-top:1rem;">Registrar pago (corte #${openCut.id})</h3>
        <form id="form-order-payment" class="payments-form-grid">
          <label>Forma de pago<select name="method" required>${paymentMethodSelectOptions()}</select></label>
          <label>Cantidad<input name="amount" type="number" min="0.01" step="0.01" value="${order.balanceDue > 0 ? formatMoney(order.balanceDue) : ""}" required /></label>
          <label>Nota<input name="note" placeholder="Opcional" /></label>
        </form>
        <button type="submit" form="form-order-payment" class="primary" style="margin-top:0.65rem;">Registrar pago</button>
        <p class="msg" id="msg-order-payment"></p>`
            : `<p class="msg hint">Abre un corte en «Cortes / Caja» para registrar pagos.</p>`
        }
      </div>
      <div class="card">
        <h2>Historial de estado</h2>
        <table><thead><tr><th>Fecha</th><th>Desde</th><th>Hasta</th><th>Nota</th></tr></thead><tbody>${logRows}</tbody></table>
      </div>
    `;

    el.querySelector("#btn-back-orders").addEventListener("click", () => {
      setActiveTab("orders");
      renderOrdersList();
    });

    el.querySelector("#btn-print-order").addEventListener("click", () => {
      printOrderNote(order);
    });

    const adv = el.querySelector("#btn-advance");
    if (adv) {
      adv.addEventListener("click", async () => {
        const nextSt = adv.dataset.next;
        const msg = el.querySelector("#msg-order-detail");
        msg.classList.remove("error");

        if (nextSt === "LISTO") {
          const pending = linesNotReadyForOrderListo(order.lines);
          if (pending.length) {
            alertLinesNotReadyForListo(pending);
            return;
          }
        }

        const note = window.prompt("Nota opcional para el cambio de estado:", "") || "";
        try {
          await api(`/api/orders/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: nextSt, note }),
          });
          openOrderDetail(id);
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    }

    const payForm = el.querySelector("#form-order-payment");
    if (payForm && openCut) {
      payForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const msg = el.querySelector("#msg-order-payment");
        msg.classList.remove("error");
        const fd = new FormData(payForm);
        try {
          await api(`/api/cuts/${openCut.id}/payments`, {
            method: "POST",
            body: JSON.stringify({
              orderId: id,
              method: fd.get("method"),
              amount: Number(fd.get("amount")),
              note: fd.get("note") || "",
            }),
          });
          openOrderDetail(id);
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    }

    const linesCard = el.querySelector("#order-lines-card");
    if (linesCard) {
      linesCard.addEventListener("click", async (ev) => {
        const btn = ev.target.closest(".line-advance");
        if (!btn) return;
        const lineId = Number(btn.dataset.lineId);
        const nextSt = btn.dataset.next;
        const msg = el.querySelector("#msg-order-detail");
        try {
          await api(`/api/orders/${id}/lines/${lineId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: nextSt, note: "" }),
          });
          openOrderDetail(id);
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    }
  } catch (e) {
    el.innerHTML = `<p class="msg error">${escapeHtml(e.message)}</p><button type="button" class="ghost" id="btn-err-back">Volver</button>`;
    el.querySelector("#btn-err-back").addEventListener("click", () => {
      setActiveTab("orders");
      renderOrdersList();
    });
  }
}

function expensesTableHtml(expenses) {
  if (!expenses?.length) {
    return '<p class="msg">Sin gastos registrados.</p>';
  }
  const rows = expenses
    .map(
      (e) => `<tr>
        <td>${escapeHtml(e.createdAt || "")}</td>
        <td>${escapeHtml(e.description || "")}</td>
        <td>${escapeHtml(PAYMENT_METHOD_LABEL[e.method] || e.method)}</td>
        <td class="col-num amount-negative">-${formatMoney(e.amount)}</td>
        <td>${escapeHtml(e.note || "")}</td>
      </tr>`
    )
    .join("");
  return `<table><thead><tr><th>Fecha</th><th>Concepto</th><th>Forma de pago</th><th class="col-num">Monto</th><th>Nota</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function paymentsTableHtml(payments) {
  if (!payments?.length) {
    return '<p class="msg">Sin pagos registrados.</p>';
  }
  const rows = payments
    .map(
      (p) => `<tr>
        <td>${escapeHtml(p.createdAt || "")}</td>
        <td>${escapeHtml(p.orderFolio || "—")}</td>
        <td>${escapeHtml(PAYMENT_METHOD_LABEL[p.method] || p.method)}</td>
        <td class="col-num">${formatMoney(p.amount)}</td>
        <td>${escapeHtml(p.note || "")}</td>
      </tr>`
    )
    .join("");
  return `<table><thead><tr><th>Fecha</th><th>Orden</th><th>Forma de pago</th><th class="col-num">Monto</th><th>Nota</th></tr></thead><tbody>${rows}</tbody></table>`;
}

async function renderCutsPanel(selectedCutId = null) {
  const el = panels.cuts;
  el.innerHTML = '<p class="msg">Cargando…</p>';
  try {
    const [{ cut: current }, { cuts: history }] = await Promise.all([
      api("/api/cuts/current"),
      api("/api/cuts?limit=25"),
    ]);

    let selectedCut = null;
    if (selectedCutId) {
      const { cut } = await api(`/api/cuts/${selectedCutId}`);
      selectedCut = cut;
    }

    const openBlock = current
      ? `
      <div class="card" id="card-open-cut">
        <h2>Corte abierto #${current.id}</h2>
        <p class="msg">Apertura: ${escapeHtml(current.openedAt || "—")}</p>
        ${cutSummaryGrid(current)}
        <h3>Registrar gasto</h3>
        <p class="msg hint">Los gastos restan del corte. En efectivo, reducen el saldo esperado en caja.</p>
        <form id="form-add-expense" class="payments-form-grid">
          <label>Concepto<input name="description" required placeholder="Ej. Compra detergente" /></label>
          <label>Forma de pago<select name="method" required>${paymentMethodSelectOptions()}</select></label>
          <label>Cantidad<input name="amount" type="number" min="0.01" step="0.01" required /></label>
          <label>Nota<input name="note" placeholder="Opcional" /></label>
        </form>
        <div class="row" style="margin-top:0.65rem;">
          <button type="submit" form="form-add-expense" class="primary">Registrar gasto</button>
        </div>
        <p class="msg" id="msg-expense"></p>
        <h3 style="margin-top:1.25rem;">Gastos del corte</h3>
        <div id="cut-expenses-table">${expensesTableHtml(current.expenses)}</div>
        <h3 style="margin-top:1.25rem;">Ingresos del corte (pagos de órdenes)</h3>
        <div id="cut-payments-table">${paymentsTableHtml(current.payments)}</div>
        <h3 style="margin-top:1.25rem;">Cerrar corte</h3>
        <form id="form-close-cut">
          <div class="row">
            <label>Efectivo final en caja<input name="cashEnd" type="number" min="0" step="0.01" required /></label>
            <label>Notas del cierre<input name="notes" placeholder="Opcional" /></label>
          </div>
          <button type="submit" class="primary" style="margin-top:0.65rem;">Cerrar corte</button>
        </form>
        <p class="msg" id="msg-close-cut"></p>
      </div>`
      : `
      <div class="card">
        <h2>Abrir corte</h2>
        <p class="msg hint">No hay corte abierto. Indica el efectivo con el que inicias la caja.</p>
        <form id="form-open-cut">
          <div class="row">
            <label>Efectivo inicial<input name="cashStart" type="number" min="0" step="0.01" value="0" required /></label>
            <label>Notas<input name="notes" placeholder="Opcional" /></label>
          </div>
          <button type="submit" class="primary" style="margin-top:0.65rem;">Abrir corte</button>
        </form>
        <p class="msg" id="msg-open-cut"></p>
      </div>`;

    const historyRows = (history || [])
      .map(
        (c) => `<tr class="cut-row" data-cut-id="${c.id}" style="cursor:pointer">
          <td>#${c.id}</td>
          <td>${escapeHtml(c.openedAt || "")}</td>
          <td>${escapeHtml(c.closedAt || "—")}</td>
          <td><span class="badge ${c.status === "ABIERTO" ? "ABIERTO" : "CERRADO"}">${c.status === "ABIERTO" ? "Abierto" : "Cerrado"}</span></td>
          <td class="col-num">${formatMoney(c.totalNeto ?? c.totalIngresos)}</td></tr>`
      )
      .join("");

    const selectedBlock = selectedCut
      ? `
      <div class="card" id="card-cut-detail">
        <div class="row" style="justify-content:space-between;align-items:center;">
          <h2 style="margin:0">Corte #${selectedCut.id}</h2>
          <button type="button" class="ghost" id="btn-close-cut-view">Cerrar vista</button>
        </div>
        <p class="msg">Apertura: ${escapeHtml(selectedCut.openedAt || "—")} · Cierre: ${escapeHtml(selectedCut.closedAt || "—")}</p>
        ${cutSummaryGrid(selectedCut, { closed: selectedCut.status === "CERRADO" })}
        <h3>Gastos del corte</h3>
        ${expensesTableHtml(selectedCut.expenses)}
        <h3>Ingresos del corte (pagos de órdenes)</h3>
        ${paymentsTableHtml(selectedCut.payments)}
      </div>`
      : "";

    el.innerHTML = `${openBlock}${selectedBlock}
      <div class="card">
        <h2>Historial de cortes</h2>
        ${historyRows ? `<table><thead><tr><th>#</th><th>Apertura</th><th>Cierre</th><th>Estado</th><th class="col-num">Neto</th></tr></thead><tbody>${historyRows}</tbody></table>` : '<p class="msg">Sin cortes anteriores.</p>'}
      </div>`;

    if (!current) {
      el.querySelector("#form-open-cut")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const msg = el.querySelector("#msg-open-cut");
        const fd = new FormData(ev.target);
        try {
          await api("/api/cuts", {
            method: "POST",
            body: JSON.stringify({
              cashStart: Number(fd.get("cashStart")),
              notes: fd.get("notes") || "",
            }),
          });
          renderCutsPanel();
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    } else {
      el.querySelector("#form-add-expense")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const msg = el.querySelector("#msg-expense");
        msg.classList.remove("error");
        const fd = new FormData(ev.target);
        try {
          await api(`/api/cuts/${current.id}/expenses`, {
            method: "POST",
            body: JSON.stringify({
              description: fd.get("description"),
              method: fd.get("method"),
              amount: Number(fd.get("amount")),
              note: fd.get("note") || "",
            }),
          });
          ev.target.reset();
          renderCutsPanel();
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });

      const closeForm = el.querySelector("#form-close-cut");
      closeForm?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const msg = el.querySelector("#msg-close-cut");
        msg.classList.remove("error");
        const fd = new FormData(ev.target);
        try {
          const data = await api(`/api/cuts/${current.id}/close`, {
            method: "PATCH",
            body: JSON.stringify({
              cashEnd: Number(fd.get("cashEnd")),
              notes: fd.get("notes") || "",
            }),
          });
          const diff = data.cashDifference;
          msg.textContent =
            diff !== 0
              ? `Corte cerrado. Diferencia de caja: ${diff >= 0 ? "+" : ""}${formatMoney(diff)}`
              : "Corte cerrado. La caja cuadra.";
          renderCutsPanel(data.cut.id);
        } catch (e) {
          msg.textContent = e.message;
          msg.classList.add("error");
        }
      });
    }

    el.querySelectorAll(".cut-row").forEach((row) => {
      row.addEventListener("click", () => {
        renderCutsPanel(Number(row.dataset.cutId));
      });
    });
    el.querySelector("#btn-close-cut-view")?.addEventListener("click", () => {
      renderCutsPanel();
    });
  } catch (e) {
    el.innerHTML = `<p class="msg error">${escapeHtml(e.message)}</p>`;
  }
}

const GARMENT_COUNT_RESPONSIBLES = [
  "Cecy",
  "Rocio",
  "Paola",
  "Ivone",
  "Gustavo",
  "Oscar",
  "Rodrigo",
  "Raul",
];

const GARMENT_TYPES = [
  "BOLSA",
  "BOXER",
  "CALCETINES",
  "CALZON",
  "CAMISA",
  "CAMISETA",
  "FALDA",
  "FUNDA",
  "GORRA",
  "PANTS",
  "PANTALON",
  "PLAYERA",
  "SABANA",
  "SHORT",
  "TOALLA",
  "TOP/BRASSIERE",
  "TRAPO",
  "VESTIDO",
];

const GARMENT_TYPE_OTHER = "OTRO";

function garmentCountResponsibleOptions(selected = "") {
  const opts = GARMENT_COUNT_RESPONSIBLES.map(
    (n) => `<option value="${n}" ${n === selected ? "selected" : ""}>${n}</option>`
  ).join("");
  return `<option value="" disabled ${selected ? "" : "selected"}>Seleccione…</option>${opts}`;
}

function garmentTypeSelectOptions(selected = "") {
  const known = new Set(GARMENT_TYPES);
  const sel = known.has(selected) ? selected : "";
  const opts = GARMENT_TYPES.map(
    (t) => `<option value="${t}" ${t === sel ? "selected" : ""}>${t}</option>`
  ).join("");
  const otherSelected = selected && !known.has(selected);
  return `<option value="" disabled ${sel || otherSelected ? "" : "selected"}>Seleccione…</option>${opts}<option value="${GARMENT_TYPE_OTHER}" ${otherSelected ? "selected" : ""}>${GARMENT_TYPE_OTHER}</option>`;
}

function garmentCountItemRowHtml() {
  return `<tr class="garment-count-item-row">
    <td><select class="garment-type-select" required aria-label="Tipo de prenda">${garmentTypeSelectOptions()}</select></td>
    <td class="garment-other-cell">
      <input type="text" class="garment-type-other" disabled placeholder="Especifique…" aria-label="Tipo OTRO" />
    </td>
    <td class="col-num"><input type="number" class="garment-qty" min="1" step="1" required value="1" aria-label="Cantidad" /></td>
    <td class="col-act"><button type="button" class="ghost garment-remove-row" title="Quitar fila">×</button></td>
  </tr>`;
}

function garmentCountItemsTableHtml() {
  return `<table class="garment-count-edit-table">
    <thead>
      <tr>
        <th>Tipo de prenda</th>
        <th class="col-other">OTRO</th>
        <th class="col-num">Cant.</th>
        <th class="col-act" aria-hidden="true"></th>
      </tr>
    </thead>
    <tbody>${garmentCountItemRowHtml()}</tbody>
  </table>`;
}

function syncGarmentTypeOtherField(row) {
  const sel = row?.querySelector(".garment-type-select");
  const cell = row?.querySelector(".garment-other-cell");
  const other = row?.querySelector(".garment-type-other");
  if (!sel || !cell || !other) return;
  const isOther = sel.value === GARMENT_TYPE_OTHER;
  cell.classList.toggle("is-active", isOther);
  other.disabled = !isOther;
  other.required = isOther;
  if (!isOther) other.value = "";
  else other.focus();
}

function bindGarmentTypeRow(row) {
  const sel = row?.querySelector(".garment-type-select");
  if (!sel || sel.dataset.bound === "1") return;
  sel.dataset.bound = "1";
  sel.addEventListener("change", () => syncGarmentTypeOtherField(row));
  syncGarmentTypeOtherField(row);
}

function focusGarmentTypeOnRow(row) {
  row?.querySelector(".garment-type-select")?.focus();
}

function bindAllGarmentTypeRows(container) {
  container?.querySelectorAll(".garment-count-item-row").forEach(bindGarmentTypeRow);
}

function resolveGarmentTypeFromRow(row) {
  const sel = row.querySelector(".garment-type-select");
  const other = row.querySelector(".garment-type-other");
  if (!sel?.value) return "";
  if (sel.value === GARMENT_TYPE_OTHER) {
    return String(other?.value ?? "").trim();
  }
  return sel.value;
}

const WORK_QUEUE_PANELS = {
  lavar: {
    api: "/api/lavar",
    title: "Lavar",
    emptyMessage: "No hay líneas de servicio en estado Abierto.",
    summaryStatus: "Abierto",
    showGarmentCount: true,
  },
  secar: {
    api: "/api/secar",
    title: "Secar",
    emptyMessage: "No hay líneas de servicio en estado Lavado.",
    summaryStatus: "Lavado",
    showGarmentCount: false,
  },
};

function workQueueActionAttrs(l, orderId, panelMode) {
  const st = l.status || "ABIERTO";
  const hasCount = Boolean(l.hasGarmentCount);
  return `data-panel-mode="${panelMode}" data-line-id="${l.id}" data-order-id="${orderId}" data-unit="${escapeHtml(l.serviceUnit || "")}" data-service-type="${escapeHtml(l.serviceType || "")}" data-status="${st}" data-service-name="${escapeHtml(l.serviceName || "")}" data-has-count="${hasCount ? "1" : "0"}"`;
}

function workQueueStatusLabel(l) {
  const st = l.status || "ABIERTO";
  const label = STATUS_LABEL[st] || st;
  return `<span class="badge ${st} work-queue-status-label">${label}</span>`;
}

function workQueueNextStepButton(l, orderId, panelMode) {
  const st = l.status || "ABIERTO";
  const isKg = isKilogramoUnit(l.serviceUnit);
  const hasCount = Boolean(l.hasGarmentCount);
  let actionLabel = "Avanzar";
  let title = "Avanzar estado de la línea";

  if (panelMode === "lavar") {
    if (l.serviceType === "LAVANDERIA" && st === "ABIERTO") {
      if (isKg && !hasCount) {
        actionLabel = "Contar";
        title = "Contar prendas de esta línea";
      } else {
        actionLabel = "Lavar";
        title = "Confirmar lavado completado";
      }
    } else if (isKg && !hasCount) {
      actionLabel = "Contar";
      title = "Contar prendas de esta línea";
    } else {
      const nextSt = nextLineStatusForType(l.serviceType, st);
      if (!nextSt) return `<span class="msg">—</span>`;
      actionLabel = STATUS_LABEL[nextSt] || nextSt;
      title = `Avanzar a: ${actionLabel}`;
    }
  } else if (panelMode === "secar") {
    const nextSt = nextLineStatusForType(l.serviceType, st);
    if (!nextSt) return `<span class="msg">—</span>`;
    actionLabel = STATUS_LABEL[nextSt] || nextSt;
    if (l.serviceType === "LAVANDERIA" && st === "LAVADO" && nextSt === "SECO") {
      title = "Marcar secado completado";
    } else {
      title = `Avanzar a: ${actionLabel}`;
    }
  } else {
    const nextSt = nextLineStatusForType(l.serviceType, st);
    if (!nextSt) return `<span class="msg">—</span>`;
    actionLabel = STATUS_LABEL[nextSt] || nextSt;
    title = `Avanzar a: ${actionLabel}`;
  }

  return `<button type="button" class="ghost work-queue-next-step-btn work-queue-action-btn" ${workQueueActionAttrs(l, orderId, panelMode)} title="${title}">${escapeHtml(actionLabel)}</button>`;
}

function garmentCountSavedHtml(count) {
  if (!count) {
    return '<p class="msg">Sin conteo registrado.</p>';
  }
  const itemsRows = (count.items || [])
    .map(
      (i) =>
        `<tr><td>${escapeHtml(i.garmentType)}</td><td class="col-num">${i.quantity}</td></tr>`
    )
    .join("");
  return `<div class="garment-count-saved">
    <p class="garment-count-meta"><strong>${escapeHtml(count.countedAt || "")}</strong> · Responsable: <strong>${escapeHtml(count.responsibleName || "")}</strong> · Total: <strong>${count.totalPieces ?? 0}</strong> prenda(s)</p>
    <table class="garment-count-items-table"><thead><tr><th>Tipo</th><th class="col-num">Cant.</th></tr></thead><tbody>${itemsRows}</tbody></table>
  </div>`;
}

function renderLavarGarmentCountPanel(container, lineLabel, counts) {
  const existing = counts?.[0] ?? null;
  if (existing) {
    container.innerHTML = `
    <div class="lavar-count-inner">
      <h4 class="lavar-count-title">Conteo de prendas — ${escapeHtml(lineLabel)}</h4>
      <p class="msg">Esta línea ya tiene un conteo registrado (solo se permite uno).</p>
      ${garmentCountSavedHtml(existing)}
      <div class="row" style="margin-top:0.75rem;">
        <button type="button" class="ghost lavar-count-close">Cerrar</button>
      </div>
    </div>`;
    return;
  }
  container.innerHTML = `
    <div class="lavar-count-inner">
      <h4 class="lavar-count-title">Conteo de prendas — ${escapeHtml(lineLabel)}</h4>
      <form class="garment-count-form">
        <label>Persona responsable del conteo
          <select name="responsibleName" required>${garmentCountResponsibleOptions()}</select>
        </label>
        <p class="msg" style="margin:0.5rem 0 0.35rem">Prendas contadas (enteros mayores a cero). Pulse <strong>Enter</strong> en una fila para agregar otra. La fecha y hora se registran al guardar.</p>
        <div class="garment-count-items">${garmentCountItemsTableHtml()}</div>
        <div class="row" style="margin-top:0.5rem;flex-wrap:wrap;gap:0.5rem;">
          <button type="button" class="ghost garment-add-row">+ Agregar tipo de prenda</button>
          <button type="button" class="primary garment-count-save">Guardar conteo</button>
          <button type="button" class="ghost lavar-count-close">Cerrar</button>
        </div>
        <p class="msg garment-count-msg"></p>
      </form>
    </div>`;
}

function appendGarmentCountRow(itemsWrap, { focus = true } = {}) {
  const tbody =
    itemsWrap.querySelector(".garment-count-edit-table tbody") ?? itemsWrap;
  const wrap = document.createElement("tbody");
  wrap.innerHTML = garmentCountItemRowHtml();
  const row = wrap.querySelector("tr");
  if (!row) return null;
  tbody.appendChild(row);
  bindGarmentTypeRow(row);
  if (focus) focusGarmentTypeOnRow(row);
  return row;
}

function showLavarWashingDialog(serviceName) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "lavar-modal-overlay";
    overlay.innerHTML = `
      <div class="card lavar-modal" role="dialog" aria-labelledby="lavar-wash-title">
        <h3 id="lavar-wash-title" style="margin:0 0 0.5rem">Completar lavado</h3>
        <p class="msg">¿Se completó el lavado de <strong>${escapeHtml(serviceName)}</strong>?</p>
        <label style="display:block;margin-top:0.75rem">Persona que ejecutó el lavado
          <select id="lavar-wash-responsible" required>${garmentCountResponsibleOptions()}</select>
        </label>
        <p class="msg" style="margin:0.5rem 0 0">Se registrará la fecha y hora al confirmar.</p>
        <div class="row" style="margin-top:0.85rem;flex-wrap:wrap;gap:0.5rem;">
          <button type="button" class="primary" id="lavar-wash-confirm">Sí, lavado completado</button>
          <button type="button" class="ghost" id="lavar-wash-cancel">Cancelar</button>
        </div>
      </div>`;
    const close = (result) => {
      overlay.remove();
      resolve(result);
    };
    overlay.querySelector("#lavar-wash-cancel")?.addEventListener("click", () => close(null));
    overlay.querySelector("#lavar-wash-confirm")?.addEventListener("click", () => {
      const washedBy = String(
        overlay.querySelector("#lavar-wash-responsible")?.value ?? ""
      ).trim();
      if (!washedBy) {
        window.alert("Seleccione quién ejecutó el lavado.");
        return;
      }
      close({ washedBy });
    });
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) close(null);
    });
    document.body.appendChild(overlay);
  });
}

function bindLavarCountClose(panelRoot, lineId) {
  panelRoot.querySelector(".lavar-count-close")?.addEventListener("click", () => {
    const row = panels.lavar?.querySelector(`.lavar-count-row[data-line-id="${lineId}"]`);
    if (row) row.hidden = true;
  });
}

function bindGarmentCountForm(panelRoot, orderId, lineId) {
  const form = panelRoot.querySelector(".garment-count-form");
  const itemsWrap = panelRoot.querySelector(".garment-count-items");
  bindLavarCountClose(panelRoot, lineId);
  if (!form || !itemsWrap) return;

  bindAllGarmentTypeRows(itemsWrap);

  panelRoot.querySelector(".garment-add-row")?.addEventListener("click", () => {
    appendGarmentCountRow(itemsWrap, { focus: true });
  });

  itemsWrap.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".garment-remove-row");
    if (!btn) return;
    const rows = itemsWrap.querySelectorAll(".garment-count-item-row");
    if (rows.length <= 1) {
      window.alert("Debe haber al menos un tipo de prenda en el conteo.");
      return;
    }
    btn.closest(".garment-count-item-row")?.remove();
  });

  form.addEventListener("submit", (ev) => ev.preventDefault());
  form.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter") return;
    if (!ev.target.closest(".garment-count-items")) return;
    if (ev.target.tagName === "BUTTON") return;
    ev.preventDefault();
    appendGarmentCountRow(itemsWrap, { focus: true });
  });

  const saveCount = async () => {
    const msg = panelRoot.querySelector(".garment-count-msg");
    msg?.classList.remove("error");
    const responsibleName = String(form.querySelector('[name="responsibleName"]')?.value ?? "").trim();
    const itemRows = [...itemsWrap.querySelectorAll(".garment-count-item-row")];
    const items = [];
    for (let i = 0; i < itemRows.length; i++) {
      const row = itemRows[i];
      const sel = row.querySelector(".garment-type-select");
      const garmentType = resolveGarmentTypeFromRow(row);
      if (!sel?.value) {
        msg.textContent = `Fila ${i + 1}: seleccione el tipo de prenda.`;
        msg.classList.add("error");
        return;
      }
      if (sel.value === GARMENT_TYPE_OTHER && !garmentType) {
        msg.textContent = `Fila ${i + 1}: especifique el tipo de prenda en OTRO.`;
        msg.classList.add("error");
        return;
      }
      items.push({
        garmentType,
        quantity: Number(row.querySelector(".garment-qty")?.value),
      });
    }
    try {
      await api(`/api/orders/${orderId}/lines/${lineId}/garment-counts`, {
        method: "POST",
        body: JSON.stringify({ responsibleName, items }),
      });
      const countRow = panels.lavar?.querySelector(`.lavar-count-row[data-line-id="${lineId}"]`);
      if (countRow) countRow.hidden = true;
      await renderLavarPanel();
    } catch (e) {
      msg.textContent = e.message;
      msg.classList.add("error");
    }
  };

  panelRoot.querySelector(".garment-count-save")?.addEventListener("click", saveCount);
}

async function openLavarGarmentCount(orderId, lineId, serviceName) {
  const row = panels.lavar?.querySelector(`.lavar-count-row[data-line-id="${lineId}"]`);
  const body = panels.lavar?.querySelector(`#lavar-count-body-${lineId}`);
  if (!row || !body) return;
  row.hidden = false;
  body.innerHTML = '<p class="msg">Cargando conteo…</p>';
  try {
    const { counts } = await api(`/api/orders/${orderId}/lines/${lineId}/garment-counts`);
    renderLavarGarmentCountPanel(body, serviceName, counts);
    bindGarmentCountForm(body, orderId, lineId);
  } catch (e) {
    body.innerHTML = `<p class="msg error">${escapeHtml(e.message)}</p>`;
  }
}

async function advanceWorkQueueLineStatus(
  orderId,
  lineId,
  serviceType,
  currentStatus,
  panelMode = "lavar"
) {
  const nextSt = nextLineStatusForType(serviceType, currentStatus);
  if (!nextSt) {
    window.alert("Esta línea no tiene un siguiente estado.");
    return;
  }
  await api(`/api/orders/${orderId}/lines/${lineId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: nextSt }),
  });
  if (panelMode === "secar") await renderSecarPanel();
  else await renderLavarPanel();
}

async function advanceLavarLineStatus(orderId, lineId, serviceType, currentStatus) {
  return advanceWorkQueueLineStatus(orderId, lineId, serviceType, currentStatus, "lavar");
}

async function completeLavarWashingForLine(
  orderId,
  lineId,
  serviceName,
  serviceType,
  currentStatus
) {
  const nextSt = nextLineStatusForType(serviceType, currentStatus);
  if (serviceType !== "LAVANDERIA" || nextSt !== "LAVADO") {
    return advanceLavarLineStatus(orderId, lineId, serviceType, currentStatus);
  }
  const confirmed = await showLavarWashingDialog(serviceName);
  if (!confirmed) return;
  await api(`/api/orders/${orderId}/lines/${lineId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "LAVADO", washedBy: confirmed.washedBy }),
  });
  await renderLavarPanel();
}

async function handleWorkQueuePanelClick(ev) {
  const btn = ev.target.closest(".work-queue-action-btn");
  if (!btn) return;
  const panelMode = btn.dataset.panelMode;
  const cfg = WORK_QUEUE_PANELS[panelMode];
  const el = panels[panelMode];
  if (!cfg || !el) return;
  ev.preventDefault();
  const orderId = Number(btn.dataset.orderId);
  const lineId = Number(btn.dataset.lineId);
  const unit = btn.dataset.unit;
  const serviceType = btn.dataset.serviceType;
  const status = btn.dataset.status;
  const serviceName = btn.dataset.serviceName || "";
  const hasCount = btn.dataset.hasCount === "1";
  if (panelMode === "lavar" && isKilogramoUnit(unit) && !hasCount) {
    try {
      await openLavarCountPanel(orderId, lineId, serviceName, el);
    } catch (err) {
      window.alert(err.message);
    }
    return;
  }
  try {
    if (panelMode === "lavar" && serviceType === "LAVANDERIA") {
      if (isKilogramoUnit(unit)) {
        const counted = await lineHasGarmentCount(orderId, lineId);
        if (!counted) {
          window.alert(
            "Debe contar las prendas antes de registrar el lavado."
          );
          await openLavarCountPanel(orderId, lineId, serviceName, el);
          return;
        }
      }
      await completeLavarWashingForLine(
        orderId,
        lineId,
        serviceName,
        serviceType,
        status
      );
    } else {
      await advanceWorkQueueLineStatus(
        orderId,
        lineId,
        serviceType,
        status,
        panelMode
      );
    }
  } catch (err) {
    window.alert(err.message);
  }
}

async function renderWorkQueuePanel(panelMode) {
  const cfg = WORK_QUEUE_PANELS[panelMode];
  const el = panels[panelMode];
  if (!cfg || !el) return;

  const refresh = () =>
    panelMode === "lavar" ? renderLavarPanel() : renderSecarPanel();

  el.innerHTML = "<p class=\"msg\">Cargando…</p>";
  try {
    const { groups, totalLines } = await api(cfg.api);
    if (!groups?.length) {
      el.innerHTML = `
        <div class="card">
          <div class="row" style="justify-content:space-between;align-items:center;">
            <h2 style="margin:0">${cfg.title}</h2>
            <button type="button" class="ghost" id="btn-refresh-${panelMode}">Actualizar</button>
          </div>
          <p class="msg">${cfg.emptyMessage}</p>
        </div>`;
      el.querySelector(`#btn-refresh-${panelMode}`)?.addEventListener("click", refresh);
      return;
    }

    const blocks = groups
      .map((g) => {
        const entrega = g.promiseDate
          ? escapeHtml(String(g.promiseDate).slice(0, 10))
          : "Sin fecha";
        const lineRows = (g.lines || [])
          .map((l) => {
            const unitLbl = SERVICE_UNIT_LABEL[l.serviceUnit] || l.serviceUnit || "";
            const countRow =
              cfg.showGarmentCount && isKilogramoUnit(l.serviceUnit)
                ? `<tr class="lavar-count-row" data-line-id="${l.id}" data-order-id="${g.orderId}" hidden>
            <td colspan="6" class="lavar-count-cell"><div id="lavar-count-body-${l.id}" class="lavar-count-body"></div></td>
          </tr>`
                : "";
            return `<tr class="lavar-line-row" data-line-id="${l.id}" data-order-id="${g.orderId}">
            <td>${escapeHtml(l.serviceName)}</td>
            <td>${l.quantity} ${escapeHtml(unitLbl)}</td>
            <td>${displayCell(l.container)}</td>
            <td>${displayCell(l.observations)}</td>
            <td>${workQueueStatusLabel(l)}</td>
            <td class="col-sig-paso">${workQueueNextStepButton(l, g.orderId, panelMode)}</td>
          </tr>${countRow}`;
          })
          .join("");
        return `
        <section class="lavar-order-group card" data-order-id="${g.orderId}">
          <div class="lavar-order-head row" style="justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:0.5rem;">
            <div>
              <h3 style="margin:0 0 0.25rem;font-size:1rem;">
                <button type="button" class="link-btn lavar-open-order" data-order-id="${g.orderId}">${escapeHtml(g.folio)}</button>
              </h3>
              <p class="msg" style="margin:0">Entrega: <strong>${entrega}</strong> · ${escapeHtml(g.clientName || "")}</p>
            </div>
            <span class="msg">${g.lines.length} línea(s)</span>
          </div>
          <div class="lines-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Servicio</th>
                  <th>Cantidad</th>
                  <th>Contenedor</th>
                  <th>Observaciones</th>
                  <th>Estado</th>
                  <th class="col-sig-paso">Sig. Paso</th>
                </tr>
              </thead>
              <tbody>${lineRows}</tbody>
            </table>
          </div>
        </section>`;
      })
      .join("");

    el.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:0.75rem;">
          <div>
            <h2 style="margin:0">${cfg.title}</h2>
            <p class="msg" style="margin:0.35rem 0 0">${totalLines} línea(s) en ${cfg.summaryStatus} · ${groups.length} orden(es) · ordenadas por fecha de entrega</p>
          </div>
          <button type="button" class="ghost" id="btn-refresh-${panelMode}">Actualizar</button>
        </div>
      </div>
      ${blocks}`;

    el.innerHTML = el.innerHTML
      .replace(/<motion>/g, "<div>")
      .replace(/<\/motion>/g, "</div>")
      .replace(/<motion /g, "<div ");

    el.querySelector(`#btn-refresh-${panelMode}`)?.addEventListener("click", refresh);
    el.querySelectorAll(".lavar-open-order").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openOrderDetail(Number(btn.dataset.orderId));
      });
    });

    if (!workQueuePanelClickBound.has(el)) {
      workQueuePanelClickBound.set(el, true);
      el.addEventListener("click", handleWorkQueuePanelClick);
    }
  } catch (e) {
    el.innerHTML = `<p class="msg error">${escapeHtml(e.message)}</p>`;
  }
}

async function renderLavarPanel() {
  return renderWorkQueuePanel("lavar");
}

async function renderSecarPanel() {
  return renderWorkQueuePanel("secar");
}

initTabs();
setActiveTab("orders");
renderOrdersList();
