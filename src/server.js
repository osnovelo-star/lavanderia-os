import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  db,
  rowClient,
  rowService,
  canTransition,
  canLineTransition,
  initialLineStatus,
  nextLineStatus,
  aggregateOrderStatusFromLineStatuses,
  NEXT_STATUS,
  PAYMENT_METHODS,
  normalizePaymentMethod,
  getOpenCut,
  recalcCutTotals,
  getOrderPaidTotal,
  rowCut,
  rowPayment,
  rowExpense,
  SERVICE_UNITS,
  normalizeServiceUnit,
  GARMENT_COUNT_RESPONSIBLES,
  GARMENT_TYPE_OTHER,
  normalizeGarmentCountResponsible,
  normalizeGarmentType,
} from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
const app = express();
const PORT = Number(process.env.PORT) || 3000;

function isKgServiceUnit(unit) {
  return normalizeServiceUnit(unit, "") === "kilogramo";
}

app.use(express.json({ limit: "1mb" }));
app.use(express.static(publicDir));

function badRequest(res, message) {
  res.status(400).json({ ok: false, error: message });
}

function notFound(res, message = "No encontrado") {
  res.status(404).json({ ok: false, error: message });
}

const DELIVERY_MODES = [
  "Si",
  "No",
  "UPAEP",
  "Cuartos Noria",
  "Cuartos Prados",
  "Cortesia",
];

/** Valor de «Entrega a Domicilio» almacenado en `orders.delivery_mode`. */
function normalizeDeliveryModeInput(raw, defaultMode = "No") {
  if (raw === undefined || raw === null || raw === "") return defaultMode;
  const s = String(raw).trim();
  if (!DELIVERY_MODES.includes(s)) {
    return null;
  }
  return s;
}

/** Alinea `orders.status` con el estado agregado de sus líneas (cuello de botella). */
function recomputeOrderStatusFromLines(orderId, skipLog = false) {
  const order = db.prepare("SELECT status FROM orders WHERE id = ?").get(orderId);
  if (!order) return;
  if (order.status === "ENTREGADO" || order.status === "CERRADO") return;

  const rows = db.prepare("SELECT status FROM order_lines WHERE order_id = ?").all(orderId);
  if (!rows.length) return;
  const agg = aggregateOrderStatusFromLineStatuses(rows.map((r) => r.status));
  if (order.status === agg) return;
  db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(agg, orderId);
  if (!skipLog) {
    db.prepare(
      `INSERT INTO order_status_log (order_id, from_status, to_status, note) VALUES (?, ?, ?, ?)`
    ).run(orderId, order.status, agg, "Estado derivado de las líneas");
  }
}

function syncAllOrderStatusesFromLines() {
  const ids = db.prepare("SELECT id FROM orders").all();
  for (const { id } of ids) {
    recomputeOrderStatusFromLines(id, true);
  }
}

/** Avanza cada línea un paso en su flujo según el tipo de servicio. */
function advanceAllLinesOneStep(orderId) {
  const lines = db
    .prepare(
      `SELECT ol.id, ol.status, s.type AS service_type
       FROM order_lines ol
       JOIN services s ON s.id = ol.service_id
       WHERE ol.order_id = ?`
    )
    .all(orderId);
  const update = db.prepare("UPDATE order_lines SET status = ? WHERE id = ?");
  for (const ln of lines) {
    const next = nextLineStatus(ln.service_type, ln.status);
    if (next) update.run(next, ln.id);
  }
}

/** Clientes */
app.get("/api/clients", (req, res) => {
  const activeOnly = req.query.active === "1";
  const rows = activeOnly
    ? db.prepare("SELECT * FROM clients WHERE active = 1 ORDER BY name").all()
    : db.prepare("SELECT * FROM clients ORDER BY name").all();
  res.json({ ok: true, clients: rows.map(rowClient) });
});

app.post("/api/clients", (req, res) => {
  const { name, phone = "", address = "", notes = "", active = true } = req.body ?? {};
  if (!name || typeof name !== "string" || !name.trim()) {
    return badRequest(res, "El nombre del cliente es obligatorio");
  }
  const info = db
    .prepare(
      "INSERT INTO clients (name, phone, address, notes, active) VALUES (@name, @phone, @address, @notes, @active)"
    )
    .run({
      name: name.trim(),
      phone: String(phone).trim(),
      address: String(address).trim(),
      notes: String(notes).trim(),
      active: active ? 1 : 0,
    });
  const row = db.prepare("SELECT * FROM clients WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json({ ok: true, client: rowClient(row) });
});

app.put("/api/clients/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const existing = db.prepare("SELECT * FROM clients WHERE id = ?").get(id);
  if (!existing) return notFound(res);

  const { name, phone, address, notes, active } = req.body ?? {};
  const nameNext =
    name !== undefined ? String(name).trim() : existing.name;
  if (!nameNext) return badRequest(res, "El nombre no puede quedar vacío");

  db.prepare(
    `UPDATE clients SET name = @name, phone = @phone, address = @address, notes = @notes, active = @active WHERE id = @id`
  ).run({
    id,
    name: nameNext,
    phone: phone !== undefined ? String(phone).trim() : existing.phone,
    address:
      address !== undefined
        ? String(address).trim()
        : (existing.address ?? ""),
    notes: notes !== undefined ? String(notes).trim() : existing.notes,
    active: active !== undefined ? (active ? 1 : 0) : existing.active,
  });
  const row = db.prepare("SELECT * FROM clients WHERE id = ?").get(id);
  res.json({ ok: true, client: rowClient(row) });
});

/** Servicios */
app.get("/api/services", (req, res) => {
  const activeOnly = req.query.active === "1";
  const rows = activeOnly
    ? db.prepare("SELECT * FROM services WHERE active = 1 ORDER BY type, name").all()
    : db.prepare("SELECT * FROM services ORDER BY type, name").all();
  res.json({ ok: true, services: rows.map(rowService) });
});

app.post("/api/services", (req, res) => {
  const { name, type, unit = "pieza", price = 0, active = true } = req.body ?? {};
  if (!name || typeof name !== "string" || !name.trim()) {
    return badRequest(res, "El nombre del servicio es obligatorio");
  }
  const allowed = ["LAVANDERIA", "TINTORERIA", "PLANCHADO", "OTRO"];
  if (!allowed.includes(type)) {
    return badRequest(res, "type debe ser LAVANDERIA, TINTORERIA, PLANCHADO u OTRO");
  }
  const unitNorm = normalizeServiceUnit(unit);
  if (!unitNorm) {
    return badRequest(
      res,
      `Unidad inválida. Use: ${SERVICE_UNITS.join(", ")}`
    );
  }
  const priceNum = Number(price);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    return badRequest(res, "Precio inválido");
  }
  const info = db
    .prepare(
      `INSERT INTO services (name, type, unit, price, active) VALUES (@name, @type, @unit, @price, @active)`
    )
    .run({
      name: name.trim(),
      type,
      unit: unitNorm,
      price: priceNum,
      active: active ? 1 : 0,
    });
  const row = db.prepare("SELECT * FROM services WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json({ ok: true, service: rowService(row) });
});

app.put("/api/services/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const existing = db.prepare("SELECT * FROM services WHERE id = ?").get(id);
  if (!existing) return notFound(res);

  const { name, type, unit, price, active } = req.body ?? {};
  const allowed = ["LAVANDERIA", "TINTORERIA", "PLANCHADO", "OTRO"];
  let typeNext = existing.type;
  if (type !== undefined) {
    if (!allowed.includes(type)) return badRequest(res, "type inválido");
    typeNext = type;
  }
  let priceNext = existing.price;
  if (price !== undefined) {
    const priceNum = Number(price);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      return badRequest(res, "Precio inválido");
    }
    priceNext = priceNum;
  }
  const nameNext =
    name !== undefined ? String(name).trim() : existing.name;
  if (!nameNext) return badRequest(res, "El nombre no puede quedar vacío");

  let unitNext = existing.unit;
  if (unit !== undefined) {
    const unitNorm = normalizeServiceUnit(unit, "");
    if (!unitNorm) {
      return badRequest(
        res,
        `Unidad inválida. Use: ${SERVICE_UNITS.join(", ")}`
      );
    }
    unitNext = unitNorm;
  }

  db.prepare(
    `UPDATE services SET name = @name, type = @type, unit = @unit, price = @price, active = @active WHERE id = @id`
  ).run({
    id,
    name: nameNext,
    type: typeNext,
    unit: unitNext,
    price: priceNext,
    active: active !== undefined ? (active ? 1 : 0) : existing.active,
  });
  const row = db.prepare("SELECT * FROM services WHERE id = ?").get(id);
  res.json({ ok: true, service: rowService(row) });
});

function loadOrderDetail(orderId) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) return null;
  const client = db.prepare("SELECT * FROM clients WHERE id = ?").get(order.client_id);
  const lines = db
    .prepare(
      `SELECT ol.*, s.name AS service_name, s.type AS service_type, s.unit AS service_unit
       FROM order_lines ol
       JOIN services s ON s.id = ol.service_id
       WHERE ol.order_id = ?
       ORDER BY ol.id`
    )
    .all(orderId);
  const statusLog = db
    .prepare(
      `SELECT * FROM order_status_log WHERE order_id = ? ORDER BY id ASC`
    )
    .all(orderId);
  const paidTotal = getOrderPaidTotal(orderId);
  const payments = db
    .prepare(
      `SELECT p.*, o.folio AS order_folio
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE p.order_id = ?
       ORDER BY p.id ASC`
    )
    .all(orderId);

  return {
    id: order.id,
    folio: order.folio,
    clientId: order.client_id,
    client: client ? rowClient(client) : null,
    receivedAt: order.received_at,
    promiseDate: order.promise_date || null,
    entregaDomicilio: order.delivery_mode != null ? String(order.delivery_mode) : "No",
    status: order.status,
    notes: order.notes,
    subtotal: order.subtotal,
    paidTotal,
    balanceDue: Math.round((order.subtotal - paidTotal) * 100) / 100,
    createdAt: order.created_at,
    payments: payments.map(rowPayment),
    lines: lines.map((l) => {
      const obs =
        String(l.observations ?? "").trim() || String(l.notes ?? "").trim() || "";
      return {
        id: l.id,
        serviceId: l.service_id,
        serviceName: l.service_name,
        serviceType: l.service_type,
        serviceUnit: l.service_unit,
        quantity: l.quantity,
        unitPrice: l.unit_price,
        lineTotal: l.line_total,
        container: String(l.container ?? "").trim(),
        observations: obs,
        status: l.status || "ABIERTO",
      };
    }),
    statusLog: statusLog.map((e) => ({
      id: e.id,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      changedAt: e.changed_at,
      note: e.note,
    })),
  };
}

/** Órdenes */
app.get("/api/orders", (req, res) => {
  const status = req.query.status;
  const clientId = req.query.clientId ? Number(req.query.clientId) : null;
  const from = req.query.from ? String(req.query.from).trim() : "";
  const to = req.query.to ? String(req.query.to).trim() : "";

  let sql = `
    SELECT o.*, c.name AS client_name
    FROM orders o
    JOIN clients c ON c.id = o.client_id
    WHERE 1=1
  `;
  const params = [];
  if (status) {
    sql += " AND o.status = ?";
    params.push(status);
  }
  if (clientId && Number.isInteger(clientId) && clientId > 0) {
    sql += " AND o.client_id = ?";
    params.push(clientId);
  }
  if (from) {
    sql += " AND date(o.received_at) >= date(?)";
    params.push(from);
  }
  if (to) {
    sql += " AND date(o.received_at) <= date(?)";
    params.push(to);
  }
  sql += " ORDER BY o.received_at DESC, o.id DESC";

  const rows = db.prepare(sql).all(...params);
  res.json({
    ok: true,
    orders: rows.map((o) => ({
      id: o.id,
      folio: o.folio,
      clientId: o.client_id,
      clientName: o.client_name,
      receivedAt: o.received_at,
      promiseDate: o.promise_date || null,
      entregaDomicilio: o.delivery_mode != null ? String(o.delivery_mode) : "No",
      status: o.status,
      notes: o.notes,
      subtotal: o.subtotal,
      createdAt: o.created_at,
    })),
  });
});

app.get("/api/orders/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const detail = loadOrderDetail(id);
  if (!detail) return notFound(res, "Orden no encontrada");
  res.json({ ok: true, order: detail });
});

app.post("/api/orders", (req, res) => {
  const { clientId, receivedAt, promiseDate, notes = "", lines = [] } = req.body ?? {};
  const deliveryNorm = normalizeDeliveryModeInput(
    req.body?.entregaDomicilio ?? req.body?.deliveryMode
  );
  if (deliveryNorm === null) {
    return badRequest(
      res,
      `entregaDomicilio debe ser uno de: ${DELIVERY_MODES.join(", ")}`
    );
  }
  const cid = Number(clientId);
  if (!Number.isInteger(cid) || cid < 1) {
    return badRequest(res, "clientId inválido");
  }
  const client = db.prepare("SELECT * FROM clients WHERE id = ? AND active = 1").get(cid);
  if (!client) return badRequest(res, "Cliente no existe o está inactivo");

  if (!Array.isArray(lines) || lines.length === 0) {
    return badRequest(res, "La orden debe tener al menos una línea");
  }

  const promiseDateNorm =
    promiseDate !== undefined && promiseDate !== null
      ? String(promiseDate).trim()
      : "";
  if (!promiseDateNorm) {
    return badRequest(res, "La fecha de entrega es obligatoria");
  }

  const received =
    receivedAt && String(receivedAt).trim()
      ? String(receivedAt).trim()
      : new Date().toISOString().slice(0, 16);

  const insertOrder = db.prepare(
    `INSERT INTO orders (folio, client_id, received_at, promise_date, delivery_mode, status, notes, subtotal)
     VALUES (NULL, @client_id, @received_at, @promise_date, @delivery_mode, 'ABIERTO', @notes, @subtotal)`
  );
  const setFolio = db.prepare(
    `UPDATE orders SET folio = @folio WHERE id = @id`
  );
  const insertLine = db.prepare(
    `INSERT INTO order_lines (order_id, service_id, quantity, unit_price, line_total, notes, container, observations, status)
     VALUES (@order_id, @service_id, @quantity, @unit_price, @line_total, @notes, @container, @observations, @status)`
  );
  const insertLog = db.prepare(
    `INSERT INTO order_status_log (order_id, from_status, to_status, note)
     VALUES (@order_id, NULL, 'ABIERTO', @note)`
  );

  const tx = db.transaction(() => {
    let subtotal = 0;
    const resolvedLines = [];

    for (const raw of lines) {
      const serviceId = Number(raw.serviceId);
      const qty = Number(raw.quantity);
      if (!Number.isInteger(serviceId) || serviceId < 1) {
        throw new Error("serviceId inválido en una línea");
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error("quantity debe ser mayor a 0");
      }
      const svc = db
        .prepare("SELECT * FROM services WHERE id = ? AND active = 1")
        .get(serviceId);
      if (!svc) throw new Error(`Servicio ${serviceId} no existe o está inactivo`);
      const unitPrice = Number(svc.price);
      const lineTotal = Math.round(qty * unitPrice * 100) / 100;
      subtotal += lineTotal;
      resolvedLines.push({
        service_id: serviceId,
        service_type: svc.type,
        quantity: qty,
        unit_price: unitPrice,
        line_total: lineTotal,
        notes: "",
        container: String(raw.container ?? "").trim(),
        observations:
          String(raw.observations ?? "").trim() || String(raw.notes ?? "").trim(),
      });
    }

    subtotal = Math.round(subtotal * 100) / 100;

    const info = insertOrder.run({
      client_id: cid,
      received_at: received,
      promise_date: promiseDateNorm,
      delivery_mode: deliveryNorm,
      notes: String(notes).trim(),
      subtotal,
    });
    const orderId = info.lastInsertRowid;
    const folio = `OS-${String(orderId).padStart(6, "0")}`;
    setFolio.run({ folio, id: orderId });

    for (const L of resolvedLines) {
      insertLine.run({
        order_id: orderId,
        service_id: L.service_id,
        quantity: L.quantity,
        unit_price: L.unit_price,
        line_total: L.line_total,
        notes: L.notes,
        container: L.container,
        observations: L.observations,
        status: initialLineStatus(L.service_type),
      });
    }

    insertLog.run({ order_id: orderId, note: "Orden creada" });
    recomputeOrderStatusFromLines(orderId, true);
    return orderId;
  });

  let orderId;
  try {
    orderId = tx();
  } catch (e) {
    return badRequest(res, e.message || "No se pudo crear la orden");
  }

  const detail = loadOrderDetail(orderId);
  res.status(201).json({ ok: true, order: detail });
});

app.patch("/api/orders/:id/status", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const { status: target, note = "" } = req.body ?? {};
  if (!target || typeof target !== "string") {
    return badRequest(res, "Debe enviar status");
  }

  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(id);
  if (!order) return notFound(res, "Orden no encontrada");
  if (order.status === "CERRADO") {
    return badRequest(res, "La orden ya está cerrada");
  }

  const lineRows = db.prepare("SELECT status FROM order_lines WHERE order_id = ?").all(id);
  if (!lineRows.length) {
    return badRequest(res, "La orden no tiene líneas");
  }

  const agg = aggregateOrderStatusFromLineStatuses(lineRows.map((l) => l.status));
  const orderNext = NEXT_STATUS[order.status] || null;

  if (target === "ENTREGADO" || target === "CERRADO") {
    if (orderNext !== target) {
      return badRequest(
        res,
        `La orden está en «${order.status}»; el siguiente paso es «${orderNext || "—"}», no «${target}».`
      );
    }
    if (target === "ENTREGADO" && agg !== "LISTO") {
      return badRequest(res, "Todas las líneas deben estar en Listo antes de marcar Entregado.");
    }
    const tx = db.transaction(() => {
      db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(target, id);
      db.prepare(
        `INSERT INTO order_status_log (order_id, from_status, to_status, note) VALUES (?, ?, ?, ?)`
      ).run(id, order.status, target, String(note).trim());
    });
    tx();
  } else if (target === "EN_PROCESO") {
    if (!canTransition(agg, target)) {
      const next = NEXT_STATUS[agg] || "—";
      return badRequest(
        res,
        `El conjunto del pedido está en «${agg}»; el siguiente paso es «${next}», no «${target}».`
      );
    }
    const tx = db.transaction(() => {
      advanceAllLinesOneStep(id);
    });
    tx();
    recomputeOrderStatusFromLines(id);
    const updated = db.prepare("SELECT status FROM orders WHERE id = ?").get(id);
    if (updated && updated.status !== order.status) {
      db.prepare(
        `INSERT INTO order_status_log (order_id, from_status, to_status, note) VALUES (?, ?, ?, ?)`
      ).run(id, order.status, updated.status, String(note).trim());
    }
  } else if (target === "LISTO") {
    if (orderNext !== "LISTO") {
      return badRequest(
        res,
        `La orden está en «${order.status}»; el siguiente paso es «${orderNext || "—"}», no «LISTO».`
      );
    }
    const notReady = db
      .prepare(
        `SELECT ol.id, ol.status, s.name AS service_name
         FROM order_lines ol
         JOIN services s ON s.id = ol.service_id
         WHERE ol.order_id = ? AND ol.status != 'LISTO'`
      )
      .all(id);
    if (notReady.length) {
      const list = notReady
        .map((l) => `«${l.service_name}» (${l.status})`)
        .join(", ");
      return badRequest(
        res,
        `No se puede marcar la orden como Listo. Líneas pendientes: ${list}. Avance cada línea hasta Listo.`
      );
    }
    if (order.status === "LISTO") {
      return badRequest(res, "La orden ya está en Listo");
    }
    const tx = db.transaction(() => {
      db.prepare("UPDATE orders SET status = ? WHERE id = ?").run("LISTO", id);
      db.prepare(
        `INSERT INTO order_status_log (order_id, from_status, to_status, note) VALUES (?, ?, ?, ?)`
      ).run(id, order.status, "LISTO", String(note).trim());
    });
    tx();
  } else {
    return badRequest(res, `Estado de orden no válido: ${target}`);
  }

  const detail = loadOrderDetail(id);
  res.json({ ok: true, order: detail });
});

function loadGarmentCountsForLine(lineId) {
  const counts = db
    .prepare(
      `SELECT id, order_line_id, responsible_name, counted_at
       FROM line_garment_counts
       WHERE order_line_id = ?
       ORDER BY counted_at DESC, id DESC`
    )
    .all(lineId);
  const itemsStmt = db.prepare(
    `SELECT id, garment_type, quantity
     FROM line_garment_count_items
     WHERE count_id = ?
     ORDER BY id ASC`
  );
  return counts.map((c) => {
    const items = itemsStmt.all(c.id).map((i) => ({
      id: i.id,
      garmentType: i.garment_type,
      quantity: i.quantity,
    }));
    const totalPieces = items.reduce((sum, i) => sum + i.quantity, 0);
    return {
      id: c.id,
      orderLineId: c.order_line_id,
      responsibleName: c.responsible_name,
      countedAt: c.counted_at,
      items,
      totalPieces,
    };
  });
}

function parseGarmentCountItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: "Debe registrar al menos una prenda en el conteo" };
  }
  const items = [];
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    const garmentType = normalizeGarmentType(row?.garmentType ?? row?.garment_type);
    if (!garmentType) {
      return {
        error: `Fila ${i + 1}: seleccione un tipo de prenda${
          String(row?.garmentType ?? "").trim().toUpperCase() === GARMENT_TYPE_OTHER
            ? " o especifique el nombre en OTRO"
            : ""
        }`,
      };
    }
    const qty = Number(row?.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      return { error: `Fila ${i + 1}: la cantidad debe ser un entero mayor a cero` };
    }
    items.push({ garmentType, quantity: qty });
  }
  return { items };
}

app.get("/api/orders/:orderId/lines/:lineId/garment-counts", (req, res) => {
  const orderId = Number(req.params.orderId);
  const lineId = Number(req.params.lineId);
  if (!Number.isInteger(orderId) || orderId < 1 || !Number.isInteger(lineId) || lineId < 1) {
    return badRequest(res, "Id inválido");
  }
  const line = db
    .prepare(
      `SELECT ol.id, s.unit AS service_unit
       FROM order_lines ol
       JOIN services s ON s.id = ol.service_id
       WHERE ol.id = ? AND ol.order_id = ?`
    )
    .get(lineId, orderId);
  if (!line) return notFound(res, "Línea no encontrada");
  if (!isKgServiceUnit(line.service_unit)) {
    return badRequest(res, "El conteo de prendas solo aplica a líneas con unidad kilogramo");
  }
  res.json({ ok: true, counts: loadGarmentCountsForLine(lineId) });
});

app.post("/api/orders/:orderId/lines/:lineId/garment-counts", (req, res) => {
  const orderId = Number(req.params.orderId);
  const lineId = Number(req.params.lineId);
  if (!Number.isInteger(orderId) || orderId < 1 || !Number.isInteger(lineId) || lineId < 1) {
    return badRequest(res, "Id inválido");
  }
  const line = db
    .prepare(
      `SELECT ol.id, s.unit AS service_unit
       FROM order_lines ol
       JOIN services s ON s.id = ol.service_id
       WHERE ol.id = ? AND ol.order_id = ?`
    )
    .get(lineId, orderId);
  if (!line) return notFound(res, "Línea no encontrada");
  if (!isKgServiceUnit(line.service_unit)) {
    return badRequest(res, "El conteo de prendas solo aplica a líneas con unidad kilogramo");
  }

  const responsibleName = normalizeGarmentCountResponsible(req.body?.responsibleName);
  if (!responsibleName) {
    return badRequest(
      res,
      `Seleccione quién realizó el conteo (${GARMENT_COUNT_RESPONSIBLES.join(", ")})`
    );
  }

  const parsed = parseGarmentCountItems(req.body?.items);
  if (parsed.error) return badRequest(res, parsed.error);

  const existingCount = db
    .prepare("SELECT id FROM line_garment_counts WHERE order_line_id = ?")
    .get(lineId);
  if (existingCount) {
    return badRequest(res, "Esta línea ya tiene un conteo de prendas registrado");
  }

  const countedAt = new Date().toISOString().slice(0, 19).replace("T", " ");

  const insertCount = db.prepare(
    `INSERT INTO line_garment_counts (order_line_id, responsible_name, counted_at)
     VALUES (?, ?, ?)`
  );
  const insertItem = db.prepare(
    `INSERT INTO line_garment_count_items (count_id, garment_type, quantity)
     VALUES (?, ?, ?)`
  );

  const tx = db.transaction(() => {
    const r = insertCount.run(lineId, responsibleName, countedAt);
    const countId = r.lastInsertRowid;
    for (const item of parsed.items) {
      insertItem.run(countId, item.garmentType, item.quantity);
    }
    return countId;
  });

  const countId = tx();
  const counts = loadGarmentCountsForLine(lineId);
  const created = counts.find((c) => c.id === Number(countId));
  res.status(201).json({ ok: true, count: created, counts });
});

app.patch("/api/orders/:orderId/lines/:lineId/status", (req, res) => {
  const orderId = Number(req.params.orderId);
  const lineId = Number(req.params.lineId);
  if (!Number.isInteger(orderId) || orderId < 1 || !Number.isInteger(lineId) || lineId < 1) {
    return badRequest(res, "Id inválido");
  }
  const { status: target } = req.body ?? {};
  if (!target || typeof target !== "string") {
    return badRequest(res, "Debe enviar status");
  }

  const line = db
    .prepare(
      `SELECT ol.*, s.type AS service_type
       FROM order_lines ol
       JOIN services s ON s.id = ol.service_id
       WHERE ol.id = ? AND ol.order_id = ?`
    )
    .get(lineId, orderId);
  if (!line) return notFound(res, "Línea no encontrada");

  if (line.status === "LISTO") {
    return badRequest(res, "La línea ya está en Listo");
  }
  const expected = nextLineStatus(line.service_type, line.status);
  if (!canLineTransition(line.service_type, line.status, target)) {
    return badRequest(
      res,
      `Transición no permitida: ${line.status} → ${target}. Siguiente: ${expected || "—"}.`
    );
  }

  const serviceUnit = normalizeServiceUnit(
    db.prepare("SELECT unit FROM services WHERE id = ?").get(line.service_id)?.unit,
    "pieza"
  );

  if (target === "LAVADO" && line.service_type === "LAVANDERIA") {
    const washedBy = normalizeGarmentCountResponsible(
      req.body?.washedBy ?? req.body?.washResponsible
    );
    if (!washedBy) {
      return badRequest(
        res,
        `Indique quién ejecutó el lavado (${GARMENT_COUNT_RESPONSIBLES.join(", ")})`
      );
    }
    if (isKgServiceUnit(serviceUnit)) {
      const garmentCount = db
        .prepare("SELECT id FROM line_garment_counts WHERE order_line_id = ?")
        .get(lineId);
      if (!garmentCount) {
        return badRequest(
          res,
          "Debe registrar el conteo de prendas antes de marcar el lavado como completado"
        );
      }
    }
    const washedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
    db.prepare(
      `UPDATE order_lines SET status = ?, wash_responsible = ?, washed_at = ? WHERE id = ?`
    ).run(target, washedBy, washedAt, lineId);
  } else {
    db.prepare("UPDATE order_lines SET status = ? WHERE id = ?").run(target, lineId);
  }
  recomputeOrderStatusFromLines(orderId);

  const detail = loadOrderDetail(orderId);
  res.json({ ok: true, order: detail });
});

app.patch("/api/orders/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(id);
  if (!order) return notFound(res, "Orden no encontrada");
  if (order.status !== "ABIERTO") {
    return badRequest(res, "Solo se puede editar una orden en estado ABIERTO");
  }

  const { promiseDate, notes, lines } = req.body ?? {};
  const rawDelivery = req.body?.entregaDomicilio ?? req.body?.deliveryMode;
  let deliveryNext = order.delivery_mode != null ? String(order.delivery_mode) : "No";
  if (rawDelivery !== undefined) {
    const d = normalizeDeliveryModeInput(rawDelivery);
    if (d === null) {
      return badRequest(
        res,
        `entregaDomicilio debe ser uno de: ${DELIVERY_MODES.join(", ")}`
      );
    }
    deliveryNext = d;
  }
  if (lines !== undefined && !Array.isArray(lines)) {
    return badRequest(res, "lines debe ser un arreglo");
  }
  if (lines !== undefined && lines.length === 0) {
    return badRequest(res, "Debe haber al menos una línea");
  }

  const deleteLines = db.prepare("DELETE FROM order_lines WHERE order_id = ?");
  const insertLine = db.prepare(
    `INSERT INTO order_lines (order_id, service_id, quantity, unit_price, line_total, notes, container, observations, status)
     VALUES (@order_id, @service_id, @quantity, @unit_price, @line_total, @notes, @container, @observations, @status)`
  );
  const updateSubtotal = db.prepare("UPDATE orders SET subtotal = ? WHERE id = ?");
  const updateMeta = db.prepare(
    `UPDATE orders SET promise_date = ?, notes = ?, delivery_mode = ? WHERE id = ?`
  );

  const tx = db.transaction(() => {
    const promiseNext =
      promiseDate !== undefined
        ? promiseDate
          ? String(promiseDate).trim()
          : null
        : order.promise_date;
    const notesNext =
      notes !== undefined ? String(notes).trim() : order.notes;

    updateMeta.run(promiseNext, notesNext, deliveryNext, id);

    if (lines !== undefined) {
      let subtotal = 0;
      const resolved = [];
      for (const raw of lines) {
        const serviceId = Number(raw.serviceId);
        const qty = Number(raw.quantity);
        if (!Number.isInteger(serviceId) || serviceId < 1) {
          throw new Error("serviceId inválido");
        }
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error("quantity inválida");
        }
        const svc = db
          .prepare("SELECT * FROM services WHERE id = ? AND active = 1")
          .get(serviceId);
        if (!svc) throw new Error(`Servicio ${serviceId} no disponible`);
        const unitPrice = Number(svc.price);
        const lineTotal = Math.round(qty * unitPrice * 100) / 100;
        subtotal += lineTotal;
        resolved.push({
          service_id: serviceId,
          service_type: svc.type,
          quantity: qty,
          unit_price: unitPrice,
          line_total: lineTotal,
          notes: "",
          container: String(raw.container ?? "").trim(),
          observations:
            String(raw.observations ?? "").trim() || String(raw.notes ?? "").trim(),
        });
      }
      subtotal = Math.round(subtotal * 100) / 100;
      deleteLines.run(id);
      for (const L of resolved) {
        insertLine.run({
          order_id: id,
          service_id: L.service_id,
          quantity: L.quantity,
          unit_price: L.unit_price,
          line_total: L.line_total,
          notes: L.notes,
          container: L.container,
          observations: L.observations,
          status: initialLineStatus(L.service_type),
        });
      }
      updateSubtotal.run(subtotal, id);
    }
  });

  try {
    tx();
  } catch (e) {
    return badRequest(res, e.message || "No se pudo actualizar");
  }

  recomputeOrderStatusFromLines(id);

  const detail = loadOrderDetail(id);
  res.json({ ok: true, order: detail });
});

function loadCutDetail(cutId) {
  const cut = db.prepare("SELECT * FROM cash_cuts WHERE id = ?").get(cutId);
  if (!cut) return null;
  const payments = db
    .prepare(
      `SELECT p.*, o.folio AS order_folio
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE p.cut_id = ?
       ORDER BY p.id ASC`
    )
    .all(cutId);
  const expenses = db
    .prepare(
      `SELECT * FROM cut_expenses WHERE cut_id = ? ORDER BY id ASC`
    )
    .all(cutId);
  return {
    ...rowCut(cut),
    payments: payments.map(rowPayment),
    expenses: expenses.map(rowExpense),
  };
}

function resolveOrderId(body) {
  const orderId = Number(body?.orderId);
  if (Number.isInteger(orderId) && orderId > 0) return orderId;
  const folio = body?.folio != null ? String(body.folio).trim() : "";
  if (!folio) return null;
  const row = db.prepare("SELECT id FROM orders WHERE folio = ?").get(folio);
  return row?.id ?? null;
}

/** Cortes de caja */
app.get("/api/cuts/current", (_req, res) => {
  const open = getOpenCut();
  res.json({ ok: true, cut: open ? loadCutDetail(open.id) : null });
});

app.get("/api/cuts", (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
  const rows = db
    .prepare(
      `SELECT * FROM cash_cuts ORDER BY id DESC LIMIT ?`
    )
    .all(limit);
  res.json({ ok: true, cuts: rows.map(rowCut) });
});

app.get("/api/cuts/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return badRequest(res, "Id inválido");
  const detail = loadCutDetail(id);
  if (!detail) return notFound(res, "Corte no encontrado");
  res.json({ ok: true, cut: detail });
});

app.post("/api/cuts", (req, res) => {
  if (getOpenCut()) {
    return badRequest(res, "Ya hay un corte abierto. Ciérralo antes de abrir otro.");
  }
  const cashStart = Number(req.body?.cashStart ?? req.body?.cash_start ?? 0);
  if (!Number.isFinite(cashStart) || cashStart < 0) {
    return badRequest(res, "Efectivo inicial inválido");
  }
  const notes = String(req.body?.notes ?? "").trim();
  const info = db
    .prepare(
      `INSERT INTO cash_cuts (cash_start, notes) VALUES (@cash_start, @notes)`
    )
    .run({ cash_start: Math.round(cashStart * 100) / 100, notes });
  const detail = loadCutDetail(info.lastInsertRowid);
  res.status(201).json({ ok: true, cut: detail });
});

app.post("/api/cuts/:id/payments", (req, res) => {
  const cutId = Number(req.params.id);
  if (!Number.isInteger(cutId) || cutId < 1) return badRequest(res, "Id inválido");

  const cut = db.prepare("SELECT * FROM cash_cuts WHERE id = ?").get(cutId);
  if (!cut) return notFound(res, "Corte no encontrado");
  if (cut.status !== "ABIERTO") {
    return badRequest(res, "El corte está cerrado; no se pueden registrar pagos.");
  }

  const orderId = resolveOrderId(req.body);
  if (!orderId) return badRequest(res, "Orden no encontrada (orderId o folio)");

  const order = db.prepare("SELECT id, folio FROM orders WHERE id = ?").get(orderId);
  if (!order) return badRequest(res, "Orden no encontrada");

  const method = normalizePaymentMethod(req.body?.method);
  if (!method) {
    return badRequest(
      res,
      `Forma de pago inválida. Use: ${PAYMENT_METHODS.join(", ")}`
    );
  }

  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return badRequest(res, "La cantidad pagada debe ser mayor a 0");
  }

  const note = String(req.body?.note ?? "").trim();
  const amountR = Math.round(amount * 100) / 100;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO payments (cut_id, order_id, method, amount, note)
       VALUES (@cut_id, @order_id, @method, @amount, @note)`
    ).run({
      cut_id: cutId,
      order_id: orderId,
      method,
      amount: amountR,
      note,
    });
    recalcCutTotals(cutId);
  });
  tx();

  res.status(201).json({ ok: true, cut: loadCutDetail(cutId) });
});

app.post("/api/cuts/:id/expenses", (req, res) => {
  const cutId = Number(req.params.id);
  if (!Number.isInteger(cutId) || cutId < 1) return badRequest(res, "Id inválido");

  const cut = db.prepare("SELECT * FROM cash_cuts WHERE id = ?").get(cutId);
  if (!cut) return notFound(res, "Corte no encontrado");
  if (cut.status !== "ABIERTO") {
    return badRequest(res, "El corte está cerrado; no se pueden registrar gastos.");
  }

  const description = String(req.body?.description ?? "").trim();
  if (!description) return badRequest(res, "La descripción del gasto es obligatoria");

  const method = normalizePaymentMethod(req.body?.method);
  if (!method) {
    return badRequest(
      res,
      `Forma de pago inválida. Use: ${PAYMENT_METHODS.join(", ")}`
    );
  }

  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return badRequest(res, "La cantidad del gasto debe ser mayor a 0");
  }

  const note = String(req.body?.note ?? "").trim();
  const amountR = Math.round(amount * 100) / 100;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO cut_expenses (cut_id, description, method, amount, note)
       VALUES (@cut_id, @description, @method, @amount, @note)`
    ).run({
      cut_id: cutId,
      description,
      method,
      amount: amountR,
      note,
    });
    recalcCutTotals(cutId);
  });
  tx();

  res.status(201).json({ ok: true, cut: loadCutDetail(cutId) });
});

app.patch("/api/cuts/:id/close", (req, res) => {
  const cutId = Number(req.params.id);
  if (!Number.isInteger(cutId) || cutId < 1) return badRequest(res, "Id inválido");

  const cut = db.prepare("SELECT * FROM cash_cuts WHERE id = ?").get(cutId);
  if (!cut) return notFound(res, "Corte no encontrado");
  if (cut.status === "CERRADO") {
    return badRequest(res, "El corte ya está cerrado");
  }

  const cashEnd = Number(req.body?.cashEnd ?? req.body?.cash_end);
  if (!Number.isFinite(cashEnd) || cashEnd < 0) {
    return badRequest(res, "Efectivo final inválido");
  }

  const notes =
    req.body?.notes !== undefined
      ? String(req.body.notes).trim()
      : cut.notes;

  recalcCutTotals(cutId);

  db.prepare(
    `UPDATE cash_cuts SET
      status = 'CERRADO',
      closed_at = datetime('now'),
      cash_end = @cash_end,
      notes = @notes
     WHERE id = @id`
  ).run({
    id: cutId,
    cash_end: Math.round(cashEnd * 100) / 100,
    notes,
  });

  const detail = loadCutDetail(cutId);
  const diff =
    Math.round((detail.cashEnd - detail.expectedCashEnd) * 100) / 100;
  res.json({
    ok: true,
    cut: detail,
    cashDifference: diff,
  });
});

/** Líneas por estado para Lavar / Secar, agrupadas por orden (orden: fecha de entrega). */
function loadWorkQueueGroups(lineStatus) {
  const rows = db
    .prepare(
      `SELECT
        ol.id AS line_id,
        ol.quantity,
        ol.container,
        ol.observations,
        ol.status,
        o.id AS order_id,
        o.folio,
        o.promise_date,
        c.name AS client_name,
        s.name AS service_name,
        s.type AS service_type,
        s.unit AS service_unit,
        (SELECT COUNT(*) FROM line_garment_counts gc WHERE gc.order_line_id = ol.id) AS garment_count_n
       FROM order_lines ol
       INNER JOIN orders o ON o.id = ol.order_id
       INNER JOIN services s ON s.id = ol.service_id
       INNER JOIN clients c ON c.id = o.client_id
       WHERE ol.status = ?
       ORDER BY
         (o.promise_date IS NULL OR TRIM(o.promise_date) = ''),
         o.promise_date ASC,
         o.id ASC,
         ol.id ASC`
    )
    .all(lineStatus);

  const byOrder = new Map();
  for (const r of rows) {
    if (!byOrder.has(r.order_id)) {
      byOrder.set(r.order_id, {
        orderId: r.order_id,
        folio: r.folio,
        promiseDate: r.promise_date || null,
        clientName: r.client_name,
        lines: [],
      });
    }
    const obs = String(r.observations ?? "").trim() || "";
    byOrder.get(r.order_id).lines.push({
      id: r.line_id,
      serviceName: r.service_name,
      serviceType: r.service_type,
      serviceUnit: normalizeServiceUnit(r.service_unit, "pieza"),
      quantity: r.quantity,
      container: String(r.container ?? "").trim(),
      observations: obs,
      status: r.status,
      hasGarmentCount: Number(r.garment_count_n) > 0,
    });
  }

  const groups = [];
  const seen = new Set();
  for (const r of rows) {
    if (!seen.has(r.order_id)) {
      seen.add(r.order_id);
      groups.push(byOrder.get(r.order_id));
    }
  }

  return { groups, totalLines: rows.length };
}

app.get("/api/lavar", (_req, res) => {
  res.json({ ok: true, ...loadWorkQueueGroups("ABIERTO") });
});

app.get("/api/secar", (_req, res) => {
  res.json({ ok: true, ...loadWorkQueueGroups("LAVADO") });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  syncAllOrderStatusesFromLines();
  console.log(`Lavandería OS en http://localhost:${PORT}`);
});
